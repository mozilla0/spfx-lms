import { randomInt } from 'node:crypto';
import type { IQuestion } from './catalog.js';

/**
 * Ziehen und Bewerten von Quizfragen – reine Funktionen, damit sie testbar sind.
 *
 * - Pro Versuch werden «count» Fragen gezogen (0 = alle).
 * - Gibt es Pools, wird reihum aus den Pools gezogen, damit jedes Thema vorkommt.
 * - Mit «shuffle» werden Fragen und Antworten gemischt; «perm» merkt sich die Reihenfolge,
 *   damit die API die angezeigten Antwortnummern auf die Originale zurückführen kann.
 */

export interface IDrawnQuestion {
  id: number;
  /** perm[angezeigterIndex] = originalerIndex */
  perm: number[];
}

export type RandomInt = (maxExclusive: number) => number;

const secureRandom: RandomInt = max => randomInt(max);

export function shuffled<T>(items: T[], rnd: RandomInt = secureRandom): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = rnd(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function drawQuestions(
  questions: IQuestion[], count: number, shuffle: boolean, rnd: RandomInt = secureRandom
): IDrawnQuestion[] {
  const valid = questions.filter(q => q.answers.length >= 2 && q.correct.length > 0);
  let selected: IQuestion[];

  if (count <= 0 || count >= valid.length) {
    selected = [...valid];
  } else {
    // Pools reihum, innerhalb eines Pools zufällig
    const pools = new Map<string, IQuestion[]>();
    for (const q of valid) {
      const list = pools.get(q.pool) ?? [];
      list.push(q);
      pools.set(q.pool, list);
    }
    const queues = shuffled([...pools.keys()], rnd).map(k => shuffled(pools.get(k) ?? [], rnd));
    selected = [];
    while (selected.length < count) {
      for (const queue of queues) {
        const next = queue.shift();
        if (next) selected.push(next);
        if (selected.length >= count) break;
      }
    }
  }

  const ordered = shuffle ? shuffled(selected, rnd) : [...selected].sort((a, b) => a.order - b.order);
  return ordered.map(q => {
    const identity = q.answers.map((_a, i) => i);
    return { id: q.id, perm: shuffle ? shuffled(identity, rnd) : identity };
  });
}

export interface IGradeResult {
  percent: number;
  perQuestion: Record<number, boolean>;
}

/** Bewertet pro Frage «alles oder nichts». answers: angezeigte Antwortindizes pro Frage-ID. */
export function gradeQuiz(
  drawn: IDrawnQuestion[], questions: IQuestion[], answers: Record<string, unknown>
): IGradeResult {
  const byId = new Map(questions.map(q => [q.id, q]));
  const perQuestion: Record<number, boolean> = {};
  let correct = 0;
  for (const d of drawn) {
    const q = byId.get(d.id);
    const raw = answers[String(d.id)];
    const shown = Array.isArray(raw) ? raw.map(Number).filter(n => Number.isInteger(n) && n >= 0 && n < d.perm.length) : [];
    const given = [...new Set(shown.map(i => d.perm[i]))].sort((a, b) => a - b);
    const expected = q ? [...q.correct].sort((a, b) => a - b) : [];
    const ok = !!q && given.length === expected.length && given.every((v, i) => v === expected[i]);
    perQuestion[d.id] = ok;
    if (ok) correct++;
  }
  const percent = drawn.length === 0 ? 0 : Math.round((correct / drawn.length) * 100);
  return { percent, perQuestion };
}

/** Fragen für den Client: Antworten in gezogener Reihenfolge, ohne Lösungen. */
export function presentQuestions(drawn: IDrawnQuestion[], questions: IQuestion[]): Array<{
  id: number; text: string; answers: string[]; multiple: boolean;
}> {
  const byId = new Map(questions.map(q => [q.id, q]));
  return drawn.flatMap(d => {
    const q = byId.get(d.id);
    if (!q) return [];
    return [{ id: q.id, text: q.text, answers: d.perm.map(i => q.answers[i]), multiple: q.correct.length > 1 }];
  });
}
