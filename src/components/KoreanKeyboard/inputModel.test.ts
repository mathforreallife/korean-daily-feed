import { describe, expect, it } from 'vitest';
import { codeToJamo } from '../../lib/hangul/index.ts';
import {
  applyKey,
  commitSession,
  isComposingIn,
  isInSync,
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
