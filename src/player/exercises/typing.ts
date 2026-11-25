// translate_type with half-right answers (PLAN §17), the pure part.
// An answer wrong only by small slips is "almost": the learner sees the answer
// with the wrong syllables marked and types again. Right after a fix counts as
// half right (partial). After 3 tries the answer is shown and it counts as wrong.
import type { DiffRun, TypedGrade } from '../../lib/grading/index.ts';
import { lookupWord, type WordIndex } from '../../lib/vocab/index.ts';
import type { ExerciseResult } from '../contract.ts';

export const MAX_TYPING_TRIES = 3;

export interface TypingState {
  /** Checks so far. */
  tries: number;
  /** The last almost answer's closest answer and diff (kept while retrying). */
  almost: { closest: string; diff: DiffRun[]; slips: number } | null;
  /** True when the last check was wrong (not almost) during the retries. */
  lastWrong: boolean;
  /** The first answer that was almost, and its slips (for the attempt's detail). */
  firstTry: string | null;
  firstSlips: number;
}

export const INITIAL_TYPING: TypingState = { tries: 0, almost: null, lastWrong: false, firstTry: null, firstSlips: 0 };

export type TypingStep = { kind: 'retry'; state: TypingState } | { kind: 'done'; state: TypingState; result: ExerciseResult };

/**
 * One Check. `grade` is gradeTyped(value, accepted).
 * - Right: done; partial when an almost answer came first.
 * - Almost, or wrong after an almost: retry, up to MAX_TYPING_TRIES checks.
 * - Wrong with no almost before: done, wrong (as before PLAN §17).
 * - Out of tries: done, wrong, with the detail of the tries. It is also
 *   `helped`: the marked answer was on screen through the retries, so the
 *   refs the learner did not misspell (the exercise's other refs, which count
 *   as correct when missedRefs is set) get no more credit than a half-right
 *   answer would (box stays, due tomorrow). Failing never scores better than
 *   fixing the slip.
 * missedRefs are added by the component (it needs the word bank).
 */
export function typingStep(state: TypingState, value: string, grade: TypedGrade): TypingStep {
  const tries = state.tries + 1;
  const inRetry = state.firstTry !== null;

  if (grade.correct) {
    const next: TypingState = { ...state, tries, lastWrong: false };
    const result: ExerciseResult = { correct: true, answer: value, note: grade.note };
    if (inRetry) {
      result.partial = true;
      result.detail = { partial: true, slips: state.firstSlips, firstTry: state.firstTry, tries };
    }
    return { kind: 'done', state: next, result };
  }

  const almost = grade.almost && grade.closest !== null ? { closest: grade.closest, diff: grade.diff, slips: grade.slips } : null;

  if (!almost && !inRetry) {
    return { kind: 'done', state: { ...state, tries }, result: { correct: false, answer: value, note: grade.note } };
  }

  const next: TypingState = {
    tries,
    almost: almost ?? state.almost,
    lastWrong: almost === null,
    firstTry: state.firstTry ?? value,
    firstSlips: state.firstTry === null ? (almost?.slips ?? 0) : state.firstSlips,
  };
  if (tries < MAX_TYPING_TRIES) return { kind: 'retry', state: next };
  return {
    kind: 'done',
    state: next,
    result: {
      correct: false,
      answer: value,
      helped: true,
      detail: { partial_tries: tries, firstTry: next.firstTry, slips: next.firstSlips },
    },
  };
}

/**
 * The words (eojeol) of the closest answer that hold a wrong syllable, for
 * missedRefs ("the misspelled word"). Punctuation is trimmed.
 */
export function misspelledWords(diff: readonly DiffRun[]): string[] {
  const words: string[] = [];
  let word = '';
  let wrong = false;
  const flush = () => {
    const w = word.replace(/[.,?!~…。]+$/u, '').trim();
    if (wrong && w && !words.includes(w)) words.push(w);
    word = '';
    wrong = false;
  };
  for (const run of diff) {
    const pieces = run.text.split(/(\s+)/u);
    pieces.forEach((piece) => {
      if (/^\s+$/u.test(piece)) {
        flush();
        return;
      }
      if (piece === '') return;
      word += piece;
      if (run.wrong) wrong = true;
    });
  }
  flush();
  return words;
}

/** The exercise's word refs for the misspelled words, when the word bank knows them. */
export function missedWordRefs(words: readonly string[], refs: readonly string[], index: WordIndex | null): string[] {
  if (!index) return [];
  const out: string[] = [];
  for (const w of words) {
    const entry = lookupWord(index, w);
    const ref = entry ? `word:${entry.id}` : null;
    if (ref && refs.includes(ref) && !out.includes(ref)) out.push(ref);
  }
  return out;
}
