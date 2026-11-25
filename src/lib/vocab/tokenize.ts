// Splits text into Korean words (eojeol) and everything in between, keeping
// every character, so a UI can render the text token by token and make only
// the Korean words tappable (PLAN §17 "Mark a word you don't know").

export interface KoreanToken {
  text: string;
  /** Start offset in the input string (UTF-16 code units, as String.slice uses). */
  start: number;
  /** End offset, exclusive. */
  end: number;
  /** True for a run of Hangul syllables (a Korean word, with any particle or ending attached). */
  isWord: boolean;
}

type CharClass = 'hangul' | 'space' | 'latin' | 'other';

function classOf(ch: string): CharClass {
  const c = ch.charCodeAt(0);
  // Hangul syllables, plus conjoining jamo so decomposed (NFD) text stays one word.
  if ((c >= 0xac00 && c <= 0xd7a3) || (c >= 0x1100 && c <= 0x11ff) || (c >= 0xa960 && c <= 0xa97f) || (c >= 0xd7b0 && c <= 0xd7ff)) {
    return 'hangul';
  }
  if (/\s/u.test(ch)) return 'space';
  if (/\p{L}/u.test(ch) && !/\p{Script=Hangul}/u.test(ch)) return 'latin';
  // Digits, punctuation, symbols, lone compatibility jamo (ㄹ in "ㄹ 거예요"), emoji halves.
  return 'other';
}

/**
 * Tokens covering the whole text in order: Korean words (isWord) and the
 * spaces, punctuation, digits and Latin runs between them (not words).
 * "저는 3,000원이에요!" → 저는 · " " · 3,000 · 원이에요 · !
 */
export function tokenizeKorean(text: string): KoreanToken[] {
  const tokens: KoreanToken[] = [];
  let start = 0;
  let current: CharClass | null = null;
  for (let i = 0; i < text.length; i++) {
    const cls = classOf(text[i]!);
    if (current !== null && cls !== current) {
      tokens.push({ text: text.slice(start, i), start, end: i, isWord: current === 'hangul' });
      start = i;
    }
    current = cls;
  }
  if (current !== null) tokens.push({ text: text.slice(start), start, end: text.length, isWord: current === 'hangul' });
  return tokens;
}

/** Just the Korean words of a text. */
export function koreanWords(text: string): string[] {
  return tokenizeKorean(text)
    .filter((t) => t.isWord)
    .map((t) => t.text);
}
