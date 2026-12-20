import { app } from '@azure/functions';
import { authed, json } from '../lib/http.js';
import { getCatalog } from '../lib/catalog.js';
import { getDirectReports } from '../lib/team.js';
import { listPartition, type IAssignmentEntity, type ICourseStatusEntity } from '../lib/storage.js';

/**
 * Team-Übersicht für Vorgesetzte: Stand der Pflichtschulungen der direkt unterstellten Personen.
 * Bewusst ohne Quiz-Punkte, Versuche oder Lernzeit – nur, ob und bis wann erfüllt.
 */
app.http('teamOverview', {
  route: 'team/overview',
  methods: ['GET'],
  authLevel: 'anonymous',
  handler: authed(async (_req, user) => {
    const [members, catalog] = await Promise.all([getDirectReports(user.oid), getCatalog()]);
    const now = Date.now();

    const result = await Promise.all(members.map(async m => {
      const [assignments, statuses] = await Promise.all([
        listPartition<IAssignmentEntity>('assignments', m.id),
        listPartition<ICourseStatusEntity>('courseStatus', m.id)
      ]);
      const courses = assignments.flatMap(a => {
        const course = catalog.courses.find(c => c.id === Number(a.rowKey) && c.active);
        if (!course) return [];
        const s = statuses.find(x => x.rowKey === a.rowKey);
        const status = s?.status ?? 'not_started';
        const completed = status === 'completed';
        return [{
          courseId: course.id,
          title: course.title,
          status,
          percent: s?.percent ?? 0,
          dueDate: a.dueDate,
          overdue: !completed && !!a.dueDate && new Date(a.dueDate).getTime() < now,
          completedAt: s?.completedAt,
          validUntil: s?.validUntil,
          courseVersion: s?.courseVersion,
          outdatedVersion: completed && !!course.version && s?.courseVersion !== course.version
        }];
      });
      return { id: m.id, name: m.displayName, upn: m.upn, jobTitle: m.jobTitle, courses };
    }));

    return json({ generatedAt: new Date().toISOString(), members: result });
  })
});
