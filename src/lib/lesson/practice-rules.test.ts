// Rules added for practice-first lessons (PLAN §16): lesson.scenario, the
// dialogue exercise and the cap on new_word time. Uses the fixed basic-lesson
// fixture, with a small dialogue added where needed.
import { describe, expect, it } from 'vitest';
import example from './fixtures/basic-lesson.json' with { type: 'json' };
import { addDialogue } from './fixtures/dialogue.ts';
import type { DialogueExercise, DialogueYourLine, Exercise, Lesson } from './types.ts';
import { LESSON_LIMITS, validateLesson, validateLessonRules, validateLessonSchema } from './validate.ts';

const base = example as unknown as Lesson;
const all = (l: Lesson) => l.sections.flatMap((s) => s.exercises);
function ex<T extends Exercise>(l: Lesson, id: string): T {
  const found = all(l).find((e) => e.id === id);
  if (!found) throw new Error(`no exercise ${id}`);
  return found as T;
}
function lesson(mutate: (l: Lesson) => void = () => {}): Lesson {
  const l = structuredClone(base);
  mutate(l);
  return l;
}
const rules = (mutate: (l: Lesson) => void) => validateLessonRules(lesson(mutate));
const errorsOf = (mutate: (l: Lesson) => void) => rules(mutate).errors;
/** The fixture plus a valid dialogue (e16), then `mutate` on that dialogue. */
const withDialogue = (mutate: (d: DialogueExercise, l: Lesson) => void = () => {}) =>
  rules((l) => mutate(addDialogue(l), l));
const you = (d: DialogueExercise, i = 1) => d.lines[i] as DialogueYourLine;

describe('lesson.scenario', () => {
  it('the fixture has one and passes cleanly', () => {
    expect(validateLesson(base)).toEqual({ errors: [], warnings: [] });
  });

  it('warns when a sample or daily lesson has no scenario', () => {
    for (const kind of ['sample', 'daily'] as const) {
      const r = rules((l) => { delete l.scenario; l.kind = kind; l.id = `2026-11-23-${kind}`; });
      expect(r.errors).toEqual([]);
      expect(r.warnings).toEqual([expect.stringMatching(new RegExp(`^scenario: a ${kind} lesson should be built around a real-life scenario`))]);
    }
  });

  it('does not ask a catch-up lesson for a scenario', () => {
    expect(rules((l) => { delete l.scenario; l.kind = 'catch_up'; l.id = '2026-11-23-catch_up'; })).toEqual({ errors: [], warnings: [] });
  });

  it('checks the scenario text', () => {
    expect(errorsOf((l) => { l.scenario = { title: 'Annyeong at work', setting: 'x' }; })).toEqual([
      'scenario.title: romanization is not allowed (Annyeong)',
    ]);
    expect(errorsOf((l) => { l.scenario = { title: 'At work', setting: '   ' }; })).toEqual(['scenario.setting is empty']);
  });

  it('is optional in the schema but must have title and setting when present', () => {
    expect(validateLessonSchema(lesson((l) => { delete l.scenario; }))).toEqual([]);
    const bad = structuredClone(base) as unknown as Record<string, unknown>;
    bad.scenario = { title: 'At work', place: 'office' };
    expect(validateLessonSchema(bad)).toEqual(
      expect.arrayContaining(['scenario: missing field "setting"', 'scenario: unknown field "place"']),
    );
  });
});

describe('new_word time: practice over vocab', () => {
  // The fixture: new_word e04–e06 take 105 s, everything else 400 s.
  const setNewWordTime = (l: Lesson, others: number, newWords: [number, number, number]) => {
    ex(l, 'e15').est_seconds += others - 400;
    ['e04', 'e05', 'e06'].forEach((id, i) => { ex(l, id).est_seconds = newWords[i]!; });
  };
  const share = /new_word exercises take/;

  it('is quiet at exactly 25%', () => {
    expect(rules((l) => setNewWordTime(l, 399, [63, 35, 35]))).toEqual({ errors: [], warnings: [] }); // 133/532
  });

  it('warns above 25%', () => {
    const r = rules((l) => setNewWordTime(l, 399, [64, 35, 35])); // 134/533
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual(['new_word exercises take 134s of 533s (25%); keep them at most 25% (practice over vocab)']);
  });

  it('still only warns at exactly 35%', () => {
    const r = rules((l) => setNewWordTime(l, 390, [120, 50, 40])); // 210/600
    expect(r.errors.filter((e) => share.test(e))).toEqual([]);
    expect(r.warnings).toEqual(expect.arrayContaining([expect.stringMatching(/^new_word exercises take 210s of 600s \(35%\)/)]));
  });

  it('is an error above 35%', () => {
    const r = rules((l) => setNewWordTime(l, 400, [120, 60, 40])); // 220/620
    expect(r.errors).toEqual(expect.arrayContaining([expect.stringMatching(/^new_word exercises take 220s of 620s \(35%\).*above 35% is an error$/)]));
    expect(r.warnings.filter((w) => share.test(w))).toEqual([]);
  });

  it('exports the limits', () => {
    expect(LESSON_LIMITS.maxNewWordShare).toBe(0.25);
    expect(LESSON_LIMITS.maxNewWordShareHard).toBe(0.35);
  });
});

describe('dialogue: schema', () => {
  const schemaOf = (mutate: (d: DialogueExercise) => void) =>
    validateLessonSchema(lesson((l) => mutate(addDialogue(l))));

  it('accepts a valid dialogue', () => {
    expect(schemaOf(() => {})).toEqual([]);
  });

  it('checks line counts, speakers and reply fields', () => {
    expect(schemaOf((d) => { d.lines = d.lines.slice(0, 2); })).toEqual([
      'sections[2].exercises[4] (e16).lines: must NOT have fewer than 3 items',
    ]);
    expect(schemaOf((d) => { d.lines = [...d.lines, ...d.lines, ...d.lines]; })).toEqual([
      'sections[2].exercises[4] (e16).lines: must NOT have more than 8 items',
    ]);
    expect(schemaOf((d) => { (d.lines[0] as unknown as Record<string, unknown>).speaker = 'me'; })).toEqual([
      'sections[2].exercises[4] (e16).lines[0].speaker: must be one of "them", "you"',
    ]);
    expect(schemaOf((d) => { delete (d.lines[1] as Partial<DialogueYourLine>).options; })).toEqual([
      'sections[2].exercises[4] (e16).lines[1]: missing field "options"',
    ]);
    expect(schemaOf((d) => { (d.lines[0] as unknown as Record<string, unknown>).options = ['네.']; })).toEqual([
      'sections[2].exercises[4] (e16).lines[0]: unknown field "options"',
    ]);
    expect(schemaOf((d) => { you(d).options = ['네.']; })).toEqual([
      'sections[2].exercises[4] (e16).lines[1].options: must NOT have fewer than 2 items',
    ]);
    expect(schemaOf((d) => { delete (d as Partial<DialogueExercise>).scenario; })).toEqual([
      'sections[2].exercises[4] (e16): missing field "scenario"',
    ]);
    expect(schemaOf((d) => { you(d).refs = ['word:50']; })).toEqual([
      expect.stringMatching(/^sections\[2\]\.exercises\[4\] \(e16\)\.lines\[1\]\.refs\[0\]: must match pattern/),
    ]);
  });
});

describe('dialogue: rules', () => {
  it('a valid dialogue adds no errors or warnings', () => {
    expect(withDialogue()).toEqual({ errors: [], warnings: [] });
  });

  type Case = [name: string, mutate: (d: DialogueExercise, l: Lesson) => void, error: RegExp];
  const cases: Case[] = [
    ['fewer than 3 lines', (d) => { d.lines = d.lines.slice(0, 2); }, /^e16 \(dialogue\): has 2 lines \(need 3–8\)$/],
    ['more than 8 lines', (d) => { d.lines = [...d.lines, ...d.lines, ...d.lines]; }, /^e16 \(dialogue\): has 9 lines/],
    ['no you line', (d) => { d.lines = d.lines.map((x) => ({ speaker: 'them', ko: x.ko, en: x.en })); }, /^e16 \(dialogue\): has no 'you' line/],
    ['one option', (d) => { you(d).options = [you(d).ko]; }, /lines\[1\]: has 1 options \(need 2–4\)$/],
    ['five options', (d) => { you(d).options.push('네, 저는 학생이세요.', '네, 저도 학생이에요.'); }, /lines\[1\]: has 5 options \(need 2–4\)$/],
    ['options differing only in spacing', (d) => { you(d).options[2] = '네, 저는 학생 이에요.'; }, /lines\[1\]: option "네, 저는 학생 이에요\." appears twice/],
    ['options differing only in punctuation', (d) => { you(d).options[2] = '네, 저는 학생이에요?'; }, /lines\[1\]: option "네, 저는 학생이에요\?" appears twice/],
    ['answer out of range', (d) => { you(d).answer = 3; }, /lines\[1\]: answer 3 is out of range \(0–2\)$/],
    ['answer is not ko', (d) => { you(d).answer = 1; }, /lines\[1\]: options\[1\] "네, 저는 학생예요\." must equal ko "네, 저는 학생이에요\."/],
    ['an option that is not a look-alike', (d) => { you(d).options[2] = '물 주세요.'; }, /lines\[1\]: options\[2\] "물 주세요\." is not a look-alike of the right reply "네, 저는 학생이에요\." \(jamo similarity 0\.\d\d, need ≥ 0\.4\)/],
    ['Latin in a them line', (d) => { d.lines[0]!.ko = 'haksaeng이에요?'; }, /lines\[0\]\.ko: "haksaeng이에요\?" is not clean Korean/],
    ['a slash in an option', (d) => { you(d).options[1] = '네/아니요'; }, /lines\[1\]\.options\[1\]: "네\/아니요" is not clean Korean/],
    ['Latin in the you line ko', (d) => { you(d).ko = 'ne, 저는 학생이에요.'; you(d).options[0] = you(d).ko; }, /lines\[1\]\.ko: "ne, 저는 학생이에요\." is not clean Korean/],
    ['romanization in a line en', (d) => { d.lines[2]!.en = "I'm a haksaeng too."; }, /lines\[2\]\.en: romanization is not allowed \(haksaeng\)/],
    ['romanization in the scenario', (d) => { d.scenario = 'You say annyeong to a classmate.'; }, /e16 \(dialogue\) scenario: romanization is not allowed \(annyeong\)/],
    ['a line ref missing from the exercise refs', (d) => { you(d).refs = ['word:w0013']; }, /lines\[1\]: ref "word:w0013" is not in the exercise's refs/],
    ['a line ref listed twice', (d) => { you(d).refs = ['word:w0050', 'word:w0050']; }, /lines\[1\]: ref "word:w0050" is listed twice/],
    ['a bad line ref', (d) => { you(d).refs = ['word:50']; }, /lines\[1\]\.refs\[0\]: "word:50" is not a valid ref/],
    ['skill not allowed', (d) => { (d as unknown as Record<string, unknown>).skill = 'writing'; }, /e16 \(dialogue\): skill "writing" is not allowed \(use speaking or reading\)/],
    ['hands_free true', (d) => { (d as unknown as Record<string, unknown>).hands_free = true; }, /e16 \(dialogue\): hands_free must be false/],
  ];

  it.each(cases)('%s', (_name, mutate, error) => {
    expect(withDialogue(mutate).errors).toEqual(expect.arrayContaining([expect.stringMatching(error)]));
  });

  it('accepts 2 options, a them line after a them line, and no line refs', () => {
    expect(
      withDialogue((d) => {
        you(d).options = [you(d).ko, '네, 저는 학생예요.'];
        delete you(d).refs;
        d.lines.push({ speaker: 'them', ko: '반가워요.', en: 'Nice to meet you.' });
      }),
    ).toEqual({ errors: [], warnings: [] });
  });

  it('accepts a myword ref on a line when the exercise lists it (case-insensitive uuid)', () => {
    const id = 'myword:0b6c1f9e-3c1a-4d2e-9f00-123456789abc';
    expect(withDialogue((d) => { d.refs.push(id); you(d).refs = [id.toUpperCase().replace('MYWORD', 'myword')]; }).errors).toEqual([]);
  });

  it('counts as the speaking exercise when its skill is speaking', () => {
    const removeSpeaking = (l: Lesson) => {
      for (const s of l.sections) s.exercises = s.exercises.filter((e) => e.skill !== 'speaking' || e.type === 'dialogue');
      ex(l, 'e01').est_seconds = 120; // keep the total above 480 s
    };
    const speaking = withDialogue((_d, l) => removeSpeaking(l)).errors;
    expect(speaking.filter((e) => /speaking exercise/.test(e))).toEqual([]);
    const reading = withDialogue((d, l) => { d.skill = 'reading'; removeSpeaking(l); }).errors;
    expect(reading).toEqual(expect.arrayContaining(['the lesson needs at least one speaking exercise']));
  });

  it('counts toward new-word coverage through its refs', () => {
    // w0013 alone: new_word (reading) + tile_build (reading) + match_pairs (reading) → only 1 skill.
    const keep = (l: Lesson) => {
      for (const e of all(l)) if (!['e05', 'e10', 'e11'].includes(e.id)) e.refs = e.refs.filter((r) => r !== 'word:w0013');
    };
    expect(errorsOf(keep)).toEqual(expect.arrayContaining([expect.stringMatching(/new word w0013: .* 1 skills/)]));
    // The speaking dialogue adds the second skill.
    expect(withDialogue((d, l) => { keep(l); d.refs.push('word:w0013'); }).errors).toEqual([]);
  });
});
