import { config } from './config.js';
import { graph, graphAll } from './graph.js';
import { HttpError } from './http.js';

/**
 * Kurskatalog aus den SharePoint-Listen (über Graph, Sites.Selected).
 * Der Katalog wird 5 Minuten im Speicher gehalten; Listen sind klein und ändern selten.
 */

export interface ICourse {
  id: number;
  title: string;
  mandatory: boolean;
  validMonths: number;
  passPercent: number;
  dueDays: number;
  groupIds: string[];
  responsible: string;
  /** Freitext-Version des Kurses, z. B. «2027.1»; wird beim Abschluss gespeichert */
  version: string;
  /** Bei neuer Version müssen alle Pflichtpersonen den Kurs neu absolvieren */
  forceNewVersion: boolean;
  active: boolean;
}

export interface IModule {
  id: number;
  courseId: number;
  title: string;
  order: number;
}

export interface ILesson {
  id: number;
  courseId: number;
  moduleId: number;
  title: string;
  order: number;
  type: string;
  externalId: string;
  scormProvider: string;
  lpAssetIds: string[];
  maxAttempts: number;
  /** Anzahl Fragen pro Versuch (0 = alle) */
  questionCount: number;
  /** Reihenfolge der Fragen und Antworten mischen */
  shuffle: boolean;
  /** Mehrfachauswahl-Fragen mit Teilpunkten bewerten statt «alles oder nichts» */
  partialCredit: boolean;
}

export interface IQuestion {
  id: number;
  lessonId: number;
  text: string;
  answers: string[];
  /** Korrekte Antworten, 0-basiert */
  correct: number[];
  order: number;
  /** Fragepool, z. B. «Phishing»; leer = Standardpool */
  pool: string;
  /** Mehrfachauswahl (Kästchen): explizit gesetzt oder mehr als eine korrekte Antwort */
  multiple: boolean;
}

export interface ICatalog {
  courses: ICourse[];
  modules: IModule[];
  lessons: ILesson[];
}

type Fields = Record<string, unknown>;

const s = (v: unknown): string => (typeof v === 'string' ? v : '');
const n = (v: unknown, fallback = 0): number => {
  const x = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(x) ? x : fallback;
};

async function listItems(list: string, select: string[]): Promise<Array<{ id: string; fields: Fields }>> {
  const path = `/sites/${config.siteId}/lists/${encodeURIComponent(list)}/items?$top=999&expand=fields(select=${select.join(',')})`;
  return graphAll(path);
}

let cache: { at: number; data: ICatalog } | undefined;
let questionCache: { at: number; data: IQuestion[] } | undefined;
const TTL = 5 * 60 * 1000;

export async function getCatalog(force = false): Promise<ICatalog> {
  if (!force && cache && Date.now() - cache.at < TTL) return cache.data;

  const [courseItems, moduleItems, lessonItems] = await Promise.all([
    listItems('Kurse', ['Title', 'LmsPflicht', 'LmsGueltigMonate', 'LmsBestehenProzent', 'LmsFristTage', 'LmsPflichtGruppen', 'LmsVerantwortlich', 'LmsVersion', 'LmsVersionErzwingen', 'LmsAktiv']),
    listItems('Module', ['Title', 'LmsKursLookupId', 'LmsReihenfolge']),
    listItems('Lektionen', ['Title', 'LmsKursLookupId', 'LmsModulLookupId', 'LmsReihenfolge', 'LmsTyp', 'LmsExterneId', 'LmsScormAnbieter', 'LmsLpAssets', 'LmsMaxVersuche', 'LmsAnzahlFragen', 'LmsMischen', 'LmsTeilpunkte'])
  ]);

  const courses: ICourse[] = courseItems.map(i => ({
    id: n(i.id),
    title: s(i.fields.Title),
    mandatory: i.fields.LmsPflicht === true,
    validMonths: n(i.fields.LmsGueltigMonate),
    passPercent: n(i.fields.LmsBestehenProzent, 80),
    dueDays: n(i.fields.LmsFristTage, 30),
    groupIds: s(i.fields.LmsPflichtGruppen).split(/[,;\s]+/).filter(g => /^[0-9a-f-]{36}$/i.test(g)),
    responsible: s(i.fields.LmsVerantwortlich),
    version: s(i.fields.LmsVersion),
    forceNewVersion: i.fields.LmsVersionErzwingen === true,
    active: i.fields.LmsAktiv === true
  }));

  const modules: IModule[] = moduleItems.map(i => ({
    id: n(i.id),
    courseId: n(i.fields.LmsKursLookupId),
    title: s(i.fields.Title),
    order: n(i.fields.LmsReihenfolge)
  }));

  const lessons: ILesson[] = lessonItems.map(i => {
    let lpAssetIds: string[] = [];
    try {
      const parsed: unknown = JSON.parse(s(i.fields.LmsLpAssets) || '[]');
      if (Array.isArray(parsed)) lpAssetIds = parsed.map(a => String((a as { id?: unknown }).id ?? '')).filter(Boolean);
    } catch {
      lpAssetIds = [];
    }
    return {
      id: n(i.id),
      courseId: n(i.fields.LmsKursLookupId),
      moduleId: n(i.fields.LmsModulLookupId),
      title: s(i.fields.Title),
      order: n(i.fields.LmsReihenfolge),
      type: s(i.fields.LmsTyp) || 'Text',
      externalId: s(i.fields.LmsExterneId),
      scormProvider: s(i.fields.LmsScormAnbieter),
      lpAssetIds,
      maxAttempts: n(i.fields.LmsMaxVersuche, 3),
      questionCount: n(i.fields.LmsAnzahlFragen, 0),
      shuffle: i.fields.LmsMischen !== false,
      partialCredit: i.fields.LmsTeilpunkte === true
    };
  });

  cache = { at: Date.now(), data: { courses, modules, lessons } };
  return cache.data;
}

export function invalidateCatalog(): void {
  cache = undefined;
}

export async function getCourse(courseId: number): Promise<ICourse | undefined> {
  return (await getCatalog()).courses.find(c => c.id === courseId && c.active);
}

/** Lektionen eines Kurses in Lernreihenfolge (Modul, dann Lektion). */
export async function getCourseLessons(courseId: number): Promise<Array<ILesson & { moduleOrder: number }>> {
  const cat = await getCatalog();
  const moduleOrder = new Map(cat.modules.filter(m => m.courseId === courseId).map(m => [m.id, m.order]));
  return cat.lessons
    .filter(l => l.courseId === courseId && moduleOrder.has(l.moduleId))
    .map(l => ({ ...l, moduleOrder: moduleOrder.get(l.moduleId) ?? 0 }))
    .sort((a, b) => a.moduleOrder - b.moduleOrder || a.order - b.order);
}

export async function getLesson(courseId: number, lessonId: number): Promise<ILesson & { moduleOrder: number }> {
  const lesson = (await getCourseLessons(courseId)).find(l => l.id === lessonId);
  if (!lesson) throw new HttpError(404, 'Lektion nicht gefunden.');
  return lesson;
}

/** Quizfragen (Liste «Quizfragen» ist für Lernende gesperrt). */
export async function getQuestions(lessonId: number): Promise<IQuestion[]> {
  if (!questionCache || Date.now() - questionCache.at > TTL) {
    const items = await listItems('Quizfragen', ['Title', 'LmsLektionLookupId', 'LmsAntworten', 'LmsKorrekt', 'LmsReihenfolge', 'LmsPool', 'LmsMehrfach']);
    questionCache = {
      at: Date.now(),
      data: items.map(i => {
        const answers = s(i.fields.LmsAntworten).split('\n').map(a => a.trim()).filter(Boolean);
        // Im Listenfeld 1-basiert für Redaktorinnen («1,3»), intern 0-basiert; «0» = keine Antwort ist richtig
        const correct = [...new Set(s(i.fields.LmsKorrekt).split(/[,;\s]+/).map(x => Number(x) - 1)
          .filter(x => Number.isInteger(x) && x >= 0 && x < answers.length))];
        return {
          id: n(i.id),
          lessonId: n(i.fields.LmsLektionLookupId),
          text: s(i.fields.Title),
          answers,
          correct,
          order: n(i.fields.LmsReihenfolge),
          pool: s(i.fields.LmsPool).trim(),
          multiple: i.fields.LmsMehrfach === true || correct.length > 1
        };
      })
    };
  }
  return questionCache.data.filter(q => q.lessonId === lessonId).sort((a, b) => a.order - b.order);
}

/** Legt eine Lektion an (SCORM-Import). Gibt die neue Item-ID zurück. */
export async function createLesson(fields: Fields): Promise<number> {
  const res = await graph<{ id: string }>(`/sites/${config.siteId}/lists/Lektionen/items`, {
    method: 'POST',
    body: { fields }
  });
  invalidateCatalog();
  return n(res.id);
}
