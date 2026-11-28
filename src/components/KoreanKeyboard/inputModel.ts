// The pure model behind useKoreanInput (PLAN §6): a 2-beolsik composer that
// lives at the caret of an ordinary text field.
//
// The field's value is always `composer text + suffix`, with the caret right
// after the composer text. If the field no longer looks like that (the learner
// pasted, moved the caret, typed with the OS keyboard...), the session is
// rebuilt from the field: everything before the caret becomes committed text,
// everything after the selection becomes the suffix (so a selection is replaced).

import {
  backspace,
  commit,
  composerText,
  emptyComposer,
  isComposing,
  typeChar,
  typeJamo,
  type ComposerState,
} from '../../lib/hangul/index.ts';

/** What the hook reads from the text field. */
export interface FieldState {
  value: string;
  selectionStart: number;
  selectionEnd: number;
}

/** The composer at the caret plus the text after the caret. */
export interface InputSession {
  composer: ComposerState;
  suffix: string;
}

export type KeyAction =
  /** One compatibility jamo from a letter key. */
  | { type: 'jamo'; jamo: string }
  /** Any other character (space, punctuation): ends the syllable and is inserted. */
  | { type: 'char'; ch: string }
  /** Removes one jamo while composing, otherwise one character (or the selection). */
  | { type: 'backspace' }
  /** Ends the syllable being composed without changing the text. */
  | { type: 'commit' };

export interface ApplyResult {
  session: InputSession;
  /** The field's new value. */
  value: string;
  /** Where the caret goes (a UTF-16 index, as setSelectionRange wants). */
  caret: number;
}

/**
 * True when a key's result would go past the field's maxlength (-1 = none).
 * The key then does nothing, like a native maxlength. An edit that doesn't
 * make the text longer (각 → 갂, Backspace) is always allowed.
 */
export function exceedsMaxLength(before: string, after: string, maxLength: number): boolean {
  return maxLength >= 0 && after.length > maxLength && after.length > before.length;
}

/** The whole text a session stands for. */
export function sessionValue(s: InputSession): string {
  return composerText(s.composer) + s.suffix;
}

/** The caret position for a session: right after the composer text. */
export function sessionCaret(s: InputSession): number {
  return composerText(s.composer).length;
}

/** True when the field still shows exactly this session, with a collapsed caret in place. */
export function isInSync(s: InputSession | null, f: FieldState): s is InputSession {
  if (!s) return false;
  return f.selectionStart === f.selectionEnd && f.selectionStart === sessionCaret(s) && f.value === sessionValue(s);
}

/** True when the session is in sync with the field and a syllable is being composed. */
export function isComposingIn(s: InputSession | null, f: FieldState): boolean {
  return isInSync(s, f) && isComposing(s.composer);
}

function clamp(n: number, max: number): number {
  return Math.min(Math.max(Number.isFinite(n) ? n : max, 0), max);
}

/** A fresh session from the field: text before the selection is committed, text after it is the suffix. */
export function sessionFromField(f: FieldState): InputSession {
  const a = clamp(f.selectionStart, f.value.length);
  const b = clamp(f.selectionEnd, f.value.length);
  const start = Math.min(a, b);
  const end = Math.max(a, b);
  return { composer: { ...emptyComposer(), committed: f.value.slice(0, start) }, suffix: f.value.slice(end) };
}

/** Applies one key to the field. Rebuilds the session from the field first if they drifted apart. */
export function applyKey(prev: InputSession | null, f: FieldState, action: KeyAction): ApplyResult {
  const synced = isInSync(prev, f);
  // Ending a syllable never changes the text (and must not delete a selection).
  if (action.type === 'commit' && !synced) {
    return { session: sessionFromField({ ...f, selectionStart: f.selectionEnd }), value: f.value, caret: f.selectionEnd };
  }
  const base = synced ? prev : sessionFromField(f);
  // A selection that is replaced by "nothing" (backspace) is already gone in `base`.
  const deletedSelection = !synced && f.selectionStart !== f.selectionEnd;
  let composer: ComposerState;
  switch (action.type) {
    case 'jamo':
      composer = typeJamo(base.composer, action.jamo);
      break;
    case 'char':
      composer = typeChar(base.composer, action.ch);
      break;
    case 'backspace':
      composer = deletedSelection ? base.composer : backspace(base.composer);
      break;
    case 'commit':
      composer = commit(base.composer);
      break;
  }
  const session: InputSession = { composer, suffix: base.suffix };
  return { session, value: sessionValue(session), caret: sessionCaret(session) };
}

/** Ends the syllable being composed, keeping the text. Null stays null. */
export function commitSession(s: InputSession | null): InputSession | null {
  return s ? { ...s, composer: commit(s.composer) } : null;
}

/** One replace operation that turns `before` into `after`. */
export interface TextEdit {
  /** Start of the replaced range in `before`. */
  start: number;
  /** End of the replaced range in `before`. */
  end: number;
  /** The text that goes in its place. */
  insert: string;
}

const isHigh = (s: string, i: number) => {
  const c = s.charCodeAt(i);
  return c >= 0xd800 && c <= 0xdbff;
};
const isLow = (s: string, i: number) => {
  const c = s.charCodeAt(i);
  return c >= 0xdc00 && c <= 0xdfff;
};

/**
 * The smallest single replacement from `before` to `after` (common prefix and
 * suffix kept), never splitting a surrogate pair. Applying it through the
 * browser's own editing (insertText) keeps native undo working.
 */
export function minimalEdit(before: string, after: string): TextEdit {
  let start = 0;
  const max = Math.min(before.length, after.length);
  while (start < max && before[start] === after[start]) start++;
  if (start > 0 && isHigh(before, start - 1)) start--;
  let endB = before.length;
  let endA = after.length;
  while (endB > start && endA > start && before[endB - 1] === after[endA - 1]) {
    endB--;
    endA--;
  }
  if (endB < before.length && isLow(before, endB)) {
    endB++;
    endA++;
  }
  return { start, end: endB, insert: after.slice(start, endA) };
}
