import { describe, expect, it } from 'vitest';
import { codeToJamo } from '../../lib/hangul/index.ts';
import {
  applyKey,
  commitSession,
  exceedsMaxLength,
  isComposingIn,
  isInSync,
  minimalEdit,
  sessionFromField,
  type FieldState,
  type InputSession,
  type KeyAction,
} from './inputModel.ts';

interface Sim {
  session: InputSession | null;
  field: FieldState;
}

const field = (value: string, start = value.length, end = start): FieldState => ({
  value,
  selectionStart: start,
  selectionEnd: end,
});

function press(sim: Sim, action: KeyAction): Sim {
  const r = applyKey(sim.session, sim.field, action);
  return { session: r.session, field: field(r.value, r.caret) };
}

function typeJamo(sim: Sim, ...jamo: string[]): Sim {
  return jamo.reduce((s, j) => press(s, { type: 'jamo', jamo: j }), sim);
}

/** Types QWERTY letters the way the physical mapping does (upper case = Shift). */
function typeKeys(sim: Sim, keys: string): Sim {
  return Array.from(keys).reduce((s, k) => {
    const jamo = codeToJamo(`Key${k.toUpperCase()}`, k !== k.toLowerCase());
    if (!jamo) throw new Error(`no jamo for ${k}`);
    return press(s, { type: 'jamo', jamo });
  }, sim);
}

const start = (value = '', caret = value.length, end = caret): Sim => ({ session: null, field: field(value, caret, end) });

describe('applyKey', () => {
  it('builds 한글 from on-screen jamo', () => {
    const s = typeJamo(start(), 'ㅎ', 'ㅏ', 'ㄴ', 'ㄱ', 'ㅡ', 'ㄹ');
    expect(s.field.value).toBe('한글');
    expect(s.field.selectionStart).toBe(2);
  });

  it('builds 한글 from physical keys gksrmf', () => {
    expect(typeKeys(start(), 'gksrmf').field.value).toBe('한글');
  });

  it('types the Shift jamo (R → ㄲ, P → ㅖ)', () => {
    expect(typeKeys(start(), 'Rk').field.value).toBe('까');
    expect(typeKeys(start(), 'dP').field.value).toBe('예');
  });

  it('moves a final consonant to the next syllable when a vowel follows', () => {
    expect(typeKeys(start(), 'wjsmsgkrtod').field.value).toBe('저는학생');
  });

  it('backspace removes one jamo while composing, then whole characters', () => {
    let s = typeKeys(start(), 'gksrmf'); // 한글
    s = press(s, { type: 'backspace' });
    expect(s.field.value).toBe('한그');
    s = press(s, { type: 'backspace' });
    expect(s.field.value).toBe('한ㄱ');
    s = press(s, { type: 'backspace' });
    expect(s.field.value).toBe('한');
    s = press(s, { type: 'backspace' });
    expect(s.field.value).toBe('');
  });

  it('space ends the syllable', () => {
    let s = typeKeys(start(), 'dk');
    s = press(s, { type: 'char', ch: ' ' });
    s = typeKeys(s, 'k');
    expect(s.field.value).toBe('아 ㅏ');
  });

  it('commit keeps the text but ends the syllable', () => {
    let s = typeKeys(start(), 'rk');
    s = press(s, { type: 'commit' });
    expect(s.field.value).toBe('가');
    s = typeKeys(s, 's');
    expect(s.field.value).toBe('가ㄴ');
  });

  it('starts from text already in the field', () => {
    expect(typeKeys(start('저는 '), 'gkrtod').field.value).toBe('저는 학생');
  });

  it('types at the caret, keeping the text after it', () => {
    const s = typeKeys(start('저는 학생', 3), 'tjstodsla'); // caret before 학생
    expect(s.field.value).toBe('저는 선생님학생');
    expect(s.field.selectionStart).toBe(6);
  });

  it('replaces a selection', () => {
    expect(typeKeys(start('저는 학생', 3, 5), 'tjstodsla').field.value).toBe('저는 선생님');
  });

  it('backspace with a selection only deletes the selection', () => {
    const s = press(start('저는 학생', 0, 3), { type: 'backspace' });
    expect(s.field.value).toBe('학생');
    expect(s.field.selectionStart).toBe(0);
  });

  it('commit with a selection does not delete it', () => {
    const r = applyKey(null, field('저는', 0, 2), { type: 'commit' });
    expect(r.value).toBe('저는');
  });

  it('resyncs when the field was changed by something else (paste, OS keyboard)', () => {
    let s = typeKeys(start(), 'rk'); // 가, composing
    s = { session: s.session, field: field('가나') }; // typed 나 with the OS IME
    s = typeKeys(s, 'k');
    expect(s.field.value).toBe('가나ㅏ'); // not 가 + compound
  });

  it('resyncs when the caret moved', () => {
    let s = typeKeys(start(), 'rksk'); // 가나
    s = { session: s.session, field: field('가나', 1) };
    s = typeKeys(s, 'ek');
    expect(s.field.value).toBe('가다나');
  });
});

describe('sync helpers', () => {
  it('sessionFromField splits around the selection', () => {
    const s = sessionFromField(field('abcdef', 4, 2));
    expect(s.composer.committed).toBe('ab');
    expect(s.suffix).toBe('ef');
  });

  it('sessionFromField clamps odd selections', () => {
    const s = sessionFromField({ value: 'ab', selectionStart: 9, selectionEnd: Number.NaN });
    expect(s.composer.committed).toBe('ab');
    expect(s.suffix).toBe('');
  });

  it('isInSync and isComposingIn', () => {
    const s = typeKeys(start(), 'rk');
    expect(isInSync(s.session, s.field)).toBe(true);
    expect(isComposingIn(s.session, s.field)).toBe(true);
    expect(isInSync(s.session, field('가', 0))).toBe(false);
    expect(isInSync(null, s.field)).toBe(false);
    expect(isComposingIn(commitSession(s.session), s.field)).toBe(false);
    expect(commitSession(null)).toBeNull();
  });
});

describe('minimalEdit', () => {
  const apply = (before: string, e: { start: number; end: number; insert: string }) =>
    before.slice(0, e.start) + e.insert + before.slice(e.end);

  it('replaces only the syllable that changed', () => {
    expect(minimalEdit('한그', '한글')).toEqual({ start: 1, end: 2, insert: '글' });
    expect(minimalEdit('저는 학생', '저는 학생이')).toEqual({ start: 5, end: 5, insert: '이' });
    expect(minimalEdit('각 말', '가가 말')).toEqual({ start: 0, end: 1, insert: '가가' });
    expect(minimalEdit('한글', '한')).toEqual({ start: 1, end: 2, insert: '' });
    expect(minimalEdit('', 'ㅎ')).toEqual({ start: 0, end: 0, insert: 'ㅎ' });
  });

  it('never splits a surrogate pair', () => {
    const e = minimalEdit('😀', '😁');
    expect(e).toEqual({ start: 0, end: 2, insert: '😁' });
    const f = minimalEdit('a😀b', 'a😃b');
    expect(f.start).toBe(1);
    expect(f.end).toBe(3);
    expect(f.insert).toBe('😃');
  });

  it('always rebuilds the new text', () => {
    const alphabet = ['가', '각', 'ㄱ', ' ', 'a', '😀', '나', '\n'];
    let seed = 7;
    const rnd = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % n;
    };
    const word = () => Array.from({ length: rnd(6) }, () => alphabet[rnd(alphabet.length)]).join('');
    for (let i = 0; i < 2000; i++) {
      const a = word();
      const b = word();
      expect(apply(a, minimalEdit(a, b))).toBe(b);
    }
  });
});

describe('applyKey: typing in the middle of a sentence', () => {
  it('composes at the caret and keeps the rest', () => {
    // "저는 | 이에요" with the caret after the space: type 학생.
    let f = { value: '저는 이에요', selectionStart: 3, selectionEnd: 3 };
    let s: InputSession | null = null;
    for (const j of ['ㅎ', 'ㅏ', 'ㄱ', 'ㅅ', 'ㅐ', 'ㅇ']) {
      const r = applyKey(s, f, { type: 'jamo', jamo: j });
      s = r.session;
      f = { value: r.value, selectionStart: r.caret, selectionEnd: r.caret };
    }
    expect(f.value).toBe('저는 학생이에요');
    expect(f.selectionStart).toBe(5);
    // Backspace one jamo at a time, still in the middle.
    const b = applyKey(s, f, { type: 'backspace' });
    expect(b.value).toBe('저는 학새이에요');
  });
});

describe('exceedsMaxLength: the field maxlength (the More sheet note has 1000)', () => {
  it('stops a key that would make the text longer than the limit', () => {
    // 각 + ㅏ → 가가 needs one more character: refused at the limit.
    const f = { value: 'ab각', selectionStart: 3, selectionEnd: 3 };
    let s: InputSession | null = applyKey(null, { value: 'ab', selectionStart: 2, selectionEnd: 2 }, { type: 'jamo', jamo: 'ㄱ' }).session;
    s = applyKey(s, { value: 'abㄱ', selectionStart: 3, selectionEnd: 3 }, { type: 'jamo', jamo: 'ㅏ' }).session;
    s = applyKey(s, { value: 'ab가', selectionStart: 3, selectionEnd: 3 }, { type: 'jamo', jamo: 'ㄱ' }).session;
    const r = applyKey(s, f, { type: 'jamo', jamo: 'ㅏ' });
    expect(r.value).toBe('ab가가');
    expect(exceedsMaxLength(f.value, r.value, 3)).toBe(true);
    expect(exceedsMaxLength(f.value, r.value, 4)).toBe(false);
  });

  it('allows edits inside the last syllable and Backspace at the limit', () => {
    expect(exceedsMaxLength('ab가', 'ab각', 3)).toBe(false);
    expect(exceedsMaxLength('ab각', 'ab가', 3)).toBe(false);
    // Already over the limit (set some other way): a shorter or same-length edit is fine.
    expect(exceedsMaxLength('abcd', 'abc', 3)).toBe(false);
    expect(exceedsMaxLength('abcd', 'abcde', 3)).toBe(true);
  });

  it('no limit when maxlength is not set (-1)', () => {
    expect(exceedsMaxLength('a'.repeat(5000), 'a'.repeat(5001), -1)).toBe(false);
  });
});
