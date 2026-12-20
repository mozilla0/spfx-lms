import { app } from '@azure/functions';
import { HttpError, authed, intParam, json, readJson } from '../lib/http.js';
import { getCatalog, getCourse, getLesson, getQuestions } from '../lib/catalog.js';
import { assertUnlocked, completeLesson } from '../lib/progress.js';
import { listPartition, upsert, type IQuizAttemptEntity } from '../lib/storage.js';

async function attemptsFor(oid: string, lessonId: number): Promise<IQuizAttemptEntity[]> {
  return (await listPartition<IQuizAttemptEntity>('quizAttempts', oid)).filter(a => a.lessonId === lessonId);
}

/** Fragen OHNE Lösungen. */
app.http('quizGet', {
  route: 'quiz/{lessonId}',
  methods: ['GET'],
  authLevel: 'anonymous',
  handler: authed(async (req, user) => {
    const lessonId = intParam(req.params.lessonId, 'lessonId');
    const lesson = (await getCatalog()).lessons.find(l => l.id === lessonId);
    if (!lesson || lesson.type !== 'Quiz') throw new HttpError(404, 'Quiz nicht gefunden.');
    await assertUnlocked(user.oid, lesson.courseId, lessonId);

    const [questions, course, attempts] = await Promise.all([
      getQuestions(lessonId),
      getCourse(lesson.courseId),
      attemptsFor(user.oid, lessonId)
    ]);
    return json({
      lessonId,
      passPercent: course?.passPercent ?? 80,
      maxAttempts: lesson.maxAttempts,
      attemptsUsed: attempts.length,
      questions: questions.map(q => ({ id: q.id, text: q.text, answers: q.answers, multiple: q.correct.length > 1 }))
    });
  })
});

interface ISubmit {
  courseId: number;
  answers: Record<string, number[]>;
}

/** Bewertung serverseitig: pro Frage alles oder nichts, Ergebnis in Prozent. */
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

    const [questions, course] = await Promise.all([getQuestions(lessonId), getCourse(courseId)]);
    if (questions.length === 0) throw new HttpError(409, 'Für dieses Quiz sind noch keine Fragen erfasst.');

    const perQuestion: Record<number, boolean> = {};
    for (const q of questions) {
      const given = Array.isArray(body.answers?.[String(q.id)]) ? body.answers[String(q.id)].map(Number) : [];
      const a = [...new Set(given)].sort((x, y) => x - y);
      const c = [...q.correct].sort((x, y) => x - y);
      perQuestion[q.id] = a.length === c.length && a.every((v, i) => v === c[i]);
    }
    const correct = Object.values(perQuestion).filter(Boolean).length;
    const percent = Math.round((correct / questions.length) * 100);
    const passed = percent >= (course?.passPercent ?? 80);
    const now = new Date().toISOString();

    await upsert<IQuizAttemptEntity>('quizAttempts', {
      partitionKey: user.oid,
      rowKey: `${lessonId}_${Date.now()}`,
      lessonId,
      percent,
      passed,
      createdAt: now
    });

    if (passed) {
      await completeLesson(user, courseId, lessonId, { score: percent }, true);
    }

    return json({
      percent,
      passed,
      attemptsLeft: Math.max(0, lesson.maxAttempts - attempts.length - 1),
      perQuestion
    });
  })
});
