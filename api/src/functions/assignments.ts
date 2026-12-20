import { app, type InvocationContext, type Timer } from '@azure/functions';
import { config } from '../lib/config.js';
import { getCatalog } from '../lib/catalog.js';
import { graph, graphAll } from '../lib/graph.js';
import { resetCourse } from '../lib/progress.js';
import { audit } from '../lib/audit.js';
import {
  getEntity, listAll, upsert,
  type IAssignmentEntity, type ICourseStatusEntity
} from '../lib/storage.js';

interface IGraphUser {
  id: string;
  displayName?: string;
  userPrincipalName?: string;
  mail?: string;
  accountEnabled?: boolean;
}

function addDays(d: Date, days: number): Date {
  const r = new Date(d);
  r.setDate(r.getDate() + days);
  return r;
}

/**
 * Täglich 05:15 (Zeitzone der Function App, siehe docs/einrichtung.md):
 * 1. Mitglieder der Pflichtgruppen jedes Pflichtkurses einschreiben (Frist = heute + LmsFristTage).
 * 2. Abgelaufene Zertifikate und – falls im Kurs verlangt – Abschlüsse einer älteren Kursversion:
 *    Fortschritt zurücksetzen und neu zuweisen.
 * 3. Optional Erinnerungen per Mail (LMS_REMINDER_SENDER).
 */
app.timer('assignmentSync', {
  schedule: '0 15 5 * * *',
  handler: async (_timer: Timer, ctx: InvocationContext) => {
    const catalog = await getCatalog(true);
    const now = new Date();
    let created = 0;
    let recertified = 0;
    let reminded = 0;

    for (const course of catalog.courses.filter(c => c.active && c.mandatory && c.groupIds.length > 0)) {
      for (const groupId of course.groupIds) {
        let members: IGraphUser[];
        try {
          members = await graphAll<IGraphUser>(
            `/groups/${groupId}/transitiveMembers/microsoft.graph.user?$select=id,displayName,userPrincipalName,mail,accountEnabled&$top=999`
          );
        } catch (e) {
          ctx.error(`Gruppe ${groupId} (Kurs ${course.id}) konnte nicht gelesen werden: ${(e as Error).message}`);
          continue;
        }
        for (const m of members.filter(u => u.accountEnabled !== false)) {
          const existing = await getEntity<IAssignmentEntity>('assignments', m.id, String(course.id));
          if (!existing) {
            await upsert<IAssignmentEntity>('assignments', {
              partitionKey: m.id,
              rowKey: String(course.id),
              assignedAt: now.toISOString(),
              dueDate: addDays(now, course.dueDays).toISOString(),
              groupId,
              userName: m.displayName,
              upn: m.mail ?? m.userPrincipalName
            });
            await audit({
              action: 'assignment_created', oid: m.id, upn: m.mail ?? m.userPrincipalName, courseId: course.id,
              courseVersion: course.version, detail: { groupId, dueDays: course.dueDays }
            });
            created++;
          }
        }
      }
    }

    // Rezertifizierung und neue Kursversionen
    const statuses = await listAll<ICourseStatusEntity>('courseStatus');
    for (const s of statuses.filter(x => x.status === 'completed')) {
      const course = catalog.courses.find(c => c.id === Number(s.rowKey));
      if (!course?.mandatory || !course.active) continue;
      const expired = !!s.validUntil && new Date(s.validUntil) < now;
      const outdated = course.forceNewVersion && !!course.version && s.courseVersion !== course.version;
      if (!expired && !outdated) continue;
      // Nur Personen, die den Kurs als Pflicht zugewiesen haben
      const assigned = await getEntity<IAssignmentEntity>('assignments', s.partitionKey, s.rowKey);
      if (!assigned) continue;
      await resetCourse(s.partitionKey, course.id, expired ? 'recertification' : 'new_version', s.courseVersion);
      const a = assigned;
      await upsert<IAssignmentEntity>('assignments', {
        partitionKey: s.partitionKey,
        rowKey: s.rowKey,
        assignedAt: now.toISOString(),
        dueDate: addDays(now, course.dueDays).toISOString(),
        groupId: a?.groupId,
        userName: a?.userName ?? s.userName,
        upn: a?.upn ?? s.upn
      });
      recertified++;
    }

    // Erinnerungen: fällig in ≤ 7 Tagen oder überfällig, höchstens einmal pro Woche
    if (config.reminderSender) {
      const done = new Set(statuses.filter(s => s.status === 'completed').map(s => `${s.partitionKey}|${s.rowKey}`));
      const assignments = await listAll<IAssignmentEntity>('assignments');
      for (const a of assignments) {
        if (!a.dueDate || !a.upn || done.has(`${a.partitionKey}|${a.rowKey}`)) continue;
        const due = new Date(a.dueDate);
        if (due > addDays(now, 7)) continue;
        if (a.lastReminderAt && new Date(a.lastReminderAt) > addDays(now, -7)) continue;
        const course = catalog.courses.find(c => c.id === Number(a.rowKey));
        if (!course?.active) continue;
        try {
          await sendReminder(a, course.title, due);
          a.lastReminderAt = now.toISOString();
          await upsert('assignments', a);
          reminded++;
        } catch (e) {
          ctx.error(`Erinnerung an ${a.upn} fehlgeschlagen: ${(e as Error).message}`);
        }
      }
    }

    ctx.log(`Zuweisungen: ${created} neu, ${recertified} zurückgesetzt (Ablauf oder neue Version), ${reminded} Erinnerungen.`);
  }
});

async function sendReminder(a: IAssignmentEntity, courseTitle: string, due: Date): Promise<void> {
  const date = due.toLocaleDateString('de-CH', { timeZone: 'Europe/Zurich' });
  const overdue = due < new Date();
  const link = config.portalUrl ? `${config.portalUrl.replace(/\/$/, '')}#lms/kurs/${a.rowKey}` : '';
  const esc = (s: string): string => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] ?? c));
  await graph(`/users/${encodeURIComponent(config.reminderSender)}/sendMail`, {
    method: 'POST',
    body: {
      message: {
        subject: overdue ? `Überfällig: ${courseTitle}` : `Erinnerung: ${courseTitle} bis ${date}`,
        body: {
          contentType: 'HTML',
          content:
            `<p>Guten Tag${a.userName ? ` ${esc(a.userName)}` : ''}</p>` +
            `<p>Die Pflichtschulung <strong>${esc(courseTitle)}</strong> ${overdue ? 'war' : 'ist'} bis am ${date} abzuschliessen.</p>` +
            (link ? `<p><a href="${esc(link)}">Zum Kurs im Lernportal</a></p>` : '') +
            '<p>Freundliche Grüsse<br>Lernportal</p>'
        },
        toRecipients: [{ emailAddress: { address: a.upn } }]
      },
      saveToSentItems: false
    }
  });
}
