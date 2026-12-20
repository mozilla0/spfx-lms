import { HttpError } from '../lib/http.js';
import { OpenScormProvider } from './openScorm.js';
import { ScormCloudProvider } from './scormCloud.js';
import type { IScormProvider } from './provider.js';

const providers: Record<string, IScormProvider> = {
  openscorm: new OpenScormProvider(),
  scormcloud: new ScormCloudProvider()
};

export function getProvider(id: string): IScormProvider {
  const p = providers[id || 'openscorm'];
  if (!p) throw new HttpError(400, `Unbekannter SCORM-Dienst «${id}».`);
  return p;
}
