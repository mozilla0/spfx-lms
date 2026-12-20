import * as React from 'react';
import * as strings from 'LernportalWebPartStrings';
import styles from '../Lernportal.module.scss';
import { useApp } from '../AppContext';
import type { ICourse, ICourseStatus } from '../../models';

export function useCourseStatus(courseId: number): ICourseStatus | undefined {
  const { dashboard } = useApp();
  return dashboard.courses.find(c => c.courseId === courseId);
}

export default function CourseTile(props: { course: ICourse }): React.ReactElement {
  const { navigate } = useApp();
  const status = useCourseStatus(props.course.id);
  const c = props.course;
  return (
    <button type="button" className={styles.tile} onClick={() => navigate({ view: 'course', courseId: c.id })}>
      <div
        className={styles.tileImage}
        style={c.imageUrl ? { backgroundImage: `url("${encodeURI(c.imageUrl)}")` } : undefined}
        aria-hidden="true"
      />
      <div className={styles.tileBody}>
        <small>{c.category}{c.mandatory ? ` · ${strings.MandatoryBadge}` : ''}</small>
        <strong>{c.title}</strong>
        <span className={styles.subtle} style={{ fontSize: 13 }}>
          {c.durationMin > 0 ? `${c.durationMin} ${strings.Minutes}` : ''}
          {status && status.status !== 'not_started' ? ` · ${status.percent} ${strings.Percent}` : ''}
        </span>
      </div>
    </button>
  );
}
