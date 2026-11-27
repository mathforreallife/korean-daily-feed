import { describe, expect, it } from 'vitest';
import { createWordIndex, matchWord, type WordEntry } from './lookup.ts';
import { endingNeeds, splitParticles } from './endings.ts';

const entry = (id: string, hangul: string, pos: string): WordEntry => ({ id, hangul, english: hangul, pos });
const index = createWordIndex([
  entry('w1', '커피', 'noun'),
  entry('w2', '가다', 'verb'),
  entry('w3', '먹다', 'verb'),
  entry('w4', '크다', 'adjective'),
  entry('w5', '살다', 'verb'),
  entry('w6', '하다', 'verb'),
  entry('w7', '이거', 'pronoun'),
  entry('w8', '저', 'pronoun'),
  entry('w9', '숙제', 'noun'),
  entry('w10', '아니다', 'verb'),
  entry('w11', '주세요', 'expression'),
  entry('w12', '학교', 'noun'),
]);

/** The grammar ids each ending of a word needs ([] = no grammar point teaches it). */
const needs = (word: string, next = '') => {
  const m = matchWord(index, word);
  if (!m) throw new Error(`no reading for ${word}`);
  return endingNeeds(m, word, next, index).map((n) => n.ids);
};

describe('endingNeeds', () => {
  it('leaves the 요 form, the copula, the dictionary form and the formal form free', () => {
    for (const w of ['가요', '먹어요', '커피예요', '커피요', '가다', '갑니다', '먹습니다', '주세요', '커피', '해요']) {
      expect(needs(w)).toEqual([]);
    }
  });

  it('maps particles to their grammar points', () => {
    expect(needs('커피를')).toEqual([['g029', 'g030']]);
    expect(needs('커피는')).toEqual([['g007']]);
    expect(needs('커피가')).toEqual([['g008', 'g009', 'g019', 'g020', 'g030']]);
    expect(needs('커피도')).toEqual([['g010']]);
    expect(needs('학교에서도')).toEqual([['g034', 'g040'], ['g010']]);
    expect(needs('커피랑')).toEqual([['g004', 'g035']]);
    // A particle no grammar point teaches.
    expect(needs('커피만')).toEqual([[]]);
  });

  it('maps verb endings to their grammar points', () => {
    expect(needs('가서')).toEqual([['g055']]);
    expect(needs('먹어서')).toEqual([['g055']]);
    expect(needs('가면')).toEqual([['g072']]);
    expect(needs('먹으면')).toEqual([['g072']]);
    expect(needs('크니까')).toEqual([['g069']]);
    expect(needs('먹지만')).toEqual([['g067']]);
    expect(needs('갈까요')).toEqual([['g049']]);
    expect(needs('가세요')).toEqual([['g056']]);
    expect(needs('먹을게요')).toEqual([['g073']]);
    expect(needs('먹으러')).toEqual([['g045']]);
    expect(needs('먹어야')).toEqual([['g066']]);
    // Endings no grammar point teaches yet.
    expect(needs('크겠어요')).toEqual([[]]);
    expect(needs('가네요')).toEqual([[]]);
  });

  it('reads endings that hide in the stem form (큰, 갈, 해, 가)', () => {
    expect(needs('큰')).toEqual([['g028', 'g070']]);
    expect(needs('갈', '거예요')).toEqual([['g047', 'g064']]);
    expect(needs('살', '수')).toEqual([['g053']]);
    expect(needs('해')).toEqual([['g059']]);
    expect(needs('가')).toEqual([['g059']]);
    expect(needs('먹어', '주세요')).toEqual([['g057']]);
    // Other forms of 주다 / 보다 after it: 가 줘요, 먹어 봐요, 먹어 봤어요.
    expect(needs('가', '줘요')).toEqual([['g057']]);
    expect(needs('먹어', '봐요')).toEqual([['g071']]);
    expect(needs('먹어', '봤어요')).toEqual([['g071']]);
  });

  it('lets the next word decide -고 and -지', () => {
    expect(needs('가고', '싶어요')).toEqual([['g044']]);
    expect(needs('먹고', '있어요')).toEqual([['g065']]);
    expect(needs('먹고', '가요')).toEqual([['g054']]);
    expect(needs('가지', '마세요')).toEqual([['g058']]);
    expect(needs('가지', '않아요')).toEqual([['g074']]);
  });

  it('checks the ending after the past 았/었 (the past itself is checked elsewhere)', () => {
    expect(needs('먹었어요')).toEqual([]);
    expect(needs('갔어요')).toEqual([]);
    expect(needs('먹었고', '가요')).toEqual([['g054']]);
    expect(needs('먹었지만')).toEqual([['g067']]);
  });

  it('tells the casual copula 아니야 (g060) from 가야 (g066)', () => {
    expect(needs('아니야')).toEqual([['g060']]);
    expect(needs('가야')).toEqual([['g066']]);
  });

  it('reads the particle inside a contraction', () => {
    expect(needs('이게')).toEqual([['g008', 'g009', 'g019', 'g020', 'g030']]);
    expect(needs('이건')).toEqual([['g007']]);
    expect(needs('이걸')).toEqual([['g029', 'g030']]);
    expect(needs('전')).toEqual([['g007']]);
  });

  it("reads a compound's second half", () => {
    expect(needs('숙제해서')).toEqual([['g055']]);
    expect(needs('숙제해요')).toEqual([]);
  });
});

describe('splitParticles', () => {
  it('takes the fewest pieces', () => {
    expect(splitParticles('이에요')).toEqual(['이에요']);
    expect(splitParticles('에서도')).toEqual(['에서도']);
    expect(splitParticles('한테는')).toEqual(['한테', '는']);
    expect(splitParticles('ㅋ')).toBeNull();
  });
});
