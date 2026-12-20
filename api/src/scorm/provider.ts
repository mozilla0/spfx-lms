/**
 * Gemeinsame Schnittstelle für SCORM-Dienste. Das LMS kennt nur diese Schnittstelle;
 * pro Paket wird gespeichert, welcher Dienst es abspielt (Feld LmsScormAnbieter).
 */

export interface IScormResult {
  completed: boolean;
  /** undefined = Paket meldet kein Bestanden/Nicht bestanden */
  passed?: boolean;
  scorePercent?: number;
  timeSeconds?: number;
}

export interface ILaunchRequest {
  externalId: string;
  registrationId: string;
  learnerId: string;
  returnUrl: string;
}

export interface IScormProvider {
  readonly id: 'openscorm' | 'scormcloud';
  /** Lädt ein Paket hoch und liefert die ID, unter der der Dienst es kennt. */
  importPackage(zip: Uint8Array, fileName: string, suggestedId: string): Promise<string>;
  /** Legt die Registrierung bei Bedarf an und liefert einen kurzlebigen Launch-Link. */
  getLaunchUrl(req: ILaunchRequest): Promise<string>;
  /** Aktueller Stand einer Registrierung; undefined, wenn sie (noch) nicht existiert. */
  getResult(registrationId: string): Promise<IScormResult | undefined>;
  /** Liest die Registrierungs-ID aus einem Webhook-Aufruf (Inhalt wird danach per getResult geprüft). */
  registrationFromWebhook(body: unknown): string | undefined;
}

export class ProviderNotReadyError extends Error {
  public override readonly name = 'ProviderNotReadyError';
}
