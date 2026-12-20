import { createHash } from 'node:crypto';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

export interface ICertificateData {
  oid: string;
  name: string;
  courseTitle: string;
  courseId: number;
  completedAt: string;
  validUntil?: string;
  responsible?: string;
  courseVersion?: string;
}

function date(iso: string): string {
  return new Date(iso).toLocaleDateString('de-CH', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Zurich' });
}

/** Prüfnummer: aus Person, Kurs und Abschlussdatum abgeleitet, damit sie reproduzierbar ist. */
export function certificateNumber(d: ICertificateData): string {
  return createHash('sha256').update(`${d.oid}|${d.courseId}|${d.completedAt}|${d.courseVersion ?? ''}`).digest('hex').slice(0, 12).toUpperCase();
}

/** Erzeugt ein schlichtes Zertifikat (A4 quer) als PDF. */
export async function createCertificatePdf(d: ICertificateData): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Zertifikat – ${d.courseTitle}`);
  pdf.setLanguage('de-CH');
  const page = pdf.addPage([841.89, 595.28]);
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const { width, height } = page.getSize();
  const primary = rgb(0.06, 0.42, 0.74);
  const text = rgb(0.2, 0.19, 0.19);

  page.drawRectangle({ x: 24, y: 24, width: width - 48, height: height - 48, borderColor: primary, borderWidth: 2 });

  const center = (s: string, y: number, size: number, font = regular, color = text): void => {
    const w = font.widthOfTextAtSize(s, size);
    page.drawText(s, { x: (width - w) / 2, y, size, font, color });
  };

  center('Zertifikat', height - 140, 40, bold, primary);
  center('Hiermit wird bestätigt, dass', height - 200, 14);
  center(d.name || 'Teilnehmende Person', height - 245, 28, bold);
  center('den Kurs', height - 285, 14);
  center(d.courseTitle, height - 325, 22, bold);
  center(`am ${date(d.completedAt)} erfolgreich abgeschlossen hat.`, height - 360, 14);
  const meta = [d.courseVersion ? `Kursversion ${d.courseVersion}` : '', d.validUntil ? `Gültig bis ${date(d.validUntil)}` : '']
    .filter(Boolean).join('  ·  ');
  if (meta) center(meta, height - 395, 12);

  page.drawText(`Prüfnummer ${certificateNumber(d)}`, { x: 60, y: 60, size: 10, font: regular, color: text });
  if (d.responsible) {
    const label = `Verantwortlich: ${d.responsible}`;
    page.drawText(label, { x: width - 60 - regular.widthOfTextAtSize(label, 10), y: 60, size: 10, font: regular, color: text });
  }
  return pdf.save();
}
