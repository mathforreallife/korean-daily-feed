// Adversarial edge cases for the grading module (PLAN §9 Grading).
import { describe, expect, it } from 'vitest';
import {
  SPEECH_PASS,
  gradeSpeech,
  gradeTyped,
  jamoSimilarity,
  levenshtein,
  normalizeAnswer,
  stripSpaces,
  toJamoSequence,
  type SyllableDiff,
} from './index.ts';

const render = (diff: SyllableDiff[]) => diff.map((d) => `${d.text}:${d.status}`);
/** The expected sentence rebuilt from the diff (everything except 'extra'). */
const expectedText = (diff: SyllableDiff[]) =>
  diff
    .filter((d) => d.status !== 'extra')
    .map((d) => d.text)
    .join('');

describe('normalizeAnswer edge cases', () => {
  it('treats non-breaking and ideographic spaces as spaces', () => {
    expect(normalizeAnswer('저는 학생이에요')).toBe('저는 학생이에요');
    expect(normalizeAnswer('　저는　　학생이에요　')).toBe('저는 학생이에요');
    expect(normalizeAnswer('저는\r\n학생이에요\r\n')).toBe('저는 학생이에요');
  });

  it('strips every listed trailing mark, ASCII and fullwidth, in any mix', () => {
    for (const mark of ['.', '?', '!', '~', '…', ',', "'", '"', '．', '？', '！', '～', '，', '＇', '＂']) {
      expect(normalizeAnswer(`네${mark}`)).toBe('네');
    }
    expect(normalizeAnswer('네 . ? ! ~ … , \' " ．？！～，＇＂')).toBe('네');
    expect(normalizeAnswer('정말요?!?!...')).toBe('정말요');
    expect(normalizeAnswer('“학생이에요.”')).toBe('“학생이에요');
    expect(normalizeAnswer('‘네’')).toBe('‘네');
  });

  it('only strips at the end, never at the start or in the middle', () => {
    expect(normalizeAnswer('...네')).toBe('...네');
    expect(normalizeAnswer('네? 네!')).toBe('네? 네');
    expect(normalizeAnswer('네 ,  학생이에요')).toBe('네 , 학생이에요');
  });

  it('does not strip trailing Hangul, digits or jamo', () => {
    expect(normalizeAnswer('3시')).toBe('3시');
    expect(normalizeAnswer('ㅋㅋ')).toBe('ㅋㅋ');
    expect(normalizeAnswer('요')).toBe('요');
  });

  it('is idempotent', () => {
    for (const s of ['  저는  학생이에요 . ', '“네”', '네?!', '학생'.normalize('NFD'), '']) {
      const once = normalizeAnswer(s);
      expect(normalizeAnswer(once)).toBe(once);
    }
  });

  it('composes NFD input with trailing punctuation', () => {
    expect(normalizeAnswer('뭐예요?'.normalize('NFD'))).toBe('뭐예요');
  });

  it('handles very long trailing runs quickly', () => {
    const s = `네${' .'.repeat(5000)}`;
    expect(normalizeAnswer(s)).toBe('네');
  });
});

describe('stripSpaces edge cases', () => {
  it('removes every kind of whitespace and nothing else', () => {
    expect(stripSpaces(' 저　는\t학\n생.')).toBe('저는학생.');
    expect(stripSpaces('')).toBe('');
  });
});

describe('gradeTyped edge cases', () => {
  it('returns the exact shape for a wrong answer', () => {
    expect(gradeTyped('가세요', ['가요'])).toEqual({
      correct: false,
      spacingOnly: false,
      matched: null,
      note: null,
      almost: false,
      closest: null,
      diff: [],
      slips: 0,
    });
  });

  it('rejects look-alike tile answers (exactly one is correct)', () => {
    const accepted = ['가요'];
    expect(gradeTyped('가요', accepted).correct).toBe(true);
    expect(gradeTyped('가세요', accepted).correct).toBe(false);
    expect(gradeTyped('가서', accepted).correct).toBe(false);
    expect(gradeTyped('가', accepted).correct).toBe(false);
    expect(gradeTyped('가요요', accepted).correct).toBe(false);
  });

  it('accepts an answer that differs only in internal punctuation, with a note (PLAN §17)', () => {
    const r = gradeTyped('네 학생이에요', ['네, 학생이에요.']);
    expect(r).toMatchObject({ correct: true, spacingOnly: false, almost: false, note: 'Correct! Watch the punctuation: 네, 학생이에요.' });
  });

  it('accepts a spacing-only difference even with extra final punctuation', () => {
    const r = gradeTyped('저는학생이에요?!', ['저는 학생이에요.']);
    expect(r.correct).toBe(true);
    expect(r.spacingOnly).toBe(true);
  });

  it('accepts a spacing-only difference with non-breaking spaces', () => {
    const r = gradeTyped('저는 학생이에요', ['저는 학생이에요']);
    expect(r.correct).toBe(true);
    expect(r.spacingOnly).toBe(false);
  });

  it('prefers an exact match even when a spacing match comes first', () => {
    const r = gradeTyped('저는 학생이에요', ['저는학생이에요', '저는 학생이에요.']);
    expect(r).toEqual({
      correct: true,
      spacingOnly: false,
      matched: '저는 학생이에요.',
      note: null,
      almost: false,
      closest: null,
      diff: [],
      slips: 0,
    });
  });

  it('returns the first matching accepted answer, as written', () => {
    const r = gradeTyped('네', ['네.', '네!', '네']);
    expect(r.matched).toBe('네.');
  });

  it('matches NFD accepted answers and returns them unchanged', () => {
    const nfd = '학생이에요'.normalize('NFD');
    const r = gradeTyped('학생이에요', [nfd]);
    expect(r.correct).toBe(true);
    expect(r.matched).toBe(nfd);
  });

  it('skips empty and punctuation-only accepted answers', () => {
    expect(gradeTyped('학생', ['', '...', '학생']).matched).toBe('학생');
    expect(gradeTyped('?', ['?']).correct).toBe(false);
  });

  it('shows the expected spacing in the note, not stray spaces from the lesson', () => {
    // The note teaches spacing, so it must not show a space before the period
    // or doubled spaces, whatever the lesson file happens to contain.
    expect(gradeTyped('저는학생이에요', ['저는  학생이에요 .']).note).toBe(
      'Correct! Watch the spacing: 저는 학생이에요.',
    );
    expect(gradeTyped('뭐예요', ['뭐 예요 ?']).note).toBe('Correct! Watch the spacing: 뭐 예요?');
  });

  it('ends the note with a sentence mark, keeping the lesson’s own one', () => {
    expect(gradeTyped('좋아요', ['좋 아요~']).note).toBe('Correct! Watch the spacing: 좋 아요~');
    expect(gradeTyped('네네', ['네, 네,']).note).toBe('Correct! Watch the spacing: 네, 네.'); // commas never make it wrong
    expect(gradeTyped('네학생', ['네 학생,']).note).toBe('Correct! Watch the spacing: 네 학생.');
  });

  it('gives the note in NFC even when the lesson text is NFD', () => {
    const r = gradeTyped('저는학생이에요', ['저는 학생이에요'.normalize('NFD')]);
    expect(r.note).toBe('Correct! Watch the spacing: 저는 학생이에요.');
  });

  it('does not accept a missing space-separated word', () => {
    expect(gradeTyped('저는', ['저는 학생이에요']).correct).toBe(false);
    expect(gradeTyped('저는 학생이에요 저는', ['저는 학생이에요']).correct).toBe(false);
  });
});

describe('toJamoSequence edge cases', () => {
  it('decomposes every final consonant position correctly', () => {
    // 각 갂 갃 간 … 갛: base 가 plus final index 1..27.
    const finals = [...'ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ'];
    finals.forEach((f, k) => {
      const syllable = String.fromCharCode(0xac00 + k + 1);
      expect(toJamoSequence(syllable)).toEqual(['ㄱ', 'ㅏ', f]);
    });
  });

  it('decomposes every initial and medial correctly', () => {
    const initials = [...'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ'];
    const medials = [...'ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ'];
    initials.forEach((ini, a) => {
      expect(toJamoSequence(String.fromCharCode(0xac00 + a * 588))).toEqual([ini, 'ㅏ']);
    });
    medials.forEach((med, b) => {
      expect(toJamoSequence(String.fromCharCode(0xac00 + b * 28))).toEqual(['ㄱ', med]);
    });
  });

  it('treats characters just outside the syllable block as plain characters', () => {
    expect(toJamoSequence('꯿')).toEqual(['꯿']);
    expect(toJamoSequence('힤')).toEqual(['힤']);
  });

  it('drops Korean and fullwidth punctuation and symbols', () => {
    expect(toJamoSequence('네。？！～…“”‘’·「」~')).toEqual(['ㄴ', 'ㅔ']);
  });

  it('keeps astral characters whole', () => {
    expect(toJamoSequence('𝟑시')).toEqual(['𝟑', 'ㅅ', 'ㅣ']);
  });
});

describe('levenshtein edge cases', () => {
  it('compares whole elements, not characters', () => {
    expect(levenshtein(['ㅘ'], ['ㅗ', 'ㅏ'])).toBe(2);
    expect(levenshtein(['ab'], ['a', 'b'])).toBe(2);
  });

  it('is symmetric and bounded by the longer length', () => {
    const pairs: [string, string][] = [
      ['저는학생이에요', '저는학생예요'],
      ['가', '가나다라'],
      ['', '학생'],
    ];
    for (const [x, y] of pairs) {
      const a = toJamoSequence(x);
      const b = toJamoSequence(y);
      const d = levenshtein(a, b);
      expect(levenshtein(b, a)).toBe(d);
      expect(d).toBeLessThanOrEqual(Math.max(a.length, b.length));
      expect(d).toBeGreaterThanOrEqual(Math.abs(a.length - b.length));
    }
  });
});

describe('jamoSimilarity edge cases', () => {
  it('follows 1 - dist / max(lenA, lenB) exactly', () => {
    // 가요 (ㄱㅏㅇㅛ) vs 가세요 (ㄱㅏㅅㅔㅇㅛ): 2 insertions, max 6.
    expect(jamoSimilarity('가요', '가세요')).toBeCloseTo(1 - 2 / 6);
    // 가서 (ㄱㅏㅅㅓ) vs 가요 (ㄱㅏㅇㅛ): 2 substitutions, max 4.
    expect(jamoSimilarity('가서', '가요')).toBe(0.5);
  });

  it('stays in [0, 1]', () => {
    const words = ['', '학생', '저는 학생이에요', '3시', 'ㅋㅋㅋ', '안녕하세요', '!!'];
    for (const a of words) {
      for (const b of words) {
        const s = jamoSimilarity(a, b);
        expect(s).toBeGreaterThanOrEqual(0);
        expect(s).toBeLessThanOrEqual(1);
        expect(jamoSimilarity(b, a)).toBe(s);
      }
    }
  });

  it('treats a compound vowel as one jamo', () => {
    // 과 (ㄱㅘ) vs 고 (ㄱㅗ): one substitution out of 2.
    expect(jamoSimilarity('과', '고')).toBe(0.5);
    // 닭 (ㄷㅏㄺ) vs 닥 (ㄷㅏㄱ): one substitution out of 3.
    expect(jamoSimilarity('닭', '닥')).toBeCloseTo(2 / 3);
  });

  it('is 1 for NFD vs NFC of the same text', () => {
    expect(jamoSimilarity('안녕하세요'.normalize('NFD'), '안녕하세요')).toBe(1);
  });
});

describe('gradeSpeech edge cases', () => {
  it('passes whenever similarity is at least SPEECH_PASS, and only then', () => {
    const heards = ['가밤', '아미', '학셍', '저는 학생예요', '', '우유', '가방이', '가방이요'];
    for (const heard of heards) {
      const r = gradeSpeech(heard, ['가방', '아니', '학생', '저는 학생이에요']);
      expect(r.pass).toBe(heard.trim() !== '' && r.similarity >= SPEECH_PASS);
    }
  });

  it('passes at exactly 0.8 for any k/5k distance', () => {
    // 10 jamo with 2 wrong: 가방가방 (ㄱㅏㅂㅏㅇㄱㅏㅂㅏㅇ) vs 가밤가밤.
    const r = gradeSpeech('가밤가밤', ['가방가방']);
    expect(r.similarity).toBe(0.8);
    expect(r.pass).toBe(true);
    // 15 jamo with 3 wrong.
    const r3 = gradeSpeech('가밤가밤가밤', ['가방가방가방']);
    expect(r3.similarity).toBe(0.8);
    expect(r3.pass).toBe(true);
  });

  it('fails just under 0.8', () => {
    // 가방가 (ㄱㅏㅂㅏㅇㄱㅏ, 7 jamo) vs 가밤거 (2 wrong) → 5/7 ≈ 0.714.
    expect(gradeSpeech('가밤거', ['가방가']).pass).toBe(false);
    // 9 jamo with 2 wrong → 7/9 ≈ 0.778.
    const r = gradeSpeech('학셍핵', ['학생학']);
    expect(r.similarity).toBeCloseTo(7 / 9);
    expect(r.pass).toBe(false);
    // 12 jamo with 2 wrong → 10/12 ≈ 0.833 passes.
    expect(gradeSpeech('학셍이에여', ['학생이에요']).pass).toBe(true);
  });

  it('returns similarity equal to jamoSimilarity(heard, best)', () => {
    const cases: [string, string[]][] = [
      ['저는 학생예요', ['저는 학생이에요', '전 학생이에요']],
      ['가세요', ['가요', '가서', '가세요']],
      ['안녕하세여', ['안녕하세요.']],
    ];
    for (const [heard, expected] of cases) {
      const r = gradeSpeech(heard, expected);
      expect(r.similarity).toBe(jamoSimilarity(heard, r.best));
      for (const e of expected) expect(jamoSimilarity(heard, e)).toBeLessThanOrEqual(r.similarity);
    }
  });

  it('picks a later answer only when it is strictly better', () => {
    expect(gradeSpeech('가세요', ['가요', '가서', '가세요']).best).toBe('가세요');
    expect(gradeSpeech('가', ['가요', '가서']).best).toBe('가요');
  });

  it('ignores spaces and punctuation in what was heard', () => {
    const r = gradeSpeech(' 저는, 학생 이에요!! ', ['저는 학생이에요.']);
    expect(r.similarity).toBe(1);
    expect(r.diff.every((d) => d.status === 'ok')).toBe(true);
    expect(expectedText(r.diff)).toBe('저는 학생이에요.');
  });

  it('never passes when nothing was heard, even for an empty expected answer', () => {
    const r = gradeSpeech('', ['']);
    expect(r.pass).toBe(false);
    expect(r.similarity).toBe(0);
    expect(r.best).toBe('');
    expect(r.diff).toEqual([]);
    expect(gradeSpeech('...', ['학생', '가방']).best).toBe('학생');
  });

  it('fails speech that has content when the only answer is empty', () => {
    const r = gradeSpeech('학생', ['']);
    expect(r.pass).toBe(false);
    expect(r.similarity).toBe(0);
    expect(render(r.diff)).toEqual(['학:extra', '생:extra']);
  });

  it('does not pass on recogniser digits that differ from the words', () => {
    // Out of scope to convert numbers, but this must not crash or pass wrongly.
    const r = gradeSpeech('3시', ['세 시']);
    expect(r.pass).toBe(false);
    expect(render(r.diff)).toEqual(['세:wrong', ' :ok', '시:ok']);
  });
});

describe('syllable diff edge cases', () => {
  it('always rebuilds the expected sentence from non-extra entries', () => {
    const cases: [string, string][] = [
      ['저는 학생이에요.', '저는 학생예요'],
      ['저는 학생이에요.', ''],
      ['안녕하세요?', '안녕'],
      ['네, 맞아요!', '아니요 틀려요'],
      ['이름이 뭐예요?', '이름 뭐에요'],
      ['“네”', '네네'],
    ];
    for (const [expected, heard] of cases) {
      const r = gradeSpeech(heard, [expected]);
      expect(expectedText(r.diff)).toBe(expected);
    }
  });

  it('puts every heard syllable in the diff exactly once (ok, wrong or extra)', () => {
    const r = gradeSpeech('저는요 학생이 에요 네', ['저는 학생이에요']);
    const consumed = r.diff.filter((d) => d.status === 'ok' || d.status === 'wrong' || d.status === 'extra');
    // 'ok' and 'wrong' each consume one heard syllable; 'extra' is one heard syllable.
    const contentOnly = consumed.filter((d) => !/[\s\p{P}\p{S}]/u.test(d.text));
    expect(contentOnly).toHaveLength([...'저는요학생이에요네'].length);
  });

  it('places an extra syllable where it was heard', () => {
    expect(render(gradeSpeech('저는요 학생', ['저는 학생']).diff)).toEqual([
      '저:ok',
      '는:ok',
      '요:extra',
      ' :ok',
      '학:ok',
      '생:ok',
    ]);
    expect(render(gradeSpeech('아 학생', ['학생']).diff)).toEqual(['아:extra', '학:ok', '생:ok']);
  });

  it('lines up a near-miss syllable as wrong rather than missing + extra', () => {
    expect(render(gradeSpeech('안녕하세여', ['안녕하세요']).diff)).toEqual([
      '안:ok',
      '녕:ok',
      '하:ok',
      '세:ok',
      '요:wrong',
    ]);
  });

  it('marks every syllable missing when nothing was heard, keeping spaces and punctuation ok', () => {
    expect(render(gradeSpeech('', ['네, 좋아요.']).diff)).toEqual([
      '네:missing',
      ',:ok',
      ' :ok',
      '좋:missing',
      '아:missing',
      '요:missing',
      '.:ok',
    ]);
  });

  it('collapses runs of whitespace in the expected answer', () => {
    const r = gradeSpeech('저는 학생', ['  저는   학생\t']);
    expect(render(r.diff)).toEqual(['저:ok', '는:ok', ' :ok', '학:ok', '생:ok']);
  });

  it('reports NFC text for NFD input on both sides', () => {
    const r = gradeSpeech('학셍'.normalize('NFD'), ['학생'.normalize('NFD')]);
    expect(render(r.diff)).toEqual(['학:ok', '생:wrong']);
    const extra = gradeSpeech('학생요'.normalize('NFD'), ['학생']);
    expect(render(extra.diff)).toEqual(['학:ok', '생:ok', '요:extra']);
  });

  it('uses the expected syllable as text for wrong entries', () => {
    const r = gradeSpeech('가서', ['가요']);
    expect(render(r.diff)).toEqual(['가:ok', '요:wrong']);
  });

  it('copes with long sentences', () => {
    const expected = '저는 매일 아침 일곱 시에 일어나서 학교에 가요.';
    const heard = '저는 매일 아침 일곱 시에 일어나 학교 가요';
    const r = gradeSpeech(heard, [expected]);
    expect(expectedText(r.diff)).toBe(expected);
    expect(r.diff.filter((d) => d.status === 'missing').map((d) => d.text)).toEqual(['서', '에']);
    expect(r.pass).toBe(true);
  });
});
