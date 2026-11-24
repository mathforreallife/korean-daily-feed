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
  return { items, index: 0, firstTry: {}, skipped: [], known: [] };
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
  return { ...q, items, firstTry };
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
  /** Exercises that were re-queued. */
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
    retried: q.items.filter((it) => it.attempt > 0).length,
    skipped: q.skipped.length,
  };
}
