import { describe, expect, it } from 'vitest';
import type { KoEn } from '../../lib/lesson/types.ts';
import { initPairs, isComplete, pairsReducer, type PairsAction, type PairsState } from './pairs.ts';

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
