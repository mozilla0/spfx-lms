import * as strings from 'LernportalWebPartStrings';
import type { ILesson, ILessonProgress, LessonType } from '../../models';

export function lessonTypeLabel(type: LessonType): string {
  switch (type) {
    case 'Video': return strings.LessonTypeVideo;
    case 'Seite': return strings.LessonTypePage;
    case 'Datei': return strings.LessonTypeFile;
    case 'LP-Playlist': return strings.LessonTypeLp;
    case 'SCORM': return strings.LessonTypeScorm;
    case 'Quiz': return strings.LessonTypeQuiz;
    default: return strings.LessonTypeText;
  }
}

export interface ILessonProps {
  courseId: number;
  lesson: ILesson;
  progress: ILessonProgress | undefined;
  onProgress: (p: ILessonProgress) => void;
}

/** Nur https-Adressen einbetten, nie javascript:- oder data:-URLs aus Listenfeldern. */
export function safeUrl(url: string): string | undefined {
  try {
    const u = new URL(url, window.location.href);
    return u.protocol === 'https:' ? u.toString() : undefined;
  } catch {
    return undefined;
  }
}
