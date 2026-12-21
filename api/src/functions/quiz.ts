import { app } from '@azure/functions';
import { HttpError, authed, intParam, json, readJson } from '../lib/http.js';
import type { IUser } from '../lib/auth.js';
import { getCatalog, getCourse, getLesson, getQuestions, type ILesson } from '../lib/catalog.js';
import { assertUnlocked, completeLesson } from '../lib/progress.js';
import { audit } from '../lib/audit.js';
import { drawQuestions, gradeQuiz, presentQuestions, type IDrawnQuestion } from '../lib/quizEngine.js';
import {
  deleteEntity, getEntity, listPartition, upsert,
  type IQuizAttemptEntity, type IQuizSessionEntity
} from '../lib/storage.js';

async function attemptsFor(oid: string, lessonId: number): Promise<IQuizAttemptEntity[]> {
  return (await listPartition<IQuizAttemptEntity>('quizAttempts', oid)).filter(a => a.lessonId === lessonId);
}

function parseDrawn(session: IQuizSessionEntity): IDrawnQuestion[] {
  try {
    return JSON.parse(session.drawn) as IDrawnQuestion[];
  } catch {
    return [];
  }
}

/**
 * Liefert die offene Quiz-Sitzung oder zieht eine neue.
 * Die gezogenen Fragen bleiben fix, bis der Versuch abgegeben ist – neu laden bringt keine neuen Fragen.
 */
async function getOrCreateSession(user: IUser, lesson: ILesson): Promise<IDrawnQuestion[]> {
  const existing = await getEntity<IQuizSessionEntity>('quizSessions', user.oid, String(lesson.id));
  if (existing) {
    const drawn = parseDrawn(existing);
    if (drawn.length > 0) return drawn;
  }
  const questions = await getQuestions(lesson.id);
  const drawn = drawQuestions(questions, lesson.questionCount, lesson.shuffle);
  await upsert<IQuizSessionEntity>('quizSessions', {
    partitionKey: user.oid,
    rowKey: String(lesson.id),
    drawn: JSON.stringify(drawn),
    createdAt: new Date().toISOString()
  });
  return drawn;
}

/** Fragen OHNE Lösungen, in der gezogenen Reihenfolge. */
app.http('quizGet', {
  route: 'quiz/{lessonId}',
  methods: ['GET'],
  authLevel: 'anonymous',
  handler: authed(async (req, user) => {
    const lessonId = intParam(req.params.lessonId, 'lessonId');
    const lesson = (await getCatalog()).lessons.find(l => l.id === lessonId);
    if (!lesson || lesson.type !== 'Quiz') throw new HttpError(404, 'Quiz nicht gefunden.');
    await assertUnlocked(user.oid, lesson.courseId, lessonId);

    const [course, attempts] = await Promise.all([getCourse(lesson.courseId), attemptsFor(user.oid, lessonId)]);
    const passed = attempts.some(a => a.passed);
    const base = {
      lessonId,
      passPercent: course?.passPercent ?? 80,
      maxAttempts: lesson.maxAttempts,
      partialCredit: lesson.partialCredit,
      attemptsUsed: attempts.length,
      passed
    };
    if (passed || attempts.length >= lesson.maxAttempts) {
      return json({ ...base, questions: [] });
    }

    const drawn = await getOrCreateSession(user, lesson);
    if (drawn.length === 0) throw new HttpError(409, 'Für dieses Quiz sind noch keine gültigen Fragen erfasst.');
    return json({ ...base, questions: presentQuestions(drawn, await getQuestions(lessonId)) });
  })
});

interface ISubmit {
  courseId: number;
  answers: Record<string, unknown>;
}

/** Bewertung serverseitig gegen die gezogene Sitzung. */
app.http('quizSubmit', {
  route: 'quiz/{lessonId}/submit',
  methods: ['POST'],
  authLevel: 'anonymous',
  handler: authed(async (req, user) => {
    const lessonId = intParam(req.params.lessonId, 'lessonId');
    const body = await readJson<ISubmit>(req);
    const courseId = intParam(String(body.courseId), 'courseId');
    const lesson = await getLesson(courseId, lessonId);
    if (lesson.type !== 'Quiz') throw new HttpError(400, 'Diese Lektion ist kein Quiz.');
    await assertUnlocked(user.oid, courseId, lessonId);

    const attempts = await attemptsFor(user.oid, lessonId);
    if (attempts.some(a => a.passed)) throw new HttpError(409, 'Dieses Quiz ist bereits bestanden.');
    if (attempts.length >= lesson.maxAttempts) throw new HttpError(409, 'Keine Versuche mehr übrig.');

    const session = await getEntity<IQuizSessionEntity>('quizSessions', user.oid, String(lessonId));
    const drawn = session ? parseDrawn(session) : [];
    if (drawn.length === 0) throw new HttpError(409, 'Die Quiz-Sitzung ist abgelaufen. Bitte die Lektion neu laden.');

    const [questions, course] = await Promise.all([getQuestions(lessonId), getCourse(courseId)]);
    const { percent, perQuestion, perQuestionScore } = gradeQuiz(
      drawn, questions, body.answers && typeof body.answers === 'object' ? body.answers : {}, lesson.partialCredit
    );
    const passed = percent >= (course?.passPercent ?? 80);
    const now = new Date();

    await upsert<IQuizAttemptEntity>('quizAttempts', {
      partitionKey: user.oid,
      rowKey: `${lessonId}_${now.getTime()}`,
      lessonId,
      percent,
      passed,
      createdAt: now.toISOString()
    });
    // Nächster Versuch bekommt neu gezogene Fragen
    await deleteEntity('quizSessions', user.oid, String(lessonId));

    await audit({
      action: 'quiz_submitted', oid: user.oid, upn: user.upn, courseId, lessonId, courseVersion: course?.version,
      detail: { percent, passed, attempt: attempts.length + 1, questionIds: drawn.map(d => d.id), passPercent: course?.passPercent, partialCredit: lesson.partialCredit }
    });

    if (passed) {
      await completeLesson(user, courseId, lessonId, { score: percent }, true);
    }

    return json({
      percent,
      passed,
      attemptsLeft: Math.max(0, lesson.maxAttempts - attempts.length - 1),
      perQuestion,
      perQuestionScore
    });
  })
});
