// Text normalisation shared by typed-answer and speech grading (PLAN §9 Grading).

// Punctuation and quotes that may end an answer without changing it:
// ASCII, fullwidth and CJK variants, plus curly quotes.
const TRAILING = /[\s.?!~…,'"．？！～〜，、。｡＇＂“”‘’]+$/u;

/**
 * Normalises an answer for comparison: NFC, trim, collapse runs of whitespace
 * to one space, then strip trailing punctuation and quotes (repeatedly, so
 * `"학생이에요."  ` and `학생이에요?!` both end at `학생이에요`).
 */
export function normalizeAnswer(s: string): string {
  return s.normalize('NFC').trim().replace(/\s+/gu, ' ').replace(TRAILING, '');
}

/** Removes every whitespace character. */
export function stripSpaces(s: string): string {
  return s.replace(/\s+/gu, '');
}
