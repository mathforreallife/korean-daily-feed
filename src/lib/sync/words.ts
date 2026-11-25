// Words marked as unknown with the highlighter (PLAN §17 "Mark a word you don't know").
//
// saveWord, in one IndexedDB transaction:
// - queues a my_words row (source 'lesson', id made on the device), unless the
//   same word is already waiting to be saved. The server ignores a word the
//   learner already has (unique hangul per learner), so duplicates are fine;
// - sets "Practise more next time" on 'word:<wordId>' when the word is in the
//   word bank (so it comes back in the review and the next lessons);
// - queues a feedback note kind 'unknown_word' for the nightly generator.
// unsaveWord undoes all of it (the my_words row only when this save created it).

import { applyFlag, localDate } from '../review/index.ts';
import { OUTBOX, PROGRESS, withStores } from './idb.ts';
import { noteRow } from './notes.ts';
import { addToOutbox, exclusive, readOutbox, triggerFlush } from './outbox.ts';
import { restoreSnapshotsIn, stepProgressIn, type FlagUndo } from './progress.ts';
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
  /** The my_words id this save used. */
  readonly id: string;
  readonly hangul: string;
  /** False when the same word was already waiting to be saved: unsaving then leaves that row alone. */
  readonly created: boolean;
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
  const id = crypto.randomUUID();
  const note = noteRow({
    lessonId: w.lessonId,
    exerciseId: w.exerciseId,
    refs: wordRef === null ? [] : [wordRef],
    kind: 'unknown_word',
    text: english === '' ? hangul : `${hangul} = ${english}`,
  });

  // Run between flushes and after any unsave still waiting, like unsaveWord:
  // otherwise a save could take a row that is being sent (or is about to be
  // deleted by a queued unsave) for its own, and the word would never arrive.
  const { created, snapshots } = await exclusive(() => withStores([PROGRESS, OUTBOX], 'readwrite', async (tx) => {
    const waiting = (await readOutbox(tx)).some((op) => op.kind === 'my_word' && op.row.hangul === hangul);
    if (!waiting) {
      addToOutbox(tx, {
        kind: 'my_word',
        row: { id, hangul, english, source: 'lesson', matched_word_id: wordId, lesson_id: w.lessonId, created_at: nowIso },
      });
    }
    addToOutbox(tx, { kind: 'note', row: note });
    const snaps =
      wordRef === null
        ? []
        : await stepProgressIn(tx, [wordRef], (p) => applyFlag(p, 'practise_more', today, nowIso), nowIso, today);
    return { created: !waiting, snapshots: snaps };
  }));
  triggerFlush();
  return {
    id,
    hangul,
    created,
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
 * - the my_words row is removed only when this save created it: a row still
 *   waiting in the outbox is dropped there, and a delete by its id is queued
 *   too (a no-op if it never reached the server; a word the learner already
 *   had is never touched, because the server kept that row's own id);
 * - the word's progress goes back exactly to before the save;
 * - the 'unknown_word' note is dropped if it hasn't been sent; otherwise an
 *   'other' note tells the generator to ignore it.
 * Runs between flushes, so a row can't be half sent while it is cancelled.
 * Calling it twice with the same token does nothing the second time.
 */
export async function unsaveWord(token: SavedWordUndo): Promise<void> {
  if (undone.has(token.id)) return;
  undone.add(token.id);
  try {
    await exclusive(() =>
      withStores([PROGRESS, OUTBOX], 'readwrite', async (tx) => {
        const ops = await readOutbox(tx);
        const outbox = tx.objectStore(OUTBOX);
        if (token.created) {
          for (const op of ops) if (op.kind === 'my_word' && op.row.id === token.id) outbox.delete(op.seq);
          addToOutbox(tx, { kind: 'my_word_delete', id: token.id });
        }
        const note = ops.find((op) => op.kind === 'note' && op.row.id === token.noteId);
        if (note) {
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
      }),
    );
  } catch (err) {
    undone.delete(token.id);
    throw err;
  }
  triggerFlush();
}

/** Tests only: forget which tokens were undone. */
export function __resetUnsavedForTests(): void {
  undone.clear();
}
