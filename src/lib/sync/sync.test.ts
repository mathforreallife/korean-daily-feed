import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Lesson } from '../lesson/types.ts';
import { localDate } from '../review/index.ts';
import { __setClientForTests } from './client.ts';
import { FakeSupabase } from './fakeSupabase.ts';
import { OUTBOX, __resetDbForTests, withStores } from './idb.ts';
import {
  flushOutbox,
  getAllProgress,
  getProgress,
  loadTodaysLesson,
  pendingCount,
  pullProgress,
  recordAttempt,
  recordFlag,
  recordNote,
  setLessonStatus,
  startSync,
} from './index.ts';
import { __setAutoFlushForTests, addToOutbox, readOutbox, type AttemptRow } from './outbox.ts';
import { parseRef } from './refs.ts';

let fake: FakeSupabase;

function use(client: FakeSupabase | null) {
  __setClientForTests(client as unknown as SupabaseClient | null);
}

function attempt(refs: string[], correct = true, extra: Partial<Parameters<typeof recordAttempt>[0]> = {}) {
  return recordAttempt({
    lessonId: 'L1',
    exerciseId: 'e1',
    refs,
    skill: 'reading',
    correct,
    answer: '가요',
    ms: 1234.6,
    ...extra,
  });
}

function lesson(id: string, for_date: string): Lesson {
  return {
    schema_version: 1,
    id,
    for_date,
    kind: 'daily',
    unit_id: 'u01',
    title: '테스트',
    summary: '',
    new_word_ids: [],
    review_refs: [],
    grammar_ids: [],
    sections: [],
  };
}

function serverLesson(id: string, for_date: string, status: string, created_at = '2026-01-01T00:00:00Z') {
  fake.tables.lessons!.push({ id, for_date, status, json: lesson(id, for_date), created_at, started_at: null, completed_at: null });
}

const today = () => localDate(new Date());

beforeEach(async () => {
  __setAutoFlushForTests(false);
  fake = new FakeSupabase();
  use(fake);
  await __resetDbForTests();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('refs', () => {
  it('parses the four item types', () => {
    expect(parseRef('word:w0001')).toEqual({ item_type: 'word', item_id: 'w0001' });
    expect(parseRef('grammar:g001')).toEqual({ item_type: 'grammar', item_id: 'g001' });
    expect(parseRef('jamo:j01')).toEqual({ item_type: 'jamo', item_id: 'j01' });
    expect(parseRef('myword:7f1c-uuid')).toEqual({ item_type: 'myword', item_id: '7f1c-uuid' });
    expect(parseRef('w0001')).toBeNull();
    expect(parseRef('verb:x')).toBeNull();
    expect(parseRef('word:')).toBeNull();
  });
});

describe('recordAttempt / recordFlag', () => {
  it('updates local progress with the scheduler and queues attempt + full progress rows', async () => {
    await attempt(['word:w0001', 'grammar:g001']);
    const p = await getProgress('word:w0001');
    expect(p).toMatchObject({ box: 1, correct_count: 1, days_correct: [today()], skills_correct: ['reading'] });
    expect(await getProgress('grammar:g001')).toMatchObject({ box: 1 });
    expect(await getProgress('word:w9999')).toBeNull();

    const ops = await readOutbox();
    expect(ops.map((o) => o.kind)).toEqual(['attempt', 'progress', 'progress']);
    const a = ops[0]!;
    expect(a.kind === 'attempt' && a.row).toMatchObject({
      lesson_id: 'L1',
      exercise_id: 'e1',
      item_ids: ['word:w0001', 'grammar:g001'],
      correct: true,
      answer_given: '가요',
      ms: 1235,
    });
    const pr = ops[1]!;
    expect(pr.kind === 'progress' && pr.row).toMatchObject({ item_type: 'word', item_id: 'w0001', box: 1, correct_count: 1 });
    expect(pr.kind === 'progress' && 'user_id' in pr.row).toBe(false);
    expect(await pendingCount()).toBe(3);
  });

  it('a wrong answer sends the item to box 1; placement uses applyPlacement', async () => {
    await attempt(['word:w0001'], false);
    expect(await getProgress('word:w0001')).toMatchObject({ box: 1, wrong_count: 1 });
    await attempt(['word:w0002'], true, { placement: true });
    expect(await getProgress('word:w0002')).toMatchObject({ box: 4, correct_count: 1 });
  });

  it('accepts a null lessonId (demo) and ignores malformed refs', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await attempt(['word:w0001', 'nonsense'], true, { lessonId: null });
    const ops = await readOutbox();
    expect(ops.map((o) => o.kind)).toEqual(['attempt', 'progress']);
    expect(ops[0]!.kind === 'attempt' && ops[0]!.row.lesson_id).toBeNull();
    expect(warn).toHaveBeenCalled();
    await flushOutbox();
    expect(fake.tables.attempts![0]).toMatchObject({ lesson_id: null });
  });

  it('concurrent writes to the same item never lose an update', async () => {
    await Promise.all([1, 2, 3, 4, 5].map(() => attempt(['word:w0001'])));
    expect(await getProgress('word:w0001')).toMatchObject({ correct_count: 5 });
  });

  it('recordFlag applies each flag and queues progress upserts', async () => {
    await recordFlag(['word:w0001', 'word:w0002'], 'known');
    expect(await getProgress('word:w0001')).toMatchObject({ box: 6, flag: 'known' });
    await recordFlag(['word:w0001'], 'practise_more');
    expect(await getProgress('word:w0001')).toMatchObject({ box: 1, flag: 'practise_more', due_date: today() });
    const ops = await readOutbox();
    expect(ops.map((o) => o.kind)).toEqual(['progress', 'progress', 'progress']);
    expect((await getAllProgress()).size).toBe(2);
  });
});

describe('flushOutbox', () => {
  it('coalesces several progress upserts for one item into the latest row', async () => {
    await attempt(['word:w0001']);
    await attempt(['word:w0001'], false);
    await attempt(['word:w0001']);
    await recordFlag(['word:w0002'], 'too_easy');
    const result = await flushOutbox();
    expect(result).toEqual({ sent: 5, pending: 0 }); // 3 attempts + 1 row per item

    const progressCalls = fake.callsTo('item_progress', 'upsert');
    expect(progressCalls).toHaveLength(1);
    expect(progressCalls[0]!.rows.map((r) => r.item_id)).toEqual(['w0001', 'w0002']);
    expect(progressCalls[0]!.options).toMatchObject({ onConflict: 'user_id,item_type,item_id' });

    const local = await getProgress('word:w0001');
    const server = fake.tables.item_progress!.find((r) => r.item_id === 'w0001');
    expect(server).toMatchObject({ ...local, item_type: 'word' });
    expect(server).toMatchObject({ correct_count: 2, wrong_count: 1 });
    expect(fake.tables.attempts).toHaveLength(3);
  });

  it('attempt ids are unique and re-sending one is idempotent', async () => {
    await attempt(['word:w0001']);
    await attempt(['word:w0001']);
    // The server stores the rows but the response is lost.
    fake.failures.push({ table: 'attempts', status: 0, afterApply: true });
    expect(await flushOutbox()).toMatchObject({ sent: 0, pending: 3 });
    expect(fake.tables.attempts).toHaveLength(2);

    expect(await flushOutbox()).toEqual({ sent: 3, pending: 0 });
    expect(fake.tables.attempts).toHaveLength(2);
    const ids = fake.tables.attempts!.map((r) => r.id);
    expect(new Set(ids).size).toBe(2);
    const calls = fake.callsTo('attempts', 'upsert');
    expect(calls).toHaveLength(2);
    expect(calls[1]!.options).toMatchObject({ onConflict: 'id', ignoreDuplicates: true });
    expect(calls[1]!.rows.map((r) => r.id)).toEqual(calls[0]!.rows.map((r) => r.id));
  });

  it('offline: queues everything, then sends it in order when back online', async () => {
    serverLesson('L1', today(), 'ready');
    fake.online = false;
    await setLessonStatus('L1', 'started');
    await attempt(['word:w0001']);
    await attempt(['word:w0002']);
    await setLessonStatus('L1', 'completed');
    expect(await flushOutbox()).toEqual({ sent: 0, pending: 6 });
    expect(fake.calls).toHaveLength(0);

    fake.online = true;
    expect(await flushOutbox()).toEqual({ sent: 6, pending: 0 });
    expect(fake.calls.map((c) => `${c.table}.${c.op}`)).toEqual([
      'lessons.update',
      'attempts.upsert',
      'item_progress.upsert',
      'attempts.upsert',
      'item_progress.upsert',
      'lessons.update',
    ]);
    expect(fake.tables.lessons![0]).toMatchObject({ status: 'completed' });
    expect(fake.tables.lessons![0]!.started_at).toEqual(expect.any(String));
    expect(fake.tables.lessons![0]!.completed_at).toEqual(expect.any(String));
  });

  it('stops at the first network / server error and keeps the rest in order', async () => {
    await attempt(['word:w0001']);
    await setLessonStatus('L1', 'started');
    await attempt(['word:w0002']);
    fake.failures.push({ table: 'item_progress', status: 503 });
    expect(await flushOutbox()).toEqual({ sent: 1, pending: 4 });
    expect(fake.calls.map((c) => c.table)).toEqual(['attempts', 'item_progress']);

    expect(await flushOutbox()).toEqual({ sent: 4, pending: 0 });
    expect(fake.calls.map((c) => c.table)).toEqual(['attempts', 'item_progress', 'item_progress', 'lessons', 'attempts', 'item_progress']);
  });

  it('drops only the op the server rejects with a 4xx, and logs it', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await recordFlag(['word:w0001', 'word:w0002', 'word:w0003'], 'known');
    fake.failures.push({
      table: 'item_progress',
      status: 400,
      code: '22P02',
      times: 2,
      match: (c) => c.rows.some((r) => r.item_id === 'w0002'),
    });
    expect(await flushOutbox()).toEqual({ sent: 2, pending: 0 });
    expect(fake.tables.item_progress!.map((r) => r.item_id).sort()).toEqual(['w0001', 'w0003']);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('dropping'), expect.anything());
  });

  it('keeps retrying (does not drop) on 401 and 429', async () => {
    await recordFlag(['word:w0001'], 'known');
    fake.failures.push({ status: 401 });
    expect(await flushOutbox()).toEqual({ sent: 0, pending: 1 });
    fake.failures.push({ status: 429 });
    expect(await flushOutbox()).toEqual({ sent: 0, pending: 1 });
    expect(await flushOutbox()).toEqual({ sent: 1, pending: 0 });
  });

  it('re-sends an attempt with lesson_id null when its lesson no longer exists', async () => {
    fake.enforceFk = true;
    await attempt([], true, { lessonId: 'gone' });
    expect(await flushOutbox()).toEqual({ sent: 1, pending: 0 });
    expect(fake.tables.attempts).toEqual([expect.objectContaining({ lesson_id: null })]);
  });

  it('skips when there is no session or no Supabase, and keeps everything local', async () => {
    await attempt(['word:w0001']);
    fake.session = null;
    expect(await flushOutbox()).toEqual({ sent: 0, pending: 2 });
    use(null);
    expect(await flushOutbox()).toEqual({ sent: 0, pending: 2 });
    await attempt(['word:w0001']);
    expect(await getProgress('word:w0001')).toMatchObject({ correct_count: 2 });
    expect(fake.calls).toHaveLength(0);
  });

  it('runs one flush at a time; a call during a flush joins it', async () => {
    await attempt(['word:w0001']);
    const [a, b] = await Promise.all([flushOutbox(), flushOutbox()]);
    expect(a).toEqual(b);
    expect(fake.callsTo('attempts')).toHaveLength(1);
  });

  it('a flush asked for while one is finishing is not lost', async () => {
    // A write lands just after the running flush took its last look at the outbox;
    // the joined call must still get it sent without waiting for the next interval.
    // fake-indexeddb runs its steps with setImmediate, so step at that granularity.
    const { setImmediate } = globalThis as unknown as { setImmediate: (fn: () => void) => void };
    const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
    for (let k = 0; k < 60; k++) {
      await attempt(['word:w0001']);
      const first = flushOutbox();
      for (let i = 0; i < k; i++) await tick();
      await attempt(['word:w0002']);
      const joined = flushOutbox();
      await Promise.all([first, joined]);
      await vi.waitFor(async () => expect(await pendingCount()).toBe(0), { timeout: 1000 });
    }
  });

  it('a write triggers a background flush', async () => {
    __setAutoFlushForTests(true);
    await attempt(['word:w0001']);
    await vi.waitFor(async () => expect(await pendingCount()).toBe(0));
    expect(fake.tables.attempts).toHaveLength(1);
  });
});

describe('setLessonStatus', () => {
  it('never downgrades completed → started locally', async () => {
    await setLessonStatus('L1', 'completed');
    await setLessonStatus('L1', 'started');
    await setLessonStatus('L1', 'completed');
    const ops = await readOutbox();
    expect(ops).toHaveLength(1);
    expect(ops[0]).toMatchObject({ kind: 'lesson_status', status: 'completed' });
  });

  it('never downgrades on the server either, and keeps the first started_at', async () => {
    serverLesson('L1', today(), 'completed');
    serverLesson('L2', today(), 'started');
    fake.tables.lessons![1]!.started_at = 'first';
    await setLessonStatus('L1', 'started');
    await setLessonStatus('L2', 'started');
    await flushOutbox();
    expect(fake.tables.lessons![0]).toMatchObject({ status: 'completed', started_at: null });
    expect(fake.tables.lessons![1]).toMatchObject({ status: 'started', started_at: 'first' });
  });

  it('updates the cached lesson so a completed lesson is not offered again offline', async () => {
    serverLesson('L1', today(), 'ready');
    expect(await loadTodaysLesson()).toMatchObject({ source: 'server', lesson: { id: 'L1' } });
    await setLessonStatus('L1', 'started');
    fake.online = false;
    expect(await loadTodaysLesson()).toMatchObject({ source: 'cache', lesson: { id: 'L1' } });
    await setLessonStatus('L1', 'completed');
    expect(await loadTodaysLesson()).toBeNull();
  });
});

describe('loadTodaysLesson', () => {
  it('takes the newest ready/started lesson for today or earlier from the server', async () => {
    serverLesson('old', '2020-01-01', 'ready');
    serverLesson('done', today(), 'completed');
    serverLesson('future', '2999-01-01', 'ready');
    serverLesson('now', today(), 'started');
    const r = await loadTodaysLesson();
    expect(r).toMatchObject({ source: 'server', lesson: { id: 'now' } });
  });

  it('falls back to the cache on a network error', async () => {
    serverLesson('L1', today(), 'ready');
    await loadTodaysLesson();
    fake.online = false;
    expect(await loadTodaysLesson()).toMatchObject({ source: 'cache', lesson: { id: 'L1' } });
    use(null);
    expect(await loadTodaysLesson()).toMatchObject({ source: 'cache', lesson: { id: 'L1' } });
  });

  it('returns null with no server lesson, or offline with an empty cache', async () => {
    expect(await loadTodaysLesson()).toBeNull();
    fake.online = false;
    expect(await loadTodaysLesson()).toBeNull();
  });

  it('does not offer a lesson finished here whose completion is still queued', async () => {
    serverLesson('L1', today(), 'started');
    await loadTodaysLesson();
    fake.online = false;
    await setLessonStatus('L1', 'completed');
    fake.online = true;
    // The server still says 'started' until the outbox is flushed.
    expect(await loadTodaysLesson()).toBeNull();
  });
});

describe('pullProgress', () => {
  it('downloads every row but keeps items with unsent local changes', async () => {
    const row = (item_id: string, box: number) => ({
      user_id: 'user-1',
      item_type: 'word',
      item_id,
      box,
      due_date: '2026-01-01',
      correct_count: 1,
      wrong_count: 0,
      days_correct: ['2026-01-01'],
      skills_correct: ['reading'],
      introduced_at: '2026-01-01T00:00:00+00:00',
      mastered_at: null,
      last_seen: null,
      flag: null,
      flag_at: null,
    });
    fake.tables.item_progress!.push(row('w0001', 5), row('w0002', 3), { ...row('j01', 2), item_type: 'jamo' });
    fake.online = false;
    await recordFlag(['word:w0002'], 'practise_more');
    fake.online = true;
    await pullProgress();
    const all = await getAllProgress();
    expect([...all.keys()].sort()).toEqual(['jamo:j01', 'word:w0001', 'word:w0002']);
    expect(all.get('word:w0001')).toMatchObject({ box: 5, days_correct: ['2026-01-01'] });
    expect(all.get('word:w0002')).toMatchObject({ box: 1, flag: 'practise_more' });
  });

  it('pages through more than 1000 rows', async () => {
    for (let i = 0; i < 1500; i++) {
      fake.tables.item_progress!.push({ item_type: 'word', item_id: `w${String(i).padStart(4, '0')}`, box: 2, due_date: '2026-01-01', correct_count: 0, wrong_count: 0, days_correct: [], skills_correct: [] });
    }
    await pullProgress();
    expect((await getAllProgress()).size).toBe(1500);
    expect(fake.callsTo('item_progress', 'select')).toHaveLength(2);
  });

  it('throws on a network error and does nothing without a session', async () => {
    fake.online = false;
    await expect(pullProgress()).rejects.toThrow();
    fake.session = null;
    await expect(pullProgress()).resolves.toBeUndefined();
  });
});

describe('startSync', () => {
  it('flushes now, on online, on becoming visible and every 60 s; cleanup stops it', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const win = new EventTarget();
    const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' });
    vi.stubGlobal('window', win);
    vi.stubGlobal('document', doc);
    const getSession = vi.spyOn(fake.auth, 'getSession');

    // Each trigger starts a flush; wait for it to finish before the next one.
    const settle = () => new Promise((r) => setTimeout(r, 50));

    const stop = startSync();
    await vi.waitFor(() => expect(getSession).toHaveBeenCalledTimes(1));
    await settle();
    win.dispatchEvent(new Event('online'));
    await vi.waitFor(() => expect(getSession).toHaveBeenCalledTimes(2));
    await settle();
    doc.dispatchEvent(new Event('visibilitychange'));
    await vi.waitFor(() => expect(getSession).toHaveBeenCalledTimes(3));
    await settle();
    vi.advanceTimersByTime(60_000);
    await vi.waitFor(() => expect(getSession).toHaveBeenCalledTimes(4));
    await settle();

    stop();
    win.dispatchEvent(new Event('online'));
    vi.advanceTimersByTime(120_000);
    await settle();
    expect(getSession).toHaveBeenCalledTimes(4);
  });
});

describe('PLAN §16: help, missed refs, detail, new flags and notes', () => {
  const tomorrow = () => {
    const d = new Date(`${today()}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + 1);
    return d.toISOString().slice(0, 10);
  };

  it('stores helped, missed_refs and detail on the attempt row', async () => {
    await attempt(['word:w0001', 'word:w0002'], false, {
      helped: true,
      missedRefs: ['word:w0002'],
      detail: { wrongPairs: [['가요', 'to go (honorific)']] },
    });
    const a = (await readOutbox())[0]!;
    expect(a.kind === 'attempt' && a.row).toMatchObject({
      helped: true,
      missed_refs: ['word:w0002'],
      detail: { wrongPairs: [['가요', 'to go (honorific)']] },
    });
    await flushOutbox();
    expect(fake.tables.attempts![0]).toMatchObject({ helped: true, missed_refs: ['word:w0002'] });
  });

  it('defaults: helped false, missed_refs [], detail null', async () => {
    await attempt(['word:w0001']);
    const a = (await readOutbox())[0]!;
    expect(a.kind === 'attempt' && a.row).toMatchObject({ helped: false, missed_refs: [], detail: null });
  });

  it('a too-big detail is replaced by a small marker rather than rejected by the server', async () => {
    await attempt(['word:w0001'], true, { detail: { big: '가'.repeat(5000) } });
    const a = (await readOutbox())[0]!;
    expect(a.kind === 'attempt' && a.row.detail).toEqual({ truncated: true });
  });

  it('wrong with missedRefs: only the missed refs count as wrong, the rest as correct', async () => {
    await attempt(['word:w0001', 'word:w0002', 'word:w0003'], false, { missedRefs: ['word:w0002'] });
    expect(await getProgress('word:w0002')).toMatchObject({ box: 1, wrong_count: 1, correct_count: 0 });
    expect(await getProgress('word:w0001')).toMatchObject({ box: 1, wrong_count: 0, correct_count: 1, days_correct: [today()] });
    expect(await getProgress('word:w0003')).toMatchObject({ wrong_count: 0, correct_count: 1 });
  });

  it('a missed ref outside refs is tracked too; an item named twice is stepped once', async () => {
    await attempt(['word:w0001'], false, { missedRefs: ['word:w0009', 'word:w0009'] });
    expect(await getProgress('word:w0009')).toMatchObject({ wrong_count: 1 });
    expect(await getProgress('word:w0001')).toMatchObject({ correct_count: 1 });
    const progressOps = (await readOutbox()).filter((o) => o.kind === 'progress');
    expect(progressOps).toHaveLength(2);
  });

  it('wrong without missedRefs, or correct with missedRefs: every ref gets the overall result', async () => {
    await attempt(['word:w0001', 'word:w0002'], false, { missedRefs: [] });
    expect(await getProgress('word:w0001')).toMatchObject({ wrong_count: 1 });
    expect(await getProgress('word:w0002')).toMatchObject({ wrong_count: 1 });
    await attempt(['word:w0003', 'word:w0004'], true, { missedRefs: ['word:w0004'] });
    expect(await getProgress('word:w0004')).toMatchObject({ correct_count: 1, wrong_count: 0 });
  });

  it('a helped correct answer does not raise the box and is due tomorrow', async () => {
    await attempt(['word:w0001'], true, { helped: true });
    expect(await getProgress('word:w0001')).toMatchObject({ box: 0, correct_count: 1, days_correct: [], due_date: tomorrow() });
  });

  it('a helped placement answer never counts as known', async () => {
    await attempt(['word:w0001'], true, { placement: true, helped: true });
    expect(await getProgress('word:w0001')).toMatchObject({ box: 1, correct_count: 0, wrong_count: 1 });
  });

  it('recordFlag accepts challenging and not_needed', async () => {
    await recordFlag(['word:w0001'], 'challenging');
    expect(await getProgress('word:w0001')).toMatchObject({ box: 1, flag: 'challenging', due_date: tomorrow() });
    await recordFlag(['word:w0002'], 'not_needed');
    expect(await getProgress('word:w0002')).toMatchObject({ flag: 'not_needed' });
    await flushOutbox();
    expect(fake.tables.item_progress!.map((r) => r.flag).sort()).toEqual(['challenging', 'not_needed']);
  });

  it('older queued attempt rows are sent with the new columns filled in', async () => {
    const legacy: AttemptRow = {
      id: crypto.randomUUID(),
      lesson_id: null,
      exercise_id: 'e0',
      item_ids: [],
      skill: 'reading',
      correct: true,
      answer_given: '',
      ms: 0,
      created_at: new Date().toISOString(),
    };
    await withStores(OUTBOX, 'readwrite', (tx) => addToOutbox(tx, { kind: 'attempt', row: legacy }));
    await attempt([], true, { lessonId: null, helped: true });
    await flushOutbox();
    const call = fake.callsTo('attempts', 'upsert')[0]!;
    expect(call.rows).toHaveLength(2);
    expect(call.rows[0]).toMatchObject({ helped: false, missed_refs: [], detail: null });
    expect(call.rows[1]).toMatchObject({ helped: true });
  });

  it('recordNote queues a note and sends it once (idempotent re-send)', async () => {
    await recordNote({ lessonId: 'L1', exerciseId: 'e3', refs: ['word:w0001', 'word:w0001'], kind: 'question', text: '  왜 "가세요"예요?  ' });
    await recordNote({ lessonId: null, exerciseId: null, refs: [], kind: 'not_needed', text: '' });
    const ops = await readOutbox();
    expect(ops.map((o) => o.kind)).toEqual(['note', 'note']);
    const n = ops[0]!;
    expect(n.kind === 'note' && n.row).toMatchObject({
      lesson_id: 'L1',
      exercise_id: 'e3',
      refs: ['word:w0001'],
      kind: 'question',
      text: '왜 "가세요"예요?',
    });

    fake.failures.push({ table: 'feedback_notes', status: 0, afterApply: true });
    expect(await flushOutbox()).toMatchObject({ sent: 0, pending: 2 });
    expect(await flushOutbox()).toEqual({ sent: 2, pending: 0 });
    expect(fake.tables.feedback_notes).toHaveLength(2);
    const calls = fake.callsTo('feedback_notes', 'upsert');
    expect(calls).toHaveLength(2);
    expect(calls[0]!.rows).toHaveLength(2); // consecutive notes go in one request
    expect(calls[1]!.options).toMatchObject({ onConflict: 'id', ignoreDuplicates: true });
  });

  it('recordNote cuts the text to 1000 characters', async () => {
    await recordNote({ lessonId: null, exerciseId: null, refs: [], kind: 'other', text: '가'.repeat(1200) });
    const n = (await readOutbox())[0]!;
    expect(n.kind === 'note' && Array.from(n.row.text)).toHaveLength(1000);
  });

  it('re-sends a note with lesson_id null when its lesson no longer exists', async () => {
    fake.enforceFk = true;
    await recordNote({ lessonId: 'gone', exerciseId: 'e1', refs: [], kind: 'problem', text: '틀렸어요' });
    expect(await flushOutbox()).toEqual({ sent: 1, pending: 0 });
    expect(fake.tables.feedback_notes).toEqual([expect.objectContaining({ lesson_id: null, kind: 'problem' })]);
  });

  it('notes keep their place in the queue between other writes', async () => {
    await attempt(['word:w0001']);
    await recordNote({ lessonId: null, exerciseId: null, refs: [], kind: 'other', text: '메모' });
    await attempt(['word:w0002']);
    await flushOutbox();
    expect(fake.calls.map((c) => c.table)).toEqual(['attempts', 'item_progress', 'feedback_notes', 'attempts', 'item_progress']);
  });
});
