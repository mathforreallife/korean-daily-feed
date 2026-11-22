// Small text checks shared by the app, the data validator and the lesson validator.

/** True if the string is already in Unicode NFC form. */
export function isNFC(s: string): boolean {
  return s === s.normalize('NFC');
}

/** True if the string contains any Latin letter (a–z, with or without accents). */
export function hasLatin(s: string): boolean {
  return /\p{Script=Latin}/u.test(s);
}

/** True if the string contains at least one Hangul syllable or jamo. */
export function hasHangul(s: string): boolean {
  return /\p{Script=Hangul}/u.test(s);
}

/**
 * Korean text as it appears in lessons and data: Hangul, spaces, digits and
 * ordinary punctuation only. No Latin letters, emoji, brackets or slashes
 * (those trip up the speech voice).
 */
export function isCleanKorean(s: string): boolean {
  return hasHangul(s) && /^[\p{Script=Hangul}0-9 .,?!~…·'"“”‘’-]+$/u.test(s);
}

// Romanized Korean that tends to slip into English text. Only distinctive
// tokens, so normal English words don't trip it. "Hangul" is the English name
// of the alphabet and is allowed.
const ROMANIZATION = new RegExp(
  [
    'annyeong\\w*',
    'annyong\\w*',
    '\\w*haseyo',
    '\\w*hamnida',
    '\\w*imnida',
    '\\w*seumnida',
    'kamsa\\w*',
    'gamsa\\w*',
    'sarangh\\w*',
    '\\w*juseyo',
    '\\w+ieyo',
    '\\w+yeyo',
    '\\w+sseoyo',
    '\\w+isseoyo',
    'aniyo',
    'anieyo',
    'chingu',
    'oppa',
    'eonni',
    'unnie',
    'hyung',
    'noona',
    'hanguk\\w*',
    'hangugeo',
    'gomawo\\w*',
    'mianhae\\w*',
    'joesong\\w*',
    'eotteoke',
    'mwoyeyo',
    'eodiyeyo',
    'jeoneun',
    'naneun',
    'urineun',
    'seonsaengnim',
    'haksaeng',
    'saram',
    'mashisseoyo',
    'eoseo',
  ].join('|'),
  'i',
);
const BOUNDED = new RegExp(`(?<![\\p{L}])(${ROMANIZATION.source})(?![\\p{L}])`, 'giu');
const ENDING = /(?:^|[\s(“"'])-(?:yo|eyo|ayo|eoyo|seyo|nida|da)\b/giu;

/** Returns romanized-Korean tokens found in an English string (empty if none). */
export function findRomanization(s: string): string[] {
  const hits = [...s.matchAll(BOUNDED)].map((m) => m[1]!);
  const endings = [...s.matchAll(ENDING)].map((m) => m[0].trim().replace(/^[(“"']/, ''));
  return [...hits, ...endings];
}
