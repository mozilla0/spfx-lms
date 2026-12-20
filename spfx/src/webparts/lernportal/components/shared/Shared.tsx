import * as React from 'react';
import { MessageBar, MessageBarType, Spinner, SpinnerSize, PrimaryButton } from '@fluentui/react';
import * as strings from 'LernportalWebPartStrings';
import styles from '../Lernportal.module.scss';
import { format, formatDate } from '../AppContext';
import type { ProgressStatus } from '../../models';

export function ProgressBar(props: { percent: number; label?: string }): React.ReactElement {
  const pct = Math.max(0, Math.min(100, Math.round(props.percent)));
  return (
    <div className={styles.progress}>
      <div
        className={styles.progressTrack}
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        aria-label={props.label ?? strings.YourProgress}
      >
        <div className={styles.progressBar} style={{ width: `${pct}%` }} />
      </div>
      <span className={styles.subtle} style={{ fontSize: 13 }}>{pct} {strings.Percent}</span>
    </div>
  );
}

export function StatusBadge(props: { status: ProgressStatus; dueDate?: string }): React.ReactElement {
  if (props.status === 'completed') {
    return <span className={`${styles.badge} ${styles.badgeDone}`}>{strings.StatusCompleted}</span>;
  }
  if (props.dueDate) {
    const overdue = new Date(props.dueDate).getTime() < Date.now();
    return overdue
      ? <span className={`${styles.badge} ${styles.badgeOverdue}`}>{strings.StatusOverdue}</span>
      : <span className={`${styles.badge} ${styles.badgeDue}`}>{format(strings.DueOn, formatDate(props.dueDate))}</span>;
  }
  return (
    <span className={`${styles.badge} ${styles.badgeInfo}`}>
      {props.status === 'in_progress' ? strings.StatusInProgress : strings.StatusNotStarted}
    </span>
  );
}

export function Loading(): React.ReactElement {
  return <Spinner size={SpinnerSize.large} label={strings.Loading} style={{ padding: 40 }} />;
}

export function ErrorBox(props: { error: unknown; onRetry?: () => void }): React.ReactElement {
  const message = props.error instanceof Error ? props.error.message : String(props.error);
  return (
    <MessageBar messageBarType={MessageBarType.error} isMultiline>
      <strong>{strings.ErrorTitle}</strong>
      <div>{message}</div>
      {props.onRetry && (
        <PrimaryButton style={{ marginTop: 8 }} onClick={props.onRetry}>{strings.Retry}</PrimaryButton>
      )}
    </MessageBar>
  );
}

/** Lädt Daten asynchron und liefert Zustand für Laden/Fehler/Ergebnis. */
export function useAsync<T>(loader: () => Promise<T>, deps: React.DependencyList): {
  data: T | undefined; error: unknown; loading: boolean; reload: () => void;
} {
  const [data, setData] = React.useState<T | undefined>(undefined);
  const [error, setError] = React.useState<unknown>(undefined);
  const [loading, setLoading] = React.useState(true);
  const [tick, setTick] = React.useState(0);

  React.useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(undefined);
    loader()
      .then(result => { if (!cancelled) { setData(result); setLoading(false); } })
      .catch((e: unknown) => { if (!cancelled) { setError(e); setLoading(false); } });
    return () => { cancelled = true; };
  }, [...deps, tick]);

  return { data, error, loading, reload: () => setTick(t => t + 1) };
}
