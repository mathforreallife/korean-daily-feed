import { describe, expect, it } from 'vitest';
import { koreanWords, tokenizeKorean } from './tokenize.ts';

const shape = (text: string) => tokenizeKorean(text).map((t) => [t.text, t.isWord]);

describe('tokenizeKorean', () => {
  it('splits a sentence into words, spaces and punctuation', () => {
    expect(shape('저는 학생이에요.')).toEqual([
      ['저는', true],
      [' ', false],
      ['학생이에요', true],
      ['.', false],
    ]);
  });

  it('keeps offsets that slice back to each token and cover the whole text', () => {
    const text = '“안녕하세요!” 3,000원이에요?';
    const tokens = tokenizeKorean(text);
    for (const t of tokens) expect(text.slice(t.start, t.end)).toBe(t.text);
    expect(tokens.map((t) => t.text).join('')).toBe(text);
    expect(tokens[0]!.start).toBe(0);
    expect(tokens.at(-1)!.end).toBe(text.length);
  });

  it('treats digits, Latin runs and lone jamo as non-words', () => {
    expect(shape('3,000원')).toEqual([
      ['3,000', false],
      ['원', true],
    ]);
    expect(shape("My name is 지수")).toEqual([
      ['My', false],
      [' ', false],
      ['name', false],
      [' ', false],
      ['is', false],
      [' ', false],
      ['지수', true],
    ]);
    expect(shape('-(으)ㄹ 거예요')).toEqual([
      ['-(', false],
      ['으', true],
      [')ㄹ', false],
      [' ', false],
      ['거예요', true],
    ]);
  });

  it('keeps decomposed (NFD) syllables in one word', () => {
    const nfd = '학생'.normalize('NFD');
    expect(tokenizeKorean(`${nfd}이에요`)).toEqual([{ text: `${nfd}이에요`, start: 0, end: nfd.length + 3, isWord: true }]);
  });

  it('returns nothing for an empty string', () => {
    expect(tokenizeKorean('')).toEqual([]);
  });

  it('koreanWords lists only the words', () => {
    expect(koreanWords('이름이 뭐예요? Use 예요 after a vowel.')).toEqual(['이름이', '뭐예요', '예요']);
  });
});
