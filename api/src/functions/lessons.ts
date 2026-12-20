import { app } from '@azure/functions';
import { authed, intParam, json, readJson } from '../lib/http.js';
import { completeLesson, startLesson } from '../lib/progress.js';

interface IBody {
  courseId: number;
  doneStep?: string;
}

/** Lektion geöffnet: Status «in Bearbeitung», zuletzt geöffnete Lektion merken. */
app.http('lessonStart', {
  route: 'lessons/{lessonId}/start',
  methods: ['POST'],
  authLevel: 'anonymous',
  handler: authed(async (req, user) => {
    const lessonId = intParam(req.params.lessonId, 'lessonId');
    const body = await readJson<IBody>(req);
    return json(await startLesson(user, intParam(String(body.courseId), 'courseId'), lessonId));
  })
});

/** Lektion abschliessen (Video, Text, Seite, Datei) bzw. Schritt einer LP-Playlist bestätigen. */
app.http('lessonComplete', {
  route: 'lessons/{lessonId}/complete',
  methods: ['POST'],
  authLevel: 'anonymous',
  handler: authed(async (req, user) => {
    const lessonId = intParam(req.params.lessonId, 'lessonId');
    const body = await readJson<IBody>(req);
    const doneStep = typeof body.doneStep === 'string' ? body.doneStep.slice(0, 200) : undefined;
    return json(await completeLesson(user, intParam(String(body.courseId), 'courseId'), lessonId, { doneStep }));
  })
});
