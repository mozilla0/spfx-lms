import { randomUUID } from 'node:crypto';
import { insert, queryPartition, type IAuditEntity } from './storage.js';

/**
 * Audit-Log für Nachweise: Wer hat wann was in welcher Kursversion gemacht.
 * Nur Einfügen, nie Ändern. PartitionKey = Monat, damit Abfragen nach Zeitraum günstig sind.
 *
 * Hinweis Betrieb: Für revisionssichere Aufbewahrung das Log zusätzlich regelmässig
 * in einen Blob-Container mit Unveränderlichkeitsrichtlinie (WORM) exportieren.
 */

export type AuditAction =
  | 'lesson_started'
  | 'lesson_completed'
  | 'lp_step_done'
  | 'quiz_submitted'
  | 'course_completed'
  | 'course_reset'
  | 'certificate_issued'
  | 'certificate_revoked'
  | 'quiz_attempts_reset'
  | 'assignment_created'
  | 'scorm_imported';

export interface IAuditInput {
  action: AuditAction;
  oid: string;
  upn?: string;
  courseId?: number;
  courseVersion?: string;
  lessonId?: number;
  detail?: Record<string, unknown>;
}

export async function audit(input: IAuditInput, now = new Date()): Promise<void> {
  const at = now.toISOString();
  await insert<IAuditEntity>('auditLog', {
    partitionKey: at.slice(0, 7),
    rowKey: `${at}_${randomUUID().slice(0, 8)}`,
    at,
    action: input.action,
    oid: input.oid,
    upn: input.upn || undefined,
    courseId: input.courseId,
    courseVersion: input.courseVersion || undefined,
    lessonId: input.lessonId,
    detail: input.detail ? JSON.stringify(input.detail) : undefined
  });
}

/** Monate «YYYY-MM» zwischen zwei Daten (inklusive), max. 36. */
export function monthsBetween(from: Date, to: Date): string[] {
  const months: string[] = [];
  const d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), 1));
  const end = new Date(Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), 1));
  while (d <= end && months.length < 36) {
    months.push(d.toISOString().slice(0, 7));
    d.setUTCMonth(d.getUTCMonth() + 1);
  }
  return months;
}

export async function readAudit(from: Date, to: Date): Promise<IAuditEntity[]> {
  const fromIso = from.toISOString();
  const toIso = to.toISOString();
  const result: IAuditEntity[] = [];
  for (const month of monthsBetween(from, to)) {
    const rows = await queryPartition<IAuditEntity>('auditLog', month, `RowKey ge '${fromIso}' and RowKey le '${toIso}~'`);
    result.push(...rows);
  }
  return result.sort((a, b) => a.rowKey.localeCompare(b.rowKey));
}
