import { config } from '../lib/config.js';
import { ProviderNotReadyError, type ILaunchRequest, type IScormProvider, type IScormResult } from './provider.js';

/**
 * Adapter für OpenSCORM (AGPL v3, selbst gehostet oder als Cloud-Dienst).
 *
 * STAND: NOCH NICHT ANGEBUNDEN.
 * Zum Zeitpunkt der Entwicklung war keine öffentlich dokumentierte API für Import,
 * Registrierung und Ergebnisabfrage auffindbar. Statt Endpunkte zu erfinden, wirft dieser
 * Adapter eine klare Fehlermeldung. Sobald die API geklärt ist (Doku oder Quellcode der
 * selbst gehosteten Instanz), die drei Methoden unten implementieren – der Rest des LMS
 * (Import-Ansicht, Launch, Webhook, Fortschritt) funktioniert dann ohne weitere Änderung.
 *
 * Konfiguration: OPENSCORM_BASE_URL, OPENSCORM_API_KEY
 */
export class OpenScormProvider implements IScormProvider {
  public readonly id = 'openscorm' as const;

  private notReady(action: string): never {
    const where = config.openScorm.baseUrl ? `(${config.openScorm.baseUrl})` : '(OPENSCORM_BASE_URL nicht gesetzt)';
    throw new ProviderNotReadyError(
      `OpenSCORM ${where}: «${action}» ist noch nicht angebunden. Siehe api/src/scorm/openScorm.ts. ` +
      'Bis dahin SCORM Cloud als Dienst wählen.'
    );
  }

  public async importPackage(_zip: Uint8Array, _fileName: string, _suggestedId: string): Promise<string> {
    this.notReady('Paket importieren');
  }

  public async getLaunchUrl(_req: ILaunchRequest): Promise<string> {
    this.notReady('Training starten');
  }

  public async getResult(_registrationId: string): Promise<IScormResult | undefined> {
    this.notReady('Stand abfragen');
  }

  public registrationFromWebhook(body: unknown): string | undefined {
    const b = body as { registrationId?: string; enrollmentId?: string } | undefined;
    return b?.registrationId ?? b?.enrollmentId;
  }
}
