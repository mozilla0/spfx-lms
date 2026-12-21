import { SPHttpClient, type SPHttpClientResponse } from '@microsoft/sp-http';

/** Gestaltung des Zertifikats, gespeichert als einstellungen.json neben Logo und Hintergrund. */
export interface ICertificateSettings {
  /** Akzentfarbe für Titel und Rahmen, z. B. #3D5F82 */
  accent?: string;
  /** Textfarbe, z. B. #14181D */
  text?: string;
  /** Ausstellende Stelle unten rechts */
  issuer?: string;
  /** Rahmen: auto = nur ohne Hintergrund */
  border?: 'auto' | 'true' | 'false';
  /** Position des Logos oben */
  logoPosition?: 'left' | 'center' | 'right';
  /** Ecke des Eckbilds (dekor) */
  decorPosition?: 'bottom-right' | 'bottom-left' | 'top-right' | 'top-left';
  /** Breite des Eckbilds in Prozent der Seitenbreite */
  decorWidth?: number;
}

export type BrandingImage = 'logo' | 'hintergrund' | 'dekor';

export interface IBrandingState {
  settings: ICertificateSettings;
  logoUrl?: string;
  backgroundUrl?: string;
  decorUrl?: string;
  /** Bibliothek «Lernmedien» fehlt (wird beim ersten Speichern angelegt) */
  libraryMissing: boolean;
}

const LIBRARY = 'Lernmedien';
const FOLDER = 'Zertifikat';
const SETTINGS_FILE = 'einstellungen.json';

interface IFile { Name: string; ServerRelativeUrl: string; TimeLastModified: string }

/**
 * Liest und schreibt Logo, Hintergrund und Einstellungen des Zertifikats in «Lernmedien/Zertifikat»
 * mit den Rechten der angemeldeten Person (Besitzer der Website). Die LMS-API liest dieselben Dateien.
 */
export class BrandingService {
  public constructor(private readonly _http: SPHttpClient, private readonly _webUrl: string) {}

  private get _base(): string {
    return this._webUrl.replace(/\/$/, '');
  }

  private get _webPath(): string {
    return new URL(this._base).pathname.replace(/\/$/, '');
  }

  private get _folderPath(): string {
    return `${this._webPath}/${LIBRARY}/${FOLDER}`;
  }

  private _q(s: string): string {
    return s.replace(/'/g, "''");
  }

  public async load(): Promise<IBrandingState> {
    const lib = await this._http.get(`${this._base}/_api/web/lists/getbytitle('${LIBRARY}')?$select=Id`, SPHttpClient.configurations.v1);
    if (!lib.ok) return { settings: {}, libraryMissing: true };

    const res = await this._http.get(
      `${this._base}/_api/web/GetFolderByServerRelativePath(decodedurl='${encodeURIComponent(this._q(this._folderPath))}')/Files?$select=Name,ServerRelativeUrl,TimeLastModified`,
      SPHttpClient.configurations.v1,
      { headers: { Accept: 'application/json;odata=nometadata' } }
    );
    const files: IFile[] = res.ok ? ((await res.json()) as { value: IFile[] }).value : [];
    const find = (base: string): IFile | undefined =>
      files.find(f => ['png', 'jpg', 'jpeg'].some(ext => f.Name.toLowerCase() === `${base}.${ext}`));
    const url = (f?: IFile): string | undefined =>
      f ? `${new URL(this._base).origin}${f.ServerRelativeUrl}?v=${encodeURIComponent(f.TimeLastModified)}` : undefined;

    let settings: ICertificateSettings = {};
    const json = files.find(f => f.Name.toLowerCase() === SETTINGS_FILE);
    if (json) {
      const r = await this._http.get(
        `${this._base}/_api/web/GetFileByServerRelativePath(decodedurl='${encodeURIComponent(this._q(json.ServerRelativeUrl))}')/$value`,
        SPHttpClient.configurations.v1
      );
      if (r.ok) {
        try {
          settings = JSON.parse(await r.text()) as ICertificateSettings;
        } catch {
          settings = {};
        }
      }
    }
    return { settings, logoUrl: url(find('logo')), backgroundUrl: url(find('hintergrund')), decorUrl: url(find('dekor')), libraryMissing: false };
  }

  /** Bibliothek und Ordner anlegen, falls sie fehlen. */
  private async _ensureFolder(): Promise<void> {
    const lib = await this._http.get(`${this._base}/_api/web/lists/getbytitle('${LIBRARY}')?$select=Id`, SPHttpClient.configurations.v1);
    if (!lib.ok) {
      await this._check(await this._http.post(`${this._base}/_api/web/lists`, SPHttpClient.configurations.v1, {
        headers: { Accept: 'application/json;odata=nometadata', 'Content-Type': 'application/json;odata=nometadata' },
        body: JSON.stringify({ Title: LIBRARY, BaseTemplate: 101, Description: 'Medien für das Lernportal' })
      }), 'Bibliothek «Lernmedien» konnte nicht angelegt werden');
    }
    const folder = await this._http.get(
      `${this._base}/_api/web/GetFolderByServerRelativePath(decodedurl='${encodeURIComponent(this._q(this._folderPath))}')?$select=Exists`,
      SPHttpClient.configurations.v1,
      { headers: { Accept: 'application/json;odata=nometadata' } }
    );
    const exists = folder.ok && ((await folder.json()) as { Exists?: boolean }).Exists !== false;
    if (!exists) {
      await this._check(await this._http.post(
        `${this._base}/_api/web/folders/AddUsingPath(decodedurl='${encodeURIComponent(this._q(this._folderPath))}')`,
        SPHttpClient.configurations.v1,
        { headers: { Accept: 'application/json;odata=nometadata' } }
      ), 'Ordner «Lernmedien/Zertifikat» konnte nicht angelegt werden');
    }
  }

  private async _upload(name: string, body: ArrayBuffer | string): Promise<void> {
    await this._ensureFolder();
    const res = await this._http.post(
      `${this._base}/_api/web/GetFolderByServerRelativePath(decodedurl='${encodeURIComponent(this._q(this._folderPath))}')/Files/AddUsingPath(decodedurl='${encodeURIComponent(name)}',overwrite=true)`,
      SPHttpClient.configurations.v1,
      { headers: { Accept: 'application/json;odata=nometadata' }, body }
    );
    await this._check(res, `«${name}» konnte nicht gespeichert werden`);
  }

  /** Datei «logo», «hintergrund» bzw. «dekor» in allen Endungen in den Papierkorb verschieben. */
  public async remove(base: BrandingImage): Promise<void> {
    for (const ext of ['png', 'jpg', 'jpeg']) {
      const path = `${this._folderPath}/${base}.${ext}`;
      await this._http.post(
        `${this._base}/_api/web/GetFileByServerRelativePath(decodedurl='${encodeURIComponent(this._q(path))}')/recycle()`,
        SPHttpClient.configurations.v1,
        { headers: { Accept: 'application/json;odata=nometadata' } }
      ); // 404 bei fehlender Datei ist in Ordnung
    }
  }

  /** Logo, Hintergrund oder Eckbild ersetzen (PNG oder JPG). */
  public async uploadImage(base: BrandingImage, file: File): Promise<void> {
    const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
    const png = head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47;
    const jpg = head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
    if (!png && !jpg) throw new Error('Bitte eine PNG- oder JPG-Datei wählen (SVG wird nicht unterstützt).');
    if (file.size > 10 * 1024 * 1024) throw new Error('Die Datei ist grösser als 10 MB.');
    await this.remove(base);
    await this._upload(`${base}.${png ? 'png' : 'jpg'}`, await file.arrayBuffer());
  }

  public async saveSettings(settings: ICertificateSettings): Promise<void> {
    await this._upload(SETTINGS_FILE, JSON.stringify(settings, undefined, 2));
  }

  private async _check(res: SPHttpClientResponse, message: string): Promise<void> {
    if (res.ok) return;
    if (res.status === 403) throw new Error(`${message}: Keine Berechtigung. Dafür braucht es Bearbeitungsrechte auf der Website.`);
    throw new Error(`${message} (HTTP ${res.status}).`);
  }
}
