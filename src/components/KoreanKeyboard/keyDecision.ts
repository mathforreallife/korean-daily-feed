// What a physical key press does while the QWERTY → 2-beolsik mapping is on
// (PLAN §6). Pure, so it can be unit-tested without a browser.
import { codeToJamo, isJamo, isSyllable } from '../../lib/hangul/index.ts';

/** The KeyboardEvent fields the decision needs. */
export interface KeyLike {
  key: string;
  code: string;
  shiftKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  isComposing: boolean;
  keyCode: number;
  defaultPrevented?: boolean;
}

export type KeyDecision =
  /** Not ours: do nothing (already handled, or a lone modifier key). */
  | { kind: 'ignore' }
  /** The OS input method is typing: end our syllable and let the IME work. */
  | { kind: 'ime' }
  /** Type this jamo (the browser's own key is cancelled). */
  | { kind: 'jamo'; jamo: string }
  /** Remove one jamo from the syllable being composed (the browser's own key is cancelled). */
  | { kind: 'backspace' }
  /** End the syllable, then let the browser do its normal thing (Space, Enter, arrows, shortcuts…). */
  | { kind: 'commit' };

const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'AltGraph', 'Meta', 'CapsLock', 'OS', 'Fn', 'NumLock', 'ScrollLock']);

/** One Hangul character: a compatibility jamo, a syllable, or a conjoining jamo (U+1100–U+11FF). */
function isHangulKey(key: string): boolean {
  if (key.length !== 1) return false;
  const c = key.charCodeAt(0);
  return isJamo(key) || isSyllable(key) || (c >= 0x1100 && c <= 0x11ff) || (c >= 0x3130 && c <= 0x318f);
}

/**
 * True when the OS input method is handling this key: composing, the IME's
 * 'Process' key / keyCode 229, or a key that already carries Hangul (an OS
 * Korean layout in Firefox and some Linux IMEs sends e.key 'ㅎ' with a normal keyCode).
 */
export function isImeKey(e: KeyLike): boolean {
  return e.isComposing || e.key === 'Process' || e.keyCode === 229 || isHangulKey(e.key);
}

/**
 * Decides what one keydown does. `composing` is true while our own syllable is
 * in progress at the caret (Backspace then removes one jamo).
 * Caps Lock is ignored: only Shift picks ㅃ ㅉ ㄸ ㄲ ㅆ ㅒ ㅖ.
 */
export function decideKey(e: KeyLike, composing: boolean): KeyDecision {
  if (e.defaultPrevented) return { kind: 'ignore' };
  if (isImeKey(e)) return { kind: 'ime' };
  if (MODIFIER_KEYS.has(e.key)) return { kind: 'ignore' };
  if (!e.ctrlKey && !e.metaKey && !e.altKey) {
    const jamo = codeToJamo(e.code, e.shiftKey);
    if (jamo) return { kind: 'jamo', jamo };
    if (e.key === 'Backspace' && composing) return { kind: 'backspace' };
  }
  return { kind: 'commit' };
}

/**
 * True for the shortcut that flips the 한/EN chip from the keyboard: Ctrl+Space
 * (the chip itself is not a Tab stop, so Tab goes from the field to Check).
 * Not while the OS IME is composing, and not on auto-repeat.
 */
export function isMappingToggleKey(e: KeyLike & { repeat?: boolean }): boolean {
  if (e.defaultPrevented || e.repeat || e.isComposing) return false;
  return e.code === 'Space' && e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey;
}

/**
 * True for an Enter that belongs to the OS IME, not a submit: while composing,
 * or the keyCode 229 Enter Safari sends right after compositionend to commit
 * the last syllable. `composing` is true between compositionstart and compositionend.
 */
export function isImeEnter(e: { isComposing: boolean; keyCode: number }, composing: boolean): boolean {
  return e.isComposing || e.keyCode === 229 || composing;
}
