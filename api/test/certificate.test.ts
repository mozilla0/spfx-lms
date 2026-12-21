import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { PDFDocument } from 'pdf-lib';
import { createCertificatePdf } from '../src/lib/certificate.js';
import { imageType, parseHex, resolveBranding } from '../src/lib/certificateBranding.js';

/** Minimales PNG (einfarbig) ohne zusätzliche Abhängigkeiten. */
function png(w: number, h: number): Uint8Array {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf: Buffer): number => {
    let c = 0xffffffff;
    for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer): Buffer => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set([20, 24, 29], y * (w * 3 + 1) + 1 + x * 3);
  return new Uint8Array(Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))
  ]));
}

const data = { oid: 'o', name: 'Test Person', courseId: 1, courseTitle: 'Kurs', completedAt: '2027-01-05T10:00:00Z', courseVersion: '1' };

test('parseHex liest Farben und fällt bei Unsinn zurück', () => {
  assert.deepEqual(parseHex('#ff0000', [0, 0, 0]), [1, 0, 0]);
  assert.deepEqual(parseHex('blau', [0, 0, 1]), [0, 0, 1]);
});

test('imageType erkennt PNG und JPEG, nicht SVG', () => {
  assert.equal(imageType(png(2, 2)), 'png');
  assert.equal(imageType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0])), 'jpg');
  assert.equal(imageType(new TextEncoder().encode('<svg></svg>')), undefined);
});

test('Zertifikat ohne Branding ist ein gültiges PDF', async () => {
  const bytes = await createCertificatePdf(data);
  const doc = await PDFDocument.load(bytes);
  assert.equal(doc.getPageCount(), 1);
});

test('Zertifikat mit Logo und Hintergrund', async () => {
  const plain = await createCertificatePdf(data);
  const branded = await createCertificatePdf(data, {
    logo: { bytes: png(120, 40), type: 'png' },
    background: { bytes: png(300, 212), type: 'png' },
    accent: [0.24, 0.37, 0.51], text: [0.08, 0.09, 0.11], issuer: 'Beispiel AG', border: false
  });
  assert.ok(branded.length > plain.length, 'Bilder sollten im PDF stecken');
  assert.equal((await PDFDocument.load(branded)).getPageCount(), 1);
});

test('defekte Bilddatei bricht das Zertifikat nicht ab', async () => {
  const bytes = await createCertificatePdf(data, {
    logo: { bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4, 5]), type: 'png' },
    accent: [0, 0, 0], text: [0, 0, 0], border: true
  });
  assert.equal((await PDFDocument.load(bytes)).getPageCount(), 1);
});

test('Einstellungen aus dem Webpart haben Vorrang vor App Settings', () => {
  const env = { LMS_CERT_ACCENT: '#000000', LMS_CERT_ISSUER: 'Alt AG', LMS_CERT_BORDER: 'true' };
  const r = resolveBranding({ settings: { accent: '#ff0000', issuer: 'Neu AG', border: 'auto' } }, env);
  assert.deepEqual(r.accent, [1, 0, 0]);
  assert.equal(r.issuer, 'Neu AG');
  assert.equal(r.border, true, 'auto ohne Hintergrund = Rahmen');
  const withBg = resolveBranding({ settings: { border: 'auto' }, background: { bytes: new Uint8Array(), type: 'png' } }, env);
  assert.equal(withBg.border, false, 'auto mit Hintergrund = kein Rahmen');
  const fallback = resolveBranding({ settings: {} }, env);
  assert.deepEqual(fallback.accent, [0, 0, 0]);
  assert.equal(fallback.issuer, 'Alt AG');
  assert.equal(fallback.border, true);
  assert.equal(resolveBranding({ settings: { issuer: '' } }, env).issuer, undefined, 'leerer Aussteller im Webpart überschreibt');
});

test('Logo links und Eckbild unten rechts', async () => {
  const bytes = await createCertificatePdf(data, {
    logo: { bytes: png(120, 40), type: 'png' }, decor: { bytes: png(300, 100), type: 'png' },
    logoPosition: 'left', decorPosition: 'bottom-right', decorWidth: 40,
    accent: [0, 0, 0], text: [0, 0, 0], issuer: 'Beispiel AG', border: false
  });
  assert.equal((await PDFDocument.load(bytes)).getPageCount(), 1);
});

test('Positionen werden auf gültige Werte begrenzt', () => {
  const r = resolveBranding({ settings: { logoPosition: 'quer' as never, decorPosition: 'mitte' as never, decorWidth: 99 } }, {});
  assert.equal(r.logoPosition, 'center');
  assert.equal(r.decorPosition, 'bottom-right');
  assert.equal(r.decorWidth, 60);
});
