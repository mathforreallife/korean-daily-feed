// Word marking (PLAN §17) opens a word card with the word's meaning. When that
// meaning is an answer of the current exercise (a match_pairs Korean item not
// matched yet), reading it gives the answer away, so it counts as help (PLAN
// §16: an answer given with help is "not yet known").

import type { ExerciseResult } from '../contract.ts';

/** The pair indexes peeked so far, plus `index` when its meaning was still an open answer. */
export function notePeek(peeked: readonly number[], index: number, matched: readonly number[]): number[] {
  if (matched.includes(index) || peeked.includes(index)) return [...peeked];
  return [...peeked, index];
}

/**
 * The result with the peeks counted as help: helped=true and the peeked
 * words in detail.peeked (for the generator). Unchanged when nothing was peeked.
 */
export function withPeeks(r: ExerciseResult, peekedWords: readonly string[]): ExerciseResult {
  if (peekedWords.length === 0) return r;
  return { ...r, helped: true, detail: { ...r.detail, peeked: [...peekedWords] } };
}
