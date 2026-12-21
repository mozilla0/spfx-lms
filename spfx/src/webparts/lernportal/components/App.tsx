import * as React from 'react';
import { MessageBar, MessageBarType } from '@fluentui/react';
import * as strings from 'LernportalWebPartStrings';
import styles from './Lernportal.module.scss';
import { AppContext, type IAppContext, hashToRoute, routeToHash } from './AppContext';
import { ErrorBox, Loading } from './shared/Shared';
import StartView from './views/StartView';
import CatalogView from './views/CatalogView';
import CourseView from './views/CourseView';
import PlayerView from './views/PlayerView';
import CertificatesView from './views/CertificatesView';
import AdminView from './views/AdminView';
import TeamView from './views/TeamView';
import type { CourseService } from '../services/CourseService';
import type { BrandingService } from '../services/BrandingService';
import type { LmsApiClient } from '../services/LmsApiClient';
import type { ICourse, IDashboard, IRoute, ViewName } from '../models';

export interface IAppProps {
  title: string;
  configured: boolean;
  startView: ViewName;
  userDisplayName: string;
  webPartVersion: string;
  isDarkTheme: boolean;
  courses: CourseService;
  branding: BrandingService;
  api: LmsApiClient | undefined;
}

export default function App(props: IAppProps): React.ReactElement {
  const fallback: IRoute = { view: props.startView };
  const [route, setRoute] = React.useState<IRoute>(() => hashToRoute(window.location.hash, fallback));
  const [allCourses, setAllCourses] = React.useState<ICourse[] | undefined>(undefined);
  const [dashboard, setDashboard] = React.useState<IDashboard | undefined>(undefined);
  const [error, setError] = React.useState<unknown>(undefined);

  const load = React.useCallback(async (): Promise<void> => {
    if (!props.api) return;
    setError(undefined);
    try {
      const [courses, dash] = await Promise.all([props.courses.getCourses(), props.api.getDashboard()]);
      setAllCourses(courses);
      setDashboard(dash);
    } catch (e) {
      setError(e);
    }
  }, [props.api, props.courses]);

  React.useEffect(() => { load().catch(() => undefined); }, [load]);

  React.useEffect(() => {
    const onHash = (): void => setRoute(hashToRoute(window.location.hash, fallback));
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const navigate = React.useCallback((next: IRoute): void => {
    const hash = routeToHash(next);
    if (window.location.hash !== hash) {
      window.history.pushState(undefined, '', hash);
    }
    setRoute(next);
    window.scrollTo({ top: 0 });
  }, []);

  if (!props.configured || !props.api) {
    return (
      <div className={styles.app}>
        <MessageBar messageBarType={MessageBarType.warning} isMultiline>{strings.NotConfigured}</MessageBar>
      </div>
    );
  }
  if (error) return <div className={styles.app}><ErrorBox error={error} onRetry={() => { load().catch(() => undefined); }} /></div>;
  if (!allCourses || !dashboard) return <div className={styles.app}><Loading /></div>;

  const ctx: IAppContext = {
    courses: props.courses,
    branding: props.branding,
    api: props.api,
    userDisplayName: props.userDisplayName,
    webPartVersion: props.webPartVersion,
    route,
    navigate,
    allCourses,
    dashboard,
    refresh: load
  };

  const navItems: Array<{ view: ViewName; label: string }> = [
    { view: 'start', label: strings.NavStart },
    { view: 'catalog', label: strings.NavCatalog },
    { view: 'certificates', label: strings.NavCertificates }
  ];
  if (dashboard.teamSize > 0) navItems.push({ view: 'team', label: strings.NavTeam });
  if (dashboard.isAdmin) navItems.push({ view: 'admin', label: strings.NavAdmin });

  const activeTop: ViewName = route.view === 'course' || route.view === 'player' ? 'catalog' : route.view;

  return (
    <AppContext.Provider value={ctx}>
      <div className={styles.app}>
        {props.title && <h2 className={styles.title}>{props.title}</h2>}
        <nav className={styles.nav} aria-label={props.title || 'Lernportal'}>
          {navItems.map(item => (
            <button
              key={item.view}
              type="button"
              className={activeTop === item.view ? styles.navActive : undefined}
              aria-current={activeTop === item.view ? 'page' : undefined}
              onClick={() => navigate({ view: item.view })}
            >
              {item.label}
            </button>
          ))}
        </nav>
        {route.view === 'start' && <StartView />}
        {route.view === 'catalog' && <CatalogView />}
        {route.view === 'course' && route.courseId !== undefined && <CourseView courseId={route.courseId} />}
        {route.view === 'player' && route.courseId !== undefined && (
          <PlayerView courseId={route.courseId} lessonId={route.lessonId} />
        )}
        {route.view === 'certificates' && <CertificatesView />}
        {route.view === 'team' && <TeamView />}
        {route.view === 'admin' && <AdminView />}
      </div>
    </AppContext.Provider>
  );
}
