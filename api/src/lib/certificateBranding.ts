import { graph } from './graph.js';
import { config } from './config.js';

/**
 * Gestaltung des Zertifikats – ohne Deployment änderbar:
 * - Dateien in der Bibliothek «Lernmedien», Ordner «Zertifikat» (über LMS_CERT_FOLDER änderbar):
 *   logo.png / logo.jpg       → Firmenlogo oben (links, Mitte oder rechts)
 *   dekor.png / dekor.jpg     → Eckbild, z. B. Bergsilhouette (Ecke und Breite einstellbar)
 *   hintergrund.png / .jpg    → ganzseitiger Hintergrund (A4 quer, z. B. 3508 × 2480 px)
 * - einstellungen.json im selben Ordner (vom Webpart unter Verwaltung › Zertifikat geschrieben),
 *   Felder accent, text, issuer, border – hat Vorrang vor den App Settings
 * - App Settings (Fallback):
 *   LMS_CERT_ACCENT  Akzentfarbe für Titel und Rahmen, z. B. #3D5F82
 *   LMS_CERT_TEXT    Textfarbe, z. B. #14181D (bei dunklem Hintergrund hell wählen)
 *   LMS_CERT_ISSUER  Name der ausstellenden Stelle, erscheint unten rechts
 *   LMS_CERT_BORDER  false = keinen Rahmen zeichnen (Standard: Rahmen nur ohne Hintergrund)
 * Die Dateien werden 10 Minuten zwischengespeichert.
 */
export type LogoPosition = 'left' | 'center' | 'right';
export type DecorPosition = 'bottom-right' | 'bottom-left' | 'top-right' | 'top-left';

export interface ICertificateBranding {
  logo?: IImage;
  background?: IImage;
  /** Eckbild, z. B. eine Bergsilhouette (dekor.png|jpg) */
  decor?: IImage;
  logoPosition?: LogoPosition;
  decorPosition?: DecorPosition;
  /** Breite des Eckbilds in Prozent der Seitenbreite (10–60) */
  decorWidth?: number;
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
/** Einstellungen aus dem Webpart (einstellungen.json); haben Vorrang vor den App Settings. */
export interface IBrandingSettings {
  accent?: string;
  text?: string;
  issuer?: string;
  border?: 'auto' | 'true' | 'false';
  logoPosition?: LogoPosition;
  decorPosition?: DecorPosition;
  decorWidth?: number;
}

interface ILoaded {
  logo?: IImage;
  background?: IImage;
  decor?: IImage;
  settings: IBrandingSettings;
  diagnostics?: IBrandingDiagnostics;
}

/** Was die API beim Laden gefunden hat – für die Anzeige im Webpart. */
export interface IBrandingDiagnostics {
  folder: string;
  libraryFound: boolean;
  files: string[];
  loaded: { logo: boolean; dekor: boolean; hintergrund: boolean; einstellungen: boolean };
  errors: string[];
}

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

let cache: { at: number; value: ILoaded } | undefined;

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

async function loadFiles(): Promise<ILoaded> {
  const folder = (process.env.LMS_CERT_FOLDER ?? 'Lernmedien/Zertifikat').replace(/^\/+|\/+$/g, '');
  const [libraryName, ...rest] = folder.split('/');
  const subPath = rest.join('/');
  const diagnostics: IBrandingDiagnostics = {
    folder,
    libraryFound: false,
    files: [],
    loaded: { logo: false, dekor: false, hintergrund: false, einstellungen: false },
    errors: []
  };
  // Bibliothek über Anzeigename oder URL-Namen finden (webUrl endet auf den URL-Namen).
  const drives = await graph<{ value: Array<{ id: string; name: string; webUrl?: string }> }>(`/sites/${config.siteId}/drives?$select=id,name,webUrl`);
  const wanted = libraryName.toLowerCase();
  const drive =
    drives.value.find(d => d.name.toLowerCase() === wanted) ??
    drives.value.find(d => decodeURIComponent(d.webUrl ?? '').toLowerCase().replace(/\/+$/, '').endsWith(`/${wanted}`));
  if (!drive) {
    diagnostics.errors.push(`Bibliothek «${libraryName}» nicht gefunden (vorhanden: ${drives.value.map(d => d.name).join(', ') || 'keine'}).`);
    return { settings: {}, diagnostics };
  }
  diagnostics.libraryFound = true;
  const children = await graph<{ value: IDriveItem[] }>(
    subPath ? `/drives/${drive.id}/root:/${encodeURI(subPath)}:/children?$select=id,name,file` : `/drives/${drive.id}/root/children?$select=id,name,file`
  ).catch((e: unknown) => {
    diagnostics.errors.push(`Ordner «${folder}» nicht lesbar: ${message(e)}`);
    return { value: [] as IDriveItem[] };
  });
  diagnostics.files = children.value.filter(i => i.file).map(i => i.name);

  // Jede Datei einzeln laden: ein Fehler bei einer Datei soll die anderen nicht verhindern.
  const pick = async (base: 'logo' | 'dekor' | 'hintergrund'): Promise<IImage | undefined> => {
    const item = children.value.find(i => i.file && /\.(png|jpe?g)$/i.test(i.name) && i.name.toLowerCase().replace(/\.(png|jpe?g)$/, '') === base);
    if (!item) return undefined;
    try {
      const bytes = await download(drive.id, item.id);
      const type = imageType(bytes);
      if (!type) {
        diagnostics.errors.push(`${item.name}: kein gültiges PNG oder JPG.`);
        return undefined;
      }
      diagnostics.loaded[base] = true;
      return { bytes, type };
    } catch (e) {
      diagnostics.errors.push(`${item.name}: ${message(e)}`);
      return undefined;
    }
  };
  const readSettings = async (): Promise<IBrandingSettings> => {
    const item = children.value.find(i => i.file && i.name.toLowerCase() === 'einstellungen.json');
    if (!item) return {};
    try {
      const parsed = JSON.parse(new TextDecoder().decode(await download(drive.id, item.id))) as IBrandingSettings;
      if (!parsed || typeof parsed !== 'object') return {};
      diagnostics.loaded.einstellungen = true;
      return parsed;
    } catch (e) {
      diagnostics.errors.push(`${item.name}: ${message(e)}`);
      return {};
    }
  };
  const [logo, background, decor, settings] = await Promise.all([pick('logo'), pick('hintergrund'), pick('dekor'), readSettings()]);
  return { logo, background, decor, settings, diagnostics };
}

export async function getCertificateBranding(): Promise<ICertificateBranding> {
  if (!cache || Date.now() - cache.at > TTL_MS) {
    let value: ILoaded = { settings: {} };
    try {
      value = await loadFiles();
    } catch (e) {
      // Ohne Logo/Hintergrund weiter – das Zertifikat soll nie an der Gestaltung scheitern.
      value = {
        settings: {},
        diagnostics: {
          folder: process.env.LMS_CERT_FOLDER ?? 'Lernmedien/Zertifikat',
          libraryFound: false,
          files: [],
          loaded: { logo: false, dekor: false, hintergrund: false, einstellungen: false },
          errors: [message(e)]
        }
      };
    }
    cache = { at: Date.now(), value };
  }
  return resolveBranding(cache.value, process.env);
}

/** Einstellungen aus dem Webpart vor App Settings vor Standardwerten. */
export function resolveBranding(loaded: ILoaded, env: Record<string, string | undefined>): ICertificateBranding {
  const s = loaded.settings;
  const borderSetting = (s.border && s.border !== 'auto' ? s.border : (s.border === 'auto' ? '' : env.LMS_CERT_BORDER ?? '')).toLowerCase();
  const logoPositions: LogoPosition[] = ['left', 'center', 'right'];
  const decorPositions: DecorPosition[] = ['bottom-right', 'bottom-left', 'top-right', 'top-left'];
  const width = Number(s.decorWidth);
  return {
    logo: loaded.logo,
    background: loaded.background,
    decor: loaded.decor,
    logoPosition: logoPositions.includes(s.logoPosition as LogoPosition) ? s.logoPosition : 'center',
    decorPosition: decorPositions.includes(s.decorPosition as DecorPosition) ? s.decorPosition : 'bottom-right',
    decorWidth: Number.isFinite(width) && width > 0 ? Math.min(60, Math.max(10, width)) : 35,
    accent: parseHex(s.accent || env.LMS_CERT_ACCENT, [0.06, 0.42, 0.74]),
    text: parseHex(s.text || env.LMS_CERT_TEXT, [0.2, 0.19, 0.19]),
    issuer: (s.issuer ?? env.LMS_CERT_ISSUER ?? '').trim() || undefined,
    border: borderSetting === 'false' ? false : borderSetting === 'true' ? true : !loaded.background
  };
}

/** Diagnose des letzten Ladens (lädt neu, falls nötig). */
export async function getBrandingDiagnostics(): Promise<IBrandingDiagnostics | undefined> {
  await getCertificateBranding();
  return cache?.value.diagnostics;
}

/** Für Tests und nach dem Hochladen neuer Dateien über die Vorschau. */
export function clearBrandingCache(): void {
  cache = undefined;
}
