import { app } from '@azure/functions';
import { HttpError, authed, json, readJson } from '../lib/http.js';
import { getCatalog, getCourseLessons } from '../lib/catalog.js';
import { graph } from '../lib/graph.js';
import { audit } from '../lib/audit.js';
import { certificateNumber } from '../lib/certificate.js';
import { resetCourse } from '../lib/progress.js';
import {
  deleteEntity, getEntity, listPartition,
  type IAssignmentEntity, type ICourseStatusEntity, type IQuizAttemptEntity
} from '../lib/storage.js';

/**
 * Lernende verwalten (nur LMS-Admins):
 * - Stand einer Person pro Kurs ansehen
 * - Kurs zurücksetzen (Fortschritt, Quizversuche, Zertifikat) – z. B. auf Wunsch oder nach einem Fehler
 * - Zertifikat widerrufen – der Kurs muss neu absolviert werden, bereits geladene PDFs bleiben im Umlauf,
 *   der Widerruf steht mit Prüfnummer im Audit-Log
 * - Quiz-Versuche freigeben, wenn alle Versuche aufgebraucht sind
 * Jede Aktion braucht eine Begründung und wird mit der ausführenden Person protokolliert.
 */

interface IGraphUser { id: string; displayName?: string; userPrincipalName?: string; mail?: string; jobTitle?: string }

const SELECT = '$select=id,displayName,userPrincipalName,mail,jobTitle';

/** Person per Objekt-ID, UPN oder E-Mail-Adresse (auch Alias) finden. */
async function resolveUser(query: string): Promise<IGraphUser> {
  const q = query.trim();
  if (!q) throw new HttpError(400, 'Bitte UPN, E-Mail-Adresse oder Objekt-ID angeben.');
  try {
    return await graph<IGraphUser>(`/users/${encodeURIComponent(q)}?${SELECT}`);
  } catch {
    // UPN weicht oft von der E-Mail-Adresse ab – dann über mail bzw. proxyAddresses suchen
    const esc = q.replace(/'/g, "''");
    const res = await graph<{ value: IGraphUser[] }>(
      `/users?$filter=mail eq '${esc}' or proxyAddresses/any(p:p eq 'smtp:${esc}')&$count=true&${SELECT}`,
      { headers: { ConsistencyLevel: 'eventual' } }
    ).catch(() => ({ value: [] as IGraphUser[] }));
    if (res.value[0]) return res.value[0];
    throw new HttpError(404, `Person «${q}» nicht gefunden.`);
  }
}

/** Vorschläge für die Personenauswahl: Name, UPN oder E-Mail beginnt mit dem Suchtext. */
app.http('adminUserSearch', {
  route: 'manage/users',
  methods: ['GET'],
  authLevel: 'anonymous',
  handler: authed(async req => {
    const q = (req.query.get('search') ?? '').trim().replace(/"/g, '');
    if (q.length < 2) return json([]);
    const res = await graph<{ value: IGraphUser[] }>(
      `/users?$search="displayName:${q}" OR "userPrincipalName:${q}" OR "mail:${q}"&$filter=accountEnabled eq true&$count=true&$top=10&${SELECT}`,
      { headers: { ConsistencyLevel: 'eventual' } }
    );
    return json(res.value.map(u => ({ oid: u.id, name: u.displayName, upn: u.userPrincipalName, mail: u.mail, jobTitle: u.jobTitle })));
  }, { admin: true })
});

app.http('adminLearner', {
  route: 'manage/learner',
  methods: ['GET'],
  authLevel: 'anonymous',
  handler: authed(async req => {
    const user = await resolveUser(req.query.get('user') ?? '');
    const [statuses, attempts, assignments, cat] = await Promise.all([
      listPartition<ICourseStatusEntity>('courseStatus', user.id),
      listPartition<IQuizAttemptEntity>('quizAttempts', user.id),
      listPartition<IAssignmentEntity>('assignments', user.id),
      getCatalog()
    ]);
    const courseIds = new Set<number>([
      ...statuses.map(s => Number(s.rowKey)),
      ...assignments.map(a => Number(a.rowKey)),
      ...attempts.map(a => cat.lessons.find(l => l.id === a.lessonId)?.courseId ?? 0)
    ].filter(id => id > 0));

    const courses = await Promise.all([...courseIds].map(async courseId => {
      const course = cat.courses.find(c => c.id === courseId);
      const status = statuses.find(s => Number(s.rowKey) === courseId);
      const quizzes = (await getCourseLessons(courseId)).filter(l => l.type === 'Quiz').map(l => {
        const mine = attempts.filter(a => a.lessonId === l.id);
        return { lessonId: l.id, title: l.title, attemptsUsed: mine.length, maxAttempts: l.maxAttempts, passed: mine.some(a => a.passed) };
      });
      return {
        courseId,
        title: course?.title ?? `Kurs ${courseId}`,
        mandatory: assignments.some(a => Number(a.rowKey) === courseId),
        status: status?.status ?? 'not_started',
        percent: status?.percent ?? 0,
        completedAt: status?.completedAt,
        validUntil: status?.validUntil,
        courseVersion: status?.courseVersion,
        quizzes
      };
    }));
    courses.sort((a, b) => a.title.localeCompare(b.title, 'de-CH'));
    return json({ user: { oid: user.id, name: user.displayName, upn: user.userPrincipalName }, courses });
  }, { admin: true })
});

interface IAction {
  user: string;
  action: 'reset' | 'revoke' | 'attempts';
  courseId: number;
  lessonId?: number;
  reason: string;
}

app.http('adminLearnerAction', {
  route: 'manage/learner/action',
  methods: ['POST'],
  authLevel: 'anonymous',
  handler: authed(async (req, admin) => {
    const body = await readJson<IAction>(req);
    const reason = (body.reason ?? '').trim();
    if (reason.length < 3) throw new HttpError(400, 'Bitte eine Begründung angeben.');
    const courseId = Number(body.courseId);
    if (!Number.isInteger(courseId) || courseId <= 0) throw new HttpError(400, 'Ungültige Kurs-ID.');
    const user = await resolveUser(body.user ?? '');
    const by = { oid: admin.oid, upn: admin.upn, note: reason };
    const course = (await getCatalog()).courses.find(c => c.id === courseId);

    if (body.action === 'reset') {
      await resetCourse(user.id, courseId, 'admin_reset', course?.version, by);
      return json({ ok: true, message: 'Kurs zurückgesetzt.' });
    }

    if (body.action === 'revoke') {
      const status = await getEntity<ICourseStatusEntity>('courseStatus', user.id, String(courseId));
      if (!status || status.status !== 'completed' || !status.completedAt) {
        throw new HttpError(409, 'Für diesen Kurs gibt es kein Zertifikat.');
      }
      const number = certificateNumber({
        oid: user.id, name: '', courseId, courseTitle: '', completedAt: status.completedAt, courseVersion: status.courseVersion
      });
      await audit({
        action: 'certificate_revoked', oid: user.id, upn: user.userPrincipalName, courseId, courseVersion: status.courseVersion,
        detail: { number, completedAt: status.completedAt, byOid: admin.oid, byUpn: admin.upn, note: reason }
      });
      await resetCourse(user.id, courseId, 'revoked', status.courseVersion, by);
      return json({ ok: true, message: `Zertifikat ${number} widerrufen, Kurs zurückgesetzt.` });
    }

    if (body.action === 'attempts') {
      const lessonId = Number(body.lessonId);
      const lesson = (await getCourseLessons(courseId)).find(l => l.id === lessonId && l.type === 'Quiz');
      if (!lesson) throw new HttpError(404, 'Quiz nicht gefunden.');
      const attempts = (await listPartition<IQuizAttemptEntity>('quizAttempts', user.id)).filter(a => a.lessonId === lessonId);
      if (attempts.some(a => a.passed)) throw new HttpError(409, 'Das Quiz ist bereits bestanden.');
      for (const a of attempts) await deleteEntity('quizAttempts', user.id, a.rowKey);
      await deleteEntity('quizSessions', user.id, String(lessonId));
      await audit({
        action: 'quiz_attempts_reset', oid: user.id, upn: user.userPrincipalName, courseId, lessonId, courseVersion: course?.version,
        detail: { removedAttempts: attempts.length, byOid: admin.oid, byUpn: admin.upn, note: reason }
      });
      return json({ ok: true, message: `${attempts.length} Versuche freigegeben.` });
    }

    throw new HttpError(400, 'Unbekannte Aktion.');
  }, { admin: true })
});
