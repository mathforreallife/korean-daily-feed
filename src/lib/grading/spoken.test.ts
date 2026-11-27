import { describe, expect, it } from 'vitest';
import { SPEECH_PASS } from './similarity.ts';
import {
  SPOKEN_CLOSE,
  SPOKEN_CORRECT,
  SPOKEN_MAX_CHARS,
  gradeSpoken,
  normalizeSpoken,
  spokenBand,
  spokenVariantFor,
  type SpokenBand,
} from './spoken.ts';

const render = (g: ReturnType<typeof gradeSpoken>) => g.diff.map((d) => `${d.text}:${d.status}`);

// Step 6 spec §2, measured at 54cd575; with the PLAN §18 thresholds.
// [expected, heard, similarity (3 dp), band, exact]
const TABLE: [string, string, number, SpokenBand, boolean][] = [
  ['저는 학생이에요.', '저는 학생이에요', 1, 'correct', true],
  ['저는 학생이에요.', '저는 학생이예요', 0.941, 'correct', false],
  ['이거 얼마예요?', '이거 얼마에요', 0.923, 'correct', false],
  ['안녕하세요.', '안녕하세여', 0.917, 'correct', false],
  ['물 주세요.', '불 주세요', 0.889, 'correct', false],
  ['커피 두 잔 주세요.', '커피 2잔 주세요', 1, 'correct', true],
  ['저는 학생이에요.', '저 학생이에요', 0.824, 'correct', false],
  ['커피 두 잔 주세요.', '커피 한 잔 주세요', 0.813, 'correct', false],
  ['어디에 가요?', '어디 가요', 0.8, 'correct', false],
  ['학교에 가요.', '학교에 안 가요', 0.786, 'close', false],
  ['학교에 가요.', '학교에 갔어요', 0.786, 'close', false],
  ['세 시예요.', '3시예요', 1, 'correct', true],
  ['가요', '과요', 0.75, 'close', false],
  ['저는 학생이에요.', '저는 학생입니다', 0.722, 'close', false],
  ['저는 학생이에요.', '저는 선생님이에요', 0.7, 'close', false],
  ['가요', '가세요', 0.667, 'close', false],
  ['물 주세요.', '물 줘요', 0.667, 'close', false],
  ['가요', '가서', 0.5, 'wrong', false],
  ['안녕하세요.', '안녕', 0.5, 'wrong', false],
  ['세 시예요.', '3:00예요', 1, 'correct', true],
];

describe('spoken thresholds (PLAN §18)', () => {
  it('are 0.80 and 0.60', () => {
    expect(SPOKEN_CORRECT).toBe(0.8);
    expect(SPOKEN_CORRECT).toBe(SPEECH_PASS);
    expect(SPOKEN_CLOSE).toBe(0.6);
  });

  it('gives exactly one band, including on the boundaries', () => {
    expect(spokenBand(1)).toBe('correct');
    expect(spokenBand(0.8)).toBe('correct');
    expect(spokenBand(1 - 3 / 15)).toBe('correct'); // 0.8 in floating point
    expect(spokenBand(1 - 2 / 10)).toBe('correct');
    expect(spokenBand(0.7999)).toBe('close');
    expect(spokenBand(0.6)).toBe('close');
    expect(spokenBand(1 - 4 / 10)).toBe('close');
    expect(spokenBand(0.5999)).toBe('wrong');
    expect(spokenBand(0)).toBe('wrong');
  });
});

describe('gradeSpoken: the spec §2 table', () => {
  it.each(TABLE)('%s / heard %s → %f %s', (expected, heard, sim, band, exact) => {
    const g = gradeSpoken([heard], [expected]);
    expect(g.similarity).toBeCloseTo(sim, 3);
    expect(g.band).toBe(band);
    expect(g.exact).toBe(exact);
    expect(g.best).toBe(expected);
    expect(g.heard).toBe(heard);
  });

  it('agrees with the 0.80 boundary exactly (어디 가요)', () => {
    const g = gradeSpoken(['어디 가요'], ['어디에 가요?']);
    expect(g.band).toBe('correct');
    expect(g.exact).toBe(false);
  });
});

describe('gradeSpoken: alternatives and expected answers', () => {
  it('takes the best of every alternative × expected answer', () => {
    const g = gradeSpoken(['가서', '가세요', '가요'], ['가세요', '가요']);
    expect(g.similarity).toBe(1);
    expect(g.heard).toBe('가세요');
    expect(g.best).toBe('가세요');
    expect(g.band).toBe('correct');
  });

  it('prefers the earlier alternative on a tie', () => {
    const g = gradeSpoken(['물 주세요', '물 주세요!'], ['물 주세요.']);
    expect(g.heard).toBe('물 주세요');
  });

  it('then the earlier expected answer on a tie', () => {
    const g = gradeSpoken(['가'], ['가요', '가서']);
    expect(g.best).toBe('가요');
    const h = gradeSpoken(['가'], ['가서', '가요']);
    expect(h.best).toBe('가서');
  });

  it('a later alternative can win', () => {
    const g = gradeSpoken(['가서', '가요'], ['가요']);
    expect(g.heard).toBe('가요');
    expect(g.exact).toBe(true);
  });

  it('skips empty alternatives', () => {
    const g = gradeSpoken(['', '가요'], ['가요']);
    expect(g.heard).toBe('가요');
    expect(g.band).toBe('correct');
  });

  it('returns the expected answer as given, not normalised', () => {
    const g = gradeSpoken(['네 맞아요'], ['  네,  맞아요.  ']);
    expect(g.best).toBe('  네,  맞아요.  ');
    expect(g.exact).toBe(true);
  });

  it('is wrong with no expected answers', () => {
    const g = gradeSpoken(['가요'], []);
    expect(g.band).toBe('wrong');
    expect(g.similarity).toBe(0);
    expect(g.best).toBe('');
  });
});

describe('gradeSpoken: empty', () => {
  it('is empty when nothing counts as speech', () => {
    for (const heard of [[], [''], ['', '  ', '.'], ['?!…'], ['\n가요']]) {
      const g = gradeSpoken(heard, ['가요']);
      expect(g.band).toBe('empty');
      expect(g.similarity).toBe(0);
      expect(g.heard).toBe('');
      expect(g.diff).toEqual([]);
      expect(g.exact).toBe(false);
    }
  });
});

describe('gradeSpoken: normalisation and numbers', () => {
  it('ignores punctuation and spacing', () => {
    expect(gradeSpoken(['네 맞아요'], ['네, 맞아요.']).exact).toBe(true);
    expect(gradeSpoken(['두잔'], ['두 잔']).exact).toBe(true);
    expect(gradeSpoken(['  네   맞아요  '], ['네, 맞아요.']).heard).toBe('네 맞아요');
  });

  it('normalises to NFC', () => {
    const decomposed = '가요'.normalize('NFD');
    const g = gradeSpoken([decomposed], ['가요']);
    expect(g.exact).toBe(true);
    expect(g.heard).toBe('가요');
  });

  it('keeps the digits in heard but compares the spelt-out number', () => {
    const g = gradeSpoken(['커피 2잔 주세요'], ['커피 두 잔 주세요.']);
    expect(g.heard).toBe('커피 2잔 주세요');
    expect(g.exact).toBe(true);
    expect(render(g).every((d) => d.endsWith(':ok'))).toBe(true);
  });

  it('accepts 3:30 as 세 시 반 and as 세 시 삼십 분', () => {
    expect(gradeSpoken(['3:30이에요'], ['세 시 반이에요.']).exact).toBe(true);
    expect(gradeSpoken(['3:30이에요'], ['세 시 삼십 분이에요.']).exact).toBe(true);
  });

  it('uses only the first line and caps the length', () => {
    expect(normalizeSpoken('가요\n가서')).toBe('가요');
    expect(normalizeSpoken('가'.repeat(300))).toHaveLength(SPOKEN_MAX_CHARS);
    expect(gradeSpoken(['가'.repeat(300)], ['가']).heard).toHaveLength(SPOKEN_MAX_CHARS);
  });
});

describe('gradeSpoken: diff', () => {
  it('marks a wrong syllable', () => {
    expect(render(gradeSpoken(['불 주세요'], ['물 주세요.']))).toEqual([
      '물:wrong', ' :ok', '주:ok', '세:ok', '요:ok', '.:ok',
    ]);
  });

  it('marks a missing syllable', () => {
    expect(render(gradeSpoken(['안녕'], ['안녕하세요.']))).toEqual([
      '안:ok', '녕:ok', '하:missing', '세:missing', '요:missing', '.:ok',
    ]);
  });

  it('marks an extra syllable', () => {
    expect(render(gradeSpoken(['가세요'], ['가요']))).toEqual(['가:ok', '세:extra', '요:ok']);
  });

  it('diffs against the spelt-out number', () => {
    const g = gradeSpoken(['커피 3잔 주세요'], ['커피 두 잔 주세요.']);
    expect(g.diff.find((d) => d.status === 'wrong')?.text).toBe('두');
    expect(g.diff.some((d) => /\d/.test(d.text))).toBe(false);
  });
});

describe('spokenVariantFor', () => {
  it('picks the number reading closest to the expected answer', () => {
    expect(spokenVariantFor('3시예요', '세 시예요.')).toBe('세시예요');
    expect(spokenVariantFor('30분', '서른 분')).toBe('서른분');
  });

  it('returns other text normalised', () => {
    expect(spokenVariantFor('  가요\n가서 ', '가요')).toBe('가요');
  });
});
