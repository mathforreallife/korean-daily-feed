// Pure text helpers for the NewWord and ChooseForm exercises.

export interface Span {
  start: number;
  end: number;
}

const BOUNDARY = /[\s.,?!~…·'"“”‘’-]/u;

function isWordStart(text: string, index: number): boolean {
  return index === 0 || BOUNDARY.test(text[index - 1] ?? ' ');
}

/** Index of needle in text, preferring a match at the start of a word (eojeol). -1 if none. */
function findPreferStart(text: string, needle: string): number {
  if (!needle) return -1;
  let first = -1;
  let i = text.indexOf(needle);
  while (i !== -1) {
    if (isWordStart(text, i)) return i;
    if (first === -1) first = i;
    i = text.indexOf(needle, i + 1);
  }
  return first;
}

/** End of the eojeol (space-separated word) that contains index, before trailing punctuation. */
function eojeolEnd(text: string, index: number): number {
  let j = index;
  while (j < text.length && !BOUNDARY.test(text[j]!)) j++;
  return j;
}

/**
 * Where to highlight a new word inside its example sentence.
 * - The exact word (학생 in 저는 학생이에요.) highlights just the word.
 * - A dictionary-form verb or adjective (가다, 먹다, 마시다) is looked up by
 *   its stem and the whole conjugated word is highlighted (가요, 먹어요, 마셔요).
 * Returns null if the word can't be found.
 */
export function findWordSpan(sentence: string, word: string): Span | null {
  const s = sentence.normalize('NFC');
  const w = word.normalize('NFC').trim();
  if (!w) return null;

  const exact = findPreferStart(s, w);
  if (exact !== -1) return { start: exact, end: exact + w.length };

  if (w.length < 2 || !w.endsWith('다')) return null;
  // Try the stem, then the stem minus its last syllable (마시다 → 마시 → 마 for 마셔요;
  // 공부하다 → 공부하 → 공부 for 공부해요).
  const stem = w.slice(0, -1);
  const candidates = stem.length >= 2 ? [stem, stem.slice(0, -1)] : [stem];
  for (const c of candidates) {
    const i = findPreferStart(s, c);
    if (i !== -1 && isWordStart(s, i)) return { start: i, end: eojeolEnd(s, i) };
  }
  return null;
}

/** Splits text into [before, match, after] around a span (or [text, '', ''] for null). */
export function splitBySpan(text: string, span: Span | null): [string, string, string] {
  const t = text.normalize('NFC');
  if (!span) return [t, '', ''];
  return [t.slice(0, span.start), t.slice(span.start, span.end), t.slice(span.end)];
}

/** Splits a choose_form sentence at its blank (___, or any run of 3+ underscores). */
export function splitAtBlank(sentence: string): { before: string; after: string; hasBlank: boolean } {
  const m = /_{3,}/.exec(sentence);
  if (!m) return { before: sentence, after: '', hasBlank: false };
  return {
    before: sentence.slice(0, m.index),
    after: sentence.slice(m.index + m[0].length),
    hasBlank: true,
  };
}
