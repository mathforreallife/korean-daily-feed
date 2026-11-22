// Grading for typed Korean answers (translate_type). PLAN §9 Grading.

import { normalizeAnswer, stripSpaces } from './normalize.ts';

export interface TypedGrade {
  correct: boolean;
  /** True when the answer was only accepted after ignoring spaces. */
  spacingOnly: boolean;
  /** The accepted answer (as written in the lesson) that matched, if any. */
  matched: string | null;
  /** A gentle note to show the learner, if any. */
  note: string | null;
}

const SENTENCE_MARKS = /[^.?!~…。．？！～]/gu;

/**
 * The accepted answer as the note shows it: single spaces, no stray space or
 * comma before the end, and the lesson's own sentence mark (or a period).
 */
function displayAnswer(s: string): string {
  const tidy = s.normalize('NFC').trim().replace(/\s+/gu, ' ');
  const body = normalizeAnswer(s); // always a prefix of tidy
  const marks = tidy.slice(body.length).replace(SENTENCE_MARKS, '');
  return `${body}${marks || '.'}`;
}

/**
 * Grades a typed answer against the lesson's accepted answers.
 * Exact match after normalizeAnswer is correct. A match that differs only in
 * spacing is also correct, with spacingOnly=true and a note showing the
 * expected spacing. Empty input is always incorrect.
 */
export function gradeTyped(given: string, accepted: string[]): TypedGrade {
  const g = normalizeAnswer(given);
  const wrong: TypedGrade = { correct: false, spacingOnly: false, matched: null, note: null };
  if (g === '') return wrong;

  const normalized = accepted.map((a) => ({ raw: a, norm: normalizeAnswer(a) }));
  const exact = normalized.find((a) => a.norm !== '' && a.norm === g);
  if (exact) return { correct: true, spacingOnly: false, matched: exact.raw, note: null };

  const gNoSpace = stripSpaces(g);
  const spaced = normalized.find((a) => a.norm !== '' && stripSpaces(a.norm) === gNoSpace);
  if (spaced) {
    return {
      correct: true,
      spacingOnly: true,
      matched: spaced.raw,
      note: `Correct! Watch the spacing: ${displayAnswer(spaced.raw)}`,
    };
  }
  return wrong;
}
