import { graphAll } from './graph.js';

/**
 * Direkt unterstellte Personen aus Entra ID (Manager-Attribut).
 * Benötigt die Application-Berechtigung User.Read.All für die Managed Identity.
 * Ergebnis wird 10 Minuten pro Person im Speicher gehalten.
 */

export interface ITeamMember {
  id: string;
  displayName: string;
  upn: string;
  jobTitle: string;
}

interface IGraphUser {
  id: string;
  displayName?: string;
  userPrincipalName?: string;
  mail?: string;
  jobTitle?: string;
  accountEnabled?: boolean;
}

const cache = new Map<string, { at: number; members: ITeamMember[] }>();
const TTL = 10 * 60 * 1000;

export async function getDirectReports(oid: string): Promise<ITeamMember[]> {
  const hit = cache.get(oid);
  if (hit && Date.now() - hit.at < TTL) return hit.members;
  const users = await graphAll<IGraphUser>(
    `/users/${encodeURIComponent(oid)}/directReports/microsoft.graph.user?$select=id,displayName,userPrincipalName,mail,jobTitle,accountEnabled&$top=999`
  );
  const members = users
    .filter(u => u.accountEnabled !== false)
    .map(u => ({
      id: u.id,
      displayName: u.displayName ?? '',
      upn: u.mail ?? u.userPrincipalName ?? '',
      jobTitle: u.jobTitle ?? ''
    }))
    .sort((a, b) => a.displayName.localeCompare(b.displayName, 'de-CH'));
  cache.set(oid, { at: Date.now(), members });
  return members;
}

/** Anzahl direkt Unterstellter; 0, wenn Graph nicht erreichbar oder die Berechtigung fehlt. */
export async function teamSize(oid: string): Promise<number> {
  try {
    return (await getDirectReports(oid)).length;
  } catch {
    return 0;
  }
}
