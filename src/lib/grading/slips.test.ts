// Small slips in typed answers count as half right (PLAN §17).
import { describe, expect, it } from 'vitest';
import { ALMOST_NOTE, analyzeSlips, charSlip, gradeTyped, isConsonantFamily, isLookalikeVowel } from './index.ts';
import { PARTICLES, WHOLE_WORDS } from './slips.ts';
import { createWordIndex, matchWord, type WordEntry } from '../vocab/lookup.ts';
import wordsJson from '../../../data/words.json';

const BANK = (wordsJson as { words: WordEntry[] }).words;
const bankIndex = createWordIndex(BANK);
/** The word bank as the grader's real-word test (what the player can pass). */
const isWord = (w: string) => matchWord(bankIndex, w) !== null;

/** The diff as text with the wrong runs in [brackets]. */
function marked(given: string, accepted: string[]): string | null {
  const r = gradeTyped(given, accepted);
  if (!r.almost) return null;
  return r.diff.map((d) => (d.wrong ? `[${d.text}]` : d.text)).join('');
}

const almost = (given: string, accepted: string | string[]) =>
  gradeTyped(given, Array.isArray(accepted) ? accepted : [accepted]).almost;

describe('look-alike letters', () => {
  it('pairs the look-alike vowels both ways', () => {
    for (const [a, b] of [
      ['ㅓ', 'ㅕ'], ['ㅗ', 'ㅛ'], ['ㅜ', 'ㅠ'], ['ㅏ', 'ㅑ'], ['ㅐ', 'ㅔ'], ['ㅒ', 'ㅖ'],
    ] as const) {
      expect(isLookalikeVowel(a, b), `${a}/${b}`).toBe(true);
      expect(isLookalikeVowel(b, a), `${b}/${a}`).toBe(true);
    }
  });

  it('does not pair other vowels (only the PLAN §17 pairs are look-alikes)', () => {
    for (const [a, b] of [
      ['ㅏ', 'ㅓ'], ['ㅡ', 'ㅜ'], ['ㅣ', 'ㅢ'], ['ㅏ', 'ㅏ'], ['ㅘ', 'ㅝ'], ['ㅗ', 'ㅜ'],
      ['ㅔ', 'ㅖ'], ['ㅐ', 'ㅒ'], ['ㅓ', 'ㅗ'], ['ㅕ', 'ㅛ'], ['ㅙ', 'ㅚ'], ['ㅚ', 'ㅞ'],
    ] as const) {
      expect(isLookalikeVowel(a, b), `${a}/${b}`).toBe(false);
    }
  });

  it('groups plain, tense and aspirated consonants', () => {
    for (const [a, b] of [['ㄱ', 'ㄲ'], ['ㄱ', 'ㅋ'], ['ㄲ', 'ㅋ'], ['ㄷ', 'ㅌ'], ['ㄸ', 'ㄷ'], ['ㅂ', 'ㅍ'], ['ㅃ', 'ㅂ'], ['ㅅ', 'ㅆ'], ['ㅈ', 'ㅊ'], ['ㅉ', 'ㅈ']] as const) {
      expect(isConsonantFamily(a, b), `${a}/${b}`).toBe(true);
    }
    for (const [a, b] of [['ㄱ', 'ㅇ'], ['ㄴ', 'ㄹ'], ['ㅅ', 'ㅈ'], ['ㄷ', 'ㅅ'], ['ㄱ', 'ㄱ'], ['ㄱ', '']] as const) {
      expect(isConsonantFamily(a, b), `${a}/${b}`).toBe(false);
    }
  });
});

describe('charSlip', () => {
  it('classifies one change in a syllable', () => {
    expect(charSlip('저', '져')).toBe('soft'); // ㅓ/ㅕ
    expect(charSlip('요', '여')).toBe('hard'); // ㅛ/ㅕ is not a PLAN look-alike: one other letter
    expect(charSlip('가', '까')).toBe('soft'); // ㄱ/ㄲ
    expect(charSlip('학', '하')).toBe('soft'); // missing final
    expect(charSlip('가', '각')).toBe('soft'); // extra final
    expect(charSlip('했', '햇')).toBe('soft'); // ㅆ/ㅅ final
    expect(charSlip('없', '업')).toBe('soft'); // half of a double final
    expect(charSlip('가', '와')).toBe(null); // ㄱ→ㅇ and ㅏ→ㅘ: two changes
    expect(charSlip('가', '아')).toBe('hard'); // ㄱ→ㅇ
    expect(charSlip('어', '아')).toBe('hard'); // ㅓ→ㅏ
    expect(charSlip('관', '간')).toBe('hard'); // ㅘ missing one key
    expect(charSlip('은', '을')).toBe('hard'); // ㄴ→ㄹ final
    expect(charSlip('저', '쳐')).toBe(null); // two changes, even if both look alike
    expect(charSlip('요', 'ㅛ')).toBe('hard'); // a lone vowel: one key missing
    expect(charSlip('가', 'a')).toBe(null);
    expect(charSlip(',', '.')).toBe('soft');
    expect(charSlip('가', '가')).toBe(null);
  });
});

describe('gradeTyped: almost (half right)', () => {
  it('accepts the learner’s real 여/어 slips', () => {
    expect(marked('져는', ['저는'])).toBe('[저]는');
    expect(marked('져는 학생이에요', ['저는 학생이에요.'])).toBe('[저]는 학생이에요.');
    expect(marked('먹여요', ['먹어요'])).toBe('먹[어]요');
    expect(marked('사과를 먹여요', ['사과를 먹어요.'])).toBe('사과를 먹[어]요.');
  });

  it('accepts 요 typed as 여 and the other look-alike vowels', () => {
    // ㅛ/ㅕ is not a look-alike pair: a hard slip, which a short answer may have too.
    expect(marked('가여', ['가요'])).toBe('가[요]');
    expect(marked('저는 학생이에여', ['저는 학생이에요'])).toBe('저는 학생이에[요]');
    expect(marked('감사합니다', ['감사합니다'])).toBeNull(); // correct, not almost
    expect(almost('감샤합니다', '감사합니다')).toBe(true); // ㅏ/ㅑ
    expect(almost('내', '네')).toBe(true); // ㅐ/ㅔ (one syllable allows one slip)
    expect(almost('규', '구')).toBe(true); // ㅜ/ㅠ
    expect(almost('얘기', '예기')).toBe(true); // ㅒ/ㅖ
  });

  it('another vowel change is a hard slip (one other letter), in short answers too', () => {
    expect(marked('오디', ['어디'])).toBe('[어]디');
    expect(almost('거기', '고기')).toBe(true); // letters only: no word bank given
    expect(almost('웨요', '왜요')).toBe(false); // ㅙ → ㅞ is two keys
  });

  it('never calls the copula 이에요/예요 mixed up a slip', () => {
    expect(almost('저는 지수에요', '저는 지수예요')).toBe(false);
    expect(almost('제 이름은 지수에요', '제 이름은 지수예요')).toBe(false);
    expect(almost('학생이예요', '학생이에요')).toBe(false);
    expect(almost('저는 학생이예요', '저는 학생이에요')).toBe(false);
    expect(gradeTyped('저는 지수에요', ['저는 지수예요.']).note).toBeNull();
    // Another slip in the same answer is still a slip.
    expect(almost('져는 지수예요', '저는 지수예요')).toBe(true);
  });

  it('accepts plain/tense/aspirated consonants', () => {
    expect(marked('까요', ['가요'])).toBe('[가]요');
    expect(almost('커피 주세요', '커피 쭈세요')).toBe(true);
    expect(almost('빵 주세요', '팡 주세요')).toBe(true);
    expect(almost('어디 갔어요', '어디 갓어요')).toBe(true);
  });

  it('accepts a missing or extra final consonant', () => {
    expect(marked('하생', ['학생'])).toBe('[학]생');
    expect(marked('저는 하생이에요', ['저는 학생이에요'])).toBe('저는 [학]생이에요');
    expect(almost('업어요', '없어요')).toBe(true);
    expect(almost('물 주세요', '무 주세요')).toBe(true);
  });

  it('marks each slip in a longer answer, up to 2', () => {
    expect(marked('져는 하생이에요', ['저는 학생이에요.'])).toBe('[저]는 [학]생이에요.');
    expect(gradeTyped('져는 하생이에요', ['저는 학생이에요.']).slips).toBe(2);
    // Three slips is too many.
    expect(almost('져는 하생이예요', '저는 학생이에요.')).toBe(false);
  });

  it('allows at most 1 slip per 4 syllables', () => {
    // 2 syllables: 1 slip.
    expect(almost('져너', '저는')).toBe(false);
    // 4 syllables: still 1.
    expect(almost('교마워요', '고마워요')).toBe(true);
    expect(almost('교먀워요', '고마워요')).toBe(false);
    // 5 syllables: 2.
    expect(almost('감샤합니댜', '감사합니다')).toBe(true);
    expect(almost('먹여여', '먹어요')).toBe(false);
    expect(almost('먀셔요', '마셔요')).toBe(true);
    expect(almost('먀셔여', '마셔요')).toBe(false);
  });

  it('only one slip per syllable', () => {
    expect(almost('쳐는 학생이에요', '저는 학생이에요')).toBe(false); // ㅈ→ㅊ and ㅓ→ㅕ in one syllable
  });

  it('ignores spacing, as the correct rule does', () => {
    expect(marked('져는학생이에요', ['저는 학생이에요.'])).toBe('[저]는 학생이에요.');
  });

  it('punctuation inside the answer is never a slip', () => {
    // Only the comma differs: correct, with a note (not half right).
    expect(gradeTyped('네 학생이에요', ['네, 학생이에요.'])).toMatchObject({
      correct: true,
      almost: false,
      note: 'Correct! Watch the punctuation: 네, 학생이에요.',
    });
    expect(gradeTyped('네, 맞아요', ['네 맞아요'])).toMatchObject({ correct: true, almost: false });
    // A real slip with a comma difference: the diff marks the slip only, never a correct syllable.
    expect(marked('네, 하생이에요', ['네 학생이에요'])).toBe('네 [학]생이에요');
    expect(marked('네 하생이에요', ['네, 학생이에요.'])).toBe('네, [학]생이에요.');
    expect(gradeTyped('네, 하생이에요', ['네 학생이에요']).slips).toBe(1);
  });

  it('allows one other wrong letter at any length (PLAN §17: 1 slip per 4 syllables)', () => {
    expect(almost('와요', '가요')).toBe(false); // ㄱ → ㅇ and ㅏ → ㅘ: two keys
    expect(marked('아요', ['가요'])).toBe('[가]요');
    expect(marked('먹아요', ['먹어요'])).toBe('먹[어]요');
    expect(marked('친그', ['친구'])).toBe('친[구]');
    expect(almost('물', '눌')).toBe(true);
    // Still only one slip in 1–4 syllables.
    expect(almost('친그야', '친구예요')).toBe(false);
    expect(almost('아요', '가요요')).toBe(false);
    // Long enough: one wrong letter is a slip.
    expect(marked('저는 학생이에어', ['저는 학생이에요'])).toBe('저는 학생이에[요]');
    expect(almost('학교에 갔어요', '학교에 갔아요')).toBe(true);
    // ...but only one.
    expect(almost('핟교에 갔아요', '학교에 갔어요')).toBe(false);
    expect(gradeTyped('핟교에 갔아요', ['학교에 갔어요']).slips).toBe(0);
    // A hard slip and a soft one together are fine in a long answer.
    expect(gradeTyped('학꾜에 갔아요', ['학교에 갔어요']).slips).toBe(2);
  });

  it('allows one extra or missing key that moves the syllable split, at any length', () => {
    expect(marked('사과를 머거요', ['사과를 먹어요'])).toBe('사과를 [먹어]요');
    // The review's short 요-form answers: one key each.
    expect(marked('머거요', ['먹어요'])).toBe('[먹어]요');
    expect(marked('이써요', ['있어요'])).toBe('[있어]요');
    expect(marked('좋ㅏ요', ['좋아요'])).toBe('좋[아]요');
    expect(marked('살암', ['사람'])).toBe('[사람]');
    expect(gradeTyped('이써요', ['있어요']).slips).toBe(1);
    expect(almost('저는 학ㅅㅇ이에요', '저는 학생이에요')).toBe(true); // vowel key missed
    expect(almost('저는 학생ㅇ이에요', '저는 학생이에요')).toBe(true); // a stray key
    expect(almost('저는 학생이에ㅛ', '저는 학생이에요')).toBe(true); // ㅇ missed
  });

  it('never treats a particle swap as a slip', () => {
    expect(almost('학생는 바빠요', '학생은 바빠요')).toBe(false);
    expect(almost('저은 학생이에요', '저는 학생이에요')).toBe(false);
    expect(almost('책를 읽어요', '책을 읽어요')).toBe(false);
    expect(almost('학교의 가요', '학교에 가요')).toBe(false);
    expect(almost('저가 학생이에요', '저는 학생이에요')).toBe(false);
    expect(almost('학생을 바빠요', '학생은 바빠요')).toBe(false);
    expect(almost('친구과 가요', '친구와 가요')).toBe(false);
    expect(almost('학교에 와', '학교에 가')).toBe(false);
    // Without the space too.
    expect(almost('학생는바빠요', '학생은 바빠요')).toBe(false);
  });

  it('a particle-like last syllable that is part of the word is not a particle', () => {
    // 사과 → 사가: the ㅗ of ㅘ missed, a one-key slip, not 과 swapped for 가.
    expect(marked('사가 주세요', ['사과 주세요'])).toBe('사[과] 주세요');
    expect(almost('사고 주세요', '사과 주세요')).toBe(true);
    expect(almost('아의예요', '아이예요')).toBe(true); // ㅢ: one extra key
    expect(almost('누과예요', '누가예요')).toBe(true);
    // A real particle after the word is still guarded.
    expect(almost('사과가 좋아요', '사과는 좋아요')).toBe(false);
    expect(almost('아이은 바빠요', '아이는 바빠요')).toBe(false);
    expect(almost('학생는 바빠요', '학생은 바빠요')).toBe(false);
    // A particle after a one-syllable word or after a whole word is still a particle.
    expect(almost('제과 해요', '제가 해요')).toBe(false);
    expect(almost('나이과 많아요', '나이가 많아요')).toBe(false);
    expect(almost('물를 주세요', '물을 주세요')).toBe(false);
    // The copula guard still holds after a whole word.
    expect(almost('아이에요', '아이예요')).toBe(false);
  });

  it('WHOLE_WORDS has every bank word that ends in a particle-like syllable', () => {
    // A new bank word like 가게 must be listed, or a slip on its last syllable reads as a particle swap.
    const words = BANK.flatMap((w) => w.hangul.normalize('NFC').trim().split(/\s+/u));
    const missing = words.filter((w) => w.length >= 2 && PARTICLES.has(w.slice(-1)) && !WHOLE_WORDS.has(w));
    expect(missing).toEqual([]);
  });

  it('still allows a look-alike slip right next to a particle', () => {
    expect(almost('학교애 가요', '학교에 가요')).toBe(true); // 애 is not a particle
    expect(almost('져는 학생이에요', '저는 학생이에요')).toBe(true);
  });

  it('never accepts a missing or extra syllable', () => {
    expect(almost('가세요', '가요')).toBe(false);
    expect(almost('가서', '가요')).toBe(false);
    expect(almost('가', '가요')).toBe(false);
    expect(almost('가요요', '가요')).toBe(false);
    expect(almost('학생에요', '학생이에요')).toBe(false);
    expect(almost('저는 학생이에요 저는', '저는 학생이에요')).toBe(false);
  });

  it('does not call unrelated or non-Korean answers almost', () => {
    expect(almost('hello', '안녕하세요')).toBe(false);
    expect(almost('안녕히 가세요', '안녕하세요')).toBe(false);
    expect(almost('ㅋㅋ', '네')).toBe(false);
  });

  it('returns the full shape', () => {
    expect(gradeTyped('먹여요', ['먹어요.'])).toEqual({
      correct: false,
      spacingOnly: false,
      matched: null,
      note: ALMOST_NOTE,
      almost: true,
      closest: '먹어요.',
      diff: [
        { text: '먹', wrong: false },
        { text: '어', wrong: true },
        { text: '요.', wrong: false },
      ],
      slips: 1,
    });
  });

  it('a correct or fully wrong answer is never almost', () => {
    for (const [g, a] of [['먹어요', '먹어요'], ['먹 어요', '먹어요'], ['', '먹어요'], ['자요', '먹어요']] as const) {
      const r = gradeTyped(g, [a]);
      expect(r.almost).toBe(false);
      expect(r.closest).toBeNull();
      expect(r.diff).toEqual([]);
      expect(r.slips).toBe(0);
    }
  });

  it('picks the accepted answer with the fewest slips, as written', () => {
    const r = gradeTyped('전 학셍이에요', ['저는 학생이에요.', '전 학생이에요.']);
    expect(r.almost).toBe(true);
    expect(r.closest).toBe('전 학생이에요.');
    expect(r.slips).toBe(1);
    // A soft slip beats a hard one at the same count.
    const s = gradeTyped('저는 학생이에어', ['저는 학생이에오', '저는 학생이에요']);
    expect(s.closest).toBe('저는 학생이에오'); // ㅓ/ㅗ is soft
  });

  it('works with NFD and messy accepted answers, and the diff text is the tidied answer', () => {
    const r = gradeTyped('먹여요', ['  먹어요 .'.normalize('NFD')]);
    expect(r.almost).toBe(true);
    expect(r.diff.map((d) => d.text).join('')).toBe('먹어요 .');
  });
});

describe('gradeTyped with the word bank (isWord)', () => {
  const almostBank = (given: string, accepted: string) => gradeTyped(given, [accepted], { isWord }).almost;

  it('a hard slip that makes a different real word stays wrong', () => {
    expect(almostBank('거기', '고기')).toBe(false); // 'there' for 'meat'
    expect(almostBank('너', '노')).toBe(false); // 너 is a word
    expect(almostBank('자요', '사요')).toBe(false); // sleep for buy
    expect(almostBank('사과를 자요', '사과를 사요')).toBe(false); // long answers too
    expect(almostBank('어디 자요', '어디 가요')).toBe(false);
  });

  it('a hard slip that makes a different form of the word stays wrong', () => {
    expect(almostBank('먹아요', '먹어요')).toBe(false); // a real stem + ending: a grammar mistake
  });

  it('a hard slip that makes no word is still a slip', () => {
    expect(almostBank('머거요', '먹어요')).toBe(true);
    expect(almostBank('이써요', '있어요')).toBe(true);
    expect(almostBank('좋ㅏ요', '좋아요')).toBe(true);
    expect(almostBank('친그', '친구')).toBe(true);
    expect(almostBank('살암', '사람')).toBe(true);
    expect(almostBank('오디', '어디')).toBe(true);
  });

  it('never blocks soft slips (PLAN §17 lists them as slips even when the result is a word)', () => {
    expect(almostBank('내', '네')).toBe(true);
    expect(almostBank('져는 학생이에요', '저는 학생이에요')).toBe(true);
  });

  it('only the word the hard slip is in counts, not the real words typed right around it', () => {
    // 저는 is a real word, typed as in the answer; the slip is in 학생이에어, no word.
    expect(almostBank('저는 학생이에어', '저는 학생이에요')).toBe(true);
    expect(almostBank('친구를 머거요', '친구를 먹어요')).toBe(true);
  });

  it('wrong-but-real forms with a different syllable count are never slips', () => {
    for (const g of ['가세요', '가서', '가', '가요요']) expect(almostBank(g, '가요'), g).toBe(false);
  });
});

describe('analyzeSlips', () => {
  it('returns null for an exact match and for text with no syllables', () => {
    expect(analyzeSlips('가요', '가요')).toBeNull();
    expect(analyzeSlips('abc', 'abd')).toBeNull();
  });

  it('marks the neighbour of an extra key typed at the end', () => {
    const r = analyzeSlips('저는 학생이에요ㅇ', '저는 학생이에요');
    expect(r?.slips).toBe(1);
    expect(r?.hard).toBe(1);
    expect(r?.diff.at(-1)).toEqual({ text: '요', wrong: true });
  });
});
