import { describe, expect, it } from 'vitest';
import { KEYBOARD_ROWS } from '../../lib/hangul/index.ts';
import { DOUBLE_TAP_MS, SHIFT_OFF, afterKey, isShifted, jamoFor, tapShift } from './shift.ts';

const keyR = KEYBOARD_ROWS[0]!.find((k) => k.code === 'KeyR')!;
const keyA = KEYBOARD_ROWS[1]!.find((k) => k.code === 'KeyA')!;

describe('on-screen Shift', () => {
  it('one tap shifts the next key only', () => {
    const s = tapShift(SHIFT_OFF, 1000);
    expect(s.mode).toBe('once');
    expect(jamoFor(keyR, s)).toBe('ㄲ');
    const after = afterKey(s);
    expect(after.mode).toBe('off');
    expect(jamoFor(keyR, after)).toBe('ㄱ');
  });

  it('a quick double tap locks it until tapped again', () => {
    const locked = tapShift(tapShift(SHIFT_OFF, 1000), 1000 + DOUBLE_TAP_MS - 1);
    expect(locked.mode).toBe('locked');
    expect(afterKey(afterKey(locked)).mode).toBe('locked');
    expect(tapShift(locked, 5000).mode).toBe('off');
  });

  it('a slow second tap turns it off instead', () => {
    expect(tapShift(tapShift(SHIFT_OFF, 1000), 1000 + DOUBLE_TAP_MS + 1).mode).toBe('off');
  });

  it('keys without a Shift jamo type the same jamo', () => {
    expect(jamoFor(keyA, tapShift(SHIFT_OFF, 0))).toBe('ㅁ');
    expect(isShifted(SHIFT_OFF)).toBe(false);
  });

  it('Shift gives exactly ㅃ ㅉ ㄸ ㄲ ㅆ ㅒ ㅖ', () => {
    const on = tapShift(SHIFT_OFF, 0);
    const changed = KEYBOARD_ROWS.flat()
      .filter((k) => jamoFor(k, on) !== k.base)
      .map((k) => jamoFor(k, on));
    expect(changed).toEqual(['ㅃ', 'ㅉ', 'ㄸ', 'ㄲ', 'ㅆ', 'ㅒ', 'ㅖ']);
  });
});
