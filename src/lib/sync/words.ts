// Words marked as unknown with the highlighter (PLAN §17 "Mark a word you don't know").
//
// saveWord, in one IndexedDB transaction:
// - queues its own my_words row (source 'lesson', id made on the device). The
//   server ignores a word the learner already has (unique hangul per learner),
//   so saving the same word again is fine;
// - sets "Practise more next time" on 'word:<wordId>' when the word is in the
//   word bank (so it comes back in the review and the next lessons);
// - queues a feedback note kind 'unknown_word' for the nightly generator.
// unsaveWord undoes all of it.
//
// Both write to IndexedDB at once, like every other write: they never wait for
// a running flush (a slow request must not keep a saved word off the device).
// Rows a flush may be sending right now are handled by queueing a delete by id.

import { applyFlag, localDate } from '../review/index.ts';
import { OUTBOX, PROGRESS, withStores } from './idb.ts';
import { noteRow } from './notes.ts';
import { addToOutbox, maybeSending, readOutbox, triggerFlush, type MyWordRow } from './outbox.ts';
import { restoreSnapshotsIn, stepProgressIn, type FlagUndo, type Snapshot } from './progress.ts';
import { parseRef } from './refs.ts';

export interface SaveWordInput {
  lessonId: string | null;
  exerciseId: string | null;
  /** The word as shown in the sentence (an eojeol or its dictionary form). */
  hangul: string;
  english: string;
  /** The word-bank id ('w0001', or 'word:w0001'), or null when it isn't in the word bank. */
  wordId: string | null;
}

/**
 * Undo token for saveWord. Treat it as opaque; it is a plain,
 * structured-cloneable object, so it can be kept in React state.
 */
export interface SavedWordUndo {
  /** The id of the my_words row this save queued. */
  readonly id: string;
  readonly hangul: string;
  /** The practise_more flag to undo, or null when the word isn't in the word bank. */
  readonly flag: FlagUndo | null;
  readonly noteId: string;
  readonly lessonId: string | null;
  readonly exerciseId: string | null;
}

/** 'w0001' or 'word:w0001' → 'w0001'; anything else (another item type, blank) → null. */
function wordBankId(wordId: string | null): string | null {
  if (wordId === null) return null;
  const id = wordId.trim();
  if (id === '') return null;
  if (!id.includes(':')) return id;
  const key = parseRef(id);
  return key?.item_type === 'word' ? key.item_id : null;
}

/**
 * Rows saved on this page and not unsaved, by id. When the same word is saved
 * twice, the server keeps only the first row; unsaving that one must not take
 * the word away from the other save (see unsaveWord).
 */
const live = new Map<string, MyWordRow>();

/** Save a word the learner marked as unknown. Throws on an empty word. */
export async function saveWord(w: SaveWordInput): Promise<SavedWordUndo> {
  const hangul = w.hangul.normalize('NFC').trim();
  if (hangul === '') throw new Error('saveWord: the word is empty');
  const english = w.english.trim();
  const now = new Date();
  const nowIso = now.toISOString();
  const today = localDate(now);
  const wordId = wordBankId(w.wordId);
  const wordRef = wordId === null ? null : `word:${wordId}`;
  const row: MyWordRow = {
    id: crypto.randomUUID(),
    hangul,
    english,
    source: 'lesson',
    matched_word_id: wordId,
    lesson_id: w.lessonId,
    created_at: nowIso,
  };
  const note = noteRow({
    lessonId: w.lessonId,
    exerciseId: w.exerciseId,
    refs: wordRef === null ? [] : [wordRef],
    kind: 'unknown_word',
    text: english === '' ? hangul : `${hangul} = ${english}`,
  });

  // Live from the call on, so an unsave of the same word that runs after this
  // transaction always sees it (transactions run in the order they are made).
  live.set(row.id, row);
  let snapshots: Snapshot[];
  try {
    snapshots = await withStores([PROGRESS, OUTBOX], 'readwrite', async (tx) => {
      addToOutbox(tx, { kind: 'my_word', row });
      addToOutbox(tx, { kind: 'note', row: note });
      return wordRef === null
        ? []
        : stepProgressIn(tx, [wordRef], (p) => applyFlag(p, 'practise_more', today, nowIso), nowIso, today);
    });
  } catch (err) {
    live.delete(row.id);
    throw err;
  }
  triggerFlush();
  return {
    id: row.id,
    hangul,
    flag: wordRef === null ? null : { snapshots },
    noteId: note.id,
    lessonId: w.lessonId,
    exerciseId: w.exerciseId,
  };
}

/** Tokens already undone on this page, so a double tap can't undo twice. */
const undone = new Set<string>();

/**
 * Undo saveWord:
 * - this save's my_words row is dropped from the outbox if it is still there,
 *   and a delete by its id is queued too (it may have been sent, or be on its
 *   way now; a no-op if it never reached the server. A word the learner
 *   already had is never touched, because the server kept that row's own id);
 * - another live save of the same word on this page queues its row again
 *   after that delete, since the server may have kept only our row for both;
 * - the word's progress goes back exactly to before the save;
 * - the 'unknown_word' note is dropped if it hasn't been sent; otherwise an
 *   'other' note tells the generator to ignore it.
 * Calling it twice with the same token does nothing the second time.
 */
export async function unsaveWord(token: SavedWordUndo): Promise<void> {
  if (undone.has(token.id)) return;
  undone.add(token.id);
  // Not live from here on, so an unsave of another save running at the same
  // time doesn't queue this row again.
  const row = live.get(token.id);
  live.delete(token.id);
  try {
    await withStores([PROGRESS, OUTBOX], 'readwrite', async (tx) => {
      const ops = await readOutbox(tx);
      const outbox = tx.objectStore(OUTBOX);
      const dropRow = (id: string) => {
        for (const op of ops) if (op.kind === 'my_word' && op.row.id === id) outbox.delete(op.seq);
      };
      dropRow(token.id);
      addToOutbox(tx, { kind: 'my_word_delete', id: token.id });
      for (const other of live.values()) {
        if (other.hangul !== token.hangul) continue;
        dropRow(other.id);
        addToOutbox(tx, { kind: 'my_word', row: other });
      }
      const note = ops.find((op) => op.kind === 'note' && op.row.id === token.noteId);
      if (note && !maybeSending(note.seq)) {
        outbox.delete(note.seq);
      } else {
        addToOutbox(tx, {
          kind: 'note',
          row: noteRow({
            lessonId: token.lessonId,
            exerciseId: token.exerciseId,
            refs: token.flag?.snapshots.map((s) => s.ref) ?? [],
            kind: 'other',
            text: `Un-marked ${token.hangul}: not an unknown word after all (ignore the unknown_word note).`,
          }),
        });
      }
      if (token.flag) await restoreSnapshotsIn(tx, token.flag.snapshots);
    });
  } catch (err) {
    undone.delete(token.id);
    if (row) live.set(token.id, row);
    throw err;
  }
  triggerFlush();
}

/** Tests only: forget which tokens were undone and which saves are live. */
export function __resetUnsavedForTests(): void {
  undone.clear();
  live.clear();
}
