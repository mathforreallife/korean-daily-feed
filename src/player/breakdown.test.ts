import { describe, expect, it } from 'vitest';
import type { Exercise } from '../lib/lesson/types.ts';
import {
  breakdownExercise,
  breakdownSentence,
  createWordIndex,
  grammarNotes,
  koreanSentences,
  lookupWord,
  mainKorean,
  stemForms,
  wordRefsOf,
  type GrammarEntry,
  type WordEntry,
} from './breakdown.ts';

const WORDS: WordEntry[] = [
  { id: 'w0001', hangul: '저', english: 'I, me (humble)', pos: 'pronoun' },
  { id: 'w0002', hangul: '학생', english: 'student', pos: 'noun' },
  { id: 'w0003', hangul: '커피', english: 'coffee', pos: 'noun' },
  { id: 'w0004', hangul: '마시다', english: 'to drink', pos: 'verb' },
  { id: 'w0005', hangul: '가다', english: 'to go', pos: 'verb' },
  { id: 'w0006', hangul: '하다', english: 'to do', pos: 'verb' },
  { id: 'w0007', hangul: '공부하다', english: 'to study', pos: 'verb' },
  { id: 'w0008', hangul: '먹다', english: 'to eat', pos: 'verb' },
  { id: 'w0009', hangul: '학교', english: 'school', pos: 'noun' },
  { id: 'w0010', hangul: '물', english: 'water', pos: 'noun' },
  { id: 'w0011', hangul: '보다', english: 'to see, watch', pos: 'verb' },
  { id: 'w0012', hangul: '안녕히 가세요', english: 'goodbye (to someone leaving)', pos: 'expression' },
  { id: 'w0013', hangul: '보고 싶다', english: 'to miss someone', pos: 'expression' },
  { id: 'w0014', hangul: '사', english: 'four', pos: 'number' },
  { id: 'w0015', hangul: '사다', english: 'to buy', pos: 'verb' },
  { id: 'w0016', hangul: '감사합니다', english: 'thank you', pos: 'expression' },
  { id: 'w0017', hangul: '주세요', english: 'please give me', pos: 'expression' },
  { id: 'w0018', hangul: '오다', english: 'to come', pos: 'verb' },
  { id: 'w0019', hangul: '바다', english: 'sea', pos: 'noun' },
  { id: 'w0020', hangul: '회사', english: 'company', pos: 'noun' },
];

const index = createWordIndex(WORDS);
const id = (token: string) => lookupWord(token, index)?.id ?? null;

describe('stemForms', () => {
  it('adds contracted and past forms of vowel stems', () => {
    expect(stemForms('하')).toEqual(expect.arrayContaining(['하', '해', '했', '합', '할']));
    expect(stemForms('마시')).toEqual(expect.arrayContaining(['마시', '마셔', '마셨']));
    expect(stemForms('보')).toEqual(expect.arrayContaining(['보', '봐', '봤']));
    expect(stemForms('가')).toEqual(expect.arrayContaining(['가', '갔', '갑']));
  });

  it('leaves consonant stems alone', () => {
    expect(stemForms('먹')).toEqual(['먹']);
  });
});

describe('lookupWord', () => {
  it('finds exact words, also with punctuation', () => {
    expect(id('학생')).toBe('w0002');
    expect(id('감사합니다.')).toBe('w0016');
    expect(id('사')).toBe('w0014');
  });

  it('strips particles and copula endings', () => {
    expect(id('저는')).toBe('w0001');
    expect(id('학생이에요.')).toBe('w0002');
    expect(id('커피를')).toBe('w0003');
    expect(id('학교에서')).toBe('w0009');
    expect(id('물이요?')).toBe('w0010');
    expect(id('커피예요')).toBe('w0003');
  });

  it('finds verbs by their stem, including contracted and past forms', () => {
    expect(id('마셔요')).toBe('w0004');
    expect(id('마셨어요')).toBe('w0004');
    expect(id('가요')).toBe('w0005');
    expect(id('갔어요')).toBe('w0005');
    expect(id('가세요')).toBe('w0005');
    expect(id('해요')).toBe('w0006');
    expect(id('공부해요')).toBe('w0007');
    expect(id('먹어요')).toBe('w0008');
    expect(id('먹었어요')).toBe('w0008');
    expect(id('봐요')).toBe('w0011');
    expect(id('와요')).toBe('w0018');
    expect(id('갑니다')).toBe('w0005');
  });

  it('prefers the verb 사다 over the number 사 for 사요', () => {
    expect(id('사요')).toBe('w0015');
  });

  it('does not treat a noun ending in 다 as a verb', () => {
    expect(id('바다')).toBe('w0019');
    expect(id('바요')).toBeNull();
  });

  it('falls back to the longest prefix of two syllables or more', () => {
    expect(id('회사원')).toBe('w0020');
  });

  it('returns null for unknown words and non-Korean text', () => {
    expect(id('고양이')).toBeNull();
    expect(id('OK')).toBeNull();
    expect(id('...')).toBeNull();
  });
});

describe('breakdownSentence', () => {
  it('splits a sentence into words with their meanings', () => {
    const rows = breakdownSentence('저는 커피를 마셔요.', index);
    expect(rows.map((r) => [r.text, r.word?.english ?? null])).toEqual([
      ['저는', 'I, me (humble)'],
      ['커피를', 'coffee'],
      ['마셔요', 'to drink'],
    ]);
  });

  it('matches multi-word entries, conjugated or not', () => {
    expect(breakdownSentence('안녕히 가세요!', index).map((r) => [r.text, r.word?.id])).toEqual([
      ['안녕히 가세요', 'w0012'],
    ]);
    expect(breakdownSentence('엄마 보고 싶어요.', index).map((r) => [r.text, r.word?.id ?? null])).toEqual([
      ['엄마', null],
      ['보고 싶어요', 'w0013'],
    ]);
  });
});

const tile: Exercise = {
  id: 'e03',
  type: 'tile_build',
  skill: 'reading',
  hands_free: false,
  refs: ['word:w0003', 'word:w0004', 'grammar:g002', 'myword:abc'],
  est_seconds: 30,
  direction: 'en_to_ko',
  prompt: 'I drink coffee.',
  answer_tiles: ['저는', '커피를', '마셔요'],
  distractor_tiles: ['마셔', '커피가'],
  answer_text: '저는 커피를 마셔요.',
};

describe('exercise helpers', () => {
  it('collects the Korean sentences of an exercise', () => {
    expect(koreanSentences(tile)).toEqual(['저는 커피를 마셔요.']);
    expect(koreanSentences({ ...tile, direction: 'ko_to_en', prompt: '물 주세요.' })).toEqual(['물 주세요.']);
    const choose: Exercise = {
      id: 'e04',
      type: 'choose_form',
      skill: 'grammar',
      hands_free: false,
      refs: [],
      est_seconds: 20,
      sentence_ko: '저는 학생___.',
      sentence_en: 'I am a student.',
      options: ['예요', '이에요'],
      answer: 1,
    };
    expect(koreanSentences(choose)).toEqual(['저는 학생이에요.']);
    expect(breakdownExercise(choose, WORDS)[0]?.rows.map((r) => r.word?.id)).toEqual(['w0001', 'w0002']);
  });

  it('mainKorean gives the prompt and the model answer for speak_respond', () => {
    const e: Exercise = {
      id: 'e05',
      type: 'speak_respond',
      skill: 'speaking',
      hands_free: false,
      refs: [],
      est_seconds: 30,
      prompt_ko: '뭐 마셔요?',
      prompt_en: 'What are you drinking?',
      expected_ko: ['커피 마셔요'],
      model_answer_ko: '커피 마셔요.',
    };
    expect(mainKorean(e)).toEqual(['뭐 마셔요?', '커피 마셔요.']);
  });

  it('grammarNotes lists the grammar refs with their first rule', () => {
    const grammar: GrammarEntry[] = [
      { id: 'g002', pattern: 'N이에요/예요', meaning: 'It is N', form_rules: ['이에요 after a consonant.', 'x'] },
      { id: 'g003', pattern: 'other', meaning: 'other', form_rules: [] },
    ];
    expect(grammarNotes(tile, grammar)).toEqual([
      { id: 'g002', pattern: 'N이에요/예요', meaning: 'It is N', rule: '이에요 after a consonant.' },
    ]);
  });

  it('wordRefsOf lists word refs with Hangul, and my-words without', () => {
    expect(wordRefsOf(tile, WORDS)).toEqual([
      { ref: 'word:w0003', ko: '커피', en: 'coffee' },
      { ref: 'word:w0004', ko: '마시다', en: 'to drink' },
      { ref: 'myword:abc', ko: null, en: null },
    ]);
  });
});
