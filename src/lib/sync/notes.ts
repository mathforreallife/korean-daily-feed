// Feedback notes from the More menu (PLAN §16): questions, problem reports,
// "I don't need this word". Queued in the outbox and inserted into
// feedback_notes; the nightly generator reads them and marks them handled.

import { OUTBOX, withStores } from './idb.ts';
import { addToOutbox, triggerFlush, type NoteKind, type NoteRow } from './outbox.ts';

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

const KINDS: readonly NoteKind[] = ['question', 'problem', 'not_needed', 'other'];

/** Queue a note for feedback_notes. The id is made here, so a re-send is ignored by the server. */
export async function recordNote(n: NoteInput): Promise<void> {
  const row: NoteRow = {
    id: crypto.randomUUID(),
    lesson_id: n.lessonId,
    exercise_id: n.exerciseId,
    refs: [...new Set(n.refs)],
    kind: KINDS.includes(n.kind) ? n.kind : 'other',
    // Array.from counts code points, so a cut never splits a surrogate pair.
    text: Array.from(n.text.trim()).slice(0, MAX_NOTE_LENGTH).join(''),
    created_at: new Date().toISOString(),
  };
  await withStores(OUTBOX, 'readwrite', (tx) => addToOutbox(tx, { kind: 'note', row }));
  triggerFlush();
}
