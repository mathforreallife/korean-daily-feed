// Local item_progress cache + the writes that change it.

import {
  applyAttempt,
  applyFlag,
  applyPlacement,
  localDate,
  newProgress,
  type Flag,
  type Progress,
  type Skill,
} from '../review/index.ts';
import { getClient, hasSession } from './client.ts';
import { PROGRESS, OUTBOX, req, withStores } from './idb.ts';
import { addToOutbox, exclusive, readOutbox, triggerFlush, type AttemptRow } from './outbox.ts';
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
): Promise<void> {
  // One step per item, even when two spellings of a ref name the same item.
  const keys = new Map<string, ItemKey>();
  for (const ref of new Set(refs)) {
    const key = parseRef(ref);
    if (key) keys.set(toRef(key), key);
    else warnBadRef(ref);
  }
  await withStores([PROGRESS, OUTBOX], 'readwrite', async (tx) => {
    extra?.(tx);
    const store = tx.objectStore(PROGRESS);
    for (const [canonical, key] of keys) {
      const current = (await req(store.get(canonical))) as Progress | undefined;
      const next = step(current ?? newProgress(today, nowIso), canonical);
      store.put(next, canonical);
      addToOutbox(tx, { kind: 'progress', ref: canonical, row: { ...key, ...next } });
    }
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
 */
export async function recordAttempt(a: AttemptInput): Promise<void> {
  const now = new Date();
  const nowIso = now.toISOString();
  const today = localDate(now);
  const helped = a.helped === true;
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
  };

  const partial = !a.correct && missedRefs.length > 0;
  const missed = new Set(missedRefs.map(canonicalRef).filter((r): r is string => r !== null));
  const refs = partial ? [...a.refs, ...missedRefs] : a.refs;
  const correctFor = (ref: string) => (partial ? !missed.has(ref) : a.correct);

  const step = a.placement
    ? (p: Progress, ref: string) => applyPlacement(p, correctFor(ref) && !helped, today, nowIso)
    : (p: Progress, ref: string) => applyAttempt(p, { correct: correctFor(ref), skill: a.skill, today, nowIso, helped });
  await updateProgress(refs, step, nowIso, today, (tx) => addToOutbox(tx, { kind: 'attempt', row }));
  triggerFlush();
}

export async function recordFlag(refs: string[], flag: Flag): Promise<void> {
  const now = new Date();
  const nowIso = now.toISOString();
  const today = localDate(now);
  await updateProgress(refs, (p) => applyFlag(p, flag, today, nowIso), nowIso, today);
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

function toProgress(r: ServerProgressRow): Progress {
  return {
    box: r.box,
    due_date: r.due_date,
    correct_count: r.correct_count,
    wrong_count: r.wrong_count,
    days_correct: r.days_correct ?? [],
    skills_correct: r.skills_correct ?? [],
    introduced_at: r.introduced_at ?? null,
    mastered_at: r.mastered_at ?? null,
    last_seen: r.last_seen ?? null,
    flag: r.flag ?? null,
    flag_at: r.flag_at ?? null,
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
      for (const op of await readOutbox(tx)) if (op.kind === 'progress') pending.add(op.ref);
      const store = tx.objectStore(PROGRESS);
      for (const r of rows) {
        const ref = toRef({ item_type: r.item_type, item_id: r.item_id });
        if (!pending.has(ref)) store.put(toProgress(r), ref);
      }
    });
  });
}
