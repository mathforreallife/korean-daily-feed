// Standard 2-beolsik (두벌식) layout on a QWERTY keyboard.

export interface KeyboardKey {
  /** KeyboardEvent.code, e.g. 'KeyR'. */
  code: string;
  /** Jamo typed without Shift. */
  base: string;
  /** Jamo typed with Shift (same as base for most keys). */
  shifted: string;
}

const BASE: Readonly<Record<string, string>> = {
  q: 'ㅂ', w: 'ㅈ', e: 'ㄷ', r: 'ㄱ', t: 'ㅅ', y: 'ㅛ', u: 'ㅕ', i: 'ㅑ', o: 'ㅐ', p: 'ㅔ',
  a: 'ㅁ', s: 'ㄴ', d: 'ㅇ', f: 'ㄹ', g: 'ㅎ', h: 'ㅗ', j: 'ㅓ', k: 'ㅏ', l: 'ㅣ',
  z: 'ㅋ', x: 'ㅌ', c: 'ㅊ', v: 'ㅍ', b: 'ㅠ', n: 'ㅜ', m: 'ㅡ',
};

const SHIFTED: Readonly<Record<string, string>> = {
  q: 'ㅃ', w: 'ㅉ', e: 'ㄸ', r: 'ㄲ', t: 'ㅆ', o: 'ㅒ', p: 'ㅖ',
};

function letterToJamo(letter: string, shift: boolean): string | null {
  const base = BASE[letter];
  if (!base) return null;
  return (shift ? SHIFTED[letter] : undefined) ?? base;
}

/** Jamo for a KeyboardEvent.code (KeyA … KeyZ), layout-independent; null for other keys. */
export function codeToJamo(code: string, shift: boolean): string | null {
  const m = /^Key([A-Z])$/.exec(code);
  return m?.[1] ? letterToJamo(m[1].toLowerCase(), shift) : null;
}

/** Jamo for a typed QWERTY letter (KeyboardEvent.key); upper case means Shift. Null otherwise. */
export function keyToJamo(key: string): string | null {
  if (!/^[a-zA-Z]$/.test(key)) return null;
  const lower = key.toLowerCase();
  return letterToJamo(lower, key !== lower);
}

const ROWS = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm'];

/** The three letter rows, for drawing the on-screen keyboard. */
export const KEYBOARD_ROWS: readonly (readonly KeyboardKey[])[] = ROWS.map((row) =>
  Array.from(row, (letter) => ({
    code: `Key${letter.toUpperCase()}`,
    base: BASE[letter] ?? '',
    shifted: SHIFTED[letter] ?? BASE[letter] ?? '',
  })),
);
