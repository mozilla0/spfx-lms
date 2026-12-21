import * as React from 'react';
import { PrimaryButton, DefaultButton, Icon, MessageBar, MessageBarType } from '@fluentui/react';
import * as strings from 'LernportalWebPartStrings';
import styles from '../Lernportal.module.scss';
import { useApp } from '../AppContext';
import { ErrorBox, Loading, ProgressBar } from '../shared/Shared';
import { isUnlocked, nextLesson, percentDone, useCourseData } from '../courseLogic';
import LessonContent from '../lessons/LessonContent';
import { lessonTypeLabel } from '../lessons/lessonTypes';
import type { ILessonProgress } from '../../models';

/** Typen, die über den Button «Lektion abschliessen» erledigt werden. */
const MANUAL_TYPES = ['Video', 'Text', 'Seite', 'Datei'];

export default function PlayerView(props: { courseId: number; lessonId?: number }): React.ReactElement {
  const { api, navigate, refresh } = useApp();
  const { data, error, reloadProgress, setLessonProgress } = useCourseData(props.courseId);
  const [busy, setBusy] = React.useState(false);
  const [actionError, setActionError] = React.useState<unknown>(undefined);

  const lesson = data
    ? (props.lessonId !== undefined ? data.lessons.find(l => l.id === props.lessonId) : nextLesson(data))
    : undefined;

  // Beim Öffnen einer Lektion «in Bearbeitung» und «zuletzt geöffnet» setzen.
  React.useEffect(() => {
    if (!data || !lesson || !isUnlocked(data, lesson)) return;
    if (data.progress.get(lesson.id)?.status === 'completed') return;
    api.startLesson(props.courseId, lesson.id)
      .then(p => setLessonProgress(p))
      .catch(() => undefined);
  }, [lesson?.id, !!data]);

  if (error) return <ErrorBox error={error} onRetry={() => { reloadProgress().catch(() => undefined); }} />;
  if (!data) return <Loading />;
  if (!lesson) return <MessageBar>Dieser Kurs enthält noch keine Lektionen.</MessageBar>;

  const { course, modules } = data.structure;
  const unlocked = isUnlocked(data, lesson);
  const progress = data.progress.get(lesson.id);
  const completed = progress?.status === 'completed';
  const idx = data.lessons.findIndex(l => l.id === lesson.id);
  const following = data.lessons[idx + 1];
  const courseDone = percentDone(data) === 100;
  // Nach dem Abschluss: nächste Lektion, sonst die erste noch offene (z. B. übersprungene) Lektion
  const firstOpen = data.lessons.find(l => l.id !== lesson.id && data.progress.get(l.id)?.status !== 'completed' && isUnlocked(data, l));
  const continueTo = following && isUnlocked(data, following) ? following : firstOpen;

  const onProgress = (p: ILessonProgress): void => {
    setLessonProgress(p);
    if (p.status === 'completed') refresh().catch(() => undefined);
  };

  const completeManual = async (): Promise<void> => {
    setBusy(true);
    setActionError(undefined);
    try {
      onProgress(await api.completeLesson(props.courseId, lesson.id));
    } catch (e) {
      setActionError(e);
    } finally {
      setBusy(false);
    }
  };

  const downloadCertificate = async (): Promise<void> => {
    setBusy(true);
    setActionError(undefined);
    try {
      await api.downloadCertificate(course.id);
    } catch (e) {
      setActionError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={styles.stack}>
      <div className={styles.actions} style={{ justifyContent: 'space-between' }}>
        <DefaultButton
          iconProps={{ iconName: 'Back' }}
          text={course.title}
          onClick={() => navigate({ view: 'course', courseId: course.id })}
        />
        <div style={{ minWidth: 240 }}><ProgressBar percent={percentDone(data)} /></div>
      </div>

      <div className={styles.row}>
        <nav className={`${styles.card} ${styles.side}`} aria-label={strings.CourseContent} style={{ gap: 0 }}>
          <h2 className={styles.h2} style={{ fontSize: 16 }}>{strings.CourseContent}</h2>
          <div className={styles.outline}>
            {modules.map((m, mi) => (
              <React.Fragment key={m.id}>
                <div className={styles.outlineModule}>{mi + 1} · {m.title}</div>
                {m.lessons.map(l => {
                  const lUnlocked = isUnlocked(data, l);
                  const lDone = data.progress.get(l.id)?.status === 'completed';
                  const active = l.id === lesson.id;
                  return (
                    <button
                      key={l.id}
                      type="button"
                      className={`${styles.outlineLesson} ${active ? styles.outlineActive : ''}`}
                      disabled={!lUnlocked}
                      aria-current={active ? 'page' : undefined}
                      onClick={() => navigate({ view: 'player', courseId: course.id, lessonId: l.id })}
                    >
                      <Icon iconName={lDone ? 'CheckMark' : active ? 'Play' : lUnlocked ? 'CircleRing' : 'Lock'} aria-hidden="true" />
                      <span>{l.title}</span>
                    </button>
                  );
                })}
              </React.Fragment>
            ))}
          </div>
        </nav>

        <main className={`${styles.card} ${styles.main}`} style={{ gap: 16 }}>
          <span className={styles.subtle} style={{ fontSize: 13 }}>
            {lessonTypeLabel(lesson.type)}{lesson.durationMin > 0 ? ` · ${lesson.durationMin} ${strings.Minutes}` : ''}
          </span>
          <h1 className={styles.h1} style={{ fontSize: 26 }}>{lesson.title}</h1>

          {!unlocked ? (
            <MessageBar messageBarType={MessageBarType.blocked}>{strings.Locked}</MessageBar>
          ) : (
            <LessonContent courseId={course.id} lesson={lesson} progress={progress} onProgress={onProgress} />
          )}

          {actionError !== undefined && <ErrorBox error={actionError} />}

          {unlocked && courseDone && completed && (
            <div className={styles.courseDone} role="status">
              <Icon iconName="Ribbon" aria-hidden="true" className={styles.courseDoneIcon} />
              <div className={styles.main} style={{ gap: 4 }}>
                <strong>{strings.CourseCompletedTitle}</strong>
                <span>{strings.CourseCompletedText}</span>
              </div>
              <div className={styles.actions}>
                <div className={styles.pulse}>
                  <PrimaryButton
                    iconProps={{ iconName: 'PDF' }}
                    text={strings.DownloadPdf}
                    disabled={busy}
                    onClick={() => { downloadCertificate().catch(() => undefined); }}
                  />
                </div>
                <DefaultButton text={strings.ToCertificates} onClick={() => navigate({ view: 'certificates' })} />
                <DefaultButton text={strings.BackToCourse} onClick={() => navigate({ view: 'course', courseId: course.id })} />
              </div>
            </div>
          )}

          {unlocked && !(courseDone && completed) && (
            <div className={styles.actions}>
              {MANUAL_TYPES.indexOf(lesson.type) >= 0 && !completed && (
                <PrimaryButton text={strings.CompleteLesson} disabled={busy} onClick={() => { completeManual().catch(() => undefined); }} />
              )}
              {completed && (
                <span className={`${styles.badge} ${styles.badgeDone}`}>{strings.LessonCompleted}</span>
              )}
              {completed && continueTo && (
                <div className={styles.pulse}>
                  <PrimaryButton
                    text={`${continueTo.id === following?.id ? strings.NextLesson : strings.Continue}: ${continueTo.title}`}
                    onClick={() => navigate({ view: 'player', courseId: course.id, lessonId: continueTo.id })}
                  />
                </div>
              )}
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
