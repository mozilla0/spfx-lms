import * as React from 'react';
import { DefaultButton, MessageBar, MessageBarType, NormalPeoplePicker, Persona, PersonaSize, PrimaryButton, TextField, type IPersonaProps } from '@fluentui/react';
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
  const [selected, setSelected] = React.useState<IPersonaProps[]>([]);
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
    <section className={`${styles.card} ${styles.learnerCard}`}>
      <div>
        <h2 className={styles.h2} style={{ marginBottom: 6 }}>{strings.LearnerTitle}</h2>
        <p className={styles.subtle} style={{ margin: 0, lineHeight: 1.5 }}>{strings.LearnerIntro}</p>
      </div>
      <NormalPeoplePicker
        itemLimit={1}
        selectedItems={selected}
        inputProps={{ placeholder: selected.length ? '' : strings.LearnerPickerHint, 'aria-label': strings.LearnerPickerHint }}
        pickerSuggestionsProps={{ noResultsFoundText: strings.LearnerNoSuggestions, loadingText: '…' }}
        resolveDelay={250}
        onResolveSuggestions={async (filter: string): Promise<IPersonaProps[]> => {
          if (filter.trim().length < 2) return [];
          try {
            const users = await api.searchUsers(filter);
            return users.map(u => ({ key: u.oid, text: u.name ?? u.upn, secondaryText: u.mail || u.upn, tertiaryText: u.jobTitle, id: u.oid }));
          } catch (e) {
            setError(e);
            return [];
          }
        }}
        onChange={items => {
          const list = items ?? [];
          setSelected(list);
          setDone(undefined);
          setPending(undefined);
          setError(undefined);
          if (list[0]?.id) load(list[0].id).catch(() => undefined);
          else setData(undefined);
        }}
        disabled={busy}
      />
      {!data && !error && <span className={styles.subtle}>{strings.LearnerChoose}</span>}

      {data && (
        <>
          <div className={styles.learnerHead}>
            <Persona text={data.user.name} secondaryText={data.user.upn} size={PersonaSize.size48} />
          </div>
          {data.courses.length === 0 && <MessageBar>{strings.LearnerNoCourses}</MessageBar>}
          <div className={styles.learnerCourses}>
            {data.courses.map(c => (
              <div key={c.courseId} className={styles.learnerCourse}>
                <div className={styles.learnerCourseHead}>
                <span className={styles.grow}>
                  <strong style={{ display: 'block', fontSize: 16, marginBottom: 4 }}>{c.title}</strong>
                  <span className={styles.subtle} style={{ fontSize: 13 }}>
                    {c.percent} {strings.Percent}
                    {c.completedAt ? ` · ${strings.StatusCompleted} ${formatDate(c.completedAt)}` : ''}
                    {c.validUntil ? ` · ${format(strings.ValidUntil, formatDate(c.validUntil))}` : ''}
                    {c.courseVersion ? ` · ${format(strings.CourseVersionLabel, c.courseVersion)}` : ''}
                    {c.mandatory ? ` · ${strings.MandatoryBadge}` : ''}
                  </span>
                </span>
                <StatusBadge status={c.status} />
                </div>
                <div className={styles.actions}>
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
