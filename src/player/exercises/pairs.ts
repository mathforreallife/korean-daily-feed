// Pure match state for match_pairs.
// Items are referred to by their index in exercise.pairs; each column has its
// own seeded display order.
import type { KoEn } from '../../lib/lesson/types.ts';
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

/** When both sides are selected, resolves the attempt. */
function resolve(state: PairsState): PairsState {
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
  return { ...state, selectedKo: null, selectedEn: null, mistakes: state.mistakes + 1, wrong: { ko, en } };
}

export function pairsReducer(state: PairsState, action: PairsAction): PairsState {
  if (action.type === 'clearWrong') return state.wrong ? { ...state, wrong: null } : state;
  const { index } = action;
  if (index < 0 || index >= state.pairs.length) return state;
  if (action.type === 'ko') {
    if (state.matchedKo.includes(index)) return state;
    // Tapping the selected item again deselects it.
    const selectedKo = state.selectedKo === index ? null : index;
    return resolve({ ...state, selectedKo, wrong: null });
  }
  if (state.matchedEn.includes(index)) return state;
  const selectedEn = state.selectedEn === index ? null : index;
  return resolve({ ...state, selectedEn, wrong: null });
}

/** True when every pair is matched. */
export function isComplete(state: PairsState): boolean {
  return state.pairs.length > 0 && state.matchedKo.length === state.pairs.length;
}
