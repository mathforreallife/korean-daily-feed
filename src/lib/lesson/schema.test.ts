import { describe, expect, it } from 'vitest';
// A small fixed lesson (the first example) so these cases keep exact numbers; the
// current example lesson has its own tests in scripts/validate-lesson.example.test.ts.
import example from './fixtures/basic-lesson.json' with { type: 'json' };
import { EXERCISE_TYPES, lessonSchema, validateLesson, validateLessonSchema } from './index.ts';

type Json = Record<string, unknown>;
const copy = () => structuredClone(example) as unknown as Json & { sections?: (Json & { exercises: Json[] })[] };
const exercise = (l: ReturnType<typeof copy>, s: number, e: number) => l.sections![s]!.exercises[e]!;

describe('lesson.schema.json', () => {
  it('is draft 2020-12 with a definition for every exercise type', () => {
    expect(lessonSchema.$schema).toBe('https://json-schema.org/draft/2020-12/schema');
    expect(Object.keys(lessonSchema.$defs)).toEqual(expect.arrayContaining(EXERCISE_TYPES));
  });

  it('accepts the example lesson', () => {
    expect(validateLessonSchema(example)).toEqual([]);
    expect(validateLesson(example)).toEqual({ errors: [], warnings: [] });
  });

  it('reports missing and unknown fields with JSON paths', () => {
    const l = copy();
    delete l.title;
    exercise(l, 0, 0).foo = 1;
    delete exercise(l, 2, 0).answer_text;
    expect(validateLessonSchema(l)).toEqual([
      'lesson: missing field "title"',
      'sections[0].exercises[0] (e01): unknown field "foo"',
      'sections[2].exercises[0] (e09): missing field "answer_text"',
    ]);
  });

  it('checks enums and consts', () => {
    const l = copy();
    l.kind = 'weekly';
    l.schema_version = 2;
    exercise(l, 1, 0).skill = 'speaking';
    exercise(l, 3, 0).hands_free = false;
    exercise(l, 2, 0).type = 'fill_gap';
    expect(validateLessonSchema(l)).toEqual(
      expect.arrayContaining([
        'kind: must be one of "daily", "catch_up", "sample"',
        'schema_version: must be 1',
        'sections[1].exercises[0] (e04).skill: must be one of "reading", "listening"',
        'sections[3].exercises[0] (e13).hands_free: must be true',
        expect.stringMatching(/^sections\[2\]\.exercises\[0\] \(e09\)\.type: must be one of "new_word"/),
      ]),
    );
  });

  it('checks id and ref patterns', () => {
    const l = copy();
    l.unit_id = 'unit3';
    l.new_word_ids = ['31'];
    l.grammar_ids = ['g3'];
    exercise(l, 0, 0).id = 'e1';
    exercise(l, 0, 0).refs = ['word:w31'];
    l.sections![0]!.id = 'warmup';
    const errors = validateLessonSchema(l);
    for (const path of ['unit_id', 'new_word_ids[0]', 'grammar_ids[0]', 'sections[0].exercises[0] (e1).id', 'sections[0].exercises[0] (e1).refs[0]', 'sections[0].id']) {
      expect(errors).toEqual(expect.arrayContaining([expect.stringMatching(new RegExp(`^${path.replace(/[[\]().]/g, '\\$&')}: must match pattern`))]));
    }
  });

  it('checks counts, ranges and types', () => {
    const l = copy();
    l.new_word_ids = ['w0050', 'w0013', 'w0014', 'w0034'];
    exercise(l, 0, 0).est_seconds = 12.5;
    exercise(l, 1, 3).options = [{ ko: '학생이에요.', en: 'x' }];
    exercise(l, 3, 2).steps = 'none';
    expect(validateLessonSchema(l)).toEqual(
      expect.arrayContaining([
        'new_word_ids: must NOT have more than 3 items',
        'sections[0].exercises[0] (e01).est_seconds: must be integer',
        'sections[1].exercises[3] (e07).options: must NOT have fewer than 3 items',
        'sections[3].exercises[2] (e15).steps: must be array',
      ]),
    );
  });

  it('rejects a formal_tip without the "Formal way: " prefix', () => {
    const l = copy();
    exercise(l, 1, 0).formal_tip = 'formal: 저는 학생입니다.';
    expect(validateLessonSchema(l)).toEqual([
      'sections[1].exercises[0] (e04).formal_tip: must match pattern "^Formal way: \\S"',
    ]);
  });

  it('allows optional fields to be left out', () => {
    const l = copy();
    delete exercise(l, 0, 1).explanation;
    delete exercise(l, 2, 3).accepted_ko;
    delete exercise(l, 2, 3).hint;
    delete exercise(l, 3, 2).pause_seconds;
    delete exercise(l, 1, 0).tip;
    expect(validateLessonSchema(l)).toEqual([]);
  });

  it('rejects non-objects', () => {
    expect(validateLessonSchema(null)).toEqual(['lesson: must be object']);
    expect(validateLessonSchema([])).toEqual(['lesson: must be object']);
  });
});

describe('validateLesson', () => {
  it('runs the rules after the schema passes', () => {
    const l = copy();
    exercise(l, 2, 0).answer_text = '안녕하세요, 저는 학생이에요.';
    expect(validateLesson(l).errors).toEqual([expect.stringMatching(/e09 \(tile_build\): answer_tiles join to/)]);
  });

  it('returns only schema errors when the schema fails', () => {
    const l = copy();
    delete l.sections;
    expect(validateLesson(l)).toEqual({ errors: ['lesson: missing field "sections"'], warnings: [] });
  });

  it('passes the context to the rules', () => {
    expect(validateLesson(example, { newWordTarget: 1 }).errors).toEqual([
      'new_word_ids: 3 new words, but the context asks for exactly 1',
    ]);
  });
});
