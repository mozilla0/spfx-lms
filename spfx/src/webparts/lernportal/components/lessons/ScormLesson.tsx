import * as React from 'react';
import { PrimaryButton, DefaultButton, Link } from '@fluentui/react';
import * as strings from 'LernportalWebPartStrings';
import styles from '../Lernportal.module.scss';
import { useApp } from '../AppContext';
import { ErrorBox } from '../shared/Shared';
import type { ILessonProps } from './lessonTypes';

/**
 * SCORM-Lektion: Der Launch-Link kommt vom SCORM-Dienst (OpenSCORM oder SCORM Cloud) über die API.
 * Der Inhalt läuft auf der Domain des Dienstes in einem iframe ohne Zugriff auf SharePoint.
 * Ergebnisse meldet der Dienst per Webhook an die API; «Stand aktualisieren» fragt sie zusätzlich ab.
 */
export default function ScormLesson(props: ILessonProps): React.ReactElement {
  const { api } = useApp();
  const [launchUrl, setLaunchUrl] = React.useState<string | undefined>(undefined);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<unknown>(undefined);

  const start = async (): Promise<void> => {
    setBusy(true);
    setError(undefined);
    try {
      const res = await api.launchScorm(props.courseId, props.lesson.id, window.location.href);
      setLaunchUrl(res.launchUrl);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  const refresh = async (): Promise<void> => {
    setBusy(true);
    setError(undefined);
    try {
      props.onProgress(await api.refreshScorm(props.courseId, props.lesson.id));
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  React.useEffect(() => {
    // Nach dem Schliessen des Trainings (Fokus zurück im Fenster) den Stand nachladen.
    if (!launchUrl) return;
    const onFocus = (): void => { refresh().catch(() => undefined); };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [launchUrl]);

  const p = props.progress;

  return (
    <div className={styles.stack} style={{ gap: 14 }}>
      <span className={`${styles.badge} ${styles.badgeInfo}`} style={{ alignSelf: 'flex-start' }}>
        {strings.LessonTypeScorm} · {props.lesson.scormProvider === 'scormcloud' ? strings.AdminProviderScormCloud : strings.AdminProviderOpenScorm}
      </span>
      {launchUrl ? (
        <div>
          <div className={styles.frameBar}>
            <span className={styles.grow}>{strings.ScormHint}</span>
            <Link href={launchUrl} target="_blank" rel="noopener noreferrer">{strings.OpenInNewTab}</Link>
          </div>
          <iframe
            className={styles.frameTall}
            src={launchUrl}
            title={props.lesson.title}
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-downloads"
            allow="fullscreen; autoplay"
          />
        </div>
      ) : (
        <p style={{ margin: 0 }}>{strings.ScormHint}</p>
      )}
      <dl className={styles.dl}>
        <dt>Status</dt>
        <dd>{p?.status === 'completed' ? strings.StatusCompleted : p?.status === 'in_progress' ? strings.StatusInProgress : strings.StatusNotStarted}</dd>
        {p?.score !== undefined && <><dt>{strings.ScormScore}</dt><dd>{Math.round(p.score)} %</dd></>}
        {p?.timeSeconds !== undefined && <><dt>{strings.ScormTime}</dt><dd>{Math.round(p.timeSeconds / 60)} {strings.Minutes}</dd></>}
      </dl>
      {error !== undefined && <ErrorBox error={error} />}
      <div className={styles.actions}>
        {!launchUrl && <PrimaryButton text={strings.ScormStart} disabled={busy} onClick={() => { start().catch(() => undefined); }} />}
        <DefaultButton text={strings.ScormRefresh} disabled={busy} onClick={() => { refresh().catch(() => undefined); }} />
      </div>
    </div>
  );
}
