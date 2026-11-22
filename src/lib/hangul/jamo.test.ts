import { describe, expect, it } from 'vitest';
import {
  CHO,
  COMPOUND_FINALS,
  COMPOUND_VOWELS,
  JONG,
  JUNG,
  combineFinals,
  combineVowels,
  composeSyllable,
  decomposeSyllable,
  isConsonant,
  isJamo,
  isSyllable,
  isVowel,
  splitCompoundFinal,
  splitCompoundVowel,
  toJamo,
} from './jamo.ts';

describe('tables', () => {
  it('have the Unicode sizes', () => {
    expect(CHO).toHaveLength(19);
    expect(JUNG).toHaveLength(21);
    expect(JONG).toHaveLength(28);
    expect(JONG[0]).toBe('');
  });
  it('list every compound', () => {
    expect(Object.keys(COMPOUND_VOWELS).sort()).toEqual(['ㅘ', 'ㅙ', 'ㅚ', 'ㅝ', 'ㅞ', 'ㅟ', 'ㅢ'].sort());
    expect(Object.keys(COMPOUND_FINALS).sort()).toEqual(
      ['ㄳ', 'ㄵ', 'ㄶ', 'ㄺ', 'ㄻ', 'ㄼ', 'ㄽ', 'ㄾ', 'ㄿ', 'ㅀ', 'ㅄ'].sort(),
    );
    for (const f of Object.keys(COMPOUND_FINALS)) expect(JONG).toContain(f);
    for (const v of Object.keys(COMPOUND_VOWELS)) expect(JUNG).toContain(v);
  });
});

describe('composeSyllable / decomposeSyllable', () => {
  it('builds syllables', () => {
    expect(composeSyllable('ㄱ', 'ㅏ')).toBe('가');
    expect(composeSyllable('ㅎ', 'ㅏ', 'ㄴ')).toBe('한');
    expect(composeSyllable('ㄷ', 'ㅏ', 'ㄺ')).toBe('닭');
    expect(composeSyllable('ㅎ', 'ㅣ', 'ㅎ')).toBe('힣');
    expect(composeSyllable('ㅇ', 'ㅢ')).toBe('의');
  });
  it('rejects jamo in the wrong slot', () => {
    expect(() => composeSyllable('ㅏ', 'ㅏ')).toThrow(RangeError);
    expect(() => composeSyllable('ㄱ', 'ㄱ')).toThrow(RangeError);
    expect(() => composeSyllable('ㄱ', 'ㅏ', 'ㄸ')).toThrow(RangeError);
    expect(() => composeSyllable('ㄳ', 'ㅏ')).toThrow(RangeError);
  });
  it('splits syllables', () => {
    expect(decomposeSyllable('닭')).toEqual({ cho: 'ㄷ', jung: 'ㅏ', jong: 'ㄺ' });
    expect(decomposeSyllable('가')).toEqual({ cho: 'ㄱ', jung: 'ㅏ', jong: '' });
    expect(decomposeSyllable('힣')).toEqual({ cho: 'ㅎ', jung: 'ㅣ', jong: 'ㅎ' });
    expect(decomposeSyllable('a')).toBeNull();
    expect(decomposeSyllable('ㄱ')).toBeNull();
    expect(decomposeSyllable('가나')).toBeNull();
  });
  it('round-trips every syllable', () => {
    for (let c = 0xac00; c <= 0xd7a3; c++) {
      const ch = String.fromCharCode(c);
      const p = decomposeSyllable(ch);
      expect(p).not.toBeNull();
      if (p) expect(composeSyllable(p.cho, p.jung, p.jong)).toBe(ch);
    }
  });
});

describe('classifiers', () => {
  it('tells syllables, consonants and vowels apart', () => {
    expect(isSyllable('한')).toBe(true);
    expect(isSyllable('ㅎ')).toBe(false);
    expect(isSyllable('a')).toBe(false);
    expect(isConsonant('ㄱ')).toBe(true);
    expect(isConsonant('ㅎ')).toBe(true);
    expect(isConsonant('ㄳ')).toBe(true);
    expect(isConsonant('ㅏ')).toBe(false);
    expect(isVowel('ㅏ')).toBe(true);
    expect(isVowel('ㅣ')).toBe(true);
    expect(isVowel('ㅘ')).toBe(true);
    expect(isVowel('ㄱ')).toBe(false);
    expect(isVowel('가')).toBe(false);
    expect(isJamo('ㄱ')).toBe(true);
    expect(isJamo(' ')).toBe(false);
    for (const c of CHO) expect(isConsonant(c)).toBe(true);
    for (const v of JUNG) expect(isVowel(v)).toBe(true);
  });
});

describe('compound helpers', () => {
  it('combine and split', () => {
    expect(combineVowels('ㅗ', 'ㅏ')).toBe('ㅘ');
    expect(combineVowels('ㅡ', 'ㅣ')).toBe('ㅢ');
    expect(combineVowels('ㅏ', 'ㅗ')).toBeNull();
    expect(combineFinals('ㄹ', 'ㄱ')).toBe('ㄺ');
    expect(combineFinals('ㅂ', 'ㅅ')).toBe('ㅄ');
    expect(combineFinals('ㄱ', 'ㄱ')).toBeNull();
    expect(splitCompoundVowel('ㅙ')).toEqual(['ㅗ', 'ㅐ']);
    expect(splitCompoundVowel('ㅏ')).toEqual(['ㅏ']);
    expect(splitCompoundFinal('ㄶ')).toEqual(['ㄴ', 'ㅎ']);
    expect(splitCompoundFinal('ㄲ')).toEqual(['ㄲ']);
    for (const [c, [a, b]] of Object.entries(COMPOUND_VOWELS)) expect(combineVowels(a, b)).toBe(c);
    for (const [c, [a, b]] of Object.entries(COMPOUND_FINALS)) expect(combineFinals(a, b)).toBe(c);
  });
});

describe('toJamo', () => {
  it('decomposes syllables and passes other characters through', () => {
    expect(toJamo('닭이에요!')).toEqual(['ㄷ', 'ㅏ', 'ㄺ', 'ㅇ', 'ㅣ', 'ㅇ', 'ㅔ', 'ㅇ', 'ㅛ', '!']);
    expect(toJamo('안녕 a')).toEqual(['ㅇ', 'ㅏ', 'ㄴ', 'ㄴ', 'ㅕ', 'ㅇ', ' ', 'a']);
    expect(toJamo('')).toEqual([]);
  });
  it('splits compounds on request', () => {
    expect(toJamo('괜찮아')).toEqual(['ㄱ', 'ㅙ', 'ㄴ', 'ㅊ', 'ㅏ', 'ㄶ', 'ㅇ', 'ㅏ']);
    expect(toJamo('괜찮아', { splitCompounds: true })).toEqual(
      ['ㄱ', 'ㅗ', 'ㅐ', 'ㄴ', 'ㅊ', 'ㅏ', 'ㄴ', 'ㅎ', 'ㅇ', 'ㅏ'],
    );
    expect(toJamo('ㅘㄳ', { splitCompounds: true })).toEqual(['ㅗ', 'ㅏ', 'ㄱ', 'ㅅ']);
    expect(toJamo('있어', { splitCompounds: true })).toEqual(['ㅇ', 'ㅣ', 'ㅆ', 'ㅇ', 'ㅓ']);
  });
  it('normalises decomposed input first', () => {
    expect(toJamo('한'.normalize('NFD'))).toEqual(['ㅎ', 'ㅏ', 'ㄴ']);
  });
});
