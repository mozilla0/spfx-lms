import * as React from 'react';
import type { CourseService } from '../services/CourseService';
import type { BrandingService } from '../services/BrandingService';
import type { LmsApiClient } from '../services/LmsApiClient';
import type { ICourse, IDashboard, IRoute } from '../models';

export interface IAppContext {
  courses: CourseService;
  branding: BrandingService;
  api: LmsApiClient;
  userDisplayName: string;
  /** Version des installierten Webparts (.sppkg) */
  webPartVersion: string;
  route: IRoute;
  navigate: (route: IRoute) => void;
  allCourses: ICourse[];
  dashboard: IDashboard;
  /** Lädt Dashboard und Kursstatus neu, z. B. nach einer abgeschlossenen Lektion. */
  refresh: () => Promise<void>;
}

export const AppContext = React.createContext<IAppContext | undefined>(undefined);

export function useApp(): IAppContext {
  const ctx = React.useContext(AppContext);
  if (!ctx) throw new Error('AppContext fehlt.');
  return ctx;
}

/** Ersetzt {0}, {1} … in einem Text. */
export function format(text: string, ...args: Array<string | number>): string {
  return text.replace(/\{(\d+)\}/g, (_m, i: string) => String(args[Number(i)] ?? ''));
}

export function formatDate(iso: string | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  return isNaN(d.getTime()) ? '' : d.toLocaleDateString('de-CH', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

/** Route ↔ URL-Hash (#lms/kurs/12/lektion/34), damit Links und Zurück-Taste funktionieren. */
export function routeToHash(route: IRoute): string {
  switch (route.view) {
    case 'course': return `#lms/kurs/${route.courseId}`;
    case 'player': return `#lms/kurs/${route.courseId}/lektion/${route.lessonId ?? ''}`;
    case 'catalog': return '#lms/katalog';
    case 'certificates': return '#lms/zertifikate';
    case 'team': return '#lms/team';
    case 'admin': return '#lms/verwaltung';
    default: return '#lms';
  }
}

export function hashToRoute(hash: string, fallback: IRoute): IRoute {
  const parts = hash.replace(/^#/, '').split('/');
  if (parts[0] !== 'lms') return fallback;
  const courseId = Number(parts[2]);
  switch (parts[1]) {
    case 'katalog': return { view: 'catalog' };
    case 'zertifikate': return { view: 'certificates' };
    case 'team': return { view: 'team' };
    case 'verwaltung': return { view: 'admin' };
    case 'kurs':
      if (!courseId) return fallback;
      if (parts[3] === 'lektion') {
        const lessonId = Number(parts[4]);
        return { view: 'player', courseId, lessonId: lessonId || undefined };
      }
      return { view: 'course', courseId };
    case undefined:
    case '':
      return { view: 'start' };
    default:
      return fallback;
  }
}
