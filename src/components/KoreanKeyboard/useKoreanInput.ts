// useKoreanInput: types 2-beolsik Hangul into an ordinary <input>/<textarea>
// from the on-screen keyboard and (on a PC) from the physical keys (PLAN §6).
//
// - The field stays the source of truth: grading reads its value as usual.
//   Each key edits the value through the browser's own editing (insertText, so
//   Ctrl+Z still works), or the native setter plus an `input` event as a
//   fallback, so React's onInput/onChange run. The caret goes after the syllable.
// - Physical mapping: KeyA–KeyZ (by position, whatever the OS layout) become
//   jamo, with Shift for ㅃ ㅉ ㄸ ㄲ ㅆ ㅒ ㅖ. Backspace while composing removes
//   one jamo. Any other key ends the syllable and does its normal thing.
//   See keyDecision.ts. Ctrl+Space flips the 한/EN chip from the keyboard.
// - When the OS Korean IME is active (isComposing / 'Process' / keyCode 229 /
//   a Hangul e.key), the hook ends its syllable and lets the IME work.
// - The field is passed as an element (not a ref object), so the listeners
//   follow it when it mounts late or is swapped (KoreanKeyboardDock).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSettings } from '../../lib/settings/index.ts';
import { usePcKeyboardDevice } from './device.ts';
import { decideKey, isMappingToggleKey } from './keyDecision.ts';
import {
  applyKey,
  commitSession,
  exceedsMaxLength,
  isComposingIn,
  minimalEdit,
  type FieldState,
  type InputSession,
  type KeyAction,
} from './inputModel.ts';

export type KoreanField = HTMLInputElement | HTMLTextAreaElement;

/** Which language the physical keys type in a field at first (the 한/EN chip). */
export type MappingDefault = 'ko' | 'en';

export interface UseKoreanInputOptions {
  /**
   * Runs after the on-screen Enter key (the syllable is committed first).
   * Return false to fall back to the default: a new line in a textarea, or
   * submitting the input's form. Without it the default is used.
   */
  onEnter?: () => boolean | void;
  /** False while the field must not change (e.g. answered). Default true. */
  enabled?: boolean;
  /** The chip's first state for this kind of field. Default 'ko'. */
  defaultMapping?: MappingDefault;
  /**
   * Fields with the same key share the chip's state until the page reloads
   * (e.g. 'answer' for every typing exercise). Default: the defaultMapping.
   */
  mappingKey?: string;
}

export interface KoreanInputApi {
  /** On-screen letter key. */
  typeJamo(jamo: string): void;
  /** On-screen Backspace: one jamo while composing, otherwise one character. */
  backspace(): void;
  /** On-screen Space. */
  space(): void;
  /** On-screen Enter: ends the syllable, then onEnter (or a new line / form submit). */
  enter(): void;
  /** Ends the syllable being composed (the text stays). */
  commit(): void;
  /** True while a syllable is being composed at the caret. */
  isComposing(): boolean;
  /** The physical key mapping can be used here (PC + Settings). */
  mappingAvailable: boolean;
  /** The physical key mapping is on now (the 한/EN chip). */
  mappingOn: boolean;
  setMappingOn(on: boolean): void;
  /** The last physical key that typed a jamo, so the on-screen key can light up. `n` counts presses. */
  lastPhysicalKey: { code: string; n: number } | null;
}

// The 한/EN chip is a temporary switch per kind of field: it holds across
// exercises until the page reloads.
const mappingMemory = new Map<string, boolean>();

function readField(el: KoreanField): FieldState {
  const len = el.value.length;
  return { value: el.value, selectionStart: el.selectionStart ?? len, selectionEnd: el.selectionEnd ?? len };
}

/** Applies the edit through the browser's editing, so native undo keeps working. False if it couldn't. */
function editNatively(el: KoreanField, before: string, value: string): boolean {
  if (document.activeElement !== el || typeof document.execCommand !== 'function') return false;
  const edit = minimalEdit(before, value);
  try {
    el.setSelectionRange(edit.start, edit.end);
    const ok = edit.insert
      ? document.execCommand('insertText', false, edit.insert)
      : document.execCommand('delete', false);
    return ok && el.value === value;
  } catch {
    return false;
  }
}

function writeField(el: KoreanField, value: string, caret: number): void {
  const before = el.value;
  if (before !== value && !editNatively(el, before, value)) {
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

function canType(el: KoreanField | null, enabled: boolean): el is KoreanField {
  return !!el && enabled && !el.readOnly && !el.disabled;
}

export function useKoreanInput(field: KoreanField | null, options: UseKoreanInputOptions = {}): KoreanInputApi {
  const enabled = options.enabled ?? true;
  const defaultMapping = options.defaultMapping ?? 'ko';
  const mappingKey = options.mappingKey ?? defaultMapping;
  const { settings } = useSettings();
  const device = usePcKeyboardDevice();
  const mappingAvailable = device && settings.physicalKeyMapping !== false;
  const [mappingOn, setMappingOnState] = useState(() => mappingMemory.get(mappingKey) ?? defaultMapping === 'ko');
  const [lastPhysicalKey, setLastPhysicalKey] = useState<{ code: string; n: number } | null>(null);
  const sessionRef = useRef<InputSession | null>(null);
  const enabledRef = useRef(enabled);
  const onEnterRef = useRef(options.onEnter);
  const pressesRef = useRef(0);

  useEffect(() => {
    enabledRef.current = enabled;
    onEnterRef.current = options.onEnter;
  });

  /**
   * Applies a key to the field: 'typed', 'full' (it would pass the field's
   * maxlength, so nothing changes, like a native maxlength) or 'no' (the field
   * can't take keys now).
   */
  const apply = useCallback(
    (action: KeyAction, focus: boolean): 'typed' | 'full' | 'no' => {
      const el = field;
      if (!canType(el, enabledRef.current)) return 'no';
      if (focus && document.activeElement !== el) el.focus({ preventScroll: true });
      const before = readField(el);
      const r = applyKey(sessionRef.current, before, action);
      // Checked first: a native insertText would be cut short by maxlength and the fallback would then go past it.
      if (exceedsMaxLength(before.value, r.value, el.maxLength)) return 'full';
      sessionRef.current = r.session;
      writeField(el, r.value, r.caret);
      return 'typed';
    },
    [field],
  );

  const commitNow = useCallback(() => {
    sessionRef.current = commitSession(sessionRef.current);
  }, []);

  // A new field starts a new session. Clicking into the field or leaving it ends the syllable (like the OS IME).
  useEffect(() => {
    sessionRef.current = null;
    if (!field) return;
    field.addEventListener('blur', commitNow);
    field.addEventListener('mousedown', commitNow);
    return () => {
      field.removeEventListener('blur', commitNow);
      field.removeEventListener('mousedown', commitNow);
    };
  }, [field, commitNow]);

  // Physical QWERTY → 2-beolsik. A native listener on the field runs before React's
  // onKeyDown, so the field's Enter handler still sees Enter (after the commit).
  const physicalOn = mappingAvailable && mappingOn && enabled;
  useEffect(() => {
    if (!field || !physicalOn) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const d = decideKey(e, isComposingIn(sessionRef.current, readField(field)));
      switch (d.kind) {
        case 'ignore':
          return;
        case 'jamo': {
          const done = apply({ type: 'jamo', jamo: d.jamo }, false);
          // 'full' still cancels the key, so a Latin letter doesn't fill the last place.
          if (done !== 'no') e.preventDefault();
          if (done === 'typed') {
            pressesRef.current += 1;
            setLastPhysicalKey({ code: e.code, n: pressesRef.current });
          }
          return;
        }
        case 'backspace':
          if (apply({ type: 'backspace' }, false) !== 'no') e.preventDefault();
          return;
        case 'ime':
        case 'commit':
          // Space, Enter, punctuation, arrows, shortcuts, the OS IME: end the syllable, then the browser does the rest.
          commitNow();
          return;
      }
    };
    const node: HTMLElement = field; // one overload set for <input> and <textarea>
    node.addEventListener('keydown', onKeyDown);
    return () => node.removeEventListener('keydown', onKeyDown);
  }, [field, physicalOn, apply, commitNow]);

  const setMappingOn = useCallback(
    (on: boolean) => {
      mappingMemory.set(mappingKey, on);
      setMappingOnState(on);
    },
    [mappingKey],
  );

  // Ctrl+Space flips the 한/EN chip (the chip is not a Tab stop). Works with the mapping on or off.
  const mappingOnRef = useRef(mappingOn);
  useEffect(() => {
    mappingOnRef.current = mappingOn;
  });
  const toggleOn = mappingAvailable && enabled;
  useEffect(() => {
    if (!field || !toggleOn) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (!isMappingToggleKey(e)) return;
      e.preventDefault();
      commitNow();
      const next = !mappingOnRef.current;
      mappingOnRef.current = next; // a second press before the re-render flips it back
      setMappingOn(next);
    };
    const node: HTMLElement = field;
    node.addEventListener('keydown', onKeyDown);
    return () => node.removeEventListener('keydown', onKeyDown);
  }, [field, toggleOn, commitNow, setMappingOn]);

  return useMemo<KoreanInputApi>(
    () => ({
      typeJamo: (jamo) => void apply({ type: 'jamo', jamo }, true),
      backspace: () => void apply({ type: 'backspace' }, true),
      space: () => void apply({ type: 'char', ch: ' ' }, true),
      enter: () => {
        const el = field;
        if (!canType(el, enabledRef.current)) return;
        commitNow();
        if (onEnterRef.current && onEnterRef.current() !== false) return;
        // Default Enter: a new line in a textarea, the form's submit in an input.
        if (el instanceof HTMLTextAreaElement) apply({ type: 'char', ch: '\n' }, true);
        else el.form?.requestSubmit();
      },
      commit: commitNow,
      isComposing: () => !!field && isComposingIn(sessionRef.current, readField(field)),
      mappingAvailable,
      mappingOn,
      setMappingOn,
      lastPhysicalKey,
    }),
    [apply, commitNow, field, mappingAvailable, mappingOn, setMappingOn, lastPhysicalKey],
  );
}
