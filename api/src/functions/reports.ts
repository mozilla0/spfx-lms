import { app } from '@azure/functions';
import { authed, json } from '../lib/http.js';
import { getCatalog } from '../lib/catalog.js';
import { listAll, type IAssignmentEntity, type ICourseStatusEntity } from '../lib/storage.js';
import { readAudit } from '../lib/audit.js';
import { HttpError } from '../lib/http.js';
import type { HttpResponseInit } from '@azure/functions';

function toCsv(rows: Array<Record<string, unknown>>, fileName: string): HttpResponseInit {
  const header = Object.keys(rows[0] ?? { leer: '' });
  const cell = (v: unknown): string => {
    const t = String(v ?? '');
    // Formel-Injection in Excel verhindern
    const safe = /^[=+\-@]/.test(t) ? `'${t}` : t;
    return /[;"\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  const csv = '\uFEFF' + [header.join(';'), ...rows.map(r => header.map(h => cell(r[h])).join(';'))].join('\r\n');
  return {
    status: 200,
    body: csv,
    headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${fileName}"`, 'Cache-Control': 'no-store' }
  };
}

/**
 * Auswertung für LMS-Admins und Power BI: eine Zeile pro Person und Kurs.
 * ?format=csv liefert CSV (Semikolon, UTF-8 mit BOM, Excel-tauglich).
 */
app.http('reportCompletions', {
  route: 'reports/completions',
  methods: ['GET'],
  authLevel: 'anonymous',
  handler: authed(async req => {
    const [catalog, assignments, statuses] = await Promise.all([
      getCatalog(),
      listAll<IAssignmentEntity>('assignments'),
      listAll<ICourseStatusEntity>('courseStatus')
    ]);
    const key = (oid: string, courseId: string): string => `${oid}|${courseId}`;
    const statusMap = new Map(statuses.map(s => [key(s.partitionKey, s.rowKey), s]));
    const assignMap = new Map(assignments.map(a => [key(a.partitionKey, a.rowKey), a]));
    const keys = new Set([...statusMap.keys(), ...assignMap.keys()]);
    const now = Date.now();

    const rows = [...keys].map(k => {
      const [oid, courseId] = k.split('|');
      const s = statusMap.get(k);
      const a = assignMap.get(k);
      const course = catalog.courses.find(c => c.id === Number(courseId));
      const status = s?.status ?? 'not_started';
      return {
        userId: oid,
        name: s?.userName ?? a?.userName ?? '',
        upn: s?.upn ?? a?.upn ?? '',
        courseId: Number(courseId),
        course: course?.title ?? '',
        mandatory: !!a,
        status,
        percent: s?.percent ?? 0,
        dueDate: a?.dueDate ?? '',
        overdue: !!a?.dueDate && status !== 'completed' && new Date(a.dueDate).getTime() < now,
        completedAt: s?.completedAt ?? '',
        validUntil: s?.validUntil ?? '',
        completedVersion: s?.courseVersion ?? '',
        currentVersion: course?.version ?? '',
        outdatedVersion: status === 'completed' && !!course?.version && s?.courseVersion !== course.version
      };
    });

    if (req.query.get('format') === 'csv') return toCsv(rows, 'lms-abschluesse.csv');
    return json(rows);
  }, { admin: true })
});

/**
 * Audit-Log für Nachweise: /api/reports/audit?from=2027-01-01&to=2027-01-31[&userId=…][&courseId=…][&format=csv]
 * Zeitraum max. 36 Monate.
 */
app.http('reportAudit', {
  route: 'reports/audit',
  methods: ['GET'],
  authLevel: 'anonymous',
  handler: authed(async req => {
    const parse = (v: string | null, fallback: Date): Date => {
      if (!v) return fallback;
      const d = new Date(v);
      if (isNaN(d.getTime())) throw new HttpError(400, `Ungültiges Datum «${v}».`);
      return d;
    };
    const to = parse(req.query.get('to'), new Date());
    const from = parse(req.query.get('from'), new Date(to.getTime() - 30 * 24 * 3600 * 1000));
    if (req.query.get('to') && req.query.get('to')?.length === 10) to.setUTCHours(23, 59, 59, 999);
    if (from > to) throw new HttpError(400, '«from» liegt nach «to».');
    const userId = req.query.get('userId');
    const courseId = req.query.get('courseId');

    const rows = (await readAudit(from, to))
      .filter(r => !userId || r.oid === userId)
      .filter(r => !courseId || String(r.courseId) === courseId)
      .map(r => ({
        at: r.at,
        action: r.action,
        userId: r.oid,
        upn: r.upn ?? '',
        courseId: r.courseId ?? '',
        courseVersion: r.courseVersion ?? '',
        lessonId: r.lessonId ?? '',
        detail: r.detail ?? ''
      }));
    if (req.query.get('format') === 'csv') return toCsv(rows, 'lms-audit.csv');
    return json(rows);
  }, { admin: true })
});
