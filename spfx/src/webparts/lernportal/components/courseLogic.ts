import * as React from 'react';
import { useApp } from './AppContext';
import type { ICourseStructure, ILesson, ILessonProgress } from '../models';

export interface ICourseData {
  structure: ICourseStructure;
  progress: Map<number, ILessonProgress>;
  lessons: ILesson[];
}

/**
 * Freischaltregel: Ein Modul ist offen, wenn alle Lektionen der vorherigen Module erledigt sind.
 * Die API prüft beim Abschliessen dieselbe Regel, damit sie nicht im Browser umgangen werden kann.
 */
export function isUnlocked(data: ICourseData, lesson: ILesson): boolean {
  for (const m of data.structure.modules) {
    if (m.id === lesson.moduleId) return true;
    if (m.lessons.some(l => data.progress.get(l.id)?.status !== 'completed')) return false;
  }
  return true;
}

export function percentDone(data: ICourseData): number {
  if (data.lessons.length === 0) return 0;
  const done = data.lessons.filter(l => data.progress.get(l.id)?.status === 'completed').length;
  return Math.round((done / data.lessons.length) * 100);
}

/** Erste offene, freigeschaltete Lektion – Ziel für «Fortsetzen». */
export function nextLesson(data: ICourseData): ILesson | undefined {
  return data.lessons.find(l => data.progress.get(l.id)?.status !== 'completed' && isUnlocked(data, l)) ?? data.lessons[0];
}

export function useCourseData(courseId: number): {
  data: ICourseData | undefined;
  error: unknown;
  reloadProgress: () => Promise<void>;
  setLessonProgress: (p: ILessonProgress) => void;
} {
  const { courses, api } = useApp();
  const [data, setData] = React.useState<ICourseData | undefined>(undefined);
  const [error, setError] = React.useState<unknown>(undefined);

  const load = React.useCallback(async (): Promise<void> => {
    try {
      setError(undefined);
      const [structure, progressList] = await Promise.all([
        courses.getStructure(courseId),
        api.getCourseProgress(courseId)
      ]);
      const lessons = structure.modules.reduce<ILesson[]>((all, m) => all.concat(m.lessons), []);
      setData({ structure, lessons, progress: new Map(progressList.map(p => [p.lessonId, p])) });
    } catch (e) {
      setError(e);
    }
  }, [courses, api, courseId]);

  React.useEffect(() => { load().catch(() => undefined); }, [load]);

  const setLessonProgress = React.useCallback((p: ILessonProgress): void => {
    setData(prev => {
      if (!prev) return prev;
      const progress = new Map(prev.progress);
      progress.set(p.lessonId, p);
      return { ...prev, progress };
    });
  }, []);

  return { data, error, reloadProgress: load, setLessonProgress };
}
