import { describe, expect, it } from 'vitest';
import { KEEP_MARGIN, MIN_KEYBOARD_HEIGHT, keyboardInset, scrollDeltaToFit } from './keyboardViewport.ts';

describe('keyboardInset', () => {
  it('is the height the visual viewport lost to the keyboard', () => {
    expect(keyboardInset(664, { height: 330, offsetTop: 0, scale: 1 })).toBe(334);
    // Panned while the keyboard is open: the keyboard is still the same height.
    expect(keyboardInset(664, { height: 330, offsetTop: 120, scale: 1 })).toBe(334);
  });

  it('is 0 without a keyboard, for toolbar-sized differences and while pinch-zoomed', () => {
    expect(keyboardInset(664, { height: 664, offsetTop: 0, scale: 1 })).toBe(0);
    expect(keyboardInset(664, { height: 664 - MIN_KEYBOARD_HEIGHT + 1, offsetTop: 0 })).toBe(0);
    expect(keyboardInset(664, { height: 332, offsetTop: 0, scale: 2 })).toBe(0);
    expect(keyboardInset(664, null)).toBe(0);
    expect(keyboardInset(0, { height: 0, offsetTop: 0 })).toBe(0);
  });
});

describe('scrollDeltaToFit', () => {
  const m = KEEP_MARGIN;

  it('does nothing when the range is already visible', () => {
    expect(scrollDeltaToFit(100, 200, 0, 330)).toBe(0);
  });

  it('scrolls down so the bottom (field and button) clears the keyboard', () => {
    // Measured on an iPhone 12 after an Almost check: field 416–472, Check 488–536.
    expect(scrollDeltaToFit(261, 536, 0, 330)).toBe(536 - (330 - m));
  });

  it('scrolls up when the range starts above the visible part', () => {
    expect(scrollDeltaToFit(-50, 100, 0, 330)).toBe(-50 - m);
    expect(scrollDeltaToFit(150, 250, 200, 530)).toBe(150 - (200 + m));
  });

  it('keeps the bottom in view when the range is taller than the visible part', () => {
    expect(scrollDeltaToFit(0, 600, 0, 330)).toBe(600 - (330 - m));
  });

  it("prefer 'top' keeps the top in view when the range is too tall (a PC window)", () => {
    expect(scrollDeltaToFit(262, 900, 0, 500, m, 'top')).toBe(262 - m);
    expect(scrollDeltaToFit(-40, 900, 0, 500, m, 'top')).toBe(-40 - m);
  });

  it("prefer 'top' still fits a range that fits: the Almost retry at 1280×720", () => {
    // The Almost box at 262, Check again ending at 791: scroll just enough.
    expect(scrollDeltaToFit(262, 791, 0, 720, m, 'top')).toBe(791 - (720 - m));
    expect(scrollDeltaToFit(100, 400, 0, 720, m, 'top')).toBe(0);
  });
});
