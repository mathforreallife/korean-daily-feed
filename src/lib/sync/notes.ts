// Feedback notes (PLAN §16, §17): questions, problem reports, "I don't need
// this word", skipped speaking/listening exercises and words marked as unknown.
// Queued in the outbox and inserted into feedback_notes; the nightly generator
// reads them and marks them handled.

import { OUTBOX, withStores } from './idb.ts';
import { addToOutbox, maybeSending, readOutbox, triggerFlush, type NoteKind, type NoteRow } from './outbox.ts';

export type { NoteKind } from './outbox.ts';

export interface NoteInput {
  lessonId: string | null;
  exerciseId: string | null;
  refs: string[];
  kind: NoteKind;
  text: string;
}

/** The server's limit on a note's text (characters). */
export const MAX_NOTE_LENGTH = 1000;

const KINDS: readonly NoteKind[] = ['question', 'problem', 'not_needed', 'skipped', 'unknown_word', 'other'];

/** The feedback_notes row for a note. The id is made here, so a re-send is ignored by the server. */
export function noteRow(n: NoteInput): NoteRow {
  return {
    id: crypto.randomUUID(),
    lesson_id: n.lessonId,
    exercise_id: n.exerciseId,
    refs: [...new Set(n.refs)],
    kind: KINDS.includes(n.kind) ? n.kind : 'other',
    // Array.from counts code points, so a cut never splits a surrogate pair.
    text: Array.from(n.text.trim()).slice(0, MAX_NOTE_LENGTH).join(''),
    created_at: new Date().toISOString(),
  };
}

/** Queue a note for feedback_notes. Returns its id (for cancelNote). */
export async function recordNote(n: NoteInput): Promise<string> {
  const row = noteRow(n);
  await withStores(OUTBOX, 'readwrite', (tx) => addToOutbox(tx, { kind: 'note', row }));
  triggerFlush();
  return row.id;
}

/**
 * Start of the note that cancels a 'not_needed' note (undo of "I don't need
 * this word"). The daily-lesson skill matches it exactly, so don't reword it.
 */
export const UNDO_NOT_NEEDED_PREFIX = 'Undo not_needed:';

/** The text of that note: the prefix, the word, and what it means for the generator. */
export function undoNotNeededText(ko: string | null): string {
  return `${UNDO_NOT_NEEDED_PREFIX} ${ko ?? 'this word'}. I need this word after all (ignore the not_needed note).`;
}

/** Notes already cancelled on this page, so a second cancel can't send a stray follow-up. */
const cancelled = new Set<string>();

/**
 * Takes back a note (e.g. undo of "I don't need this word"), in one outbox
 * transaction:
 * - still waiting in the outbox and not being sent: it is dropped, so the
 *   generator never sees it;
 * - otherwise (sent, or maybe on its way): `followUp` is queued. The app can
 *   only insert into feedback_notes, never delete (0003_feedback.sql), so the
 *   generator has to cancel the first note by matching this one.
 * Returns what it did; a second call for the same note does nothing ('none').
 */
export async function cancelNote(noteId: string, followUp: NoteInput): Promise<'dropped' | 'followed_up' | 'none'> {
  if (cancelled.has(noteId)) return 'none';
  cancelled.add(noteId);
  let done: 'dropped' | 'followed_up';
  try {
    done = await withStores(OUTBOX, 'readwrite', async (tx) => {
      const op = (await readOutbox(tx)).find((o) => o.kind === 'note' && o.row.id === noteId);
      if (op && !maybeSending(op.seq)) {
        tx.objectStore(OUTBOX).delete(op.seq);
        return 'dropped' as const;
      }
      addToOutbox(tx, { kind: 'note', row: noteRow(followUp) });
      return 'followed_up' as const;
    });
  } catch (err) {
    cancelled.delete(noteId);
    throw err;
  }
  if (done === 'followed_up') triggerFlush();
  return done;
}

/** Tests only: forget which notes were cancelled. */
export function __resetCancelledNotesForTests(): void {
  cancelled.clear();
}
