// Datenmodelle des Lernportals.
// Kursstruktur kommt aus SharePoint-Listen, Fortschritt aus der LMS-API.

export type LessonType = 'Video' | 'Text' | 'Seite' | 'Datei' | 'LP-Playlist' | 'SCORM' | 'Quiz';

export type ScormProviderId = 'openscorm' | 'scormcloud';

export interface ICourse {
  id: number;
  title: string;
  description: string;
  goals: string[];
  category: string;
  durationMin: number;
  mandatory: boolean;
  validMonths: number;
  passPercent: number;
  responsible: string;
  version: string;
  imageUrl?: string;
}

export interface IModule {
  id: number;
  courseId: number;
  title: string;
  order: number;
}

export interface ILpAsset {
  id: string;
  title: string;
  url: string;
}

export interface ILesson {
  id: number;
  courseId: number;
  moduleId: number;
  title: string;
  order: number;
  type: LessonType;
  html: string;
  url: string;
  durationMin: number;
  externalId: string;
  scormProvider?: ScormProviderId;
  lpAssets: ILpAsset[];
}

export interface ICourseStructure {
  course: ICourse;
  modules: Array<IModule & { lessons: ILesson[] }>;
}

export type ProgressStatus = 'not_started' | 'in_progress' | 'completed';

export interface ILessonProgress {
  lessonId: number;
  courseId: number;
  status: ProgressStatus;
  score?: number;
  attempts?: number;
  completedAt?: string;
  updatedAt?: string;
  /** Erledigte Schritte einer LP-Playlist (Asset-IDs) */
  doneSteps?: string[];
  timeSeconds?: number;
}

export interface ICourseStatus {
  courseId: number;
  status: ProgressStatus;
  percent: number;
  completedAt?: string;
  validUntil?: string;
  /** Kursversion beim Abschluss */
  courseVersion?: string;
  lastLessonId?: number;
  updatedAt?: string;
}

export interface IAssignment {
  courseId: number;
  dueDate?: string;
  assignedAt: string;
}

export interface IDashboard {
  isAdmin: boolean;
  /** Anzahl direkt unterstellter Personen (0 = keine Team-Ansicht) */
  teamSize: number;
  assignments: IAssignment[];
  courses: ICourseStatus[];
}

export interface IQuizQuestion {
  id: number;
  text: string;
  answers: string[];
  multiple: boolean;
}

export interface IQuiz {
  lessonId: number;
  passPercent: number;
  maxAttempts: number;
  attemptsUsed: number;
  passed: boolean;
  questions: IQuizQuestion[];
}

export interface IQuizResult {
  percent: number;
  passed: boolean;
  attemptsLeft: number;
  /** Pro Frage: richtig beantwortet ja/nein (keine Lösungen) */
  perQuestion: Record<number, boolean>;
  /** Pro Frage: erreichter Anteil 0–1 (Teilpunkte) */
  perQuestionScore?: Record<number, number>;
}

export interface IScormLaunch {
  launchUrl: string;
}

export interface IScormInspectResult {
  title: string;
  standard: string;
  launchFile: string;
  scoCount: number;
  masteryScore?: number;
  warnings: string[];
}

export interface IScormImportResult {
  lessonId: number;
  title: string;
}

export interface ITeamCourse {
  courseId: number;
  title: string;
  status: ProgressStatus;
  percent: number;
  dueDate?: string;
  overdue: boolean;
  completedAt?: string;
  validUntil?: string;
  courseVersion?: string;
  outdatedVersion: boolean;
}

export interface ITeamMember {
  id: string;
  name: string;
  upn: string;
  jobTitle: string;
  courses: ITeamCourse[];
}

export interface ITeamOverview {
  generatedAt: string;
  members: ITeamMember[];
}

export type ViewName = 'start' | 'catalog' | 'course' | 'player' | 'certificates' | 'team' | 'admin';

export interface IRoute {
  view: ViewName;
  courseId?: number;
  lessonId?: number;
}

export interface ILearnerOverview {
  user: { oid: string; name?: string; upn?: string };
  courses: Array<{
    courseId: number;
    title: string;
    mandatory: boolean;
    status: ProgressStatus;
    percent: number;
    completedAt?: string;
    validUntil?: string;
    courseVersion?: string;
    quizzes: Array<{ lessonId: number; title: string; attemptsUsed: number; maxAttempts: number; passed: boolean }>;
  }>;
}

export interface ILearnerAction {
  user: string;
  action: 'reset' | 'revoke' | 'attempts';
  courseId: number;
  lessonId?: number;
  reason: string;
}
