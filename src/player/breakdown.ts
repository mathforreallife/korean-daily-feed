// "What does this mean?": a word-by-word breakdown of an exercise's Korean,
// looked up in the word bank (data/words.json), plus grammar notes from
// data/grammar.json. Pure: the data is passed in (the UI loads it lazily).
//
// The word lookup itself lives in src/lib/vocab (shared with the lesson
// validator's vocab control); it is re-exported here for existing callers.
import type { Exercise } from '../lib/lesson/types.ts';
import { breakdownSentence, createWordIndex, type BreakdownRow, type WordEntry, type WordIndex } from '../lib/vocab/index.ts';

export {
  breakdownSentence,
  createWordIndex,
  lookupWord,
  stemForms,
  type BreakdownRow,
  type WordEntry,
  type WordIndex,
} from '../lib/vocab/index.ts';

export interface GrammarEntry {
  id: string;
  pattern: string;
  meaning: string;
  form_rules: string[];
}

export interface SentenceBreakdown {
  ko: string;
  rows: BreakdownRow[];
}

export interface GrammarNote {
  id: string;
  pattern: string;
  meaning: string;
  /** The first form rule, or null if there is none. */
  rule: string | null;
}

const HANGUL = /[가-힣]/u;

/** Every Korean sentence the exercise shows or says, without duplicates. */
export function koreanSentences(e: Exercise): string[] {
  let list: string[];
  switch (e.type) {
    case 'new_word':
      list = [e.word.ko, e.sentence.ko];
      break;
    case 'listen_choose':
      list = [e.audio_ko];
      break;
    case 'tile_build':
      list = [e.direction === 'en_to_ko' ? e.answer_text : e.prompt];
      break;
    case 'choose_form':
      list = [e.sentence_ko.replace('___', e.options[e.answer] ?? '')];
      break;
    case 'match_pairs':
      list = e.pairs.map((p) => p.ko);
      break;
    case 'translate_type':
      list = [e.answer_ko];
      break;
    case 'speak_repeat':
      list = [e.ko];
      break;
    case 'speak_respond':
      list = [e.prompt_ko, e.model_answer_ko];
      break;
    case 'listen_repeat_chain':
      list = e.steps.map((s) => s.ko);
      break;
    case 'dialogue':
      list = e.lines.map((l) => l.ko);
      break;
  }
  return [...new Set(list.map((s) => s.trim()).filter((s) => HANGUL.test(s)))];
}

/** The word-by-word breakdown of every Korean sentence of the exercise. */
export function breakdownExercise(e: Exercise, words: readonly WordEntry[] | WordIndex): SentenceBreakdown[] {
  const index = 'exact' in words ? words : createWordIndex(words);
  return koreanSentences(e).map((ko) => ({ ko, rows: breakdownSentence(ko, index) }));
}

/** Grammar notes for the exercise's grammar:gNNN refs, in ref order. */
export function grammarNotes(e: Exercise, grammar: readonly GrammarEntry[]): GrammarNote[] {
  const byId = new Map(grammar.map((g) => [g.id, g]));
  const notes: GrammarNote[] = [];
  for (const ref of e.refs) {
    if (!ref.startsWith('grammar:')) continue;
    const g = byId.get(ref.slice('grammar:'.length));
    if (!g || notes.some((n) => n.id === g.id)) continue;
    notes.push({ id: g.id, pattern: g.pattern, meaning: g.meaning, rule: g.form_rules[0] ?? null });
  }
  return notes;
}

export interface WordRef {
  /** The ref as in exercise.refs (word:w0001 or myword:<uuid>). */
  ref: string;
  /** Hangul, or null when unknown (a My-words entry not shown in this exercise). */
  ko: string | null;
  en: string | null;
}

/** The exercise's word refs with their Hangul, for "I don't need this word". */
export function wordRefsOf(e: Exercise, words: readonly WordEntry[]): WordRef[] {
  const byId = new Map(words.map((w) => [w.id, w]));
  const out: WordRef[] = [];
  for (const ref of new Set(e.refs)) {
    if (ref.startsWith('word:')) {
      const w = byId.get(ref.slice('word:'.length));
      out.push({ ref, ko: w?.hangul ?? null, en: w?.english ?? null });
    } else if (ref.startsWith('myword:')) {
      const own =
        e.type === 'new_word' && (e.word.id === ref || `myword:${e.word.id}` === ref) ? e.word : null;
      out.push({ ref, ko: own?.ko ?? null, en: own?.en ?? null });
    }
  }
  return out;
}

/** The Korean to read out for "Play slower", in order. */
export function mainKorean(e: Exercise): string[] {
  switch (e.type) {
    case 'new_word':
      return [e.word.ko, e.sentence.ko];
    case 'speak_respond':
      return [e.prompt_ko, e.model_answer_ko];
    default:
      return koreanSentences(e);
  }
}
