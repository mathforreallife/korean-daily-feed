// The on-screen Shift key: one tap = the next key only (one-shot), a quick
// double tap = locked until tapped again.
import type { KeyboardKey } from '../../lib/hangul/index.ts';

export type ShiftMode = 'off' | 'once' | 'locked';

export interface ShiftState {
  mode: ShiftMode;
  /** Time of the last Shift tap (ms), for double-tap detection. */
  lastTap: number;
}

/** Two Shift taps closer than this lock Shift. */
export const DOUBLE_TAP_MS = 400;

export const SHIFT_OFF: Readonly<ShiftState> = Object.freeze({ mode: 'off', lastTap: Number.NEGATIVE_INFINITY });

/** The state after a tap on Shift at time `now` (ms). */
export function tapShift(s: ShiftState, now: number): ShiftState {
  switch (s.mode) {
    case 'off':
      return { mode: 'once', lastTap: now };
    case 'once':
      return now - s.lastTap <= DOUBLE_TAP_MS ? { mode: 'locked', lastTap: now } : { mode: 'off', lastTap: now };
    case 'locked':
      return { mode: 'off', lastTap: now };
  }
}

/** The state after any other key: one-shot Shift releases, a locked one stays. */
export function afterKey(s: ShiftState): ShiftState {
  return s.mode === 'once' ? { ...s, mode: 'off' } : s;
}

/** True while Shift is on (one-shot or locked). */
export function isShifted(s: ShiftState): boolean {
  return s.mode !== 'off';
}

/** The jamo a key types in this Shift state. */
export function jamoFor(key: KeyboardKey, s: ShiftState): string {
  return isShifted(s) ? key.shifted : key.base;
}
