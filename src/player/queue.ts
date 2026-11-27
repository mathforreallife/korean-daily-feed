// Pure exercise-queue logic for the lesson player. No React, no I/O, so it is
// easy to test. Every function returns a new queue and never mutates its input.
//
// Rules:
// - The lesson's sections are flattened into one queue, in order.
// - A wrong first answer re-queues the exercise ONCE at the end ("practise
//   until you get it"). new_word and placement exercises are never re-queued.
//   When the result carries focusedRetry exercises (only the missed parts, e.g.
//   one listen_choose per mismatched pair), those are queued instead, each once.
// - "I don't need this word" (skipRef) drops every remaining item that uses it.
// - "Already know" on an unanswered exercise skips it (no attempt) and removes
//   any pending re-queue of it; on an answered one it only removes the re-queue.
// - Accuracy counts first tries only, without new_word cards and skipped items.
// - "Can't speak/listen now" (PLAN §17): skipCurrent skips the current item with
//   no attempt, and skipWhile skips every item a pause covers as the queue moves.
// - Flags can be undone (PLAN §17): unskipRef and unmarkKnown put back exactly
//   the items skipRef and markKnown dropped (droppedByRef / pendingRetries).
//   An item that also uses another ref still marked "not needed" stays out.
// - Extra review items (the words saved with the highlighter) are appended at
//   the end with appendReview; they are not first tries, so not in accuracy,
//   and not retries either ("practised again" counts only played retries).
import type { Exercise, Lesson, SectionKind } from '../lib/lesson/types.ts';

export interface QueueItem {
  exercise: Exercise;
  sectionTitle: string;
  sectionKind: SectionKind;
  /** 0 = first try, 1 = the one re-queued retry. */
  attempt: number;
  /** Unique in the queue: exercise id + attempt. Use it as the React key. */
  key: string;
  /** The lesson exercise this item comes from (its own id, or the parent's for a focused retry). */
  sourceId: string;
  /** A label shown instead of the section title (e.g. "Words you saved"). */
  label?: string;
  /** An extra review item from appendReview (not a retry of a lesson exercise). */
  review?: boolean;
}

export interface PlayerQueue {
  items: QueueItem[];
  /** Index of the current item; equals items.length when the lesson is done. */
  index: number;
  /** Exercise id → was the first try correct. */
  firstTry: Record<string, boolean>;
  /** Exercise ids skipped with "Already know" before they were answered. */
  skipped: string[];
  /** Exercise ids flagged "Already know"; never re-queued. */
  known: string[];
  /** Source ids of lesson exercises whose retry was answered (played, not skipped). */
  practisedAgain: string[];
}

function makeItem(
  exercise: Exercise,
  sectionTitle: string,
  sectionKind: SectionKind,
  attempt: number,
  sourceId: string = exercise.id,
): QueueItem {
  return { exercise, sectionTitle, sectionKind, attempt, key: `${exercise.id}#${attempt}`, sourceId };
}

/** Flattens the lesson's sections into a queue. */
export function createQueue(lesson: Lesson): PlayerQueue {
  const items: QueueItem[] = [];
  for (const section of lesson.sections) {
    for (const exercise of section.exercises) {
      items.push(makeItem(exercise, section.title, section.kind, 0));
    }
  }
  return { items, index: 0, firstTry: {}, skipped: [], known: [], practisedAgain: [] };
}

/** The current item, or null when the lesson is done. */
export function currentItem(q: PlayerQueue): QueueItem | null {
  return q.items[q.index] ?? null;
}

export function isDone(q: PlayerQueue): boolean {
  return q.index >= q.items.length;
}

/** Whether a wrong answer to this item may be re-queued. */
export function canRequeue(q: PlayerQueue, item: QueueItem): boolean {
  const { exercise } = item;
  if (item.attempt !== 0) return false;
  if (exercise.type === 'new_word' || exercise.placement) return false;
  if (q.known.includes(item.sourceId)) return false;
  return !q.items.some((it) => it.sourceId === item.sourceId && it.attempt > 0);
}

/**
 * Records the answer to the current item. Does not move on (the feedback bar
 * shows first). A wrong first answer queues focusedRetry (each once, keys made
 * unique) when given, else the whole exercise once.
 */
export function answerCurrent(q: PlayerQueue, correct: boolean, focusedRetry?: readonly Exercise[]): PlayerQueue {
  const item = currentItem(q);
  if (!item) return q;
  const firstTry = item.attempt === 0 ? { ...q.firstTry, [item.exercise.id]: correct } : q.firstTry;
  // Counted when answered, so a retry a pause or "Already know" skipped is not;
  // several focused retries of one exercise count as one exercise.
  const practisedAgain =
    item.attempt > 0 && !item.review && !q.practisedAgain.includes(item.sourceId)
      ? [...q.practisedAgain, item.sourceId]
      : q.practisedAgain;
  let items = q.items;
  if (!correct && canRequeue(q, item)) {
    const taken = new Set(items.map((it) => it.key));
    const retries: QueueItem[] = [];
    for (const ex of focusedRetry ?? []) {
      const it = makeItem(ex, item.sectionTitle, item.sectionKind, 1, item.sourceId);
      if (taken.has(it.key)) continue;
      taken.add(it.key);
      retries.push(it);
    }
    if (retries.length === 0) retries.push(makeItem(item.exercise, item.sectionTitle, item.sectionKind, 1));
    items = [...items, ...retries];
  }
  return { ...q, items, firstTry, practisedAgain };
}

/**
 * "I don't need this word": drops every item after the current one whose refs
 * include `ref`. Dropped first tries count as skipped.
 */
export function skipRef(q: PlayerQueue, ref: string): PlayerQueue {
  const dropped = q.items.filter((it, i) => i > q.index && it.exercise.refs.includes(ref));
  if (dropped.length === 0) return q;
  const items = q.items.filter((it, i) => i <= q.index || !it.exercise.refs.includes(ref));
  const skipped = [...q.skipped];
  for (const it of dropped) {
    if (it.attempt === 0 && !skipped.includes(it.exercise.id)) skipped.push(it.exercise.id);
  }
  return { ...q, items, skipped };
}

/** Moves to the next item. */
export function advance(q: PlayerQueue): PlayerQueue {
  return { ...q, index: Math.min(q.index + 1, q.items.length) };
}

/**
 * "Already know" on the current item. Removes any pending re-queue of it and,
 * when it has not been answered yet, skips it (counts as no attempt).
 */
export function markKnown(q: PlayerQueue, answered: boolean): PlayerQueue {
  const item = currentItem(q);
  if (!item) return q;
  const id = item.sourceId;
  // Pending retries (and focused retries) come after the current index; drop them.
  const items = q.items.filter((it, i) => i <= q.index || it.sourceId !== id);
  const known = q.known.includes(id) ? q.known : [...q.known, id];
  const next: PlayerQueue = { ...q, items, known };
  if (answered) return next;
  const skipped =
    item.attempt === 0 && !next.skipped.includes(item.exercise.id) ? [...next.skipped, item.exercise.id] : next.skipped;
  return { ...next, skipped, index: q.index + 1 };
}

/**
 * Skips the current item without an attempt (e.g. "Can't speak now") and
 * moves on. A first try counts as skipped; pending retries of it are dropped.
 */
export function skipCurrent(q: PlayerQueue): PlayerQueue {
  const item = currentItem(q);
  if (!item) return q;
  const items = q.items.filter((it, i) => i <= q.index || it.sourceId !== item.sourceId || item.attempt > 0);
  const skipped =
    item.attempt === 0 && !q.skipped.includes(item.exercise.id) ? [...q.skipped, item.exercise.id] : q.skipped;
  return { ...q, items, skipped, index: q.index + 1 };
}

/** Skips (with skipCurrent) the current item and the ones after it while `skip` says so. */
export function skipWhile(q: PlayerQueue, skip: (item: QueueItem) => boolean): PlayerQueue {
  let next = q;
  for (let item = currentItem(next); item && skip(item); item = currentItem(next)) next = skipCurrent(next);
  return next;
}

/** An item skipRef dropped, with the key of the item it came after (to put it back in place). */
export interface DroppedItem {
  item: QueueItem;
  after: string | null;
}

/** The items after the current one that skipRef(q, ref) would drop, for undo. */
export function droppedByRef(q: PlayerQueue, ref: string): DroppedItem[] {
  const out: DroppedItem[] = [];
  q.items.forEach((it, i) => {
    if (i > q.index && it.exercise.refs.includes(ref)) out.push({ item: it, after: q.items[i - 1]?.key ?? null });
  });
  return out;
}

/** The pending retries of the current item that markKnown would drop, for undo. */
export function pendingRetries(q: PlayerQueue): QueueItem[] {
  const item = currentItem(q);
  if (!item) return [];
  return q.items.filter((it, i) => i > q.index && it.sourceId === item.sourceId);
}

/** Keys already in the queue. */
function keysOf(q: PlayerQueue): Set<string> {
  return new Set(q.items.map((it) => it.key));
}

/** True when the item uses one of `refs` (e.g. the refs still marked "I don't need this word"). */
function usesAny(item: QueueItem, refs: readonly string[]): boolean {
  return item.exercise.refs.some((r) => refs.includes(r));
}

/**
 * The items in `restore` that must stay out because they also use a ref in
 * `stillSkipped`, each with the first such ref. The player moves them to that
 * ref's restore list, so undoing that ref later brings them back.
 */
export function heldBack(
  restore: readonly DroppedItem[],
  stillSkipped: readonly string[],
): { ref: string; dropped: DroppedItem }[] {
  const out: { ref: string; dropped: DroppedItem }[] = [];
  for (const d of restore) {
    const ref = d.item.exercise.refs.find((r) => stillSkipped.includes(r));
    if (ref !== undefined) out.push({ ref, dropped: d });
  }
  return out;
}

/**
 * Undoes "I don't need this word": puts the items skipRef dropped (from
 * droppedByRef) back where they were (after the same item; never before the
 * current one), and un-counts them as skipped. Items that also use a ref in
 * `stillSkipped` (another word still marked "not needed") stay out.
 */
export function unskipRef(
  q: PlayerQueue,
  restore: readonly DroppedItem[],
  stillSkipped: readonly string[] = [],
): PlayerQueue {
  const taken = keysOf(q);
  const items = [...q.items];
  const firstIds = new Set<string>();
  for (const { item, after } of restore) {
    if (taken.has(item.key) || usesAny(item, stillSkipped)) continue;
    const anchor = after === null ? -1 : items.findIndex((it) => it.key === after);
    items.splice(Math.max(anchor + 1, q.index + 1), 0, item);
    taken.add(item.key);
    if (item.attempt === 0) firstIds.add(item.exercise.id);
  }
  if (items.length === q.items.length) return q;
  return { ...q, items, skipped: q.skipped.filter((id) => !firstIds.has(id)) };
}

/**
 * Undoes "Already know" on an answered item: it is no longer known, and the
 * retries markKnown dropped (from pendingRetries) go back at the end.
 */
export function unmarkKnown(q: PlayerQueue, sourceId: string, restore: readonly QueueItem[]): PlayerQueue {
  const taken = keysOf(q);
  const back = restore.filter((it) => !taken.has(it.key));
  return { ...q, items: [...q.items, ...back], known: q.known.filter((id) => id !== sourceId) };
}

/**
 * Appends review exercises at the end (e.g. one per saved word). They are
 * extra practice: attempt 1, so they never count toward accuracy and are
 * never re-queued. Ids already in the queue are skipped.
 */
export function appendReview(
  q: PlayerQueue,
  exercises: readonly Exercise[],
  opts: { sectionTitle: string; label: string },
): PlayerQueue {
  const taken = keysOf(q);
  const added: QueueItem[] = [];
  for (const ex of exercises) {
    const it: QueueItem = { ...makeItem(ex, opts.sectionTitle, 'review', 1), label: opts.label, review: true };
    if (taken.has(it.key)) continue;
    taken.add(it.key);
    added.push(it);
  }
  return added.length === 0 ? q : { ...q, items: [...q.items, ...added] };
}

/** Progress for the progress bar: items finished out of all items (retries included). */
export function progress(q: PlayerQueue): { done: number; total: number } {
  return { done: Math.min(q.index, q.items.length), total: q.items.length };
}

export interface QueueStats {
  /** First tries that count toward accuracy (no new_word, no skipped). */
  firstTries: number;
  firstTryCorrect: number;
  /** 0–100, or null when nothing was graded. */
  accuracy: number | null;
  /** Lesson exercises practised again: a retry (or focused retries) actually answered. */
  retried: number;
  skipped: number;
}

export function queueStats(q: PlayerQueue): QueueStats {
  const types = new Map(q.items.map((it) => [it.exercise.id, it.exercise.type]));
  let firstTries = 0;
  let firstTryCorrect = 0;
  for (const [id, correct] of Object.entries(q.firstTry)) {
    if (types.get(id) === 'new_word') continue;
    firstTries += 1;
    if (correct) firstTryCorrect += 1;
  }
  return {
    firstTries,
    firstTryCorrect,
    accuracy: firstTries === 0 ? null : Math.round((firstTryCorrect / firstTries) * 100),
    retried: q.practisedAgain.length,
    skipped: q.skipped.length,
  };
}
