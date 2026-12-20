import { app } from '@azure/functions';
import { authed, intParam, json } from '../lib/http.js';
import { config } from '../lib/config.js';
import { getCourseProgress, toDto } from '../lib/progress.js';
import { listPartition, type IAssignmentEntity, type ICourseStatusEntity } from '../lib/storage.js';

/** Dashboard: Zuweisungen, Kursstatus und Admin-Flag der angemeldeten Person. */
app.http('meDashboard', {
  route: 'me/dashboard',
  methods: ['GET'],
  authLevel: 'anonymous',
  handler: authed(async (_req, user) => {
    const [assignments, courses] = await Promise.all([
      listPartition<IAssignmentEntity>('assignments', user.oid),
      listPartition<ICourseStatusEntity>('courseStatus', user.oid)
    ]);
    return json({
      isAdmin: user.roles.includes(config.adminRole),
      assignments: assignments.map(a => ({ courseId: Number(a.rowKey), dueDate: a.dueDate, assignedAt: a.assignedAt })),
      courses: courses.map(c => ({
        courseId: Number(c.rowKey),
        status: c.status,
        percent: c.percent,
        completedAt: c.completedAt,
        validUntil: c.validUntil,
        lastLessonId: c.lastLessonId,
        updatedAt: c.updatedAt
      }))
    });
  })
});

/** Fortschritt pro Lektion für einen Kurs. */
app.http('meCourseProgress', {
  route: 'me/courses/{courseId}/progress',
  methods: ['GET'],
  authLevel: 'anonymous',
  handler: authed(async (req, user) => {
    const courseId = intParam(req.params.courseId, 'courseId');
    const progress = await getCourseProgress(user.oid, courseId);
    return json(progress.map(toDto));
  })
});
