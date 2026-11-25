import { describe, expect, it } from 'vitest';
import {
  breakdownSentence,
  createWordIndex,
  irregularForms,
  lookupWord,
  matchPhrase,
  matchWord,
  splitNumber,
  stemForms,
  type WordEntry,
} from './index.ts';

const w = (id: string, hangul: string, pos: string, english = hangul): WordEntry => ({ id, hangul, english, pos });

const WORDS: WordEntry[] = [
  w('w01', '일', 'noun', 'work'),
  w('w02', '덥다', 'adjective'),
  w('w03', '듣다', 'verb'),
  w('w04', '살다', 'verb'),
  w('w05', '모르다', 'verb'),
  w('w06', '그렇다', 'adjective'),
  w('w07', '돕다', 'verb'),
  w('w08', '하다', 'verb'),
  w('w09', '숙제', 'noun'),
  w('w10', '점심', 'noun'),
  w('w11', '시간', 'noun'),
  w('w12', '감사합니다', 'expression'),
  w('w13', '반가워요', 'expression'),
  w('w14', '일', 'number', 'one'),
  w('w15', '오', 'number'),
  w('w16', '천', 'number'),
  w('w17', '원', 'counter'),
  w('w18', '크다', 'adjective'),
  w('w19', '열', 'number'),
  w('w20', '주세요', 'expression'),
  w('w21', '가다', 'verb'),
  w('w22', '학생', 'noun'),
  w('w23', '안녕히 가세요', 'expression'),
  w('w24', '다음 주', 'expression'),
  w('w25', '사', 'number', 'four'),
  { ...w('w26', '뜨겁다', 'adjective'), polite_form: '뜨거워요' },
  w('w27', '한', 'number', 'one (short)'),
  w('w28', '공부하다', 'verb'),
];
const index = createWordIndex(WORDS);
const hit = (t: string) => matchWord(index, t)?.entry.hangul ?? null;

describe('irregular stems', () => {
  it.each([
    ['더워요', '덥다'],
    ['더웠어요', '덥다'],
    ['더우세요', '덥다'],
    ['들어요', '듣다'],
    ['들었어요', '듣다'],
    ['들으세요', '듣다'],
    ['사세요', '살다'],
    ['삽니다', '살다'],
    ['살아요', '살다'],
    ['몰라요', '모르다'],
    ['몰랐어요', '모르다'],
    ['그래요', '그렇다'],
    ['그랬어요', '그렇다'],
    ['그런', '그렇다'],
    ['도와요', '돕다'],
    ['뜨거워요', '뜨겁다'],
    ['뜨거웠어요', '뜨겁다'],
    ['큰', '크다'],
    ['커요', '크다'],
    ['갈', '가다'],
    ['가고', '가다'],
    ['가세요', '가다'],
    ['갔어요', '가다'],
    ['가야', '가다'],
    ['가러', '가다'],
  ])('%s → %s', (token, word) => {
    expect(hit(token)).toBe(word);
  });

  it('never takes a stem form that needs an ending for a whole word', () => {
    // 들 (듣다 before a vowel), 그러 (그렇다), 갔 (past) and 더우 are not words alone.
    for (const t of ['들', '그러', '갔', '더우', '삽']) expect(hit(t), t).toBeNull();
  });

  it('lists irregular forms', () => {
    expect(irregularForms('덥')).toEqual(expect.arrayContaining(['더워', '더웠', '더우']));
    expect(irregularForms('모르')).toEqual(expect.arrayContaining(['몰라', '몰랐']));
    expect(irregularForms('먹')).toEqual([]);
    expect(stemForms('크')).toEqual(expect.arrayContaining(['커', '컸', '큰', '클']));
  });
});

describe('expressions, compounds and nouns', () => {
  it('gives a conjugated expression its stem', () => {
    expect(hit('감사하세요')).toBe('감사합니다');
    expect(hit('감사했어요')).toBe('감사합니다');
    expect(hit('반가웠어요')).toBe('반가워요');
    expect(hit('주셨어요')).toBe('주세요');
  });

  it('reads noun + 하다 and noun + noun', () => {
    expect(matchWord(index, '숙제해요')).toMatchObject({ entry: { hangul: '숙제' }, base: '숙제' });
    expect(hit('숙제해야')).toBe('숙제');
    expect(hit('점심시간이')).toBe('점심');
    expect(hit('공부')).toBe('공부하다');
  });

  it('strips up to three particles, trying every way', () => {
    expect(hit('학생이에요')).toBe('학생');
    expect(hit('학생도요')).toBe('학생');
    expect(hit('학생이었어요')).toBe('학생');
    expect(hit('학생한테서')).toBe('학생');
    expect(hit('학생가')).toBe('학생'); // a wrong particle still reads as the word
  });

  it('returns null for unknown words and non-Korean text', () => {
    expect(matchWord(index, '컴퓨터')).toBeNull();
    expect(matchWord(index, 'hello')).toBeNull();
    expect(matchWord(index, '...')).toBeNull();
  });
});

describe('lookupWord', () => {
  it('takes (index, word) and the older (word, index)', () => {
    expect(lookupWord(index, '더워요')?.id).toBe('w02');
    expect(lookupWord('더워요', index)?.id).toBe('w02');
  });

  it('falls back to a known prefix, unlike matchWord', () => {
    expect(matchWord(index, '학생증')).toBeNull();
    expect(lookupWord(index, '학생증')?.hangul).toBe('학생');
  });
});

describe('numbers', () => {
  it('splits compound numbers into number words, even when a noun shares the spelling', () => {
    expect(splitNumber(index, '오천')?.map((e) => e.hangul)).toEqual(['오', '천']);
    expect(splitNumber(index, '일오')?.map((e) => e.id)).toEqual(['w14', 'w15']);
    expect(splitNumber(index, '열한')?.map((e) => e.hangul)).toEqual(['열', '한']);
  });

  it('allows a counter and a particle after the number', () => {
    expect(splitNumber(index, '오천원이에요')?.map((e) => e.hangul)).toEqual(['오', '천', '원']);
  });

  it('rejects anything that is not all number words', () => {
    expect(splitNumber(index, '오')).toBeNull(); // a single word is an exact match, not a compound
    expect(splitNumber(index, '오학생')).toBeNull();
    expect(splitNumber(index, '사과')).toBeNull();
  });
});

describe('phrases', () => {
  it('matches multi-word entries, conjugated or with a particle on the last word', () => {
    expect(matchPhrase(index, ['안녕히', '가세요'], 0)?.entry.id).toBe('w23');
    expect(matchPhrase(index, ['다음', '주에'], 0)?.entry.id).toBe('w24');
    expect(matchPhrase(index, ['다음', '학생'], 0)).toBeNull();
  });

  it('breaks a sentence down with phrases first', () => {
    expect(breakdownSentence('안녕히 가세요. 학생이에요?', index).map((r) => [r.text, r.word?.id ?? null])).toEqual([
      ['안녕히 가세요', 'w23'],
      ['학생이에요', 'w22'],
    ]);
  });
});

describe('contractions and short numbers (regression: 이게, 스무 were unknown)', () => {
  const idx = createWordIndex([
    w('p1', '이거', 'pronoun', 'this'),
    w('p2', '그거', 'pronoun', 'that'),
    w('p3', '저거', 'pronoun', 'that over there'),
    w('p4', '저', 'pronoun', 'I'),
    w('p5', '누구', 'pronoun', 'who'),
    w('p6', '스물', 'number', 'twenty'),
    w('p7', '살', 'counter', 'years old'),
    w('p8', '둘', 'number', 'two'),
  ]);
  const read = (t: string) => matchWord(idx, t)?.entry.hangul ?? null;

  it.each([
    ['이게', '이거'],
    ['이건', '이거'],
    ['이걸', '이거'],
    ['그게', '그거'],
    ['저건요', '저거'],
    ['전', '저'],
    ['누가', '누구'],
    ['스무', '스물'],
  ])('%s → %s', (form, base) => {
    expect(read(form)).toBe(base);
  });

  it('a short number with its counter written on', () => {
    expect(splitNumber(idx, '스무살')?.map((e) => e.hangul)).toEqual(['스물', '살']);
  });

  it('only when the full word is in the index', () => {
    const small = createWordIndex([w('p1', '이거', 'pronoun')]);
    expect(matchWord(small, '그게')).toBeNull();
    expect(matchWord(small, '스무')).toBeNull();
  });
});
