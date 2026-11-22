import { describe, expect, it } from 'vitest';
import { findRomanization, hasHangul, hasLatin, isCleanKorean, isNFC } from './text';

describe('isNFC', () => {
  it('accepts composed syllables', () => {
    expect(isNFC('한국어')).toBe(true);
  });
  it('rejects decomposed jamo sequences', () => {
    expect(isNFC('한국어'.normalize('NFD'))).toBe(false);
  });
});

describe('hasLatin / hasHangul', () => {
  it('detects scripts', () => {
    expect(hasLatin('학생 student')).toBe(true);
    expect(hasLatin('학생이에요.')).toBe(false);
    expect(hasLatin('café')).toBe(true);
    expect(hasHangul('ㄱ')).toBe(true);
    expect(hasHangul('hello')).toBe(false);
  });
});

describe('isCleanKorean', () => {
  it('accepts normal sentences', () => {
    expect(isCleanKorean('안녕하세요, 저는 학생이에요.')).toBe(true);
    expect(isCleanKorean('3시에 만나요!')).toBe(true);
    expect(isCleanKorean('네?')).toBe(true);
  });
  it('rejects Latin, brackets, slashes and emoji', () => {
    expect(isCleanKorean('학생 (student)')).toBe(false);
    expect(isCleanKorean('이에요/예요')).toBe(false);
    expect(isCleanKorean('좋아요 😀')).toBe(false);
    expect(isCleanKorean('hello')).toBe(false);
    expect(isCleanKorean('')).toBe(false);
  });
});

describe('findRomanization', () => {
  it('finds romanized Korean words', () => {
    expect(findRomanization('Say annyeonghaseyo to greet.')).toEqual(['annyeonghaseyo']);
    expect(findRomanization('Kamsahamnida means thank you')).toEqual(['Kamsahamnida']);
    expect(findRomanization('He is my chingu')).toEqual(['chingu']);
  });
  it('finds romanized endings', () => {
    expect(findRomanization('Add -yo to be polite')).toEqual(['-yo']);
    expect(findRomanization('the “-seyo” form')).toEqual(['-seyo']);
  });
  it('ignores ordinary English and Hangul', () => {
    expect(findRomanization('I am a student. Hangul chart. Say 안녕하세요.')).toEqual([]);
    expect(findRomanization('Use 이에요 after a consonant.')).toEqual([]);
    expect(findRomanization('mayo, yoga, Tokyo, sarong, hyungry')).toEqual([]);
  });
});
