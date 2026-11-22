import { describe, expect, it } from 'vitest';
import { normalizeAnswer, stripSpaces } from './normalize.ts';

describe('normalizeAnswer', () => {
  it('trims and collapses whitespace', () => {
    expect(normalizeAnswer('  저는   학생이에요  ')).toBe('저는 학생이에요');
    expect(normalizeAnswer('저는\t\n학생이에요')).toBe('저는 학생이에요');
  });

  it('strips trailing punctuation and quotes repeatedly', () => {
    expect(normalizeAnswer('학생이에요.')).toBe('학생이에요');
    expect(normalizeAnswer('뭐예요?!')).toBe('뭐예요');
    expect(normalizeAnswer('"학생이에요."')).toBe('"학생이에요');
    expect(normalizeAnswer('좋아요~ ')).toBe('좋아요');
    expect(normalizeAnswer('네…')).toBe('네');
    expect(normalizeAnswer("네, '")).toBe('네');
    expect(normalizeAnswer('학생이에요 .')).toBe('학생이에요');
  });

  it('strips fullwidth and CJK punctuation', () => {
    expect(normalizeAnswer('뭐예요？')).toBe('뭐예요');
    expect(normalizeAnswer('좋아요！～')).toBe('좋아요');
    expect(normalizeAnswer('네。')).toBe('네');
    expect(normalizeAnswer('네，')).toBe('네');
  });

  it('keeps punctuation inside the sentence', () => {
    expect(normalizeAnswer('네, 학생이에요.')).toBe('네, 학생이에요');
  });

  it('normalises to NFC', () => {
    const decomposed = '학생'.normalize('NFD');
    expect(decomposed).not.toBe('학생');
    expect(normalizeAnswer(decomposed)).toBe('학생');
  });

  it('turns punctuation-only input into an empty string', () => {
    expect(normalizeAnswer(' ?! ')).toBe('');
    expect(normalizeAnswer('')).toBe('');
  });
});

describe('stripSpaces', () => {
  it('removes every space', () => {
    expect(stripSpaces(' 저는 학생 이에요\t')).toBe('저는학생이에요');
  });
});
