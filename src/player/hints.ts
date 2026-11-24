// Help button content (PLAN §16): level 1 is a hint, level 2 shows the answer.
// Pure, so it is easy to test. Text comes as Korean/English parts so the UI
// can mark each run with its own `lang`.
import type { Exercise } from '../lib/lesson/types.ts';
import { correctAnswerParts, type AnswerPart, type ExerciseResult } from './contract.ts';

export type HelpLevel = 1 | 2;
/** How much help was used on the current exercise: 0 none, 1 hint, 2 answer shown. */
export type HelpState = 0 | HelpLevel;

export interface Hint {
  /** All parts joined. */
  text: string;
  parts: AnswerPart[];
}

/** A grammar point for the choose_form hint ("the grammar idea"). */
export interface HintGrammar {
  pattern: string;
  meaning: string;
}

export interface HintContext {
  /** Grammar entries for the exercise's grammar refs, in ref order. */
  grammar?: readonly HintGrammar[];
}

const ko = (text: string): AnswerPart => ({ text, lang: 'ko' });
const en = (text: string): AnswerPart => ({ text, lang: 'en' });

const H = '\\u1100-\\u11ff\\u3130-\\u318f\\uac00-\\ud7a3';
/** A run of Hangul, possibly with spaces/punctuation between Hangul words. */
const HANGUL_RUN = new RegExp(`([${H}]+(?:[\\s.,?!~…]*[${H}]+)*)`, 'u');
const STARTS_HANGUL = new RegExp(`^[${H}]`, 'u');

/** Splits mixed text into Korean and English runs ("Use 이에요 after a consonant"). */
export function langParts(text: string): AnswerPart[] {
  return text
    .split(HANGUL_RUN)
    .filter((s) => s !== '')
    .map((s) => (STARTS_HANGUL.test(s) ? ko(s) : en(s)));
}

/** Help is not offered on new word cards and hands-free listen-and-repeat chains. */
export function hasHelp(e: Exercise): boolean {
  return e.type !== 'new_word' && e.type !== 'listen_repeat_chain';
}

function hint(parts: AnswerPart[]): Hint {
  return { parts, text: parts.map((p) => p.text).join('') };
}

/** The first word of a Korean sentence, without punctuation. */
function firstWord(s: string): string {
  return (s.trim().split(/\s+/u)[0] ?? '').replace(/[.,?!~…]+$/u, '');
}

/** The meaning up to its first ";" (the rest is usually examples of mistakes). */
function shortMeaning(meaning: string): string {
  const cut = meaning.split(';')[0] ?? meaning;
  return cut.trim();
}

function levelOne(e: Exercise, ctx: HintContext): AnswerPart[] | null {
  switch (e.type) {
    case 'new_word':
    case 'listen_repeat_chain':
      return null;
    case 'tile_build': {
      const n = e.answer_tiles.length >= 4 ? 2 : 1;
      const tiles = e.answer_tiles.slice(0, n).join(' ');
      if (!tiles) return null;
      return [en('It starts with: '), e.direction === 'en_to_ko' ? ko(tiles) : en(tiles)];
    }
    case 'choose_form': {
      const wrong = e.options.find((_, i) => i !== e.answer);
      const parts: AnswerPart[] = [];
      if (wrong !== undefined) parts.push(en('It isn’t '), ko(wrong), en('.'));
      const g = ctx.grammar?.[0];
      if (g) {
        parts.push(en(parts.length > 0 ? ' Think of ' : 'Think of '), ...langParts(g.pattern));
        const meaning = shortMeaning(g.meaning);
        if (meaning) parts.push(en(': '), ...langParts(meaning));
      }
      return parts.length > 0 ? parts : null;
    }
    case 'listen_choose':
      return [en('You hear: '), ko(e.audio_ko)];
    case 'translate_type':
      if (e.hint?.trim()) return [en('Hint: '), ...langParts(e.hint.trim())];
      return [en('It starts with: '), ko(firstWord(e.answer_ko))];
    case 'match_pairs': {
      const p = e.pairs[0];
      return p ? [en('One pair: '), ko(p.ko), en(` = ${p.en}`)] : null;
    }
    case 'speak_repeat':
      return [en('Say: '), ko(e.ko)];
    case 'speak_respond':
      return [en('You could say: '), ko(e.model_answer_ko)];
    case 'dialogue': {
      const yours = e.lines.filter((l) => l.speaker === 'you');
      if (yours.length === 0) return null;
      return [
        en(yours.length > 1 ? 'Your replies mean: ' : 'Your reply means: '),
        en(yours.map((l) => l.en).join(' / ')),
      ];
    }
  }
}

/**
 * The hint for a help level, or null when the exercise has no help.
 * Level 2 is the full answer.
 */
export function hintFor(e: Exercise, level: HelpLevel, ctx: HintContext = {}): Hint | null {
  if (!hasHelp(e)) return null;
  if (level === 2) return hint([en('Answer: '), ...correctAnswerParts(e)]);
  const parts = levelOne(e, ctx);
  return parts ? hint(parts) : null;
}

/**
 * Applies Help to a result: any help sets helped (and detail.help_level).
 * After "Show answer" a right answer counts as wrong-with-help; it is
 * re-queued whole, since no specific part was missed.
 */
export function withHelp(r: ExerciseResult, level: HelpState): ExerciseResult {
  if (level === 0) return r;
  const detail = { ...r.detail, help_level: level };
  if (level === 1 || !r.correct) return { ...r, helped: true, detail };
  return { correct: false, answer: r.answer, helped: true, detail, ...(r.note ? { note: r.note } : {}) };
}
