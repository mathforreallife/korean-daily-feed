// PLAN §17 queue helpers: skipping for a pause, undoing "I don't need this
// word" and "Already know", and the saved-word review at the end.
import { describe, expect, it } from 'vitest';
import type { Exercise, Lesson } from '../lib/lesson/types.ts';
import {
  advance,
  answerCurrent,
  appendReview,
  createQueue,
  currentItem,
  droppedByRef,
  heldBack,
  isDone,
  markKnown,
  pendingRetries,
  queueStats,
  skipCurrent,
  skipRef,
  skipWhile,
  unmarkKnown,
  unskipRef,
  type PlayerQueue,
} from './queue.ts';

const choose = (id: string, refs = ['word:w0001']): Exercise => ({
  id,
  type: 'choose_form',
  skill: 'grammar',
  hands_free: false,
  refs,
  est_seconds: 20,
  sentence_ko: '저는 학생___.',
  sentence_en: 'I am a student.',
  options: ['이에요', '예요'],
  answer: 0,
});

const speak = (id: string): Exercise => ({
  id,
  type: 'speak_repeat',
  skill: 'speaking',
  hands_free: true,
  refs: ['word:w0002'],
  est_seconds: 20,
  ko: '안녕하세요.',
  en: 'Hello.',
});

function lesson(exercises: Exercise[]): Lesson {
  return {
    schema_version: 1,
    id: '2026-11-24-sample',
    for_date: '2026-11-24',
    kind: 'sample',
    unit_id: 'u01',
    title: 'Test',
    summary: 'Test.',
    new_word_ids: [],
    review_refs: [],
    grammar_ids: [],
    sections: [{ id: 's1', kind: 'practice', title: 'Practice', minutes: 2, exercises }],
  };
}

const keys = (q: PlayerQueue) => q.items.map((it) => it.key);

describe('skipCurrent / skipWhile', () => {
  it('skips the current first try with no attempt and moves on', () => {
    const q = skipCurrent(createQueue(lesson([speak('e01'), choose('e02')])));
    expect(currentItem(q)?.exercise.id).toBe('e02');
    expect(q.skipped).toEqual(['e01']);
    expect(q.firstTry).toEqual({});
    expect(queueStats(q).firstTries).toBe(0);
  });

  it('drops a pending retry of the skipped exercise', () => {
    // e01 answered wrong (retry queued), then the retry is reached and e02 skipped.
    let q = createQueue(lesson([choose('e01'), speak('e02')]));
    q = advance(answerCurrent(q, false));
    expect(keys(q)).toEqual(['e01#0', 'e02#0', 'e01#1']);
    q = skipCurrent(q);
    expect(currentItem(q)?.key).toBe('e01#1');
    expect(q.skipped).toEqual(['e02']);
  });

  it('a skipped retry is not counted as a skipped exercise', () => {
    let q = createQueue(lesson([speak('e01')]));
    q = advance(answerCurrent(q, false));
    expect(currentItem(q)?.key).toBe('e01#1');
    q = skipCurrent(q);
    expect(isDone(q)).toBe(true);
    expect(q.skipped).toEqual([]);
  });

  it('skipWhile skips every item the predicate covers, then stops', () => {
    const q = createQueue(lesson([speak('e01'), speak('e02'), choose('e03'), speak('e04')]));
    const next = skipWhile(q, (it) => it.exercise.type === 'speak_repeat');
    expect(currentItem(next)?.exercise.id).toBe('e03');
    expect(next.skipped).toEqual(['e01', 'e02']);
    // Nothing to skip: the same queue.
    expect(skipWhile(next, (it) => it.exercise.type === 'speak_repeat')).toBe(next);
  });

  it('skipWhile can finish the lesson', () => {
    const q = skipWhile(createQueue(lesson([speak('e01')])), () => true);
    expect(isDone(q)).toBe(true);
  });
});

describe('unskipRef (undo "I don\'t need this word")', () => {
  it('puts back exactly what skipRef dropped, right after the current item', () => {
    const q = createQueue(
      lesson([choose('e01', ['word:a']), choose('e02', ['word:b']), choose('e03', ['word:a', 'word:c']), choose('e04', ['word:a'])]),
    );
    const dropped = droppedByRef(q, 'word:a');
    expect(dropped.map((d) => [d.item.key, d.after])).toEqual([
      ['e03#0', 'e02#0'],
      ['e04#0', 'e03#0'],
    ]);
    const skipped = skipRef(q, 'word:a');
    expect(keys(skipped)).toEqual(['e01#0', 'e02#0']);
    expect(skipped.skipped).toEqual(['e03', 'e04']);
    const back = unskipRef(skipped, dropped);
    expect(back.items).toEqual(q.items);
    expect(back.skipped).toEqual([]);
  });

  it('never puts an item back before the current one', () => {
    let q = createQueue(lesson([choose('e01', ['word:b']), choose('e02', ['word:a']), choose('e03', ['word:b'])]));
    const dropped = droppedByRef(q, 'word:a');
    q = advance(answerCurrent(skipRef(q, 'word:a'), true));
    expect(currentItem(q)?.key).toBe('e03#0');
    const back = unskipRef(q, dropped);
    expect(keys(back)).toEqual(['e01#0', 'e03#0', 'e02#0']);
    expect(currentItem(back)?.key).toBe('e03#0');
  });

  it('adds nothing twice', () => {
    const q = createQueue(lesson([choose('e01', ['word:a']), choose('e02', ['word:a'])]));
    const dropped = droppedByRef(q, 'word:a');
    expect(unskipRef(q, dropped)).toBe(q);
  });

  // Review player-ui #2: an item that also uses another word still marked "not needed".
  it('keeps out an item that uses another word still marked, until that one is undone too', () => {
    const q = createQueue(lesson([choose('x', ['word:a', 'word:b']), choose('z', ['word:c']), choose('y', ['word:a', 'word:b'])]));
    const restoreA = droppedByRef(q, 'word:a');
    let marked = skipRef(q, 'word:a');
    const restoreB = droppedByRef(marked, 'word:b');
    marked = skipRef(marked, 'word:b');
    expect(restoreB).toEqual([]); // y was already gone
    expect(keys(marked)).toEqual(['x#0', 'z#0']);

    // Undo a while b is still marked: y stays out and is held under b.
    const held = heldBack(restoreA, ['word:b']);
    expect(held.map((h) => [h.ref, h.dropped.item.key])).toEqual([['word:b', 'y#0']]);
    const afterA = unskipRef(marked, restoreA, ['word:b']);
    expect(afterA).toBe(marked);
    expect(afterA.skipped).toEqual(['y']);

    // Undo b too: y comes back, in its place.
    const afterB = unskipRef(afterA, [...restoreB, ...held.map((h) => h.dropped)], []);
    expect(keys(afterB)).toEqual(['x#0', 'z#0', 'y#0']);
    expect(afterB.skipped).toEqual([]);
  });

  it('heldBack is empty when no other word is marked', () => {
    const q = createQueue(lesson([choose('e01', ['word:a']), choose('e02', ['word:a', 'word:b'])]));
    expect(heldBack(droppedByRef(q, 'word:a'), [])).toEqual([]);
  });
});

describe('unmarkKnown (undo "Already know" after answering)', () => {
  it('brings back the dropped retry and forgets the known mark', () => {
    let q = createQueue(lesson([choose('e01'), choose('e02')]));
    q = answerCurrent(q, false);
    const retries = pendingRetries(q);
    expect(retries.map((it) => it.key)).toEqual(['e01#1']);
    const known = markKnown(q, true);
    expect(keys(known)).toEqual(['e01#0', 'e02#0']);
    expect(known.known).toEqual(['e01']);
    const undone = unmarkKnown(known, 'e01', retries);
    expect(keys(undone)).toEqual(['e01#0', 'e02#0', 'e01#1']);
    expect(undone.known).toEqual([]);
  });
});

describe('appendReview', () => {
  it('adds review items at the end with a label; they are not first tries', () => {
    let q = createQueue(lesson([choose('e01')]));
    q = advance(answerCurrent(q, true));
    expect(isDone(q)).toBe(true);
    const r = appendReview(q, [choose('saved-1'), choose('saved-2')], { sectionTitle: 'Words you saved', label: 'Words you saved' });
    expect(isDone(r)).toBe(false);
    const item = currentItem(r);
    expect(item?.key).toBe('saved-1#1');
    expect(item?.label).toBe('Words you saved');
    expect(item?.sectionKind).toBe('review');
    const after = advance(answerCurrent(r, false));
    // Never re-queued, never in accuracy.
    expect(keys(after)).toEqual(['e01#0', 'saved-1#1', 'saved-2#1']);
    expect(queueStats(after)).toMatchObject({ firstTries: 1, firstTryCorrect: 1 });
  });

  // Review player-ui #1: saved-word reviews are not "practised again".
  it('review items never count as exercises practised again', () => {
    let q = createQueue(lesson([choose('e01')]));
    q = advance(answerCurrent(q, true));
    q = appendReview(q, [choose('saved-1'), choose('saved-2')], { sectionTitle: 'x', label: 'x' });
    expect(q.items.slice(1).every((it) => it.review)).toBe(true);
    q = advance(answerCurrent(q, true));
    q = advance(answerCurrent(q, false));
    expect(isDone(q)).toBe(true);
    expect(queueStats(q).retried).toBe(0);
  });

  it('skips ids already in the queue and returns the same queue when nothing is new', () => {
    const q = createQueue(lesson([choose('e01')]));
    const once = appendReview(q, [choose('saved-1')], { sectionTitle: 'x', label: 'x' });
    expect(appendReview(once, [choose('saved-1')], { sectionTitle: 'x', label: 'x' })).toBe(once);
  });
});

describe('queueStats.retried (review player-ui #1)', () => {
  it('a retry a pause skipped was never played: not practised again', () => {
    let q = createQueue(lesson([speak('e01')]));
    q = advance(answerCurrent(q, false));
    expect(currentItem(q)?.key).toBe('e01#1');
    q = skipCurrent(q); // "Can't speak now" on the retry
    expect(isDone(q)).toBe(true);
    expect(queueStats(q).retried).toBe(0);
  });

  it('a retry still waiting is not counted yet; once answered it is', () => {
    let q = createQueue(lesson([choose('e01'), choose('e02')]));
    q = advance(answerCurrent(q, false));
    expect(queueStats(q).retried).toBe(0);
    q = advance(answerCurrent(q, true));
    q = advance(answerCurrent(q, false)); // the retry, wrong again
    expect(isDone(q)).toBe(true);
    expect(queueStats(q).retried).toBe(1);
  });

  it('a retry skipped with "Already know" is not counted', () => {
    let q = createQueue(lesson([choose('e01')]));
    q = advance(answerCurrent(q, false));
    q = markKnown(q, false);
    expect(isDone(q)).toBe(true);
    expect(queueStats(q).retried).toBe(0);
  });
});

