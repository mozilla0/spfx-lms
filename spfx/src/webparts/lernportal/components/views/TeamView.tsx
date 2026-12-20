import * as React from 'react';
import { DefaultButton, SearchBox, Toggle } from '@fluentui/react';
import * as strings from 'LernportalWebPartStrings';
import styles from '../Lernportal.module.scss';
import { format, formatDate, useApp } from '../AppContext';
import { ErrorBox, Loading, StatusBadge, useAsync } from '../shared/Shared';
import type { ITeamMember } from '../../models';

const DAY = 24 * 3600 * 1000;

function isOpen(m: ITeamMember): boolean {
  return m.courses.some(c => c.status !== 'completed');
}

function dueSoon(m: ITeamMember, now: number): boolean {
  return m.courses.some(c => c.status !== 'completed' && !c.overdue && !!c.dueDate && new Date(c.dueDate).getTime() - now < 30 * DAY);
}

/** CSV für Excel: Semikolon, UTF-8 mit BOM, Schutz vor Formel-Injection. */
function exportCsv(members: ITeamMember[]): void {
  const cell = (v: unknown): string => {
    const t = String(v ?? '');
    const safe = /^[=+\-@]/.test(t) ? `'${t}` : t;
    return /[;"\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  const header = [strings.TeamColPerson, 'E-Mail', strings.TeamColCourse, strings.TeamColStatus, '%', strings.TeamColDue, strings.TeamColCompleted, 'Version'];
  const rows = members.reduce<Array<Array<string | number>>>((all, m) => all.concat(m.courses.map(c => [
    m.name, m.upn, c.title,
    c.status === 'completed' ? strings.StatusCompleted : c.overdue ? strings.StatusOverdue : c.status === 'in_progress' ? strings.StatusInProgress : strings.StatusNotStarted,
    c.percent, formatDate(c.dueDate), formatDate(c.completedAt), c.courseVersion ?? ''
  ])), []);
  const csv = '\uFEFF' + [header, ...rows].map(r => r.map(cell).join(';')).join('\r\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `pflichtschulungen-team-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export default function TeamView(): React.ReactElement {
  const { api } = useApp();
  const overview = useAsync(() => api.getTeamOverview(), []);
  const [onlyOpen, setOnlyOpen] = React.useState(false);
  const [search, setSearch] = React.useState('');

  if (overview.error) return <ErrorBox error={overview.error} onRetry={overview.reload} />;
  if (overview.loading || !overview.data) return <Loading />;

  const now = Date.now();
  const members = overview.data.members;
  const withCourses = members.filter(m => m.courses.length > 0);
  const compliant = withCourses.filter(m => !isOpen(m)).length;
  const overdue = members.filter(m => m.courses.some(c => c.overdue)).length;
  const soon = members.filter(m => dueSoon(m, now)).length;

  const term = search.trim().toLowerCase();
  const visible = members
    .filter(m => !onlyOpen || isOpen(m))
    .filter(m => !term || m.name.toLowerCase().indexOf(term) >= 0 || m.upn.toLowerCase().indexOf(term) >= 0);

  return (
    <div className={styles.stack}>
      <div>
        <h1 className={styles.h1}>{strings.TeamTitle}</h1>
        <p className={styles.subtle} style={{ margin: '8px 0 0' }}>{strings.TeamIntro}</p>
      </div>

      {members.length === 0 ? (
        <p>{strings.TeamNoMembers}</p>
      ) : (
        <>
          <div className={styles.stats} style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
            <div className={styles.stat}><strong>{members.length}</strong>{strings.TeamMembers}</div>
            <div className={styles.stat}><strong style={{ color: '#107c10' }}>{compliant}</strong>{strings.TeamCompliant}</div>
            <div className={styles.stat}><strong style={{ color: '#a4262c' }}>{overdue}</strong>{strings.TeamOverdue}</div>
            <div className={styles.stat}><strong style={{ color: '#8a3707' }}>{soon}</strong>{strings.TeamDueSoon}</div>
          </div>

          <div className={styles.actions} style={{ justifyContent: 'space-between' }}>
            <div className={styles.actions}>
              <SearchBox
                placeholder={strings.TeamSearch}
                ariaLabel={strings.TeamSearch}
                value={search}
                onChange={(_e, v) => setSearch(v ?? '')}
                styles={{ root: { width: 240 } }}
              />
              <Toggle label={strings.TeamOnlyOpen} inlineLabel checked={onlyOpen} onChange={(_e, v) => setOnlyOpen(!!v)} styles={{ root: { margin: 0 } }} />
            </div>
            <DefaultButton iconProps={{ iconName: 'Download' }} text={strings.TeamExport} onClick={() => exportCsv(visible)} />
          </div>

          <section className={styles.card}>
            <div className={styles.list}>
              {visible.map(m => (
                <div key={m.id} className={styles.listRow} style={{ cursor: 'default', alignItems: 'flex-start' }}>
                  <div style={{ flex: '1 1 220px', minWidth: 0 }}>
                    <strong style={{ display: 'block' }}>{m.name}</strong>
                    <span className={styles.subtle} style={{ fontSize: 13 }}>{m.jobTitle || m.upn}</span>
                  </div>
                  <div style={{ flex: '2 1 360px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {m.courses.length === 0 && <span className={styles.subtle} style={{ fontSize: 13 }}>{strings.TeamNoAssignments}</span>}
                    {m.courses.map(c => (
                      <div key={c.courseId} className={styles.actions} style={{ gap: 8, justifyContent: 'space-between' }}>
                        <span style={{ fontSize: 14, flex: '1 1 160px', minWidth: 0 }}>{c.title}</span>
                        {c.status === 'completed' ? (
                          <span className={styles.subtle} style={{ fontSize: 13 }}>
                            {formatDate(c.completedAt)}
                            {c.outdatedVersion && <span className={`${styles.badge} ${styles.badgeDue}`} style={{ marginLeft: 6 }}>{strings.TeamOutdatedVersion}</span>}
                          </span>
                        ) : (
                          <span className={styles.subtle} style={{ fontSize: 13 }}>{c.percent} {strings.Percent}</span>
                        )}
                        <StatusBadge status={c.status} dueDate={c.status === 'completed' ? undefined : c.dueDate} />
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </section>
          <p className={styles.subtle} style={{ fontSize: 12, margin: 0 }}>
            {format(strings.TeamUpdated, new Date(overview.data.generatedAt).toLocaleString('de-CH'))}
          </p>
        </>
      )}
    </div>
  );
}
