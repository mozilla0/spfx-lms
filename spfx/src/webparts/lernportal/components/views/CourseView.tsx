import * as React from 'react';
import { PrimaryButton, Icon } from '@fluentui/react';
import * as strings from 'LernportalWebPartStrings';
import styles from '../Lernportal.module.scss';
import { useApp } from '../AppContext';
import { ErrorBox, Loading, ProgressBar, StatusBadge } from '../shared/Shared';
import { isUnlocked, nextLesson, percentDone, useCourseData } from '../courseLogic';
import { lessonTypeLabel } from '../lessons/lessonTypes';

export default function CourseView(props: { courseId: number }): React.ReactElement {
  const { navigate, dashboard } = useApp();
  const { data, error, reloadProgress } = useCourseData(props.courseId);

  if (error) return <ErrorBox error={error} onRetry={() => { reloadProgress().catch(() => undefined); }} />;
  if (!data) return <Loading />;

  const { course, modules } = data.structure;
  const pct = percentDone(data);
  const next = nextLesson(data);
  const assignment = dashboard.assignments.find(a => a.courseId === course.id);
  const status = pct === 100 ? 'completed' : pct > 0 ? 'in_progress' : 'not_started';

  return (
    <div className={styles.stack}>
      <section
        className={course.imageUrl ? `${styles.hero} ${styles.heroImage}` : styles.hero}
        style={course.imageUrl ? {
          backgroundImage: `linear-gradient(90deg, rgba(11,14,18,.94) 0%, rgba(11,14,18,.82) 50%, rgba(11,14,18,.45) 100%), url("${encodeURI(course.imageUrl)}")`
        } : undefined}
      >
        <div className={styles.row} style={{ alignItems: 'flex-end' }}>
          <div className={styles.main} style={{ gap: 12 }}>
            <div className={styles.chips}>
              {course.mandatory && <span className={`${styles.badge} ${styles.badgeDue}`}>{strings.MandatoryBadge}</span>}
              {course.category && <span className={`${styles.badge} ${styles.badgeInfo}`}>{course.category}</span>}
            </div>
            <h1 className={styles.h1}>{course.title}</h1>
            {course.description && <p className={styles.heroText} style={{ margin: 0 }}>{course.description}</p>}
            <div className={`${styles.chips} ${styles.heroMeta}`}>
              <span className={styles.metaChip}><Icon iconName="Stack" aria-hidden="true" />{modules.length} {strings.Modules}</span>
              <span className={styles.metaChip}><Icon iconName="BulletedList" aria-hidden="true" />{data.lessons.length} {strings.Lessons}</span>
              {course.durationMin > 0 && (
                <span className={styles.metaChip}><Icon iconName="Clock" aria-hidden="true" />ca. {course.durationMin} {strings.Minutes}</span>
              )}
              {course.passPercent > 0 && (
                <span className={styles.metaChip}><Icon iconName="Trophy2" aria-hidden="true" />{strings.PassMark} {course.passPercent} {strings.Percent}</span>
              )}
            </div>
          </div>
          <div className={`${styles.card} ${styles.side} ${styles.heroSide}`} style={{ color: 'var(--lms-text, #323130)', gap: 12 }}>
            <strong>{strings.YourProgress}</strong>
            <ProgressBar percent={pct} />
            <StatusBadge status={status} dueDate={status === 'completed' ? undefined : assignment?.dueDate} />
            {next && (
              <div className={status === 'completed' ? undefined : styles.pulse}>
                <PrimaryButton
                  text={pct > 0 ? `${strings.Continue}: ${next.title}` : strings.StartCourse}
                  onClick={() => navigate({ view: 'player', courseId: course.id, lessonId: next.id })}
                />
              </div>
            )}
          </div>
        </div>
      </section>

      <div className={styles.row}>
        <div className={styles.main}>
          {course.goals.length > 0 && (
            <section className={styles.card}>
              <h2 className={styles.h2}>{strings.WhatYouLearn}</h2>
              <ul style={{ margin: 0, paddingLeft: 20, lineHeight: 1.7 }}>
                {course.goals.map(g => <li key={g}>{g}</li>)}
              </ul>
            </section>
          )}

          <section className={styles.card}>
            <h2 className={styles.h2}>{strings.CourseContent}</h2>
            {modules.map((m, idx) => {
              const done = m.lessons.filter(l => data.progress.get(l.id)?.status === 'completed').length;
              return (
                <div key={m.id} style={{ borderTop: idx === 0 ? 'none' : '1px solid var(--lms-border, #edebe9)', padding: '12px 0' }}>
                  <div className={styles.actions} style={{ justifyContent: 'space-between' }}>
                    <strong>{idx + 1} · {m.title}</strong>
                    <span className={styles.subtle} style={{ fontSize: 13 }}>{done}/{m.lessons.length}</span>
                  </div>
                  <div className={styles.outline} style={{ marginTop: 6 }}>
                    {m.lessons.map(l => {
                      const unlocked = isUnlocked(data, l);
                      const completed = data.progress.get(l.id)?.status === 'completed';
                      return (
                        <button
                          key={l.id}
                          type="button"
                          className={styles.outlineLesson}
                          disabled={!unlocked}
                          onClick={() => navigate({ view: 'player', courseId: course.id, lessonId: l.id })}
                        >
                          <Icon iconName={completed ? 'CheckMark' : unlocked ? 'CircleRing' : 'Lock'} aria-hidden="true" />
                          <span className={styles.grow} style={{ minWidth: 0 }}>{l.title}</span>
                          <span className={styles.subtle} style={{ fontSize: 13 }}>
                            {lessonTypeLabel(l.type)}{l.durationMin > 0 ? ` · ${l.durationMin} ${strings.Minutes}` : ''}
                          </span>
                          {!unlocked && <span className={styles.subtle} style={{ fontSize: 12 }}>{strings.Locked}</span>}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </section>
        </div>

        <aside className={styles.side}>
          <section className={styles.card}>
            <h2 className={styles.h2} style={{ fontSize: 18 }}>{strings.CourseInfo}</h2>
            <dl className={styles.dl}>
              {course.responsible && <><dt>{strings.Responsible}</dt><dd>{course.responsible}</dd></>}
              {course.version && <><dt>{strings.Version}</dt><dd>{course.version}</dd></>}
              {course.validMonths > 0 && <><dt>{strings.ValidMonths}</dt><dd>{course.validMonths} Monate</dd></>}
            </dl>
          </section>
          <section className={styles.cardHighlight}>
            <p style={{ margin: 0, fontSize: 14, lineHeight: 1.5 }}>
              {course.validMonths > 0
                ? `${strings.CertificateInfo} ${strings.ValidMonths}: ${course.validMonths} Monate.`
                : strings.CertificateInfo}
            </p>
          </section>
        </aside>
      </div>
    </div>
  );
}
