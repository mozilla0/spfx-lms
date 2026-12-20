import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GENESIS, blobName, buildDayFile, daysBetween, lastHashOf, verifyDayFile } from '../src/lib/auditArchive.js';
import type { IAuditEntity } from '../src/lib/storage.js';

function entry(at: string, action: string, oid = 'u1'): IAuditEntity {
  return { partitionKey: at.slice(0, 7), rowKey: `${at}_abcd1234`, at, action, oid, courseId: 3, courseVersion: '2027.1' };
}

const day1 = [entry('2027-01-05T08:00:00.000Z', 'lesson_started'), entry('2027-01-05T09:30:00.000Z', 'course_completed')];
const day2 = [entry('2027-01-06T07:15:00.000Z', 'certificate_issued')];

test('Tagesdatei lässt sich prüfen und Tage sind verkettet', () => {
  const f1 = buildDayFile('2027-01-05', day1, GENESIS, '2027-01-06T02:30:00Z');
  const f2 = buildDayFile('2027-01-06', day2, f1.lastHash, '2027-01-07T02:30:00Z');
  const v1 = verifyDayFile('2027-01-05', f1.content, GENESIS);
  const v2 = verifyDayFile('2027-01-06', f2.content, v1.lastHash);
  assert.equal(v1.ok, true);
  assert.equal(v1.entries, 2);
  assert.equal(v2.ok, true);
  assert.equal(lastHashOf(f2.content), f2.lastHash);
});

test('leerer Tag ergibt gültige Datei mit Kopfzeile', () => {
  const f = buildDayFile('2027-01-07', [], GENESIS);
  const v = verifyDayFile('2027-01-07', f.content, GENESIS);
  assert.equal(v.ok, true);
  assert.equal(v.entries, 0);
});

test('veränderter Eintrag wird erkannt', () => {
  const f = buildDayFile('2027-01-05', day1, GENESIS);
  const tampered = f.content.replace('course_completed', 'lesson_started');
  const v = verifyDayFile('2027-01-05', tampered, GENESIS);
  assert.equal(v.ok, false);
  assert.match(v.error ?? '', /Hash stimmt nicht/);
});

test('entfernte Zeile wird erkannt', () => {
  const f = buildDayFile('2027-01-05', day1, GENESIS);
  const lines = f.content.trim().split('\n');
  const v = verifyDayFile('2027-01-05', [lines[0], lines[2]].join('\n'), GENESIS);
  assert.equal(v.ok, false);
});

test('fehlender Vortag bricht die Kette', () => {
  const f1 = buildDayFile('2027-01-05', day1, GENESIS);
  const f2 = buildDayFile('2027-01-06', day2, f1.lastHash);
  const v = verifyDayFile('2027-01-06', f2.content, GENESIS);
  assert.equal(v.ok, false);
  assert.match(v.error ?? '', /Verkettung/);
});

test('Datei eines anderen Tages wird erkannt', () => {
  const f = buildDayFile('2027-01-05', day1, GENESIS);
  assert.equal(verifyDayFile('2027-01-06', f.content, GENESIS).ok, false);
});

test('Hilfsfunktionen für Pfade und Tage', () => {
  assert.equal(blobName('2027-01-05'), '2027/01/2027-01-05.jsonl');
  assert.deepEqual(daysBetween('2026-12-30', '2027-01-02'), ['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
});
