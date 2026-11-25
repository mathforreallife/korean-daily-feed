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
import {
  isValidDate,
  refForNewWord,
  stripPunctuation,
  validateLessonRules,
  type LessonContext,
} from './validate.ts';

const base = example as unknown as Lesson;
const UUID = '0b6c1f9e-3c1a-4d2e-9f00-123456789abc';

function ex<T extends Exercise>(l: Lesson, id: string): T {
  const found = l.sections.flatMap((s) => s.exercises).find((e) => e.id === id);
  if (!found) throw new Error(`no exercise ${id}`);
  return found as T;
}
function section(l: Lesson, id: string) {
  const s = l.sections.find((x) => x.id === id);
  if (!s) throw new Error(`no section ${id}`);
  return s;
}
/** Sets a field to a value its type does not allow (to test the rule anyway). */
function force(obj: object, key: string, value: unknown) {
  (obj as Record<string, unknown>)[key] = value;
}
function check(mutate: (l: Lesson) => void, ctx?: LessonContext) {
  const l = structuredClone(base);
  mutate(l);
  return validateLessonRules(l, ctx);
}

/** The word bank as the example expects it. */
function bank(): Map<string, { hangul: string; english: string }> {
  return new Map([
    ['w0001', { hangul: '네', english: 'yes' }],
    ['w0002', { hangul: '아니요', english: 'no' }],
    ['w0005', { hangul: '감사합니다', english: 'thank you' }],
    ['w0008', { hangul: '안녕하세요', english: 'hello' }],
    ['w0010', { hangul: '안녕히 계세요', english: 'goodbye' }],
    ['w0050', { hangul: '학생', english: 'student' }],
    ['w0013', { hangul: '선생님', english: 'teacher' }],
    ['w0014', { hangul: '회사원', english: 'office worker' }],
  ]);
}

describe('validateLessonRules: the example lesson', () => {
  it('passes with no errors or warnings', () => {
    expect(validateLessonRules(base)).toEqual({ errors: [], warnings: [] });
  });

  it('passes with a full context', () => {
    const ctx: LessonContext = {
      words: bank(),
      grammarIds: new Set(['g003']),
      jamoIds: new Set(['j01']),
      myWordIds: new Set(),
      newWordTarget: 3,
    };
    expect(validateLessonRules(base, ctx)).toEqual({ errors: [], warnings: [] });
  });
});

type Case = [name: string, mutate: (l: Lesson) => void, error: RegExp, ctx?: LessonContext];

const cases: Case[] = [
  // Top level
  ['for_date not a real date', (l) => { l.for_date = '2026-02-30'; l.id = '2026-02-30-sample'; }, /for_date "2026-02-30" is not a valid/],
  ['id not starting with for_date', (l) => { l.id = '2026-11-24-sample'; }, /id "2026-11-24-sample" must start with for_date/],
  ['non-NFC string', (l) => { ex<SpeakRepeatExercise>(l, 'e13').ko = '저는 학생이에요.'.normalize('NFD'); }, /sections\[3\]\.exercises\[0\]\.ko: not NFC/],
  ['romanization in the title', (l) => { l.title = 'Saying jeoneun'; }, /^title: romanization/],
  ['romanization in a section title', (l) => { section(l, 's1').title = 'Annyeong warm-up'; }, /^s1\.title: romanization/],
  // New words
  ['more than 3 new words', (l) => { l.new_word_ids.push('w0034'); }, /new_word_ids: 4 new words \(at most 3\)/],
  ['new-word count differs from the target', () => {}, /3 new words, but the context asks for exactly 2/, { newWordTarget: 2 }],
  ['duplicate new word id', (l) => { l.new_word_ids = ['w0050', 'w0050', 'w0013']; }, /"w0050" is listed twice/],
  ['bad new word id', (l) => { l.new_word_ids[0] = 'x31'; }, /new_word_ids\[0\]: "x31" must be/],
  ['new word not in the word bank', () => {}, /new_word_ids\[2\]: word:w0014 is not in the word bank/, { words: new Map([...bank()].filter(([id]) => id !== 'w0014')) }],
  ['new word ko differs from the bank', (l) => { ex<NewWordExercise>(l, 'e04').word.ko = '학생님'; ex<NewWordExercise>(l, 'e04').sentence.ko = '저는 학생님이에요.'; }, /word\.ko "학생님" does not match the word bank's "학생"/, { words: bank() }],
  ['new word used too little', (l) => { for (const e of l.sections.flatMap((s) => s.exercises)) if (e.id !== 'e05') e.refs = e.refs.filter((r) => r !== 'word:w0013'); }, /new word w0013: used in 1 exercises, 1 types, 1 skills/],
  ['new word used in only one skill', (l) => { for (const e of l.sections.flatMap((s) => s.exercises)) if (!['e04', 'e09', 'e11'].includes(e.id)) e.refs = e.refs.filter((r) => r !== 'word:w0050'); }, /new word w0050: used in 3 exercises, 3 types, 1 skills/],
  // Refs
  ['bad ref format', (l) => { ex(l, 'e01').refs[0] = 'word:31'; }, /e01 \(match_pairs\) refs\[0\]: "word:31" is not a valid ref/],
  ['myword ref without a uuid', (l) => { ex(l, 'e01').refs[0] = 'myword:abc'; }, /"myword:abc" must be myword:<uuid>/],
  ['grammar id not in data', () => {}, /grammar_ids\[0\]: grammar:g003 is not in data\/grammar\.json/, { grammarIds: new Set(['g001']) }],
  ['review ref not in the word bank', (l) => { l.review_refs.push('word:w0999'); }, /review_refs\[5\]: word:w0999 is not in the word bank/, { words: bank() }],
  ['myword ref not in the context', (l) => { ex(l, 'e01').refs.push(`myword:${UUID}`); }, /myword:0b6c1f9e.* is not listed in the context/, { myWordIds: new Set(['ffffffff-3c1a-4d2e-9f00-123456789abc']) }],
  ['jamo ref not in data', (l) => { ex(l, 'e01').refs.push('jamo:j99'); }, /jamo:j99 is not in data\/hangul\.json/, { jamoIds: new Set(['j01']) }],
  ['duplicate ref in an exercise', (l) => { ex(l, 'e01').refs.push('word:w0001'); }, /e01 \(match_pairs\): ref "word:w0001" is listed twice/],
  // Ids and structure
  ['duplicate section id', (l) => { section(l, 's2').id = 's1'; }, /section id "s1" is used twice/],
  ['duplicate exercise id', (l) => { ex(l, 'e02').id = 'e01'; }, /exercise id "e01" is used twice/],
  ['only one section', (l) => { l.sections = [{ ...section(l, 's1'), exercises: l.sections.flatMap((s) => s.exercises), minutes: 10 }]; }, /sections: 1 sections \(need 2–5\)/],
  // Time
  ['section minutes add up to too much', (l) => { section(l, 's1').minutes = 6; }, /section minutes add up to 14 \(need 8–12\)/],
  ['section minutes add up to too little', (l) => { section(l, 's1').minutes = 1; section(l, 's2').minutes = 2; section(l, 's3').minutes = 2; }, /section minutes add up to 7/],
  ['total seconds too low', (l) => { ex(l, 'e15').est_seconds = 10; }, /total est_seconds is 465 \(need 480–720\)/],
  ['total seconds too high', (l) => { for (const id of ['e04', 'e05', 'e06']) ex(l, id).est_seconds = 120; }, /total est_seconds is 760/],
  ['exercise seconds out of range', (l) => { ex(l, 'e01').est_seconds = 5; ex(l, 'e15').est_seconds = 75; }, /e01 \(match_pairs\): est_seconds 5 must be/],
  ['writing share over 20%', (l) => { ex(l, 'e12').est_seconds = 120; }, /writing takes 120s of 575s \(21%\); at most 20%/],
  ['no speaking exercise', (l) => { section(l, 's1').exercises.pop(); section(l, 's4').exercises = [{ ...ex<ListenChooseExercise>(l, 'e07'), id: 'e13' }]; }, /needs at least one speaking exercise/],
  ['no tile_build or translate_type', (l) => { section(l, 's3').exercises = [ex(l, 'e11')]; }, /needs at least one tile_build or translate_type/],
  ['only new_word exercises', (l) => { l.sections = l.sections.map((s) => ({ ...s, exercises: [ex(l, 'e04')] })); }, /only introduces new words/],
  // Shared exercise fields
  ['skill not allowed for the type', (l) => { force(ex(l, 'e04'), 'skill', 'speaking'); }, /e04 \(new_word\): skill "speaking" is not allowed \(use reading or listening\)/],
  ['hands_free wrong for speak_repeat', (l) => { force(ex(l, 'e13'), 'hands_free', false); }, /e13 \(speak_repeat\): hands_free must be true/],
  ['hands_free wrong for tile_build', (l) => { force(ex(l, 'e09'), 'hands_free', true); }, /e09 \(tile_build\): hands_free must be false/],
  ['formal_tip with the wrong start', (l) => { ex(l, 'e04').formal_tip = 'Formally: 저는 학생입니다.'; }, /formal_tip must start with "Formal way: "/],
  ['formal_tip with nothing after it', (l) => { ex(l, 'e04').formal_tip = 'Formal way: '; }, /formal_tip has nothing after/],
  ['romanization in a tip', (l) => { ex(l, 'e04').tip = 'Say it like haksaeng.'; }, /e04 \(new_word\) tip: romanization is not allowed \(haksaeng\)/],
  ['romanization in an instruction', (l) => { ex(l, 'e04').instruction = 'Read -yo endings aloud.'; }, /instruction: romanization/],
  // new_word
  ['sentence does not contain the word', (l) => { ex<NewWordExercise>(l, 'e04').sentence.ko = '저는 선생님이에요.'; }, /sentence\.ko "저는 선생님이에요\." does not contain word\.ko "학생"/],
  ['new_word id not in new_word_ids', (l) => { ex<NewWordExercise>(l, 'e04').word.id = 'w0040'; }, /word\.id "w0040" is not in new_word_ids/],
  ['new_word refs miss the word', (l) => { ex(l, 'e04').refs = ['grammar:g003']; }, /e04 \(new_word\): refs must include word:w0050/],
  ['Latin letters in word.ko', (l) => { ex<NewWordExercise>(l, 'e04').word.ko = 'haksaeng'; }, /word\.ko: "haksaeng" is not clean Korean/],
  ['romanization in sentence.en', (l) => { ex<NewWordExercise>(l, 'e04').sentence.en = 'I am a haksaeng.'; }, /sentence\.en: romanization/],
  // listen_choose
  ['listen_choose answer differs from audio', (l) => { ex<ListenChooseExercise>(l, 'e07').audio_ko = '학생이에요?'; }, /options\[0\]\.ko "학생이에요\." must equal audio_ko "학생이에요\?"/],
  ['listen_choose with 2 options', (l) => { ex<ListenChooseExercise>(l, 'e07').options.pop(); }, /e07 \(listen_choose\): has 2 options \(need 3–4\)/],
  ['listen_choose with 5 options', (l) => { const e = ex<ListenChooseExercise>(l, 'e07'); e.options.push({ ko: '학년이에요.', en: 'a' }, { ko: '학기예요.', en: 'b' }); }, /has 5 options/],
  ['listen_choose duplicate options', (l) => { const e = ex<ListenChooseExercise>(l, 'e07'); e.options[2] = { ...e.options[1]! }; }, /option ko "선생님이에요\." appears twice/],
  ['listen_choose answer out of range', (l) => { ex<ListenChooseExercise>(l, 'e07').answer = 3; }, /answer 3 is out of range \(0–2\)/],
  ['listen_choose option with a slash', (l) => { ex<ListenChooseExercise>(l, 'e07').options[1]!.ko = '학교/학원'; }, /options\[1\]\.ko: "학교\/학원" is not clean Korean/],
  ['audio_ko with an emoji', (l) => { const e = ex<ListenChooseExercise>(l, 'e07'); e.audio_ko = '학생이에요 🙂'; e.options[0]!.ko = e.audio_ko; }, /audio_ko: "학생이에요 🙂" is not clean Korean/],
  // tile_build
  ['duplicate tile', (l) => { ex<TileBuildExercise>(l, 'e09').distractor_tiles = ['저는', '저는']; }, /distractor tile "저는" appears twice/],
  ['distractor equal to an answer tile', (l) => { ex<TileBuildExercise>(l, 'e09').distractor_tiles = ['저도', '저는']; }, /distractor tile "저도" is also an answer tile/],
  ['punctuation on a tile', (l) => { const e = ex<TileBuildExercise>(l, 'e09'); e.answer_tiles = ['안녕하세요,', '저도', '학생이에요']; }, /answer_tiles\[0\] "안녕하세요," has punctuation/],
  ['tiles do not join to the answer text', (l) => { ex<TileBuildExercise>(l, 'e09').answer_text = '안녕하세요, 저는 학생이에요.'; }, /answer_tiles join to "안녕하세요 저도 학생이에요" but answer_text without punctuation is "안녕하세요 저는 학생이에요"/],
  ['tiles in the wrong order', (l) => { ex<TileBuildExercise>(l, 'e09').answer_tiles = ['저도', '안녕하세요', '학생이에요']; }, /answer_tiles join to/],
  ['Korean distractor that is not a look-alike', (l) => { ex<TileBuildExercise>(l, 'e09').distractor_tiles = ['안녕히', '사과']; }, /distractor tile "사과" is not a look-alike of any answer tile \(best jamo similarity 0\.\d\d, need ≥ 0\.4\)/],
  ['too few answer tiles', (l) => { const e = ex<TileBuildExercise>(l, 'e09'); e.answer_tiles = ['학생이에요']; e.answer_text = '학생이에요.'; }, /has 1 answer tiles \(need 2–7\)/],
  ['too many distractor tiles', (l) => { ex<TileBuildExercise>(l, 'e09').distractor_tiles = ['안녕히', '저는', '학생예요', '제가', '학생이요']; }, /has 5 distractor tiles \(need 2–4\)/],
  ['Latin on a Korean tile', (l) => { ex<TileBuildExercise>(l, 'e09').distractor_tiles = ['안녕히', 'jeoneun']; }, /distractor_tiles\[1\]: "jeoneun" is not clean Korean/],
  ['ko_to_en prompt not Korean', (l) => { ex<TileBuildExercise>(l, 'e10').prompt = 'seonsaengnim-ieyo?'; }, /e10 \(tile_build\) prompt: "seonsaengnim-ieyo\?" is not clean Korean/],
  ['romanization on an English tile', (l) => { ex<TileBuildExercise>(l, 'e10').distractor_tiles = ['Is', 'oppa']; }, /e10 \(tile_build\) distractor_tiles\[1\]: romanization/],
  ['en_to_ko prompt with romanization', (l) => { ex<TileBuildExercise>(l, 'e09').prompt = 'Annyeonghaseyo, I am a student too.'; }, /e09 \(tile_build\) prompt: romanization/],
  // choose_form
  ['choose_form with two blanks', (l) => { ex<ChooseFormExercise>(l, 'e08').sentence_ko = '저는 ___ 회사원___.'; }, /e08 \(choose_form\): sentence_ko must have exactly one ___ blank/],
  ['choose_form without a blank', (l) => { ex<ChooseFormExercise>(l, 'e08').sentence_ko = '저는 회사원이에요.'; }, /exactly one ___ blank/],
  ['choose_form with a long blank', (l) => { ex<ChooseFormExercise>(l, 'e08').sentence_ko = '저는 회사원_____.'; }, /exactly one ___ blank/],
  ['choose_form duplicate options', (l) => { ex<ChooseFormExercise>(l, 'e08').options = ['이에요', '예요', '예요']; }, /option "예요" appears twice/],
  ['choose_form answer out of range', (l) => { ex<ChooseFormExercise>(l, 'e08').answer = 3; }, /e08 \(choose_form\): answer 3 is out of range \(0–2\)/],
  ['choose_form option not Korean', (l) => { ex<ChooseFormExercise>(l, 'e08').options[2] = 'eyo'; }, /options\[2\]: "eyo" is not clean Korean/],
  ['choose_form romanization in the explanation', (l) => { ex<ChooseFormExercise>(l, 'e08').explanation = 'Say hoesawonieyo here.'; }, /explanation: romanization/],
  // match_pairs
  ['match_pairs with 3 pairs', (l) => { ex<MatchPairsExercise>(l, 'e01').pairs.pop(); }, /e01 \(match_pairs\): has 3 pairs \(need 4–5\)/],
  ['match_pairs with 6 pairs', (l) => { ex<MatchPairsExercise>(l, 'e01').pairs.push({ ko: '물', en: 'water' }, { ko: '밥', en: 'rice' }); }, /has 6 pairs/],
  ['match_pairs duplicate ko', (l) => { ex<MatchPairsExercise>(l, 'e01').pairs[1]!.ko = '네'; }, /pair ko "네" appears twice/],
  ['match_pairs duplicate en', (l) => { ex<MatchPairsExercise>(l, 'e01').pairs[1]!.en = 'yes'; }, /pair en "yes" appears twice/],
  // translate_type
  ['translate_type answer with Latin', (l) => { ex<TranslateTypeExercise>(l, 'e12').answer_ko = 'hoesawon이에요?'; }, /answer_ko: "hoesawon이에요\?" is not clean Korean/],
  ['translate_type accepted with brackets', (l) => { ex<TranslateTypeExercise>(l, 'e12').accepted_ko = ['(저는) 회사원이에요?']; }, /accepted_ko\[0\]: "\(저는\) 회사원이에요\?" is not clean Korean/],
  ['translate_type romanization in the hint', (l) => { ex<TranslateTypeExercise>(l, 'e12').hint = 'End with -yo.'; }, /hint: romanization/],
  // speaking
  ['speak_respond model answer not expected', (l) => { ex<SpeakRespondExercise>(l, 'e14').model_answer_ko = '아니요, 저는 학생이에요.'; }, /expected_ko must include model_answer_ko "아니요, 저는 학생이에요\."/],
  ['speak_respond prompt not Korean', (l) => { ex<SpeakRespondExercise>(l, 'e14').prompt_ko = 'Teacher?'; }, /prompt_ko: "Teacher\?" is not clean Korean/],
  ['speak_repeat with an emoji', (l) => { ex<SpeakRepeatExercise>(l, 'e13').ko = '저는 학생이에요 😀'; }, /e13 \(speak_repeat\) ko: .* is not clean Korean/],
  ['chain step with a slash', (l) => { ex<ListenRepeatChainExercise>(l, 'e15').steps[0]!.ko = '학생/선생님'; }, /steps\[0\]\.ko: "학생\/선생님" is not clean Korean/],
  ['chain with one step', (l) => { ex<ListenRepeatChainExercise>(l, 'e15').steps.splice(1); }, /e15 \(listen_repeat_chain\): has 1 steps \(need 2–6\)/],
  ['chain step with romanized English', (l) => { ex<ListenRepeatChainExercise>(l, 'e15').steps[0]!.en = 'haksaeng (student)'; }, /steps\[0\]\.en: romanization/],
];

describe('validateLessonRules: one failing fixture per rule', () => {
  it.each(cases)('%s', (_name, mutate, error, ctx) => {
    const { errors } = check(mutate, ctx);
    expect(errors).toEqual(expect.arrayContaining([expect.stringMatching(error)]));
  });
});

describe('validateLessonRules: warnings and allowed variations', () => {
  const warningsOf = (mutate: (l: Lesson) => void) => {
    const r = check(mutate);
    expect(r.errors).toEqual([]);
    return r.warnings;
  };

  it('warns when the id does not match for_date-kind', () => {
    expect(warningsOf((l) => { l.id = '2026-11-23-daily'; })).toEqual([
      'id "2026-11-23-daily" should be "2026-11-23-sample" (or with -2, -3...)',
    ]);
  });

  it('accepts a replacement id like 2026-11-23-sample-2', () => {
    expect(warningsOf((l) => { l.id = '2026-11-23-sample-2'; })).toEqual([]);
  });

  it('warns when section seconds are far from the planned minutes', () => {
    const w = warningsOf((l) => { section(l, 's1').minutes = 4; section(l, 's3').minutes = 1; });
    expect(w).toEqual([
      expect.stringMatching(/^s1: exercises take 80s but the section plans 4 min/),
      expect.stringMatching(/^s3: exercises take 165s but the section plans 1 min/),
    ]);
  });

  it('warns when a listen_choose option does not sound like the audio', () => {
    const w = warningsOf((l) => { ex<ListenChooseExercise>(l, 'e07').options[2]!.ko = '네.'; });
    expect(w).toEqual([expect.stringMatching(/options\[2\]\.ko "네\." does not sound like/)]);
  });

  it('warns about a long typing answer and a repeated accepted answer', () => {
    const w = warningsOf((l) => {
      const e = ex<TranslateTypeExercise>(l, 'e12');
      e.answer_ko = '저는 회사원이에요 그리고 학생이에요.';
      e.accepted_ko = [e.answer_ko];
    });
    expect(w).toEqual([
      expect.stringMatching(/accepted_ko repeats answer_ko/),
      expect.stringMatching(/answer_ko has 16 syllables/),
    ]);
  });

  it('warns when a new word has no new_word exercise', () => {
    const w = warningsOf((l) => {
      section(l, 's2').exercises = section(l, 's2').exercises.filter((e) => e.id !== 'e06');
      ex(l, 'e07').refs.push('word:w0014');
      ex(l, 'e01').est_seconds = 65;
    });
    expect(w).toEqual(['new word w0014: has no new_word exercise introducing it']);
  });

  it('allows English contractions on ko_to_en tiles', () => {
    expect(
      warningsOf((l) => {
        const e = ex<TileBuildExercise>(l, 'e10');
        e.prompt = '학생이에요.';
        e.answer_tiles = ["I'm", 'a', 'student'];
        e.distractor_tiles = ['an', 'students'];
        e.answer_text = "I'm a student.";
      }),
    ).toEqual([]);
  });

  it('does not check English distractors for jamo similarity', () => {
    expect(warningsOf((l) => { ex<TileBuildExercise>(l, 'e10').distractor_tiles = ['Is', 'banana']; })).toEqual([]);
  });

  it('accepts a myword new word listed in the context', () => {
    const r = check(
      (l) => {
        const id = `myword:${UUID}`;
        l.new_word_ids[2] = id;
        for (const e of l.sections.flatMap((s) => s.exercises)) {
          e.refs = e.refs.map((r) => (r === 'word:w0014' ? id : r));
        }
        ex<NewWordExercise>(l, 'e06').word.id = id;
      },
      { myWordIds: new Set([UUID]), words: bank() },
    );
    expect(r).toEqual({ errors: [], warnings: [] });
  });

  it('skips existence checks without banks', () => {
    expect(check((l) => { l.review_refs.push('word:w0999', 'grammar:g999', 'jamo:j99', `myword:${UUID}`); }).errors).toEqual([]);
  });
});

describe('helpers', () => {
  it('stripPunctuation removes punctuation but keeps in-word apostrophes', () => {
    expect(stripPunctuation('안녕하세요, 저도 학생이에요.')).toBe('안녕하세요 저도 학생이에요');
    expect(stripPunctuation("I'm a student!")).toBe("I'm a student");
    expect(stripPunctuation('“네…”  ')).toBe('네');
    expect(stripPunctuation("'quoted'")).toBe('quoted');
  });

  it('isValidDate accepts real dates only', () => {
    expect(isValidDate('2026-11-23')).toBe(true);
    expect(isValidDate('2028-02-29')).toBe(true);
    expect(isValidDate('2026-02-29')).toBe(false);
    expect(isValidDate('2026-13-01')).toBe(false);
    expect(isValidDate('2026-1-01')).toBe(false);
  });

  it('refForNewWord maps word ids to word refs and keeps myword refs', () => {
    expect(refForNewWord('w0050')).toBe('word:w0050');
    expect(refForNewWord(`myword:${UUID}`)).toBe(`myword:${UUID}`);
  });
});
