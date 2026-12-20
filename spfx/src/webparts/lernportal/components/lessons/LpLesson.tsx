import * as React from 'react';
import { Link, PrimaryButton, DefaultButton, MessageBar } from '@fluentui/react';
import * as strings from 'LernportalWebPartStrings';
import styles from '../Lernportal.module.scss';
import { useApp } from '../AppContext';
import { ErrorBox } from '../shared/Shared';
import { safeUrl, type ILessonProps } from './lessonTypes';

/**
 * Lektion aus Microsoft 365 Learning Pathways: Die Assets einer Playlist werden als Schritte gezeigt.
 * Jeder Schritt wird einzeln bestätigt; sind alle erledigt, gilt die Lektion als abgeschlossen.
 * Viele Microsoft-Seiten lassen sich nicht einbetten, darum gibt es immer «In neuem Tab öffnen».
 */
export default function LpLesson(props: ILessonProps): React.ReactElement {
  const { api } = useApp();
  const assets = props.lesson.lpAssets;
  const done = new Set(props.progress?.doneSteps ?? []);
  const firstOpen = assets.findIndex(a => !done.has(a.id));
  const [index, setIndex] = React.useState(firstOpen >= 0 ? firstOpen : 0);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<unknown>(undefined);

  if (assets.length === 0) {
    return <MessageBar>Diese Lektion enthält noch keine Schritte. Bitte den Learning-Pathways-Import ausführen.</MessageBar>;
  }

  const asset = assets[Math.min(index, assets.length - 1)];
  const url = safeUrl(asset.url);

  const confirmStep = async (): Promise<void> => {
    setBusy(true);
    setError(undefined);
    try {
      const p = await api.completeLesson(props.courseId, props.lesson.id, asset.id);
      props.onProgress(p);
      if (index < assets.length - 1) setIndex(index + 1);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={styles.stack} style={{ gap: 14 }}>
      <span className={`${styles.badge} ${styles.badgeInfo}`} style={{ alignSelf: 'flex-start' }}>{strings.LpSource}</span>
      <ol className={styles.steps}>
        {assets.map((a, i) => (
          <li key={a.id}>
            <button
              type="button"
              className={`${done.has(a.id) ? styles.stepDone : ''} ${i === index ? styles.stepActive : ''}`}
              aria-current={i === index ? 'step' : undefined}
              onClick={() => setIndex(i)}
            >
              <strong style={{ display: 'block' }}>{done.has(a.id) ? '✓ ' : ''}Schritt {i + 1}</strong>
              {a.title}
            </button>
          </li>
        ))}
      </ol>
      <div>
        <div className={styles.frameBar}>
          <span className={styles.grow}>{asset.title}</span>
          {url && <Link href={url} target="_blank" rel="noopener noreferrer">{strings.OpenInNewTab}</Link>}
        </div>
        {url && <iframe className={styles.frameTall} src={url} title={asset.title} />}
      </div>
      {error !== undefined && <ErrorBox error={error} />}
      <div className={styles.actions}>
        <PrimaryButton text={strings.LpStepDone} disabled={busy || done.has(asset.id)} onClick={() => { confirmStep().catch(() => undefined); }} />
        {index > 0 && <DefaultButton text={strings.Back} onClick={() => setIndex(index - 1)} />}
      </div>
    </div>
  );
}
