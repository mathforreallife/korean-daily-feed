// The outbox: every write goes to IndexedDB first, then flushOutbox() sends it
// to Supabase in order. Nothing is lost offline; re-sends are idempotent.

import type { SupabaseClient } from '@supabase/supabase-js';
import type { Progress, Skill } from '../review/index.ts';
import { classify, getClient, hasSession, type Outcome, type PostgrestLikeResult } from './client.ts';
import { OUTBOX, req, withStores } from './idb.ts';
import type { ItemKey } from './refs.ts';

export interface AttemptRow {
  id: string;
  lesson_id: string | null;
  exercise_id: string;
  item_ids: string[];
  skill: Skill;
  correct: boolean;
  answer_given: string;
  ms: number;
  created_at: string;
  /** Help was used (PLAN §16). Optional only because rows queued by an older app version lack it. */
  helped?: boolean;
  /** The specific refs missed inside the exercise. */
  missed_refs?: string[];
  /** Extra detail for the nightly generator (a JSON object), or null. */
  detail?: Record<string, unknown> | null;
  /** Half right: correct only after fixing small typing slips (PLAN §17). Missing on older queued rows. */
  partial?: boolean;
}

export type NoteKind = 'question' | 'problem' | 'not_needed' | 'skipped' | 'unknown_word' | 'other';

/**
 * A my_words row saved with the highlighter (PLAN §17), without user_id (the
 * server fills it from auth.uid()). The id is made on the device.
 */
export interface MyWordRow {
  id: string;
  hangul: string;
  english: string;
  source: 'lesson';
  matched_word_id: string | null;
  lesson_id: string | null;
  created_at: string;
}

/** A feedback_notes row, without user_id (the server fills it from auth.uid()). */
export interface NoteRow {
  id: string;
  lesson_id: string | null;
  exercise_id: string | null;
  refs: string[];
  kind: NoteKind;
  text: string;
  created_at: string;
}

/** A full item_progress row, without user_id (the server fills it from auth.uid()). */
export type ProgressRow = ItemKey & Progress;

export type LessonStatusUpdate = 'started' | 'completed';

export type OutboxOp =
  | { kind: 'attempt'; row: AttemptRow }
  | { kind: 'note'; row: NoteRow }
  | { kind: 'progress'; ref: string; row: ProgressRow }
  /** Remove an item_progress row (undoing a flag on an item that had no progress before). */
  | { kind: 'progress_delete'; ref: string; key: ItemKey }
  | { kind: 'my_word'; row: MyWordRow }
  /** Remove a my_words row this device created (by its id; a missing row is fine). */
  | { kind: 'my_word_delete'; id: string }
  | { kind: 'lesson_status'; lessonId: string; status: LessonStatusUpdate; at: string };

/** Ops that set an item's whole progress row: only the latest one per ref is sent. */
export function isProgressOp(op: OutboxOp): op is Extract<OutboxOp, { kind: 'progress' | 'progress_delete' }> {
  return op.kind === 'progress' || op.kind === 'progress_delete';
}

export type StoredOp = OutboxOp & { seq: number };

/** Queue an op inside an already open transaction that includes the outbox store. */
export function addToOutbox(tx: IDBTransaction, op: OutboxOp): void {
  tx.objectStore(OUTBOX).add(op);
}

export async function readOutbox(tx?: IDBTransaction): Promise<StoredOp[]> {
  if (tx) return (await req(tx.objectStore(OUTBOX).getAll())) as StoredOp[];
  return withStores(OUTBOX, 'readonly', (t) => readOutbox(t));
}

export function pendingCount(): Promise<number> {
  return withStores(OUTBOX, 'readonly', (tx) => req(tx.objectStore(OUTBOX).count()));
}

export async function removeOps(seqs: readonly number[]): Promise<void> {
  if (seqs.length === 0) return;
  await withStores(OUTBOX, 'readwrite', (tx) => {
    const store = tx.objectStore(OUTBOX);
    for (const seq of seqs) store.delete(seq);
  });
}

// ── Mutual exclusion ─────────────────────────────────────────────────────────
// Flush and pullProgress never overlap, so a pull can't overwrite progress with
// server rows read before a flush that changed them.

let chain: Promise<unknown> = Promise.resolve();

export function exclusive<T>(fn: () => Promise<T>): Promise<T> {
  const run = chain.then(fn, fn);
  chain = run.catch(() => {});
  return run;
}

// ── Sending ──────────────────────────────────────────────────────────────────

const BATCH = 200;

async function attempt(run: () => PromiseLike<PostgrestLikeResult>): Promise<{ outcome: Outcome; res: PostgrestLikeResult | null }> {
  try {
    const res = await run();
    return { outcome: classify(res), res };
  } catch {
    // supabase-js normally returns fetch failures as { error, status: 0 }; a throw is treated the same.
    return { outcome: 'retry', res: null };
  }
}

/** Fill the columns older queued rows lack, so a batch never sends null into a not-null column. */
function fullAttemptRow(r: AttemptRow): Required<AttemptRow> {
  return {
    ...r,
    helped: r.helped ?? false,
    missed_refs: r.missed_refs ?? [],
    detail: r.detail ?? null,
    partial: r.partial ?? false,
  };
}

function sendAttempts(client: SupabaseClient, rows: AttemptRow[]) {
  return attempt(() =>
    client.from('attempts').upsert(rows.map(fullAttemptRow), { onConflict: 'id', ignoreDuplicates: true }),
  );
}

function sendNotes(client: SupabaseClient, rows: NoteRow[]) {
  return attempt(() => client.from('feedback_notes').upsert(rows, { onConflict: 'id', ignoreDuplicates: true }));
}

function sendProgress(client: SupabaseClient, rows: ProgressRow[]) {
  return attempt(() => client.from('item_progress').upsert(rows, { onConflict: 'user_id,item_type,item_id' }));
}

function sendProgressDelete(client: SupabaseClient, key: ItemKey) {
  return attempt(() => client.from('item_progress').delete().eq('item_type', key.item_type).eq('item_id', key.item_id));
}

/**
 * Insert saved words. A word the learner already has (same hangul, from any
 * source) or a re-send is ignored: unique (user_id, hangul) + do nothing.
 */
function sendMyWords(client: SupabaseClient, rows: MyWordRow[]) {
  return attempt(() => client.from('my_words').upsert(rows, { onConflict: 'user_id,hangul', ignoreDuplicates: true }));
}

function sendMyWordDeletes(client: SupabaseClient, ids: string[]) {
  return attempt(() => client.from('my_words').delete().in('id', ids));
}

function sendLessonStatus(client: SupabaseClient, op: Extract<OutboxOp, { kind: 'lesson_status' }>) {
  return attempt(() => {
    if (op.status === 'started') {
      // Only from a not-yet-started state: never downgrades 'completed', never
      // resets started_at, never revives a 'replaced' lesson.
      return client
        .from('lessons')
        .update({ status: 'started', started_at: op.at })
        .eq('id', op.lessonId)
        .in('status', ['ready', 'checked']);
    }
    return client
      .from('lessons')
      .update({ status: 'completed', completed_at: op.at })
      .eq('id', op.lessonId)
      .neq('status', 'completed');
  });
}

type GroupOf<K extends OutboxOp['kind']> = { kind: K; ops: Extract<StoredOp, { kind: K }>[] };
type Group =
  | GroupOf<'attempt'>
  | GroupOf<'note'>
  | GroupOf<'progress'>
  | GroupOf<'progress_delete'>
  | GroupOf<'my_word'>
  | GroupOf<'my_word_delete'>
  | GroupOf<'lesson_status'>;

/** Kinds sent one op per request. */
const SINGLE: ReadonlySet<OutboxOp['kind']> = new Set(['lesson_status', 'progress_delete']);

function single(op: StoredOp): Group {
  // The cast is safe: op.kind and op are the same variant.
  return { kind: op.kind, ops: [op] } as Group;
}

/** Consecutive ops of one kind go in one request; lesson status and progress deletes one by one. */
function groupOps(ops: readonly StoredOp[]): Group[] {
  const groups: Group[] = [];
  for (const op of ops) {
    const last = groups[groups.length - 1];
    if (!SINGLE.has(op.kind) && last?.kind === op.kind && last.ops.length < BATCH) {
      (last.ops as StoredOp[]).push(op);
    } else {
      groups.push(single(op));
    }
  }
  return groups;
}

async function sendGroup(client: SupabaseClient, g: Group): Promise<{ outcome: Outcome; res: PostgrestLikeResult | null }> {
  switch (g.kind) {
    case 'attempt':
      return sendAttempts(client, g.ops.map((o) => o.row));
    case 'note':
      return sendNotes(client, g.ops.map((o) => o.row));
    case 'progress':
      return sendProgress(client, g.ops.map((o) => o.row));
    case 'progress_delete': {
      const op = g.ops[0];
      return op ? sendProgressDelete(client, op.key) : { outcome: 'ok', res: null };
    }
    case 'my_word':
      return sendMyWords(client, g.ops.map((o) => o.row));
    case 'my_word_delete':
      return sendMyWordDeletes(client, g.ops.map((o) => o.id));
    case 'lesson_status': {
      const op = g.ops[0];
      return op ? sendLessonStatus(client, op) : { outcome: 'ok', res: null };
    }
  }
}

function logDrop(op: StoredOp, res: PostgrestLikeResult | null): void {
  console.warn('[sync] dropping an op the server rejected', { kind: op.kind, seq: op.seq, status: res?.status, error: res?.error });
}

/**
 * A saved word the server rejected. A foreign-key error (23503: its lesson or
 * word-bank word doesn't exist there) is re-sent without the lesson, then
 * without the word link, rather than lost. A unique violation (23505) means the
 * word is already saved: that is fine.
 */
async function resolveMyWord(client: SupabaseClient, row: MyWordRow, res: PostgrestLikeResult | null): Promise<Outcome> {
  if (res?.error?.code === '23505') return 'ok';
  const fallbacks: MyWordRow[] = [];
  if (row.lesson_id !== null) fallbacks.push({ ...row, lesson_id: null });
  if (row.matched_word_id !== null) fallbacks.push({ ...row, lesson_id: null, matched_word_id: null });
  for (const next of fallbacks) {
    if (res?.error?.code !== '23503') break;
    const retry = await sendMyWords(client, [next]);
    if (retry.outcome !== 'drop') return retry.outcome;
    if (retry.res?.error?.code === '23505') return 'ok';
    res = retry.res;
  }
  return 'drop';
}

/**
 * Decide on one op the server rejected with a non-retryable 4xx. An attempt or
 * note whose lesson no longer exists on the server (foreign-key error 23503) is
 * re-sent with lesson_id null rather than lost; a saved word see resolveMyWord;
 * anything else is dropped.
 */
async function resolveRejected(client: SupabaseClient, op: StoredOp, res: PostgrestLikeResult | null): Promise<Outcome> {
  if (op.kind === 'my_word') {
    const outcome = await resolveMyWord(client, op.row, res);
    if (outcome === 'drop') logDrop(op, res);
    return outcome;
  }
  if ((op.kind === 'attempt' || op.kind === 'note') && op.row.lesson_id !== null && res?.error?.code === '23503') {
    const retry =
      op.kind === 'attempt'
        ? await sendAttempts(client, [{ ...op.row, lesson_id: null }])
        : await sendNotes(client, [{ ...op.row, lesson_id: null }]);
    if (retry.outcome !== 'drop') return retry.outcome;
    res = retry.res;
  }
  logDrop(op, res);
  return 'drop';
}

/** Seqs the running flush round read: they may be on their way to the server right now. */
let inFlight: ReadonlySet<number> = new Set();

/**
 * True when a running flush may be sending this op. Writes that cancel a
 * queued op (unsaveWord) use it to tell "never sent" from "maybe sent".
 */
export function maybeSending(seq: number): boolean {
  return inFlight.has(seq);
}

interface RoundResult {
  sent: number;
  stopped: boolean;
  empty: boolean;
}

async function flushRound(client: SupabaseClient): Promise<RoundResult> {
  const all = await readOutbox();
  inFlight = new Set(all.map((op) => op.seq));
  if (all.length === 0) return { sent: 0, stopped: false, empty: true };

  // Coalesce progress upserts / deletes: only the latest pending op per item is sent.
  const latest = new Map<string, number>();
  for (const op of all) if (isProgressOp(op)) latest.set(op.ref, op.seq);
  const superseded: number[] = [];
  const ops: StoredOp[] = [];
  for (const op of all) {
    if (isProgressOp(op) && latest.get(op.ref) !== op.seq) superseded.push(op.seq);
    else ops.push(op);
  }
  await removeOps(superseded);

  let sent = 0;
  for (const g of groupOps(ops)) {
    const { outcome, res } = await sendGroup(client, g);
    if (outcome === 'ok') {
      await removeOps(g.ops.map((o) => o.seq));
      sent += g.ops.length;
      continue;
    }
    if (outcome === 'retry') return { sent, stopped: true, empty: false };
    // Rejected (4xx): look at each op on its own so one bad row can't sink the others.
    for (const op of g.ops) {
      const r = g.ops.length === 1 ? { outcome, res } : await sendGroup(client, single(op));
      const final = r.outcome === 'drop' ? await resolveRejected(client, op, r.res) : r.outcome;
      if (final === 'retry') return { sent, stopped: true, empty: false };
      if (final === 'ok') sent += 1;
      await removeOps([op.seq]);
    }
  }
  return { sent, stopped: false, empty: false };
}

export interface FlushResult {
  sent: number;
  pending: number;
}

const MAX_ROUNDS = 20;
let flushing: Promise<FlushResult> | null = null;
let rerun = false;

async function runFlush(): Promise<FlushResult> {
  const client = getClient();
  let sent = 0;
  try {
    if (client && (await hasSession(client))) {
      do {
        rerun = false;
        let stopped = false;
        for (let round = 0; round < MAX_ROUNDS; round++) {
          const r = await flushRound(client);
          sent += r.sent;
          if (r.stopped) stopped = true;
          if (r.stopped || r.empty) break;
        }
        if (stopped) break;
      } while (rerun);
    }
  } finally {
    inFlight = new Set();
  }
  return { sent, pending: await pendingCount() };
}

/**
 * Send queued writes in order. Only one flush runs at a time; a call during a
 * flush joins it (and makes it look at the outbox once more before finishing,
 * or start a new flush if it came too late for that).
 * Skipped (sent 0) when Supabase isn't configured or nobody is signed in.
 */
export function flushOutbox(): Promise<FlushResult> {
  if (flushing) {
    rerun = true;
    return flushing;
  }
  const p = exclusive(runFlush).finally(() => {
    flushing = null;
    // A call that joined after the flush's last look at the outbox (while it was
    // counting what is left) would otherwise wait for the next interval: run again.
    if (rerun) {
      rerun = false;
      flushOutbox().catch((err: unknown) => console.warn('[sync] flush failed', err));
    }
  });
  flushing = p;
  return p;
}

let autoFlush = true;

/** Tests only: stop writes from starting a background flush. */
export function __setAutoFlushForTests(on: boolean): void {
  autoFlush = on;
}

/** Start a flush without waiting for it (after a local write). */
export function triggerFlush(): void {
  if (!autoFlush) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  flushOutbox().catch((err: unknown) => console.warn('[sync] flush failed', err));
}

const INTERVAL_MS = 60_000;

/** Flush now, when back online, when the app becomes visible, and every 60 s. Returns cleanup. */
export function startSync(): () => void {
  const kick = () => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    flushOutbox().catch((err: unknown) => console.warn('[sync] flush failed', err));
  };
  kick();
  const onVisible = () => {
    if (document.visibilityState === 'visible') kick();
  };
  const hasWindow = typeof window !== 'undefined';
  const hasDocument = typeof document !== 'undefined';
  if (hasWindow) window.addEventListener('online', kick);
  if (hasDocument) document.addEventListener('visibilitychange', onVisible);
  const timer = setInterval(kick, INTERVAL_MS);
  return () => {
    if (hasWindow) window.removeEventListener('online', kick);
    if (hasDocument) document.removeEventListener('visibilitychange', onVisible);
    clearInterval(timer);
  };
}
