// Review player-ui #6: reading a match_pairs item's meaning in the word card
// (word marking) gives the answer away, so it counts as help (PLAN §16).
import { describe, expect, it } from 'vitest';
import { notePeek, withPeeks } from './peek.ts';

describe('notePeek', () => {
  it('records a pair whose meaning is still an open answer, once', () => {
    expect(notePeek([], 2, [])).toEqual([2]);
    expect(notePeek([2], 2, [])).toEqual([2]);
    expect(notePeek([2], 0, [1])).toEqual([2, 0]);
  });

  it('a pair already matched gives nothing away', () => {
    expect(notePeek([], 1, [1])).toEqual([]);
  });
});

describe('withPeeks', () => {
  it('an all-right match after a peek is a helped answer, with the peeked words', () => {
    expect(withPeeks({ correct: true, answer: 'mistakes:0' }, ['학생'])).toEqual({
      correct: true,
      answer: 'mistakes:0',
      helped: true,
      detail: { peeked: ['학생'] },
    });
  });

  it('keeps the rest of the result (missed refs, retries, detail)', () => {
    const r = withPeeks(
      { correct: false, answer: 'mistakes:1', missedRefs: ['word:w0001'], detail: { wrong: [[0, 1]] } },
      ['물'],
    );
    expect(r).toMatchObject({ correct: false, helped: true, missedRefs: ['word:w0001'] });
    expect(r.detail).toEqual({ wrong: [[0, 1]], peeked: ['물'] });
  });

  it('no peek: the result is unchanged', () => {
    const r = { correct: true, answer: 'mistakes:0' };
    expect(withPeeks(r, [])).toBe(r);
  });
});
