// A pure, immutable 2-beolsik composer: feed it jamo one key at a time and it
// builds syllables the way the Windows / macOS Korean IME does.

import {
  CHO,
  JONG,
  combineFinals,
  combineVowels,
  composeSyllable,
  isConsonant,
  isJamo,
  isVowel,
  splitCompoundFinal,
  splitCompoundVowel,
} from './jamo.ts';

export interface ComposerState {
  /** Text that is finished and won't change any more. */
  committed: string;
  /** Initial consonant of the syllable being composed. */
  cho: string | null;
  /** Vowel of the syllable being composed (a lone vowel when cho is null). */
  jung: string | null;
  /** Final consonant (possibly compound) of the syllable being composed. */
  jong: string | null;
}

const EMPTY: Readonly<ComposerState> = Object.freeze({ committed: '', cho: null, jung: null, jong: null });

/** A composer with no text (a fresh object, so a caller mutating it can't affect others). */
export function emptyComposer(): ComposerState {
  return { ...EMPTY };
}

/** The syllable (or lone jamo) currently being composed, '' if none. */
function current(s: ComposerState): string {
  if (s.cho && s.jung) return composeSyllable(s.cho, s.jung, s.jong ?? '');
  return s.cho ?? s.jung ?? '';
}

/** Everything typed so far: committed text plus the syllable being composed. */
export function composerText(s: ComposerState): string {
  return s.committed + current(s);
}

/** True while a syllable or lone jamo is still being composed. */
export function isComposing(s: ComposerState): boolean {
  return s.cho !== null || s.jung !== null;
}

/** Finishes the current syllable so nothing is composing any more. */
export function commit(s: ComposerState): ComposerState {
  if (!isComposing(s)) return s;
  return { committed: composerText(s), cho: null, jung: null, jong: null };
}

function start(committed: string, cho: string | null, jung: string | null): ComposerState {
  return { committed, cho, jung, jong: null };
}

function append(s: ComposerState, ch: string): ComposerState {
  return { committed: composerText(s) + ch, cho: null, jung: null, jong: null };
}

function typeConsonant(s: ComposerState, c: string): ComposerState {
  const canStart = CHO.includes(c);
  // Syllable with a vowel: the consonant may become (or extend) the final.
  if (s.cho && s.jung) {
    if (s.jong === null) {
      if (JONG.includes(c)) return { ...s, jong: c };
    } else {
      const compound = combineFinals(s.jong, c);
      if (compound) return { ...s, jong: compound };
    }
  }
  // Otherwise finish what's there and start a new syllable with it.
  return canStart ? start(composerText(s), c, null) : append(s, c);
}

function typeVowel(s: ComposerState, v: string): ComposerState {
  // Final consonant moves to start the next syllable (각+ㅏ → 가가, 닭+ㅏ → 달가).
  if (s.cho && s.jung && s.jong) {
    const [first = '', second] = splitCompoundFinal(s.jong);
    const keep = second === undefined ? '' : first;
    const move = second ?? first;
    return start(s.committed + composeSyllable(s.cho, s.jung, keep), move, v);
  }
  // Vowel after a vowel: try a compound vowel (오+ㅏ → 와, lone ㅗ+ㅏ → ㅘ).
  if (s.jung) {
    const compound = combineVowels(s.jung, v);
    if (compound) return { ...s, jung: compound };
    return start(composerText(s), null, v);
  }
  // Consonant alone: add the vowel. Nothing composing: show the lone vowel.
  if (s.cho) return { ...s, jung: v };
  return start(s.committed, null, v);
}

/** Types one compatibility jamo. Anything else behaves like typeChar. */
export function typeJamo(s: ComposerState, jamo: string): ComposerState {
  if (isConsonant(jamo)) return typeConsonant(s, jamo);
  if (isVowel(jamo)) return typeVowel(s, jamo);
  return append(s, jamo);
}

/**
 * Types any character. Jamo go through the composer; anything else (space,
 * digit, punctuation, a whole syllable) commits the current syllable and is
 * appended.
 */
export function typeChar(s: ComposerState, ch: string): ComposerState {
  return isJamo(ch) ? typeJamo(s, ch) : append(s, ch);
}

/**
 * Removes the last jamo while composing (갃 → 각 → 가 → ㄱ → '', ㅘ → ㅗ,
 * ㄳ → ㄱ). With nothing composing, deletes the last committed character.
 */
export function backspace(s: ComposerState): ComposerState {
  if (s.jong !== null) {
    const parts = splitCompoundFinal(s.jong);
    return { ...s, jong: parts.length > 1 ? (parts[0] ?? null) : null };
  }
  if (s.jung !== null) {
    const parts = splitCompoundVowel(s.jung);
    return { ...s, jung: parts.length > 1 ? (parts[0] ?? null) : null };
  }
  if (s.cho !== null) return { ...s, cho: null };
  if (!s.committed) return s;
  const chars = Array.from(s.committed);
  chars.pop();
  return { ...EMPTY, committed: chars.join('') };
}
