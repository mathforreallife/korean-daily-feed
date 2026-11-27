// One quick review exercise per word saved with the highlighter, for the end
// of the lesson (PLAN §17). Built from the word bank, so only words with a
// meaning get one. Pure and deterministic.
import type { Exercise, KoEn, ListenChooseExercise, MatchPairsExercise } from '../../lib/lesson/types.ts';
import type { WordEntry } from '../../lib/vocab/index.ts';
import { hashSeed } from '../exercises/seededShuffle.ts';
import { shortMeaning, type SavedWord } from './resolve.ts';

export const SAVED_REVIEW_LABEL = 'Words you saved';
export const SAVED_REVIEW_INSTRUCTION = 'A word you saved: what does it mean?';

export interface SavedReviewOptions {
  /** False while listening is paused: a meaning match is used instead of listening. */
  listening: boolean;
  /** Words to draw wrong options from first (e.g. the lesson's own words), then the bank. */
  preferred?: readonly KoEn[];
  /** Refs to leave out (words marked "I don't need this word" in this lesson). */
  exclude?: readonly string[];
  /**
   * Varies the ids (e.g. the lesson id). The options are shuffled by id, so
   * the right meaning isn't in the same place in every lesson.
   */
  seed?: string;
}

/** How many syllables two words share (look-alikes make better wrong options). */
function shared(a: string, b: string): number {
  const set = new Set(a);
  let n = 0;
  for (const ch of new Set(b)) if (set.has(ch)) n++;
  return n;
}

/** Two other words with different meanings: look-alikes first, then the preferred list, then bank order. */
function distractors(word: SavedWord, english: string, pool: readonly KoEn[]): KoEn[] {
  const meanings = new Set([english]);
  const seen = new Set([word.hangul]);
  const candidates: { w: KoEn; score: number; order: number }[] = [];
  pool.forEach((w, order) => {
    if (seen.has(w.ko)) return;
    seen.add(w.ko);
    candidates.push({ w, score: shared(word.hangul, w.ko), order });
  });
  candidates.sort((a, b) => b.score - a.score || a.order - b.order);
  const out: KoEn[] = [];
  for (const { w } of candidates) {
    if (meanings.has(w.en)) continue;
    meanings.add(w.en);
    out.push(w);
    if (out.length === 2) break;
  }
  return out;
}

/** The words to draw from: preferred ones first, then the bank (each with a short meaning). */
function poolOf(bank: readonly WordEntry[], preferred: readonly KoEn[]): KoEn[] {
  return [
    ...preferred.map((p) => ({ ko: p.ko, en: shortMeaning(p.en) })),
    ...bank.filter((w) => !w.hangul.includes(' ')).map((w) => ({ ko: w.hangul, en: shortMeaning(w.english) })),
  ];
}

/**
 * One review exercise per saved word that has a meaning (and isn't excluded):
 * a listen_choose (hear it, pick its meaning) or, while listening is paused, a
 * match_pairs with two other words. Ids are "saved-1-<hash>", "saved-2-<hash>"...
 * where the hash comes from the seed and the word: unique in the lesson,
 * stable within it, different between lessons.
 */
export function savedWordReviews(
  saved: readonly SavedWord[],
  bank: readonly WordEntry[],
  opts: SavedReviewOptions,
): Exercise[] {
  const pool = poolOf(bank, opts.preferred ?? []);
  const out: Exercise[] = [];
  for (const word of saved) {
    if (!word.english) continue;
    const refs = word.wordId ? [`word:${word.wordId}`] : [];
    if (refs.some((r) => opts.exclude?.includes(r))) continue;
    const english = shortMeaning(word.english);
    const others = distractors(word, english, pool);
    if (others.length === 0) continue;
    const id = `saved-${out.length + 1}-${hashSeed(`${opts.seed ?? ''}|${word.hangul}`).toString(36)}`;
    const mine: KoEn = { ko: word.hangul, en: english };
    if (opts.listening) {
      const ex: ListenChooseExercise = {
        id,
        type: 'listen_choose',
        skill: 'listening',
        hands_free: false,
        refs,
        est_seconds: 15,
        instruction: SAVED_REVIEW_INSTRUCTION,
        audio_ko: word.hangul,
        options: [mine, ...others],
        answer: 0,
      };
      out.push(ex);
    } else {
      const ex: MatchPairsExercise = {
        id,
        type: 'match_pairs',
        skill: 'reading',
        hands_free: false,
        refs,
        est_seconds: 20,
        instruction: SAVED_REVIEW_INSTRUCTION,
        pairs: [mine, ...others],
      };
      out.push(ex);
    }
  }
  return out;
}
