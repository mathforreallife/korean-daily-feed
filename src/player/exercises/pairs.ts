// Pure match state for match_pairs.
// Items are referred to by their index in exercise.pairs; each column has its
// own seeded display order.
import type { KoEn, ListenChooseExercise, MatchPairsExercise } from '../../lib/lesson/types.ts';
import { seededShuffle } from './seededShuffle.ts';

export interface PairsState {
  pairs: KoEn[];
  /** Pair indexes in display order, Korean column. */
  koOrder: number[];
  /** Pair indexes in display order, English column. */
  enOrder: number[];
  /** Selected Korean item (pair index), waiting for an English one. */
  selectedKo: number | null;
  selectedEn: number | null;
  /** Korean items (pair indexes) already matched. */
  matchedKo: number[];
  /** English items (pair indexes) already matched. */
  matchedEn: number[];
  mistakes: number;
  /** The last wrong attempt, for a short red flash. Cleared by the next tap or 'clearWrong'. */
  wrong: { ko: number; en: number } | null;
  /**
   * Pairs (indexes) the learner got wrong, in order, each once. The missed
   * pair is the one whose item was tapped FIRST: tapping 물 and then "bread"
   * means 물 wasn't known.
   */
  missed: number[];
  /** Every wrong attempt, in order. */
  tries: { ko: number; en: number }[];
}

export type PairsAction = { type: 'ko'; index: number } | { type: 'en'; index: number } | { type: 'clearWrong' };

/** True if every row lines up with its own pair (too easy to read across). */
function allAligned(ko: readonly number[], en: readonly number[]): boolean {
  return ko.every((k, i) => en[i] === k);
}

/** Shuffles each column with its own seed (use the exercise id). */
export function initPairs(pairs: readonly KoEn[], seed: string): PairsState {
  const idx = pairs.map((_, i) => i);
  const koOrder = seededShuffle(idx, `${seed}|ko`);
  let enOrder = seededShuffle(idx, `${seed}|en`);
  for (let attempt = 1; attempt < 12 && pairs.length > 1 && allAligned(koOrder, enOrder); attempt++) {
    enOrder = seededShuffle(idx, `${seed}|en#${attempt}`);
  }
  return {
    pairs: pairs.slice(),
    koOrder,
    enOrder,
    selectedKo: null,
    selectedEn: null,
    matchedKo: [],
    matchedEn: [],
    mistakes: 0,
    wrong: null,
    missed: [],
    tries: [],
  };
}

/**
 * A Korean item and an English item match if they are the same pair, or if
 * the texts say so (two pairs sharing a Korean or an English text).
 */
function isMatch(pairs: readonly KoEn[], ko: number, en: number): boolean {
  if (ko === en) return true;
  const a = pairs[ko];
  const b = pairs[en];
  return !!a && !!b && (a.ko === b.ko || a.en === b.en);
}

/** When both sides are selected, resolves the attempt. `second` is the side tapped last. */
function resolve(state: PairsState, second: 'ko' | 'en'): PairsState {
  const { selectedKo: ko, selectedEn: en } = state;
  if (ko === null || en === null) return state;
  if (isMatch(state.pairs, ko, en)) {
    return {
      ...state,
      matchedKo: [...state.matchedKo, ko],
      matchedEn: [...state.matchedEn, en],
      selectedKo: null,
      selectedEn: null,
      wrong: null,
    };
  }
  const anchor = second === 'ko' ? en : ko;
  return {
    ...state,
    selectedKo: null,
    selectedEn: null,
    mistakes: state.mistakes + 1,
    wrong: { ko, en },
    missed: state.missed.includes(anchor) ? state.missed : [...state.missed, anchor],
    tries: [...state.tries, { ko, en }],
  };
}

export function pairsReducer(state: PairsState, action: PairsAction): PairsState {
  if (action.type === 'clearWrong') return state.wrong ? { ...state, wrong: null } : state;
  const { index } = action;
  if (index < 0 || index >= state.pairs.length) return state;
  if (action.type === 'ko') {
    if (state.matchedKo.includes(index)) return state;
    // Tapping the selected item again deselects it.
    const selectedKo = state.selectedKo === index ? null : index;
    return resolve({ ...state, selectedKo, wrong: null }, 'ko');
  }
  if (state.matchedEn.includes(index)) return state;
  const selectedEn = state.selectedEn === index ? null : index;
  return resolve({ ...state, selectedEn, wrong: null }, 'en');
}

/** True when every pair is matched. */
export function isComplete(state: PairsState): boolean {
  return state.pairs.length > 0 && state.matchedKo.length === state.pairs.length;
}

/** Word refs (word: and myword:) of an exercise, in order. */
function wordRefs(refs: readonly string[]): string[] {
  return refs.filter((r) => r.startsWith('word:') || r.startsWith('myword:'));
}

/**
 * The ref of each pair: pair i ↔ the i-th word ref, but only when the
 * exercise has exactly one word ref per pair. Otherwise null (unknown).
 */
export function pairRefs(e: Pick<MatchPairsExercise, 'refs' | 'pairs'>): string[] | null {
  const words = wordRefs(e.refs);
  return words.length === e.pairs.length && words.length > 0 ? words : null;
}

export interface PairsReview {
  /** Refs of the mismatched pairs, or undefined when pairs can't be mapped to refs. */
  missedRefs?: string[];
  /** One listen_choose per mismatched pair (hear the Korean, pick its meaning). */
  focusedRetry: ListenChooseExercise[];
  detail: { missed_pairs: KoEn[]; wrong_tries: { ko: string; en: string }[] };
}

/** Builds the end-of-lesson review for the pairs that were mismatched. */
export function pairsReview(e: MatchPairsExercise, state: Pick<PairsState, 'missed' | 'tries'>): PairsReview {
  const refs = pairRefs(e);
  const missedRefs = refs ? state.missed.map((i) => refs[i]).filter((r): r is string => !!r) : undefined;
  const focusedRetry: ListenChooseExercise[] = [];
  state.missed.forEach((i) => {
    const pair = e.pairs[i];
    if (!pair) return;
    // Two other pairs with a different meaning, starting after this one.
    const others: KoEn[] = [];
    for (let k = 1; k < e.pairs.length && others.length < 2; k++) {
      const o = e.pairs[(i + k) % e.pairs.length];
      if (!o || o.en === pair.en || others.some((x) => x.en === o.en)) continue;
      others.push(o);
    }
    if (others.length === 0) return;
    const ref = refs?.[i];
    focusedRetry.push({
      id: `${e.id}-r${focusedRetry.length + 1}`,
      type: 'listen_choose',
      skill: 'listening',
      hands_free: false,
      refs: ref ? [ref] : e.refs.slice(),
      est_seconds: 15,
      audio_ko: pair.ko,
      options: [{ ko: pair.ko, en: pair.en }, ...others.map((o) => ({ ko: o.ko, en: o.en }))],
      answer: 0,
    });
  });
  return {
    ...(missedRefs && missedRefs.length > 0 ? { missedRefs } : {}),
    focusedRetry,
    detail: {
      missed_pairs: state.missed.map((i) => e.pairs[i]).filter((p): p is KoEn => !!p),
      wrong_tries: state.tries.map((t) => ({ ko: e.pairs[t.ko]?.ko ?? '', en: e.pairs[t.en]?.en ?? '' })),
    },
  };
}
