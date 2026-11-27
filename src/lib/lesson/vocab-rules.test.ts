// Vocab control (PLAN §17) inside the lesson validator: lesson.names and the
// unknown-word rule, run against the real data banks.
import { describe, expect, it } from 'vitest';
import curriculum from '../../../data/curriculum.json' with { type: 'json' };
import grammar from '../../../data/grammar.json' with { type: 'json' };
import bank from '../../../data/words.json' with { type: 'json' };
import type { VocabContext } from '../vocab/control.ts';
import example from './fixtures/basic-lesson.json' with { type: 'json' };
import type { Exercise, Lesson, SpeakRepeatExercise } from './types.ts';
import { validateLesson, validateLessonRules, validateLessonSchema, type LessonContext } from './validate.ts';

const base = example as unknown as Lesson;
const vocab: VocabContext = {
  words: bank.words,
  units: curriculum.units,
  grammar: grammar.grammar,
};
const words = new Map(bank.words.map((w) => [w.id, { hangul: w.hangul, english: w.english }]));
const ctx = (): LessonContext => ({ words, vocab });

function ex<T extends Exercise>(l: Lesson, id: string): T {
  const found = l.sections.flatMap((s) => s.exercises).find((e) => e.id === id);
  if (!found) throw new Error(`no exercise ${id}`);
  return found as T;
}
const variant = (change: (l: Lesson) => void): Lesson => {
  const l = structuredClone(base);
  change(l);
  return l;
};

describe('lesson.names', () => {
  it('is optional and holds Hangul names', () => {
    expect(validateLessonSchema(variant((l) => (l.names = ['지수', '민준'])))).toEqual([]);
    expect(validateLessonSchema(variant((l) => (l.names = ['Jisu'])))).toEqual([expect.stringMatching(/^names\[0\]: must match pattern/)]);
    expect(validateLessonSchema(variant((l) => (l.names = ['지수', '지수'])))).toEqual([expect.stringMatching(/^names: must NOT have duplicate items/)]);
  });

  it('a name must not be a word-bank word, must be Hangul only and should be used', () => {
    const l = variant((x) => {
      x.names = ['학생', '지 수', '민준', '민준'];
    });
    const { errors, warnings } = validateLessonRules(l, { words });
    expect(errors).toEqual([
      'names: "민준" is listed twice',
      'names[0]: "학생" is a word in the word bank, not a name; teach it as a new word or use a known word',
      'names[1]: "지 수" must be a name in Hangul only (no spaces or punctuation)',
    ]);
    expect(warnings).toEqual(['names[2]: "민준" is not used in the lesson', 'names[3]: "민준" is not used in the lesson']);
  });

  it('lets a name be used in Korean and English text', () => {
    const l = variant((x) => {
      x.names = ['지수'];
      ex<SpeakRepeatExercise>(x, 'e13').ko = '지수 씨도 학생이에요.';
      ex<SpeakRepeatExercise>(x, 'e13').en = '지수 is a student too.';
    });
    expect(validateLessonRules(l, ctx())).toEqual({ errors: [], warnings: [] });
  });
});

describe('vocab control in validateLessonRules', () => {
  it('passes the fixture with the real data', () => {
    expect(validateLesson(base, ctx())).toEqual({ errors: [], warnings: [] });
  });

  it('is off without a vocab context', () => {
    const l = variant((x) => (ex<SpeakRepeatExercise>(x, 'e13').ko = '컴퓨터예요.'));
    expect(validateLessonRules(l, { words }).errors).toEqual([]);
  });

  it('reports an unknown word with the exercise, the field and the fix', () => {
    const l = variant((x) => (ex<SpeakRepeatExercise>(x, 'e13').ko = '저는 컴퓨터 학생이에요.'));
    expect(validateLessonRules(l, ctx()).errors).toEqual([
      expect.stringMatching(/^e13 \(speak_repeat\) ko: unknown word "컴퓨터" is 컴퓨터 \(w\d{4}, ".*"\) from unit u\d\d, which comes later in the course\. Use a known word, or teach it as one of today's new_word_ids\.$/),
    ]);
  });

  it('a name makes an unknown word fine', () => {
    const l = variant((x) => (ex<SpeakRepeatExercise>(x, 'e13').ko = '수아 씨는 학생이에요.'));
    expect(validateLessonRules(l, ctx()).errors).toEqual([expect.stringMatching(/unknown word "수아" .*add it to "names"/)]);
    l.names = ['수아'];
    expect(validateLessonRules(l, ctx()).errors).toEqual([]);
  });

  it("--known replaces the earlier units: a word missing from it is reported", () => {
    // 학생 (w0050) is a new word; 저/선생님/회사원 are in the Duolingo start point (u01).
    // An empty list misses the u02 items: 아니요 (w0031), 안녕히 가세요/계세요 (w0041, w0042)
    // and their grammar g006.
    const known = { ...vocab, known: [] };
    const errors = validateLessonRules(base, { words, vocab: known }).errors;
    expect(errors.length).toBeGreaterThan(0);
    expect(errors.every((e) => /not in the learner's known (words|list) \(--known\)/.test(e))).toBe(true);
    expect(errors).toEqual(expect.arrayContaining([expect.stringMatching(/"안녕히" belongs to grammar g006/)]));
    // With them listed, the fixture passes.
    expect(validateLessonRules(base, { words, vocab: { ...vocab, known: ['w0031', 'w0041', 'w0042', 'g006'] } }).errors).toEqual([]);
  });

  it('requires each new word in the Korean of 4 exercises, not only in refs', () => {
    // Without e07, e09, e11, e15 and with e13 changed, 학생 (w0050) is left in fewer than 4 exercises' Korean.
    const l = variant((x) => {
      const drop = new Set(['e07', 'e09', 'e11', 'e15']);
      for (const s of x.sections) s.exercises = s.exercises.filter((e) => !drop.has(e.id));
      ex<SpeakRepeatExercise>(x, 'e13').ko = '저는 선생님이에요.';
    });
    const errors = validateLessonRules(l, ctx()).errors.filter((e) => e.startsWith('new word 학생'));
    expect(errors).toEqual([expect.stringMatching(/^new word 학생 \(w0050\): its Korean appears in only \d exercise\(s\) \(.*\); use it in at least 4 exercises/)]);
  });
});
