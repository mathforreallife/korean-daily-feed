import { describe, expect, it } from 'vitest';
import type { Exercise, Lesson } from '../lib/lesson/types.ts';
import { advance, createQueue, currentItem } from './queue.ts';
import {
  attemptSkill,
  cantLabel,
  dialogueSayItSkip,
  pausedMessage,
  pauseKindsOf,
  skipPausedItems,
  skippedByPause,
} from './skips.ts';

const base = { id: 'e01', refs: [], est_seconds: 20 };
const ex = (e: object) => ({ ...base, ...e }) as unknown as Exercise;

const speakRepeat = ex({ type: 'speak_repeat', skill: 'speaking', hands_free: true, ko: '네.', en: 'Yes.' });
const speakRespond = ex({
  type: 'speak_respond',
  skill: 'speaking',
  hands_free: false,
  prompt_ko: '이름이 뭐예요?',
  prompt_en: 'What is your name?',
  expected_ko: ['지수예요.'],
  model_answer_ko: '지수예요.',
});
const listen = ex({ type: 'listen_choose', skill: 'listening', hands_free: false, audio_ko: '네.', options: [], answer: 0 });
const chain = ex({ type: 'listen_repeat_chain', skill: 'speaking', hands_free: true, steps: [] });
const dialogue = ex({ type: 'dialogue', skill: 'speaking', hands_free: false, scenario: 'x', lines: [] });
const choose = ex({ type: 'choose_form', skill: 'grammar', hands_free: false, sentence_ko: '', sentence_en: '', options: [], answer: 0 });

describe('pauseKindsOf', () => {
  it('names what each exercise needs', () => {
    expect(pauseKindsOf(speakRepeat)).toEqual(['speaking']);
    expect(pauseKindsOf(speakRespond)).toEqual(['speaking']);
    expect(pauseKindsOf(listen)).toEqual(['listening']);
    expect(pauseKindsOf(chain)).toEqual(['speaking', 'listening']);
    expect(pauseKindsOf(dialogue)).toEqual(['speaking']);
    expect(pauseKindsOf(choose)).toEqual([]);
  });
});

describe('skippedByPause', () => {
  const none = { speaking: false, listening: false };
  const speaking = { speaking: true, listening: false };
  const listening = { speaking: false, listening: true };

  it('skips nothing without a pause', () => {
    for (const e of [speakRepeat, speakRespond, listen, chain, dialogue, choose]) expect(skippedByPause(e, none)).toBe(false);
  });

  it('a speaking pause skips speaking exercises and the chain, not the dialogue', () => {
    expect(skippedByPause(speakRepeat, speaking)).toBe(true);
    expect(skippedByPause(speakRespond, speaking)).toBe(true);
    expect(skippedByPause(chain, speaking)).toBe(true);
    expect(skippedByPause(dialogue, speaking)).toBe(false);
    expect(skippedByPause(listen, speaking)).toBe(false);
    expect(skippedByPause(choose, speaking)).toBe(false);
  });

  it('a listening pause skips listening exercises and the chain', () => {
    expect(skippedByPause(listen, listening)).toBe(true);
    expect(skippedByPause(chain, listening)).toBe(true);
    expect(skippedByPause(speakRepeat, listening)).toBe(false);
  });
});

describe('labels', () => {
  it('uses Duolingo-like wording', () => {
    expect(cantLabel('speaking')).toBe('Can’t speak now');
    expect(cantLabel('listening')).toBe('Can’t listen now');
    expect(pausedMessage('speaking')).toBe('Speaking exercises are off for 1 hour.');
    expect(pausedMessage('listening', 15)).toBe('Listening exercises are off for 15 minutes.');
  });
});

describe('skipPausedItems (regression: auto-skipped exercises were never sent as skipped notes)', () => {
  const lessonOf = (exercises: Exercise[]): Lesson => ({
    schema_version: 1,
    id: 'L',
    for_date: '2026-11-25',
    kind: 'daily',
    unit_id: 'u03',
    title: 't',
    summary: 's',
    new_word_ids: [],
    review_refs: [],
    grammar_ids: [],
    sections: [{ id: 's1', kind: 'practice', title: 'P', minutes: 10, exercises }],
  });
  const withId = (e: Exercise, id: string, refs: string[] = []) => ({ ...e, id, refs }) as Exercise;

  it('lists every exercise a pause skips, with the paused kind, and stops at the first one it covers not', () => {
    const q = createQueue(
      lessonOf([
        withId(speakRepeat, 'e01', ['word:w0001']),
        withId(chain, 'e02'),
        withId(listen, 'e03'),
        withId(choose, 'e04'),
        withId(speakRespond, 'e05'),
      ]),
    );
    const { queue, skipped } = skipPausedItems(q, { speaking: true, listening: true });
    expect(skipped).toEqual([
      { exerciseId: 'e01', refs: ['word:w0001'], kind: 'speaking' },
      { exerciseId: 'e02', refs: [], kind: 'speaking' },
      { exerciseId: 'e03', refs: [], kind: 'listening' },
    ]);
    expect(currentItem(queue)?.exercise.id).toBe('e04');
    expect(queue.skipped).toEqual(['e01', 'e02', 'e03']);
  });

  it('a chain is skipped as listening when only listening is paused; nothing is skipped without a pause', () => {
    const q = createQueue(lessonOf([withId(chain, 'e01'), withId(dialogue, 'e02')]));
    expect(skipPausedItems(q, { speaking: false, listening: true }).skipped).toEqual([{ exerciseId: 'e01', refs: [], kind: 'listening' }]);
    const none = skipPausedItems(q, { speaking: false, listening: false });
    expect(none.skipped).toEqual([]);
    expect(none.queue).toBe(q);
    // A dialogue is never skipped (it only leaves out saying the replies).
    expect(skipPausedItems(advance(q), { speaking: true, listening: true }).skipped).toEqual([]);
  });
});

// Review player-ui #4: a dialogue played while speaking is paused.
describe('dialogue under a speaking pause', () => {
  const speaking = { speaking: true, listening: false };
  const listening = { speaking: false, listening: true };
  const none = { speaking: false, listening: false };
  const d = { ...dialogue, id: 'e07', refs: ['word:w0001', 'grammar:g001'] } as Exercise;

  it('its say-it step is skipped: one skipped speaking note with its refs', () => {
    expect(dialogueSayItSkip(d, speaking)).toEqual({ exerciseId: 'e07', refs: ['word:w0001', 'grammar:g001'], kind: 'speaking' });
    expect(dialogueSayItSkip(d, none)).toBeNull();
    expect(dialogueSayItSkip(d, listening)).toBeNull();
    // Other exercises are skipped whole by skipPausedItems instead.
    expect(dialogueSayItSkip(speakRepeat, speaking)).toBeNull();
  });

  it('its attempt is a reading attempt, not speaking practice', () => {
    expect(attemptSkill(d, speaking)).toBe('reading');
    expect(attemptSkill(d, none)).toBe('speaking');
    expect(attemptSkill(d, listening)).toBe('speaking');
    expect(attemptSkill({ ...d, skill: 'reading' } as Exercise, speaking)).toBe('reading');
    expect(attemptSkill(choose, speaking)).toBe('grammar');
  });
});
