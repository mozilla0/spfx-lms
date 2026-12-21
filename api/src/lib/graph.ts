import { DefaultAzureCredential } from '@azure/identity';

/**
 * Microsoft Graph mit der Managed Identity der Function App (lokal: Azure CLI / VS Code).
 * Benötigte Application-Berechtigungen: Sites.Selected (write auf die Lernportal-Website),
 * GroupMember.Read.All (Zuweisungen), optional Mail.Send (Erinnerungen, per RBAC auf ein Postfach begrenzt).
 */

const credential = new DefaultAzureCredential();
const GRAPH = 'https://graph.microsoft.com/v1.0';

async function token(): Promise<string> {
  const t = await credential.getToken('https://graph.microsoft.com/.default');
  return t.token;
}

async function sleep(ms: number): Promise<void> {
  await new Promise(r => setTimeout(r, ms));
}

/** Graph-Aufruf mit Retry bei Throttling (429/503) gemäss Retry-After. */
export async function graph<T>(path: string, init: { method?: string; body?: unknown; headers?: Record<string, string> } = {}): Promise<T> {
  const url = path.startsWith('https://') ? path : `${GRAPH}${path}`;
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, {
      method: init.method ?? 'GET',
      headers: {
        Authorization: `Bearer ${await token()}`,
        'Content-Type': 'application/json',
        ...init.headers
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body)
    });
    if ((res.status === 429 || res.status === 503) && attempt < 5) {
      const retry = Number(res.headers.get('Retry-After')) || 2 ** attempt;
      await sleep(retry * 1000);
      continue;
    }
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`Graph ${init.method ?? 'GET'} ${path} → HTTP ${res.status}: ${text.slice(0, 500)}`);
    }
    if (res.status === 202 || res.status === 204) return undefined as T;
    return (await res.json()) as T;
  }
}

/** Lädt Binärinhalt (z. B. /drives/{id}/items/{id}/content); folgt der Weiterleitung zum Download. */
export async function graphBytes(path: string): Promise<Uint8Array> {
  const url = path.startsWith('https://') ? path : `${GRAPH}${path}`;
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, { headers: { Authorization: `Bearer ${await token()}` }, redirect: 'follow' });
    if ((res.status === 429 || res.status === 503) && attempt < 5) {
      const retry = Number(res.headers.get('Retry-After')) || 2 ** attempt;
      await sleep(retry * 1000);
      continue;
    }
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`Graph GET ${path} → HTTP ${res.status}: ${text.slice(0, 300)}`);
    }
    return new Uint8Array(await res.arrayBuffer());
  }
}

/** Liest alle Seiten einer Graph-Collection. */
export async function graphAll<T>(path: string, headers?: Record<string, string>): Promise<T[]> {
  const result: T[] = [];
  let next: string | undefined = path;
  while (next) {
    const page: { value: T[]; '@odata.nextLink'?: string } = await graph(next, { headers });
    result.push(...page.value);
    next = page['@odata.nextLink'];
  }
  return result;
}
