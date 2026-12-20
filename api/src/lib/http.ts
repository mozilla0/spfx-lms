import type { HttpRequest, HttpResponseInit, InvocationContext } from '@azure/functions';
import { authenticate, type IUser } from './auth.js';
import { config } from './config.js';

export class HttpError extends Error {
  public constructor(public readonly status: number, message: string) {
    super(message);
  }
}

export function json(body: unknown, status = 200): HttpResponseInit {
  return { status, jsonBody: body, headers: { 'Cache-Control': 'no-store' } };
}

export function intParam(value: string | undefined | null, name: string): number {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) throw new HttpError(400, `Parameter «${name}» ist ungültig.`);
  return n;
}

type AuthedHandler = (req: HttpRequest, user: IUser, ctx: InvocationContext) => Promise<HttpResponseInit>;

/**
 * Prüft das Entra-Token, optional die Admin-Rolle, und wandelt Fehler in saubere Antworten um.
 * Interne Fehlerdetails gehen ins Log, nicht an den Client.
 */
export function authed(handler: AuthedHandler, options: { admin?: boolean } = {}) {
  return async (req: HttpRequest, ctx: InvocationContext): Promise<HttpResponseInit> => {
    try {
      const user = await authenticate(req.headers.get('authorization'));
      if (options.admin && !user.roles.includes(config.adminRole)) {
        throw new HttpError(403, 'Für diese Aktion braucht es die Rolle LMS-Admin.');
      }
      return await handler(req, user, ctx);
    } catch (e) {
      return toErrorResponse(e, ctx);
    }
  };
}

export function toErrorResponse(e: unknown, ctx: InvocationContext): HttpResponseInit {
  if (e instanceof HttpError) {
    if (e.status >= 500) ctx.error(e);
    return json({ error: e.message }, e.status);
  }
  if (e instanceof Error && e.name === 'ProviderNotReadyError') {
    return json({ error: e.message }, 501);
  }
  ctx.error(e);
  return json({ error: 'Interner Fehler in der LMS-API. Details stehen im Log.' }, 500);
}

export async function readJson<T>(req: HttpRequest): Promise<T> {
  try {
    return (await req.json()) as T;
  } catch {
    throw new HttpError(400, 'Ungültiger JSON-Body.');
  }
}
