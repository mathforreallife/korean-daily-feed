// Local item_progress cache + the writes that change it.

import {
  applyAttempt,
  applyFlag,
  applyPlacement,
  localDate,
  newProgress,
  restoreProgress,
  type Flag,
  type Progress,
  type Skill,
} from '../review/index.ts';
import { getClient, hasSession } from './client.ts';
import { PROGRESS, OUTBOX, req, withStores } from './idb.ts';
import { addToOutbox, exclusive, isProgressOp, readOutbox, triggerFlush, type AttemptRow } from './outbox.ts';
import { parseRef, toRef, type ItemKey, type ItemType } from './refs.ts';

export interface AttemptInput {
  lessonId: string | null;
  exerciseId: string;
  refs: string[];
  skill: Skill;
  correct: boolean;
  answer: string;
  ms: number;
  placement?: boolean;
  /** Help (a hint or the answer) was used: a correct answer then counts as "not yet known". */
  helped?: boolean;
  /**
   * Half right (PLAN §17): a typed answer that was only right after fixing
   * small slips. A correct partial answer counts like a helped one.
   */
  partial?: boolean;
  /**
   * The specific refs missed inside the exercise. When the answer is wrong and
   * this is non-empty, only these refs get the wrong answer; the exercise's
   * other refs count as correct.
   */
  missedRefs?: string[];
  /** Extra detail for the nightly generator (a JSON object, kept small). */
  detail?: Record<string, unknown>;
}

/** Largest detail object stored, in UTF-8 bytes of its JSON (the server allows 8000 in its own format). */
const MAX_DETAIL_BYTES = 6000;

/** A JSON-safe copy of `detail`, or a small marker when it is too big / not serialisable. */
function safeDetail(detail: Record<string, unknown> | undefined): Record<string, unknown> | null {
  if (!detail) return null;
  try {
    const json = JSON.stringify(detail);
    if (new TextEncoder().encode(json).length > MAX_DETAIL_BYTES) return { truncated: true };
    const copy: unknown = JSON.parse(json);
    return copy !== null && typeof copy === 'object' && !Array.isArray(copy) ? (copy as Record<string, unknown>) : null;
  } catch {
    return { truncated: true };
  }
}

/** The canonical form of a ref, or null when it is malformed. */
function canonicalRef(ref: string): string | null {
  const key = parseRef(ref);
  return key ? toRef(key) : null;
}

function warnBadRef(ref: string): void {
  console.warn('[sync] ignoring an item ref that is not <word|grammar|jamo|myword>:<id>', ref);
}

/** One item's progress before a change (null when it had no progress row) and right after it. */
export interface Snapshot {
  ref: string;
  before: Progress | null;
  /** The row the change wrote. */
  after?: Progress;
  /** The change's id in this page's change journal (see below), used to undo it exactly. */
  change?: string;
}

/**
 * Same moment in time. The device writes '...123Z' but the server's
 * timestamptz comes back as '...123+00:00', so the text alone can't be compared.
 */
export function sameInstant(a: string | null, b: string | null): boolean {
  if (a === b) return true;
  if (a === null || b === null) return false;
  const ta = Date.parse(a);
  const tb = Date.parse(b);
  return Number.isFinite(ta) && ta === tb;
}

/** A timestamp in the device's own form ('...Z'); text that isn't a date is kept as it is. */
function isoInstant(v: string | null | undefined): string | null {
  if (v === null || v === undefined) return null;
  const t = Date.parse(v);
  return Number.isFinite(t) ? new Date(t).toISOString() : v;
}

/** Same progress, field by field (key order, array identity and timestamp format don't matter). */
function sameProgress(a: Progress | null, b: Progress | null): boolean {
  if (a === null || b === null) return a === b;
  return (
    a.box === b.box &&
    a.due_date === b.due_date &&
    a.correct_count === b.correct_count &&
    a.wrong_count === b.wrong_count &&
    sameInstant(a.introduced_at, b.introduced_at) &&
    sameInstant(a.mastered_at, b.mastered_at) &&
    sameInstant(a.last_seen, b.last_seen) &&
    a.flag === b.flag &&
    sameInstant(a.flag_at, b.flag_at) &&
    a.days_correct.join('|') === b.days_correct.join('|') &&
    a.skills_correct.join('|') === b.skills_correct.join('|')
  );
}

// ── Change journal (PLAN §17: every flag can be undone exactly) ─────────────
// Every change made through stepProgressIn on this page is kept per item as a
// pure step. Undoing a flag marks its change undone and recomputes the item
// from the progress it had before the first journalled change, re-applying
// every change that is still live. So undoing a flag gives exactly the item
// as if the flag had never been pressed: answers given after the flag are
// re-applied to the pre-flag state (a mastered word is not demoted by an
// undone "Practise more"), and flags can be undone in any order.
// The journal lives in memory only (undo tokens live in React state too). It
// is trusted only while the stored row still equals what the journal last
// wrote; otherwise (another device's row came in, a transaction aborted) it is
// restarted from the stored row and undo falls back to taking back the flag.

interface JournalChange {
  id: string;
  step: (p: Progress) => Progress;
  today: string;
  nowIso: string;
  undone: boolean;
}

interface ItemJournal {
  /** The item's progress before the first change kept here. */
  base: Progress | null;
  changes: JournalChange[];
  /** What the journal last wrote for the item. */
  state: Progress | null;
}

/** Changes kept per item; older ones are folded into `base` and can no longer be undone exactly. */
const MAX_JOURNAL = 50;
const journals = new Map<string, ItemJournal>();

function copyOrNull(p: Progress | null): Progress | null {
  return p === null ? null : restoreProgress(p);
}

function replay(j: ItemJournal): Progress | null {
  let p = copyOrNull(j.base);
  for (const c of j.changes) if (!c.undone) p = c.step(p ?? newProgress(c.today, c.nowIso));
  return copyOrNull(p);
}

/** Drop an item's journal if the transaction that changed it doesn't commit. */
function forgetOnAbort(tx: IDBTransaction, ref: string): void {
  const forget = () => journals.delete(ref);
  tx.addEventListener('abort', forget);
  tx.addEventListener('error', forget);
}

function journalChange(
  tx: IDBTransaction,
  ref: string,
  current: Progress | null,
  change: JournalChange,
  next: Progress,
): void {
  let j = journals.get(ref);
  if (!j || !sameProgress(j.state, current)) {
    j = { base: copyOrNull(current), changes: [], state: copyOrNull(current) };
    journals.set(ref, j);
  }
  j.changes.push(change);
  j.state = restoreProgress(next);
  while (j.changes.length > MAX_JOURNAL) {
    const oldest = j.changes.shift()!;
    if (!oldest.undone) j.base = oldest.step(copyOrNull(j.base) ?? newProgress(oldest.today, oldest.nowIso));
  }
  forgetOnAbort(tx, ref);
}

/** Tests only: forget the change journal. */
export function __resetProgressJournalForTests(): void {
  journals.clear();
}

/**
 * Undo token for recordFlag (PLAN §17: every flag can be undone). Treat it as
 * opaque; it is a plain, structured-cloneable object, so it can be kept in
 * React state. It holds the exact progress of every ref before the flag.
 */
export interface FlagUndo {
  readonly snapshots: readonly Snapshot[];
}

/** Canonical refs (one per item, even when two spellings name the same item) and their keys. */
function itemKeys(refs: readonly string[]): Map<string, ItemKey> {
  const keys = new Map<string, ItemKey>();
  for (const ref of new Set(refs)) {
    const key = parseRef(ref);
    if (key) keys.set(toRef(key), key);
    else warnBadRef(ref);
  }
  return keys;
}

/**
 * Update each ref's progress with `step` and queue a full-row upsert for it,
 * inside `tx` (which must include PROGRESS and OUTBOX). Returns each item's
 * progress before the change. `step` must be pure: it is re-applied when an
 * earlier flag on the item is undone.
 */
export async function stepProgressIn(
  tx: IDBTransaction,
  refs: readonly string[],
  step: (p: Progress, ref: string) => Progress,
  nowIso: string,
  today: string,
): Promise<Snapshot[]> {
  const store = tx.objectStore(PROGRESS);
  const snapshots: Snapshot[] = [];
  for (const [canonical, key] of itemKeys(refs)) {
    const current = ((await req(store.get(canonical))) as Progress | undefined) ?? null;
    const next = step(current ?? newProgress(today, nowIso), canonical);
    const change: JournalChange = {
      id: crypto.randomUUID(),
      step: (p) => step(p, canonical),
      today,
      nowIso,
      undone: false,
    };
    journalChange(tx, canonical, current, change, next);
    snapshots.push({
      ref: canonical,
      before: copyOrNull(current),
      after: restoreProgress(next),
      change: change.id,
    });
    store.put(next, canonical);
    addToOutbox(tx, { kind: 'progress', ref: canonical, row: { ...key, ...next } });
  }
  return snapshots;
}

/**
 * Without a usable journal: put `before` back while the row is still what the
 * change wrote; when it changed since but still carries this flag, take back
 * only the flag; when a newer flag is on it, leave it alone (undefined).
 */
function fallbackRestore(current: Progress | null, before: Progress | null, after: Progress | undefined): Progress | null | undefined {
  if (after === undefined || current === null || sameProgress(current, after)) return copyOrNull(before);
  if (current.flag === after.flag && sameInstant(current.flag_at, after.flag_at)) {
    return { ...restoreProgress(current), flag: before?.flag ?? null, flag_at: before?.flag_at ?? null };
  }
  return undefined;
}

/**
 * Undo the changes in `snapshots`, inside `tx` (PROGRESS and OUTBOX). Each
 * item becomes exactly what it would be had the change never happened: its
 * progress before the change, with every later change that is still live
 * (answers, other flags) re-applied. An item that ends with no change at all
 * loses its row again, locally and on the server, so the scheduler and the
 * generator see it as before. Undoing the same change twice does nothing.
 */
export async function restoreSnapshotsIn(tx: IDBTransaction, snapshots: readonly Snapshot[]): Promise<void> {
  const store = tx.objectStore(PROGRESS);
  for (const { ref, before, after, change } of snapshots) {
    const key = parseRef(ref);
    if (!key) continue;
    const canonical = toRef(key);
    const current = ((await req(store.get(canonical))) as Progress | undefined) ?? null;
    const j = journals.get(canonical);
    const entry = change === undefined ? undefined : j?.changes.find((c) => c.id === change);
    let row: Progress | null | undefined;
    if (j && entry && sameProgress(j.state, current)) {
      if (entry.undone) continue;
      entry.undone = true;
      row = replay(j);
      j.state = copyOrNull(row);
      forgetOnAbort(tx, canonical);
      if (j.changes.every((c) => c.undone)) journals.delete(canonical);
    } else {
      if (j) journals.delete(canonical);
      row = fallbackRestore(current, before, after);
      if (row === undefined) continue;
    }
    if (row === null) {
      store.delete(canonical);
      addToOutbox(tx, { kind: 'progress_delete', ref: canonical, key });
    } else {
      store.put(row, canonical);
      addToOutbox(tx, { kind: 'progress', ref: canonical, row: { ...key, ...row } });
    }
  }
}

/**
 * Update each ref's progress with `step` and queue a full-row upsert for it,
 * all in one transaction (with `extra` ops), so concurrent writes can't lose an update.
 */
async function updateProgress(
  refs: readonly string[],
  step: (p: Progress, ref: string) => Progress,
  nowIso: string,
  today: string,
  extra?: (tx: IDBTransaction) => void,
): Promise<Snapshot[]> {
  return withStores([PROGRESS, OUTBOX], 'readwrite', async (tx) => {
    extra?.(tx);
    return stepProgressIn(tx, refs, step, nowIso, today);
  });
}

/**
 * Store one answer and update each ref's progress.
 * - Wrong with missedRefs: only the missed refs get the wrong answer; the
 *   exercise's other refs count as correct (e.g. one mismatched pair).
 *   Missed refs that are not among `refs` are tracked too.
 * - Otherwise every ref gets the same result.
 * - helped is passed to the scheduler (a helped correct answer doesn't raise
 *   the box). A helped placement answer never counts as known.
 * - partial (half right, PLAN §17) works like helped: stored on the attempt,
 *   and a correct partial answer doesn't raise the box (due tomorrow); a
 *   partial placement answer never counts as known.
 */
export async function recordAttempt(a: AttemptInput): Promise<void> {
  const now = new Date();
  const nowIso = now.toISOString();
  const today = localDate(now);
  const helped = a.helped === true;
  const partialAnswer = a.partial === true;
  const missedRefs = [...new Set(a.missedRefs ?? [])];
  const row: AttemptRow = {
    id: crypto.randomUUID(),
    lesson_id: a.lessonId,
    exercise_id: a.exerciseId,
    item_ids: [...a.refs],
    skill: a.skill,
    correct: a.correct,
    answer_given: a.answer,
    ms: Number.isFinite(a.ms) ? Math.max(0, Math.round(a.ms)) : 0,
    created_at: nowIso,
    helped,
    missed_refs: missedRefs,
    detail: safeDetail(a.detail),
    partial: partialAnswer,
  };

  const perRef = !a.correct && missedRefs.length > 0;
  const missed = new Set(missedRefs.map(canonicalRef).filter((r): r is string => r !== null));
  const refs = perRef ? [...a.refs, ...missedRefs] : a.refs;
  const correctFor = (ref: string) => (perRef ? !missed.has(ref) : a.correct);

  const step = a.placement
    ? (p: Progress, ref: string) => applyPlacement(p, correctFor(ref) && !helped && !partialAnswer, today, nowIso)
    : (p: Progress, ref: string) =>
        applyAttempt(p, { correct: correctFor(ref), skill: a.skill, today, nowIso, helped, partial: partialAnswer });
  await updateProgress(refs, step, nowIso, today, (tx) => addToOutbox(tx, { kind: 'attempt', row }));
  triggerFlush();
}

/**
 * Apply an item button (or "I don't need this word") to each ref. Returns a
 * token that undoFlag uses to put every item back exactly as it was.
 */
export async function recordFlag(refs: string[], flag: Flag): Promise<FlagUndo> {
  const now = new Date();
  const nowIso = now.toISOString();
  const today = localDate(now);
  const snapshots = await updateProgress(refs, (p) => applyFlag(p, flag, today, nowIso), nowIso, today);
  triggerFlush();
  return { snapshots };
}

/**
 * Undo a flag (PLAN §17): every ref becomes exactly what it would be had the
 * flag never been pressed, through the outbox like any other change. A ref
 * that had no progress row loses its row again (locally and on the server).
 * Answers and other flags recorded after it are kept, re-applied to the
 * pre-flag progress, so flags can be undone in any order. Undoing twice is
 * harmless.
 */
export async function undoFlag(token: FlagUndo): Promise<void> {
  if (token.snapshots.length === 0) return;
  await withStores([PROGRESS, OUTBOX], 'readwrite', (tx) => restoreSnapshotsIn(tx, token.snapshots));
  triggerFlush();
}

export async function getProgress(ref: string): Promise<Progress | null> {
  const key = parseRef(ref);
  const canonical = key ? toRef(key) : ref;
  const p = await withStores(PROGRESS, 'readonly', (tx) => req(tx.objectStore(PROGRESS).get(canonical)));
  return (p as Progress | undefined) ?? null;
}

export async function getAllProgress(): Promise<Map<string, Progress>> {
  return withStores(PROGRESS, 'readonly', async (tx) => {
    const store = tx.objectStore(PROGRESS);
    const [keys, values] = await Promise.all([req(store.getAllKeys()), req(store.getAll())]);
    const map = new Map<string, Progress>();
    keys.forEach((k, i) => {
      const v = values[i] as Progress | undefined;
      if (typeof k === 'string' && v) map.set(k, v);
    });
    return map;
  });
}

// ── Download ─────────────────────────────────────────────────────────────────

const PROGRESS_COLUMNS =
  'item_type, item_id, box, due_date, correct_count, wrong_count, days_correct, skills_correct, introduced_at, mastered_at, last_seen, flag, flag_at';
const PAGE = 1000;

interface ServerProgressRow extends Progress {
  item_type: ItemType;
  item_id: string;
}

/** A server row in the device's form: timestamps as '...Z', so it compares equal to what this device wrote. */
function toProgress(r: ServerProgressRow): Progress {
  return {
    box: r.box,
    due_date: r.due_date,
    correct_count: r.correct_count,
    wrong_count: r.wrong_count,
    days_correct: r.days_correct ?? [],
    skills_correct: r.skills_correct ?? [],
    introduced_at: isoInstant(r.introduced_at),
    mastered_at: isoInstant(r.mastered_at),
    last_seen: isoInstant(r.last_seen),
    flag: r.flag ?? null,
    flag_at: isoInstant(r.flag_at),
  };
}

/**
 * Download every item_progress row into the local cache. Items with a progress
 * change still waiting in the outbox keep their local (newer) state. Does
 * nothing without Supabase or a session; throws on a network error.
 */
export function pullProgress(): Promise<void> {
  return exclusive(async () => {
    const client = getClient();
    if (!client || !(await hasSession(client))) return;
    const rows: ServerProgressRow[] = [];
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await client
        .from('item_progress')
        .select(PROGRESS_COLUMNS)
        .order('item_type')
        .order('item_id')
        .range(from, from + PAGE - 1);
      if (error) throw new Error(`pullProgress failed: ${error.message}`);
      const page = (data ?? []) as unknown as ServerProgressRow[];
      rows.push(...page);
      if (page.length < PAGE) break;
    }
    await withStores([PROGRESS, OUTBOX], 'readwrite', async (tx) => {
      const pending = new Set<string>();
      for (const op of await readOutbox(tx)) if (isProgressOp(op)) pending.add(op.ref);
      const store = tx.objectStore(PROGRESS);
      for (const r of rows) {
        const ref = toRef({ item_type: r.item_type, item_id: r.item_id });
        if (!pending.has(ref)) store.put(toProgress(r), ref);
      }
    });
  });
}
