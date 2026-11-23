import { describe, expect, it } from 'vitest';
import { findWordSpan, splitAtBlank, splitBySpan } from './textParts.ts';

function highlighted(sentence: string, word: string): string | null {
  const span = findWordSpan(sentence, word);
  return span ? sentence.slice(span.start, span.end) : null;
}

describe('findWordSpan', () => {
  it('finds the exact word, without its particle or ending', () => {
    expect(highlighted('저는 학생이에요.', '학생')).toBe('학생');
    expect(findWordSpan('저는 학생이에요.', '학생')).toEqual({ start: 3, end: 5 });
  });

  it('prefers a match at the start of a word', () => {
    // 가 appears inside 제가 first; the verb 가요 starts a word.
    expect(findWordSpan('제가 가요.', '가요')).toEqual({ start: 3, end: 5 });
    expect(findWordSpan('제가 가요.', '가다')).toEqual({ start: 3, end: 5 });
  });

  it('falls back to a match inside a word', () => {
    expect(highlighted('한국어를 공부해요.', '국어')).toBe('국어');
  });

  it('finds dictionary-form verbs by their stem and highlights the conjugated word', () => {
    expect(highlighted('밥을 먹어요.', '먹다')).toBe('먹어요');
    expect(highlighted('물을 마셔요.', '마시다')).toBe('마셔요');
    expect(highlighted('저는 한국어를 공부해요.', '공부하다')).toBe('공부해요');
    expect(highlighted('학교에 가요?', '가다')).toBe('가요');
  });

  it('returns null when the word is not there', () => {
    expect(findWordSpan('저는 학생이에요.', '학교')).toBeNull();
    expect(findWordSpan('저는 학생이에요.', '')).toBeNull();
    expect(findWordSpan('네, 해요.', '하다')).toBeNull();
  });

  it('normalises to NFC', () => {
    const nfd = '학생'.normalize('NFD');
    expect(findWordSpan('저는 학생이에요.', nfd)).toEqual({ start: 3, end: 5 });
  });
});

describe('splitBySpan', () => {
  it('splits around the span', () => {
    expect(splitBySpan('저는 학생이에요.', { start: 3, end: 5 })).toEqual(['저는 ', '학생', '이에요.']);
  });
  it('returns the whole text when there is no span', () => {
    expect(splitBySpan('저는 학생이에요.', null)).toEqual(['저는 학생이에요.', '', '']);
  });
});

describe('splitAtBlank', () => {
  it('splits at ___', () => {
    expect(splitAtBlank('저는 학생___.')).toEqual({ before: '저는 학생', after: '.', hasBlank: true });
    expect(splitAtBlank('___ 학생이에요.')).toEqual({ before: '', after: ' 학생이에요.', hasBlank: true });
  });
  it('accepts a longer run of underscores', () => {
    expect(splitAtBlank('물___ 마셔요.')).toEqual({ before: '물', after: ' 마셔요.', hasBlank: true });
    expect(splitAtBlank('물_____ 마셔요.')).toEqual({ before: '물', after: ' 마셔요.', hasBlank: true });
  });
  it('reports a missing blank', () => {
    expect(splitAtBlank('저는 학생이에요.')).toEqual({ before: '저는 학생이에요.', after: '', hasBlank: false });
  });
});
