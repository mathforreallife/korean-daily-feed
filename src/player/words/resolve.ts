// Mark a word you don't know (PLAN §17), the pure part: what a tapped word
// is (its dictionary form and meaning from the word bank), the list of saved
// words, and how a sentence is cut into tappable words.
import { cleanWord, lookupWord, tokenizeKorean, type WordIndex } from '../../lib/vocab/index.ts';

/** A tapped word, resolved against the word bank. */
export interface ResolvedWord {
  /** The word as shown, without punctuation (학생이에요). */
  shown: string;
  /** The key it is saved under: the word-bank form (학생), or `shown` when not in the bank. */
  hangul: string;
  /** The word-bank meaning, or null when the word isn't in the word bank. */
  english: string | null;
  /** The word-bank id (w0050), or null. */
  wordId: string | null;
}

/** Resolves a tapped word. Without an index (the bank is still loading) it uses the word as shown. */
export function resolveWord(text: string, index: WordIndex | null): ResolvedWord {
  const shown = cleanWord(text);
  const entry = index && shown ? lookupWord(index, shown) : null;
  if (!entry) return { shown, hangul: shown, english: null, wordId: null };
  return { shown, hangul: entry.hangul, english: entry.english, wordId: entry.id };
}

/** A word saved in this lesson. */
export type SavedWord = ResolvedWord;

/** Adds a word (once, by its key). */
export function addSaved(list: readonly SavedWord[], w: SavedWord): SavedWord[] {
  return list.some((s) => s.hangul === w.hangul) ? [...list] : [...list, w];
}

/** Removes a word by its key. */
export function removeSaved(list: readonly SavedWord[], hangul: string): SavedWord[] {
  return list.filter((s) => s.hangul !== hangul);
}

/** True when the tapped text is a saved word (by its key, or as shown). */
export function isSavedText(list: readonly SavedWord[], text: string, index: WordIndex | null): boolean {
  if (list.length === 0) return false;
  const w = resolveWord(text, index);
  return list.some((s) => s.hangul === w.hangul || s.shown === w.shown);
}

/** The meaning up to the first "(" or ";", for short labels and options. */
export function shortMeaning(english: string): string {
  const cut = english.split(/[(;]/u)[0] ?? english;
  return cut.trim() || english.trim();
}

/** A run of text inside one token; `em` marks the emphasised part (the new word). */
export interface TextPart {
  text: string;
  em: boolean;
}

/** One token of a Korean text: a word (tappable) or what is between words. */
export interface TextSegment {
  text: string;
  isWord: boolean;
  parts: TextPart[];
}

export interface Span {
  start: number;
  end: number;
}

/**
 * Cuts a Korean text into words and the text between them, each split where
 * `emphasis` starts and ends (NewWord highlights the new word inside its
 * eojeol: 학생 in 학생이에요). Joining every part gives the text back.
 */
export function textSegments(text: string, emphasis: Span | null = null): TextSegment[] {
  return tokenizeKorean(text).map((t) => {
    const parts: TextPart[] = [];
    const push = (from: number, to: number, em: boolean) => {
      if (to > from) parts.push({ text: text.slice(from, to), em });
    };
    if (!emphasis || emphasis.end <= t.start || emphasis.start >= t.end) {
      push(t.start, t.end, false);
    } else {
      const a = Math.max(t.start, emphasis.start);
      const b = Math.min(t.end, emphasis.end);
      push(t.start, a, false);
      push(a, b, true);
      push(b, t.end, false);
    }
    return { text: t.text, isWord: t.isWord, parts };
  });
}
