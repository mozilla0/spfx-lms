import { app, type HttpRequest, type InvocationContext } from '@azure/functions';
import { randomUUID } from 'node:crypto';
import { HttpError, authed, intParam, json, readJson, toErrorResponse } from '../lib/http.js';
import type { IUser } from '../lib/auth.js';
import { config } from '../lib/config.js';
import { createLesson, getCatalog, getLesson } from '../lib/catalog.js';
import { assertUnlocked, completeLesson, startLesson, type ILessonProgressDto } from '../lib/progress.js';
import { learnerId, registrationId, safeEqual } from '../lib/pseudonym.js';
import { getEntity, upsert, type IScormRegistrationEntity } from '../lib/storage.js';
import { inspectPackage } from '../scorm/manifest.js';
import { getProvider } from '../scorm/index.js';
import { audit } from '../lib/audit.js';

const MAX_PACKAGE_BYTES = 95 * 1024 * 1024; // knapp unter dem Request-Limit der Functions

async function readZip(req: HttpRequest): Promise<Uint8Array> {
  const buf = new Uint8Array(await req.arrayBuffer());
  if (buf.byteLength === 0) throw new HttpError(400, 'Es wurde keine Datei übermittelt.');
  if (buf.byteLength > MAX_PACKAGE_BYTES) throw new HttpError(413, 'Das Paket ist grösser als 95 MB.');
  return buf;
}

/** Paket prüfen, ohne etwas zu speichern (Vorschau in der Import-Ansicht). */
app.http('scormInspect', {
  route: 'scorm/inspect',
  methods: ['POST'],
  authLevel: 'anonymous',
  handler: authed(async req => {
    const zip = await readZip(req);
    try {
      const info = inspectPackage(zip);
      return json({ title: info.title, standard: info.standard, launchFile: info.launchFile, scoCount: info.scoCount, masteryScore: info.masteryScore, warnings: info.warnings });
    } catch (e) {
      throw new HttpError(400, (e as Error).message);
    }
  }, { admin: true })
});

/** Paket beim gewählten Dienst importieren und als Lektion in der Liste «Lektionen» anlegen. */
app.http('scormImport', {
  route: 'scorm/import',
  methods: ['POST'],
  authLevel: 'anonymous',
  handler: authed(async (req, user, ctx) => {
    const providerId = req.query.get('provider') ?? 'openscorm';
    const courseId = intParam(req.query.get('courseId'), 'courseId');
    const moduleId = intParam(req.query.get('moduleId'), 'moduleId');
    const fileName = (req.query.get('fileName') ?? 'paket.zip').replace(/[^\w.\- ]/g, '_');

    const catalog = await getCatalog(true);
    const module = catalog.modules.find(m => m.id === moduleId && m.courseId === courseId);
    if (!module) throw new HttpError(400, 'Das Modul gehört nicht zu diesem Kurs.');

    const zip = await readZip(req);
    let info;
    try {
      info = inspectPackage(zip);
    } catch (e) {
      throw new HttpError(400, (e as Error).message);
    }
    if (providerId === 'openscorm' && (info.standard === 'SCORM 2004' || info.standard === 'cmi5')) {
      throw new HttpError(400, `${info.standard} wird von OpenSCORM nicht unterstützt. Bitte SCORM Cloud wählen.`);
    }

    const provider = getProvider(providerId);
    const externalId = await provider.importPackage(zip, fileName, `lms-${randomUUID()}`);
    const order = Math.max(0, ...catalog.lessons.filter(l => l.moduleId === moduleId).map(l => l.order)) + 1;

    const lessonId = await createLesson({
      Title: info.title,
      LmsKursLookupId: String(courseId),
      LmsModulLookupId: String(moduleId),
      LmsReihenfolge: order,
      LmsTyp: 'SCORM',
      LmsExterneId: externalId,
      LmsScormAnbieter: provider.id
    });
    ctx.log(`SCORM-Paket «${info.title}» als Lektion ${lessonId} importiert (${provider.id}, ${externalId}).`);
    await audit({
      action: 'scorm_imported', oid: user.oid, upn: user.upn, courseId, lessonId,
      courseVersion: catalog.courses.find(c => c.id === courseId)?.version,
      detail: { provider: provider.id, externalId, standard: info.standard, fileName }
    });
    return json({ lessonId, title: info.title }, 201);
  }, { admin: true })
});

/** Launch-Link für die angemeldete Person (Registrierung wird bei Bedarf angelegt). */
app.http('scormLaunch', {
  route: 'scorm/{lessonId}/launch',
  methods: ['POST'],
  authLevel: 'anonymous',
  handler: authed(async (req, user) => {
    const lessonId = intParam(req.params.lessonId, 'lessonId');
    const body = await readJson<{ courseId: number; returnUrl: string }>(req);
    const courseId = intParam(String(body.courseId), 'courseId');
    const lesson = await getLesson(courseId, lessonId);
    if (lesson.type !== 'SCORM') throw new HttpError(400, 'Diese Lektion ist kein SCORM-Paket.');
    await assertUnlocked(user.oid, courseId, lessonId);

    const returnUrl = String(body.returnUrl ?? '');
    if (config.portalUrl && !returnUrl.startsWith(config.portalUrl)) {
      throw new HttpError(400, 'Ungültige Rücksprungadresse.');
    }

    const provider = getProvider(lesson.scormProvider);
    const regId = registrationId(user.oid, lessonId);
    await upsert<IScormRegistrationEntity>('scormRegistrations', {
      partitionKey: regId,
      rowKey: 'r',
      oid: user.oid,
      courseId,
      lessonId,
      provider: provider.id,
      createdAt: new Date().toISOString()
    });
    const launchUrl = await provider.getLaunchUrl({
      externalId: lesson.externalId,
      registrationId: regId,
      learnerId: learnerId(user.oid),
      returnUrl
    });
    await startLesson(user, courseId, lessonId);
    return json({ launchUrl });
  })
});

/** Ergebnis beim Dienst abfragen und in den eigenen Fortschritt übernehmen. */
async function applyResult(user: IUser, courseId: number, lessonId: number): Promise<ILessonProgressDto> {
  const lesson = await getLesson(courseId, lessonId);
  const provider = getProvider(lesson.scormProvider);
  const result = await provider.getResult(registrationId(user.oid, lessonId));
  if (!result) {
    return { lessonId, courseId, status: 'not_started' };
  }
  const complete = result.completed && result.passed !== false;
  return completeLesson(user, courseId, lessonId, {
    score: result.scorePercent,
    timeSeconds: result.timeSeconds,
    complete
  }, true);
}

app.http('scormRefresh', {
  route: 'scorm/{lessonId}/refresh',
  methods: ['POST'],
  authLevel: 'anonymous',
  handler: authed(async (req, user) => {
    const lessonId = intParam(req.params.lessonId, 'lessonId');
    const body = await readJson<{ courseId: number }>(req);
    return json(await applyResult(user, intParam(String(body.courseId), 'courseId'), lessonId));
  })
});

/**
 * Webhook der SCORM-Dienste: /api/scorm/webhook/{provider}?secret=…
 * Der Inhalt wird nicht übernommen, sondern nur als Auslöser genutzt: Das Ergebnis wird
 * danach direkt beim Dienst abgefragt, damit gefälschte Aufrufe nichts bewirken.
 */
app.http('scormWebhook', {
  route: 'scorm/webhook/{provider}',
  methods: ['POST'],
  authLevel: 'anonymous',
  handler: async (req: HttpRequest, ctx: InvocationContext) => {
    try {
      if (!safeEqual(req.query.get('secret') ?? '', config.webhookSecret)) {
        throw new HttpError(401, 'Ungültiges Webhook-Secret.');
      }
      const provider = getProvider(req.params.provider ?? '');
      let body: unknown;
      try {
        body = await req.json();
      } catch {
        body = undefined;
      }
      const regId = provider.registrationFromWebhook(body);
      if (!regId) return json({ ok: true, ignored: 'keine Registrierung' });
      const reg = await getEntity<IScormRegistrationEntity>('scormRegistrations', regId, 'r');
      if (!reg) return json({ ok: true, ignored: 'unbekannte Registrierung' });
      await applyResult({ oid: reg.oid, name: '', upn: '', roles: [] }, reg.courseId, reg.lessonId);
      return json({ ok: true });
    } catch (e) {
      return toErrorResponse(e, ctx);
    }
  }
});
