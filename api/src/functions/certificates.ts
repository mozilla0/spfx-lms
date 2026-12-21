import { app } from '@azure/functions';
import { HttpError, authed, intParam, json } from '../lib/http.js';
import { getCatalog } from '../lib/catalog.js';
import { certificateNumber, createCertificatePdf, type ICertificateData } from '../lib/certificate.js';
import { audit } from '../lib/audit.js';
import { getEntity, type ICourseStatusEntity } from '../lib/storage.js';
import { clearBrandingCache, getBrandingDiagnostics, getCertificateBranding } from '../lib/certificateBranding.js';

/** Zertifikat als PDF – nur für abgeschlossene Kurse der angemeldeten Person. */
app.http('certificatePdf', {
  route: 'certificates/{courseId}/pdf',
  methods: ['GET'],
  authLevel: 'anonymous',
  handler: authed(async (req, user) => {
    const courseId = intParam(req.params.courseId, 'courseId');
    const status = await getEntity<ICourseStatusEntity>('courseStatus', user.oid, String(courseId));
    if (!status || status.status !== 'completed' || !status.completedAt) {
      throw new HttpError(404, 'Für diesen Kurs gibt es noch kein Zertifikat.');
    }
    const course = (await getCatalog()).courses.find(c => c.id === courseId);
    const data: ICertificateData = {
      oid: user.oid,
      name: user.name,
      courseId,
      courseTitle: course?.title ?? `Kurs ${courseId}`,
      completedAt: status.completedAt,
      validUntil: status.validUntil,
      responsible: course?.responsible,
      courseVersion: status.courseVersion
    };
    const pdf = await createCertificatePdf(data, await getCertificateBranding());
    await audit({
      action: 'certificate_issued', oid: user.oid, upn: user.upn, courseId, courseVersion: status.courseVersion,
      detail: { number: certificateNumber(data), completedAt: status.completedAt }
    });
    return {
      status: 200,
      body: pdf,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="Zertifikat-${courseId}.pdf"`,
        'Cache-Control': 'no-store'
      }
    };
  })
});

/** Vorschau mit Beispieldaten für LMS-Admins – lädt Logo und Hintergrund neu (ohne Cache). */
app.http('certificatePreview', {
  route: 'certificate-preview',
  methods: ['GET'],
  authLevel: 'anonymous',
  handler: authed(async (_req, user) => {
    clearBrandingCache();
    const now = new Date();
    const until = new Date(now);
    until.setMonth(until.getMonth() + 12);
    const pdf = await createCertificatePdf({
      oid: user.oid,
      name: user.name || 'Vorname Nachname',
      courseId: 0,
      courseTitle: 'Beispielkurs für die Vorschau',
      completedAt: now.toISOString(),
      validUntil: until.toISOString(),
      responsible: 'Team Lernportal',
      courseVersion: '1.0'
    }, await getCertificateBranding());
    return {
      status: 200,
      body: pdf,
      headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': 'inline; filename="Zertifikat-Vorschau.pdf"', 'Cache-Control': 'no-store' }
    };
  }, { admin: true })
});

app.http('certificateBrandingStatus', {
  route: 'certificate-branding',
  methods: ['GET'],
  authLevel: 'anonymous',
  handler: authed(async () => {
    clearBrandingCache();
    return json((await getBrandingDiagnostics()) ?? null);
  }, { admin: true })
});
