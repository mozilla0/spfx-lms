import { app } from '@azure/functions';
import { readFileSync } from 'node:fs';
import { authed, json } from '../lib/http.js';

/** Version aus package.json (liegt im Paket neben dist/). */
function readVersion(): string {
  for (const rel of ['../../../package.json', '../../package.json']) {
    try {
      const pkg = JSON.parse(readFileSync(new URL(rel, import.meta.url), 'utf8')) as { name?: string; version?: string };
      if (pkg.version && pkg.name?.includes('lms')) return pkg.version;
    } catch {
      // nächsten Pfad versuchen
    }
  }
  return 'unbekannt';
}

const version = readVersion();

app.http('version', {
  route: 'version',
  methods: ['GET'],
  authLevel: 'anonymous',
  handler: authed(async () => json({ version, node: process.version }))
});
