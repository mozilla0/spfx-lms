import { createHash } from 'node:crypto';
import { DefaultAzureCredential } from '@azure/identity';
import { BlobServiceClient, type ContainerClient } from '@azure/storage-blob';
import type { IAuditEntity } from './storage.js';

/**
 * Archiv des Audit-Logs in einem Blob-Container mit Unveränderlichkeitsrichtlinie (WORM).
 *
 * Pro UTC-Tag eine Datei «YYYY/MM/YYYY-MM-DD.jsonl». Jede Zeile enthält den Hash der
 * vorherigen Zeile (Hash-Kette); die erste Zeile eines Tages verweist auf den letzten Hash
 * des Vortages. So fällt auf, wenn ein Tag fehlt, Zeilen entfernt oder verändert wurden.
 * Ein Tag ohne Einträge erzeugt eine Datei mit nur der Kopfzeile, damit die Kette lückenlos bleibt.
 */

export const GENESIS = '0'.repeat(64);

export interface IArchiveLine {
  /** Fortlaufende Nummer innerhalb des Tages, 0 = Kopfzeile */
  seq: number;
  prevHash: string;
  hash: string;
  /** Kopfzeile: Tag und Anzahl Einträge; sonst ein Audit-Eintrag */
  header?: { day: string; entries: number; exportedAt: string; format: 1 };
  entry?: Omit<IAuditEntity, 'partitionKey'> & { month: string };
}

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

/** Hash über Vorgänger-Hash und den kanonischen Inhalt der Zeile (ohne hash). */
function lineHash(prevHash: string, seq: number, payload: unknown): string {
  return sha256(`${prevHash}|${seq}|${JSON.stringify(payload)}`);
}

/** Baut den Inhalt einer Tagesdatei. Gibt Text und letzten Hash zurück. */
export function buildDayFile(
  day: string, entries: IAuditEntity[], prevHash: string, exportedAt = new Date().toISOString()
): { content: string; lastHash: string } {
  const lines: IArchiveLine[] = [];
  const header = { day, entries: entries.length, exportedAt, format: 1 as const };
  let hash = lineHash(prevHash, 0, header);
  lines.push({ seq: 0, prevHash, hash, header });

  const sorted = [...entries].sort((a, b) => a.rowKey.localeCompare(b.rowKey));
  sorted.forEach((e, i) => {
    const { partitionKey, ...rest } = e;
    // Nur fachliche Felder; Metadaten von Table Storage (etag, timestamp) weglassen
    const entry = {
      month: partitionKey,
      rowKey: rest.rowKey,
      at: rest.at,
      action: rest.action,
      oid: rest.oid,
      upn: rest.upn,
      courseId: rest.courseId,
      courseVersion: rest.courseVersion,
      lessonId: rest.lessonId,
      detail: rest.detail
    };
    const prev = hash;
    hash = lineHash(prev, i + 1, entry);
    lines.push({ seq: i + 1, prevHash: prev, hash, entry });
  });

  return { content: lines.map(l => JSON.stringify(l)).join('\n') + '\n', lastHash: hash };
}

export interface IVerifyResult {
  ok: boolean;
  entries: number;
  lastHash: string;
  error?: string;
}

/** Prüft eine Tagesdatei gegen den erwarteten Vorgänger-Hash. */
export function verifyDayFile(day: string, content: string, expectedPrevHash: string): IVerifyResult {
  const raw = content.split('\n').filter(l => l.trim().length > 0);
  let prev = expectedPrevHash;
  let entries = 0;
  for (let i = 0; i < raw.length; i++) {
    let line: IArchiveLine;
    try {
      line = JSON.parse(raw[i]) as IArchiveLine;
    } catch {
      return { ok: false, entries, lastHash: prev, error: `Zeile ${i + 1}: kein gültiges JSON` };
    }
    if (line.seq !== i) return { ok: false, entries, lastHash: prev, error: `Zeile ${i + 1}: falsche Nummer ${line.seq}` };
    if (line.prevHash !== prev) return { ok: false, entries, lastHash: prev, error: `Zeile ${i + 1}: Verkettung unterbrochen` };
    const payload = i === 0 ? line.header : line.entry;
    if (!payload) return { ok: false, entries, lastHash: prev, error: `Zeile ${i + 1}: Inhalt fehlt` };
    if (i === 0 && line.header?.day !== day) return { ok: false, entries, lastHash: prev, error: 'Kopfzeile gehört zu einem anderen Tag' };
    if (lineHash(prev, i, payload) !== line.hash) return { ok: false, entries, lastHash: prev, error: `Zeile ${i + 1}: Hash stimmt nicht` };
    prev = line.hash;
    if (i > 0) entries++;
  }
  if (raw.length === 0) return { ok: false, entries: 0, lastHash: prev, error: 'Datei ist leer' };
  const declared = (JSON.parse(raw[0]) as IArchiveLine).header?.entries;
  if (declared !== entries) return { ok: false, entries, lastHash: prev, error: `Kopfzeile nennt ${declared} Einträge, gefunden ${entries}` };
  return { ok: true, entries, lastHash: prev };
}

export function blobName(day: string): string {
  return `${day.slice(0, 4)}/${day.slice(5, 7)}/${day}.jsonl`;
}

/** UTC-Tage von «from» bis «to» (inklusive) im Format YYYY-MM-DD. */
export function daysBetween(from: string, to: string): string[] {
  const days: string[] = [];
  const d = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  while (d <= end && days.length < 3660) {
    days.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return days;
}

let container: ContainerClient | undefined;

/**
 * Container-Client: bevorzugt über Managed Identity (LMS_AUDIT_ARCHIVE_URL),
 * sonst über Verbindungszeichenfolge (LMS_AUDIT_ARCHIVE_CONNECTION, z. B. lokal mit Azurite).
 */
export function archiveContainer(): ContainerClient {
  if (container) return container;
  const name = process.env.LMS_AUDIT_ARCHIVE_CONTAINER || 'audit-archive';
  const url = process.env.LMS_AUDIT_ARCHIVE_URL;
  const conn = process.env.LMS_AUDIT_ARCHIVE_CONNECTION;
  let service: BlobServiceClient;
  if (url) service = new BlobServiceClient(url, new DefaultAzureCredential());
  else if (conn) service = BlobServiceClient.fromConnectionString(conn);
  else throw new Error('App Setting LMS_AUDIT_ARCHIVE_URL oder LMS_AUDIT_ARCHIVE_CONNECTION fehlt.');
  container = service.getContainerClient(name);
  return container;
}

export async function readBlobText(name: string): Promise<string | undefined> {
  const blob = archiveContainer().getBlobClient(name);
  try {
    const buf = await blob.downloadToBuffer();
    return buf.toString('utf8');
  } catch (e) {
    if ((e as { statusCode?: number }).statusCode === 404) return undefined;
    throw e;
  }
}

/** Letzter Hash einer bestehenden Tagesdatei (ohne volle Prüfung). */
export function lastHashOf(content: string): string | undefined {
  const lines = content.split('\n').filter(l => l.trim().length > 0);
  const last = lines[lines.length - 1];
  if (!last) return undefined;
  try {
    return (JSON.parse(last) as IArchiveLine).hash;
  } catch {
    return undefined;
  }
}

/** Schreibt eine Tagesdatei nur, wenn sie noch nicht existiert (nie überschreiben). */
export async function writeDayIfMissing(day: string, content: string): Promise<boolean> {
  const blob = archiveContainer().getBlockBlobClient(blobName(day));
  try {
    await blob.upload(content, Buffer.byteLength(content), {
      conditions: { ifNoneMatch: '*' },
      blobHTTPHeaders: { blobContentType: 'application/x-ndjson; charset=utf-8' },
      metadata: { day, sha256: sha256(content) }
    });
    return true;
  } catch (e) {
    const status = (e as { statusCode?: number }).statusCode;
    if (status === 409 || status === 412) return false; // existiert bereits
    throw e;
  }
}
