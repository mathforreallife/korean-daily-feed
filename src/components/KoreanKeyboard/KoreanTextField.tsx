// Reusable Korean text fields (PLAN §5, §6): use these for every field the
// learner types Korean into (typing exercises, My words, the check-in).
//
// - IME-safe: Enter never submits while the iPhone / OS Korean keyboard is
//   composing (isComposing, keyCode 229, or between compositionstart and
//   compositionend). commit() ends any composition before the value is read,
//   and returns it in NFC.
// - iPhone: lang="ko", no autocorrect / capitalisation / spellcheck (unless
//   `mixed`), 16px+ text (global.css), and the field stays above the iOS
//   keyboard (keyboardViewport.ts).
// - PC with a mouse and no touch: the on-screen 2-beolsik keyboard under the
//   field and the physical key mapping (or only the 한/EN chip when the
//   on-screen keyboard is off in Settings).
// - Several Korean fields in one form: wrap them in <KoreanKeyboardDock>, which
//   shows one keyboard that types into the last focused Korean field. Fields
//   for English (a meaning, an API key) are plain inputs and don't register.
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CompositionEvent,
  type FocusEvent,
  type InputHTMLAttributes,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
  type TextareaHTMLAttributes,
} from 'react';
import { useSettings } from '../../lib/settings/index.ts';
import { useKeepAboveKeyboard } from '../../lib/ui/index.ts';
import { usePcKeyboardDevice } from './device.ts';
import { isImeEnter } from './keyDecision.ts';
import { KoreanKeyboard, MappingChip } from './KoreanKeyboard.tsx';
import { useKoreanInput, type KoreanField, type KoreanInputApi, type MappingDefault } from './useKoreanInput.ts';

/** What a parent can do with a Korean field (pass `ref`). */
export interface KoreanFieldHandle {
  /** The <input> / <textarea>, once mounted. */
  readonly element: KoreanField | null;
  /**
   * Ends any composition (the iPhone / OS IME and the PC keyboard's syllable)
   * and returns the value in NFC. A focused field stays focused, so on iPhone
   * the keyboard stays open when this runs inside a tap.
   */
  commit(): string;
  /** True while the OS IME or the PC keyboard is composing a syllable. */
  isComposing(): boolean;
  focus(): void;
  /** Scrolls the field (or its keepInView region) above the iPhone keyboard again, e.g. after a message appeared above it. */
  keepInView(): void;
}

interface KoreanFieldOptions {
  ref?: Ref<KoreanFieldHandle>;
  /**
   * Submit with the NFC value. An input: a plain Enter (never while composing)
   * and the on-screen Enter. A textarea: Ctrl/⌘+Enter (the on-screen Enter
   * types a new line). Without it an input's Enter submits its form as usual.
   */
  onSubmit?: (value: string) => void;
  /** Show the PC on-screen keyboard / mapping for this field. Default true. */
  pcKeyboard?: boolean;
  /** The 한/EN chip's first state: 'en' for fields that are mostly English. Default 'ko'. */
  defaultMapping?: MappingDefault;
  /** Fields with the same key share the 한/EN chip's state until the page reloads. */
  mappingKey?: string;
  /** English and Korean mixed (a note): no lang="ko", and autocorrect / capitalisation stay on. */
  mixed?: boolean;
  /**
   * What to keep above the iPhone keyboard while the field is focused. Default:
   * the field. False: nothing (e.g. a field in a fixed sheet that moves itself).
   */
  keepInView?: (() => Element | null) | false;
}

type NativeInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'onSubmit' | 'type' | 'ref'>;
type NativeTextAreaProps = Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'onSubmit' | 'ref'>;

export type KoreanTextInputProps = KoreanFieldOptions & NativeInputProps;
export type KoreanTextAreaProps = KoreanFieldOptions & NativeTextAreaProps;

// ── Dock: one keyboard for several fields ────────────────────────────────────

interface DockEntry {
  /** The on-screen Enter for this field; false = default (new line / form submit). */
  onEnter(): boolean | void;
}

interface DockContextValue {
  register(el: KoreanField, entry: DockEntry): () => void;
  activate(el: KoreanField): void;
  commit(el: KoreanField): void;
  isComposing(el: KoreanField): boolean;
}

const DockContext = createContext<DockContextValue | null>(null);

export interface KoreanKeyboardDockProps {
  children: ReactNode;
  /** The 한/EN chip's first state. Default 'ko'. */
  defaultMapping?: MappingDefault;
  mappingKey?: string;
  /** Hides the keyboard and stops the mapping. */
  disabled?: boolean;
}

/**
 * Shows one PC keyboard under `children` for every KoreanTextInput /
 * KoreanTextArea inside it (e.g. several "new word" rows). It types into the
 * last focused one; the first one until then.
 */
export function KoreanKeyboardDock({ children, defaultMapping, mappingKey, disabled = false }: KoreanKeyboardDockProps) {
  const entries = useRef(new Map<KoreanField, DockEntry>());
  const [active, setActive] = useState<KoreanField | null>(null);
  const activeEnter = useCallback((): boolean | void => {
    const entry = active ? entries.current.get(active) : undefined;
    return entry ? entry.onEnter() : false;
  }, [active]);
  const input = useKoreanInput(active, { enabled: !disabled, defaultMapping, mappingKey, onEnter: activeEnter });
  const inputRef = useRef<KoreanInputApi>(input);
  const activeRef = useRef<KoreanField | null>(active);
  useEffect(() => {
    inputRef.current = input;
    activeRef.current = active;
  });

  const ctx = useMemo<DockContextValue>(
    () => ({
      register(el, entry) {
        entries.current.set(el, entry);
        setActive((a) => a ?? el);
        return () => {
          entries.current.delete(el);
          setActive((a) => (a === el ? (entries.current.keys().next().value ?? null) : a));
        };
      },
      activate(el) {
        if (entries.current.has(el)) setActive(el);
      },
      commit(el) {
        if (activeRef.current === el) inputRef.current.commit();
      },
      isComposing(el) {
        return activeRef.current === el && inputRef.current.isComposing();
      },
    }),
    [],
  );

  return (
    <DockContext.Provider value={ctx}>
      {children}
      <PcKeyboardArea input={input} disabled={disabled || !active} />
    </DockContext.Provider>
  );
}

// ── The keyboard under a field ───────────────────────────────────────────────

/** The on-screen keyboard on a PC, only the 한/EN chip when Settings turned the keyboard off, nothing on touch devices. */
export function PcKeyboardArea({ input, disabled = false }: { input: KoreanInputApi; disabled?: boolean }) {
  const device = usePcKeyboardDevice();
  const { settings } = useSettings();
  if (!device || disabled) return null;
  if (settings.pcKeyboard === false) return input.mappingAvailable ? <MappingChip input={input} alone /> : null;
  return <KoreanKeyboard input={input} />;
}

// ── Shared field logic ───────────────────────────────────────────────────────

interface NativeHandlers<E extends KoreanField> {
  readOnly?: boolean;
  disabled?: boolean;
  onKeyDown?: (e: KeyboardEvent<E>) => void;
  onFocus?: (e: FocusEvent<E>) => void;
  onCompositionStart?: (e: CompositionEvent<E>) => void;
  onCompositionEnd?: (e: CompositionEvent<E>) => void;
}

function useKoreanField<E extends KoreanField>(
  options: KoreanFieldOptions,
  native: NativeHandlers<E>,
  multiline: boolean,
) {
  const { ref, onSubmit, pcKeyboard = true, defaultMapping, mappingKey, keepInView } = options;
  // The element as state (hooks re-attach to it) and as a ref (the handle works
  // from the parent's first effect, before the state update has rendered).
  const [el, setElState] = useState<E | null>(null);
  const elRef = useRef<E | null>(null);
  const setEl = useCallback((node: E | null) => {
    elRef.current = node;
    setElState(node);
  }, []);
  const composingRef = useRef(false);
  const dock = useContext(DockContext);
  const docked = !!dock && pcKeyboard;
  const enabled = !native.readOnly && !native.disabled;
  const submitRef = useRef(onSubmit);
  const commitRef = useRef<() => string>(() => '');
  useEffect(() => {
    submitRef.current = onSubmit;
  });

  // The on-screen Enter: submit an input that has onSubmit; otherwise the default.
  const onScreenEnter = useCallback((): boolean | void => {
    const submit = submitRef.current;
    if (multiline || !submit) return false;
    submit(commitRef.current());
  }, [multiline]);

  const own = useKoreanInput(docked || !pcKeyboard ? null : el, {
    enabled,
    defaultMapping,
    mappingKey,
    onEnter: onScreenEnter,
  });

  const commit = useCallback((): string => {
    const el = elRef.current;
    if (!el) return '';
    if (composingRef.current) {
      // iOS doesn't end the composition when a button is tapped: blurring does.
      // Focus comes straight back, inside the same tap, so the keyboard stays.
      const focused = document.activeElement === el;
      el.blur();
      composingRef.current = false;
      if (focused) el.focus({ preventScroll: true });
    }
    if (docked) dock.commit(el);
    else own.commit();
    return el.value.normalize('NFC');
  }, [docked, dock, own]);

  useEffect(() => {
    commitRef.current = commit;
  });

  const isComposing = useCallback(() => {
    const el = elRef.current;
    return composingRef.current || (!!el && (docked ? dock.isComposing(el) : own.isComposing()));
  }, [docked, dock, own]);

  // Register with the dock (it types into the last focused field).
  const enterRef = useRef(onScreenEnter);
  useEffect(() => {
    enterRef.current = onScreenEnter;
  });
  useLayoutEffect(() => {
    if (!docked || !el) return;
    return dock.register(el, { onEnter: () => enterRef.current() });
  }, [docked, dock, el]);

  const keep = useKeepAboveKeyboard(el, keepInView === false ? undefined : keepInView, keepInView !== false && enabled);

  useImperativeHandle(
    ref,
    () => ({
      get element() {
        return elRef.current;
      },
      commit,
      isComposing,
      focus: () => elRef.current?.focus(),
      keepInView: keep,
    }),
    [commit, isComposing, keep],
  );

  const handlers = {
    onCompositionStart: (e: CompositionEvent<E>) => {
      composingRef.current = true;
      native.onCompositionStart?.(e);
    },
    onCompositionEnd: (e: CompositionEvent<E>) => {
      composingRef.current = false;
      native.onCompositionEnd?.(e);
    },
    onFocus: (e: FocusEvent<E>) => {
      if (docked) dock.activate(e.currentTarget);
      native.onFocus?.(e);
    },
    onKeyDown: (e: KeyboardEvent<E>) => {
      native.onKeyDown?.(e);
      if (e.defaultPrevented || e.key !== 'Enter') return;
      // Enter that commits a Hangul syllable is part of composition, not a submit.
      if (isImeEnter({ isComposing: e.nativeEvent.isComposing, keyCode: e.keyCode }, composingRef.current)) return;
      if (multiline && !(e.ctrlKey || e.metaKey)) return; // a new line
      const submit = submitRef.current;
      if (!submit) return;
      e.preventDefault();
      submit(commit());
    },
  };

  const keyboard = !docked && pcKeyboard ? <PcKeyboardArea input={own} disabled={!enabled} /> : null;
  return { setEl, handlers, keyboard };
}

/** Attributes for typing Korean on iPhone (or mixed English and Korean). */
function langAttrs(mixed: boolean | undefined) {
  return mixed
    ? {}
    : ({ lang: 'ko', autoCapitalize: 'off', autoCorrect: 'off', spellCheck: false } as const);
}

/** A one-line Korean field. See the top of this file. */
export function KoreanTextInput({
  ref,
  onSubmit,
  pcKeyboard,
  defaultMapping,
  mappingKey,
  mixed,
  keepInView,
  onKeyDown,
  onFocus,
  onCompositionStart,
  onCompositionEnd,
  ...rest
}: KoreanTextInputProps) {
  const { setEl, handlers, keyboard } = useKoreanField<HTMLInputElement>(
    { ref, onSubmit, pcKeyboard, defaultMapping, mappingKey, mixed, keepInView },
    { readOnly: rest.readOnly, disabled: rest.disabled, onKeyDown, onFocus, onCompositionStart, onCompositionEnd },
    false,
  );
  return (
    <>
      <input
        ref={setEl}
        type="text"
        inputMode="text"
        autoComplete="off"
        enterKeyHint={onSubmit ? 'done' : undefined}
        {...langAttrs(mixed)}
        {...rest}
        {...handlers}
      />
      {keyboard}
    </>
  );
}

/** A multi-line Korean (or mixed) field. See the top of this file. */
export function KoreanTextArea({
  ref,
  onSubmit,
  pcKeyboard,
  defaultMapping,
  mappingKey,
  mixed,
  keepInView,
  onKeyDown,
  onFocus,
  onCompositionStart,
  onCompositionEnd,
  ...rest
}: KoreanTextAreaProps) {
  const { setEl, handlers, keyboard } = useKoreanField<HTMLTextAreaElement>(
    { ref, onSubmit, pcKeyboard, defaultMapping, mappingKey, mixed, keepInView },
    { readOnly: rest.readOnly, disabled: rest.disabled, onKeyDown, onFocus, onCompositionStart, onCompositionEnd },
    true,
  );
  return (
    <>
      <textarea ref={setEl} {...langAttrs(mixed)} {...rest} {...handlers} />
      {keyboard}
    </>
  );
}
