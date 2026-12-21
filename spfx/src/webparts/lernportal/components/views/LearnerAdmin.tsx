import * as React from 'react';
import { DefaultButton, MessageBar, MessageBarType, PrimaryButton, SearchBox, TextField } from '@fluentui/react';
import * as strings from 'LernportalWebPartStrings';
import styles from '../Lernportal.module.scss';
import { format, formatDate, useApp } from '../AppContext';
import { ErrorBox, StatusBadge } from '../shared/Shared';
import type { ILearnerAction, ILearnerOverview } from '../../models';

interface IPending {
  action: ILearnerAction['action'];
  courseId: number;
  lessonId?: number;
  label: string;
}

/** Lernende verwalten: Kurs zurücksetzen, Zertifikat widerrufen, Quiz-Versuche freigeben (nur LMS-Admins). */
export default function LearnerAdmin(): React.ReactElement {
  const { api, refresh } = useApp();
  const [query, setQuery] = React.useState('');
  const [data, setData] = React.useState<ILearnerOverview | undefined>(undefined);
  const [pending, setPending] = React.useState<IPending | undefined>(undefined);
  const [reason, setReason] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<unknown>(undefined);
  const [done, setDone] = React.useState<string | undefined>(undefined);

  const load = async (user: string): Promise<void> => {
    setBusy(true);
    setError(undefined);
    try {
      setData(await api.getLearner(user));
    } catch (e) {
      setData(undefined);
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  const confirm = async (): Promise<void> => {
    if (!data || !pending) return;
    setBusy(true);
    setError(undefined);
    try {
      const res = await api.learnerAction({
        user: data.user.oid, action: pending.action, courseId: pending.courseId, lessonId: pending.lessonId, reason
      });
      setDone(res.message);
      setPending(undefined);
      setReason('');
      await load(data.user.oid);
      refresh().catch(() => undefined); // eigener Stand, falls man sich selbst zurückgesetzt hat
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  const ask = (p: IPending): void => {
    setDone(undefined);
    setReason('');
    setPending(p);
  };

  return (
    <section className={styles.card}>
      <h2 className={styles.h2}>{strings.LearnerTitle}</h2>
      <p className={styles.subtle} style={{ margin: 0 }}>{strings.LearnerIntro}</p>
      <SearchBox
        placeholder={strings.LearnerSearch}
        value={query}
        onChange={(_e, v) => setQuery(v ?? '')}
        onSearch={v => { setDone(undefined); setPending(undefined); load(v).catch(() => undefined); }}
        disabled={busy}
      />

      {data && (
        <>
          <strong>{data.user.name} <span className={styles.subtle} style={{ fontWeight: 400 }}>{data.user.upn}</span></strong>
          {data.courses.length === 0 && <MessageBar>{strings.LearnerNoCourses}</MessageBar>}
          <div className={styles.list}>
            {data.courses.map(c => (
              <div key={c.courseId} className={styles.listRow} style={{ flexWrap: 'wrap', cursor: 'default' }}>
                <span className={styles.grow}>
                  <strong style={{ display: 'block' }}>{c.title}</strong>
                  <span className={styles.subtle} style={{ fontSize: 13 }}>
                    {c.percent} {strings.Percent}
                    {c.completedAt ? ` · ${strings.StatusCompleted} ${formatDate(c.completedAt)}` : ''}
                    {c.validUntil ? ` · ${format(strings.ValidUntil, formatDate(c.validUntil))}` : ''}
                    {c.courseVersion ? ` · ${format(strings.CourseVersionLabel, c.courseVersion)}` : ''}
                    {c.mandatory ? ` · ${strings.MandatoryBadge}` : ''}
                  </span>
                </span>
                <StatusBadge status={c.status} />
                <div className={styles.actions} style={{ width: '100%' }}>
                  {c.status !== 'not_started' && (
                    <DefaultButton
                      text={strings.LearnerReset}
                      disabled={busy}
                      onClick={() => ask({ action: 'reset', courseId: c.courseId, label: `${strings.LearnerReset}: ${c.title}` })}
                    />
                  )}
                  {c.status === 'completed' && (
                    <DefaultButton
                      text={strings.LearnerRevoke}
                      disabled={busy}
                      onClick={() => ask({ action: 'revoke', courseId: c.courseId, label: `${strings.LearnerRevoke}: ${c.title}` })}
                    />
                  )}
                  {c.quizzes.filter(q => !q.passed && q.attemptsUsed > 0).map(q => (
                    <DefaultButton
                      key={q.lessonId}
                      text={format(strings.LearnerAttempts, q.title, q.attemptsUsed, q.maxAttempts)}
                      disabled={busy}
                      onClick={() => ask({ action: 'attempts', courseId: c.courseId, lessonId: q.lessonId, label: `${strings.LearnerAttemptsShort}: ${q.title}` })}
                    />
                  ))}
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      {pending && (
        <div className={styles.courseDone} role="dialog" aria-label={pending.label} style={{ flexDirection: 'column', alignItems: 'stretch' }}>
          <strong>{pending.label}</strong>
          <span className={styles.subtle}>
            {pending.action === 'revoke' ? strings.LearnerRevokeHint : pending.action === 'reset' ? strings.LearnerResetHint : strings.LearnerAttemptsHint}
          </span>
          <TextField
            label={strings.LearnerReason}
            required
            multiline
            rows={2}
            value={reason}
            onChange={(_e, v) => setReason(v ?? '')}
          />
          <div className={styles.actions}>
            <PrimaryButton text={strings.LearnerConfirm} disabled={busy || reason.trim().length < 3} onClick={() => { confirm().catch(() => undefined); }} />
            <DefaultButton text={strings.LearnerCancel} disabled={busy} onClick={() => setPending(undefined)} />
          </div>
        </div>
      )}

      {error !== undefined && <ErrorBox error={error} />}
      {done && <MessageBar messageBarType={MessageBarType.success}>{done}</MessageBar>}
    </section>
  );
}
