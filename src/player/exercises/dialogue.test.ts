import { describe, expect, it } from 'vitest';
import type { DialogueExercise } from '../../lib/lesson/types.ts';
import { dialogueResult, nextYourTurn, yourTurns } from './dialogue.ts';

const e: DialogueExercise = {
  id: 'e07',
  type: 'dialogue',
  skill: 'speaking',
  hands_free: false,
  refs: ['word:w0003', 'grammar:g001', 'word:w0002'],
  est_seconds: 60,
  scenario: 'You are ordering at a café.',
  lines: [
    { speaker: 'them', ko: '어서 오세요.', en: 'Welcome.' },
    {
      speaker: 'you',
      ko: '커피 주세요.',
      en: 'A coffee, please.',
      options: ['커피 줘요.', '커피 주세요.', '커피 주셨어요.'],
      answer: 1,
      refs: ['word:w0003', 'grammar:g001'],
    },
    { speaker: 'them', ko: '여기 있어요.', en: 'Here you are.' },
    {
      speaker: 'you',
      ko: '감사합니다.',
      en: 'Thank you.',
      options: ['감사합니다.', '감사했어요.'],
      answer: 0,
      refs: ['word:w0002'],
    },
  ],
};

describe('dialogue turns', () => {
  it('finds the learner’s turns', () => {
    expect(yourTurns(e)).toEqual([1, 3]);
    expect(nextYourTurn(e, 0)).toBe(1);
    expect(nextYourTurn(e, 2)).toBe(3);
    expect(nextYourTurn(e, 4)).toBe(4);
  });
});

describe('dialogueResult', () => {
  it('is correct when every turn was right', () => {
    const r = dialogueResult(e, { 1: 1, 3: 0 });
    expect(r.correct).toBe(true);
    expect(r.answer).toBe('커피 주세요. / 감사합니다.');
    expect(r.missedRefs).toBeUndefined();
    expect(r.focusedRetry).toBeUndefined();
  });

  it('reports the missed turn’s refs and a tiny dialogue to retry it', () => {
    const r = dialogueResult(e, { 1: 0, 3: 0 });
    expect(r.correct).toBe(false);
    expect(r.answer).toBe('커피 줘요. / 감사합니다.');
    expect(r.missedRefs).toEqual(['word:w0003', 'grammar:g001']);
    expect(r.detail).toEqual({
      turns: [
        { line: 1, chosen: '커피 줘요.', correct: false },
        { line: 3, chosen: '감사합니다.', correct: true },
      ],
    });
    expect(r.focusedRetry).toHaveLength(1);
    const retry = r.focusedRetry?.[0] as DialogueExercise;
    expect(retry.id).toBe('e07-r1');
    expect(retry.type).toBe('dialogue');
    expect(retry.scenario).toBe(e.scenario);
    expect(retry.refs).toEqual(['word:w0003', 'grammar:g001']);
    expect(retry.lines).toEqual([e.lines[0], e.lines[1]]);
  });

  it('numbers one retry per missed turn and falls back to the exercise refs', () => {
    const noRefs: DialogueExercise = {
      ...e,
      lines: e.lines.map((l) => (l.speaker === 'you' ? { ...l, refs: undefined } : l)) as DialogueExercise['lines'],
    };
    const r = dialogueResult(noRefs, { 1: 2, 3: 1 });
    expect(r.missedRefs).toBeUndefined();
    expect(r.focusedRetry?.map((x) => x.id)).toEqual(['e07-r1', 'e07-r2']);
    expect(r.focusedRetry?.[1]?.refs).toEqual(e.refs);
    expect((r.focusedRetry?.[1] as DialogueExercise).lines).toEqual([noRefs.lines[2], noRefs.lines[3]]);
  });
});
