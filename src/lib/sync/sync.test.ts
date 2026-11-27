import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Lesson } from '../lesson/types.ts';
import { localDate } from '../review/index.ts';
import { __setClientForTests } from './client.ts';
import { FakeSupabase } from './fakeSupabase.ts';
import { OUTBOX, PROGRESS, __resetDbForTests, withStores } from './idb.ts';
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
  saveWord,
  setLessonStatus,
  startSync,
  undoFlag,
  unsaveWord,
} from './index.ts';
import { __setAutoFlushForTests, addToOutbox, readOutbox, type AttemptRow } from './outbox.ts';
import type { FakeCall } from './fakeSupabase.ts';
import { parseRef } from './refs.ts';
import { __resetProgressJournalForTests, sameInstant } from './progress.ts';
import { __resetUnsavedForTests } from './words.ts';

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

/** Hold the first fake request that `match` picks open until release() (a hung network request). */
function holdOnce(match: (call: FakeCall) => boolean): { reached: Promise<void>; release: () => void } {
  let release!: () => void;
  let reached!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const reachedP = new Promise<void>((r) => (reached = r));
  let used = false;
  fake.hold = (call) => {
    if (used || !match(call)) return undefined;
    used = true;
    reached();
    return gate;
  };
  return { reached: reachedP, release };
}

/** Fails clearly (instead of hanging) when `p` waits on something it shouldn't. */
function withinMs<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error(`still waiting after ${ms} ms`)), ms)),
  ]);
}

beforeEach(async () => {
  __setAutoFlushForTests(false);
  fake = new FakeSupabase();
  use(fake);
  __resetUnsavedForTests();
  __resetProgressJournalForTests();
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

describe('PLAN §17: partial answers, undoable flags, saved words, new note kinds', () => {
  const tomorrow = () => {
    const d = new Date(`${today()}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + 1);
    return d.toISOString().slice(0, 10);
  };
  const save = (hangul: string, wordId: string | null, extra: Partial<Parameters<typeof saveWord>[0]> = {}) =>
    saveWord({ lessonId: 'L1', exerciseId: 'e2', hangul, english: 'yes', wordId, ...extra });

  it('stores partial on the attempt; a correct partial answer counts like a helped one', async () => {
    await attempt(['word:w0001'], true, { partial: true, skill: 'writing' });
    const a = (await readOutbox())[0]!;
    expect(a.kind === 'attempt' && a.row.partial).toBe(true);
    expect(await getProgress('word:w0001')).toMatchObject({
      box: 0,
      correct_count: 1,
      days_correct: [],
      due_date: tomorrow(),
    });
    await flushOutbox();
    expect(fake.tables.attempts![0]).toMatchObject({ partial: true, correct: true });
  });

  it('partial defaults to false, and older queued rows are sent with partial false', async () => {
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
      helped: false,
      missed_refs: [],
      detail: null,
    };
    await withStores(OUTBOX, 'readwrite', (tx) => addToOutbox(tx, { kind: 'attempt', row: legacy }));
    await attempt([], true, { lessonId: null });
    await flushOutbox();
    const rows = fake.callsTo('attempts', 'upsert')[0]!.rows;
    expect(rows.map((r) => r.partial)).toEqual([false, false]);
  });

  it('wrong after almost (helped, with missedRefs): the refs typed right get no box rise, the missed one is wrong', async () => {
    await attempt(['word:w0031', 'word:w0032'], true); // box 1, a correct day today
    const before31 = (await getProgress('word:w0031'))!;
    await attempt(['word:w0031', 'word:w0032', 'grammar:g001'], false, { helped: true, missedRefs: ['word:w0032'], skill: 'writing' });
    expect(await getProgress('word:w0031')).toMatchObject({ box: before31.box, due_date: tomorrow(), skills_correct: ['reading'] });
    expect(await getProgress('grammar:g001')).toMatchObject({ box: 0, due_date: tomorrow(), days_correct: [] });
    expect(await getProgress('word:w0032')).toMatchObject({ box: 1, wrong_count: 1 });
  });

  it('a partial placement answer never counts as known', async () => {
    await attempt(['word:w0003'], true, { placement: true, partial: true });
    expect(await getProgress('word:w0003')).toMatchObject({ box: 1 });
  });

  it('undoFlag restores an item with progress exactly, locally and on the server', async () => {
    await attempt(['word:w0001']);
    await flushOutbox();
    const before = await getProgress('word:w0001');
    const serverBefore = structuredClone(fake.tables.item_progress);

    const token = await recordFlag(['word:w0001'], 'known');
    expect(await getProgress('word:w0001')).toMatchObject({ box: 6, flag: 'known' });
    await flushOutbox();
    expect(fake.tables.item_progress![0]).toMatchObject({ flag: 'known' });

    await undoFlag(token);
    expect(await getProgress('word:w0001')).toEqual(before);
    await flushOutbox();
    expect(fake.tables.item_progress).toEqual(serverBefore);
  });

  it('undoFlag removes the row of an item that had no progress before', async () => {
    await attempt(['word:w0001']);
    const token = await recordFlag(['word:w0001', 'word:w0002', 'word:w0002', 'bad'], 'practise_more');
    expect(token.snapshots.map((s) => [s.ref, s.before === null])).toEqual([
      ['word:w0001', false],
      ['word:w0002', true],
    ]);
    await flushOutbox();
    expect(fake.tables.item_progress).toHaveLength(2);

    await undoFlag(token);
    expect(await getProgress('word:w0002')).toBeNull();
    expect(await getProgress('word:w0001')).toMatchObject({ flag: null, box: 1 });
    await flushOutbox();
    expect(fake.tables.item_progress!.map((r) => r.item_id)).toEqual(['w0001']);
    const del = fake.callsTo('item_progress', 'delete');
    expect(del).toHaveLength(1);
    expect(del[0]!.filters).toEqual([
      { kind: 'eq', col: 'item_type', value: 'word' },
      { kind: 'eq', col: 'item_id', value: 'w0002' },
    ]);
  });

  it('flag then undo while offline sends only the final state (the upsert is coalesced away)', async () => {
    const token = await recordFlag(['word:w0005'], 'too_easy');
    await undoFlag(token);
    await flushOutbox();
    expect(fake.callsTo('item_progress', 'upsert')).toHaveLength(0);
    expect(fake.callsTo('item_progress', 'delete')).toHaveLength(1);
    expect(fake.tables.item_progress).toEqual([]);
  });

  it('a pending delete keeps pullProgress from bringing the old row back', async () => {
    fake.tables.item_progress!.push({ user_id: 'user-1', item_type: 'word', item_id: 'w0007', box: 3, due_date: today(), correct_count: 0, wrong_count: 0, days_correct: [], skills_correct: [], introduced_at: null, mastered_at: null, last_seen: null, flag: 'known', flag_at: null });
    const token = await recordFlag(['word:w0007'], 'known'); // local cache had no row yet
    await undoFlag(token);
    fake.online = false;
    await pullProgress().catch(() => {});
    fake.online = true;
    await pullProgress();
    expect(await getProgress('word:w0007')).toBeNull();
  });

  it('a progress row queued after a delete wins', async () => {
    const token = await recordFlag(['word:w0008'], 'known');
    await undoFlag(token);
    await attempt(['word:w0008']);
    await flushOutbox();
    expect(fake.callsTo('item_progress', 'delete')).toHaveLength(0);
    expect(fake.tables.item_progress).toEqual([expect.objectContaining({ item_id: 'w0008', correct_count: 1 })]);
  });

  it('undoFlag keeps an answer recorded after the flag, re-applied to the progress before the flag', async () => {
    await attempt(['word:w0011']);
    const before11 = (await getProgress('word:w0011'))!;
    const token = await recordFlag(['word:w0011', 'word:w0012'], 'practise_more');
    await attempt(['word:w0011', 'word:w0012'], true);
    await undoFlag(token);
    // Same day, so the second correct answer doesn't raise the box again; only the count goes up.
    expect(await getProgress('word:w0011')).toMatchObject({
      box: before11.box,
      due_date: before11.due_date,
      days_correct: before11.days_correct,
      correct_count: 2,
      flag: null,
      flag_at: null,
    });
    // w0012 had no row before the flag, but the answer gave it one: it is kept,
    // as a new item answered once (box 0 + 1), not as the flagged item (box 1 + 1).
    expect(await getProgress('word:w0012')).toMatchObject({ correct_count: 1, flag: null, flag_at: null, box: 1 });
    await flushOutbox();
    expect(fake.callsTo('item_progress', 'delete')).toHaveLength(0);
    expect(fake.tables.item_progress!.map((r) => [r.item_id, r.flag, r.correct_count])).toEqual([
      ['w0011', null, 2],
      ['w0012', null, 1],
    ]);
  });

  it('undoing a flag after an answer restores what the flag changed: a mastered word stays mastered', async () => {
    await recordFlag(['word:w0015'], 'known');
    const mastered = (await getProgress('word:w0015'))!;
    expect(mastered).toMatchObject({ box: 6, flag: 'known' });
    expect(mastered.mastered_at).not.toBeNull();
    const token = await recordFlag(['word:w0015'], 'practise_more');
    expect(await getProgress('word:w0015')).toMatchObject({ box: 1, mastered_at: null });
    await attempt(['word:w0015'], true);
    expect(await getProgress('word:w0015')).toMatchObject({ box: 2 });
    await undoFlag(token);
    const now = (await getProgress('word:w0015'))!;
    expect(now).toMatchObject({ box: 6, flag: 'known', flag_at: mastered.flag_at, mastered_at: mastered.mastered_at, correct_count: 1 });
    expect(now.days_correct).toEqual([today()]);
  });

  it('flags can be undone in any order', async () => {
    const a = await recordFlag(['word:w0016'], 'challenging');
    const b = await recordFlag(['word:w0016'], 'practise_more');
    await undoFlag(a);
    expect(await getProgress('word:w0016')).toMatchObject({ flag: 'practise_more', box: 1, due_date: today() });
    await undoFlag(b);
    expect(await getProgress('word:w0016')).toBeNull();
    await flushOutbox();
    expect(fake.tables.item_progress).toEqual([]);

    // The other order, on an item with progress.
    await attempt(['word:w0017']);
    const before = await getProgress('word:w0017');
    const c = await recordFlag(['word:w0017'], 'too_easy');
    const d = await recordFlag(['word:w0017'], 'challenging');
    await undoFlag(d);
    expect(await getProgress('word:w0017')).toMatchObject({ flag: 'too_easy' });
    await undoFlag(c);
    expect(await getProgress('word:w0017')).toEqual(before);
  });

  it('a row changed elsewhere since the flag (another device): only the flag is taken back', async () => {
    await attempt(['word:w0018']);
    const token = await recordFlag(['word:w0018'], 'practise_more');
    __resetProgressJournalForTests(); // e.g. the page reloaded: no journal
    await attempt(['word:w0018'], false);
    const wrong = await getProgress('word:w0018');
    await undoFlag(token);
    expect(await getProgress('word:w0018')).toEqual({ ...wrong, flag: null, flag_at: null });
  });

  it('undoFlag leaves a newer flag on the same item alone', async () => {
    const first = await recordFlag(['word:w0013'], 'too_easy');
    await recordFlag(['word:w0013'], 'challenging');
    const now = { ...(await getProgress('word:w0013'))!, introduced_at: expect.any(String) as unknown as string };
    await undoFlag(first);
    expect(await getProgress('word:w0013')).toEqual(now);
  });

  it('undoing a flag twice is harmless', async () => {
    await attempt(['word:w0014']);
    const before = await getProgress('word:w0014');
    const token = await recordFlag(['word:w0014'], 'known');
    await undoFlag(token);
    await undoFlag(token);
    expect(await getProgress('word:w0014')).toEqual(before);
  });

  it('undoFlag with an empty token does nothing', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const token = await recordFlag(['nope'], 'known');
    expect(token.snapshots).toEqual([]);
    await undoFlag(token);
    expect(await pendingCount()).toBe(0);
  });

  it('saveWord adds the word to my_words, flags it practise_more and queues an unknown_word note', async () => {
    const token = await save('네', 'w0001');
    expect(token).toMatchObject({ hangul: '네' });
    expect(await getProgress('word:w0001')).toMatchObject({ flag: 'practise_more', box: 1, due_date: today() });
    const ops = await readOutbox();
    expect(ops.map((o) => o.kind)).toEqual(['my_word', 'note', 'progress']);
    await flushOutbox();
    expect(fake.tables.my_words).toEqual([
      expect.objectContaining({ id: token.id, hangul: '네', english: 'yes', source: 'lesson', matched_word_id: 'w0001', lesson_id: 'L1' }),
    ]);
    expect(fake.tables.feedback_notes).toEqual([
      expect.objectContaining({ kind: 'unknown_word', refs: ['word:w0001'], text: '네 = yes', exercise_id: 'e2' }),
    ]);
    expect(fake.callsTo('my_words', 'upsert')[0]!.options).toEqual({ onConflict: 'user_id,hangul', ignoreDuplicates: true });
  });

  it('saveWord accepts a word: ref, and a word not in the word bank gets no flag', async () => {
    const a = await save('네', 'word:w0001');
    expect(a.flag?.snapshots.map((s) => s.ref)).toEqual(['word:w0001']);
    const b = await save('  배 ', null, { english: '' });
    expect(b.flag).toBeNull();
    expect(b.hangul).toBe('배');
    await flushOutbox();
    expect(fake.tables.my_words!.map((r) => [r.hangul, r.matched_word_id])).toEqual([
      ['네', 'w0001'],
      ['배', null],
    ]);
    expect(fake.tables.feedback_notes!.map((n) => n.text)).toEqual(['네 = yes', '배']);
    await expect(save('  ', null)).rejects.toThrow();
  });

  it('a word the learner already has is not an error and is never deleted by unsave', async () => {
    fake.tables.my_words!.push({ id: 'old', user_id: 'user-1', hangul: '네', english: 'yes', source: 'duolingo' });
    const token = await save('네', 'w0001');
    expect(await flushOutbox()).toMatchObject({ pending: 0 });
    expect(fake.tables.my_words).toEqual([expect.objectContaining({ id: 'old', source: 'duolingo' })]);
    await unsaveWord(token);
    await flushOutbox();
    expect(fake.tables.my_words).toEqual([expect.objectContaining({ id: 'old' })]);
  });

  it('saving the same word twice queues a row for each save; the server keeps one', async () => {
    const first = await save('네', 'w0001');
    const second = await save('네', 'w0001');
    expect((await readOutbox()).filter((o) => o.kind === 'my_word')).toHaveLength(2);
    await unsaveWord(second);
    expect((await readOutbox()).flatMap((o) => (o.kind === 'my_word' ? [o.row.id] : []))).toEqual([first.id]);
    await flushOutbox();
    expect(fake.tables.my_words!.map((r) => r.id)).toEqual([first.id]);
  });

  it('unsaving before the word is sent cancels it, its note and its flag', async () => {
    await attempt(['word:w0001']);
    const before = await getProgress('word:w0001');
    const token = await save('네', 'w0001');
    await unsaveWord(token);
    expect(await getProgress('word:w0001')).toEqual(before);
    const kinds = (await readOutbox()).map((o) => o.kind);
    expect(kinds).not.toContain('my_word');
    expect(kinds).not.toContain('note');
    await flushOutbox();
    expect(fake.tables.my_words).toEqual([]);
    expect(fake.tables.feedback_notes).toEqual([]);
    expect(fake.tables.item_progress).toEqual([expect.objectContaining({ item_id: 'w0001', flag: null })]);
  });

  it('unsaving after the word was sent deletes the row by its id and tells the generator', async () => {
    const token = await save('배', null);
    await flushOutbox();
    expect(fake.tables.my_words).toHaveLength(1);
    await unsaveWord(token);
    await unsaveWord(token); // a double tap does nothing more
    await flushOutbox();
    expect(fake.tables.my_words).toEqual([]);
    expect(fake.callsTo('my_words', 'delete')).toHaveLength(1);
    expect(fake.callsTo('my_words', 'delete')[0]!.filters).toEqual([{ kind: 'in', col: 'id', values: [token.id] }]);
    expect(fake.tables.feedback_notes!.map((n) => n.kind)).toEqual(['unknown_word', 'other']);
    expect(fake.tables.feedback_notes![1]!.text).toContain('배');
  });

  it('unsave removes the flag row of a word that had no progress before', async () => {
    const token = await save('네', 'w0001');
    await flushOutbox();
    expect(fake.tables.item_progress).toHaveLength(1);
    await unsaveWord(token);
    expect(await getProgress('word:w0001')).toBeNull();
    await flushOutbox();
    expect(fake.tables.item_progress).toEqual([]);
  });

  it('unsave during a running flush still deletes a row that was being sent', async () => {
    const token = await save('배', null);
    fake.failures.push({ table: 'my_words', status: 0, afterApply: true }); // sent, but the reply is lost
    const flushing = flushOutbox();
    await unsaveWord(token);
    await flushing;
    await flushOutbox();
    expect(fake.tables.my_words).toEqual([]);
  });

  it('saving again while the first save is being sent still saves the word', async () => {
    const held = holdOnce((call) => call.table === 'my_words' && call.op === 'upsert');
    const first = await save('사과', null);
    const flushing = flushOutbox(); // sending the first save, held open
    await held.reached;
    const unsaving = unsaveWord(first);
    const saving = save('사과', null); // the learner taps Save again
    held.release();
    await flushing;
    await unsaving;
    const second = await saving;
    await flushOutbox();
    expect(fake.tables.my_words!.map((r) => [r.id, r.hangul])).toEqual([[second.id, '사과']]);
    expect(await pendingCount()).toBe(0);
  });

  it('a saved word whose lesson or word-bank word is missing on the server is still saved', async () => {
    fake.enforceFk = true;
    fake.tables.words = [{ id: 'w0001' }];
    await save('네', 'w0001', { lessonId: 'gone' });
    await save('배', 'w9999', { lessonId: null });
    expect(await flushOutbox()).toMatchObject({ pending: 0 });
    expect(fake.tables.my_words!.map((r) => [r.hangul, r.lesson_id, r.matched_word_id])).toEqual([
      ['네', null, 'w0001'],
      ['배', null, null],
    ]);
  });

  it('a unique violation on a saved word counts as already saved', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await save('네', null);
    fake.failures.push({ table: 'my_words', status: 409, code: '23505' });
    expect(await flushOutbox()).toEqual({ sent: 2, pending: 0 }); // the word and its note
    expect(warn).not.toHaveBeenCalled();
  });

  // ── Review sync-db #0: save, unsave, save again behind a running flush ──

  it('save → unsave → save behind a running flush keeps the word (unsave runs after the second save)', async () => {
    const held = holdOnce((call) => call.table === 'item_progress');
    await attempt(['word:w0020']);
    const flushing = flushOutbox(); // a slow request from the last answer
    await held.reached;
    // HighlightProvider before the fix: the unsave waits for the first save's
    // token, while the second tap saves at once.
    const p1 = save('사과', 'w0020');
    const unsaving = p1.then((t) => unsaveWord(t));
    const p2 = save('사과', 'w0020');
    const second = await p2;
    await unsaving;
    held.release();
    await flushing;
    await flushOutbox();
    expect(fake.tables.my_words!.map((r) => [r.id, r.hangul])).toEqual([[second.id, '사과']]);
    expect(await getProgress('word:w0020')).toMatchObject({ flag: 'practise_more' });
    expect(fake.tables.item_progress).toEqual([expect.objectContaining({ item_id: 'w0020', flag: 'practise_more' })]);
    expect(await pendingCount()).toBe(0);
  });

  it('save → unsave → save in order (as HighlightProvider now chains them) keeps the word', async () => {
    const held = holdOnce((call) => call.table === 'item_progress');
    await attempt(['word:w0021']);
    const flushing = flushOutbox();
    await held.reached;
    const first = await save('사과', 'w0021');
    await unsaveWord(first);
    const second = await save('사과', 'w0021');
    held.release();
    await flushing;
    await flushOutbox();
    expect(fake.tables.my_words!.map((r) => r.id)).toEqual([second.id]);
    expect(await getProgress('word:w0021')).toMatchObject({ flag: 'practise_more' });
    expect(await pendingCount()).toBe(0);
  });

  it('unsaving the save whose row the server kept re-sends the other live save of that word', async () => {
    const first = await save('배', null);
    await flushOutbox();
    const second = await save('배', null);
    await flushOutbox(); // ignored: the server already has the first row
    expect(fake.tables.my_words!.map((r) => r.id)).toEqual([first.id]);
    await unsaveWord(first);
    await flushOutbox();
    expect(fake.tables.my_words!.map((r) => r.id)).toEqual([second.id]);
    // Unsaving the last one takes the word away.
    await unsaveWord(second);
    await flushOutbox();
    expect(fake.tables.my_words).toEqual([]);
  });

  // ── Review sync-db #1: the local write never waits for the network ──

  it('saveWord and unsaveWord write to IndexedDB at once while a flush hangs on a request', async () => {
    const held = holdOnce((call) => call.table === 'item_progress');
    await attempt(['word:w0022']);
    const flushing = flushOutbox();
    await held.reached;
    const token = await withinMs(save('사과', 'w0022'), 1000);
    expect(await getProgress('word:w0022')).toMatchObject({ flag: 'practise_more' });
    const kinds = (await readOutbox()).map((o) => o.kind);
    expect(kinds).toContain('my_word');
    expect((await readOutbox()).some((o) => o.kind === 'note' && o.row.kind === 'unknown_word')).toBe(true);
    await withinMs(unsaveWord(token), 1000);
    expect(await getProgress('word:w0022')).toMatchObject({ flag: null });
    held.release();
    await flushing;
    await flushOutbox();
    expect(fake.tables.my_words).toEqual([]);
    // The note was never on its way, so it is simply dropped.
    expect(fake.tables.feedback_notes).toEqual([]);
  });

  it('unsaving while its note is being sent tells the generator to ignore it', async () => {
    const token = await save('배', null);
    const held = holdOnce((call) => call.table === 'feedback_notes');
    const flushing = flushOutbox();
    await held.reached;
    await unsaveWord(token);
    held.release();
    await flushing;
    await flushOutbox();
    expect(fake.tables.feedback_notes!.map((n) => n.kind)).toEqual(['unknown_word', 'other']);
    expect(fake.tables.my_words).toEqual([]);
  });

  // ── Review sync-db #2: server timestamps ('+00:00') vs device ones ('Z') ──

  it('sameInstant compares timestamps as instants', () => {
    expect(sameInstant('2026-11-27T10:00:00.123Z', '2026-11-27T10:00:00.123+00:00')).toBe(true);
    expect(sameInstant('2026-11-27T10:00:00.123Z', '2026-11-27T19:00:00.123+09:00')).toBe(true);
    expect(sameInstant('2026-11-27T10:00:00.123Z', '2026-11-27T10:00:00.124Z')).toBe(false);
    expect(sameInstant(null, null)).toBe(true);
    expect(sameInstant(null, '2026-11-27T10:00:00Z')).toBe(false);
    expect(sameInstant('nope', 'nope')).toBe(true);
    expect(sameInstant('nope', 'nah')).toBe(false);
  });

  it('a flag can still be undone after pullProgress brought back the server row ("+00:00" timestamps)', async () => {
    const token = await recordFlag(['word:w0023'], 'known');
    await flushOutbox();
    for (const r of fake.tables.item_progress!) {
      for (const col of ['introduced_at', 'mastered_at', 'last_seen', 'flag_at']) {
        if (typeof r[col] === 'string') r[col] = (r[col] as string).replace('Z', '+00:00');
      }
    }
    await pullProgress();
    const pulled = (await getProgress('word:w0023'))!;
    expect(pulled.flag_at).toMatch(/Z$/); // stored in the device's form
    await undoFlag(token);
    expect(await getProgress('word:w0023')).toBeNull();
    await flushOutbox();
    expect(fake.tables.item_progress).toEqual([]);
  });

  it('without a journal, a stored "+00:00" flag_at still matches the flag being undone', async () => {
    await attempt(['word:w0024']);
    const token = await recordFlag(['word:w0024'], 'practise_more');
    __resetProgressJournalForTests(); // e.g. a page reload
    const after = token.snapshots[0]!.after!;
    const serverForm = { ...after, wrong_count: 1, flag_at: after.flag_at!.replace('Z', '+00:00') };
    await withStores([PROGRESS, OUTBOX], 'readwrite', (tx) => {
      tx.objectStore(PROGRESS).put(serverForm, 'word:w0024');
    });
    await undoFlag(token);
    expect(await getProgress('word:w0024')).toEqual({ ...serverForm, flag: null, flag_at: null });
  });

  it('accepts the new note kinds', async () => {
    await recordNote({ lessonId: null, exerciseId: 'e4', refs: [], kind: 'skipped', text: 'speaking' });
    await recordNote({ lessonId: null, exerciseId: 'e5', refs: [], kind: 'unknown_word', text: '네' });
    await flushOutbox();
    expect(fake.tables.feedback_notes!.map((n) => n.kind)).toEqual(['skipped', 'unknown_word']);
  });
});
