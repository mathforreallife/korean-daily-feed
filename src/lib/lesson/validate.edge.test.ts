// Adversarial edge cases for the lesson validator: exact boundaries, every
// Korean/English field, per-type tables, look-alike thresholds, normalisation
// of "distinct", and robustness against junk input.
import { describe, expect, it } from 'vitest';
// A small fixed lesson (the first example) so these cases keep exact numbers; the
// current example lesson has its own tests in scripts/validate-lesson.example.test.ts.
import example from './fixtures/basic-lesson.json' with { type: 'json' };
import type {
  ChooseFormExercise,
  Exercise,
  Lesson,
  ListenChooseExercise,
  ListenRepeatChainExercise,
  MatchPairsExercise,
  NewWordExercise,
  SpeakRepeatExercise,
  SpeakRespondExercise,
  TileBuildExercise,
  TranslateTypeExercise,
} from './types.ts';
import { ALLOWED_SKILLS, EXERCISE_TYPES, HANDS_FREE } from './types.ts';
import {
  stripPunctuation,
  validateLesson,
  validateLessonRules,
  validateLessonSchema,
  type LessonContext,
} from './validate.ts';
import { jamoSimilarity } from '../grading/similarity.ts';
import { addDialogue } from './fixtures/dialogue.ts';

const base = example as unknown as Lesson;
const UUID = '0b6c1f9e-3c1a-4d2e-9f00-123456789abc';

const all = (l: Lesson) => l.sections.flatMap((s) => s.exercises);
function ex<T extends Exercise>(l: Lesson, id: string): T {
  const found = all(l).find((e) => e.id === id);
  if (!found) throw new Error(`no exercise ${id}`);
  return found as T;
}
function section(l: Lesson, id: string) {
  const s = l.sections.find((x) => x.id === id);
  if (!s) throw new Error(`no section ${id}`);
  return s;
}
function force(obj: object, key: string, value: unknown) {
  (obj as Record<string, unknown>)[key] = value;
}
function lesson(mutate: (l: Lesson) => void = () => {}): Lesson {
  const l = structuredClone(base);
  mutate(l);
  return l;
}
const rules = (mutate: (l: Lesson) => void, ctx?: LessonContext) => validateLessonRules(lesson(mutate), ctx);
const errorsOf = (mutate: (l: Lesson) => void, ctx?: LessonContext) => rules(mutate, ctx).errors;
const total = (l: Lesson) => all(l).reduce((n, e) => n + e.est_seconds, 0);
/** Removes a ref from every exercise except the ones listed. */
function keepRefOnly(l: Lesson, ref: string, keep: string[]) {
  for (const e of all(l)) if (!keep.includes(e.id)) e.refs = e.refs.filter((r) => r !== ref);
}

describe('boundaries: time', () => {
  it('the example totals 505 s (so the cases below are exact)', () => {
    expect(total(base)).toBe(505);
  });

  it('accepts exactly 480 and 720 total seconds, rejects 479 and 721', () => {
    const at = (secs: number) => (l: Lesson) => {
      const delta = secs - total(l);
      // Spread the change over exercises that stay within 10–120.
      let left = delta;
      for (const e of all(l)) {
        if (left === 0) break;
        const step = left > 0 ? Math.min(left, 120 - e.est_seconds) : Math.max(left, 10 - e.est_seconds);
        e.est_seconds += step;
        left -= step;
      }
      // Keep writing at or under 20% so only the total is under test.
      ex(l, 'e12').est_seconds = Math.min(ex(l, 'e12').est_seconds, Math.floor(total(l) * 0.2));
      expect(total(l)).toBeLessThanOrEqual(secs);
    };
    const totalErr = /total est_seconds/;
    for (const secs of [480, 720]) {
      const l = lesson(at(secs));
      // Writing clamp may have lowered the total; top it up on a speaking exercise.
      ex(l, 'e03').est_seconds += secs - total(l);
      expect(total(l)).toBe(secs);
      expect(validateLessonRules(l).errors.filter((e) => totalErr.test(e))).toEqual([]);
    }
    expect(errorsOf((l) => { ex(l, 'e15').est_seconds = 24; })).toEqual(
      expect.arrayContaining([expect.stringMatching(/total est_seconds is 479 \(need 480–720\)/)]),
    );
    const over = lesson(at(720));
    ex(over, 'e03').est_seconds += 721 - total(over);
    expect(validateLessonRules(over).errors).toEqual(
      expect.arrayContaining([expect.stringMatching(/total est_seconds is 721/)]),
    );
  });

  it('accepts writing at exactly 20% and rejects one second more', () => {
    // 120 writing of 600 total = 20%.
    const exact = lesson((l) => { ex(l, 'e12').est_seconds = 120; ex(l, 'e15').est_seconds = 75; });
    expect(total(exact)).toBe(600);
    expect(validateLessonRules(exact).errors).toEqual([]);
    const over = lesson((l) => { ex(l, 'e12').est_seconds = 120; ex(l, 'e15').est_seconds = 74; });
    expect(validateLessonRules(over).errors).toEqual([expect.stringMatching(/writing takes 120s of 599s/)]);
  });

  it('counts writing by skill, across several writing exercises', () => {
    const errors = errorsOf((l) => {
      const second = { ...ex<TranslateTypeExercise>(l, 'e12'), id: 'e16', est_seconds: 70 };
      section(l, 's3').exercises.push(second);
    });
    // 50 + 70 = 120 of 575 → 20.9%.
    expect(errors).toEqual([expect.stringMatching(/writing takes 120s of 575s \(21%\)/)]);
  });

  it('accepts section minutes adding up to exactly 8 or 12, rejects 7.5 and 12.5', () => {
    const minutesErr = (m: number[]) =>
      errorsOf((l) => l.sections.forEach((s, i) => { s.minutes = m[i]!; })).filter((e) => /section minutes/.test(e));
    expect(minutesErr([2, 2, 2, 2])).toEqual([]);
    expect(minutesErr([3, 3, 3, 3])).toEqual([]);
    expect(minutesErr([1.5, 2, 2, 2])).toEqual(['section minutes add up to 7.5 (need 8–12)']);
    expect(minutesErr([3.5, 3, 3, 3])).toEqual(['section minutes add up to 12.5 (need 8–12)']);
  });

  it('accepts fractional minutes that add up to a whole number', () => {
    expect(errorsOf((l) => { section(l, 's1').minutes = 1.5; section(l, 's2').minutes = 3.5; })).toEqual([]);
  });

  it('warns for a section only beyond ±50% (exactly 50% is fine)', () => {
    const warn = (mutate: (l: Lesson) => void) => {
      const r = rules(mutate);
      expect(r.errors).toEqual([]);
      return r.warnings.filter((w) => w.startsWith('s1:'));
    };
    // s1 plans 2 min = 120 s; 60 and 180 are exactly ±50%.
    expect(warn((l) => { ex(l, 'e01').est_seconds = 10; })).toEqual([]); // 60 s
    expect(warn((l) => { ex(l, 'e01').est_seconds = 10; ex(l, 'e02').est_seconds = 24; })).toEqual([
      expect.stringMatching(/^s1: exercises take 59s/),
    ]);
    expect(warn((l) => { ex(l, 'e01').est_seconds = 100; ex(l, 'e02').est_seconds = 55; })).toEqual([]); // 180 s
    expect(warn((l) => { ex(l, 'e01').est_seconds = 100; ex(l, 'e02').est_seconds = 56; })).toEqual([
      expect.stringMatching(/^s1: exercises take 181s/),
    ]);
  });

  it('accepts est_seconds 10 and 120 and rejects 9, 121 and fractions (rules and schema)', () => {
    const secErr = (v: number) => errorsOf((l) => { ex(l, 'e03').est_seconds = v; ex(l, 'e15').est_seconds = 50 + (25 - v); })
      .filter((e) => /e03 .*est_seconds/.test(e));
    expect(secErr(10)).toEqual([]);
    expect(secErr(9)).toHaveLength(1);
    expect(secErr(12.5)).toHaveLength(1);
    expect(errorsOf((l) => { ex(l, 'e03').est_seconds = 120; ex(l, 'e15').est_seconds = 10; }).filter((e) => /est_seconds \d/.test(e))).toEqual([]);
    expect(errorsOf((l) => { ex(l, 'e03').est_seconds = 121; ex(l, 'e15').est_seconds = 10; }))
      .toEqual(expect.arrayContaining([expect.stringMatching(/e03 \(speak_repeat\): est_seconds 121/)]));
    for (const v of [9, 121, 12.5]) {
      const l = lesson((x) => { ex(x, 'e03').est_seconds = v; });
      expect(validateLessonSchema(l)).toEqual([expect.stringMatching(/^sections\[0\]\.exercises\[2\] \(e03\)\.est_seconds: /)]);
    }
  });
});

describe('boundaries: look-alike distractor tiles (jamo similarity ≥ 0.4)', () => {
  it('uses the threshold exactly: 0.4 passes, just below fails', () => {
    expect(jamoSimilarity('저녁', '저도')).toBeCloseTo(0.4, 10);
    expect(Math.max(...['안녕하세요', '저도', '학생이에요'].map((a) => jamoSimilarity('학교', a)))).toBeLessThan(0.4);
    expect(errorsOf((l) => { ex<TileBuildExercise>(l, 'e09').distractor_tiles = ['저녁', '저는']; })).toEqual([]);
    expect(errorsOf((l) => { ex<TileBuildExercise>(l, 'e09').distractor_tiles = ['학교', '저는']; })).toEqual([
      expect.stringMatching(/distractor tile "학교" is not a look-alike .*best jamo similarity 0\.33/),
    ]);
  });

  it('compares with the best answer tile, not only the one in the same position', () => {
    // 학생예요 is close to the last answer tile only.
    expect(errorsOf((l) => { ex<TileBuildExercise>(l, 'e09').distractor_tiles = ['학생예요', '안녕히']; })).toEqual([]);
  });

  it('flags every bad distractor, not just the first', () => {
    const errors = errorsOf((l) => { ex<TileBuildExercise>(l, 'e09').distractor_tiles = ['사과', '노래']; });
    expect(errors).toEqual([
      expect.stringMatching(/"사과" is not a look-alike/),
      expect.stringMatching(/"노래" is not a look-alike/),
    ]);
  });

  it('does not apply the jamo rule to ko_to_en (English) tiles', () => {
    expect(errorsOf((l) => { ex<TileBuildExercise>(l, 'e10').distractor_tiles = ['banana', 'zebra']; })).toEqual([]);
  });
});

describe('every Korean field must be clean Korean', () => {
  const LATIN = 'hakseng';
  type Field = [label: RegExp, mutate: (l: Lesson) => void];
  const fields: Field[] = [
    [/e04 \(new_word\) word\.ko/, (l) => { const e = ex<NewWordExercise>(l, 'e04'); e.word.ko = `학생${LATIN}`; }],
    [/e04 \(new_word\) sentence\.ko/, (l) => { ex<NewWordExercise>(l, 'e04').sentence.ko = `저는 학생이에요 ${LATIN}.`; }],
    [/e07 \(listen_choose\) audio_ko/, (l) => { const e = ex<ListenChooseExercise>(l, 'e07'); e.audio_ko = `학생 ${LATIN}`; e.options[0]!.ko = e.audio_ko; }],
    [/e07 \(listen_choose\) options\[2\]\.ko/, (l) => { ex<ListenChooseExercise>(l, 'e07').options[2]!.ko = `학원 ${LATIN}`; }],
    [/e09 \(tile_build\) answer_tiles\[1\]/, (l) => { const e = ex<TileBuildExercise>(l, 'e09'); e.answer_tiles[1] = `저도${LATIN}`; e.answer_text = `안녕하세요, 저도${LATIN} 학생이에요.`; }],
    [/e09 \(tile_build\) distractor_tiles\[2\]/, (l) => { ex<TileBuildExercise>(l, 'e09').distractor_tiles[2] = `학생${LATIN}`; }],
    [/e09 \(tile_build\) answer_text/, (l) => { ex<TileBuildExercise>(l, 'e09').answer_text = '안녕하세요, 저도 학생이에요 :)'; }],
    [/e10 \(tile_build\) prompt/, (l) => { ex<TileBuildExercise>(l, 'e10').prompt = `${LATIN}이에요?`; }],
    [/e02 \(choose_form\) sentence_ko/, (l) => { ex<ChooseFormExercise>(l, 'e02').sentence_ko = `안녕히 ___ (${LATIN}).`; }],
    [/e02 \(choose_form\) options\[1\]/, (l) => { ex<ChooseFormExercise>(l, 'e02').options[1] = `가세요${LATIN}`; }],
    [/e01 \(match_pairs\) pairs\[3\]\.ko/, (l) => { ex<MatchPairsExercise>(l, 'e01').pairs[3]!.ko = '안녕하세요/안녕'; }],
    [/e12 \(translate_type\) answer_ko/, (l) => { ex<TranslateTypeExercise>(l, 'e12').answer_ko = '회사원이에요? (polite)'; }],
    [/e12 \(translate_type\) accepted_ko\[0\]/, (l) => { ex<TranslateTypeExercise>(l, 'e12').accepted_ko = [`회사원 ${LATIN}?`]; }],
    [/e13 \(speak_repeat\) ko/, (l) => { ex<SpeakRepeatExercise>(l, 'e13').ko = '저는 학생이에요 #'; }],
    [/e14 \(speak_respond\) prompt_ko/, (l) => { ex<SpeakRespondExercise>(l, 'e14').prompt_ko = '선생님이에요? [teacher]'; }],
    [/e14 \(speak_respond\) expected_ko\[1\]/, (l) => { ex<SpeakRespondExercise>(l, 'e14').expected_ko[1] = '아니요, 저는 회사원이에요 😀'; }],
    [/e14 \(speak_respond\) model_answer_ko/, (l) => { const e = ex<SpeakRespondExercise>(l, 'e14'); e.model_answer_ko = `아니요 ${LATIN}`; e.expected_ko.push(e.model_answer_ko); }],
    [/e15 \(listen_repeat_chain\) steps\[2\]\.ko/, (l) => { ex<ListenRepeatChainExercise>(l, 'e15').steps[2]!.ko = '저는 회사원이에요 *'; }],
  ];
  it.each(fields)('%s', (label, mutate) => {
    const errors = errorsOf(mutate);
    expect(errors).toEqual(expect.arrayContaining([expect.stringMatching(new RegExp(`${label.source}: ".*" is not clean Korean`))]));
  });

  it('a Korean field with no Hangul at all (digits and punctuation only) fails', () => {
    expect(errorsOf((l) => { ex<SpeakRepeatExercise>(l, 'e13').ko = '123.'; })).toEqual(
      expect.arrayContaining([expect.stringMatching(/e13 \(speak_repeat\) ko: "123\." is not clean Korean/)]),
    );
  });

  it('a choose_form sentence may have the blank anywhere', () => {
    expect(errorsOf((l) => { ex<ChooseFormExercise>(l, 'e02').sentence_ko = '___ 계세요.'; })).toEqual([]);
    expect(errorsOf((l) => { ex<ChooseFormExercise>(l, 'e08').sentence_ko = '저는 회사원___'; })).toEqual([]);
  });
});

describe('every English field is checked for romanization', () => {
  const ROM = 'annyeong';
  type Field = [label: RegExp, mutate: (l: Lesson) => void];
  const fields: Field[] = [
    [/^title/, (l) => { l.title += ` ${ROM}`; }],
    [/^summary/, (l) => { l.summary += ` ${ROM}`; }],
    [/^s3\.title/, (l) => { section(l, 's3').title += ` ${ROM}`; }],
    [/e01 \(match_pairs\) instruction/, (l) => { ex(l, 'e01').instruction = `Match ${ROM}.`; }],
    [/e05 \(new_word\) tip/, (l) => { ex(l, 'e05').tip += ` ${ROM}`; }],
    [/e05 \(new_word\) formal_tip/, (l) => { ex(l, 'e05').formal_tip = `Formal way: 선생님입니까? (${ROM})`; }],
    [/e04 \(new_word\) word\.en/, (l) => { ex<NewWordExercise>(l, 'e04').word.en = `student (${ROM})`; }],
    [/e04 \(new_word\) sentence\.en/, (l) => { ex<NewWordExercise>(l, 'e04').sentence.en += ` ${ROM}`; }],
    [/e07 \(listen_choose\) options\[1\]\.en/, (l) => { ex<ListenChooseExercise>(l, 'e07').options[1]!.en += ` ${ROM}`; }],
    [/e09 \(tile_build\) prompt/, (l) => { ex<TileBuildExercise>(l, 'e09').prompt = `${ROM}, I am a student too.`; }],
    [/e10 \(tile_build\) answer_tiles\[3\]/, (l) => { const e = ex<TileBuildExercise>(l, 'e10'); e.answer_tiles[3] = 'seonsaengnim'; e.answer_text = 'Are you a seonsaengnim?'; }],
    [/e10 \(tile_build\) answer_text/, (l) => { ex<TileBuildExercise>(l, 'e10').answer_text = 'Are you a teacher, seonsaengnim?'; }],
    [/e10 \(tile_build\) distractor_tiles\[0\]/, (l) => { ex<TileBuildExercise>(l, 'e10').distractor_tiles[0] = 'haksaeng'; }],
    [/e08 \(choose_form\) sentence_en/, (l) => { ex<ChooseFormExercise>(l, 'e08').sentence_en += ` ${ROM}`; }],
    [/e08 \(choose_form\) explanation/, (l) => { ex<ChooseFormExercise>(l, 'e08').explanation += ` ${ROM}`; }],
    [/e11 \(match_pairs\) pairs\[0\]\.en/, (l) => { ex<MatchPairsExercise>(l, 'e11').pairs[0]!.en = 'haksaeng'; }],
    [/e12 \(translate_type\) prompt_en/, (l) => { ex<TranslateTypeExercise>(l, 'e12').prompt_en += ` ${ROM}`; }],
    [/e12 \(translate_type\) hint/, (l) => { ex<TranslateTypeExercise>(l, 'e12').hint += ` ${ROM}`; }],
    [/e13 \(speak_repeat\) en/, (l) => { ex<SpeakRepeatExercise>(l, 'e13').en += ` ${ROM}`; }],
    [/e14 \(speak_respond\) prompt_en/, (l) => { ex<SpeakRespondExercise>(l, 'e14').prompt_en += ` ${ROM}`; }],
    [/e15 \(listen_repeat_chain\) steps\[1\]\.en/, (l) => { ex<ListenRepeatChainExercise>(l, 'e15').steps[1]!.en += ` ${ROM}`; }],
  ];
  it.each(fields)('%s', (label, mutate) => {
    expect(errorsOf(mutate)).toEqual(
      expect.arrayContaining([expect.stringMatching(new RegExp(`${label.source}: romanization is not allowed`))]),
    );
  });

  it('allows Hangul inside English tips and explanations', () => {
    expect(errorsOf((l) => {
      ex(l, 'e01').tip = '네 and 아니요 are the first words to learn.';
      ex<ChooseFormExercise>(l, 'e08').explanation = 'Use 이에요 after a consonant and 예요 after a vowel.';
    })).toEqual([]);
  });
});

describe('formal_tip prefix', () => {
  it.each([
    ['formal way: 저는 학생입니다.'],
    ['Formal Way: 저는 학생입니다.'],
    [' Formal way: 저는 학생입니다.'],
    ['Formal way:저는 학생입니다.'],
    ['Formal way - 저는 학생입니다.'],
  ])('rejects %j', (tip) => {
    expect(errorsOf((l) => { ex(l, 'e04').formal_tip = tip; })).toEqual([
      'e04 (new_word): formal_tip must start with "Formal way: "',
    ]);
    expect(validateLessonSchema(lesson((l) => { ex(l, 'e04').formal_tip = tip; }))).toEqual([
      expect.stringMatching(/\(e04\)\.formal_tip: must match pattern/),
    ]);
  });

  it('rejects a prefix with only spaces after it', () => {
    expect(errorsOf((l) => { ex(l, 'e04').formal_tip = 'Formal way:    '; })).toEqual([
      expect.stringMatching(/formal_tip has nothing after/),
    ]);
  });

  it('is allowed on any exercise type', () => {
    expect(errorsOf((l) => { ex(l, 'e13').formal_tip = 'Formal way: 저는 학생입니다.'; })).toEqual([]);
  });
});

describe('dates, ids and refs', () => {
  it.each(['2026-11-31', '2026-00-10', '2026-02-29', '2026-13-01'])('rejects for_date %s', (d) => {
    expect(errorsOf((l) => { l.for_date = d; l.id = `${d}-sample`; })).toEqual(
      expect.arrayContaining([expect.stringMatching(new RegExp(`for_date "${d}" is not a valid`))]),
    );
  });

  it('accepts a leap day', () => {
    expect(errorsOf((l) => { l.for_date = '2028-02-29'; l.id = '2028-02-29-sample'; })).toEqual([]);
  });

  it('rejects an id for another date, even one day off', () => {
    expect(errorsOf((l) => { l.id = '2026-11-22-sample'; })).toEqual([
      'id "2026-11-22-sample" must start with for_date "2026-11-23"',
    ]);
  });

  it.each([
    ['Word:w0050'],
    ['word:w0050 '],
    ['word:w031'],
    ['grammar:g0003'],
    ['grammar:003'],
    ['jamo:j1'],
    ['jamo:j001'],
    ['w0050'],
    ['myword:0b6c1f9e-3c1a-4d2e-9f00'],
    ['myword:0b6c1f9e3c1a4d2e9f00123456789abc'],
    ['word:w٠٠٣١'], // Arabic-Indic digits
  ])('rejects the ref %j (rules and schema)', (ref) => {
    expect(errorsOf((l) => { ex(l, 'e01').refs[0] = ref; })).toEqual(
      expect.arrayContaining([expect.stringMatching(/e01 \(match_pairs\) refs\[0\]: /)]),
    );
    expect(validateLessonSchema(lesson((l) => { ex(l, 'e01').refs[0] = ref; }))).toEqual([
      expect.stringMatching(/^sections\[0\]\.exercises\[0\] \(e01\)\.refs\[0\]: must match pattern/),
    ]);
  });

  it('accepts every valid ref kind', () => {
    expect(errorsOf((l) => { ex(l, 'e01').refs.push('jamo:j01', 'grammar:g001', `myword:${UUID}`, `myword:${UUID.toUpperCase().replace('0B', '1B')}`); })).toEqual([]);
  });

  it('treats the same myword uuid in different case as one ref', () => {
    expect(errorsOf((l) => { ex(l, 'e01').refs.push(`myword:${UUID}`, `myword:${UUID.toUpperCase()}`); })).toEqual([
      expect.stringMatching(/e01 \(match_pairs\): ref "myword:0B6C1F9E.*" is listed twice/),
    ]);
  });

  it('checks section and exercise ids across sections', () => {
    const errors = errorsOf((l) => { ex(l, 'e15').id = 'e01'; section(l, 's4').id = 's2'; });
    expect(errors).toEqual(expect.arrayContaining(['section id "s2" is used twice', 'exercise id "e01" is used twice']));
  });
});

describe('skill and hands_free per type (every type)', () => {
  const sample: Record<string, string> = {
    new_word: 'e04', listen_choose: 'e07', tile_build: 'e09', choose_form: 'e08', match_pairs: 'e01',
    translate_type: 'e12', speak_repeat: 'e13', speak_respond: 'e14', listen_repeat_chain: 'e15',
    dialogue: 'e16', // added by addDialogue (the fixture has none)
  };
  const skills = ['reading', 'listening', 'writing', 'speaking', 'grammar'] as const;

  it.each(EXERCISE_TYPES)('%s', (type) => {
    const id = sample[type]!;
    const prep = (l: Lesson) => { if (type === 'dialogue') addDialogue(l); };
    for (const skill of skills) {
      const errors = errorsOf((l) => { prep(l); force(ex(l, id), 'skill', skill); })
        .filter((e) => e.startsWith(`${id} (${type}): skill`));
      if (ALLOWED_SKILLS[type].includes(skill)) expect(errors).toEqual([]);
      else expect(errors).toEqual([expect.stringMatching(/is not allowed/)]);
    }
    const flipped = errorsOf((l) => { prep(l); force(ex(l, id), 'hands_free', !HANDS_FREE[type]); });
    expect(flipped).toEqual([`${id} (${type}): hands_free must be ${HANDS_FREE[type]}`]);
    // The schema enforces the same tables.
    expect(validateLessonSchema(lesson((l) => { prep(l); force(ex(l, id), 'hands_free', !HANDS_FREE[type]); }))).toHaveLength(1);
  });

  it('a "constructor" or "toString" type does not crash the rules', () => {
    for (const type of ['constructor', 'toString', '__proto__']) {
      expect(() => rules((l) => { force(ex(l, 'e13'), 'type', type); })).not.toThrow();
    }
  });
});

describe('speaking and practice requirements', () => {
  const onlyChain = (l: Lesson) => {
    section(l, 's1').exercises = section(l, 's1').exercises.filter((e) => e.id !== 'e03');
    section(l, 's4').exercises = [ex(l, 'e15')];
  };

  it('a listen_repeat_chain with skill speaking counts as speaking', () => {
    expect(errorsOf(onlyChain).filter((e) => /speaking exercise/.test(e))).toEqual([]);
  });

  it('a listen_repeat_chain with skill listening does not', () => {
    const errors = errorsOf((l) => { onlyChain(l); force(ex(l, 'e15'), 'skill', 'listening'); });
    expect(errors).toEqual(expect.arrayContaining(['the lesson needs at least one speaking exercise']));
  });

  it('tile_build alone or translate_type alone satisfies the practice rule', () => {
    const practiceErr = /tile_build or translate_type/;
    expect(errorsOf((l) => { section(l, 's3').exercises = section(l, 's3').exercises.filter((e) => e.type !== 'translate_type'); })
      .filter((e) => practiceErr.test(e))).toEqual([]);
    expect(errorsOf((l) => { section(l, 's3').exercises = section(l, 's3').exercises.filter((e) => e.type !== 'tile_build'); })
      .filter((e) => practiceErr.test(e))).toEqual([]);
  });
});

describe('new words: coverage boundaries and targets', () => {
  it('passes with exactly 4 exercises, 3 types, 2 skills', () => {
    // w0013: e05 new_word (reading), e10 tile_build (reading), e11 match_pairs (reading), e14 speak_respond (speaking).
    expect(errorsOf((l) => keepRefOnly(l, 'word:w0013', ['e05', 'e10', 'e11', 'e14']))).toEqual([]);
  });

  it('fails with 3 exercises even when they cover 3 types and 2 skills', () => {
    expect(errorsOf((l) => keepRefOnly(l, 'word:w0013', ['e05', 'e10', 'e14']))).toEqual([
      expect.stringMatching(/new word w0013: used in 3 exercises, 3 types, 2 skills \(need ≥4 exercises/),
    ]);
  });

  it('fails with 4 exercises but only 2 types', () => {
    const errors = errorsOf((l) => {
      keepRefOnly(l, 'word:w0013', ['e05', 'e10']);
      ex(l, 'e09').refs.push('word:w0013');
      ex(l, 'e04').refs.push('word:w0013');
    });
    expect(errors).toEqual([expect.stringMatching(/new word w0013: used in 4 exercises, 2 types, 1 skills/)]);
  });

  it('fails with 3 types but only 1 skill', () => {
    const errors = errorsOf((l) => {
      keepRefOnly(l, 'word:w0013', ['e05', 'e10', 'e11']);
      ex(l, 'e09').refs.push('word:w0013');
    });
    expect(errors).toEqual([expect.stringMatching(/new word w0013: used in 4 exercises, 3 types, 1 skills/)]);
  });

  it('fails with 2 exercises even when they cover 2 types and 2 skills', () => {
    expect(errorsOf((l) => keepRefOnly(l, 'word:w0013', ['e05', 'e14']))).toEqual([
      expect.stringMatching(/new word w0013: used in 2 exercises, 2 types, 2 skills/),
    ]);
  });

  it('does not count review_refs or the word appearing only in text', () => {
    expect(errorsOf((l) => {
      keepRefOnly(l, 'word:w0013', ['e05', 'e10']);
      l.review_refs.push('word:w0013');
    })).toEqual([expect.stringMatching(/new word w0013: used in 2 exercises/)]);
  });

  /** A review-only lesson: the three new words become review items. */
  const noNewWords = (l: Lesson) => {
    l.kind = 'catch_up';
    l.id = '2026-11-23-catch_up';
    l.new_word_ids = [];
    section(l, 's2').exercises = section(l, 's2').exercises.map((e) =>
      e.type === 'new_word'
        ? ({ id: e.id, type: 'speak_repeat', skill: 'speaking', refs: e.refs, est_seconds: e.est_seconds, hands_free: true, ko: e.sentence.ko, en: e.sentence.en } satisfies SpeakRepeatExercise)
        : e,
    );
  };

  it('accepts a catch-up lesson with 0 new words, also when the target is 0', () => {
    expect(rules(noNewWords)).toEqual({ errors: [], warnings: [] });
    expect(rules(noNewWords, { newWordTarget: 0 })).toEqual({ errors: [], warnings: [] });
  });

  it('rejects 0 new words when the context asks for some, and 3 when it asks for 0', () => {
    expect(errorsOf(noNewWords, { newWordTarget: 2 })).toEqual([
      'new_word_ids: 0 new words, but the context asks for exactly 2',
    ]);
    expect(errorsOf(() => {}, { newWordTarget: 0 })).toEqual([
      'new_word_ids: 3 new words, but the context asks for exactly 0',
    ]);
  });

  it('rejects a new_word exercise for a word that is not new', () => {
    expect(errorsOf((l) => { l.new_word_ids = ['w0050', 'w0013']; keepRefOnly(l, 'word:w0014', []); ex(l, 'e06').refs.push('word:w0014'); })).toEqual(
      expect.arrayContaining([expect.stringMatching(/e06 \(new_word\): word\.id "w0014" is not in new_word_ids/)]),
    );
  });

  it('matches the word bank exactly (word.ko vs hangul)', () => {
    const words = new Map([
      ['w0050', { hangul: '학생', english: 'student' }],
      ['w0013', { hangul: '선생님', english: 'teacher' }],
      ['w0014', { hangul: '회사 원', english: 'office worker' }],
    ]);
    expect(errorsOf(() => {}, { words })).toEqual(
      expect.arrayContaining([expect.stringMatching(/e06 \(new_word\): word\.ko "회사원" does not match the word bank's "회사 원"/)]),
    );
  });

  it('a myword new word may use upper-case hex in one place and lower-case in another', () => {
    const upper = UUID.toUpperCase();
    const r = rules(
      (l) => {
        l.new_word_ids[2] = `myword:${upper}`;
        for (const e of all(l)) e.refs = e.refs.map((x) => (x === 'word:w0014' ? `myword:${UUID}` : x));
        ex<NewWordExercise>(l, 'e06').word.id = `myword:${upper}`;
      },
      { myWordIds: new Set([UUID]) },
    );
    expect(r).toEqual({ errors: [], warnings: [] });
  });

  it('a myword new word not listed in the context fails', () => {
    expect(errorsOf(
      (l) => {
        l.new_word_ids[2] = `myword:${UUID}`;
        for (const e of all(l)) e.refs = e.refs.map((x) => (x === 'word:w0014' ? `myword:${UUID}` : x));
        ex<NewWordExercise>(l, 'e06').word.id = `myword:${UUID}`;
      },
      { myWordIds: new Set() },
    )).toEqual(expect.arrayContaining([expect.stringMatching(/new_word_ids\[2\]: myword:.* is not listed in the context/)]));
  });

  it('accepts a dictionary-form verb whose sentence conjugates it', () => {
    for (const [word, sentence] of [['가다', '학교에 가요.'], ['마시다', '물을 마셔요.'], ['공부하다', '한국어를 공부해요.'], ['모르다', '저는 몰라요.']] as const) {
      expect(errorsOf((l) => { const e = ex<NewWordExercise>(l, 'e04'); e.word.ko = word; e.sentence.ko = sentence; })).toEqual([]);
    }
  });
});

describe('tile_build: tiles, punctuation and the answer text', () => {
  it.each(['저도?', '저도…', '“저도”', '저도~', '저도.', '(저도)'])('rejects punctuation on the tile %j', (tile) => {
    expect(errorsOf((l) => { ex<TileBuildExercise>(l, 'e09').distractor_tiles[1] = tile; })).toEqual(
      expect.arrayContaining([expect.stringMatching(/distractor_tiles\[1\] ".*" has punctuation/)]),
    );
  });

  it('normalises spaces and punctuation in answer_text', () => {
    expect(errorsOf((l) => { ex<TileBuildExercise>(l, 'e09').answer_text = '  안녕하세요 ,   저도 학생이에요 !  '; })).toEqual([]);
  });

  it('a missing space in answer_text is a mismatch', () => {
    expect(errorsOf((l) => { ex<TileBuildExercise>(l, 'e09').answer_text = '안녕하세요,저도 학생이에요.'; })).toEqual([
      expect.stringMatching(/answer_tiles join to "안녕하세요 저도 학생이에요" but answer_text without punctuation is "안녕하세요저도 학생이에요"/),
    ]);
  });

  it('English answer text is compared case-sensitively', () => {
    expect(errorsOf((l) => { ex<TileBuildExercise>(l, 'e10').answer_text = 'are you a teacher?'; })).toEqual([
      expect.stringMatching(/answer_tiles join to/),
    ]);
  });

  it('allows numbers with separators on tiles (3,000원, 3.5, 3:30)', () => {
    expect(stripPunctuation('3,000원이에요.')).toBe('3,000원이에요');
    expect(stripPunctuation('It is 3.5 meters.')).toBe('It is 3.5 meters');
    expect(stripPunctuation('At 3:30, yes.')).toBe('At 3:30 yes');
    expect(stripPunctuation('1, 2, 3.')).toBe('1 2 3');
    expect(errorsOf((l) => {
      const e = ex<TileBuildExercise>(l, 'e09');
      e.prompt = 'Yes, it is 3,000 won.';
      e.answer_tiles = ['네', '3,000원이에요'];
      e.distractor_tiles = ['내', '3,000원예요'];
      e.answer_text = '네, 3,000원이에요.';
    })).toEqual([]);
    expect(errorsOf((l) => {
      const e = ex<TileBuildExercise>(l, 'e10');
      e.prompt = '3.5미터예요.';
      e.answer_tiles = ['It', 'is', '3.5', 'meters'];
      e.distractor_tiles = ['are', 'meter'];
      e.answer_text = 'It is 3.5 meters.';
    })).toEqual([]);
  });

  it('a duplicate across answer and distractor tiles, and within answers, are both caught', () => {
    const errors = errorsOf((l) => {
      const e = ex<TileBuildExercise>(l, 'e10');
      e.answer_tiles = ['a', 'teacher', 'a', 'teacher'];
      e.answer_text = 'a teacher a teacher';
      e.distractor_tiles = ['teacher', 'an'];
    });
    expect(errors).toEqual(expect.arrayContaining([
      expect.stringMatching(/answer tile "a" appears twice/),
      expect.stringMatching(/answer tile "teacher" appears twice/),
      expect.stringMatching(/distractor tile "teacher" is also an answer tile/),
    ]));
  });

  it('enforces 2–7 answer tiles and 2–4 distractors at the edges', () => {
    const counts = (answers: number, distractors: number) => errorsOf((l) => {
      const e = ex<TileBuildExercise>(l, 'e10');
      e.answer_tiles = ['I', 'am', 'a', 'very', 'good', 'new', 'student', 'today'].slice(0, answers);
      e.answer_text = `${e.answer_tiles.join(' ')}.`;
      e.distractor_tiles = ['an', 'is', 'are', 'was', 'were'].slice(0, distractors);
    }).filter((x) => /tiles \(need/.test(x));
    expect(counts(2, 2)).toEqual([]);
    expect(counts(7, 4)).toEqual([]);
    expect(counts(8, 4)).toEqual([expect.stringMatching(/has 8 answer tiles/)]);
    expect(counts(7, 1)).toEqual([expect.stringMatching(/has 1 distractor tiles/)]);
  });
});

describe('"distinct" means distinct to the learner', () => {
  it('listen_choose: Korean options differing only in spacing are duplicates', () => {
    expect(errorsOf((l) => { ex<ListenChooseExercise>(l, 'e07').options[1]!.ko = '학생 이에요.'; })).toEqual(
      expect.arrayContaining([expect.stringMatching(/option ko "학생 이에요\." appears twice/)]),
    );
  });

  it('listen_choose: English options differing only in case or punctuation are duplicates', () => {
    expect(errorsOf((l) => { ex<ListenChooseExercise>(l, 'e07').options[1]!.en = "i'm a student"; })).toEqual([
      expect.stringMatching(/option en "i'm a student" appears twice/),
    ]);
  });

  it('match_pairs: "yes" and "Yes!" are the same meaning', () => {
    expect(errorsOf((l) => { ex<MatchPairsExercise>(l, 'e01').pairs[1]!.en = 'Yes!'; })).toEqual([
      'e01 (match_pairs): pair en "Yes!" appears twice',
    ]);
  });

  it('choose_form: options differing only in spacing are duplicates', () => {
    expect(errorsOf((l) => { ex<ChooseFormExercise>(l, 'e02').options[2] = '계 세요'; })).toEqual(
      expect.arrayContaining([expect.stringMatching(/option "계 세요" appears twice/)]),
    );
  });

  it('a wrong listen_choose option that is the audio again is caught', () => {
    expect(errorsOf((l) => { ex<ListenChooseExercise>(l, 'e07').options[2] = { ko: '학생이에요.', en: 'I am a pupil.' }; })).toEqual([
      expect.stringMatching(/option ko "학생이에요\." appears twice/),
    ]);
  });

  it('translate_type / speak_respond: answers the grader treats as equal are flagged as repeats', () => {
    const r = rules((l) => {
      ex<TranslateTypeExercise>(l, 'e12').accepted_ko = ['회사원이에요'];
      ex<SpeakRespondExercise>(l, 'e14').expected_ko.push('아니요 저는 회사원이에요');
    });
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([
      expect.stringMatching(/accepted_ko repeats answer_ko/),
      expect.stringMatching(/expected_ko "아니요 저는 회사원이에요" appears twice/),
    ]);
  });
});

describe('listen_choose and choose_form answers', () => {
  it.each([-1, 1.5, 3, Number.NaN])('listen_choose rejects answer %s (rules)', (answer) => {
    expect(errorsOf((l) => { ex<ListenChooseExercise>(l, 'e07').answer = answer; })).toEqual(
      expect.arrayContaining([expect.stringMatching(/e07 \(listen_choose\): answer .* is out of range/)]),
    );
  });

  it.each([-1, 1.5, 3])('choose_form rejects answer %s (rules)', (answer) => {
    expect(errorsOf((l) => { ex<ChooseFormExercise>(l, 'e08').answer = answer; })).toEqual([
      expect.stringMatching(/e08 \(choose_form\): answer .* is out of range \(0–2\)/),
    ]);
  });

  it('listen_choose accepts the answer at the last of 4 options', () => {
    expect(errorsOf((l) => {
      const e = ex<ListenChooseExercise>(l, 'e07');
      e.options.push(e.options.shift()!);
      e.options.splice(2, 0, { ko: '학년이에요.', en: "It's my school year." });
      e.answer = 3;
    })).toEqual([]);
  });

  it('listen_choose: the answer must equal audio_ko exactly (punctuation counts)', () => {
    expect(errorsOf((l) => { ex<ListenChooseExercise>(l, 'e07').options[0]!.ko = '학생이에요'; })).toEqual([
      expect.stringMatching(/options\[0\]\.ko "학생이에요" must equal audio_ko "학생이에요\."/),
    ]);
  });

  it.each(['__', '____', '저는 ___ 회사원___.', '저는 회사원 _ _ _.'])('choose_form rejects the blank in %j', (s) => {
    expect(errorsOf((l) => { ex<ChooseFormExercise>(l, 'e08').sentence_ko = s; })).toEqual(
      expect.arrayContaining(['e08 (choose_form): sentence_ko must have exactly one ___ blank']),
    );
  });

  it('choose_form accepts 2 and 4 options, rejects 1 and 5', () => {
    const optErr = (opts: string[]) => errorsOf((l) => { const e = ex<ChooseFormExercise>(l, 'e08'); e.options = opts; e.answer = 0; })
      .filter((x) => /options \(need/.test(x));
    expect(optErr(['이에요', '예요'])).toEqual([]);
    expect(optErr(['이에요', '예요', '에요', '이요'])).toEqual([]);
    expect(optErr(['이에요'])).toEqual([expect.stringMatching(/has 1 options \(need 2–4\)/)]);
    expect(optErr(['이에요', '예요', '에요', '이요', '여요'])).toEqual([expect.stringMatching(/has 5 options/)]);
  });

  it('match_pairs accepts 5 pairs', () => {
    expect(errorsOf((l) => { ex<MatchPairsExercise>(l, 'e01').pairs.push({ ko: '물', en: 'water' }); })).toEqual([]);
  });

  it('listen_repeat_chain accepts 2 and 6 steps, rejects 7', () => {
    const steps = (n: number) => errorsOf((l) => {
      const e = ex<ListenRepeatChainExercise>(l, 'e15');
      e.steps = Array.from({ length: n }, (_, i) => ({ ko: `학생${'이'.repeat(i)}`, en: `student ${i}` }));
    }).filter((x) => /steps \(need/.test(x));
    expect(steps(2)).toEqual([]);
    expect(steps(6)).toEqual([]);
    expect(steps(7)).toEqual([expect.stringMatching(/has 7 steps \(need 2–6\)/)]);
  });

  it('speak_respond: model_answer_ko must be in expected_ko exactly', () => {
    expect(errorsOf((l) => { ex<SpeakRespondExercise>(l, 'e14').model_answer_ko = '아니요, 저는 회사원이에요'; })).toEqual([
      expect.stringMatching(/expected_ko must include model_answer_ko/),
    ]);
  });
});

describe('NFC everywhere', () => {
  const nfd = (s: string) => s.normalize('NFD');
  it.each([
    ['summary', (l: Lesson) => { l.summary = nfd('Use 이에요 to say it.'); }, /^summary: not NFC/],
    ['a tip', (l: Lesson) => { ex(l, 'e04').tip = nfd('학생 ends in a consonant.'); }, /^sections\[1\]\.exercises\[0\]\.tip: not NFC/],
    ['an English accent', (l: Lesson) => { ex(l, 'e04').tip = 'Like a café.'; }, /\.tip: not NFC/],
    ['a nested option', (l: Lesson) => { ex<ListenChooseExercise>(l, 'e07').options[2]!.ko = nfd('학원이에요.'); }, /^sections\[1\]\.exercises\[3\]\.options\[2\]\.ko: not NFC/],
    ['a tile', (l: Lesson) => { ex<TileBuildExercise>(l, 'e09').distractor_tiles[0] = nfd('안녕히'); }, /exercises\[0\]\.distractor_tiles\[0\]: not NFC/],
  ])('rejects NFD in %s', (_name, mutate, error) => {
    expect(errorsOf(mutate)).toEqual(expect.arrayContaining([expect.stringMatching(error)]));
  });
});

describe('robustness', () => {
  it('validateLesson never throws, whatever the input', () => {
    const junk: unknown[] = [
      undefined, null, 0, '', 'lesson', [], [base], true,
      { ...base, sections: null },
      { ...base, sections: [null] },
      { ...base, sections: [{ id: 's1', exercises: [null, 1, 'x'] }] },
      { ...base, new_word_ids: 'w0050' },
    ];
    for (const j of junk) expect(() => validateLesson(j)).not.toThrow();
    for (const j of junk) expect(validateLesson(j).errors.length).toBeGreaterThan(0);
  });

  it('random mutations of the example never crash the validator', () => {
    // Deterministic PRNG (mulberry32).
    let seed = 12345;
    const rand = () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = seed;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const pick = <T>(xs: T[]) => xs[Math.floor(rand() * xs.length)]!;
    const values: unknown[] = [null, 0, -1, 1.5, '', '___', 'x', '학생', [], {}, true, 999, ['a'], [{}]];
    const containers = (v: unknown, out: [Record<string, unknown> | unknown[], string | number][] = []) => {
      if (Array.isArray(v)) v.forEach((x, i) => { out.push([v, i]); containers(x, out); });
      else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { out.push([v as Record<string, unknown>, k]); containers(x, out); }
      return out;
    };
    for (let i = 0; i < 400; i++) {
      const l = structuredClone(base) as unknown;
      const slots = containers(l);
      for (let k = 0; k < 3; k++) {
        const [obj, key] = pick(slots);
        if (rand() < 0.3 && !Array.isArray(obj)) delete (obj as Record<string, unknown>)[key as string];
        else (obj as Record<string | number, unknown>)[key] = pick(values);
      }
      expect(() => validateLesson(l)).not.toThrow();
    }
  });
});
