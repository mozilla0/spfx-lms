import { createRemoteJWKSet, jwtVerify, type JWTPayload } from 'jose';
import { config } from './config.js';
import { HttpError } from './http.js';

export interface IUser {
  oid: string;
  name: string;
  upn: string;
  roles: string[];
}

let jwks: ReturnType<typeof createRemoteJWKSet> | undefined;

function getJwks(): ReturnType<typeof createRemoteJWKSet> {
  if (!jwks) {
    jwks = createRemoteJWKSet(new URL(`https://login.microsoftonline.com/${config.tenantId}/discovery/v2.0/keys`));
  }
  return jwks;
}

/**
 * Validiert das vom SPFx-AadHttpClient gesendete Bearer-Token.
 * Akzeptiert v1- und v2-Tokens des eigenen Tenants für die konfigurierte Audience.
 */
export async function authenticate(header: string | null): Promise<IUser> {
  if (!header || !header.startsWith('Bearer ')) {
    throw new HttpError(401, 'Anmeldung erforderlich.');
  }
  const token = header.slice(7);
  const tenant = config.tenantId;
  let payload: JWTPayload;
  try {
    ({ payload } = await jwtVerify(token, getJwks(), {
      audience: config.audiences,
      issuer: [`https://login.microsoftonline.com/${tenant}/v2.0`, `https://sts.windows.net/${tenant}/`]
    }));
  } catch {
    throw new HttpError(401, 'Das Token ist ungültig oder abgelaufen.');
  }

  const oid = typeof payload.oid === 'string' ? payload.oid : '';
  if (!oid) throw new HttpError(401, 'Das Token enthält keine Benutzer-ID.');

  const scp = typeof payload.scp === 'string' ? payload.scp.split(' ') : [];
  if (!scp.includes('user_impersonation')) {
    throw new HttpError(403, 'Dem Token fehlt die Berechtigung user_impersonation.');
  }

  const pick = (key: string): string => (typeof payload[key] === 'string' ? (payload[key] as string) : '');
  return {
    oid,
    name: pick('name'),
    upn: pick('preferred_username') || pick('upn') || pick('unique_name'),
    roles: Array.isArray(payload.roles) ? payload.roles.filter((r): r is string => typeof r === 'string') : []
  };
}
