import { describe, expect, it } from 'vitest';
import type { Exercise, TranslateTypeExercise } from '../lib/lesson/types.ts';
import { correctAnswerText, type ExerciseResult } from './contract.ts';
import { hasHelp, hintFor, langParts, withHelp } from './hints.ts';

const base = { id: 'e01', refs: ['word:w0001'], est_seconds: 20, hands_free: false as const };

const tileBuild = (direction: 'en_to_ko' | 'ko_to_en', tiles: string[]): Exercise => ({
  ...base,
  type: 'tile_build',
  skill: 'reading',
  direction,
  prompt: direction === 'en_to_ko' ? 'I drink coffee.' : '저는 커피를 마셔요.',
  answer_tiles: tiles,
  distractor_tiles: [],
  answer_text: tiles.join(' '),
});

const chooseForm: Exercise = {
  ...base,
  refs: ['grammar:g002'],
  type: 'choose_form',
  skill: 'grammar',
  sentence_ko: '저는 학생___.',
  sentence_en: 'I am a student.',
  options: ['예요', '이에요', '이예요'],
  answer: 1,
};

const dialogue: Exercise = {
  ...base,
  type: 'dialogue',
  skill: 'speaking',
  scenario: 'You are ordering at a café.',
  lines: [
    { speaker: 'them', ko: '어서 오세요.', en: 'Welcome.' },
    { speaker: 'you', ko: '커피 주세요.', en: 'A coffee, please.', options: ['커피 주세요.', '커피 줘요.'], answer: 0 },
    { speaker: 'them', ko: '여기 있어요.', en: 'Here you are.' },
    { speaker: 'you', ko: '감사합니다.', en: 'Thank you.', options: ['감사합니다.', '감사했어요.'], answer: 0 },
  ],
};

describe('hasHelp', () => {
  it('is off for new word cards and listen-and-repeat chains', () => {
    const newWord: Exercise = {
      ...base,
      type: 'new_word',
      skill: 'reading',
      word: { id: 'w0001', ko: '물', en: 'water' },
      sentence: { ko: '물 주세요.', en: 'Water, please.' },
    };
    const chain: Exercise = {
      ...base,
      hands_free: true,
      type: 'listen_repeat_chain',
      skill: 'speaking',
      steps: [{ ko: '물', en: 'water' }],
    };
    expect(hasHelp(newWord)).toBe(false);
    expect(hintFor(newWord, 1)).toBeNull();
    expect(hintFor(newWord, 2)).toBeNull();
    expect(hasHelp(chain)).toBe(false);
    expect(hintFor(chain, 1)).toBeNull();
    expect(hasHelp(chooseForm)).toBe(true);
  });
});

describe('hintFor level 1', () => {
  it('tile_build gives the first tile, or two for long answers, in the tiles’ language', () => {
    expect(hintFor(tileBuild('en_to_ko', ['커피', '주세요']), 1)?.text).toBe('It starts with: 커피');
    const long = hintFor(tileBuild('en_to_ko', ['저는', '커피를', '좋아', '해요']), 1);
    expect(long?.text).toBe('It starts with: 저는 커피를');
    expect(long?.parts[1]).toEqual({ text: '저는 커피를', lang: 'ko' });
    const en = hintFor(tileBuild('ko_to_en', ['I', 'drink', 'coffee']), 1);
    expect(en?.parts[1]).toEqual({ text: 'I', lang: 'en' });
  });

  it('choose_form rules out one wrong option and names the grammar idea', () => {
    expect(hintFor(chooseForm, 1)?.text).toBe('It isn’t 예요.');
    const withGrammar = hintFor(chooseForm, 1, {
      grammar: [{ pattern: 'N이에요/예요', meaning: 'It is N (이에요 after a consonant); ✗학생예요' }],
    });
    expect(withGrammar?.text).toBe('It isn’t 예요. Think of N이에요/예요: It is N (이에요 after a consonant)');
    expect(withGrammar?.parts).toContainEqual({ text: '예요', lang: 'ko' });
  });

  it('listen_choose shows what is said in Hangul', () => {
    const e: Exercise = {
      ...base,
      type: 'listen_choose',
      skill: 'listening',
      audio_ko: '물 주세요.',
      options: [
        { ko: '물 주세요.', en: 'Water, please.' },
        { ko: '빵 주세요.', en: 'Bread, please.' },
      ],
      answer: 0,
    };
    expect(hintFor(e, 1)?.parts).toEqual([
      { text: 'You hear: ', lang: 'en' },
      { text: '물 주세요.', lang: 'ko' },
    ]);
  });

  it('translate_type uses the hint, else the first word', () => {
    const e: TranslateTypeExercise = {
      ...base,
      type: 'translate_type',
      skill: 'writing',
      prompt_en: 'I am a student.',
      answer_ko: '저는 학생이에요.',
    };
    expect(hintFor(e, 1)?.text).toBe('It starts with: 저는');
    const hinted = hintFor({ ...e, hint: 'Use 이에요 after a consonant' }, 1);
    expect(hinted?.text).toBe('Hint: Use 이에요 after a consonant');
    expect(hinted?.parts).toEqual([
      { text: 'Hint: ', lang: 'en' },
      { text: 'Use ', lang: 'en' },
      { text: '이에요', lang: 'ko' },
      { text: ' after a consonant', lang: 'en' },
    ]);
  });

  it('match_pairs gives one pair', () => {
    const e: Exercise = {
      ...base,
      type: 'match_pairs',
      skill: 'reading',
      pairs: [
        { ko: '물', en: 'water' },
        { ko: '빵', en: 'bread' },
      ],
    };
    expect(hintFor(e, 1)?.text).toBe('One pair: 물 = water');
  });

  it('speaking exercises give the Korean to say', () => {
    const repeat: Exercise = { ...base, hands_free: true, type: 'speak_repeat', skill: 'speaking', ko: '안녕하세요', en: 'Hello' };
    const respond: Exercise = {
      ...base,
      type: 'speak_respond',
      skill: 'speaking',
      prompt_ko: '뭐 마셔요?',
      prompt_en: 'What are you drinking?',
      expected_ko: ['커피 마셔요'],
      model_answer_ko: '커피 마셔요.',
    };
    expect(hintFor(repeat, 1)?.text).toBe('Say: 안녕하세요');
    expect(hintFor(respond, 1)?.text).toBe('You could say: 커피 마셔요.');
  });

  it('dialogue gives the English meaning of the right replies', () => {
    expect(hintFor(dialogue, 1)?.text).toBe('Your replies mean: A coffee, please. / Thank you.');
    expect(hintFor(dialogue, 1)?.parts.every((p) => p.lang === 'en')).toBe(true);
  });
});

describe('hintFor level 2', () => {
  it('is the full answer', () => {
    const answer = hintFor(chooseForm, 2);
    expect(answer?.text).toBe(`Answer: ${correctAnswerText(chooseForm)}`);
    expect(answer?.text).toBe('Answer: 저는 학생이에요.');
    expect(hintFor(dialogue, 2)?.text).toBe('Answer: 커피 주세요. / 감사합니다.');
  });
});

describe('langParts', () => {
  it('splits Korean and English runs and keeps every character', () => {
    const text = 'Use 학생 이에요 after 학생.';
    const parts = langParts(text);
    expect(parts.map((p) => p.text).join('')).toBe(text);
    expect(parts.filter((p) => p.lang === 'ko').map((p) => p.text)).toEqual(['학생 이에요', '학생']);
  });
});

describe('withHelp', () => {
  const right: ExerciseResult = { correct: true, answer: '이에요' };
  const wrong: ExerciseResult = { correct: false, answer: '예요', missedRefs: ['word:w0001'] };

  it('leaves a result without help alone', () => {
    expect(withHelp(right, 0)).toBe(right);
  });

  it('a hint keeps the grade and sets helped', () => {
    expect(withHelp(right, 1)).toEqual({ correct: true, answer: '이에요', helped: true, detail: { help_level: 1 } });
    expect(withHelp(wrong, 1)).toMatchObject({ correct: false, helped: true, missedRefs: ['word:w0001'] });
  });

  it('a shown answer makes a right answer wrong-with-help, with no focused retry', () => {
    const r = withHelp({ ...right, focusedRetry: [] }, 2);
    expect(r).toEqual({ correct: false, answer: '이에요', helped: true, detail: { help_level: 2 } });
  });
});
