import { test } from 'node:test';
import assert from 'node:assert/strict';
import { drawQuestions, gradeQuiz, presentQuestions } from '../src/lib/quizEngine.js';
import { monthsBetween } from '../src/lib/audit.js';
import type { IQuestion } from '../src/lib/catalog.js';

function q(id: number, pool: string, correct: number[] = [1], answers = ['a', 'b', 'c']): IQuestion {
  return { id, lessonId: 1, text: `Frage ${id}`, answers, correct, order: id, pool };
}

/** Deterministischer Zufall für Tests */
function seeded(seed: number): (max: number) => number {
  let x = seed;
  return max => {
    x = (x * 1103515245 + 12345) % 2147483648;
    return x % max;
  };
}

const pool = [
  q(1, 'Phishing'), q(2, 'Phishing'), q(3, 'Phishing'), q(4, 'Phishing'),
  q(5, 'Passwörter'), q(6, 'Passwörter'),
  q(7, 'Daten')
];

test('zieht die gewünschte Anzahl ohne Duplikate', () => {
  for (let s = 1; s < 50; s++) {
    const drawn = drawQuestions(pool, 4, true, seeded(s));
    assert.equal(drawn.length, 4);
    assert.equal(new Set(drawn.map(d => d.id)).size, 4);
  }
});

test('jeder Pool kommt vor, wenn genug Fragen gezogen werden', () => {
  for (let s = 1; s < 50; s++) {
    const drawn = drawQuestions(pool, 3, true, seeded(s));
    const pools = new Set(drawn.map(d => pool.find(x => x.id === d.id)?.pool));
    assert.equal(pools.size, 3, `Seed ${s}`);
  }
});

test('0 oder mehr als vorhanden = alle Fragen', () => {
  assert.equal(drawQuestions(pool, 0, false).length, pool.length);
  assert.equal(drawQuestions(pool, 99, false).length, pool.length);
});

test('ohne Mischen: Originalreihenfolge von Fragen und Antworten', () => {
  const drawn = drawQuestions(pool, 0, false);
  assert.deepEqual(drawn.map(d => d.id), [1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(drawn[0].perm, [0, 1, 2]);
});

test('ungültige Fragen (ohne Lösung oder < 2 Antworten) werden übersprungen', () => {
  const drawn = drawQuestions([q(1, ''), q(2, '', []), q(3, '', [0], ['nur eine'])], 0, false);
  assert.deepEqual(drawn.map(d => d.id), [1]);
});

test('Bewertung führt gemischte Antworten auf die Originale zurück', () => {
  const questions = [q(1, '', [2]), q(2, '', [0, 2])];
  const drawn = [{ id: 1, perm: [2, 0, 1] }, { id: 2, perm: [1, 2, 0] }];
  // Frage 1: Original 2 steht an Position 0. Frage 2: Originale 0 und 2 stehen an Position 2 und 1.
  const result = gradeQuiz(drawn, questions, { '1': [0], '2': [1, 2] });
  assert.equal(result.percent, 100);
  const wrong = gradeQuiz(drawn, questions, { '1': [1], '2': [2] });
  assert.equal(wrong.percent, 0);
  assert.deepEqual(wrong.perQuestion, { 1: false, 2: false });
});

test('Bewertung ignoriert ungültige Indizes und Duplikate', () => {
  const questions = [q(1, '', [1])];
  const drawn = [{ id: 1, perm: [0, 1, 2] }];
  assert.equal(gradeQuiz(drawn, questions, { '1': [1, 1, 99, -1] }).percent, 100);
  assert.equal(gradeQuiz(drawn, questions, { '1': 'x' }).percent, 0);
});

test('Darstellung enthält keine Lösungen und folgt der gezogenen Reihenfolge', () => {
  const questions = [q(1, '', [0], ['A', 'B', 'C'])];
  const shown = presentQuestions([{ id: 1, perm: [2, 0, 1] }], questions);
  assert.deepEqual(shown[0].answers, ['C', 'A', 'B']);
  assert.equal('correct' in shown[0], false);
});

test('Audit: Monate über den Jahreswechsel', () => {
  assert.deepEqual(monthsBetween(new Date('2026-11-15'), new Date('2027-02-01')), ['2026-11', '2026-12', '2027-01', '2027-02']);
});
