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
  // Einfachauswahl braucht genau eine richtige Antwort; Mehrfachauswahl darf auch keine haben
  const valid = questions.filter(q => q.answers.length >= 2 && (q.multiple ? true : q.correct.length === 1));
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
  /** Pro Frage: vollständig richtig */
  perQuestion: Record<number, boolean>;
  /** Pro Frage: erreichter Anteil 0–1 (bei Teilpunkten auch Zwischenwerte) */
  perQuestionScore: Record<number, number>;
}

/**
 * Punkte einer Frage (0–1).
 * - Einfachauswahl und Mehrfachauswahl ohne Teilpunkte: alles oder nichts.
 * - Mehrfachauswahl mit Teilpunkten: (richtig angekreuzt − falsch angekreuzt) / Anzahl richtiger Antworten,
 *   nie unter 0. Ist keine Antwort richtig, gibt es den Punkt nur, wenn nichts angekreuzt ist.
 */
export function scoreQuestion(q: IQuestion, given: number[], partialCredit: boolean): number {
  const expected = new Set(q.correct);
  const chosen = new Set(given);
  const exact = expected.size === chosen.size && [...chosen].every(v => expected.has(v));
  if (exact) return 1;
  if (!partialCredit || !q.multiple || expected.size === 0) return 0;
  const hits = [...chosen].filter(v => expected.has(v)).length;
  const wrong = chosen.size - hits;
  return Math.max(0, (hits - wrong) / expected.size);
}

/** Bewertet einen Versuch. answers: angezeigte Antwortindizes pro Frage-ID. */
export function gradeQuiz(
  drawn: IDrawnQuestion[], questions: IQuestion[], answers: Record<string, unknown>, partialCredit = false
): IGradeResult {
  const byId = new Map(questions.map(q => [q.id, q]));
  const perQuestion: Record<number, boolean> = {};
  const perQuestionScore: Record<number, number> = {};
  let total = 0;
  for (const d of drawn) {
    const q = byId.get(d.id);
    const raw = answers[String(d.id)];
    const shown = Array.isArray(raw) ? raw.map(Number).filter(n => Number.isInteger(n) && n >= 0 && n < d.perm.length) : [];
    let given = [...new Set(shown.map(i => d.perm[i]))];
    // Einfachauswahl: mehr als ein Kreuz zählt nie als richtig
    if (q && !q.multiple && given.length > 1) given = [-1];
    const score = q ? scoreQuestion(q, given, partialCredit) : 0;
    perQuestion[d.id] = score === 1;
    perQuestionScore[d.id] = Math.round(score * 100) / 100;
    total += score;
  }
  const percent = drawn.length === 0 ? 0 : Math.round((total / drawn.length) * 100);
  return { percent, perQuestion, perQuestionScore };
}

/** Fragen für den Client: Antworten in gezogener Reihenfolge, ohne Lösungen. */
export function presentQuestions(drawn: IDrawnQuestion[], questions: IQuestion[]): Array<{
  id: number; text: string; answers: string[]; multiple: boolean;
}> {
  const byId = new Map(questions.map(q => [q.id, q]));
  return drawn.flatMap(d => {
    const q = byId.get(d.id);
    if (!q) return [];
    return [{ id: q.id, text: q.text, answers: d.perm.map(i => q.answers[i]), multiple: q.multiple }];
  });
}
