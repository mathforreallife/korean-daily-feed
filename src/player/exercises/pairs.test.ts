import { describe, expect, it } from 'vitest';
import type { KoEn, MatchPairsExercise } from '../../lib/lesson/types.ts';
import {
  initPairs,
  isComplete,
  pairRefs,
  pairsReducer,
  pairsReview,
  type PairsAction,
  type PairsState,
} from './pairs.ts';

const PAIRS: KoEn[] = [
  { ko: '네', en: 'yes' },
  { ko: '아니요', en: 'no' },
  { ko: '감사합니다', en: 'thank you' },
  { ko: '안녕하세요', en: 'hello' },
];

function run(state: PairsState, ...actions: PairsAction[]): PairsState {
  return actions.reduce(pairsReducer, state);
}

describe('initPairs', () => {
  it('shuffles each column, keeping every item once', () => {
    const s = initPairs(PAIRS, 'e01');
    expect(s.koOrder.slice().sort()).toEqual([0, 1, 2, 3]);
    expect(s.enOrder.slice().sort()).toEqual([0, 1, 2, 3]);
    expect(s.matchedKo).toEqual([]);
    expect(s.mistakes).toBe(0);
  });

  it('is deterministic per seed', () => {
    expect(initPairs(PAIRS, 'e01')).toEqual(initPairs(PAIRS, 'e01'));
  });

  it('never lines up every row with its own pair', () => {
    for (let i = 0; i < 200; i++) {
      const s = initPairs(PAIRS, `seed${i}`);
      expect(s.koOrder.every((k, j) => s.enOrder[j] === k)).toBe(false);
    }
  });
});

describe('pairsReducer', () => {
  const start = initPairs(PAIRS, 'e01');

  it('a right pair is matched and the selection clears', () => {
    const s = run(start, { type: 'ko', index: 1 }, { type: 'en', index: 1 });
    expect(s.matchedKo).toEqual([1]);
    expect(s.matchedEn).toEqual([1]);
    expect(s.selectedKo).toBeNull();
    expect(s.selectedEn).toBeNull();
    expect(s.mistakes).toBe(0);
  });

  it('works English first too', () => {
    const s = run(start, { type: 'en', index: 2 }, { type: 'ko', index: 2 });
    expect(s.matchedKo).toEqual([2]);
  });

  it('a wrong pair counts a mistake and flags the wrong items', () => {
    const s = run(start, { type: 'ko', index: 0 }, { type: 'en', index: 1 });
    expect(s.mistakes).toBe(1);
    expect(s.wrong).toEqual({ ko: 0, en: 1 });
    expect(s.matchedKo).toEqual([]);
    expect(s.selectedKo).toBeNull();
    expect(s.selectedEn).toBeNull();
  });

  it('the next tap or clearWrong clears the red flash', () => {
    const wrong = run(start, { type: 'ko', index: 0 }, { type: 'en', index: 1 });
    expect(pairsReducer(wrong, { type: 'clearWrong' }).wrong).toBeNull();
    expect(pairsReducer(wrong, { type: 'ko', index: 2 }).wrong).toBeNull();
    expect(pairsReducer(start, { type: 'clearWrong' })).toBe(start);
  });

  it('tapping the same item again deselects it; tapping another on the same side switches', () => {
    let s = run(start, { type: 'ko', index: 0 }, { type: 'ko', index: 0 });
    expect(s.selectedKo).toBeNull();
    s = run(start, { type: 'ko', index: 0 }, { type: 'ko', index: 3 });
    expect(s.selectedKo).toBe(3);
    expect(s.mistakes).toBe(0);
  });

  it('ignores taps on matched items and out-of-range indexes', () => {
    const s = run(start, { type: 'ko', index: 1 }, { type: 'en', index: 1 });
    expect(pairsReducer(s, { type: 'ko', index: 1 })).toBe(s);
    expect(pairsReducer(s, { type: 'en', index: 1 })).toBe(s);
    expect(pairsReducer(s, { type: 'ko', index: 9 })).toBe(s);
    expect(pairsReducer(s, { type: 'en', index: -1 })).toBe(s);
  });

  it('is complete when every pair is matched, keeping the mistake count', () => {
    const s = run(
      start,
      { type: 'ko', index: 0 },
      { type: 'en', index: 3 }, // wrong
      { type: 'ko', index: 0 },
      { type: 'en', index: 0 },
      { type: 'ko', index: 1 },
      { type: 'en', index: 1 },
      { type: 'ko', index: 2 },
      { type: 'en', index: 2 },
    );
    expect(isComplete(s)).toBe(false);
    const done = run(s, { type: 'en', index: 3 }, { type: 'ko', index: 3 });
    expect(isComplete(done)).toBe(true);
    expect(done.mistakes).toBe(1);
  });

  it('accepts a match by text when two pairs share a meaning', () => {
    const dup: KoEn[] = [
      { ko: '안녕하세요', en: 'hello' },
      { ko: '안녕', en: 'hello' },
      { ko: '네', en: 'yes' },
      { ko: '아니요', en: 'no' },
    ];
    let s = initPairs(dup, 'x');
    s = run(s, { type: 'ko', index: 1 }, { type: 'en', index: 0 });
    expect(s.mistakes).toBe(0);
    expect(s.matchedKo).toEqual([1]);
    expect(s.matchedEn).toEqual([0]);
    s = run(s, { type: 'ko', index: 0 }, { type: 'en', index: 1 });
    expect(s.mistakes).toBe(0);
  });

  it('an empty exercise is never complete', () => {
    expect(isComplete(initPairs([], 'x'))).toBe(false);
  });
});

describe('missed pairs and the focused review', () => {
  const exercise: MatchPairsExercise = {
    id: 'e05',
    type: 'match_pairs',
    skill: 'reading',
    hands_free: false,
    refs: ['word:w0003', 'word:w0010', 'word:w0002', 'word:w0001'],
    est_seconds: 30,
    pairs: PAIRS,
  };

  it('records the pair of the item tapped first as missed, once', () => {
    const start = initPairs(PAIRS, 'e01');
    // 네 first, then "no": 네 (pair 0) was not known.
    let s = run(start, { type: 'ko', index: 0 }, { type: 'en', index: 1 });
    expect(s.missed).toEqual([0]);
    // "hello" first, then 네: "hello" (pair 3) was not known.
    s = run(s, { type: 'en', index: 3 }, { type: 'ko', index: 0 });
    expect(s.missed).toEqual([0, 3]);
    // 네 wrong again: still listed once, but every try is kept.
    s = run(s, { type: 'ko', index: 0 }, { type: 'en', index: 2 });
    expect(s.missed).toEqual([0, 3]);
    expect(s.tries).toEqual([
      { ko: 0, en: 1 },
      { ko: 0, en: 3 },
      { ko: 0, en: 2 },
    ]);
    expect(s.mistakes).toBe(3);
  });

  it('maps pair i to the i-th word ref only when the counts match', () => {
    expect(pairRefs(exercise)).toEqual(exercise.refs);
    expect(pairRefs({ ...exercise, refs: [...exercise.refs, 'grammar:g001'] })).toEqual(exercise.refs);
    expect(pairRefs({ ...exercise, refs: ['word:w0001', 'grammar:g001'] })).toBeNull();
  });

  it('builds one listen_choose per missed pair with two other meanings', () => {
    const review = pairsReview(exercise, { missed: [0, 3], tries: [{ ko: 0, en: 1 }, { ko: 0, en: 3 }] });
    expect(review.missedRefs).toEqual(['word:w0003', 'word:w0001']);
    expect(review.focusedRetry).toHaveLength(2);
    const [r1, r2] = review.focusedRetry;
    expect(r1).toMatchObject({
      id: 'e05-r1',
      type: 'listen_choose',
      skill: 'listening',
      hands_free: false,
      audio_ko: '네',
      answer: 0,
      refs: ['word:w0003'],
    });
    expect(r1?.options).toEqual([
      { ko: '네', en: 'yes' },
      { ko: '아니요', en: 'no' },
      { ko: '감사합니다', en: 'thank you' },
    ]);
    expect(r2?.id).toBe('e05-r2');
    expect(r2?.audio_ko).toBe('안녕하세요');
    expect(r2?.options.map((o) => o.en)).toEqual(['hello', 'yes', 'no']);
    expect(review.detail.missed_pairs).toEqual([PAIRS[0], PAIRS[3]]);
    expect(review.detail.wrong_tries).toEqual([
      { ko: '네', en: 'no' },
      { ko: '네', en: 'hello' },
    ]);
  });

  it('leaves missedRefs out and keeps all refs when pairs cannot be mapped', () => {
    const review = pairsReview({ ...exercise, refs: ['grammar:g001', 'word:w0001'] }, { missed: [1], tries: [] });
    expect(review.missedRefs).toBeUndefined();
    expect(review.focusedRetry[0]?.refs).toEqual(['grammar:g001', 'word:w0001']);
  });

  it('skips other pairs with the same meaning as distractors', () => {
    const pairs: KoEn[] = [
      { ko: '네', en: 'yes' },
      { ko: '예', en: 'yes' },
      { ko: '아니요', en: 'no' },
    ];
    const review = pairsReview({ ...exercise, pairs, refs: [] }, { missed: [0], tries: [] });
    expect(review.focusedRetry[0]?.options.map((o) => o.en)).toEqual(['yes', 'no']);
  });
});
