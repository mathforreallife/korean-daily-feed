import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { validateCourseData, type CourseData } from './lib/validate-data.ts';

const DATA = path.resolve(import.meta.dirname, '..', 'data');
const hangul = JSON.parse(readFileSync(path.join(DATA, 'hangul.json'), 'utf8'));

function fixture(): CourseData {
  const words = [
    ['w0001', '학생', 'student', 'noun', '', '저는 학생이에요.', 'I am a student.'],
    ['w0002', '선생님', 'teacher', 'noun', '', '선생님이에요?', 'Are you a teacher?'],
    ['w0003', '가다', 'to go', 'verb', '가요', '학교에 가요.', 'I go to school.'],
  ].map(([id, h, en, pos, polite, ko, exEn], i) => ({
    id: id!,
    hangul: h!,
    english: en!,
    pos: pos!,
    krdict_grade: '초급',
    importance_rank: i + 1,
    topic_tags: ['people'],
    example: { ko: ko!, en: exEn! },
    ...(polite ? { polite_form: polite } : {}),
  }));
  return {
    curriculum: {
      version: 1,
      units: [
        {
          id: 'u01',
          title: 'Who you are',
          goals: ['can say what you are'],
          grammar_ids: ['g001'],
          core_word_ids: ['w0001', 'w0002'],
          speaking_goals: ['introduce yourself'],
          politeness: 'polite',
          prereqs: [],
          review_of_duolingo: true,
        },
        {
          id: 'u02',
          title: 'Going places',
          goals: ['can say where you go'],
          grammar_ids: [],
          review_grammar_ids: ['g001'],
          core_word_ids: ['w0003'],
          speaking_goals: ['say where you go'],
          politeness: 'polite',
          prereqs: ['u01'],
          review_of_duolingo: true,
        },
      ],
    },
    grammar: {
      version: 1,
      grammar: [
        {
          id: 'g001',
          pattern: '이에요/예요',
          meaning: 'to be (polite)',
          form_rules: ['이에요 after a consonant, 예요 after a vowel'],
          example: { ko: '학생이에요.', en: 'I am a student.' },
          politeness_notes: 'Formal way: 입니다',
          common_mistakes: [{ wrong: '학생예요', right: '학생이에요', why: '학생 ends in a consonant' }],
        },
      ],
    },
    words: { version: 1, words },
    hangul,
  };
}

describe('validateCourseData', () => {
  it('accepts a valid dataset', () => {
    const r = validateCourseData(fixture());
    expect(r.errors).toEqual([]);
  });

  it('catches unknown and duplicated references', () => {
    const d = fixture();
    d.curriculum.units[1]!.core_word_ids.push('w0001', 'w0099');
    const { errors } = validateCourseData(d);
    expect(errors.some((e) => e.includes('w0001 already in u01'))).toBe(true);
    expect(errors.some((e) => e.includes('unknown word w0099'))).toBe(true);
  });

  it('catches review of grammar before it is introduced', () => {
    const d = fixture();
    d.curriculum.units[0]!.review_grammar_ids = ['g001'];
    d.curriculum.units[0]!.grammar_ids = [];
    d.curriculum.units[1]!.grammar_ids = ['g001'];
    d.curriculum.units[1]!.review_grammar_ids = [];
    expect(validateCourseData(d).errors.some((e) => e.includes('before it is introduced'))).toBe(true);
  });

  it('catches romanization, Latin in Korean fields and non-NFC text', () => {
    const d = fixture();
    d.words.words[0]!.english = 'student (haksaeng)';
    d.words.words[1]!.example.ko = '선생님 teacher이에요.';
    d.words.words[2]!.hangul = '가다'.normalize('NFD');
    const { errors } = validateCourseData(d);
    expect(errors.some((e) => e.includes('romanization'))).toBe(true);
    expect(errors.some((e) => e.includes('Latin letters in example.ko'))).toBe(true);
    expect(errors.some((e) => e.includes('not NFC'))).toBe(true);
  });

  it('catches duplicate Hangul, bad ranks and bad ids', () => {
    const d = fixture();
    d.words.words[1]!.hangul = '학생';
    d.words.words[1]!.english = 'student';
    d.words.words[2]!.importance_rank = 7;
    d.curriculum.units[1]!.id = 'u05';
    const { errors } = validateCourseData(d);
    expect(errors.some((e) => e.includes('duplicates w0001'))).toBe(true);
    expect(errors.some((e) => e.includes('importance_rank 7'))).toBe(true);
    expect(errors.some((e) => e.includes('id should be u02'))).toBe(true);
  });

  it('allows homonyms with different meanings, with a warning', () => {
    const d = fixture();
    d.words.words[1]!.hangul = '학생';
    const r = validateCourseData(d);
    expect(r.errors).toEqual([]);
    expect(r.warnings.some((w) => w.includes('homonym of w0001'))).toBe(true);
  });

  it('checks the Hangul chart has all 40 letters', () => {
    const d = fixture();
    d.hangul = { ...d.hangul, letters: d.hangul.letters.slice(0, 39) };
    expect(validateCourseData(d).errors.some((e) => e.includes('compound_vowel'))).toBe(true);
  });
});

describe('the real data in data/', () => {
  const files = ['curriculum.json', 'grammar.json', 'words.json', 'hangul.json'];
  const ready = files.every((f) => existsSync(path.join(DATA, f)));
  it.skipIf(!ready)('passes validation with no errors', () => {
    const read = (f: string) => JSON.parse(readFileSync(path.join(DATA, f), 'utf8'));
    const r = validateCourseData({
      curriculum: read('curriculum.json'),
      grammar: read('grammar.json'),
      words: read('words.json'),
      hangul: read('hangul.json'),
    });
    expect(r.errors).toEqual([]);
  });
});
