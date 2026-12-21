import { AadHttpClient, type AadHttpClientFactory, type HttpClientResponse } from '@microsoft/sp-http';
import type {
  IDashboard, ILessonProgress, IQuiz, IQuizResult, IScormImportResult, IScormInspectResult,
  IScormLaunch, ITeamOverview, ScormProviderId, ILearnerAction, ILearnerOverview } from '../models';

/**
 * Zugriff auf die LMS-API (Azure Functions) mit dem Entra-Token des Benutzers.
 * Keine Schlüssel im Client: Der AadHttpClient holt das Token für die App-ID-URI.
 */
export class LmsApiClient {
  private _client: AadHttpClient | undefined;

  public constructor(
    private readonly _factory: AadHttpClientFactory,
    private readonly _baseUrl: string,
    private readonly _appIdUri: string
  ) {}

  public getDashboard(): Promise<IDashboard> {
    return this._json<IDashboard>('GET', '/me/dashboard');
  }

  public getTeamOverview(): Promise<ITeamOverview> {
    return this._json<ITeamOverview>('GET', '/team/overview');
  }

  public getCourseProgress(courseId: number): Promise<ILessonProgress[]> {
    return this._json<ILessonProgress[]>('GET', `/me/courses/${courseId}/progress`);
  }

  public completeLesson(courseId: number, lessonId: number, doneStep?: string): Promise<ILessonProgress> {
    return this._json<ILessonProgress>('POST', `/lessons/${lessonId}/complete`, { courseId, doneStep });
  }

  public startLesson(courseId: number, lessonId: number): Promise<ILessonProgress> {
    return this._json<ILessonProgress>('POST', `/lessons/${lessonId}/start`, { courseId });
  }

  public getQuiz(lessonId: number): Promise<IQuiz> {
    return this._json<IQuiz>('GET', `/quiz/${lessonId}`);
  }

  public submitQuiz(courseId: number, lessonId: number, answers: Record<number, number[]>): Promise<IQuizResult> {
    return this._json<IQuizResult>('POST', `/quiz/${lessonId}/submit`, { courseId, answers });
  }

  public launchScorm(courseId: number, lessonId: number, returnUrl: string): Promise<IScormLaunch> {
    return this._json<IScormLaunch>('POST', `/scorm/${lessonId}/launch`, { courseId, returnUrl });
  }

  public refreshScorm(courseId: number, lessonId: number): Promise<ILessonProgress> {
    return this._json<ILessonProgress>('POST', `/scorm/${lessonId}/refresh`, { courseId });
  }

  public async inspectScorm(file: File): Promise<IScormInspectResult> {
    const res = await this._send('POST', '/scorm/inspect', await file.arrayBuffer(), 'application/zip');
    return this._read<IScormInspectResult>(res);
  }

  public async importScorm(
    file: File, provider: ScormProviderId, courseId: number, moduleId: number
  ): Promise<IScormImportResult> {
    const q = `?provider=${provider}&courseId=${courseId}&moduleId=${moduleId}&fileName=${encodeURIComponent(file.name)}`;
    const res = await this._send('POST', `/scorm/import${q}`, await file.arrayBuffer(), 'application/zip');
    return this._read<IScormImportResult>(res);
  }

  /** Lädt das Zertifikat als PDF und öffnet es im Browser. */
  public async downloadCertificate(courseId: number): Promise<void> {
    await this._openPdf(`/certificates/${courseId}/pdf`);
  }

  /** Version der LMS-API. */
  public async getVersion(): Promise<{ version: string; node?: string }> {
    return this._json('GET', '/version');
  }

  /** Was die API im Ordner der Zertifikatsgestaltung findet (nur LMS-Admins). */
  public async getBrandingStatus(): Promise<IBrandingStatus | undefined> {
    return (await this._json<IBrandingStatus | undefined>('GET', '/certificate-branding')) || undefined;
  }

  /** Personenvorschläge für die Auswahl (nur LMS-Admins). */
  public async searchUsers(search: string): Promise<Array<{ oid: string; name?: string; upn?: string; mail?: string; jobTitle?: string }>> {
    return this._json('GET', `/manage/users?search=${encodeURIComponent(search.trim())}`);
  }

  /** Stand einer Person (nur LMS-Admins). */
  public async getLearner(user: string): Promise<ILearnerOverview> {
    return this._json<ILearnerOverview>('GET', `/manage/learner?user=${encodeURIComponent(user.trim())}`);
  }

  /** Kurs zurücksetzen, Zertifikat widerrufen oder Quiz-Versuche freigeben (nur LMS-Admins). */
  public async learnerAction(action: ILearnerAction): Promise<{ ok: boolean; message: string }> {
    return this._json<{ ok: boolean; message: string }>('POST', '/manage/learner/action', action);
  }

  /** Zertifikat-Vorschau mit Beispieldaten (nur LMS-Admins). */
  public async previewCertificate(): Promise<void> {
    await this._openPdf('/certificate-preview');
  }

  private async _openPdf(path: string): Promise<void> {
    const res = await this._send('GET', path);
    if (!res.ok) throw new Error(await this._errorText(res));
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    window.open(url, '_blank', 'noopener');
    window.setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  private async _json<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    const res = await this._send(method, path, body === undefined ? undefined : JSON.stringify(body), 'application/json');
    return this._read<T>(res);
  }

  private async _read<T>(res: HttpClientResponse): Promise<T> {
    if (!res.ok) throw new Error(await this._errorText(res));
    return (await res.json()) as T;
  }

  private async _send(
    method: 'GET' | 'POST', path: string, body?: string | ArrayBuffer, contentType?: string
  ): Promise<HttpClientResponse> {
    if (!this._client) {
      this._client = await this._factory.getClient(this._appIdUri);
    }
    const url = `${this._baseUrl.replace(/\/$/, '')}${path}`;
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (body !== undefined && contentType) headers['Content-Type'] = contentType;
    const config = AadHttpClient.configurations.v1;
    return method === 'GET'
      ? this._client.get(url, config, { headers })
      : this._client.post(url, config, { headers, body });
  }

  private async _errorText(res: HttpClientResponse): Promise<string> {
    try {
      const data = (await res.json()) as { error?: string };
      if (data.error) return data.error;
    } catch {
      // keine JSON-Antwort
    }
    if (res.status === 404) {
      return 'Diese Funktion gibt es in der LMS-API noch nicht (HTTP 404). Bitte das aktuelle API-Paket deployen.';
    }
    return `Die LMS-API hat mit HTTP ${res.status} geantwortet.`;
  }
}

export interface IBrandingStatus {
  folder: string;
  libraryFound: boolean;
  files: string[];
  loaded: { logo: boolean; dekor: boolean; hintergrund: boolean; einstellungen: boolean };
  errors: string[];
}
