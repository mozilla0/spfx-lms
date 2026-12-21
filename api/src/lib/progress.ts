import type { IUser } from './auth.js';
import { audit } from './audit.js';
import { getCourse, getCourseLessons, getLesson } from './catalog.js';
import { HttpError } from './http.js';
import {
  getEntity, listPartition, upsert, deleteEntity,
  type ICourseStatusEntity, type IProgressEntity, type IQuizAttemptEntity
} from './storage.js';

/** Fortschritt so, wie ihn der Client erwartet (ILessonProgress im SPFx). */
export interface ILessonProgressDto {
  lessonId: number;
  courseId: number;
  status: 'not_started' | 'in_progress' | 'completed';
  score?: number;
  timeSeconds?: number;
  doneSteps?: string[];
  completedAt?: string;
  updatedAt?: string;
}

export function toDto(e: IProgressEntity): ILessonProgressDto {
  let doneSteps: string[] | undefined;
  try {
    doneSteps = e.doneSteps ? (JSON.parse(e.doneSteps) as string[]) : undefined;
  } catch {
    doneSteps = undefined;
  }
  return {
    lessonId: Number(e.rowKey),
    courseId: e.courseId,
    status: e.status,
    score: e.score,
    timeSeconds: e.timeSeconds,
    doneSteps,
    completedAt: e.completedAt,
    updatedAt: e.updatedAt
  };
}

export async function getCourseProgress(oid: string, courseId: number): Promise<IProgressEntity[]> {
  return (await listPartition<IProgressEntity>('progress', oid)).filter(p => p.courseId === courseId);
}

/** Gleiche Freischaltregel wie im Client: alle Lektionen der vorherigen Module erledigt. */
export async function assertUnlocked(oid: string, courseId: number, lessonId: number): Promise<void> {
  const lessons = await getCourseLessons(courseId);
  const lesson = lessons.find(l => l.id === lessonId);
  if (!lesson) throw new HttpError(404, 'Lektion nicht gefunden.');
  const done = new Set((await getCourseProgress(oid, courseId)).filter(p => p.status === 'completed').map(p => Number(p.rowKey)));
  const blocking = lessons.filter(l => l.moduleOrder < lesson.moduleOrder && !done.has(l.id));
  if (blocking.length > 0) throw new HttpError(409, 'Diese Lektion ist noch gesperrt.');
}

export async function startLesson(user: IUser, courseId: number, lessonId: number): Promise<ILessonProgressDto> {
  await getLesson(courseId, lessonId);
  await assertUnlocked(user.oid, courseId, lessonId);
  const existing = await getEntity<IProgressEntity>('progress', user.oid, String(lessonId));
  const now = new Date().toISOString();
  if (existing?.status === 'completed') return toDto(existing);
  const entity: IProgressEntity = existing ?? {
    partitionKey: user.oid, rowKey: String(lessonId), courseId, status: 'in_progress', updatedAt: now
  };
  entity.updatedAt = now;
  await upsert('progress', entity);
  if (!existing) {
    await audit({ action: 'lesson_started', oid: user.oid, upn: user.upn, courseId, lessonId, courseVersion: (await getCourse(courseId))?.version });
  }
  await recomputeCourse(user, courseId, lessonId);
  return toDto(entity);
}

export interface ICompletion {
  doneStep?: string;
  score?: number;
  timeSeconds?: number;
  /** false = nur Stand speichern, Lektion nicht abschliessen (z. B. SCORM unvollständig) */
  complete?: boolean;
}

/**
 * Schliesst eine Lektion ab bzw. speichert einen Teilschritt.
 * Quiz und SCORM dürfen nur serverseitig abgeschlossen werden (internal = true).
 */
export async function completeLesson(
  user: IUser, courseId: number, lessonId: number, c: ICompletion, internal = false
): Promise<ILessonProgressDto> {
  const lesson = await getLesson(courseId, lessonId);
  if (!internal && (lesson.type === 'Quiz' || lesson.type === 'SCORM')) {
    throw new HttpError(400, 'Diese Lektion wird automatisch abgeschlossen.');
  }
  await assertUnlocked(user.oid, courseId, lessonId);

  const now = new Date().toISOString();
  const existing = await getEntity<IProgressEntity>('progress', user.oid, String(lessonId));
  const entity: IProgressEntity = existing ?? {
    partitionKey: user.oid, rowKey: String(lessonId), courseId, status: 'in_progress', updatedAt: now
  };

  let complete = c.complete !== false;
  const version = (await getCourse(courseId))?.version;
  const wasCompleted = entity.status === 'completed';

  if (lesson.type === 'LP-Playlist') {
    const steps = new Set<string>(entity.doneSteps ? (JSON.parse(entity.doneSteps) as string[]) : []);
    if (c.doneStep) {
      if (!lesson.lpAssetIds.includes(c.doneStep)) throw new HttpError(400, 'Unbekannter Schritt.');
      if (!steps.has(c.doneStep)) {
        await audit({ action: 'lp_step_done', oid: user.oid, upn: user.upn, courseId, lessonId, courseVersion: version, detail: { step: c.doneStep } });
      }
      steps.add(c.doneStep);
    }
    entity.doneSteps = JSON.stringify(Array.from(steps));
    complete = lesson.lpAssetIds.length > 0 && lesson.lpAssetIds.every(id => steps.has(id));
  }

  if (c.score !== undefined) entity.score = Math.max(entity.score ?? 0, c.score);
  if (c.timeSeconds !== undefined) entity.timeSeconds = c.timeSeconds;
  if (complete && entity.status !== 'completed') {
    entity.status = 'completed';
    entity.completedAt = now;
  }
  entity.updatedAt = now;
  await upsert('progress', entity);
  if (!wasCompleted && entity.status === 'completed') {
    await audit({
      action: 'lesson_completed', oid: user.oid, upn: user.upn, courseId, lessonId, courseVersion: version,
      detail: { type: lesson.type, score: entity.score, timeSeconds: entity.timeSeconds }
    });
  }
  await recomputeCourse(user, courseId, lessonId);
  return toDto(entity);
}

/** Berechnet den Kursstatus neu und setzt bei Abschluss Datum und Gültigkeit. */
export async function recomputeCourse(user: IUser, courseId: number, lastLessonId?: number): Promise<ICourseStatusEntity> {
  const [course, lessons, progress, existing] = await Promise.all([
    getCourse(courseId),
    getCourseLessons(courseId),
    getCourseProgress(user.oid, courseId),
    getEntity<ICourseStatusEntity>('courseStatus', user.oid, String(courseId))
  ]);
  const done = new Set(progress.filter(p => p.status === 'completed').map(p => Number(p.rowKey)));
  const total = lessons.length;
  const doneCount = lessons.filter(l => done.has(l.id)).length;
  const percent = total === 0 ? 0 : Math.round((doneCount / total) * 100);
  const now = new Date();

  const entity: ICourseStatusEntity = {
    partitionKey: user.oid,
    rowKey: String(courseId),
    status: percent === 100 ? 'completed' : 'in_progress',
    percent,
    lastLessonId: lastLessonId ?? existing?.lastLessonId,
    completedAt: existing?.completedAt,
    validUntil: existing?.validUntil,
    courseVersion: existing?.courseVersion,
    userName: user.name || existing?.userName,
    upn: user.upn || existing?.upn,
    updatedAt: now.toISOString()
  };

  const justCompleted = entity.status === 'completed' && existing?.status !== 'completed';
  if (justCompleted) {
    entity.completedAt = now.toISOString();
    entity.courseVersion = course?.version || undefined;
    if (course && course.validMonths > 0) {
      const until = new Date(now);
      until.setMonth(until.getMonth() + course.validMonths);
      entity.validUntil = until.toISOString();
    }
  }
  await upsert('courseStatus', entity);
  if (justCompleted) {
    await audit({
      action: 'course_completed', oid: user.oid, upn: entity.upn, courseId, courseVersion: entity.courseVersion,
      detail: { validUntil: entity.validUntil, lessons: total }
    });
  }
  return entity;
}

export type ResetReason = 'recertification' | 'new_version' | 'admin_reset' | 'revoked';

/**
 * Fortschritt eines Kurses zurücksetzen: per Timer bei abgelaufener Gültigkeit oder neuer
 * Kursversion, oder durch LMS-Admins (zurücksetzen, Zertifikat widerrufen). Das Audit-Log bleibt erhalten.
 */
export async function resetCourse(
  oid: string, courseId: number, reason: ResetReason, previousVersion?: string,
  by?: { oid: string; upn?: string; note?: string }
): Promise<void> {
  const progress = await getCourseProgress(oid, courseId);
  for (const p of progress) await deleteEntity('progress', oid, p.rowKey);
  // Quiz-Sitzungen und -Versuche gehören zur alten Runde (im Audit-Log bleiben sie erhalten)
  const lessonIds = new Set((await getCourseLessons(courseId)).map(l => l.id));
  for (const id of lessonIds) await deleteEntity('quizSessions', oid, String(id));
  const attempts = await listPartition<IQuizAttemptEntity>('quizAttempts', oid);
  for (const a of attempts.filter(x => lessonIds.has(x.lessonId))) await deleteEntity('quizAttempts', oid, a.rowKey);
  await deleteEntity('courseStatus', oid, String(courseId));
  await audit({
    action: 'course_reset', oid, courseId, courseVersion: (await getCourse(courseId))?.version,
    detail: { reason, previousVersion, ...(by ? { byOid: by.oid, byUpn: by.upn, note: by.note } : {}) }
  });
}
