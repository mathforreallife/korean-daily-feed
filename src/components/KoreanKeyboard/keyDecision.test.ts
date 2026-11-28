// The physical-key decision behind the PC mapping (PLAN §6): jamo, Shift, Caps Lock,
// shortcuts, the OS IME passing through, Backspace one jamo at a time.
import { describe, expect, it } from 'vitest';
import { applyKey, type InputSession } from './inputModel.ts';
import { decideKey, isImeEnter, isImeKey, isMappingToggleKey, type KeyLike } from './keyDecision.ts';
import { composerText } from '../../lib/hangul/index.ts';

function key(code: string, patch: Partial<KeyLike> = {}): KeyLike {
  const letter = /^Key([A-Z])$/.exec(code)?.[1]?.toLowerCase();
  return {
    key: letter ?? code,
    code,
    shiftKey: false,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    isComposing: false,
    keyCode: letter ? letter.toUpperCase().charCodeAt(0) : 0,
    ...patch,
  };
}

describe('decideKey', () => {
  it('maps letter keys by position to 2-beolsik jamo', () => {
    expect(decideKey(key('KeyG'), false)).toEqual({ kind: 'jamo', jamo: 'ㅎ' });
    expect(decideKey(key('KeyK'), true)).toEqual({ kind: 'jamo', jamo: 'ㅏ' });
    // AZERTY: the key in the Q position says 'a', but types ㅂ like on QWERTY.
    expect(decideKey(key('KeyQ', { key: 'a' }), false)).toEqual({ kind: 'jamo', jamo: 'ㅂ' });
  });

  it('Shift gives ㅃ ㅉ ㄸ ㄲ ㅆ ㅒ ㅖ, and the plain jamo on other letters', () => {
    const shifted = ['KeyQ', 'KeyW', 'KeyE', 'KeyR', 'KeyT', 'KeyO', 'KeyP'].map(
      (c) => (decideKey(key(c, { shiftKey: true, key: c.slice(3) }), false) as { jamo: string }).jamo,
    );
    expect(shifted.join('')).toBe('ㅃㅉㄸㄲㅆㅒㅖ');
    expect(decideKey(key('KeyK', { shiftKey: true, key: 'K' }), false)).toEqual({ kind: 'jamo', jamo: 'ㅏ' });
  });

  it('ignores Caps Lock: only Shift doubles a consonant', () => {
    // Caps Lock on: e.key is 'R' but shiftKey is false.
    expect(decideKey(key('KeyR', { key: 'R' }), false)).toEqual({ kind: 'jamo', jamo: 'ㄱ' });
    expect(decideKey(key('CapsLock', { key: 'CapsLock' }), false)).toEqual({ kind: 'ignore' });
  });

  it('lone modifier keys do nothing (so Shift does not end the syllable)', () => {
    for (const k of ['Shift', 'Control', 'Alt', 'Meta', 'AltGraph']) {
      expect(decideKey(key(`${k}Left`, { key: k }), true)).toEqual({ kind: 'ignore' });
    }
  });

  it('Ctrl, ⌘ and Alt shortcuts end the syllable and stay native', () => {
    for (const mod of ['ctrlKey', 'metaKey', 'altKey'] as const) {
      for (const code of ['KeyA', 'KeyC', 'KeyV', 'KeyX', 'KeyZ']) {
        expect(decideKey(key(code, { [mod]: true }), true)).toEqual({ kind: 'commit' });
      }
    }
  });

  it('Backspace removes one jamo only while composing; otherwise it is native', () => {
    expect(decideKey(key('Backspace', { key: 'Backspace', keyCode: 8 }), true)).toEqual({ kind: 'backspace' });
    expect(decideKey(key('Backspace', { key: 'Backspace', keyCode: 8 }), false)).toEqual({ kind: 'commit' });
    expect(decideKey(key('Backspace', { key: 'Backspace', ctrlKey: true }), true)).toEqual({ kind: 'commit' });
  });

  it('Space, Enter, digits, punctuation, arrows and Delete end the syllable', () => {
    for (const [code, k] of [
      ['Space', ' '],
      ['Enter', 'Enter'],
      ['Digit1', '1'],
      ['Period', '.'],
      ['Slash', '?'],
      ['ArrowLeft', 'ArrowLeft'],
      ['Home', 'Home'],
      ['Delete', 'Delete'],
      ['Tab', 'Tab'],
    ] as const) {
      expect(decideKey(key(code, { key: k }), true)).toEqual({ kind: 'commit' });
    }
  });

  it('lets the OS Korean IME type: isComposing, Process / 229, or a Hangul e.key', () => {
    expect(decideKey(key('KeyG', { isComposing: true }), false)).toEqual({ kind: 'ime' });
    expect(decideKey(key('KeyG', { key: 'Process', keyCode: 229 }), false)).toEqual({ kind: 'ime' });
    expect(decideKey(key('KeyG', { keyCode: 229 }), false)).toEqual({ kind: 'ime' });
    // Firefox / Linux IMEs: a normal keyCode but e.key already Hangul.
    expect(decideKey(key('KeyG', { key: 'ㅎ', keyCode: 71 }), false)).toEqual({ kind: 'ime' });
    expect(decideKey(key('KeyK', { key: '하', keyCode: 75 }), false)).toEqual({ kind: 'ime' });
    expect(decideKey(key('KeyG', { key: 'ᄒ' }), false)).toEqual({ kind: 'ime' });
  });

  it('does nothing for a key another handler already took', () => {
    expect(decideKey(key('KeyG', { defaultPrevented: true }), false)).toEqual({ kind: 'ignore' });
  });

  it('a held key repeats its jamo (each repeat is one more jamo)', () => {
    let session: InputSession | null = null;
    let value = '';
    for (let i = 0; i < 3; i++) {
      const d = decideKey(key('KeyR', { key: 'r' }), false);
      if (d.kind !== 'jamo') throw new Error('expected jamo');
      const r = applyKey(session, { value, selectionStart: value.length, selectionEnd: value.length }, { type: 'jamo', jamo: d.jamo });
      session = r.session;
      value = r.value;
    }
    expect(value).toBe('ㄱㄱㄱ');
    expect(composerText(session!.composer)).toBe('ㄱㄱㄱ');
  });
});

describe('isImeKey', () => {
  it('is false for Latin letters, digits and named keys', () => {
    for (const k of ['g', 'G', '1', 'Enter', 'Backspace', ' ', 'é']) expect(isImeKey(key('KeyG', { key: k, keyCode: 71 }))).toBe(false);
  });
});

describe('isImeEnter', () => {
  it('treats Enter during composition and Safari’s 229 Enter as part of the IME', () => {
    expect(isImeEnter({ isComposing: true, keyCode: 13 }, false)).toBe(true);
    expect(isImeEnter({ isComposing: false, keyCode: 229 }, false)).toBe(true);
    expect(isImeEnter({ isComposing: false, keyCode: 13 }, true)).toBe(true);
    expect(isImeEnter({ isComposing: false, keyCode: 13 }, false)).toBe(false);
  });
});

describe('isMappingToggleKey', () => {
  const space = (patch: Partial<KeyLike> & { repeat?: boolean } = {}) => ({ ...key('Space', { key: ' ', keyCode: 32 }), ...patch });

  it('Ctrl+Space flips the 한/EN chip', () => {
    expect(isMappingToggleKey(space({ ctrlKey: true }))).toBe(true);
  });

  it('plain Space, Shift+Space and other Ctrl keys type or work as usual', () => {
    expect(isMappingToggleKey(space())).toBe(false);
    expect(isMappingToggleKey(space({ shiftKey: true }))).toBe(false);
    expect(isMappingToggleKey(space({ ctrlKey: true, shiftKey: true }))).toBe(false);
    expect(isMappingToggleKey(space({ ctrlKey: true, altKey: true }))).toBe(false);
    expect(isMappingToggleKey(space({ metaKey: true }))).toBe(false);
    expect(isMappingToggleKey(key('KeyV', { ctrlKey: true }))).toBe(false);
  });

  it('not while the OS IME composes, on auto-repeat, or once handled', () => {
    expect(isMappingToggleKey(space({ ctrlKey: true, isComposing: true }))).toBe(false);
    expect(isMappingToggleKey(space({ ctrlKey: true, repeat: true }))).toBe(false);
    expect(isMappingToggleKey(space({ ctrlKey: true, defaultPrevented: true }))).toBe(false);
  });
});
