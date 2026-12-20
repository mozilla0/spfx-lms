import { SPHttpClient, type SPHttpClientResponse } from '@microsoft/sp-http';
import type { ICourse, ICourseStructure, ILesson, ILpAsset, IModule, LessonType, ScormProviderId } from '../models';

/**
 * Liest die Kursstruktur aus den SharePoint-Listen «Kurse», «Module» und «Lektionen».
 * Die Liste «Quizfragen» wird bewusst NICHT hier gelesen: Sie ist für Lernende
 * gesperrt und nur der API zugänglich (Lösungen nie im Client).
 */

interface ISpItem { [key: string]: unknown }

const LIST_COURSES = 'Kurse';
const LIST_MODULES = 'Module';
const LIST_LESSONS = 'Lektionen';

function str(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

function num(v: unknown, fallback = 0): number {
  return typeof v === 'number' && !isNaN(v) ? v : fallback;
}

function parseAssets(raw: string): ILpAsset[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((a): a is ILpAsset => typeof a === 'object' && a !== null && typeof (a as ILpAsset).url === 'string')
      .map(a => ({ id: String(a.id), title: String(a.title ?? ''), url: a.url }));
  } catch {
    return [];
  }
}

export class CourseService {
  private _coursesCache: ICourse[] | undefined;
  private readonly _structureCache = new Map<number, ICourseStructure>();

  public constructor(private readonly _http: SPHttpClient, private readonly _webUrl: string) {}

  public async getCourses(): Promise<ICourse[]> {
    if (this._coursesCache) return this._coursesCache;
    const select = [
      'Id', 'Title', 'LmsBeschreibung', 'LmsLernziele', 'LmsKategorie', 'LmsDauerMin', 'LmsPflicht',
      'LmsGueltigMonate', 'LmsBestehenProzent', 'LmsVerantwortlich', 'LmsVersion', 'LmsBildUrl'
    ].join(',');
    const items = await this._getAll(LIST_COURSES, `$select=${select}&$filter=LmsAktiv eq 1&$orderby=Title`);
    this._coursesCache = items.map(i => this._mapCourse(i));
    return this._coursesCache;
  }

  public async getStructure(courseId: number): Promise<ICourseStructure> {
    const cached = this._structureCache.get(courseId);
    if (cached) return cached;

    const courses = await this.getCourses();
    const course = courses.find(c => c.id === courseId);
    if (!course) throw new Error(`Kurs ${courseId} nicht gefunden oder nicht aktiv.`);

    const [moduleItems, lessonItems] = await Promise.all([
      this._getAll(LIST_MODULES, `$select=Id,Title,LmsKursId,LmsReihenfolge&$filter=LmsKursId eq ${courseId}`),
      this._getAll(
        LIST_LESSONS,
        '$select=Id,Title,LmsKursId,LmsModulId,LmsReihenfolge,LmsTyp,LmsInhalt,LmsUrl,LmsDauerMin,LmsExterneId,LmsScormAnbieter,LmsLpAssets' +
        `&$filter=LmsKursId eq ${courseId}`
      )
    ]);

    const modules: IModule[] = moduleItems
      .map(m => ({ id: num(m.Id), courseId, title: str(m.Title), order: num(m.LmsReihenfolge) }))
      .sort((a, b) => a.order - b.order);

    const lessons: ILesson[] = lessonItems.map(l => ({
      id: num(l.Id),
      courseId,
      moduleId: num(l.LmsModulId),
      title: str(l.Title),
      order: num(l.LmsReihenfolge),
      type: (str(l.LmsTyp) || 'Text') as LessonType,
      html: str(l.LmsInhalt),
      url: str(l.LmsUrl),
      durationMin: num(l.LmsDauerMin),
      externalId: str(l.LmsExterneId),
      scormProvider: (str(l.LmsScormAnbieter) || undefined) as ScormProviderId | undefined,
      lpAssets: parseAssets(str(l.LmsLpAssets))
    }));

    const structure: ICourseStructure = {
      course,
      modules: modules.map(m => ({
        ...m,
        lessons: lessons.filter(l => l.moduleId === m.id).sort((a, b) => a.order - b.order)
      }))
    };
    this._structureCache.set(courseId, structure);
    return structure;
  }

  public clearCache(): void {
    this._coursesCache = undefined;
    this._structureCache.clear();
  }

  private _mapCourse(i: ISpItem): ICourse {
    return {
      id: num(i.Id),
      title: str(i.Title),
      description: str(i.LmsBeschreibung),
      goals: str(i.LmsLernziele).split('\n').map(g => g.trim()).filter(g => g.length > 0),
      category: str(i.LmsKategorie),
      durationMin: num(i.LmsDauerMin),
      mandatory: i.LmsPflicht === true,
      validMonths: num(i.LmsGueltigMonate),
      passPercent: num(i.LmsBestehenProzent, 80),
      responsible: str(i.LmsVerantwortlich),
      version: str(i.LmsVersion),
      imageUrl: str(i.LmsBildUrl) || undefined
    };
  }

  /** Liest alle Einträge einer Liste inkl. Paging. */
  private async _getAll(listTitle: string, query: string): Promise<ISpItem[]> {
    const base = this._webUrl.replace(/\/$/, '');
    let url: string | undefined =
      `${base}/_api/web/lists/getbytitle('${encodeURIComponent(listTitle)}')/items?${query}&$top=500`;
    const result: ISpItem[] = [];
    while (url) {
      const res: SPHttpClientResponse = await this._http.get(url, SPHttpClient.configurations.v1, {
        headers: { Accept: 'application/json;odata=nometadata' }
      });
      if (!res.ok) {
        throw new Error(`Liste «${listTitle}» konnte nicht gelesen werden (HTTP ${res.status}).`);
      }
      const body = (await res.json()) as { value: ISpItem[]; 'odata.nextLink'?: string };
      result.push(...body.value);
      url = body['odata.nextLink'];
    }
    return result;
  }
}
