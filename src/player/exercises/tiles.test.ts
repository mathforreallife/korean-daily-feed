import { describe, expect, it } from 'vitest';
import { checkTiles, initTiles, isPlaced, placeTile, placedTexts, returnTile } from './tiles.ts';

const ANSWER = ['안녕하세요', '저도', '학생이에요'];
const DISTRACTORS = ['안녕히', '저는', '학생예요'];

describe('initTiles', () => {
  it('puts every answer and distractor tile in the bank once', () => {
    const s = initTiles(ANSWER, DISTRACTORS, 'e06');
    expect(s.bank.slice().sort()).toEqual([...ANSWER, ...DISTRACTORS].sort());
    expect(s.placed).toEqual([]);
  });

  it('is the same for the same seed', () => {
    expect(initTiles(ANSWER, DISTRACTORS, 'e06')).toEqual(initTiles(ANSWER, DISTRACTORS, 'e06'));
  });

  it('does not leave the answer tiles in their correct order in the bank', () => {
    for (let i = 0; i < 200; i++) {
      const s = initTiles(ANSWER, DISTRACTORS, `seed${i}`);
      const pos = ANSWER.map((t) => s.bank.indexOf(t));
      const inOrder = pos.every((p, j) => j === 0 || p > (pos[j - 1] ?? -1));
      expect(inOrder).toBe(false);
    }
  });
});

describe('placing and returning tiles', () => {
  const start = { bank: ['저도', '학생예요', '안녕하세요', '저는', '학생이에요', '안녕히'], placed: [] };

  it('tap a bank tile to place it at the end of the answer area', () => {
    let s = placeTile(start, 2);
    s = placeTile(s, 0);
    expect(s.placed).toEqual([2, 0]);
    expect(placedTexts(s)).toEqual(['안녕하세요', '저도']);
    expect(isPlaced(s, 2)).toBe(true);
    expect(isPlaced(s, 1)).toBe(false);
  });

  it('does not place the same tile twice or an out-of-range tile', () => {
    const s = placeTile(start, 2);
    expect(placeTile(s, 2)).toBe(s);
    expect(placeTile(s, -1)).toBe(s);
    expect(placeTile(s, 99)).toBe(s);
  });

  it('tap a placed tile to return it; the others keep their order', () => {
    let s = placeTile(placeTile(placeTile(start, 2), 0), 4);
    s = returnTile(s, 1);
    expect(placedTexts(s)).toEqual(['안녕하세요', '학생이에요']);
    expect(isPlaced(s, 0)).toBe(false);
    expect(returnTile(s, 5)).toBe(s);
  });

  it('does not mutate the previous state', () => {
    const s1 = placeTile(start, 1);
    placeTile(s1, 3);
    expect(s1.placed).toEqual([1]);
    expect(start.placed).toEqual([]);
  });
});

describe('checkTiles', () => {
  const bank = ['저도', '학생예요', '안녕하세요', '저는', '학생이에요', '안녕히'];

  it('is correct only for the exact answer sequence', () => {
    expect(checkTiles({ bank, placed: [2, 0, 4] }, ANSWER)).toEqual({
      correct: true,
      answer: '안녕하세요 저도 학생이에요',
    });
  });

  it('is wrong for a wrong order, a look-alike, a subset or extra tiles', () => {
    expect(checkTiles({ bank, placed: [0, 2, 4] }, ANSWER).correct).toBe(false);
    expect(checkTiles({ bank, placed: [2, 3, 4] }, ANSWER).correct).toBe(false);
    expect(checkTiles({ bank, placed: [2, 4] }, ANSWER).correct).toBe(false);
    expect(checkTiles({ bank, placed: [2, 0, 4, 5] }, ANSWER).correct).toBe(false);
    expect(checkTiles({ bank, placed: [] }, ANSWER)).toEqual({ correct: false, answer: '' });
  });

  it('compares in NFC', () => {
    const nfd = '학생이에요'.normalize('NFD');
    expect(checkTiles({ bank: ['저도', nfd], placed: [0, 1] }, ['저도', '학생이에요']).correct).toBe(true);
  });
});
