import { describe, expect, it } from 'vitest';
import type { Exercise, Lesson } from '../lib/lesson/types.ts';
import demo from '../data/demo-lesson.json';
import {
  advance,
  answerCurrent,
  createQueue,
  currentItem,
  isDone,
  markKnown,
  progress,
  queueStats,
  type PlayerQueue,
} from './queue.ts';

const base = { refs: ['word:w0001'], est_seconds: 20 };

const newWord: Exercise = {
  ...base,
  id: 'e01',
  type: 'new_word',
  skill: 'reading',
  hands_free: false,
  word: { id: 'w0001', ko: '학생', en: 'student' },
  sentence: { ko: '저는 학생이에요.', en: 'I am a student.' },
};

const choose = (id: string, extra: Partial<Exercise> = {}): Exercise =>
  ({
    ...base,
    id,
    type: 'choose_form',
    skill: 'grammar',
    hands_free: false,
    sentence_ko: '저는 학생___.',
    sentence_en: 'I am a student.',
    options: ['이에요', '예요'],
    answer: 0,
    ...extra,
  }) as Exercise;

function lesson(...sections: Exercise[][]): Lesson {
  return {
    schema_version: 1,
    id: '2026-11-23-sample',
    for_date: '2026-11-23',
    kind: 'sample',
    unit_id: 'u01',
    title: 'Test',
    summary: 'Test lesson.',
    new_word_ids: [],
    review_refs: [],
    grammar_ids: [],
    sections: sections.map((exercises, i) => ({
      id: `s${i + 1}`,
      kind: 'practice',
      title: `Section ${i + 1}`,
      minutes: 2,
      exercises,
    })),
  };
}

const ids = (q: PlayerQueue) => q.items.map((it) => it.key);

/** Answers the current item and moves on. */
const step = (q: PlayerQueue, correct: boolean) => advance(answerCurrent(q, correct));

describe('createQueue', () => {
  it('flattens sections in order with section titles', () => {
    const q = createQueue(lesson([newWord, choose('e02')], [choose('e03')]));
    expect(ids(q)).toEqual(['e01#0', 'e02#0', 'e03#0']);
    expect(q.items.map((it) => it.sectionTitle)).toEqual(['Section 1', 'Section 1', 'Section 2']);
    expect(currentItem(q)?.exercise.id).toBe('e01');
    expect(progress(q)).toEqual({ done: 0, total: 3 });
  });

  it('builds the demo lesson', () => {
    const q = createQueue(demo as unknown as Lesson);
    expect(q.items.length).toBeGreaterThan(10);
    expect(new Set(ids(q)).size).toBe(q.items.length);
  });
});

describe('re-queue', () => {
  it('re-queues a wrong answer once, at the end', () => {
    let q = createQueue(lesson([choose('e01'), choose('e02')]));
    q = step(q, false);
    expect(ids(q)).toEqual(['e01#0', 'e02#0', 'e01#1']);
    q = step(q, true);
    expect(currentItem(q)?.key).toBe('e01#1');
    expect(currentItem(q)?.attempt).toBe(1);
    // Wrong again on the retry: not re-queued a second time.
    q = step(q, false);
    expect(ids(q)).toEqual(['e01#0', 'e02#0', 'e01#1']);
    expect(isDone(q)).toBe(true);
    expect(currentItem(q)).toBeNull();
  });

  it('does not re-queue correct answers', () => {
    let q = createQueue(lesson([choose('e01')]));
    q = step(q, true);
    expect(ids(q)).toEqual(['e01#0']);
    expect(isDone(q)).toBe(true);
  });

  it('never re-queues new_word', () => {
    let q = createQueue(lesson([newWord, choose('e02')]));
    q = step(q, false);
    expect(ids(q)).toEqual(['e01#0', 'e02#0']);
  });

  it('never re-queues placement checks', () => {
    let q = createQueue(lesson([choose('e01', { placement: true })]));
    q = step(q, false);
    expect(ids(q)).toEqual(['e01#0']);
    expect(isDone(q)).toBe(true);
  });

  it('keeps the first-try result when the retry is right', () => {
    let q = createQueue(lesson([choose('e01'), choose('e02')]));
    q = step(q, false);
    q = step(q, true);
    q = step(q, true);
    expect(isDone(q)).toBe(true);
    expect(q.firstTry).toEqual({ e01: false, e02: true });
    expect(queueStats(q)).toMatchObject({ firstTries: 2, firstTryCorrect: 1, accuracy: 50, retried: 1 });
  });

  it('progress counts the retries in the total', () => {
    let q = createQueue(lesson([choose('e01'), choose('e02')]));
    q = step(q, false);
    expect(progress(q)).toEqual({ done: 1, total: 3 });
  });
});

describe('Already know', () => {
  it('skips an unanswered exercise without an attempt', () => {
    let q = createQueue(lesson([choose('e01'), choose('e02')]));
    q = markKnown(q, false);
    expect(currentItem(q)?.exercise.id).toBe('e02');
    expect(q.firstTry).toEqual({});
    expect(q.skipped).toEqual(['e01']);
    expect(ids(q)).toEqual(['e01#0', 'e02#0']);
  });

  it('removes the pending re-queue when flagged after a wrong answer', () => {
    let q = createQueue(lesson([choose('e01'), choose('e02')]));
    q = answerCurrent(q, false);
    expect(ids(q)).toEqual(['e01#0', 'e02#0', 'e01#1']);
    q = markKnown(q, true);
    // Answered: stays on the item (the feedback bar is showing), retry gone.
    expect(currentItem(q)?.key).toBe('e01#0');
    expect(ids(q)).toEqual(['e01#0', 'e02#0']);
    expect(q.firstTry).toEqual({ e01: false });
    expect(q.skipped).toEqual([]);
  });

  it('skips an unanswered retry and does not count it as skipped', () => {
    let q = createQueue(lesson([choose('e01'), choose('e02')]));
    q = step(q, false);
    q = step(q, true);
    expect(currentItem(q)?.key).toBe('e01#1');
    q = markKnown(q, false);
    expect(isDone(q)).toBe(true);
    expect(q.skipped).toEqual([]);
  });

  it('a skipped new_word is not counted and the lesson can finish', () => {
    let q = createQueue(lesson([newWord]));
    q = markKnown(q, false);
    expect(isDone(q)).toBe(true);
    expect(queueStats(q)).toMatchObject({ firstTries: 0, accuracy: null, skipped: 1 });
  });

  it('does not re-queue an exercise already flagged as known', () => {
    let q = createQueue(lesson([choose('e01')]));
    q = { ...q, known: ['e01'] };
    q = answerCurrent(q, false);
    expect(ids(q)).toEqual(['e01#0']);
  });
});

describe('queueStats', () => {
  it('leaves new_word out of accuracy', () => {
    let q = createQueue(lesson([newWord, choose('e02'), choose('e03')]));
    q = step(q, true);
    q = step(q, true);
    q = step(q, false);
    q = step(q, true);
    expect(isDone(q)).toBe(true);
    expect(queueStats(q)).toEqual({ firstTries: 2, firstTryCorrect: 1, accuracy: 50, retried: 1, skipped: 0 });
  });

  it('does nothing past the end', () => {
    let q = createQueue(lesson([choose('e01')]));
    q = step(q, true);
    expect(answerCurrent(q, false)).toBe(q);
    expect(markKnown(q, false)).toBe(q);
    expect(advance(q).index).toBe(1);
  });
});
