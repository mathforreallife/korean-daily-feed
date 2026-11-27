import { describe, expect, it } from 'vitest';
import { findRomanization, hasLatin } from '../text.ts';
import {
  MAX_EXPLAIN_LINES,
  MAX_EXPLAIN_TIPS,
  NOT_KOREAN_LINE,
  NOTHING_HEARD_LINE,
  SOUNDS_RIGHT_LINE,
  explainMistake,
  soundTip,
  type Explanation,
} from './explain.ts';

const parts = (x: Explanation) => x.parts.map((p) => (p.heard ? `${p.text}:${p.kind}(${p.heard})` : `${p.text}:${p.kind}`));

describe('explainMistake: the jamo that differ', () => {
  it('names a wrong first consonant (the PLAN §18 example)', () => {
    const x = explainMistake('불 주세요', '물 주세요.');
    expect(x.lines).toEqual(['You said ㅂ where it should be ㅁ in 물']);
    expect(x.tips).toHaveLength(1);
    expect(x.tips[0]).toContain('ㅂ and ㅁ');
    expect(parts(x)).toEqual(['물:wrong(불)', ' 주세요.:same']);
  });

  it('names a wrong vowel', () => {
    const x = explainMistake('거요', '고요');
    expect(x.lines).toEqual(['You said ㅓ where it should be ㅗ in 고']);
    expect(x.tips[0]).toContain('ㅓ and ㅗ');
  });

  it('names a missing final consonant', () => {
    const x = explainMistake('하 잔', '한 잔');
    expect(x.lines).toEqual(['You left out the ㄴ at the end of 한']);
    expect(x.tips[0]).toContain('final ㄴ');
  });

  it('names an extra final consonant', () => {
    const x = explainMistake('갈', '가');
    expect(x.lines).toEqual(['You added ㄹ at the end of 가']);
    expect(x.tips).toHaveLength(1);
  });

  it('names a wrong final consonant', () => {
    const x = explainMistake('방', '반');
    expect(x.lines).toEqual(['You said ㅇ where it should be ㄴ at the end of 반']);
    expect(x.tips[0]).toContain('final ㄴ, ㅁ or ㅇ');
  });

  it('names a whole syllable when more than one jamo differs', () => {
    const x = explainMistake('커피 한 잔 주세요', '커피 두 잔 주세요.');
    expect(x.lines).toEqual(['You said 한 where it should be 두']);
    expect(x.tips).toEqual([]); // ㅎ/ㄷ and ㅏ/ㅜ have no tip; a final-only tip would not help
  });

  it('uses a first-consonant or vowel tip for a whole-syllable change when there is one', () => {
    const x = explainMistake('벌', '물');
    expect(x.lines).toEqual(['You said 벌 where it should be 물']);
    expect(x.tips[0]).toContain('ㅂ and ㅁ');
  });
});

describe('explainMistake: missing and extra syllables', () => {
  it('says which syllables were added (spec example)', () => {
    const x = explainMistake('가요', '가');
    expect(x.lines).toEqual(['You added 요']);
    expect(parts(x)).toEqual(['가:same', '요:extra']);
  });

  it('groups a run of missing syllables', () => {
    const x = explainMistake('안녕', '안녕하세요.');
    expect(x.lines).toEqual(['You left out 하세요']);
    expect(parts(x)).toEqual(['안녕:same', '하세요:missing', '.:same']);
    expect(x.tips[0]).toContain('every syllable');
  });

  it('names a missing particle', () => {
    const x = explainMistake('저 학생이에요', '저는 학생이에요.');
    expect(x.lines).toEqual(['You left out 는']);
  });

  it('puts an extra word after the space', () => {
    const x = explainMistake('학교에 안 가요', '학교에 가요.');
    expect(x.lines).toEqual(['You added 안']);
    expect(parts(x)).toEqual(['학교에 :same', '안:extra', '가요.:same']);
  });

  it('keeps a missing run across a space', () => {
    const x = explainMistake('물', '물 주세요.');
    expect(x.lines).toEqual(['You left out 주세요']);
  });
});

describe('explainMistake: tips for sound pairs', () => {
  const tipFor = (heard: string, expected: string) => explainMistake(heard, expected).tips[0] ?? '';

  it('plain, tense and aspirated consonants', () => {
    expect(tipFor('빵', '방')).toContain('ㅂ, ㅃ and ㅍ');
    expect(tipFor('카', '가')).toContain('ㄱ, ㄲ and ㅋ');
    expect(tipFor('따', '다')).toContain('ㄷ, ㄸ and ㅌ');
    expect(tipFor('짜', '자')).toContain('ㅈ, ㅉ and ㅊ');
    expect(tipFor('싸요', '사요')).toContain('ㅅ and ㅆ');
  });

  it('vowel pairs', () => {
    expect(tipFor('어', '여')).toContain('ㅓ and ㅕ');
    expect(tipFor('요', '여')).toContain('ㅓ and ㅗ'); // ㅛ/ㅕ: the same glide, then ㅓ/ㅗ
    expect(tipFor('구', '고')).toContain('ㅗ and ㅜ');
    expect(tipFor('개', '게')).toContain('ㅐ and ㅔ');
    expect(tipFor('그', '구')).toContain('ㅡ and ㅜ');
    expect(tipFor('의사', '이사')).toContain('ㅢ');
    expect(tipFor('아', '어')).toContain('ㅏ and ㅓ');
    expect(tipFor('과', '가')).toContain('ㅏ and ㅘ');
    expect(tipFor('왜', '외')).toContain('ㅚ, ㅙ and ㅞ');
  });

  it('ㄴ and ㄹ, ㄷ and ㄴ', () => {
    expect(tipFor('나', '라')).toContain('ㄴ and ㄹ');
    expect(tipFor('다', '나')).toContain('ㄷ and ㄴ');
  });

  it('final stops are unreleased', () => {
    expect(tipFor('밥', '박')).toContain('held, not released');
    expect(tipFor('반', '밥')).toBeTruthy();
  });

  it('gives no tip when two finals sound the same', () => {
    expect(soundTip('final', 'ㄷ', 'ㅅ')).toBeNull();
    expect(soundTip('final', 'ㄱ', 'ㅋ')).toBeNull();
  });

  it('soundTip covers each slot', () => {
    expect(soundTip('initial', 'ㅂ', 'ㅁ')).toContain('ㅂ and ㅁ');
    expect(soundTip('vowel', 'ㅗ', 'ㅓ')).toContain('ㅓ and ㅗ');
    expect(soundTip('final', 'ㅇ', 'ㄴ')).toContain('final ㄴ');
    expect(soundTip('final', 'ㄱ', 'ㄷ')).toContain('final ㄱ, ㄷ or ㅂ');
    expect(soundTip('final', '', 'ㄹ')).toContain('final ㄹ');
    expect(soundTip('final', 'ㄹ', '')).toContain('no consonant at the end');
    expect(soundTip('initial', 'ㄱ', 'ㄱ')).toBeNull();
    expect(soundTip('initial', 'ㅎ', 'ㅅ')).toBeNull();
  });
});

describe('explainMistake: order and caps', () => {
  it('caps lines at 3 and tips at 2', () => {
    const x = explainMistake('바 너 커 빵 구', '마 노 거 방 그');
    expect(x.lines).toHaveLength(MAX_EXPLAIN_LINES);
    expect(x.tips).toHaveLength(MAX_EXPLAIN_TIPS);
    expect(x.lines[0]).toBe('You said ㅂ where it should be ㅁ in 마');
    expect(x.lines[1]).toBe('You said ㅓ where it should be ㅗ in 노');
  });

  it('puts first consonants, vowels and syllables before finals', () => {
    const x = explainMistake('하 가세요', '한 가요');
    expect(x.lines).toEqual(['You added 세', 'You left out the ㄴ at the end of 한']);
  });

  it('only gives tips for mistakes it names', () => {
    const x = explainMistake('바 너 커 빵', '마 노 고 방');
    // Lines cover 마, 노, 고; the ㅂ/ㅃ tip of the 4th mistake is not given.
    expect(x.tips.join(' ')).not.toContain('ㅃ');
  });

  it('does not repeat the same line or tip', () => {
    const x = explainMistake('불 불', '물 물');
    expect(x.lines).toEqual(['You said ㅂ where it should be ㅁ in 물']);
    expect(x.tips).toHaveLength(1);
  });
});

describe('explainMistake: edge cases', () => {
  it('has nothing to say when the sentences match', () => {
    const x = explainMistake('네 맞아요', '네, 맞아요.');
    expect(x.lines).toEqual([]);
    expect(x.tips).toEqual([]);
    expect(parts(x)).toEqual(['네, 맞아요.:same']);
  });

  it('spells out numbers before comparing', () => {
    expect(explainMistake('3시예요', '세 시예요.').lines).toEqual([]);
    const x = explainMistake('커피 3잔 주세요', '커피 두 잔 주세요.');
    expect(x.lines).toEqual(['You said 세 where it should be 두']);
  });

  it('handles nothing heard', () => {
    const x = explainMistake('', '가요');
    expect(x.lines).toEqual([NOTHING_HEARD_LINE]);
    expect(x.tips).toEqual([]);
    expect(parts(x)).toEqual(['가요:missing']);
  });

  it('handles a non-Hangul character in what was heard', () => {
    const x = explainMistake('가x', '가요');
    expect(x.lines).toEqual(['You said x where it should be 요']);
  });

  it('normalises NFD input', () => {
    expect(explainMistake('물 주세요'.normalize('NFD'), '물 주세요.').lines).toEqual([]);
  });
});

describe('explainMistake: compares sounds, not spelling', () => {
  it('a transcript written as it sounds is not a mistake (liaison)', () => {
    const x = explainMistake('머거요', '먹어요.');
    expect(x.lines).toEqual([SOUNDS_RIGHT_LINE]);
    expect(x.tips).toEqual([]);
    expect(parts(x)).toEqual(['먹어요.:same']);
    expect(explainMistake('이르미 뭐예요', '이름이 뭐예요?').lines).toEqual([SOUNDS_RIGHT_LINE]);
    expect(explainMistake('오슬 사요', '옷을 사요.').lines).toEqual([SOUNDS_RIGHT_LINE]);
  });

  it('a double final before a vowel, nasal finals and ㅎ merging', () => {
    expect(explainMistake('괜찬아요', '괜찮아요.').lines).toEqual([SOUNDS_RIGHT_LINE]);
    expect(explainMistake('감사함니다', '감사합니다.').lines).toEqual([SOUNDS_RIGHT_LINE]);
    expect(explainMistake('추카해요', '축하해요.').lines).toEqual([SOUNDS_RIGHT_LINE]);
  });

  it('still names a real mistake next to a phonetic spelling', () => {
    const x = explainMistake('머고요', '먹어요.');
    expect(x.lines).toEqual(['You said ㅗ where it should be ㅓ in 어']);
    expect(x.tips[0]).toContain('ㅓ and ㅗ');
    expect(parts(x)).toEqual(['먹:same', '어:wrong(고)', '요.:same']);
  });

  it('names a consonant that should move over from the syllable before', () => {
    const x = explainMistake('이르이 뭐예요', '이름이 뭐예요?');
    expect(x.lines).toEqual(['You left out the ㅁ in 름이']);
    expect(parts(x)).toEqual(['이:same', '름이:wrong(르이)', ' 뭐예요?:same']);
    expect(explainMistake('이르비 뭐예요', '이름이 뭐예요?').lines).toEqual(['You said ㅂ where it should be ㅁ in 름이']);
    expect(explainMistake('조다', '좋다').lines).toEqual(['You said ㄷ where it should be ㅌ in 좋다']);
  });

  it('never names the silent first ㅇ as a sound', () => {
    expect(explainMistake('하이', '아이').lines).toEqual(['You added ㅎ at the start of 아']);
    expect(explainMistake('아이', '하이').lines).toEqual(['You left out the ㅎ at the start of 하']);
    for (const [h, e] of [['머고요', '먹어요.'], ['하이', '아이'], ['이르비', '이름이'], ['오 사요', '옷 사요.']] as const) {
      for (const line of explainMistake(h, e).lines) expect(line, line).not.toMatch(/should be ㅇ in/);
    }
  });

  it('names the written final, not the sound it collapses to', () => {
    expect(explainMistake('오 사요', '옷 사요.').lines).toEqual(['You left out the ㅅ at the end of 옷']);
  });

  it('says once when nothing heard was Korean', () => {
    const x = explainMistake('hello', '안녕하세요.');
    expect(x.lines).toEqual([NOT_KOREAN_LINE]);
    expect(x.tips).toEqual([]);
  });
});

describe('explainMistake: no romanization', () => {
  const cases: [string, string][] = [
    ['불 주세요', '물 주세요.'],
    ['하 잔', '한 잔'],
    ['가요', '가'],
    ['빵', '방'],
    ['카', '가'],
    ['따', '다'],
    ['짜', '자'],
    ['싸', '사'],
    ['요', '여'],
    ['구', '고'],
    ['개', '게'],
    ['그', '구'],
    ['의사', '이사'],
    ['아', '어'],
    ['과', '가'],
    ['왜', '외'],
    ['나', '라'],
    ['다', '나'],
    ['밥', '박'],
    ['갈', '가'],
    ['안녕', '안녕하세요.'],
    ['방', '반'],
    ['므', '머'],
    ['여', '예'],
    ['위', '이'],
    ['하', '아'],
    ['달', '닫'],
  ];

  it('never writes Korean in Latin letters', () => {
    for (const [heard, expected] of cases) {
      const x = explainMistake(heard, expected);
      for (const text of [...x.lines, ...x.tips]) {
        expect(findRomanization(text), text).toEqual([]);
        // Every Latin word is plain English: no stray letters like "eo" or "u".
        for (const word of text.match(/\p{Script=Latin}+(?:'\p{Script=Latin}+)?/gu) ?? []) {
          expect(word.length > 1 || ['a', 'A', 'I'].includes(word), `${word} in ${text}`).toBe(true);
          expect(/^(eo|eu|ae|oe|ui|ng|kk|tt|pp|ss|jj|ch)$/i.test(word), `${word} in ${text}`).toBe(false);
        }
      }
      for (const p of x.parts) expect(hasLatin(p.text)).toBe(false);
    }
  });
});
