// "Can't speak now" / "Can't listen now" (PLAN §17), the pure part: which
// exercises need speaking or listening, and which ones a pause skips.
import type { Exercise, Skill } from '../lib/lesson/types.ts';
import type { PauseKind } from '../lib/settings/index.ts';
import { currentItem, skipCurrent, type PlayerQueue } from './queue.ts';

export interface PausedKinds {
  speaking: boolean;
  listening: boolean;
}

/**
 * What an exercise needs: a "Can't ... now" button is shown for each.
 * A dialogue needs speaking only for its "say it" step: while speaking is
 * paused it still asks for the replies, so it is never skipped.
 */
export function pauseKindsOf(e: Exercise): PauseKind[] {
  switch (e.type) {
    case 'speak_repeat':
    case 'speak_respond':
    case 'dialogue':
      return ['speaking'];
    case 'listen_choose':
      return ['listening'];
    case 'listen_repeat_chain':
      return ['speaking', 'listening'];
    default:
      return [];
  }
}

/** True when a pause covers the exercise, so the player skips it (no attempt, no penalty). */
export function skippedByPause(e: Exercise, paused: PausedKinds): boolean {
  if (e.type === 'dialogue') return false;
  return pauseKindsOf(e).some((kind) => paused[kind]);
}

/** One exercise a pause skipped on its own (for its 'skipped' note). */
export interface PauseSkip {
  exerciseId: string;
  refs: string[];
  /** The paused kind that covers it (speaking first for listen_repeat_chain). */
  kind: PauseKind;
}

/**
 * Skips the current item and the ones after it while a pause covers them
 * (like skipWhile), and lists what was skipped, so each one can be sent as a
 * 'skipped' note (PLAN §17: the next lesson makes up the speaking/listening).
 */
export function skipPausedItems(q: PlayerQueue, paused: PausedKinds): { queue: PlayerQueue; skipped: PauseSkip[] } {
  const skipped: PauseSkip[] = [];
  let next = q;
  for (let item = currentItem(next); item && skippedByPause(item.exercise, paused); item = currentItem(next)) {
    const kind = pauseKindsOf(item.exercise).find((k) => paused[k]) ?? 'speaking';
    skipped.push({ exerciseId: item.exercise.id, refs: [...item.exercise.refs], kind });
    next = skipCurrent(next);
  }
  return { queue: next, skipped };
}

/**
 * A dialogue answered while speaking is paused: the replies were picked but its
 * "say it" step was left out. It gets a 'skipped' note like a skipped speaking
 * exercise (the next lesson makes up the speaking), or null for anything else.
 */
export function dialogueSayItSkip(e: Exercise, paused: PausedKinds): PauseSkip | null {
  if (e.type !== 'dialogue' || !paused.speaking) return null;
  return { exerciseId: e.id, refs: [...e.refs], kind: 'speaking' };
}

/**
 * The skill an attempt is recorded with. A dialogue whose "say it" step a
 * pause left out was only read (replies picked), so it is not speaking
 * practice: it must not count toward the speaking skill in mastery.
 */
export function attemptSkill(e: Exercise, paused: PausedKinds): Skill {
  return dialogueSayItSkip(e, paused) && e.skill === 'speaking' ? 'reading' : e.skill;
}

/** The "Can't ... now" button label. */
export function cantLabel(kind: PauseKind): string {
  return kind === 'speaking' ? 'Can’t speak now' : 'Can’t listen now';
}

/** The message after tapping it (Duolingo-like). */
export function pausedMessage(kind: PauseKind, minutes = 60): string {
  const time = minutes === 60 ? '1 hour' : `${minutes} minutes`;
  return kind === 'speaking'
    ? `Speaking exercises are off for ${time}.`
    : `Listening exercises are off for ${time}.`;
}
