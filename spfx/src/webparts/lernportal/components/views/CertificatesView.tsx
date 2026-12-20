import * as React from 'react';
import { DefaultButton } from '@fluentui/react';
import * as strings from 'LernportalWebPartStrings';
import styles from '../Lernportal.module.scss';
import { format, formatDate, useApp } from '../AppContext';
import { ErrorBox } from '../shared/Shared';

export default function CertificatesView(): React.ReactElement {
  const { dashboard, allCourses, api } = useApp();
  const [error, setError] = React.useState<unknown>(undefined);
  const [busyId, setBusyId] = React.useState<number | undefined>(undefined);

  const completed = dashboard.courses
    .filter(c => c.status === 'completed')
    .map(c => ({ status: c, course: allCourses.find(x => x.id === c.courseId) }))
    .filter(x => x.course !== undefined)
    .sort((a, b) => (b.status.completedAt ?? '').localeCompare(a.status.completedAt ?? ''));

  const download = async (courseId: number): Promise<void> => {
    setBusyId(courseId);
    setError(undefined);
    try {
      await api.downloadCertificate(courseId);
    } catch (e) {
      setError(e);
    } finally {
      setBusyId(undefined);
    }
  };

  return (
    <div className={styles.stack}>
      <h1 className={styles.h1}>{strings.CertificatesTitle}</h1>
      {error !== undefined && <ErrorBox error={error} />}
      {completed.length === 0 ? (
        <p className={styles.subtle}>{strings.NoCertificates}</p>
      ) : (
        <section className={styles.card}>
          <div className={styles.list}>
            {completed.map(({ status, course }) => course && (
              <div key={course.id} className={styles.listRow} style={{ cursor: 'default' }}>
                <span className={styles.grow}>
                  <strong style={{ display: 'block' }}>{course.title}</strong>
                  <span className={styles.subtle} style={{ fontSize: 13 }}>
                    {strings.StatusCompleted} {formatDate(status.completedAt)}
                    {status.courseVersion ? ` · ${format(strings.CourseVersionLabel, status.courseVersion)}` : ''}
                    {status.validUntil ? ` · ${format(strings.ValidUntil, formatDate(status.validUntil))}` : ''}
                  </span>
                </span>
                <DefaultButton
                  iconProps={{ iconName: 'PDF' }}
                  text={strings.DownloadPdf}
                  disabled={busyId === course.id}
                  onClick={() => { download(course.id).catch(() => undefined); }}
                />
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
