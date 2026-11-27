import { describe, expect, it } from 'vitest';
import type { Exercise, Lesson } from '../lesson/types.ts';
import { checkLessonVocab, grammarPatternEntries, lessonVocabFields, type VocabContext, type VocabWord } from './control.ts';

const word = (id: string, hangul: string, pos: string, english = hangul): VocabWord => ({ id, hangul, english, pos });

// u01 is the Duolingo start point, u02 comes next, the lesson is in u03, u04 is later.
const CTX: VocabContext = {
  words: [
    word('w0001', '안녕하세요', 'expression', 'hello'),
    word('w0002', '저', 'pronoun', 'I'),
    word('w0003', '학생', 'noun', 'student'),
    word('w0004', '커피', 'noun', 'coffee'),
    word('w0005', '주세요', 'expression', 'please give'),
    word('w0006', '사', 'number', 'four'),
    word('w0007', '오', 'number', 'five'),
    word('w0008', '천', 'number', 'thousand'),
    word('w0009', '원', 'counter', 'won'),
    word('w0010', '가다', 'verb', 'to go'),
    word('w0011', '이름', 'noun', 'name'),
    word('w0012', '뭐', 'pronoun', 'what'),
    word('w0013', '친구', 'noun', 'friend'),
    word('w0014', '학교', 'noun', 'school'),
    word('w0015', '사과', 'noun', 'apple'),
    word('w0016', '안녕히 가세요', 'expression', 'goodbye'),
    word('w0017', '회사', 'noun', 'company'),
  ],
  units: [
    { id: 'u01', core_word_ids: ['w0001', 'w0002', 'w0003', 'w0004', 'w0005', 'w0006', 'w0007', 'w0008', 'w0009'], grammar_ids: ['g002', 'g007'], review_of_duolingo: true },
    { id: 'u02', core_word_ids: ['w0010', 'w0016'], grammar_ids: ['g044'] },
    { id: 'u03', core_word_ids: ['w0011', 'w0012', 'w0013'], grammar_ids: ['g008'] },
    { id: 'u04', core_word_ids: ['w0014', 'w0015'], grammar_ids: ['g047'] },
  ],
  grammar: [
    { id: 'g002', pattern: 'N이에요/예요' },
    { id: 'g007', pattern: 'N은/는 (topic)' },
    { id: 'g008', pattern: 'N이/가 아니에요' },
    { id: 'g044', pattern: 'V-고 싶어요' },
    { id: 'g047', pattern: 'V-(으)ㄹ 거예요' },
  ],
};

let n = 0;
const speak = (ko: string, extra: Partial<Exercise> = {}): Exercise =>
  ({ id: `e${String(++n).padStart(2, '0')}`, type: 'speak_repeat', skill: 'speaking', refs: ['word:w0003'], est_seconds: 20, hands_free: true, ko, en: 'x', ...extra }) as Exercise;

function lesson(exercises: Exercise[], extra: Partial<Lesson> = {}): Lesson {
  return {
    schema_version: 1,
    id: '2026-11-25-daily',
    for_date: '2026-11-25',
    kind: 'daily',
    unit_id: 'u03',
    title: 'Test',
    summary: 'Test lesson.',
    new_word_ids: [],
    review_refs: [],
    grammar_ids: [],
    sections: [{ id: 's1', kind: 'practice', title: 'Practice', minutes: 10, exercises }],
    ...extra,
  };
}
const check = (l: Lesson, ctx: VocabContext = CTX) => checkLessonVocab(l, ctx);
const errorsFor = (ko: string, extra: Partial<Lesson> = {}, ctx?: VocabContext) => check(lesson([speak(ko)], extra), ctx).errors;

describe('known words without --known', () => {
  it('accepts words of earlier units and the Duolingo start point, with particles and endings', () => {
    expect(errorsFor('안녕하세요. 저는 학생이에요. 가요?')).toEqual([]);
    expect(errorsFor('커피 주세요. 가고 싶어요.')).toEqual([]);
  });

  it('accepts multi-word entries and compound numbers', () => {
    expect(errorsFor('안녕히 가세요.')).toEqual([]);
    expect(errorsFor('오천 원이에요. 사천원이 아니에요.', { grammar_ids: ['g008'] })).toEqual([]);
  });

  it('rejects a word from a later unit, naming the exercise, field, word and fix', () => {
    const errors = errorsFor('학교에 가요.');
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/^e\d\d \(speak_repeat\) ko: unknown word "학교에" is 학교 \(w0014, "school"\) from unit u04, which comes later in the course\. Use a known word, or teach it as one of today's new_word_ids\.$/);
  });

  it("rejects a word of the lesson's own unit that is not new today", () => {
    expect(errorsFor('친구예요.')).toEqual([expect.stringMatching(/"친구예요" is 친구 \(w0013, "friend"\) from this lesson's own unit u03, so it isn't known yet/)]);
  });

  it('rejects a word not in the bank and suggests names for people', () => {
    expect(errorsFor('컴퓨터예요.')).toEqual([expect.stringMatching(/"컴퓨터예요" is not in the word bank and not a known word\. .*add it to "names"/)]);
  });

  it('does not read an unknown bank word as a known word plus a particle (사과 is not 사 + 과)', () => {
    expect(errorsFor('사과 주세요.')).toEqual([expect.stringMatching(/"사과" is 사과 \(w0015, "apple"\) from unit u04/)]);
  });

  it('accepts grammar-pattern words only once the grammar is taught', () => {
    expect(errorsFor('학생이 아니에요.')).toEqual([expect.stringMatching(/"아니에요" belongs to grammar g008 \(N이\/가 아니에요\), which is not taught yet.*add g008 to grammar_ids/)]);
    expect(errorsFor('학생이 아니에요.', { grammar_ids: ['g008'] })).toEqual([]);
    // The past needs its own grammar point (g042), not only g008.
    expect(errorsFor('저는 학생이 아니었어요.', { grammar_ids: ['g008'] })).toEqual([expect.stringMatching(/"아니었어요" is in the past tense, grammar g042/)]);
    expect(errorsFor('저는 학생이 아니었어요.', { grammar_ids: ['g008', 'g042'] })).toEqual([]);
    expect(errorsFor('갈 거예요.')).toEqual([
      expect.stringMatching(/"갈" uses -\(으\)ㄹ, grammar g047 \(V-\(으\)ㄹ 거예요\) or g064, which is not taught yet/),
      expect.stringMatching(/"거예요" belongs to grammar g047/),
    ]);
    expect(errorsFor('갈 거예요.', { grammar_ids: ['g047'] })).toEqual([]);
  });

  it('a grammar example or a set expression does not make a later bank verb known (regression)', () => {
    // u05 is after the start point; 가다 (u06) and 주다 (u07) are later. g006 "안녕히 가세요" and
    // g001 "N 주세요" are taught, and 주세요 is a known expression.
    const ctx: VocabContext = {
      words: [
        word('w0101', '안녕히 가세요', 'expression', 'goodbye'),
        word('w0102', '주세요', 'expression', 'please give'),
        word('w0103', '친구', 'noun', 'friend'),
        word('w0104', '가다', 'verb', 'to go'),
        word('w0105', '주다', 'verb', 'to give'),
        word('w0106', '먹다', 'verb', 'to eat'),
        word('w0107', '커피', 'noun', 'coffee'),
      ],
      units: [
        { id: 'u01', core_word_ids: ['w0101', 'w0102', 'w0103', 'w0107'], grammar_ids: ['g001', 'g004', 'g006', 'g020', 'g032'], review_of_duolingo: true },
        { id: 'u05', core_word_ids: [] },
        { id: 'u06', core_word_ids: ['w0104', 'w0106'] },
        { id: 'u07', core_word_ids: ['w0105'] },
      ],
      grammar: [
        { id: 'g001', pattern: 'N 주세요' },
        { id: 'g006', pattern: '안녕히 가세요 / 안녕히 계세요' },
        { id: 'g032', pattern: '안 + V / A (short negation): 안 먹어요, 안 비싸요' },
        { id: 'g042', pattern: '-았/었/했어요 (past polite)' },
      ],
    };
    const at = (ko: string) => errorsFor(ko, { unit_id: 'u05' }, ctx);
    expect(at('안녕히 가세요. 커피 주세요.')).toEqual([]);
    expect(at('친구랑 가요.')).toEqual([expect.stringMatching(/"가요" is 가다 \(w0104, "to go"\) from unit u06/)]);
    expect(at('친구가 줘요.')).toEqual([expect.stringMatching(/"줘요" is 주다 \(w0105, "to give"\) from unit u07/)]);
    expect(at('커피 먹어요.')).toEqual([expect.stringMatching(/"먹어요" is 먹다 \(w0106/)]);
    expect(at('친구가 갔어요.')).toHaveLength(1);
    // Once the verb is known, its forms are fine (the past still needs g042).
    expect(errorsFor('친구랑 가요.', { unit_id: 'u07' }, ctx)).toEqual([]);
    expect(errorsFor('친구가 갔어요.', { unit_id: 'u07', grammar_ids: ['g042'] }, ctx)).toEqual([]);
  });

  it('the past tense needs its grammar point: g042 on verbs, g043 on nouns (regression)', () => {
    const ctx: VocabContext = {
      ...CTX,
      grammar: [...(CTX.grammar ?? []), { id: 'g042', pattern: '-았/었/했어요 (past polite)' }, { id: 'g043', pattern: 'N이었어요/였어요' }],
    };
    expect(errorsFor('학생이었어요.', {}, ctx)).toEqual([expect.stringMatching(/"학생이었어요" is in the past tense, grammar g043 \(N이었어요\/였어요\), which is not taught yet/)]);
    expect(errorsFor('커피였어요.', {}, ctx)).toEqual([expect.stringMatching(/"커피였어요" is in the past tense, grammar g043/)]);
    expect(errorsFor('갔어요.', {}, ctx)).toEqual([expect.stringMatching(/"갔어요" is in the past tense, grammar g042/)]);
    expect(errorsFor('학생이었어요. 갔어요.', { grammar_ids: ['g042', 'g043'] }, ctx)).toEqual([]);
    // The present is fine, and so is a word whose own form has ㅆ.
    expect(errorsFor('가요.', {}, ctx)).toEqual([]);
  });

  it('a wrong option that is a past form must be taught too; a wrong form of a known expression is fine', () => {
    const choose = {
      id: 'e90',
      type: 'choose_form',
      skill: 'grammar',
      refs: ['word:w0016'],
      est_seconds: 20,
      hands_free: false,
      sentence_ko: '안녕히 ___.',
      sentence_en: 'Goodbye!',
      options: ['가세요', '가요', '갔어요'],
      answer: 0,
    } as Exercise;
    const errors = check(lesson([choose])).errors;
    expect(errors).toEqual([expect.stringMatching(/options\[2\]: unknown word "갔어요" is in the past tense/)]);
  });

  it('accepts contractions of known pronouns and the short form of a known number (regression)', () => {
    const ctx: VocabContext = {
      ...CTX,
      words: [...CTX.words, word('w0200', '이거', 'pronoun', 'this'), word('w0201', '스물', 'number', 'twenty'), word('w0202', '살', 'counter', 'years old')],
      units: CTX.units.map((u) => (u.id === 'u01' ? { ...u, core_word_ids: [...(u.core_word_ids ?? []), 'w0200', 'w0201', 'w0202'] } : u)),
    };
    expect(errorsFor('이게 커피예요? 이걸 주세요.', { grammar_ids: ['g029'] }, ctx)).toEqual([]);
    // 이걸 = 이거 + 을: the object particle needs g029.
    expect(errorsFor('이걸 주세요.', {}, ctx)).toEqual([expect.stringMatching(/"이걸" uses 를, grammar g029 or g030/)]);
    expect(errorsFor('스무 살이에요.', {}, ctx)).toEqual([]);
    // Without 이거 known, 이게 is still unknown.
    expect(errorsFor('이게 커피예요.')).toHaveLength(1);
  });

  it('reports a word once per exercise', () => {
    expect(errorsFor('학교, 학교, 학교.')).toHaveLength(1);
  });

  it('errors when the unit is not in the curriculum', () => {
    expect(check(lesson([speak('학생이에요.')], { unit_id: 'u99' })).errors).toEqual([
      expect.stringMatching(/^unit_id "u99" is not in data\/curriculum\.json/),
    ]);
  });

  it('uses the first unit as the start point when no unit is marked as the Duolingo review', () => {
    const units = CTX.units.map((u) => ({ ...u, review_of_duolingo: false }));
    expect(errorsFor('저는 학생이에요.', {}, { ...CTX, units })).toEqual([]);
  });

  it('takes a word unit_id over the curriculum lists', () => {
    const words = CTX.words.map((w) => (w.id === 'w0014' ? { ...w, unit_id: 'u02' } : w));
    expect(errorsFor('학교에 가요.', { grammar_ids: ['g033'] }, { ...CTX, words })).toEqual([]);
  });
});

describe('with --known', () => {
  it('replaces the earlier units by the known list (plus the Duolingo start point)', () => {
    const ctx = { ...CTX, known: ['w0014'] };
    expect(errorsFor('학교', {}, ctx)).toEqual([]);
    // 가다 is in u02 (earlier) but not in the known list.
    expect(errorsFor('가요.', {}, ctx)).toEqual([expect.stringMatching(/"가요" is 가다 \(w0010, "to go"\), which is not in the learner's known words \(--known\)/)]);
    expect(errorsFor('저는 학생이에요.', {}, ctx)).toEqual([]);
  });

  it('accepts word:ids, Hangul words (in the bank or not) and grammar ids', () => {
    const ctx = { ...CTX, known: ['word:w0010', '사과', '김밥', 'grammar:g047'] };
    expect(errorsFor('사과 주세요. 김밥이에요. 갈 거예요.', {}, ctx)).toEqual([]);
  });
});

describe('names, new words and My words', () => {
  it('accepts names with particles, also in English text', () => {
    const l = lesson([speak('지수예요.', { tip: 'Say 지수 씨 politely.' } as Partial<Exercise>)], { names: ['지수'] });
    expect(check(l).errors).toEqual([expect.stringMatching(/tip: unknown word "씨"/)]);
    expect(check(lesson([speak('지수예요.')], { names: ['지수'] })).errors).toEqual([]);
  });

  it("accepts today's new words in any form and counts the exercises using them", () => {
    const ex = ['이름이 뭐예요?', '친구 이름이에요.', '이름은 학생이에요.', '이름'].map((ko) => speak(ko));
    const r = check(lesson(ex, { new_word_ids: ['w0011', 'w0013', 'w0012'] }));
    expect(r.newWordUses).toEqual({ w0011: ex.map((e) => e.id), w0013: [ex[1]!.id], w0012: [ex[0]!.id] });
    expect(r.errors).toEqual([
      expect.stringMatching(/^new word 친구 \(w0013\): its Korean appears in only 1 exercise\(s\) \(e\d\d\); use it in at least 4 exercises/),
      expect.stringMatching(/^new word 뭐 \(w0012\): its Korean appears in only 1 exercise/),
    ]);
  });

  it('does not count wrong options or English text as uses of a new word', () => {
    const tile = {
      id: 't1', type: 'tile_build', skill: 'reading', refs: ['word:w0011'], est_seconds: 30, hands_free: false,
      direction: 'en_to_ko', prompt: 'A student.', answer_tiles: ['학생이에요'], distractor_tiles: ['이름이에요', '학생예요'], answer_text: '학생이에요.',
      tip: 'Not 이름이에요.',
    } as Exercise;
    expect(check(lesson([tile], { new_word_ids: ['w0011'] }), CTX).newWordUses).toEqual({ w0011: [] });
  });

  it('takes the Hangul of a My-words new word from its new_word exercise', () => {
    const id = 'myword:0b6c1f9e-3c1a-4d2e-9f00-123456789abc';
    const intro = {
      id: 'n1', type: 'new_word', skill: 'reading', refs: [id], est_seconds: 30, hands_free: false,
      word: { id, ko: '김밥', en: 'gimbap' }, sentence: { ko: '김밥 주세요.', en: 'Gimbap, please.' },
    } as Exercise;
    const r = check(lesson([intro, speak('김밥이에요.'), speak('김밥 주세요.'), speak('김밥')], { new_word_ids: [id] }));
    expect(r.errors).toEqual([]);
    expect(r.newWordUses[id]).toHaveLength(4);
  });

  it("accepts the learner's My words by their Hangul", () => {
    expect(errorsFor('김밥 주세요.', {}, { ...CTX, myWords: [{ hangul: '김밥' }] })).toEqual([]);
  });
});

describe('fields and roles', () => {
  it('checks wrong options too, and says a wrong form of a known word is fine', () => {
    const listen = {
      id: 'l1', type: 'listen_choose', skill: 'listening', refs: ['word:w0003'], est_seconds: 20, hands_free: false,
      audio_ko: '학생이에요.', answer: 0,
      options: [{ ko: '학생이에요.', en: "I'm a student." }, { ko: '학생예요.', en: 'x' }, { ko: '학교예요.', en: "It's a school." }],
    } as Exercise;
    expect(check(lesson([listen])).errors).toEqual([
      expect.stringMatching(/^l1 \(listen_choose\) options\[2\]\.ko: unknown word "학교예요" .*Wrong options must use known words too \(a wrong form of a known word is fine\)\.$/),
    ]);
  });

  it('accepts bare particles and endings as choose_form options and in English text, not in Korean sentences', () => {
    const choose = {
      id: 'c1', type: 'choose_form', skill: 'grammar', refs: ['grammar:g002'], est_seconds: 20, hands_free: false,
      sentence_ko: '저는 학생___.', sentence_en: "I'm a student.", options: ['이에요', '예요', '이예요'], answer: 0,
      explanation: '학생 ends in a consonant, so it takes 이에요, not 예요 (and never 이예요). Endings: -아요/어요, (이)랑.',
    } as Exercise;
    expect(check(lesson([choose])).errors).toEqual([]);
    expect(errorsFor('저는 이에요.')).toEqual([expect.stringMatching(/unknown word "이에요"/)]);
  });

  it('checks choose_form with the right option filled in', () => {
    const choose = {
      id: 'c1', type: 'choose_form', skill: 'grammar', refs: ['grammar:g002'], est_seconds: 20, hands_free: false,
      sentence_ko: '학교___.', sentence_en: "It's a school.", options: ['예요', '이에요'], answer: 0,
    } as Exercise;
    expect(check(lesson([choose])).errors).toEqual([expect.stringMatching(/^c1 \(choose_form\) sentence_ko: unknown word "학교예요"/)]);
  });

  it('checks every Korean field and every English field that quotes Korean', () => {
    const fields = lessonVocabFields(lesson([speak('학생이에요.', { tip: 'Use 이에요.' } as Partial<Exercise>)], { summary: 'Say 학생.', names: ['지수'] }));
    expect(fields.map((f) => [f.exerciseId, f.field, f.kind])).toEqual([
      [null, 'summary', 'english'],
      [expect.stringMatching(/^e\d\d$/), 'ko', 'korean'],
      [expect.stringMatching(/^e\d\d$/), 'tip', 'english'],
    ]);
  });
});

describe('grammarPatternEntries', () => {
  it('takes the Korean words of a pattern and the verbs and nouns inside them', () => {
    const hangul = (pattern: string) => grammarPatternEntries({ id: 'g1', pattern }).map((e) => e.hangul);
    expect(hangul('V-고 싶어요')).toEqual(['싶어요', '싶다']);
    expect(hangul('V-(으)ㄹ 거예요')).toEqual(['거예요', '거', '거다']);
    expect(hangul('N이/가 아니에요')).toEqual(['아니에요', '아니다']);
    expect(hangul('N + 앞/뒤 + 에')).toEqual(['앞', '뒤']);
    expect(hangul('N(이)랑 N')).toEqual([]);
    expect(hangul('Native numbers + counter (한/두 + 개, 잔)')).toEqual(['한', '두', '개', '잔']);
  });
});
