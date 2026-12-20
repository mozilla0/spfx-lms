import { config } from '../lib/config.js';
import type { ILaunchRequest, IScormProvider, IScormResult } from './provider.js';

/**
 * Adapter für SCORM Cloud (Rustici), REST API v2.
 * Doku: https://cloud.scorm.com/docs/v2/reference/api_overview/
 */
export class ScormCloudProvider implements IScormProvider {
  public readonly id = 'scormcloud' as const;

  private get auth(): string {
    const c = config.scormCloud;
    return `Basic ${Buffer.from(`${c.appId}:${c.secretKey}`).toString('base64')}`;
  }

  private async call<T>(method: string, path: string, body?: unknown, raw?: { body: Blob | FormData }): Promise<{ status: number; data: T | undefined }> {
    const res = await fetch(`${config.scormCloud.baseUrl}${path}`, {
      method,
      headers: {
        Authorization: this.auth,
        Accept: 'application/json',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {})
      },
      body: raw ? raw.body : body !== undefined ? JSON.stringify(body) : undefined
    });
    if (res.status === 404) return { status: 404, data: undefined };
    if (!res.ok) {
      throw new Error(`SCORM Cloud ${method} ${path} → HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
    }
    const text = await res.text();
    return { status: res.status, data: text ? (JSON.parse(text) as T) : undefined };
  }

  public async importPackage(zip: Uint8Array, fileName: string, suggestedId: string): Promise<string> {
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(zip)], { type: 'application/zip' }), fileName);
    const started = await this.call<{ result: string }>(
      'POST', `/courses/importJobs/upload?courseId=${encodeURIComponent(suggestedId)}&mayCreateNewVersion=true`, undefined, { body: form }
    );
    const jobId = started.data?.result;
    if (!jobId) throw new Error('SCORM Cloud hat keine Import-Job-ID geliefert.');

    // Import läuft asynchron: bis zu 2 Minuten warten
    for (let i = 0; i < 60; i++) {
      const job = await this.call<{ status: string; message?: string }>('GET', `/courses/importJobs/${encodeURIComponent(jobId)}`);
      const status = job.data?.status;
      if (status === 'COMPLETE') return suggestedId;
      if (status === 'ERROR') throw new Error(`SCORM Cloud konnte das Paket nicht importieren: ${job.data?.message ?? 'unbekannter Fehler'}`);
      await new Promise(r => setTimeout(r, 2000));
    }
    throw new Error('Der Import bei SCORM Cloud dauert ungewöhnlich lange. Bitte später im SCORM-Cloud-Portal prüfen.');
  }

  public async getLaunchUrl(req: ILaunchRequest): Promise<string> {
    const existing = await this.call('GET', `/registrations/${encodeURIComponent(req.registrationId)}`);
    if (existing.status === 404) {
      await this.call('POST', '/registrations', {
        courseId: req.externalId,
        registrationId: req.registrationId,
        // Nur Pseudonym, keine Personendaten
        learner: { id: req.learnerId, firstName: 'Lernende', lastName: req.learnerId }
      });
    }
    const link = await this.call<{ launchLink: string }>(
      'POST', `/registrations/${encodeURIComponent(req.registrationId)}/launchLink`,
      { redirectOnExitUrl: req.returnUrl, expiry: 300 }
    );
    if (!link.data?.launchLink) throw new Error('SCORM Cloud hat keinen Launch-Link geliefert.');
    return link.data.launchLink;
  }

  public async getResult(registrationId: string): Promise<IScormResult | undefined> {
    const res = await this.call<{
      registrationCompletion?: string;
      registrationSuccess?: string;
      score?: { scaled?: number };
      totalSecondsTracked?: number;
    }>('GET', `/registrations/${encodeURIComponent(registrationId)}`);
    if (!res.data) return undefined;
    const r = res.data;
    return {
      completed: r.registrationCompletion === 'COMPLETED',
      passed: r.registrationSuccess === 'PASSED' ? true : r.registrationSuccess === 'FAILED' ? false : undefined,
      scorePercent: typeof r.score?.scaled === 'number' ? r.score.scaled : undefined,
      timeSeconds: r.totalSecondsTracked
    };
  }

  public registrationFromWebhook(body: unknown): string | undefined {
    const b = body as { registration?: { id?: string }; id?: string; registrationId?: string } | undefined;
    return b?.registration?.id ?? b?.registrationId ?? b?.id;
  }
}
