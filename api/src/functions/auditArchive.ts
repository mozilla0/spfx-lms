import { app, type InvocationContext, type Timer } from '@azure/functions';
import { HttpError, authed, json } from '../lib/http.js';
import { readAudit } from '../lib/audit.js';
import {
  GENESIS, archiveContainer, blobName, buildDayFile, daysBetween, lastHashOf, readBlobText,
  verifyDayFile, writeDayIfMissing
} from '../lib/auditArchive.js';

const MAX_DAYS_PER_RUN = 31;

function yesterday(): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

function previousDay(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/** Letzter bereits archivierter Tag (oder undefined, wenn das Archiv leer ist). */
async function lastArchivedDay(): Promise<string | undefined> {
  let last: string | undefined;
  for await (const blob of archiveContainer().listBlobsFlat()) {
    const m = /(\d{4}-\d{2}-\d{2})\.jsonl$/.exec(blob.name);
    if (m && (!last || m[1] > last)) last = m[1];
  }
  return last;
}

/**
 * Exportiert alle noch fehlenden Tage bis gestern, der Reihe nach, max. 31 pro Lauf.
 * Erster Tag: LMS_AUDIT_ARCHIVE_START (YYYY-MM-DD), sonst gestern.
 */
async function exportPendingDays(ctx: InvocationContext): Promise<{ exported: string[]; skipped: string[] }> {
  const until = yesterday();
  const last = await lastArchivedDay();
  const start = last ? daysBetween(last, until)[1] : (process.env.LMS_AUDIT_ARCHIVE_START || until);
  const exported: string[] = [];
  const skipped: string[] = [];
  if (!start || start > until) return { exported, skipped };

  let prevHash = GENESIS;
  if (last) {
    const text = await readBlobText(blobName(last));
    const h = text ? lastHashOf(text) : undefined;
    if (!h) throw new Error(`Archivdatei ${last} ist nicht lesbar – Export angehalten, bitte prüfen.`);
    prevHash = h;
  }

  for (const day of daysBetween(start, until).slice(0, MAX_DAYS_PER_RUN)) {
    const from = new Date(`${day}T00:00:00.000Z`);
    const to = new Date(`${day}T23:59:59.999Z`);
    const entries = (await readAudit(from, to)).filter(e => e.at.slice(0, 10) === day);
    const { content, lastHash } = buildDayFile(day, entries, prevHash);
    if (await writeDayIfMissing(day, content)) {
      exported.push(day);
      prevHash = lastHash;
    } else {
      // Datei existiert schon (z. B. paralleler Lauf): Kette mit der bestehenden Datei fortsetzen
      skipped.push(day);
      const existing = await readBlobText(blobName(day));
      const h = existing ? lastHashOf(existing) : undefined;
      if (!h) throw new Error(`Archivdatei ${day} existiert, ist aber nicht lesbar.`);
      prevHash = h;
    }
    ctx.log(`Audit-Archiv ${day}: ${entries.length} Einträge${exported.includes(day) ? '' : ' (bereits vorhanden)'}.`);
  }
  return { exported, skipped };
}

/** Täglich 02:30 (Zeitzone der Function App): Audit-Log des Vortages ins WORM-Archiv. */
app.timer('auditExport', {
  schedule: '0 30 2 * * *',
  handler: async (_timer: Timer, ctx: InvocationContext) => {
    const { exported, skipped } = await exportPendingDays(ctx);
    ctx.log(`Audit-Archiv: ${exported.length} Tage exportiert, ${skipped.length} bereits vorhanden.`);
  }
});

/**
 * Prüft das Archiv: /api/reports/audit/verify?from=2027-01-01&to=2027-01-31 (Admin)
 * Kontrolliert pro Tag Hash-Kette, Anzahl Einträge und lückenlose Verkettung zum Vortag.
 */
app.http('auditVerify', {
  route: 'reports/audit/verify',
  methods: ['GET'],
  authLevel: 'anonymous',
  handler: authed(async req => {
    const re = /^\d{4}-\d{2}-\d{2}$/;
    const to = req.query.get('to') ?? yesterday();
    const from = req.query.get('from') ?? to;
    if (!re.test(from) || !re.test(to)) throw new HttpError(400, 'Datum bitte als YYYY-MM-DD angeben.');
    if (from > to) throw new HttpError(400, '«from» liegt nach «to».');
    const days = daysBetween(from, to);
    if (days.length > 366) throw new HttpError(400, 'Höchstens 366 Tage pro Prüfung.');

    // Startwert: letzter Hash des Vortags, falls vorhanden; sonst Anfang der Kette
    const before = await readBlobText(blobName(previousDay(from)));
    let prevHash = before ? (lastHashOf(before) ?? GENESIS) : GENESIS;

    const results: Array<{ day: string; ok: boolean; entries: number; error?: string }> = [];
    for (const day of days) {
      const text = await readBlobText(blobName(day));
      if (text === undefined) {
        results.push({ day, ok: false, entries: 0, error: 'Datei fehlt im Archiv' });
        continue;
      }
      const r = verifyDayFile(day, text, prevHash);
      results.push({ day, ok: r.ok, entries: r.entries, error: r.error });
      // Bei Fehlern mit dem tatsächlichen Ende der Datei weiterprüfen, um Folgefehler zu vermeiden
      prevHash = lastHashOf(text) ?? prevHash;
    }
    const failed = results.filter(r => !r.ok);
    return json({
      ok: failed.length === 0,
      days: results.length,
      entries: results.reduce((s, r) => s + r.entries, 0),
      failed,
      note: before ? undefined : `Für ${previousDay(from)} gibt es keine Archivdatei; die Prüfung beginnt beim Anfang der Kette.`
    });
  }, { admin: true })
});
