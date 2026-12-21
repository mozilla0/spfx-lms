import { graph } from './graph.js';
import { config } from './config.js';

/**
 * Gestaltung des Zertifikats – ohne Deployment änderbar:
 * - Dateien in der Bibliothek «Lernmedien», Ordner «Zertifikat» (über LMS_CERT_FOLDER änderbar):
 *   logo.png / logo.jpg       → Firmenlogo oben in der Mitte
 *   hintergrund.png / .jpg    → ganzseitiger Hintergrund (A4 quer, z. B. 3508 × 2480 px)
 * - App Settings:
 *   LMS_CERT_ACCENT  Akzentfarbe für Titel und Rahmen, z. B. #3D5F82
 *   LMS_CERT_TEXT    Textfarbe, z. B. #14181D (bei dunklem Hintergrund hell wählen)
 *   LMS_CERT_ISSUER  Name der ausstellenden Stelle, erscheint unten rechts
 *   LMS_CERT_BORDER  false = keinen Rahmen zeichnen (Standard: Rahmen nur ohne Hintergrund)
 * Die Dateien werden 10 Minuten zwischengespeichert.
 */
export interface ICertificateBranding {
  logo?: IImage;
  background?: IImage;
  accent: [number, number, number];
  text: [number, number, number];
  issuer?: string;
  border: boolean;
}

export interface IImage {
  bytes: Uint8Array;
  type: 'png' | 'jpg';
}

interface IDriveItem { id: string; name: string; file?: unknown }

const TTL_MS = 10 * 60 * 1000;
let cache: { at: number; value: Pick<ICertificateBranding, 'logo' | 'background'> } | undefined;

export function parseHex(value: string | undefined, fallback: [number, number, number]): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec((value ?? '').trim());
  if (!m) return fallback;
  const n = parseInt(m[1], 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/** Erkennt PNG und JPEG an den ersten Bytes; andere Formate (z. B. SVG) werden ignoriert. */
export function imageType(bytes: Uint8Array): 'png' | 'jpg' | undefined {
  if (bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'png';
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpg';
  return undefined;
}

async function download(driveId: string, itemId: string): Promise<Uint8Array> {
  const meta = await graph<{ '@microsoft.graph.downloadUrl'?: string }>(
    `/drives/${driveId}/items/${itemId}?$select=id,@microsoft.graph.downloadUrl`
  );
  const url = meta['@microsoft.graph.downloadUrl'];
  if (!url) throw new Error('Kein Download-Link für die Zertifikatsdatei.');
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Zertifikatsdatei: HTTP ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

async function loadFiles(): Promise<Pick<ICertificateBranding, 'logo' | 'background'>> {
  const folder = (process.env.LMS_CERT_FOLDER ?? 'Lernmedien/Zertifikat').replace(/^\/+|\/+$/g, '');
  const [libraryName, ...rest] = folder.split('/');
  const subPath = rest.join('/');
  const drives = await graph<{ value: Array<{ id: string; name: string }> }>(`/sites/${config.siteId}/drives?$select=id,name`);
  const drive = drives.value.find(d => d.name.toLowerCase() === libraryName.toLowerCase());
  if (!drive) return {};
  const children = await graph<{ value: IDriveItem[] }>(
    subPath ? `/drives/${drive.id}/root:/${encodeURI(subPath)}:/children?$select=id,name,file` : `/drives/${drive.id}/root/children?$select=id,name,file`
  ).catch(() => ({ value: [] as IDriveItem[] }));

  const pick = async (base: string): Promise<IImage | undefined> => {
    const item = children.value.find(i => i.file && /\.(png|jpe?g)$/i.test(i.name) && i.name.toLowerCase().replace(/\.(png|jpe?g)$/, '') === base);
    if (!item) return undefined;
    const bytes = await download(drive.id, item.id);
    const type = imageType(bytes);
    return type ? { bytes, type } : undefined;
  };
  const [logo, background] = await Promise.all([pick('logo'), pick('hintergrund')]);
  return { logo, background };
}

export async function getCertificateBranding(): Promise<ICertificateBranding> {
  if (!cache || Date.now() - cache.at > TTL_MS) {
    let value: Pick<ICertificateBranding, 'logo' | 'background'> = {};
    try {
      value = await loadFiles();
    } catch {
      // Ohne Logo/Hintergrund weiter – das Zertifikat soll nie an der Gestaltung scheitern.
      value = {};
    }
    cache = { at: Date.now(), value };
  }
  const borderSetting = (process.env.LMS_CERT_BORDER ?? '').toLowerCase();
  return {
    ...cache.value,
    accent: parseHex(process.env.LMS_CERT_ACCENT, [0.06, 0.42, 0.74]),
    text: parseHex(process.env.LMS_CERT_TEXT, [0.2, 0.19, 0.19]),
    issuer: process.env.LMS_CERT_ISSUER || undefined,
    border: borderSetting === 'false' ? false : borderSetting === 'true' ? true : !cache.value.background
  };
}

/** Für Tests und nach dem Hochladen neuer Dateien über die Vorschau. */
export function clearBrandingCache(): void {
  cache = undefined;
}
