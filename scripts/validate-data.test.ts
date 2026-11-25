import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkDataVocab, hangulWords, validateCourseData, type CourseData } from './lib/validate-data.ts';

const DATA = path.resolve(import.meta.dirname, '..', 'data');
const hangul = JSON.parse(readFileSync(path.join(DATA, 'hangul.json'), 'utf8'));

function fixture(): CourseData {
  const words = [
    ['w0001', '학생', 'student', 'noun', '', '학생이에요.', 'I am a student.'],
    ['w0002', '선생님', 'teacher', 'noun', '', '선생님이에요?', 'Are you a teacher?'],
    ['w0003', '가다', 'to go', 'verb', '가요', '학생이 가요.', 'The student goes.'],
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
          level: 'A1',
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
          level: 'A1',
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
    d.words.words[1]!.example.ko = '학생이에요?';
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

describe('unit levels', () => {
  it('requires a level of A1 or A2', () => {
    const d = fixture();
    (d.curriculum.units[0] as { level: string }).level = 'B1';
    expect(validateCourseData(d).errors.some((e) => e.includes('level must be'))).toBe(true);
  });

  it('puts every A1 unit before the first A2 unit', () => {
    const d = fixture();
    d.curriculum.units[0]!.level = 'A2';
    expect(validateCourseData(d).errors.some((e) => e.includes('must come before every A2 unit'))).toBe(true);
    d.curriculum.units[0]!.level = 'A1';
    d.curriculum.units[1]!.level = 'A2';
    expect(validateCourseData(d).errors).toEqual([]);
  });
});

/** A small course for the vocab checks: u01 nouns, u02 verbs, u03 grammar with Korean words. */
function vocabFixture(): CourseData {
  const d = fixture();
  const extra: [string, string, string, string, string][] = [
    ['w0004', '먹다', 'to eat', 'verb', '먹어요'],
    ['w0005', '공부하다', 'to study', 'verb', '공부해요'],
    ['w0006', '하다', 'to do', 'verb', '해요'],
    ['w0007', '살다', 'to live', 'verb', '살아요'],
    ['w0008', '덥다', 'to be hot', 'adjective', '더워요'],
    ['w0009', '일', 'one', 'number', ''],
    ['w0010', '천', 'thousand', 'number', ''],
    ['w0011', '원', 'won', 'counter', ''],
    ['w0012', '숙제', 'homework', 'noun', ''],
    ['w0013', '누구', 'who', 'pronoun', ''],
    ['w0014', '이거', 'this (thing)', 'pronoun', ''],
  ];
  for (const [id, h, en, pos, polite] of extra)
    d.words.words.push({
      id,
      hangul: h,
      english: en,
      pos,
      krdict_grade: '초급',
      importance_rank: d.words.words.length + 1,
      topic_tags: [],
      example: { ko: `${h}.`, en },
      ...(polite ? { polite_form: polite } : {}),
    });
  d.curriculum.units[1]!.core_word_ids.push('w0004', 'w0005', 'w0006', 'w0007', 'w0008', 'w0009', 'w0010', 'w0011', 'w0012', 'w0013', 'w0014');
  d.curriculum.units.push({
    id: 'u03',
    title: 'Wants',
    level: 'A1',
    goals: ['can say what you want'],
    grammar_ids: ['g002'],
    core_word_ids: [],
    speaking_goals: ['say what you want'],
    politeness: 'polite',
    prereqs: ['u02'],
  });
  d.grammar.grammar.push({
    id: 'g002',
    pattern: 'V-고 싶어요',
    meaning: 'want to',
    form_rules: ['stem + 고 싶어요'],
    example: { ko: '먹고 싶어요.', en: 'I want to eat.' },
    politeness_notes: '',
    common_mistakes: [{ wrong: '먹어 싶어요', right: '먹고 싶어요', why: 'Use 고.' }],
  });
  return d;
}

/** The unknown words vocab control finds when `text` is a goal of `unit`. */
function unknownIn(unit: string, text: string): string[] {
  const d = vocabFixture();
  d.curriculum.units.find((u) => u.id === unit)!.goals = [text];
  return checkDataVocab(d).filter((p) => p.path.startsWith(`${unit}.goals`)).map((p) => p.word);
}

describe('vocab control in the course data', () => {
  it('splits Korean out of English text', () => {
    expect(hangulWords('Can order a drink (커피 주세요) and say N(이)랑')).toEqual(['커피', '주세요', '이', '랑']);
  });

  it('accepts known words with particles and endings', () => {
    expect(unknownIn('u02', '학생이 먹었어요. 선생님은 공부해요. 숙제해야 돼요?')).toEqual(['돼요']);
    expect(unknownIn('u02', '어디에 살아요? 서울에 사세요? 더운 날 더웠어요. 갈 거예요.')).toEqual(['어디에', '서울에', '날', '거예요']);
  });

  it('accepts contractions, number compounds, grammar labels and names', () => {
    expect(unknownIn('u02', '누가 학생이에요? 이게 일천 원이에요. 민수 씨는 학생이에요/예요.')).toEqual(['씨는']);
    expect(unknownIn('u02', '-(으)ㄹ 거예요')).toEqual(['거예요']);
  });

  it('flags words from a later unit and words not in the bank', () => {
    expect(unknownIn('u01', '학생이 먹어요.')).toEqual(['먹어요']);
    expect(unknownIn('u01', '학교에 가요.')).toEqual(['학교에', '가요']);
  });

  it('counts the Korean words of a grammar point from the unit that teaches it', () => {
    expect(unknownIn('u02', '먹고 싶어요.')).toEqual(['싶어요']);
    expect(unknownIn('u03', '먹고 싶어요.')).toEqual([]);
  });

  it('checks grammar examples and word examples against their own unit', () => {
    const d = vocabFixture();
    d.grammar.grammar[0]!.example.ko = '학생이 먹어요.';
    d.words.words[0]!.example.ko = '저는 학생이에요. 공부해요.';
    const { errors } = validateCourseData(d);
    expect(errors.some((e) => e.startsWith('g001.example (u01): "먹어요"'))).toBe(true);
    expect(errors.some((e) => e.startsWith('w0001.example (u01): "공부해요"'))).toBe(true);
    expect(errors.some((e) => e.includes('"저는"'))).toBe(true);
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
