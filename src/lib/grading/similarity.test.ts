import { describe, expect, it } from 'vitest';
import {
  SPEECH_PASS,
  gradeSpeech,
  jamoSimilarity,
  levenshtein,
  toJamoSequence,
  type SyllableDiff,
} from './similarity.ts';

const render = (diff: SyllableDiff[]) => diff.map((d) => `${d.text}:${d.status}`);

describe('toJamoSequence', () => {
  it('decomposes syllables into compatibility jamo', () => {
    expect(toJamoSequence('학생')).toEqual(['ㅎ', 'ㅏ', 'ㄱ', 'ㅅ', 'ㅐ', 'ㅇ']);
    expect(toJamoSequence('가')).toEqual(['ㄱ', 'ㅏ']);
  });

  it('keeps compound vowels and finals as single jamo', () => {
    expect(toJamoSequence('과')).toEqual(['ㄱ', 'ㅘ']);
    expect(toJamoSequence('닭')).toEqual(['ㄷ', 'ㅏ', 'ㄺ']);
    expect(toJamoSequence('없')).toEqual(['ㅇ', 'ㅓ', 'ㅄ']);
    expect(toJamoSequence('의')).toEqual(['ㅇ', 'ㅢ']);
  });

  it('covers the ends of the syllable block', () => {
    expect(toJamoSequence('가')).toEqual(['ㄱ', 'ㅏ']);
    expect(toJamoSequence('힣')).toEqual(['ㅎ', 'ㅣ', 'ㅎ']);
  });

  it('drops spaces and punctuation, keeps other characters', () => {
    expect(toJamoSequence(' 네, 요! ')).toEqual(['ㄴ', 'ㅔ', 'ㅇ', 'ㅛ']);
    expect(toJamoSequence('3시')).toEqual(['3', 'ㅅ', 'ㅣ']);
    expect(toJamoSequence('ㅋㅋ')).toEqual(['ㅋ', 'ㅋ']);
  });

  it('handles NFD input', () => {
    expect(toJamoSequence('학'.normalize('NFD'))).toEqual(['ㅎ', 'ㅏ', 'ㄱ']);
  });

  it('returns an empty sequence for empty input', () => {
    expect(toJamoSequence('')).toEqual([]);
    expect(toJamoSequence(' .?')).toEqual([]);
  });
});

describe('levenshtein', () => {
  it('counts edits', () => {
    expect(levenshtein([], [])).toBe(0);
    expect(levenshtein(['a'], [])).toBe(1);
    expect(levenshtein([], ['a', 'b'])).toBe(2);
    expect(levenshtein([...'kitten'], [...'sitting'])).toBe(3);
    expect(levenshtein([...'abc'], [...'abc'])).toBe(0);
    expect(levenshtein([...'abc'], [...'acb'])).toBe(2);
  });
});

describe('jamoSimilarity', () => {
  it('is 1 for identical text, ignoring spaces and punctuation', () => {
    expect(jamoSimilarity('저는 학생이에요.', '저는 학생이에요')).toBe(1);
    expect(jamoSimilarity('저는 학생이에요', '저는학생이에요')).toBe(1);
    expect(jamoSimilarity('뭐예요?', '뭐 예요')).toBe(1);
  });

  it('is high for one wrong jamo', () => {
    expect(jamoSimilarity('학생', '학셍')).toBeCloseTo(5 / 6);
    expect(jamoSimilarity('학생', '학셍')).toBeGreaterThanOrEqual(SPEECH_PASS);
  });

  it('drops for a missing syllable', () => {
    // 저는학생이에요 has 17 jamo; dropping 이 removes 2.
    expect(jamoSimilarity('저는 학생이에요', '저는 학생에요')).toBeCloseTo(15 / 17);
    expect(jamoSimilarity('가방', '가')).toBeCloseTo(2 / 5);
  });

  it('is low for totally different text', () => {
    expect(jamoSimilarity('학생', '우유')).toBe(0);
    expect(jamoSimilarity('안녕하세요', '감사합니다')).toBeLessThan(0.5);
  });

  it('handles empty inputs', () => {
    expect(jamoSimilarity('', '')).toBe(1);
    expect(jamoSimilarity('.', ' ')).toBe(1);
    expect(jamoSimilarity('학생', '')).toBe(0);
    expect(jamoSimilarity('', '학생')).toBe(0);
  });

  it('is symmetric', () => {
    expect(jamoSimilarity('가요', '가세요')).toBe(jamoSimilarity('가세요', '가요'));
  });
});

describe('gradeSpeech', () => {
  it('passes identical speech, ignoring spaces and final punctuation', () => {
    const r = gradeSpeech('저는학생이에요', ['저는 학생이에요.']);
    expect(r.pass).toBe(true);
    expect(r.similarity).toBe(1);
    expect(r.best).toBe('저는 학생이에요.');
    expect(r.diff.every((d) => d.status === 'ok')).toBe(true);
    expect(r.diff.map((d) => d.text).join('')).toBe('저는 학생이에요.');
  });

  it('passes one wrong jamo', () => {
    const r = gradeSpeech('학셍', ['학생']);
    expect(r.pass).toBe(true);
    expect(render(r.diff)).toEqual(['학:ok', '생:wrong']);
  });

  it('passes exactly at the 0.8 threshold and fails just below', () => {
    expect(SPEECH_PASS).toBe(0.8);
    // 가방 = ㄱㅏㅂㅏㅇ (5 jamo), one changed → 0.8.
    const atLine = gradeSpeech('가밤', ['가방']);
    expect(atLine.similarity).toBe(0.8);
    expect(atLine.pass).toBe(true);
    // 아니 = ㅇㅏㄴㅣ (4 jamo), one changed → 0.75.
    const below = gradeSpeech('아미', ['아니']);
    expect(below.similarity).toBe(0.75);
    expect(below.pass).toBe(false);
  });

  it('fails totally different speech', () => {
    const r = gradeSpeech('우유', ['학생']);
    expect(r.pass).toBe(false);
    expect(r.similarity).toBe(0);
    expect(render(r.diff)).toEqual(['학:wrong', '생:wrong']);
  });

  it('marks a missing syllable', () => {
    const r = gradeSpeech('저는 학생에요', ['저는 학생이에요.']);
    expect(render(r.diff)).toEqual([
      '저:ok',
      '는:ok',
      ' :ok',
      '학:ok',
      '생:ok',
      '이:missing',
      '에:ok',
      '요:ok',
      '.:ok',
    ]);
  });

  it('marks extra syllables', () => {
    const r = gradeSpeech('네네요', ['네요']);
    expect(r.diff.filter((d) => d.status === 'extra')).toHaveLength(1);
    expect(r.diff.filter((d) => d.status === 'ok').map((d) => d.text).join('')).toBe('네요');
    expect(render(gradeSpeech('학생이요', ['학생']).diff)).toEqual([
      '학:ok',
      '생:ok',
      '이:extra',
      '요:extra',
    ]);
  });

  it('diffs 저는 학생이에요 against 저는 학생예요', () => {
    const r = gradeSpeech('저는 학생예요', ['저는 학생이에요']);
    expect(r.similarity).toBeCloseTo(14 / 17);
    expect(r.pass).toBe(true);
    expect(render(r.diff)).toEqual([
      '저:ok',
      '는:ok',
      ' :ok',
      '학:ok',
      '생:ok',
      '이:missing',
      '에:wrong',
      '요:ok',
    ]);
  });

  it('picks the closest expected answer', () => {
    const r = gradeSpeech('전 학생이에요', ['저는 학생이에요', '전 학생이에요']);
    expect(r.best).toBe('전 학생이에요');
    expect(r.similarity).toBe(1);
  });

  it('keeps the first answer on a tie', () => {
    const r = gradeSpeech('우유', ['학생', '가방']);
    expect(r.best).toBe('학생');
  });

  it('never passes when nothing was heard', () => {
    const r = gradeSpeech('', ['학생']);
    expect(r.pass).toBe(false);
    expect(r.similarity).toBe(0);
    expect(render(r.diff)).toEqual(['학:missing', '생:missing']);
    expect(gradeSpeech(' ?', ['학생']).pass).toBe(false);
  });

  it('handles no expected answers', () => {
    expect(gradeSpeech('학생', [])).toEqual({ pass: false, similarity: 0, best: '', diff: [] });
  });

  it('accepts NFD speech output', () => {
    expect(gradeSpeech('학생'.normalize('NFD'), ['학생']).similarity).toBe(1);
  });
});
