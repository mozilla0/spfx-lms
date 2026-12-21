import { createHash } from 'node:crypto';
import { PDFDocument, StandardFonts, rgb, type PDFImage } from 'pdf-lib';
import type { ICertificateBranding, IImage } from './certificateBranding.js';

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

/** Erzeugt das Zertifikat (A4 quer) als PDF – mit optionalem Logo, Hintergrund und eigenen Farben. */
export async function createCertificatePdf(d: ICertificateData, branding?: ICertificateBranding): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Zertifikat – ${d.courseTitle}`);
  pdf.setLanguage('de-CH');
  const page = pdf.addPage([841.89, 595.28]);
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const { width, height } = page.getSize();
  const primary = rgb(...(branding?.accent ?? [0.06, 0.42, 0.74]));
  const text = rgb(...(branding?.text ?? [0.2, 0.19, 0.19]));

  const embed = async (img: IImage): Promise<PDFImage | undefined> => {
    try {
      return img.type === 'png' ? await pdf.embedPng(img.bytes) : await pdf.embedJpg(img.bytes);
    } catch {
      return undefined; // defekte Datei: ohne Bild weiter
    }
  };

  // Hintergrund: seitenfüllend, Seitenverhältnis bleibt (überstehende Ränder werden abgeschnitten)
  if (branding?.background) {
    const bg = await embed(branding.background);
    if (bg) {
      const scale = Math.max(width / bg.width, height / bg.height);
      const w = bg.width * scale;
      const h = bg.height * scale;
      page.drawImage(bg, { x: (width - w) / 2, y: (height - h) / 2, width: w, height: h });
    }
  }

  // Eckbild (z. B. Bergsilhouette) in der gewählten Ecke, Breite in Prozent der Seite
  let decorCorner: string | undefined;
  if (branding?.decor) {
    const decor = await embed(branding.decor);
    if (decor) {
      const w = width * ((branding.decorWidth ?? 35) / 100);
      const h = decor.height * (w / decor.width);
      const pos = branding.decorPosition ?? 'bottom-right';
      const margin = 28;
      const x = pos.endsWith('right') ? width - margin - w : margin;
      const y = pos.startsWith('bottom') ? margin : height - margin - h;
      page.drawImage(decor, { x, y, width: w, height: h });
      decorCorner = pos;
    }
  }

  if (branding?.border ?? true) {
    page.drawRectangle({ x: 24, y: 24, width: width - 48, height: height - 48, borderColor: primary, borderWidth: 2 });
  }

  const center = (s: string, y: number, size: number, font = regular, color = text): void => {
    const w = font.widthOfTextAtSize(s, size);
    page.drawText(s, { x: (width - w) / 2, y, size, font, color });
  };

  // Mit Logo oder Hintergrund (z. B. Briefkopf oben) rutscht der Inhalt etwas nach unten
  let offset = branding?.background ? 40 : 0;
  if (branding?.logo) {
    const logo = await embed(branding.logo);
    if (logo) {
      const scale = Math.min(200 / logo.width, 64 / logo.height);
      const w = logo.width * scale;
      const h = logo.height * scale;
      const pos = branding.logoPosition ?? 'center';
      const x = pos === 'left' ? 60 : pos === 'right' ? width - 60 - w : (width - w) / 2;
      page.drawImage(logo, { x, y: height - 60 - h, width: w, height: h });
      offset = 40;
    }
  }

  center('Zertifikat', height - 140 - offset, 40, bold, primary);
  center('Hiermit wird bestätigt, dass', height - 200 - offset, 14);
  center(d.name || 'Teilnehmende Person', height - 245 - offset, 28, bold);
  center('den Kurs', height - 285 - offset, 14);
  center(d.courseTitle, height - 325 - offset, 22, bold);
  center(`am ${date(d.completedAt)} erfolgreich abgeschlossen hat.`, height - 360 - offset, 14);
  const meta = [d.courseVersion ? `Kursversion ${d.courseVersion}` : '', d.validUntil ? `Gültig bis ${date(d.validUntil)}` : '']
    .filter(Boolean).join('  ·  ');
  if (meta) center(meta, height - 395 - offset, 12);

  // Fusszeile: Prüfnummer links, Verantwortlich/Aussteller rechts – weicht einem Eckbild unten aus
  const number = `Prüfnummer ${certificateNumber(d)}`;
  const right = [d.responsible ? `Verantwortlich: ${d.responsible}` : '', branding?.issuer ?? ''].filter(Boolean).join('  ·  ');
  const at = (s: string, side: 'left' | 'right', y: number): void => {
    const x = side === 'left' ? 60 : width - 60 - regular.widthOfTextAtSize(s, 10);
    page.drawText(s, { x, y, size: 10, font: regular, color: text });
  };
  if (decorCorner === 'bottom-right') {
    at(number, 'left', 60);
    if (right) at(right, 'left', 76);
  } else if (decorCorner === 'bottom-left') {
    at(number, 'right', 60);
    if (right) at(right, 'right', 76);
  } else {
    at(number, 'left', 60);
    if (right) at(right, 'right', 60);
  }
  return pdf.save();
}
