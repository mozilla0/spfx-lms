import * as React from 'react';
import { PrimaryButton } from '@fluentui/react';
import * as strings from 'LernportalWebPartStrings';
import styles from '../Lernportal.module.scss';
import { format, formatDate, useApp } from '../AppContext';
import { ProgressBar, StatusBadge } from '../shared/Shared';
import CourseTile from './CourseTile';
import type { ICourseStatus } from '../../models';

function greeting(): string {
  const h = new Date().getHours();
  if (h < 11) return strings.GreetingMorning;
  if (h < 18) return strings.GreetingDay;
  return strings.GreetingEvening;
}

export default function StartView(): React.ReactElement {
  const { userDisplayName, dashboard, allCourses, navigate } = useApp();
  const firstName = userDisplayName.split(' ')[0];

  const mandatoryRef = React.useRef<HTMLElement>(null);
  const statusOf = (courseId: number): ICourseStatus | undefined =>
    dashboard.courses.find(c => c.courseId === courseId);

  const mandatory = dashboard.assignments
    .map(a => ({ assignment: a, course: allCourses.find(c => c.id === a.courseId), status: statusOf(a.courseId) }))
    .filter(x => x.course !== undefined)
    .sort((a, b) => (a.assignment.dueDate ?? '9999').localeCompare(b.assignment.dueDate ?? '9999'));

  const open = mandatory.filter(m => m.status?.status !== 'completed');
  const inProgress = dashboard.courses
    .filter(c => c.status === 'in_progress')
    .sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''));
  const certificates = dashboard.courses.filter(c => c.status === 'completed').length;

  const current = inProgress[0];
  const currentCourse = current ? allCourses.find(c => c.id === current.courseId) : undefined;
  const nextDue = open.find(o => o.assignment.dueDate)?.assignment.dueDate;

  // Kacheln: bei genau einem Kurs direkt dorthin, bei mehreren zur Liste, sonst in den Katalog
  const openMandatory = (): void => {
    if (open.length === 1) navigate({ view: 'course', courseId: open[0].assignment.courseId });
    else if (open.length > 1) mandatoryRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    else navigate({ view: 'catalog' });
  };
  const openInProgress = (): void => {
    if (inProgress.length === 1) navigate({ view: 'course', courseId: inProgress[0].courseId });
    else navigate({ view: 'catalog' });
  };

  const suggestions = allCourses.filter(c => !statusOf(c.id) || statusOf(c.id)?.status === 'not_started').slice(0, 6);

  return (
    <div className={styles.stack}>
      <div className={styles.row}>
        <div className={styles.main} style={{ gap: 16 }}>
          <h1 className={styles.h1}>{greeting()}, {firstName}</h1>
          <p className={styles.subtle} style={{ margin: 0, fontSize: 16 }}>
            {open.length > 0
              ? format(strings.MandatoryOpenSummary, open.length, nextDue ? formatDate(nextDue) : '–')
              : strings.NoMandatoryOpen}
          </p>
          <div className={styles.stats}>
            <button type="button" className={`${styles.stat} ${styles.statLink}`} onClick={openMandatory}>
              <strong>{open.length}</strong>{strings.StatMandatoryOpen}
            </button>
            <button type="button" className={`${styles.stat} ${styles.statLink}`} onClick={openInProgress}>
              <strong>{inProgress.length}</strong>{strings.StatInProgress}
            </button>
            <button type="button" className={`${styles.stat} ${styles.statLink}`} onClick={() => navigate({ view: 'certificates' })}>
              <strong>{certificates}</strong>{strings.StatCertificates}
            </button>
          </div>
        </div>

        <section className={`${styles.card} ${styles.side}`} style={{ gap: 10 }}>
          <span className={styles.subtle} style={{ fontSize: 12, fontWeight: 600, textTransform: 'uppercase' }}>
            {strings.ContinueLearning}
          </span>
          {current && currentCourse ? (
            <>
              <strong style={{ fontSize: 20 }}>{currentCourse.title}</strong>
              <ProgressBar percent={current.percent} />
              <div>
                <PrimaryButton
                  text={strings.Continue}
                  onClick={() => navigate({ view: 'player', courseId: current.courseId, lessonId: current.lastLessonId })}
                />
              </div>
            </>
          ) : (
            <p style={{ margin: 0 }}>{strings.NothingInProgress}</p>
          )}
        </section>
      </div>

      {mandatory.length > 0 && (
        <section className={styles.card} ref={mandatoryRef}>
          <h2 className={styles.h2}>{strings.NavMandatory}</h2>
          <div className={styles.list}>
            {mandatory.map(m => m.course && (
              <button
                key={m.course.id}
                type="button"
                className={styles.listRow}
                onClick={() => navigate({ view: 'course', courseId: m.assignment.courseId })}
              >
                <span className={styles.grow}>
                  <strong style={{ display: 'block' }}>{m.course.title}</strong>
                  <span className={styles.subtle} style={{ fontSize: 13 }}>
                    {m.course.durationMin > 0 ? `${m.course.durationMin} ${strings.Minutes}` : ''}
                  </span>
                </span>
                <StatusBadge status={m.status?.status ?? 'not_started'} dueDate={m.assignment.dueDate} />
                <span className={styles.subtle} style={{ width: 60, fontSize: 13 }}>
                  {m.status?.percent ?? 0} {strings.Percent}
                </span>
              </button>
            ))}
          </div>
        </section>
      )}

      {suggestions.length > 0 && (
        <section>
          <div className={styles.actions} style={{ justifyContent: 'space-between', marginBottom: 12 }}>
            <h2 className={styles.h2} style={{ margin: 0 }}>{strings.CatalogTitle}</h2>
            <button type="button" className={styles.chip} onClick={() => navigate({ view: 'catalog' })}>
              {strings.ShowAll}
            </button>
          </div>
          <div className={styles.catalog}>
            {suggestions.map(c => <CourseTile key={c.id} course={c} />)}
          </div>
        </section>
      )}
    </div>
  );
}
