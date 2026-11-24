// useKoreanInput: types 2-beolsik Hangul into an ordinary <input>/<textarea>
// from the on-screen keyboard and (on a PC) from the physical keys (PLAN §6).
//
// - The field stays the source of truth: grading reads its value as usual.
//   Each key rewrites the value with the native setter and fires an `input`
//   event, so React's onInput/onChange run, and puts the caret after the syllable.
// - Physical mapping: KeyA–KeyZ (by position, whatever the OS layout) become
//   jamo, with Shift for ㅃ ㅉ ㄸ ㄲ ㅆ ㅒ ㅖ. Backspace while composing removes
//   one jamo. Any other key ends the syllable and does its normal thing.
// - When the OS Korean IME is active (isComposing / key 'Process' / keyCode 229),
//   the hook does nothing and lets the IME work.
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { codeToJamo } from '../../lib/hangul/index.ts';
import { useSettings } from '../../lib/settings/index.ts';
import { usePcKeyboardDevice } from './device.ts';
import { applyKey, commitSession, isComposingIn, type FieldState, type InputSession, type KeyAction } from './inputModel.ts';

export type KoreanField = HTMLInputElement | HTMLTextAreaElement;

export interface UseKoreanInputOptions {
  /** Runs after the on-screen Enter key (the syllable is committed first). */
  onEnter?: () => void;
  /** False while the field must not change (e.g. answered). Default true. */
  enabled?: boolean;
}

export interface KoreanInputApi {
  /** On-screen letter key. */
  typeJamo(jamo: string): void;
  /** On-screen Backspace: one jamo while composing, otherwise one character. */
  backspace(): void;
  /** On-screen Space. */
  space(): void;
  /** On-screen Enter: ends the syllable, then calls onEnter. */
  enter(): void;
  /** The physical key mapping can be used here (PC + Settings). */
  mappingAvailable: boolean;
  /** The physical key mapping is on now (the 한/EN chip). */
  mappingOn: boolean;
  setMappingOn(on: boolean): void;
  /** The last physical key that typed a jamo, so the on-screen key can light up. `n` counts presses. */
  lastPhysicalKey: { code: string; n: number } | null;
}

const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'AltGraph', 'Meta', 'CapsLock', 'OS', 'Fn']);

// The 한/EN chip is a temporary switch: it holds across exercises until the page reloads.
let mappingOnThisSession = true;

function readField(el: KoreanField): FieldState {
  const len = el.value.length;
  return { value: el.value, selectionStart: el.selectionStart ?? len, selectionEnd: el.selectionEnd ?? len };
}

function writeField(el: KoreanField, value: string, caret: number): void {
  if (el.value !== value) {
    // The prototype setter, so React's value tracker sees the change and runs onChange/onInput.
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    if (setter) setter.call(el, value);
    else el.value = value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }
  try {
    el.setSelectionRange(caret, caret);
  } catch {
    // Some input types don't support selection; the value is still right.
  }
}

/** True when the OS input method is handling this key (Korean IME on Windows/macOS). */
function isImeKey(e: KeyboardEvent): boolean {
  return e.isComposing || e.key === 'Process' || e.keyCode === 229;
}

export function useKoreanInput(
  inputRef: RefObject<KoreanField | null>,
  options: UseKoreanInputOptions = {},
): KoreanInputApi {
  const enabled = options.enabled ?? true;
  const { settings } = useSettings();
  const device = usePcKeyboardDevice();
  const mappingAvailable = device && settings.physicalKeyMapping !== false;
  const [mappingOn, setMappingOnState] = useState(mappingOnThisSession);
  const [lastPhysicalKey, setLastPhysicalKey] = useState<{ code: string; n: number } | null>(null);
  const sessionRef = useRef<InputSession | null>(null);
  const enabledRef = useRef(enabled);
  const onEnterRef = useRef(options.onEnter);
  const pressesRef = useRef(0);

  useEffect(() => {
    enabledRef.current = enabled;
    onEnterRef.current = options.onEnter;
  });

  /** Applies a key to the field. Returns false if the field can't take it. */
  const apply = useCallback(
    (action: KeyAction, focus: boolean): boolean => {
      const el = inputRef.current;
      if (!el || !enabledRef.current || el.readOnly || el.disabled) return false;
      if (focus && document.activeElement !== el) el.focus({ preventScroll: true });
      const r = applyKey(sessionRef.current, readField(el), action);
      sessionRef.current = r.session;
      writeField(el, r.value, r.caret);
      return true;
    },
    [inputRef],
  );

  const commitNow = useCallback(() => {
    sessionRef.current = commitSession(sessionRef.current);
  }, []);

  // Clicking into the field or leaving it ends the syllable (like the OS IME).
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.addEventListener('blur', commitNow);
    el.addEventListener('mousedown', commitNow);
    return () => {
      el.removeEventListener('blur', commitNow);
      el.removeEventListener('mousedown', commitNow);
    };
  }, [inputRef, commitNow]);

  // Physical QWERTY → 2-beolsik. A native listener on the field runs before React's
  // onKeyDown, so the exercise's Enter handler still sees Enter (after the commit).
  const physicalOn = mappingAvailable && mappingOn && enabled;
  useEffect(() => {
    const el = inputRef.current;
    if (!el || !physicalOn) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (isImeKey(e)) {
        commitNow();
        return;
      }
      if (MODIFIER_KEYS.has(e.key)) return;
      if (!e.ctrlKey && !e.metaKey && !e.altKey) {
        const jamo = codeToJamo(e.code, e.shiftKey);
        if (jamo) {
          if (apply({ type: 'jamo', jamo }, false)) {
            e.preventDefault();
            pressesRef.current += 1;
            setLastPhysicalKey({ code: e.code, n: pressesRef.current });
          }
          return;
        }
        if (e.key === 'Backspace' && isComposingIn(sessionRef.current, readField(el))) {
          if (apply({ type: 'backspace' }, false)) e.preventDefault();
          return;
        }
      }
      // Space, Enter, punctuation, arrows, shortcuts: end the syllable, then the browser does the rest.
      commitNow();
    };
    const node: HTMLElement = el; // one overload set for <input> and <textarea>
    node.addEventListener('keydown', onKeyDown);
    return () => node.removeEventListener('keydown', onKeyDown);
  }, [inputRef, physicalOn, apply, commitNow]);

  const setMappingOn = useCallback((on: boolean) => {
    mappingOnThisSession = on;
    setMappingOnState(on);
  }, []);

  return useMemo<KoreanInputApi>(
    () => ({
      typeJamo: (jamo) => void apply({ type: 'jamo', jamo }, true),
      backspace: () => void apply({ type: 'backspace' }, true),
      space: () => void apply({ type: 'char', ch: ' ' }, true),
      enter: () => {
        const el = inputRef.current;
        if (!el || !enabledRef.current || el.readOnly || el.disabled) return;
        commitNow();
        onEnterRef.current?.();
      },
      mappingAvailable,
      mappingOn,
      setMappingOn,
      lastPhysicalKey,
    }),
    [apply, commitNow, inputRef, mappingAvailable, mappingOn, setMappingOn, lastPhysicalKey],
  );
}
