// Vocab control against the real data banks: the determiner 이, endings and
// particles gated on their grammar point, the exact --known grammar and
// Korean quoted in English text (review findings, PLAN §17).
import { describe, expect, it } from 'vitest';
import curriculum from '../../../data/curriculum.json' with { type: 'json' };
import grammar from '../../../data/grammar.json' with { type: 'json' };
import bank from '../../../data/words.json' with { type: 'json' };
import type { Exercise, Lesson } from '../lesson/types.ts';
import { checkLessonVocab, grammarPatternEntries, type VocabContext } from './control.ts';

const CTX: VocabContext = { words: bank.words, units: curriculum.units, grammar: grammar.grammar };

let n = 0;
const speak = (ko: string, extra: Partial<Exercise> = {}): Exercise =>
  ({ id: `e${String(++n).padStart(2, '0')}`, type: 'speak_repeat', skill: 'speaking', refs: ['word:w0017'], est_seconds: 20, hands_free: true, ko, en: 'x', ...extra }) as Exercise;

function lesson(unit_id: string, grammar_ids: string[], exercises: Exercise[]): Lesson {
  return {
    schema_version: 1,
    id: '2026-11-28-daily',
    for_date: '2026-11-28',
    kind: 'daily',
    unit_id,
    title: 'Test',
    summary: 'Test lesson.',
    new_word_ids: [],
    review_refs: [],
    grammar_ids,
    sections: [{ id: 's1', kind: 'practice', title: 'Practice', minutes: 10, exercises }],
  };
}
const errorsAt = (unit: string, grammarIds: string[], ko: string, ctx: VocabContext = CTX) => checkLessonVocab(lesson(unit, grammarIds, [speak(ko)]), ctx).errors;

describe('the determiner 이 (g012 이 / 그 / 저 + N)', () => {
  it('is a word of g012, unlike the particle 이 of 이/가', () => {
    const words = (id: string) => grammarPatternEntries(grammar.grammar.find((g) => g.id === id)!).map((e) => e.hangul);
    expect(words('g012')).toEqual(['이', '그', '저']);
    expect(words('g020')).toEqual([]);
    expect(words('g008')).toEqual(['아니에요', '아니다']);
  });

  it('is accepted in the unit that teaches it and after, also with --known', () => {
    for (const ko of ['이 가방 주세요.', '이 사람은 선생님이에요.', '그 가방 주세요.', '저 가방 주세요.']) {
      expect(errorsAt('u04', ['g011', 'g012', 'g013'], ko)).toEqual([]);
    }
    // u05 teaches 이 "two" (w0072), so it isn't known yet there; 이 "this" (u04) is.
    expect(errorsAt('u05', [], '이 가방 주세요.')).toEqual([]);
    expect(errorsAt('u10', [], '이 가방 주세요.', { ...CTX, known: ['g012'] })).toEqual([]);
    // Before it is taught, 이 is still unknown.
    expect(errorsAt('u03', [], '이 가방 주세요.')).toHaveLength(1);
  });
});

describe('endings and particles need their grammar point (PLAN §17)', () => {
  const u03 = ['g007', 'g008', 'g009', 'g010'];

  it('rejects untaught grammar in a u03 lesson', () => {
    const cases: [string, RegExp][] = [
      ['커피를 주세요.', /"커피를" uses 를, grammar g029 \(N을\/를 \(object marker\)\) or g030 .*, which is not taught yet/],
      ['커피가 비쌀까요?', /"비쌀까요" uses -까요, grammar g049/],
      ['커피가 비싸면 괜찮아요.', /"비싸면" uses -면, grammar g072/],
      ['크니까 괜찮아요.', /"크니까" uses -니까, grammar g069/],
      ['커피는 비싸지만 맛있어요.', /"비싸지만" uses -지만, grammar g067/],
      ['커피가 비싸서 괜찮아요.', /"비싸서" uses -서, grammar g055/],
      ['커피가 비싸겠어요.', /"비싸겠어요" uses -겠어요, which no grammar point in data\/grammar\.json teaches/],
    ];
    for (const [ko, error] of cases) expect(errorsAt('u03', u03, ko)).toEqual([expect.stringMatching(error)]);
  });

  it('accepts them once taught (grammar_ids, an earlier unit, or --known)', () => {
    expect(errorsAt('u03', [...u03, 'g029'], '커피를 주세요.')).toEqual([]);
    expect(errorsAt('u12', [], '커피를 주세요.')).toEqual([]);
    expect(errorsAt('u21', [], '커피가 비싸서 괜찮아요.')).toEqual([]);
    expect(errorsAt('u21', [], '커피가 비싸서 괜찮아요.', { ...CTX, known: ['w0032', 'g055'] })).toEqual([]);
    expect(errorsAt('u21', [], '커피가 비싸서 괜찮아요.', { ...CTX, known: ['w0032'] })).toEqual([
      expect.stringMatching(/"비싸서" uses -서, grammar g055 .*not in the learner's known list \(--known\) or this lesson's grammar_ids/),
    ]);
  });

  it('keeps the polite 요 form, the copula and the core particles of the unit free', () => {
    // u03 teaches 은/는, 이/가 and 도 (g007–g010): fine even when grammar_ids leave them out.
    expect(errorsAt('u03', [], '저는 선생님이 아니에요.')).toEqual([expect.stringMatching(/unknown word "아니에요"/)]);
    expect(errorsAt('u03', [], '저도 선생님이에요. 커피가 비싸요. 커피 주세요.')).toEqual([]);
    expect(errorsAt('u03', [], '괜찮아요. 커피 맛있어요? 가방이 커요.')).toEqual([]);
    // 을/를 is not a u03 particle.
    expect(errorsAt('u03', [], '물을 주세요.')).toHaveLength(1);
  });

  it('lets wrong options and extra accepted answers use a wrong form of a known word', () => {
    const tile = {
      id: 't1', type: 'tile_build', skill: 'reading', refs: ['word:w0017'], est_seconds: 30, hands_free: false, direction: 'en_to_ko',
      prompt: 'Coffee, please.', answer_tiles: ['커피', '주세요'], distractor_tiles: ['커피를', '커피도'], answer_text: '커피 주세요.',
    } as Exercise;
    const type = {
      id: 't2', type: 'translate_type', skill: 'writing', refs: ['word:w0017'], est_seconds: 30, hands_free: false,
      prompt_en: 'Coffee, please.', answer_ko: '커피 주세요.', accepted_ko: ['커피를 주세요.'],
    } as Exercise;
    expect(checkLessonVocab(lesson('u03', [], [tile, type]), CTX).errors).toEqual([]);
  });

  it('reads an answer tile with the next tile, as in the sentence (마시고 | 싶어요)', () => {
    const tiles = (tiles: string[], text: string) =>
      ({
        id: 't3', type: 'tile_build', skill: 'reading', refs: ['word:w0017'], est_seconds: 30, hands_free: false, direction: 'en_to_ko',
        prompt: 'x', answer_tiles: tiles, distractor_tiles: [], answer_text: text,
      }) as Exercise;
    const at = (unit: string, ids: string[], t: Exercise) => checkLessonVocab(lesson(unit, ids, [t]), CTX).errors;
    // u17 teaches g044 but not -고 "and" (g054, u20): the tile 마시고 is g044 because 싶어요 follows.
    expect(at('u17', ['g044'], tiles(['커피', '마시고', '싶어요'], '커피 마시고 싶어요.'))).toEqual([]);
    expect(at('u21', ['g058'], tiles(['가지', '마세요'], '가지 마세요.'))).toEqual([]);
    expect(at('u21', ['g057'], tiles(['사진', '찍어', '주세요'], '사진 찍어 주세요.'))).toEqual([]);
    // A tile at the end still needs its own grammar: 마시고 alone is -고 "and".
    expect(at('u17', ['g044'], tiles(['커피', '마시고'], '커피 마시고.'))).toEqual([expect.stringMatching(/unknown word "마시고" uses -고, grammar g054/)]);
  });
});

describe('--known: taught grammar is the known list, not the earlier units', () => {
  it('does not let grammar-pattern words of earlier units past the known list', () => {
    const known = { ...CTX, known: ['w0047'] };
    for (const ko of ['이거 얼마예요?', '누구예요?', '저거 주세요.', '그거 뭐예요?', '몇 개예요?']) {
      expect(errorsAt('u09', [], ko, known).length).toBeGreaterThan(0);
    }
    // gen:context lists the taught grammar ids: then their words count.
    expect(errorsAt('u09', [], '이거 얼마예요?', { ...CTX, known: ['w0047', 'g011', 'g015'] })).toEqual([]);
  });
});

describe('Korean quoted in English text', () => {
  const tip = (unit: string, text: string) => checkLessonVocab(lesson(unit, [], [speak('커피 주세요.', { tip: text } as Partial<Exercise>)]), CTX).errors;

  it('checks a real word as a word, never as a chain of particles and endings', () => {
    for (const w of ['가게', '나이', '가다', '다시', '아이', '아래', '가세요', '보다']) {
      expect(tip('u02', `Say ${w} here.`)).toEqual([expect.stringMatching(new RegExp(`tip: unknown word "${w}"`))]);
    }
  });

  it('still accepts bare endings, marked fragments and misspellings', () => {
    expect(tip('u02', 'Use -세요 or ~요; never 이예요. N을 and V-고 come later; (으)세요 too. 이 or 가?')).toEqual([]);
  });

  it('lets a tip mention a wrong form of a known word', () => {
    expect(tip('u03', '커피를 is the object form; here just say 커피.')).toEqual([]);
  });
});
