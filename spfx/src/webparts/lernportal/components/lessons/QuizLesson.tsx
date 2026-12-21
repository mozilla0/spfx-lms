import * as React from 'react';
import { PrimaryButton, DefaultButton, MessageBar, MessageBarType } from '@fluentui/react';
import * as strings from 'LernportalWebPartStrings';
import styles from '../Lernportal.module.scss';
import { format, useApp } from '../AppContext';
import { ErrorBox, Loading, useAsync } from '../shared/Shared';
import type { ILessonProps } from './lessonTypes';
import type { IQuizResult } from '../../models';

/** Quiz: Fragen ohne Lösungen von der API, Bewertung ausschliesslich serverseitig. */
export default function QuizLesson(props: ILessonProps): React.ReactElement {
  const { api } = useApp();
  const quiz = useAsync(() => api.getQuiz(props.lesson.id), [props.lesson.id]);
  const [answers, setAnswers] = React.useState<Record<number, number[]>>({});
  const [result, setResult] = React.useState<IQuizResult | undefined>(undefined);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<unknown>(undefined);

  if (quiz.error) return <ErrorBox error={quiz.error} onRetry={quiz.reload} />;
  if (quiz.loading || !quiz.data) return <Loading />;
  const q = quiz.data;

  const attemptsLeft = result ? result.attemptsLeft : Math.max(0, q.maxAttempts - q.attemptsUsed);
  const alreadyPassed = q.passed || props.progress?.status === 'completed';

  if (alreadyPassed && !result) {
    return <MessageBar messageBarType={MessageBarType.success}>{strings.QuizAlreadyPassed}</MessageBar>;
  }
  // Bei Mehrfachauswahl darf auch nichts angekreuzt sein (es kann sein, dass keine Antwort stimmt)
  const complete = q.questions.every(question => question.multiple || (answers[question.id] ?? []).length > 0);
  const badge = (id: number): { cls: string; label: string } => {
    if (!result) return { cls: '', label: '' };
    if (result.perQuestion[id]) return { cls: styles.badgeDone, label: strings.QuizRight };
    const score = result.perQuestionScore?.[id] ?? 0;
    return score > 0
      ? { cls: styles.badgeDue, label: format(strings.QuizPartly, Math.round(score * 100)) }
      : { cls: styles.badgeOverdue, label: strings.QuizWrong };
  };

  const toggle = (questionId: number, index: number, multiple: boolean): void => {
    setAnswers(prev => {
      const current = prev[questionId] ?? [];
      const next = multiple
        ? (current.indexOf(index) >= 0 ? current.filter(i => i !== index) : [...current, index])
        : [index];
      return { ...prev, [questionId]: next };
    });
  };

  const submit = async (): Promise<void> => {
    setBusy(true);
    setError(undefined);
    try {
      const res = await api.submitQuiz(props.courseId, props.lesson.id, answers);
      setResult(res);
      if (res.passed) {
        props.onProgress({ lessonId: props.lesson.id, courseId: props.courseId, status: 'completed', score: res.percent });
      }

    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={e => { e.preventDefault(); submit().catch(() => undefined); }}>
      {q.questions.map((question, qi) => (
        <fieldset key={question.id} className={styles.question}>
          <legend>
            {qi + 1}. {question.text}
            {result && (
              <span className={`${styles.badge} ${badge(question.id).cls}`} style={{ marginLeft: 8 }}>
                {badge(question.id).label}
              </span>
            )}
          </legend>
          {question.multiple && <div className={styles.subtle} style={{ fontSize: 13, margin: '0 0 8px' }}>{strings.QuizMultipleHint}</div>}
          {question.answers.map((answer, ai) => {
            const checked = (answers[question.id] ?? []).indexOf(ai) >= 0;
            return (
              <label key={ai} className={styles.answer}>
                <input
                  type={question.multiple ? 'checkbox' : 'radio'}
                  name={`q-${question.id}`}
                  checked={checked}
                  onChange={() => toggle(question.id, ai, question.multiple)}
                  disabled={busy || result?.passed === true}
                />
                {answer}
              </label>
            );
          })}
        </fieldset>
      ))}

      {result && (
        <MessageBar messageBarType={result.passed ? MessageBarType.success : MessageBarType.warning} style={{ marginBottom: 12 }}>
          {result.passed ? format(strings.QuizPassed, result.percent) : format(strings.QuizFailed, result.percent, q.passPercent)}
        </MessageBar>
      )}
      {error !== undefined && <ErrorBox error={error} />}

      {result && !result.passed && attemptsLeft > 0 && (
        <div className={styles.actions}>
          <DefaultButton
            text={strings.QuizNewAttempt}
            onClick={() => { setResult(undefined); setAnswers({}); quiz.reload(); }}
          />
          <span className={styles.subtle}>{format(strings.QuizAttemptsLeft, attemptsLeft)}</span>
        </div>
      )}

      {!alreadyPassed && !result && (
        <div className={styles.actions}>
          {attemptsLeft > 0 ? (
            <>
              <PrimaryButton type="submit" text={strings.QuizCheck} disabled={busy || !complete} />
              <span className={styles.subtle}>{format(strings.QuizAttemptsLeft, attemptsLeft)}</span>
            </>
          ) : (
            <MessageBar messageBarType={MessageBarType.blocked}>{strings.QuizNoAttemptsLeft}</MessageBar>
          )}
        </div>
      )}
    </form>
  );
}
