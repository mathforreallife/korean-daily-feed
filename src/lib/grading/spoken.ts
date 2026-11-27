// Grading a spoken answer (step 6 spec §2, with the PLAN §18 thresholds).
//
// The recogniser gives one or more alternatives for what was heard. Each one is
// normalised, its numbers are spelt out in Hangul (numbers.ts), and every
// variant is compared with every accepted answer by jamo similarity. The best
// pair decides the band:
//   similarity ≥ 0.80          → 'correct' (exact when it is 1)
//   0.60 ≤ similarity < 0.80   → 'close'   ("Almost, try again")
//   similarity < 0.60          → 'wrong'
//   nothing heard at all       → 'empty'   (not a graded try)
//
// Self-contained on purpose (only grading imports) so the lesson validator
// script can use it too.

import { numberVariants } from './numbers.ts';
import { SPEECH_PASS, jamoSimilarity, syllableDiff, toJamoSequence, type SyllableDiff } from './similarity.ts';

/** A spoken answer at or above this similarity is right (PLAN §18). */
export const SPOKEN_CORRECT = SPEECH_PASS; // 0.80
/** At or above this (and below SPOKEN_CORRECT) it is "Almost, try again" (PLAN §18). */
export const SPOKEN_CLOSE = 0.6;
/** Heard text is cut to this many characters. */
export const SPOKEN_MAX_CHARS = 200;

export type SpokenBand = 'correct' | 'close' | 'wrong' | 'empty';

export interface SpokenGrade {
  band: SpokenBand;
  /** Best jamo similarity, in [0, 1] (0 when nothing was heard). */
  similarity: number;
  /** The winning alternative as heard (normalised; digits kept), so the learner sees what was recognised. */
  heard: string;
  /** The accepted answer closest to what was heard, as given ('' when none were given). */
  best: string;
  /** Syllable alignment of `best` against the winning heard variant (numbers spelt out). */
  diff: SyllableDiff[];
  /** True only when the similarity is exactly 1. */
  exact: boolean;
}

/** Floating-point slack for the band boundaries (1 - 3/15 must count as 0.80). */
const EPS = 1e-9;

/**
 * NFC, only the text before the first line break, trimmed, whitespace
 * collapsed, and cut to SPOKEN_MAX_CHARS characters.
 */
export function normalizeSpoken(text: string): string {
  const firstLine = text.normalize('NFC').split(/\r?\n|\r/u)[0] ?? '';
  const collapsed = firstLine.trim().replace(/\s+/gu, ' ');
  return Array.from(collapsed).slice(0, SPOKEN_MAX_CHARS).join('').trim();
}

/** The band for a similarity of something that was heard (exactly one band applies). */
export function spokenBand(similarity: number): Exclude<SpokenBand, 'empty'> {
  if (similarity >= SPOKEN_CORRECT - EPS) return 'correct';
  if (similarity >= SPOKEN_CLOSE - EPS) return 'close';
  return 'wrong';
}

/** True when the text holds nothing that counts as speech (only spaces, punctuation, symbols). */
function isEmptySpeech(text: string): boolean {
  return toJamoSequence(text).length === 0;
}

/**
 * Grades the recogniser's alternatives against the accepted answers. Takes the
 * highest similarity over every alternative × number variant × expected
 * answer; on a tie the earlier alternative wins, then the earlier expected
 * answer. Expected answers are not number-expanded (lessons are Hangul only).
 */
export function gradeSpoken(heard: readonly string[], expected: readonly string[]): SpokenGrade {
  const alternatives = heard.map(normalizeSpoken).filter((h) => !isEmptySpeech(h));
  const answers = expected.map(normalizeSpoken);
  if (alternatives.length === 0) {
    return { band: 'empty', similarity: 0, heard: '', best: expected[0] ?? '', diff: [], exact: false };
  }
  if (answers.length === 0) {
    return { band: 'wrong', similarity: 0, heard: alternatives[0]!, best: '', diff: [], exact: false };
  }

  let bestSim = -1;
  let bestHeard = alternatives[0]!;
  let bestVariant = alternatives[0]!;
  let bestAnswer = 0;
  for (const alt of alternatives) {
    const variants = numberVariants(alt);
    for (const [a, answer] of answers.entries()) {
      for (const variant of variants) {
        const sim = jamoSimilarity(variant, answer);
        if (sim > bestSim + EPS) {
          bestSim = sim;
          bestHeard = alt;
          bestVariant = variant;
          bestAnswer = a;
        }
      }
    }
  }

  return {
    band: spokenBand(bestSim),
    similarity: bestSim,
    heard: bestHeard,
    best: expected[bestAnswer]!,
    diff: syllableDiff(answers[bestAnswer]!, bestVariant),
    exact: Math.abs(bestSim - 1) < EPS,
  };
}

/**
 * The heard text as it was compared: the number variant of `heard` closest to
 * `expected` ('3시예요' against '세 시예요.' gives '세시예요'). Text without
 * digits comes back normalised.
 */
export function spokenVariantFor(heard: string, expected: string): string {
  const h = normalizeSpoken(heard);
  let best = h;
  let bestSim = -1;
  for (const variant of numberVariants(h)) {
    const sim = jamoSimilarity(variant, expected);
    if (sim > bestSim + EPS) {
      bestSim = sim;
      best = variant;
    }
  }
  return best;
}
