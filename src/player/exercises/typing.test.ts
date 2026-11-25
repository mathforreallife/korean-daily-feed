import { describe, expect, it } from 'vitest';
import { gradeTyped } from '../../lib/grading/index.ts';
import { createWordIndex, type WordEntry } from '../../lib/vocab/index.ts';
import { INITIAL_TYPING, MAX_TYPING_TRIES, missedWordRefs, misspelledWords, typingStep, type TypingState } from './typing.ts';

const ACCEPTED = ['커피 주세요.'];
const grade = (v: string) => gradeTyped(v, ACCEPTED);

/** Runs checks in order; returns every step. */
function run(...values: string[]) {
  let state: TypingState = INITIAL_TYPING;
  return values.map((v) => {
    const step = typingStep(state, v, grade(v));
    state = step.state;
    return step;
  });
}

describe('typingStep', () => {
  it('right first time: correct, not partial', () => {
    const [s] = run('커피 주세요');
    expect(s).toMatchObject({ kind: 'done', result: { correct: true, answer: '커피 주세요' } });
    if (s?.kind === 'done') expect(s.result.partial).toBeUndefined();
  });

  it('wrong (not a slip) first time: done and wrong, as before', () => {
    const [s] = run('물 주세요');
    expect(s).toMatchObject({ kind: 'done', result: { correct: false, answer: '물 주세요' } });
  });

  it('a small slip asks to try again, with the closest answer and its diff', () => {
    const [s] = run('커피 쥬세요');
    expect(s?.kind).toBe('retry');
    expect(s?.state.almost).toEqual({
      closest: '커피 주세요.',
      diff: [
        { text: '커피 ', wrong: false },
        { text: '주', wrong: true },
        { text: '세요.', wrong: false },
      ],
      slips: 1,
    });
    expect(s?.state.lastWrong).toBe(false);
  });

  it('fixed after a slip: correct and partial (half right), with detail', () => {
    const steps = run('커피 쥬세요', '커피 주세요');
    const last = steps[1];
    expect(last?.kind).toBe('done');
    if (last?.kind !== 'done') return;
    expect(last.result).toMatchObject({
      correct: true,
      partial: true,
      detail: { partial: true, slips: 1, firstTry: '커피 쥬세요', tries: 2 },
    });
  });

  it('a wrong answer after a slip is another try, not the end', () => {
    const steps = run('커피 쥬세요', '물 주세요');
    expect(steps[1]?.kind).toBe('retry');
    expect(steps[1]?.state.lastWrong).toBe(true);
    // The last almost diff stays on screen.
    expect(steps[1]?.state.almost?.closest).toBe('커피 주세요.');
  });

  it(`after ${MAX_TYPING_TRIES} tries it is wrong, with the tries in detail`, () => {
    const steps = run('커피 쥬세요', '커피 조세요', '커피 쥬세요');
    expect(steps.map((s) => s.kind)).toEqual(['retry', 'retry', 'done']);
    const last = steps[2];
    if (last?.kind !== 'done') throw new Error('not done');
    expect(last.result.correct).toBe(false);
    expect(last.result.partial).toBeUndefined();
    // The answer was shown while retrying: the words typed right get helped-like credit, not full credit.
    expect(last.result.helped).toBe(true);
    expect(last.result.detail).toEqual({ partial_tries: 3, firstTry: '커피 쥬세요', slips: 1 });
  });

  it('right on the third try is still half right', () => {
    const steps = run('커피 쥬세요', '커피 조세요', '커피 주세요.');
    const last = steps[2];
    expect(last).toMatchObject({ kind: 'done', result: { correct: true, partial: true } });
  });
});

describe('misspelledWords', () => {
  it('names the words holding a wrong syllable, without punctuation', () => {
    expect(
      misspelledWords([
        { text: '저는 ', wrong: false },
        { text: '학', wrong: true },
        { text: '생이', wrong: false },
        { text: '에', wrong: true },
        { text: '요.', wrong: false },
      ]),
    ).toEqual(['학생이에요']);
    expect(
      misspelledWords([
        { text: '커피 ', wrong: false },
        { text: '주', wrong: true },
        { text: '세요.', wrong: false },
      ]),
    ).toEqual(['주세요']);
    expect(misspelledWords([{ text: '네, 좋아요.', wrong: false }])).toEqual([]);
  });

  it('handles a wrong run across a space', () => {
    expect(misspelledWords([{ text: '물 ', wrong: true }, { text: '주세요', wrong: false }])).toEqual(['물']);
  });
});

describe('missedWordRefs', () => {
  const words: WordEntry[] = [
    { id: 'w0013', hangul: '커피', english: 'coffee', pos: 'noun' },
    { id: 'w0020', hangul: '주다', english: 'to give', pos: 'verb' },
  ];
  const index = createWordIndex(words);

  it("maps words to the exercise's word refs", () => {
    expect(missedWordRefs(['주세요'], ['word:w0020', 'word:w0013'], index)).toEqual(['word:w0020']);
    expect(missedWordRefs(['커피를'], ['word:w0013'], index)).toEqual(['word:w0013']);
  });

  it('leaves out words not in the exercise refs, and works without the bank', () => {
    expect(missedWordRefs(['주세요'], ['word:w0013'], index)).toEqual([]);
    expect(missedWordRefs(['주세요'], ['word:w0020'], null)).toEqual([]);
  });
});
