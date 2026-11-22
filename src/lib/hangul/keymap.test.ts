import { describe, expect, it } from 'vitest';
import { composerText, emptyComposer, typeJamo } from './composer.ts';
import { KEYBOARD_ROWS, codeToJamo, keyToJamo } from './keymap.ts';

function typeKeys(keys: string): string {
  let s = emptyComposer();
  for (const key of keys) {
    const jamo = keyToJamo(key);
    if (jamo === null) throw new Error(`unmapped key ${key}`);
    s = typeJamo(s, jamo);
  }
  return composerText(s);
}

describe('keyToJamo', () => {
  it('maps the full unshifted layout', () => {
    const expected = 'ㅂㅈㄷㄱㅅㅛㅕㅑㅐㅔㅁㄴㅇㄹㅎㅗㅓㅏㅣㅋㅌㅊㅍㅠㅜㅡ';
    expect(Array.from('qwertyuiopasdfghjklzxcvbnm', (k) => keyToJamo(k)).join('')).toBe(expected);
  });
  it('maps shifted letters', () => {
    expect(Array.from('QWERTOP', (k) => keyToJamo(k)).join('')).toBe('ㅃㅉㄸㄲㅆㅒㅖ');
    expect(keyToJamo('R')).toBe('ㄲ');
    expect(keyToJamo('K')).toBe('ㅏ');
    expect(keyToJamo('M')).toBe('ㅡ');
  });
  it('ignores other keys', () => {
    expect(keyToJamo('1')).toBeNull();
    expect(keyToJamo(' ')).toBeNull();
    expect(keyToJamo('Enter')).toBeNull();
    expect(keyToJamo('ㄱ')).toBeNull();
  });
  it('types words through the composer', () => {
    expect(typeKeys('gksrmf')).toBe('한글');
    expect(typeKeys('dkssudgktpdy')).toBe('안녕하세요');
    expect(typeKeys('dlTdjdy')).toBe('있어요');
    expect(typeKeys('rhoscksgdkdy')).toBe('괜찮아요');
  });
});

describe('codeToJamo', () => {
  it('maps KeyboardEvent.code with and without Shift', () => {
    expect(codeToJamo('KeyR', false)).toBe('ㄱ');
    expect(codeToJamo('KeyR', true)).toBe('ㄲ');
    expect(codeToJamo('KeyP', true)).toBe('ㅖ');
    expect(codeToJamo('KeyK', true)).toBe('ㅏ');
    expect(codeToJamo('KeyM', false)).toBe('ㅡ');
  });
  it('ignores other codes', () => {
    expect(codeToJamo('Digit1', false)).toBeNull();
    expect(codeToJamo('Space', false)).toBeNull();
    expect(codeToJamo('Keyr', false)).toBeNull();
    expect(codeToJamo('ShiftLeft', true)).toBeNull();
  });
});

describe('KEYBOARD_ROWS', () => {
  it('has the three letter rows', () => {
    expect(KEYBOARD_ROWS.map((r) => r.length)).toEqual([10, 9, 7]);
    expect(KEYBOARD_ROWS[0]?.[3]).toEqual({ code: 'KeyR', base: 'ㄱ', shifted: 'ㄲ' });
    expect(KEYBOARD_ROWS[1]?.[7]).toEqual({ code: 'KeyK', base: 'ㅏ', shifted: 'ㅏ' });
  });
  it('agrees with codeToJamo', () => {
    for (const row of KEYBOARD_ROWS) {
      for (const key of row) {
        expect(codeToJamo(key.code, false)).toBe(key.base);
        expect(codeToJamo(key.code, true)).toBe(key.shifted);
      }
    }
  });
});
