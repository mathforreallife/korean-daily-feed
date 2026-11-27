// cancelNote: undoing "I don't need this word" must undo its effect on the
// nightly generator too (PLAN §17 "Every flag can be undone").
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { __setClientForTests } from './client.ts';
import { FakeSupabase } from './fakeSupabase.ts';
import { __resetDbForTests } from './idb.ts';
import { flushOutbox, pendingCount } from './index.ts';
import {
  __resetCancelledNotesForTests,
  cancelNote,
  recordNote,
  UNDO_NOT_NEEDED_PREFIX,
  undoNotNeededText,
  type NoteInput,
} from './notes.ts';
import { __setAutoFlushForTests, readOutbox } from './outbox.ts';

let fake: FakeSupabase;

const notNeeded: NoteInput = {
  lessonId: null,
  exerciseId: 'e03',
  refs: ['word:w0050'],
  kind: 'not_needed',
  text: "I don't need this word: 학생",
};
const undo: NoteInput = { ...notNeeded, kind: 'other', text: undoNotNeededText('학생') };

beforeEach(async () => {
  __setAutoFlushForTests(false);
  fake = new FakeSupabase();
  __setClientForTests(fake as unknown as SupabaseClient);
  __resetCancelledNotesForTests();
  await __resetDbForTests();
});

afterEach(() => {
  __setClientForTests(null);
});

describe('undoNotNeededText', () => {
  it('starts with the exact prefix the daily-lesson skill matches', () => {
    expect(undoNotNeededText('학생').startsWith(`${UNDO_NOT_NEEDED_PREFIX} 학생`)).toBe(true);
    expect(UNDO_NOT_NEEDED_PREFIX).toBe('Undo not_needed:');
    expect(undoNotNeededText(null).startsWith(UNDO_NOT_NEEDED_PREFIX)).toBe(true);
  });
});

describe('cancelNote', () => {
  it('drops a note still waiting in the outbox: nothing reaches the generator', async () => {
    const id = await recordNote(notNeeded);
    expect(await cancelNote(id, undo)).toBe('dropped');
    expect(await pendingCount()).toBe(0);
    await flushOutbox();
    expect(fake.tables.feedback_notes ?? []).toEqual([]);
  });

  it('sends a matching undo note (same refs and exercise) once the note was sent', async () => {
    const id = await recordNote(notNeeded);
    await flushOutbox();
    expect(await cancelNote(id, undo)).toBe('followed_up');
    await flushOutbox();
    const notes = fake.tables.feedback_notes!;
    expect(notes.map((n) => n.kind)).toEqual(['not_needed', 'other']);
    expect(notes[1]).toMatchObject({ refs: ['word:w0050'], exercise_id: 'e03' });
    expect(String(notes[1]!.text).startsWith('Undo not_needed: 학생')).toBe(true);
  });

  it('a note being sent right now is left alone and followed up', async () => {
    const id = await recordNote(notNeeded);
    let release!: () => void;
    let reached!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const atServer = new Promise<void>((r) => (reached = r));
    fake.hold = (call) => {
      if (call.table !== 'feedback_notes') return undefined;
      fake.hold = null;
      reached();
      return gate;
    };
    const flushing = flushOutbox();
    await atServer; // the note's insert is on its way
    expect(await cancelNote(id, undo)).toBe('followed_up');
    release();
    await flushing;
    await flushOutbox();
    expect(fake.tables.feedback_notes!.map((n) => n.kind)).toEqual(['not_needed', 'other']);
  });

  it('a second cancel of the same note does nothing', async () => {
    const id = await recordNote(notNeeded);
    await cancelNote(id, undo);
    expect(await cancelNote(id, undo)).toBe('none');
    expect(await readOutbox()).toEqual([]);
  });
});
