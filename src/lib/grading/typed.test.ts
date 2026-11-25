import { describe, expect, it } from 'vitest';
import { gradeTyped } from './typed.ts';

describe('gradeTyped', () => {
  it('accepts an exact answer', () => {
    expect(gradeTyped('저는 학생이에요', ['저는 학생이에요.'])).toEqual({
      correct: true,
      spacingOnly: false,
      matched: '저는 학생이에요.',
      note: null,
      almost: false,
      closest: null,
      diff: [],
      slips: 0,
    });
  });

  it('ignores final punctuation, extra spaces and NFD input', () => {
    expect(gradeTyped('  저는  학생이에요?! ', ['저는 학생이에요.']).correct).toBe(true);
    expect(gradeTyped('저는 학생이에요'.normalize('NFD'), ['저는 학생이에요.']).correct).toBe(true);
  });

  it('matches any accepted answer', () => {
    const r = gradeTyped('전 학생이에요', ['저는 학생이에요.', '전 학생이에요.']);
    expect(r.correct).toBe(true);
    expect(r.matched).toBe('전 학생이에요.');
  });

  it('accepts a spacing-only difference with a gentle note', () => {
    const r = gradeTyped('저는학생이에요', ['저는 학생이에요.']);
    expect(r).toEqual({
      correct: true,
      spacingOnly: true,
      matched: '저는 학생이에요.',
      note: 'Correct! Watch the spacing: 저는 학생이에요.',
      almost: false,
      closest: null,
      diff: [],
      slips: 0,
    });
    expect(gradeTyped('저 는 학생 이에요', ['저는 학생이에요']).note).toBe(
      'Correct! Watch the spacing: 저는 학생이에요.',
    );
    expect(gradeTyped('이름이뭐예요', ['이름이 뭐예요?']).note).toBe(
      'Correct! Watch the spacing: 이름이 뭐예요?',
    );
  });

  it('prefers an exact match over a spacing-only match', () => {
    const r = gradeTyped('전학생이에요', ['전 학생이에요', '전학생이에요']);
    expect(r.spacingOnly).toBe(false);
    expect(r.matched).toBe('전학생이에요');
  });

  it('rejects a wrong answer', () => {
    expect(gradeTyped('저는 학생예요', ['저는 학생이에요.'])).toEqual({
      correct: false,
      spacingOnly: false,
      matched: null,
      note: null,
      almost: false,
      closest: null,
      diff: [],
      slips: 0,
    });
    expect(gradeTyped('학생이에요', ['저는 학생이에요.']).correct).toBe(false);
  });

  it('rejects empty input', () => {
    expect(gradeTyped('', ['저는 학생이에요.']).correct).toBe(false);
    expect(gradeTyped('   ', ['저는 학생이에요.']).correct).toBe(false);
    expect(gradeTyped('.', ['.']).correct).toBe(false);
    expect(gradeTyped('', ['']).correct).toBe(false);
  });

  it('rejects anything when there are no accepted answers', () => {
    expect(gradeTyped('학생', []).correct).toBe(false);
  });
});
