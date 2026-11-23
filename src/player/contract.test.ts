import { describe, expect, it } from 'vitest';
import type { Exercise } from '../lib/lesson/types.ts';
import { correctAnswerParts, correctAnswerText } from './contract.ts';

const base = { id: 'e1', refs: [], est_seconds: 10 };

describe('correctAnswerParts', () => {
  it('marks Korean and English separately for match_pairs', () => {
    const e: Exercise = {
      ...base,
      type: 'match_pairs',
      skill: 'reading',
      hands_free: false,
      pairs: [
        { ko: '네', en: 'yes' },
        { ko: '아니요', en: 'no' },
      ],
    };
    expect(correctAnswerParts(e)).toEqual([
      { text: '네', lang: 'ko' },
      { text: ' = yes', lang: 'en' },
      { text: ', ', lang: 'en' },
      { text: '아니요', lang: 'ko' },
      { text: ' = no', lang: 'en' },
    ]);
    expect(correctAnswerText(e)).toBe('네 = yes, 아니요 = no');
  });

  it('keeps the English gloss of listen_choose out of the Korean run', () => {
    const e: Exercise = {
      ...base,
      type: 'listen_choose',
      skill: 'listening',
      hands_free: false,
      audio_ko: '학생이에요.',
      options: [
        { ko: '학생이에요.', en: "I'm a student." },
        { ko: '선생님이에요.', en: "I'm a teacher." },
      ],
      answer: 0,
    };
    expect(correctAnswerParts(e)).toEqual([
      { text: '학생이에요.', lang: 'ko' },
      { text: " I'm a student.", lang: 'en' },
    ]);
    expect(correctAnswerText(e)).toBe("학생이에요. I'm a student.");
  });

  it('marks a ko_to_en tile answer as English and en_to_ko as Korean', () => {
    const tiles = {
      ...base,
      type: 'tile_build' as const,
      skill: 'reading' as const,
      hands_free: false as const,
      prompt: '',
      answer_tiles: [],
      distractor_tiles: [],
    };
    const toEn: Exercise = { ...tiles, direction: 'ko_to_en', answer_text: "I'm a student." };
    const toKo: Exercise = { ...tiles, direction: 'en_to_ko', answer_text: '저는 학생이에요.' };
    expect(correctAnswerParts(toEn)).toEqual([{ text: "I'm a student.", lang: 'en' }]);
    expect(correctAnswerParts(toKo)).toEqual([{ text: '저는 학생이에요.', lang: 'ko' }]);
  });
});
