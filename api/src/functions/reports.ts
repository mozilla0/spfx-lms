import { app } from '@azure/functions';
import { authed, json } from '../lib/http.js';
import { getCatalog } from '../lib/catalog.js';
import { listAll, type IAssignmentEntity, type ICourseStatusEntity } from '../lib/storage.js';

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
        validUntil: s?.validUntil ?? ''
      };
    });

    if (req.query.get('format') === 'csv') {
      const header = Object.keys(rows[0] ?? { userId: '' });
      const cell = (v: unknown): string => {
        const t = String(v ?? '');
        return /[;"\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
      };
      const csv = '\uFEFF' + [header.join(';'), ...rows.map(r => header.map(h => cell((r as Record<string, unknown>)[h])).join(';'))].join('\r\n');
      return {
        status: 200,
        body: csv,
        headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="lms-abschluesse.csv"' }
      };
    }
    return json(rows);
  }, { admin: true })
});
