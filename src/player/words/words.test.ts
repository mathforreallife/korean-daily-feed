import { describe, expect, it } from 'vitest';
import { createWordIndex, type WordEntry } from '../../lib/vocab/index.ts';
import { popoverPosition } from './position.ts';
import { addSaved, isSavedText, removeSaved, resolveWord, shortMeaning, textSegments, type SavedWord } from './resolve.ts';
import { SAVED_REVIEW_INSTRUCTION, savedWordReviews } from './review.ts';
import { seededOrder } from '../exercises/seededShuffle.ts';

const WORDS: WordEntry[] = [
  { id: 'w0050', hangul: '학생', english: 'student', pos: 'noun' },
  { id: 'w0051', hangul: '학교', english: 'school', pos: 'noun' },
  { id: 'w0052', hangul: '선생님', english: 'teacher (polite)', pos: 'noun' },
  { id: 'w0053', hangul: '가다', english: 'to go', pos: 'verb' },
  { id: 'w0054', hangul: '물', english: 'water', pos: 'noun' },
  { id: 'w0055', hangul: '잘 지내요', english: "I'm doing well", pos: 'expression' },
];
const index = createWordIndex(WORDS);

describe('resolveWord', () => {
  it('finds the dictionary form and meaning, ignoring particles, endings and punctuation', () => {
    expect(resolveWord('학생이에요.', index)).toEqual({ shown: '학생이에요', hangul: '학생', english: 'student', wordId: 'w0050' });
    expect(resolveWord('가요?', index)).toMatchObject({ shown: '가요', hangul: '가다', wordId: 'w0053' });
  });

  it('keeps the word as shown when it is not in the bank, or the bank is not loaded', () => {
    expect(resolveWord('지수예요', index)).toMatchObject({ shown: '지수예요', english: null, wordId: null });
    expect(resolveWord('학생이에요', null)).toEqual({ shown: '학생이에요', hangul: '학생이에요', english: null, wordId: null });
  });
});

describe('saved words', () => {
  const student = resolveWord('학생이에요', index);

  it('adds once by key, removes by key', () => {
    let list: SavedWord[] = addSaved([], student);
    list = addSaved(list, resolveWord('학생은', index));
    expect(list.map((w) => w.hangul)).toEqual(['학생']);
    expect(removeSaved(list, '학생')).toEqual([]);
  });

  it('recognises any form of a saved word', () => {
    const list = [student];
    expect(isSavedText(list, '학생', index)).toBe(true);
    expect(isSavedText(list, '학생은?', index)).toBe(true);
    expect(isSavedText(list, '학교', index)).toBe(false);
    expect(isSavedText([], '학생', index)).toBe(false);
  });
});

describe('shortMeaning', () => {
  it('cuts at the first bracket or semicolon', () => {
    expect(shortMeaning('hello (polite; fine with anyone)')).toBe('hello');
    expect(shortMeaning('to go; also to leave')).toBe('to go');
    expect(shortMeaning('water')).toBe('water');
    expect(shortMeaning('(just a note)')).toBe('(just a note)');
  });
});

describe('textSegments', () => {
  it('keeps every character and marks Korean words', () => {
    const text = '저는 학생이에요, Kevin! 3살';
    const segs = textSegments(text);
    expect(segs.map((s) => s.parts.map((p) => p.text).join('')).join('')).toBe(text);
    expect(segs.filter((s) => s.isWord).map((s) => s.text)).toEqual(['저는', '학생이에요', '살']);
  });

  it('splits the emphasised span inside its word', () => {
    const segs = textSegments('저는 학생이에요.', { start: 3, end: 5 });
    const word = segs.find((s) => s.text === '학생이에요');
    expect(word?.parts).toEqual([
      { text: '학생', em: true },
      { text: '이에요', em: false },
    ]);
    expect(segs.flatMap((s) => s.parts).filter((p) => p.em)).toHaveLength(1);
  });

  it('an emphasis over two words splits both', () => {
    const segs = textSegments('잘 지내요', { start: 0, end: 5 });
    expect(segs.flatMap((s) => s.parts).every((p) => p.em)).toBe(true);
  });
});

describe('savedWordReviews', () => {
  const saved = [resolveWord('학생이에요', index), resolveWord('지수', index), resolveWord('물을', index)];

  it('one listen_choose per saved word with a meaning; the word is option 0', () => {
    const ex = savedWordReviews(saved, WORDS, { listening: true });
    expect(ex.map((e) => [e.type, e.refs])).toEqual([
      ['listen_choose', ['word:w0050']],
      ['listen_choose', ['word:w0054']],
    ]);
    expect(ex.map((e) => e.id)).toEqual([expect.stringMatching(/^saved-1-[0-9a-z]+$/), expect.stringMatching(/^saved-2-[0-9a-z]+$/)]);
    const first = ex[0];
    if (first?.type !== 'listen_choose') throw new Error('type');
    expect(first.instruction).toBe(SAVED_REVIEW_INSTRUCTION);
    expect(first.audio_ko).toBe('학생');
    expect(first.answer).toBe(0);
    expect(first.options[0]).toEqual({ ko: '학생', en: 'student' });
    expect(first.options).toHaveLength(3);
    // Look-alikes first (학교 shares 학), meanings all different, short meanings.
    expect(first.options[1]?.ko).toBe('학교');
    expect(new Set(first.options.map((o) => o.en)).size).toBe(3);
    expect(first.options.some((o) => o.en.includes('('))).toBe(false);
  });

  it('a meaning match while listening is paused', () => {
    const ex = savedWordReviews(saved, WORDS, { listening: false });
    expect(ex.map((e) => e.type)).toEqual(['match_pairs', 'match_pairs']);
    const m = ex[0];
    if (m?.type !== 'match_pairs') throw new Error('type');
    expect(m.pairs[0]).toEqual({ ko: '학생', en: 'student' });
    expect(m.pairs).toHaveLength(3);
  });

  it('prefers the given words for the wrong options', () => {
    const ex = savedWordReviews([resolveWord('물', index)], WORDS, {
      listening: true,
      preferred: [{ ko: '커피', en: 'coffee' }, { ko: '차', en: 'tea' }],
    });
    const first = ex[0];
    if (first?.type !== 'listen_choose') throw new Error('type');
    expect(first.options.map((o) => o.ko)).toEqual(['물', '커피', '차']);
  });

  // Review player-ui #3: a word marked "I don't need this word" gets no review.
  it('leaves out excluded refs (words marked not needed)', () => {
    const ex = savedWordReviews(saved, WORDS, { listening: true, exclude: ['word:w0050'] });
    expect(ex.map((e) => e.refs)).toEqual([['word:w0054']]);
    expect(ex[0]?.id).toMatch(/^saved-1-/);
  });

  // Review player-ui #5: the right option must not sit in the same place in every lesson.
  it('ids (the shuffle seed) differ between lessons and words, and are stable within a lesson', () => {
    const a = savedWordReviews(saved, WORDS, { listening: true, seed: '2026-11-27-daily' });
    const b = savedWordReviews(saved, WORDS, { listening: true, seed: '2026-11-28-daily' });
    expect(savedWordReviews(saved, WORDS, { listening: true, seed: '2026-11-27-daily' })).toEqual(a);
    expect(a[0]?.id).not.toBe(b[0]?.id);
    expect(new Set(a.map((e) => e.id)).size).toBe(a.length);
    // Over many lessons the right meaning (option 0) lands in every position.
    const positions = new Set<number>();
    for (let day = 1; day <= 30; day++) {
      const first = savedWordReviews([saved[0]!], WORDS, { listening: true, seed: `2026-12-${day}` })[0]!;
      positions.add(seededOrder(3, first.id).indexOf(0));
    }
    expect(positions).toEqual(new Set([0, 1, 2]));
  });

  it('nothing to review without meanings or other words', () => {
    expect(savedWordReviews([resolveWord('지수', index)], WORDS, { listening: true })).toEqual([]);
    expect(savedWordReviews([resolveWord('물', index)], [WORDS[4]!], { listening: true })).toEqual([]);
  });
});

describe('popoverPosition', () => {
  const phone = { width: 390, height: 844 };

  it('goes under the word, centred and inside the 16px gutter', () => {
    const p = popoverPosition({ top: 200, bottom: 230, left: 100, right: 160 }, phone);
    expect(p).toEqual({ left: 16, width: 300, top: 238 });
    const right = popoverPosition({ top: 200, bottom: 230, left: 340, right: 380 }, phone);
    expect(right.left + right.width).toBeLessThanOrEqual(390 - 16);
  });

  it('goes above the word near the bottom of the screen', () => {
    const p = popoverPosition({ top: 760, bottom: 790, left: 100, right: 160 }, phone);
    expect(p.top).toBeUndefined();
    expect(p.bottom).toBe(844 - 760 + 8);
  });

  it('fits a narrow screen', () => {
    expect(popoverPosition({ top: 0, bottom: 20, left: 0, right: 10 }, { width: 300, height: 600 }).width).toBe(268);
  });

  it('uses the measured height: a tall card near the bottom goes above, never off screen (regression)', () => {
    // The card under a word at 430 in a 664px screen: 255px tall does not fit below (430 + 8 + 255 > 648).
    const anchor = { top: 400, bottom: 430, left: 100, right: 160 };
    const small = { width: 390, height: 664 };
    expect(popoverPosition(anchor, small, 200)).toMatchObject({ top: 438 });
    const tall = popoverPosition(anchor, small, 255);
    expect(tall.top).toBeUndefined();
    expect(tall.bottom).toBe(664 - 400 + 8);
  });

  it('keeps the iPhone safe areas free', () => {
    const anchor = { top: 380, bottom: 410, left: 100, right: 160 };
    const p = popoverPosition(anchor, { width: 390, height: 664, insetBottom: 34 }, 220);
    // 410 + 8 + 220 = 638 > 664 - 16 - 34 = 614: above instead.
    expect(p.top).toBeUndefined();
    expect(p.bottom).toBe(664 - 380 + 8);
  });

  it('with no room above or below, the whole card stays on screen', () => {
    const p = popoverPosition({ top: 250, bottom: 280, left: 100, right: 160 }, { width: 390, height: 500, insetTop: 20 }, 300);
    expect(p.top).toBe(500 - 16 - 300);
    expect(p.top! + 300).toBeLessThanOrEqual(500 - 16);
    const huge = popoverPosition({ top: 250, bottom: 280, left: 100, right: 160 }, { width: 390, height: 500, insetTop: 20 }, 600);
    expect(huge.top).toBe(36);
  });
});
