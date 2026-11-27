// Grading for typed Korean answers (translate_type). PLAN §9 Grading.

import { normalizeAnswer, stripSpaces } from './normalize.ts';
import { analyzeSlips, type DiffRun, type SlipOptions } from './slips.ts';

export type { DiffRun, SlipOptions } from './slips.ts';

/** The note shown for a half-right answer (PLAN §17). */
export const ALMOST_NOTE = 'Almost! Fix the small mistake and try again.';

export interface TypedGrade {
  correct: boolean;
  /** True when the answer was only accepted after ignoring spaces. */
  spacingOnly: boolean;
  /** The accepted answer (as written in the lesson) that matched, if any. */
  matched: string | null;
  /** A gentle note to show the learner, if any. */
  note: string | null;
  /**
   * Half right (PLAN §17): wrong only by small slips (see slips.ts). Always
   * false when `correct` is true. The learner fixes it and tries again.
   */
  almost: boolean;
  /** For an almost answer: the closest accepted answer, as written in the lesson. Else null. */
  closest: string | null;
  /**
   * For an almost answer: the closest answer (tidied: NFC, single spaces) split
   * into runs, wrong=true on the syllables the learner got wrong (a missing
   * syllable or mark is itself marked; an extra one marks its neighbour).
   * The texts joined give the tidied answer. Else [].
   */
  diff: DiffRun[];
  /** For an almost answer: how many slips (1–2). Else 0. */
  slips: number;
}

const SENTENCE_MARKS = /[^.?!~…。．？！～]/gu;

/** The answer without punctuation inside it (commas, quotes…): marks never change an answer. */
function withoutMarks(s: string): string {
  return s.replace(/[\p{P}\p{S}]/gu, ' ').replace(/\s+/gu, ' ').trim();
}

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

/** The almost fields of an answer that is not almost (a fresh diff array each time). */
function notAlmost(): Pick<TypedGrade, 'almost' | 'closest' | 'diff' | 'slips'> {
  return { almost: false, closest: null, diff: [], slips: 0 };
}

/**
 * Grades a typed answer against the lesson's accepted answers.
 * Exact match after normalizeAnswer is correct. A match that differs only in
 * punctuation inside the answer (네, 맞아요 / 네 맞아요) is also correct, with a
 * note showing the punctuation. A match that differs in spacing (and maybe
 * punctuation) is also correct, with spacingOnly=true and a note showing the
 * expected spacing. Empty input is always incorrect.
 * Otherwise, an answer wrong only by small slips (slips.ts) is "almost":
 * correct=false, almost=true, with the closest accepted answer and a diff.
 * The closest is the one with the fewest slips (then fewest hard slips, then
 * the first in the list).
 * `options.isWord` (e.g. the word bank) keeps a hard slip that makes a
 * different real word or form wrong (see slips.ts).
 */
export function gradeTyped(given: string, accepted: string[], options: SlipOptions = {}): TypedGrade {
  const g = normalizeAnswer(given);
  const wrong: TypedGrade = { correct: false, spacingOnly: false, matched: null, note: null, ...notAlmost() };
  if (g === '') return wrong;

  const normalized = accepted.map((a) => ({ raw: a, norm: normalizeAnswer(a) }));
  const exact = normalized.find((a) => a.norm !== '' && a.norm === g);
  if (exact) return { correct: true, spacingOnly: false, matched: exact.raw, note: null, ...notAlmost() };

  const gUnmarked = withoutMarks(g);
  const marksOnly = gUnmarked !== '' && normalized.find((a) => a.norm !== '' && withoutMarks(a.norm) === gUnmarked);
  if (marksOnly) {
    return {
      correct: true,
      spacingOnly: false,
      matched: marksOnly.raw,
      note: `Correct! Watch the punctuation: ${displayAnswer(marksOnly.raw)}`,
      ...notAlmost(),
    };
  }

  const gNoSpace = stripSpaces(gUnmarked);
  const spaced = gNoSpace !== '' && normalized.find((a) => a.norm !== '' && stripSpaces(withoutMarks(a.norm)) === gNoSpace);
  if (spaced) {
    return {
      correct: true,
      spacingOnly: true,
      matched: spaced.raw,
      note: `Correct! Watch the spacing: ${displayAnswer(spaced.raw)}`,
      ...notAlmost(),
    };
  }

  let best: { raw: string; slips: number; hard: number; diff: DiffRun[] } | null = null;
  for (const a of normalized) {
    if (a.norm === '') continue;
    const tidy = a.raw.normalize('NFC').trim().replace(/\s+/gu, ' ');
    const r = analyzeSlips(g, a.norm, tidy, options);
    if (r && (!best || r.slips < best.slips || (r.slips === best.slips && r.hard < best.hard))) {
      best = { raw: a.raw, slips: r.slips, hard: r.hard, diff: r.diff };
    }
  }
  if (best) {
    return { ...wrong, note: ALMOST_NOTE, almost: true, closest: best.raw, diff: best.diff, slips: best.slips };
  }
  return wrong;
}
