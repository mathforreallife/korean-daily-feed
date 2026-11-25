// Leitner-style review scheduler (PLAN §8).
//
// Every function is pure: it takes a Progress and returns a new one. Field
// names match the Supabase `item_progress` columns (supabase/migrations/0001_init.sql).
// All dates are the learner's local 'YYYY-MM-DD' day; timestamps are ISO strings.

import { addDays, daysBetween } from './dates.ts';

export type Skill = 'reading' | 'listening' | 'writing' | 'speaking' | 'grammar';
export type Flag = 'known' | 'too_easy' | 'practise_more' | 'challenging' | 'not_needed';

export interface Progress {
  box: number;
  due_date: string;
  correct_count: number;
  wrong_count: number;
  days_correct: string[];
  skills_correct: Skill[];
  introduced_at: string | null;
  mastered_at: string | null;
  last_seen: string | null;
  flag: Flag | null;
  flag_at: string | null;
}

/** Review interval in days for boxes 0..6. */
export const INTERVALS: readonly number[] = [0, 1, 2, 4, 7, 14, 30];
export const MAX_BOX = INTERVALS.length - 1;

/** Days until review for an item flagged "Already know". */
const KNOWN_INTERVAL = 30;
/** Days until an item flagged "I don't need this word" comes up again (it is also left out of dueQueue). */
const NOT_NEEDED_INTERVAL = 365;
/** Correct days needed (after a "Practise more" or "Challenging" flag) before the flag is cleared. */
const PRACTISE_MORE_CLEAR_DAYS = 2;

/** Flags that a run of correct days clears again. */
function isClearableFlag(flag: Flag | null): boolean {
  return flag === 'practise_more' || flag === 'challenging';
}

function clampBox(box: number): number {
  return Math.max(0, Math.min(MAX_BOX, box));
}

function intervalFor(box: number): number {
  return INTERVALS[clampBox(box)] ?? 0;
}

function addDistinct<T>(list: readonly T[], value: T): T[] {
  return list.includes(value) ? [...list] : [...list, value];
}

/** Fresh progress for an item introduced today: box 0, due today. */
export function newProgress(today: string, nowIso: string): Progress {
  return {
    box: 0,
    due_date: today,
    correct_count: 0,
    wrong_count: 0,
    days_correct: [],
    skills_correct: [],
    introduced_at: nowIso,
    mastered_at: null,
    last_seen: null,
    flag: null,
    flag_at: null,
  };
}

/** Mastered = box 6, or correct on ≥3 separate days in ≥2 distinct skills. */
export function isMastered(p: Progress): boolean {
  if (p.box >= MAX_BOX) return true;
  return new Set(p.days_correct).size >= 3 && new Set(p.skills_correct).size >= 2;
}

/** Due date for an item after a successful step: daily until mastered, then the box interval. */
function nextDue(p: Progress, today: string): string {
  return isMastered(p) ? addDays(today, intervalFor(p.box)) : addDays(today, 1);
}

function withMasteredAt(p: Progress, nowIso: string): Progress {
  return isMastered(p) && p.mastered_at === null ? { ...p, mastered_at: nowIso } : p;
}

export interface AttemptInput {
  correct: boolean;
  skill: Skill;
  today: string;
  nowIso: string;
  /** True when the learner used Help (a hint or the answer) on this exercise. */
  helped?: boolean;
  /**
   * Half right (PLAN §17): a typed answer that was only right after fixing
   * small slips. A correct partial answer works exactly like a helped one.
   */
  partial?: boolean;
}

/**
 * Record one graded answer.
 * - Wrong: back to box 1, due tomorrow, no longer mastered; the mastery streak
 *   (days_correct / skills_correct) restarts from this mistake.
 * - Correct: the box rises by 1 only on the first correct answer of the day, so
 *   several correct answers in one lesson never jump several boxes. Until the
 *   item is mastered it stays due every day; after that it waits INTERVALS[box].
 * - Correct with Help (PLAN §16): counts as "not yet known". correct_count goes
 *   up, but the box stays, today is not a correct day, the skill is not added,
 *   and the item is due tomorrow.
 * - Correct but half right (partial, PLAN §17: fixed after small typing
 *   slips): exactly like correct with Help.
 * - Wrong with Help, or wrong and partial: the same as wrong.
 * Flags are kept (the generator reads them by flag_at), except that a
 * "practise_more" or "challenging" flag is cleared once the item has been
 * answered correctly (without help) on 2 different days since the flag.
 */
export function applyAttempt(p: Progress, input: AttemptInput): Progress {
  const { correct, skill, today, nowIso, helped = false, partial = false } = input;

  if (!correct) {
    return {
      ...p,
      box: 1,
      wrong_count: p.wrong_count + 1,
      due_date: addDays(today, 1),
      mastered_at: null,
      days_correct: [],
      skills_correct: [],
      last_seen: nowIso,
    };
  }

  if (helped || partial) {
    return {
      ...p,
      correct_count: p.correct_count + 1,
      due_date: addDays(today, 1),
      last_seen: nowIso,
    };
  }

  const firstCorrectToday = !p.days_correct.includes(today);
  let next: Progress = {
    ...p,
    box: firstCorrectToday ? clampBox(p.box + 1) : p.box,
    correct_count: p.correct_count + 1,
    days_correct: addDistinct(p.days_correct, today),
    skills_correct: addDistinct(p.skills_correct, skill),
    last_seen: nowIso,
  };
  next = { ...next, due_date: nextDue(next, today) };
  next = withMasteredAt(next, nowIso);

  // "Practise more" / "Challenging" set days_correct to [] when applied, and a
  // mistake empties it again, so days_correct holds only correct days since the
  // flag (since the latest mistake, if there was one after the flag).
  if (isClearableFlag(next.flag) && new Set(next.days_correct).size >= PRACTISE_MORE_CLEAR_DAYS) {
    next = { ...next, flag: null };
  }
  return next;
}

/**
 * Apply one of the item buttons (or "I don't need this word" from More).
 * - known ("Already know"): box 6, mastered, next look in 30 days.
 * - too_easy: up 2 boxes; daily until mastered, else INTERVALS[box].
 * - practise_more: box 1, due today (top of the queue), not mastered. The
 *   mastery streak restarts too, so mastered_at = null stays consistent with
 *   isMastered() and the flag-clearing count starts from the flag.
 * - challenging ("this is hard for me"): like practise_more, but due tomorrow
 *   (the generator rebuilds it in smaller steps for the next lesson).
 * - not_needed ("I don't need this word"): box kept, next look in a year, and
 *   left out of dueQueue like "known".
 */
export function applyFlag(p: Progress, flag: Flag, today: string, nowIso: string): Progress {
  const flagged = { ...p, flag, flag_at: nowIso };
  switch (flag) {
    case 'known':
      return {
        ...flagged,
        box: MAX_BOX,
        mastered_at: p.mastered_at ?? nowIso,
        due_date: addDays(today, KNOWN_INTERVAL),
      };
    case 'too_easy': {
      const moved = { ...flagged, box: clampBox(p.box + 2) };
      return withMasteredAt({ ...moved, due_date: nextDue(moved, today) }, nowIso);
    }
    case 'practise_more':
      return {
        ...flagged,
        box: 1,
        due_date: today,
        mastered_at: null,
        days_correct: [],
        skills_correct: [],
      };
    case 'challenging':
      return {
        ...flagged,
        box: 1,
        due_date: addDays(today, 1),
        mastered_at: null,
        days_correct: [],
        skills_correct: [],
      };
    case 'not_needed':
      return { ...flagged, due_date: addDays(today, NOT_NEEDED_INTERVAL) };
  }
}

/**
 * A copy of a progress snapshot, for undoing a flag (PLAN §17: every flag can
 * be undone and restores the item exactly as it was). Arrays are copied so the
 * restored row never shares state with the snapshot.
 */
export function restoreProgress(snapshot: Progress): Progress {
  return { ...snapshot, days_correct: [...snapshot.days_correct], skills_correct: [...snapshot.skills_correct] };
}

/**
 * Record a placement-check answer (for words before the starting point).
 * Correct → box 4, counted as one correct day, next look in 7 days.
 * Wrong → box 1, due tomorrow, streak cleared.
 * Neither result is mastered, so mastered_at is cleared: a placement answer on
 * an item that was mastered before (box 6) must not leave a stale mastered_at.
 */
export function applyPlacement(p: Progress, correct: boolean, today: string, nowIso: string): Progress {
  if (correct) {
    return {
      ...p,
      box: 4,
      correct_count: p.correct_count + 1,
      days_correct: [today],
      due_date: addDays(today, 7),
      last_seen: nowIso,
      // Box 4 with a single correct day is never mastered.
      mastered_at: null,
    };
  }
  return {
    ...p,
    box: 1,
    wrong_count: p.wrong_count + 1,
    due_date: addDays(today, 1),
    mastered_at: null,
    days_correct: [],
    skills_correct: [],
    last_seen: nowIso,
  };
}

/**
 * Milliseconds since the epoch for a timestamp, or -Infinity when missing or
 * unreadable (so it sorts as the oldest). Timestamps are compared as instants,
 * not as text: the app writes toISOString() ("…Z") while Postgres/Supabase
 * returns "…+00:00" (or "… +00"), and text order breaks across those formats,
 * other offsets and different fractional-second lengths. The value is first
 * rewritten to strict ISO form, because Safari rejects the Postgres variants.
 */
function timestampMs(value: string | null): number {
  if (value === null) return Number.NEGATIVE_INFINITY;
  const iso = value
    .trim()
    .replace(' ', 'T')
    .replace(/(\.\d{3})\d+/, '$1') // keep milliseconds only
    .replace(/(T[\d:.]+[+-]\d{2})$/, '$1:00') // "+00" → "+00:00"
    .replace(/(T[\d:.]+[+-]\d{2})(\d{2})$/, '$1:$2'); // "+0100" → "+01:00"
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? Number.NEGATIVE_INFINITY : ms;
}

export interface QueueItem {
  key: string;
  p: Progress;
}

/** Queue rank by flag: practise_more first, then challenging, then the rest. */
function flagRank(flag: Flag | null): number {
  if (flag === 'practise_more') return 0;
  if (flag === 'challenging') return 1;
  return 2;
}

/**
 * Items due today or earlier, excluding "Already know" and "not needed" items. Order:
 * 1. "practise_more" first, then "challenging", each most recently flagged first;
 * 2. then the most overdue;
 * 3. then the lower box;
 * 4. then by key, so the order is stable.
 * At most `limit` items are returned.
 */
export function dueQueue<T extends QueueItem>(items: readonly T[], today: string, limit: number): T[] {
  const due = items.filter(
    (it) => it.p.flag !== 'known' && it.p.flag !== 'not_needed' && daysBetween(it.p.due_date, today) >= 0,
  );
  due.sort((a, b) => {
    const ra = flagRank(a.p.flag);
    const rb = flagRank(b.p.flag);
    if (ra !== rb) return ra - rb;
    if (ra < 2) {
      const fa = timestampMs(a.p.flag_at);
      const fb = timestampMs(b.p.flag_at);
      if (fa !== fb) return fa > fb ? -1 : 1;
    }
    const overdue = daysBetween(a.p.due_date, b.p.due_date); // > 0 when a is older
    if (overdue !== 0) return overdue > 0 ? -1 : 1;
    if (a.p.box !== b.p.box) return a.p.box - b.p.box;
    return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
  });
  return due.slice(0, Math.max(0, Math.floor(limit)));
}

export interface NewWordTargetInput {
  /** Was the previous lesson done? null = there is no previous lesson (first day). */
  lastLessonDone: boolean | null;
  /** Accuracy of the previous lesson (0–1), or null if unknown. */
  lastAccuracy: number | null;
  /** Reviews due now. */
  dueCount: number;
  /** Learner's manual choice (0–5), or null. */
  override: number | null;
}

/**
 * How many new words the next lesson introduces (PLAN §8).
 * - First day (no previous lesson) → 3.
 * - Previous lesson not done → 0 (review-heavy catch-up).
 * - Accuracy < 70% AND > 40 due → 0; accuracy < 70% OR > 40 due → 1
 *   (PLAN says "0–1"; both problems at once take the low end).
 * - Accuracy > 90% AND < 20 due → 3.
 * - Otherwise → 2. PLAN's "Target 3" is the ceiling; a normal day that is
 *   neither struggling nor clearly cruising gets one fewer, so 3 is earned by
 *   a strong lesson with a small queue. An unknown accuracy counts as neither
 *   low nor high.
 * An override (clamped to a whole number 0–5) replaces the result, but on a
 * catch-up day it can never raise it above 0.
 */
export function newWordTarget(input: NewWordTargetInput): number {
  const { lastLessonDone, lastAccuracy, dueCount, override } = input;

  let computed: number;
  if (lastLessonDone === null) {
    computed = 3;
  } else if (!lastLessonDone) {
    computed = 0;
  } else {
    const lowAccuracy = lastAccuracy !== null && lastAccuracy < 0.7;
    const highAccuracy = lastAccuracy !== null && lastAccuracy > 0.9;
    const manyDue = dueCount > 40;
    if (lowAccuracy && manyDue) computed = 0;
    else if (lowAccuracy || manyDue) computed = 1;
    else if (highAccuracy && dueCount < 20) computed = 3;
    else computed = 2;
  }

  if (override === null || !Number.isFinite(override)) return computed;
  const chosen = Math.max(0, Math.min(5, Math.round(override)));
  return lastLessonDone === false ? Math.min(chosen, computed) : chosen;
}

/** Share of correct attempts (0–1), or null when there were none. */
export function lessonAccuracy(attempts: readonly { correct: boolean }[]): number | null {
  if (attempts.length === 0) return null;
  return attempts.filter((a) => a.correct).length / attempts.length;
}
