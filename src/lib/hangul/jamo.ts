// Hangul syllable math. The public jamo representation is Unicode
// COMPATIBILITY jamo (ㄱ U+3131 … ㅣ U+3163), the same characters a Korean
// keyboard types on its own.
//
// Syllable = 0xAC00 + (cho * 21 + jung) * 28 + jong

/** The 19 initial consonants, in Unicode order. */
export const CHO: readonly string[] = [
  'ㄱ', 'ㄲ', 'ㄴ', 'ㄷ', 'ㄸ', 'ㄹ', 'ㅁ', 'ㅂ', 'ㅃ', 'ㅅ',
  'ㅆ', 'ㅇ', 'ㅈ', 'ㅉ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ',
];

/** The 21 medial vowels, in Unicode order. */
export const JUNG: readonly string[] = [
  'ㅏ', 'ㅐ', 'ㅑ', 'ㅒ', 'ㅓ', 'ㅔ', 'ㅕ', 'ㅖ', 'ㅗ', 'ㅘ',
  'ㅙ', 'ㅚ', 'ㅛ', 'ㅜ', 'ㅝ', 'ㅞ', 'ㅟ', 'ㅠ', 'ㅡ', 'ㅢ', 'ㅣ',
];

/** The 28 final slots, in Unicode order. Index 0 ('') means "no final". */
export const JONG: readonly string[] = [
  '', 'ㄱ', 'ㄲ', 'ㄳ', 'ㄴ', 'ㄵ', 'ㄶ', 'ㄷ', 'ㄹ', 'ㄺ',
  'ㄻ', 'ㄼ', 'ㄽ', 'ㄾ', 'ㄿ', 'ㅀ', 'ㅁ', 'ㅂ', 'ㅄ', 'ㅅ',
  'ㅆ', 'ㅇ', 'ㅈ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ',
];

const SYLLABLE_BASE = 0xac00;
const SYLLABLE_LAST = 0xd7a3;

/** Compound vowel → the two vowels typed to make it. */
export const COMPOUND_VOWELS: Readonly<Record<string, readonly [string, string]>> = {
  'ㅘ': ['ㅗ', 'ㅏ'],
  'ㅙ': ['ㅗ', 'ㅐ'],
  'ㅚ': ['ㅗ', 'ㅣ'],
  'ㅝ': ['ㅜ', 'ㅓ'],
  'ㅞ': ['ㅜ', 'ㅔ'],
  'ㅟ': ['ㅜ', 'ㅣ'],
  'ㅢ': ['ㅡ', 'ㅣ'],
};

/** Compound final consonant → the two consonants typed to make it. */
export const COMPOUND_FINALS: Readonly<Record<string, readonly [string, string]>> = {
  'ㄳ': ['ㄱ', 'ㅅ'],
  'ㄵ': ['ㄴ', 'ㅈ'],
  'ㄶ': ['ㄴ', 'ㅎ'],
  'ㄺ': ['ㄹ', 'ㄱ'],
  'ㄻ': ['ㄹ', 'ㅁ'],
  'ㄼ': ['ㄹ', 'ㅂ'],
  'ㄽ': ['ㄹ', 'ㅅ'],
  'ㄾ': ['ㄹ', 'ㅌ'],
  'ㄿ': ['ㄹ', 'ㅍ'],
  'ㅀ': ['ㄹ', 'ㅎ'],
  'ㅄ': ['ㅂ', 'ㅅ'],
};

function invert(map: Readonly<Record<string, readonly [string, string]>>): Map<string, string> {
  const out = new Map<string, string>();
  for (const [compound, [a, b]] of Object.entries(map)) out.set(a + b, compound);
  return out;
}

const VOWEL_PAIRS = invert(COMPOUND_VOWELS);
const FINAL_PAIRS = invert(COMPOUND_FINALS);

/** The compound vowel made from `a` then `b` (ㅗ + ㅏ → ㅘ), or null. */
export function combineVowels(a: string, b: string): string | null {
  return VOWEL_PAIRS.get(a + b) ?? null;
}

/** The compound final made from `a` then `b` (ㄹ + ㄱ → ㄺ), or null. */
export function combineFinals(a: string, b: string): string | null {
  return FINAL_PAIRS.get(a + b) ?? null;
}

/** ㅘ → ['ㅗ', 'ㅏ']; a simple vowel → [itself]. */
export function splitCompoundVowel(v: string): string[] {
  const parts = Object.hasOwn(COMPOUND_VOWELS, v) ? COMPOUND_VOWELS[v] : undefined;
  return parts ? [...parts] : [v];
}

/** ㄺ → ['ㄹ', 'ㄱ']; a simple consonant (including ㄲ ㅆ) → [itself]. */
export function splitCompoundFinal(c: string): string[] {
  const parts = Object.hasOwn(COMPOUND_FINALS, c) ? COMPOUND_FINALS[c] : undefined;
  return parts ? [...parts] : [c];
}

function codeOf(ch: string): number {
  return ch.length === 1 ? ch.charCodeAt(0) : -1;
}

/** True for a single precomposed Hangul syllable (가 … 힣). */
export function isSyllable(ch: string): boolean {
  const c = codeOf(ch);
  return c >= SYLLABLE_BASE && c <= SYLLABLE_LAST;
}

/** True for a single compatibility consonant jamo (ㄱ … ㅎ, including ㄲ and ㄳ). */
export function isConsonant(j: string): boolean {
  const c = codeOf(j);
  return c >= 0x3131 && c <= 0x314e;
}

/** True for a single compatibility vowel jamo (ㅏ … ㅣ, including ㅘ). */
export function isVowel(j: string): boolean {
  const c = codeOf(j);
  return c >= 0x314f && c <= 0x3163;
}

/** True for a single compatibility consonant or vowel jamo. */
export function isJamo(j: string): boolean {
  return isConsonant(j) || isVowel(j);
}

/**
 * Builds one syllable from compatibility jamo: composeSyllable('ㅎ','ㅏ','ㄴ') → '한'.
 * Throws a RangeError if a part can't fill its slot (e.g. ㄸ as a final).
 */
export function composeSyllable(cho: string, jung: string, jong = ''): string {
  const i = CHO.indexOf(cho);
  const m = JUNG.indexOf(jung);
  const f = JONG.indexOf(jong);
  if (i < 0 || m < 0 || f < 0) {
    throw new RangeError(`Can't compose a syllable from "${cho}" "${jung}" "${jong}"`);
  }
  return String.fromCharCode(SYLLABLE_BASE + (i * 21 + m) * 28 + f);
}

export interface SyllableParts {
  cho: string;
  jung: string;
  /** '' when the syllable has no final consonant. */
  jong: string;
}

/** '닭' → { cho: 'ㄷ', jung: 'ㅏ', jong: 'ㄺ' }; null if `ch` isn't one syllable. */
export function decomposeSyllable(ch: string): SyllableParts | null {
  if (!isSyllable(ch)) return null;
  const offset = ch.charCodeAt(0) - SYLLABLE_BASE;
  const f = offset % 28;
  const m = Math.floor(offset / 28) % 21;
  const i = Math.floor(offset / 28 / 21);
  return { cho: CHO[i] ?? '', jung: JUNG[m] ?? '', jong: JONG[f] ?? '' };
}

export interface ToJamoOptions {
  /** Also split compound vowels and finals (ㅘ → ㅗ ㅏ, ㄺ → ㄹ ㄱ). Default false. */
  splitCompounds?: boolean;
}

/**
 * Decomposes every syllable into its jamo: '닭이' → ['ㄷ','ㅏ','ㄺ','ㅇ','ㅣ'].
 * Any other character (space, punctuation, Latin, lone jamo) is passed through
 * as-is, except that lone compound jamo are split when `splitCompounds` is on.
 * The text is NFC-normalised first, so decomposed input gives the same result.
 * With splitCompounds the result is exactly the 2-beolsik key sequence.
 */
export function toJamo(text: string, options: ToJamoOptions = {}): string[] {
  const split = options.splitCompounds ?? false;
  const out: string[] = [];
  const pushVowel = (v: string) => (split ? out.push(...splitCompoundVowel(v)) : out.push(v));
  const pushFinal = (c: string) => (split ? out.push(...splitCompoundFinal(c)) : out.push(c));
  for (const ch of text.normalize('NFC')) {
    const parts = decomposeSyllable(ch);
    if (parts) {
      out.push(parts.cho);
      pushVowel(parts.jung);
      if (parts.jong) pushFinal(parts.jong);
    } else if (isVowel(ch)) {
      pushVowel(ch);
    } else if (isConsonant(ch)) {
      pushFinal(ch);
    } else {
      out.push(ch);
    }
  }
  return out;
}
