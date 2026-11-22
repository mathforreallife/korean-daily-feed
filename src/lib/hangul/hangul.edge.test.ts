// Adversarial edge-case tests for the Hangul composer, jamo helpers and keymap.
import { describe, expect, it } from 'vitest';
import {
  CHO,
  COMPOUND_FINALS,
  COMPOUND_VOWELS,
  JONG,
  JUNG,
  KEYBOARD_ROWS,
  backspace,
  codeToJamo,
  commit,
  composeSyllable,
  composerText,
  decomposeSyllable,
  emptyComposer,
  isComposing,
  isConsonant,
  isSyllable,
  isVowel,
  keyToJamo,
  splitCompoundFinal,
  splitCompoundVowel,
  toJamo,
  typeChar,
  typeJamo,
  type ComposerState,
} from './index.ts';

const type = (keys: Iterable<string>, from: ComposerState = emptyComposer()): ComposerState =>
  Array.from(keys).reduce(typeChar, from);
const text = (keys: string) => composerText(type(keys));
const keysOf = (word: string) => toJamo(word, { splitCompounds: true });
const typeWord = (word: string) => composerText(type(keysOf(word)));

function deepFreeze<T>(o: T): T {
  if (o && typeof o === 'object') {
    Object.freeze(o);
    for (const v of Object.values(o)) deepFreeze(v);
  }
  return o;
}

/** Small deterministic PRNG (mulberry32) so the random tests are repeatable. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('jamo edge cases', () => {
  it('Unicode boundaries', () => {
    expect(isSyllable('가')).toBe(true);
    expect(isSyllable('힣')).toBe(true);
    expect(isSyllable('꯿')).toBe(false);
    expect(isSyllable('힤')).toBe(false);
    expect(isSyllable('')).toBe(false);
    expect(isSyllable('가나')).toBe(false);
    expect(isConsonant('ㄱ')).toBe(true);
    expect(isConsonant('ㅎ')).toBe(true);
    expect(isConsonant('ㅏ')).toBe(false);
    expect(isVowel('ㅏ')).toBe(true);
    expect(isVowel('ㅣ')).toBe(true);
    // Hangul filler and old-Hangul jamo are not modern jamo.
    expect(isVowel('ㅤ')).toBe(false);
    expect(isConsonant('ㅥ')).toBe(false);
    expect(isConsonant('㄰')).toBe(false);
    // Conjoining (U+1100 block) jamo are not compatibility jamo.
    expect(isConsonant('ᄀ')).toBe(false);
    expect(isVowel('ᅡ')).toBe(false);
    expect(isConsonant('')).toBe(false);
  });

  it('first and last syllables decompose correctly', () => {
    expect(decomposeSyllable('가')).toEqual({ cho: 'ㄱ', jung: 'ㅏ', jong: '' });
    expect(decomposeSyllable('힣')).toEqual({ cho: 'ㅎ', jung: 'ㅣ', jong: 'ㅎ' });
    expect(decomposeSyllable('ㄱ')).toBeNull();
    expect(decomposeSyllable('a')).toBeNull();
  });

  it('composeSyllable rejects jamo in the wrong slot', () => {
    expect(() => composeSyllable('ㄳ', 'ㅏ')).toThrow(RangeError);
    expect(() => composeSyllable('ㄱ', 'ㄱ')).toThrow(RangeError);
    expect(() => composeSyllable('ㅏ', 'ㅏ')).toThrow(RangeError);
    expect(() => composeSyllable('ㄱ', 'ㅏ', 'ㄸ')).toThrow(RangeError);
    expect(() => composeSyllable('ㄱ', 'ㅏ', 'ㅃ')).toThrow(RangeError);
    expect(() => composeSyllable('ㄱ', 'ㅏ', 'ㅉ')).toThrow(RangeError);
    expect(() => composeSyllable('', 'ㅏ')).toThrow(RangeError);
    expect(composeSyllable('ㄱ', 'ㅏ', '')).toBe('가');
  });

  it('table sizes and contents', () => {
    expect(CHO).toHaveLength(19);
    expect(JUNG).toHaveLength(21);
    expect(JONG).toHaveLength(28);
    expect(Object.keys(COMPOUND_VOWELS).sort()).toEqual(['ㅘ', 'ㅙ', 'ㅚ', 'ㅝ', 'ㅞ', 'ㅟ', 'ㅢ'].sort());
    expect(Object.keys(COMPOUND_FINALS).sort()).toEqual(
      ['ㄳ', 'ㄵ', 'ㄶ', 'ㄺ', 'ㄻ', 'ㄼ', 'ㄽ', 'ㄾ', 'ㄿ', 'ㅀ', 'ㅄ'].sort(),
    );
    // Every compound is made of simple, typeable jamo.
    for (const [c, [a, b]] of Object.entries(COMPOUND_VOWELS)) {
      expect(JUNG).toContain(c);
      expect(COMPOUND_VOWELS[a]).toBeUndefined();
      expect(COMPOUND_VOWELS[b]).toBeUndefined();
    }
    for (const [c, [a, b]] of Object.entries(COMPOUND_FINALS)) {
      expect(JONG).toContain(c);
      expect(CHO).toContain(a);
      expect(CHO).toContain(b);
    }
  });

  it('split helpers do not trip over Object.prototype keys', () => {
    for (const k of ['toString', 'constructor', '__proto__', 'hasOwnProperty', 'valueOf']) {
      expect(splitCompoundVowel(k)).toEqual([k]);
      expect(splitCompoundFinal(k)).toEqual([k]);
    }
  });

  it('split helpers keep double consonants and simple jamo whole', () => {
    expect(splitCompoundFinal('ㄲ')).toEqual(['ㄲ']);
    expect(splitCompoundFinal('ㅆ')).toEqual(['ㅆ']);
    expect(splitCompoundVowel('ㅒ')).toEqual(['ㅒ']);
    expect(splitCompoundVowel('ㅖ')).toEqual(['ㅖ']);
    expect(splitCompoundVowel('')).toEqual(['']);
  });

  it('toJamo passes everything else through as-is', () => {
    expect(toJamo('')).toEqual([]);
    expect(toJamo('A 1!?\n')).toEqual(['A', ' ', '1', '!', '?', '\n']);
    expect(toJamo('😀가')).toEqual(['😀', 'ㄱ', 'ㅏ']);
    expect(toJamo('ㄳㅘ')).toEqual(['ㄳ', 'ㅘ']);
    expect(toJamo('ㄳㅘ', { splitCompounds: true })).toEqual(['ㄱ', 'ㅅ', 'ㅗ', 'ㅏ']);
    expect(toJamo('뷁', { splitCompounds: true })).toEqual(['ㅂ', 'ㅜ', 'ㅔ', 'ㄹ', 'ㄱ']);
    expect(toJamo('뷁')).toEqual(['ㅂ', 'ㅞ', 'ㄺ']);
    // Decomposed (NFD) input gives the same jamo as composed input.
    expect(toJamo('읽어요'.normalize('NFD'))).toEqual(toJamo('읽어요'));
    // splitCompounds: false is the same as the default.
    expect(toJamo('괜찮아', { splitCompounds: false })).toEqual(toJamo('괜찮아'));
  });
});

describe('composer: exact requirement wording', () => {
  it('a lone vowel is shown, then committed when the next jamo arrives', () => {
    const s = type('ㅏ');
    expect(composerText(s)).toBe('ㅏ');
    expect(isComposing(s)).toBe(true);
    const t = typeJamo(s, 'ㄱ');
    expect(t.committed).toBe('ㅏ');
    expect(composerText(t)).toBe('ㅏㄱ');
    expect(text('ㅏㄱㅏ')).toBe('ㅏ가');
    // A consonant after a lone vowel never becomes its final.
    expect(text('ㅏㄴ')).toBe('ㅏㄴ');
    expect(text('ㅏㅓ')).toBe('ㅏㅓ');
  });

  it('two consonants with no vowel stay separate, even when they could be a compound', () => {
    expect(text('ㄱㅅ')).toBe('ㄱㅅ');
    expect(text('ㄹㄱ')).toBe('ㄹㄱ');
    expect(text('ㅂㅅ')).toBe('ㅂㅅ');
    expect(text('ㄴㅎ')).toBe('ㄴㅎ');
    expect(text('ㄱㄱㄱ')).toBe('ㄱㄱㄱ');
    // ...and the second one still takes the vowel.
    expect(text('ㄱㅅㅏ')).toBe('ㄱ사');
  });

  it('ㄸ ㅃ ㅉ never become finals', () => {
    for (const c of ['ㄸ', 'ㅃ', 'ㅉ']) {
      const s = type(['ㄱ', 'ㅏ', c]);
      expect(s.jong).toBeNull();
      expect(s.committed).toBe('가');
      expect(composerText(s)).toBe(`가${c}`);
      expect(composerText(typeJamo(s, 'ㅏ'))).toBe(`가${composeSyllable(c, 'ㅏ')}`);
    }
    // After a final consonant too.
    expect(text('ㄱㅏㄱㄸㅏ')).toBe('각따');
    // ㄲ and ㅆ can be finals and move as a whole.
    expect(text('ㄱㅏㄲ')).toBe('갂');
    expect(text('ㄱㅏㄲㅏ')).toBe('가까');
    expect(text('ㅇㅣㅆㅓ')).toBe('이써');
  });

  it('the final moves to the next syllable for every final', () => {
    for (const jong of JONG.slice(1)) {
      const parts = COMPOUND_FINALS[jong];
      const keep = parts ? parts[0] : '';
      const move = parts ? parts[1] : jong;
      const s = type(['ㄱ', 'ㅏ', ...splitCompoundFinal(jong), 'ㅓ']);
      expect(composerText(s)).toBe(composeSyllable('ㄱ', 'ㅏ', keep) + composeSyllable(move, 'ㅓ'));
    }
  });

  it('a final moves even when the next vowel is a compound-start', () => {
    // 곡 + ㅏ must be 고가, not 곽.
    expect(text('ㄱㅗㄱㅏ')).toBe('고가');
    expect(text('ㄱㅗㅏㄴㅏ')).toBe('과나');
  });

  it('compound vowels only combine with the immediately previous vowel', () => {
    expect(text('ㄱㅘㅏ')).toBe('과ㅏ');
    expect(text('ㄱㅗㅗ')).toBe('고ㅗ');
    expect(text('ㄱㅜㅏ')).toBe('구ㅏ');
    expect(text('ㄱㅡㅏ')).toBe('그ㅏ');
    expect(text('ㄱㅏㅣ')).toBe('가ㅣ'); // ㅏ+ㅣ is not ㅐ on 2-beolsik
    expect(text('ㄱㅓㅣ')).toBe('거ㅣ');
  });

  it('compound finals stop after two consonants', () => {
    expect(text('ㄷㅏㄹㄱㄱ')).toBe('닭ㄱ');
    expect(text('ㄷㅏㄹㄱㅅ')).toBe('닭ㅅ');
    expect(text('ㄱㅏㅂㅅㅅ')).toBe('값ㅅ');
    expect(text('ㄱㅏㄱㄱ')).toBe('각ㄱ'); // ㄱ+ㄱ is not ㄲ
    expect(text('ㄱㅏㅅㅅ')).toBe('갓ㅅ');
    expect(text('ㄱㅏㅅㄱ')).toBe('갓ㄱ'); // order matters: ㅅㄱ is not a compound
  });
});

describe('composer: non-jamo input', () => {
  it('space, digits, punctuation, Latin and emoji commit then append', () => {
    expect(text('ㄱㅏ ㄴㅏ')).toBe('가 나');
    expect(text('ㄱㅏㄱ1ㅏ')).toBe('각1ㅏ');
    expect(text('ㄷㅏㄹㄱ?ㅇㅣ')).toBe('닭?이');
    expect(composerText(type(['ㄱ', 'ㅏ', '😀', 'ㅏ']))).toBe('가😀ㅏ');
    const s = type('ㄱㅏㄱ.');
    expect(isComposing(s)).toBe(false);
    expect(s.committed).toBe('각.');
  });

  it('a whole syllable is appended and never joins with jamo around it', () => {
    expect(text('ㄱ가')).toBe('ㄱ가');
    expect(text('가ㅏ')).toBe('가ㅏ');
    expect(text('가ㄱ')).toBe('가ㄱ');
  });

  it('typeJamo with a non-jamo behaves like typeChar', () => {
    const s = type('ㄱㅏ');
    expect(typeJamo(s, ' ')).toEqual(typeChar(s, ' '));
    expect(typeJamo(s, 'x')).toEqual(typeChar(s, 'x'));
  });

  it('lone compound jamo typed directly', () => {
    expect(text('ㄱㅘ')).toBe('과');
    expect(text('ㄱㅏㄳ')).toBe('갃');
    expect(text('ㄱㅏㄳㅏ')).toBe('각사');
  });
});

describe('composer: backspace', () => {
  it('walks back the exact steps of the requirement', () => {
    let s = type('ㄱㅏㄱㅅ');
    const seen = [composerText(s)];
    while (composerText(s)) {
      s = backspace(s);
      seen.push(composerText(s));
    }
    expect(seen).toEqual(['갃', '각', '가', 'ㄱ', '']);
  });

  it('lone compound vowel and compound final inside a syllable', () => {
    expect(composerText(backspace(type('ㅗㅏ')))).toBe('ㅗ');
    expect(composerText(backspace(type('ㅇㅗㅏㅇ')))).toBe('와');
    expect(composerText(backspace(backspace(type('ㅇㅗㅏㅇ'))))).toBe('오');
    expect(composerText(backspace(type('ㄱㅏㅂㅅ')))).toBe('갑');
  });

  it('on an empty composer is a no-op', () => {
    const s = emptyComposer();
    expect(composerText(backspace(s))).toBe('');
    expect(backspace(s)).toEqual(s);
  });

  it('deletes a whole committed character (one code point, not one UTF-16 unit)', () => {
    let s = commit(type('ㅎㅏㄴㄱㅡㄹ'));
    expect(isComposing(s)).toBe(false);
    s = backspace(s);
    expect(composerText(s)).toBe('한');
    expect(isComposing(s)).toBe(false);
    s = typeChar(s, '😀');
    expect(composerText(backspace(s))).toBe('한');
  });

  it('only touches the composing syllable while composing', () => {
    const s = type('ㅎㅏㄴㄱㅡㄹ');
    expect(s.committed).toBe('한');
    const b = backspace(backspace(backspace(s)));
    expect(composerText(b)).toBe('한');
    expect(composerText(backspace(b))).toBe('');
  });

  it('undoes every keystroke of every single syllable exactly', () => {
    for (let code = 0xac00; code <= 0xd7a3; code++) {
      const syllable = String.fromCharCode(code);
      const keys = keysOf(syllable);
      const states: string[] = [''];
      let s = emptyComposer();
      for (const k of keys) {
        s = typeJamo(s, k);
        states.push(composerText(s));
      }
      expect(states.at(-1)).toBe(syllable);
      const back: string[] = [composerText(s)];
      for (let i = 0; i < keys.length; i++) {
        s = backspace(s);
        back.push(composerText(s));
      }
      if (back.join() !== [...states].reverse().join()) {
        throw new Error(`backspace mismatch for ${syllable}: ${back.join(',')}`);
      }
    }
  });
});

describe('composer: immutability', () => {
  it('emptyComposer() cannot be corrupted by a caller mutating a returned state', () => {
    const a = emptyComposer();
    try {
      a.committed = 'oops';
    } catch {
      // A frozen state is fine too.
    }
    expect(composerText(emptyComposer())).toBe('');
  });

  it('never mutates its input, even a deeply frozen one', () => {
    const inputs = ['', 'ㄱ', 'ㅏ', 'ㅗ', 'ㄱㅏ', 'ㄱㅗ', 'ㄱㅏㄱ', 'ㄷㅏㄹㄱ', 'ㅎㅏ ']
      .map((k) => deepFreeze(type(k)));
    for (const s of inputs) {
      const before = JSON.stringify(s);
      for (const ch of ['ㄱ', 'ㅅ', 'ㄸ', 'ㅏ', 'ㅣ', ' ', '가']) {
        expect(() => typeChar(s, ch)).not.toThrow();
        expect(() => typeJamo(s, ch)).not.toThrow();
      }
      expect(() => backspace(s)).not.toThrow();
      expect(() => commit(s)).not.toThrow();
      expect(JSON.stringify(s)).toBe(before);
    }
  });

  it('commit is idempotent', () => {
    const s = commit(type('ㄱㅏㄱ'));
    expect(commit(s)).toEqual(s);
    expect(composerText(commit(type('ㅏ')))).toBe('ㅏ');
    expect(composerText(commit(type('ㄱ')))).toBe('ㄱ');
  });
});

describe('composer: round-trip of real text', () => {
  const words = [
    '한글', '안녕하세요', '읽어요', '괜찮아요', '앉아요', '없어요', '쉬워요', '의사', '닭이에요', '값이', '뭐예요',
    '감사합니다', '죄송합니다', '맛있어요', '괜찮습니다', '왜요', '얘기해요', '예뻐요', '짧아요', '넓어요',
    '핥아요', '읊어요', '싫어요', '많이', '삶아요', '외워요', '웨이터', '위에', '뛰어요', '쓰레기',
    '빨리 와요!', '저는 학생이에요.', '몇 시예요?', '오늘은 2시에 가요',
  ];
  for (const w of words) {
    it(`types ${w}`, () => {
      expect(typeWord(w)).toBe(w);
    });
  }

  it('every syllable followed by every initial consonant + ㅏ', () => {
    const nexts = CHO.map((c) => composeSyllable(c, 'ㅏ'));
    for (let code = 0xac00; code <= 0xd7a3; code++) {
      const first = String.fromCharCode(code);
      for (const n of nexts) {
        const w = first + n;
        const got = typeWord(w);
        if (got !== w) throw new Error(`typed ${w} but got ${got}`);
      }
    }
  });

  it('20,000 random syllable strings round-trip', () => {
    const r = rng(12345);
    const extras = [' ', '.', '?', '1'];
    for (let n = 0; n < 20000; n++) {
      const len = 1 + Math.floor(r() * 6);
      let w = '';
      for (let i = 0; i < len; i++) {
        w += r() < 0.1
          ? (extras[Math.floor(r() * extras.length)] ?? ' ')
          : String.fromCharCode(0xac00 + Math.floor(r() * 11172));
      }
      const got = typeWord(w);
      if (got !== w) throw new Error(`typed ${w} but got ${got}`);
    }
  });
});

describe('keymap edge cases', () => {
  it('codeToJamo rejects anything that is not exactly KeyA … KeyZ', () => {
    for (const code of ['', 'Key', 'KeyAA', 'keyR', 'Keyr', 'Digit1', 'Space', 'ShiftLeft', 'Numpad1', 'Semicolon', 'IntlRo']) {
      expect(codeToJamo(code, false)).toBeNull();
      expect(codeToJamo(code, true)).toBeNull();
    }
  });

  it('keyToJamo rejects non-letters and look-alike non-ASCII letters', () => {
    for (const key of ['', 'rr', '1', ' ', 'Shift', 'Enter', 'Backspace', 'é', 'ı', 'K', 'ｒ', 'ㄱ']) {
      expect(keyToJamo(key)).toBeNull();
    }
  });

  it('covers the whole layout, shifted and unshifted, by code and by key', () => {
    const layout = 'q ㅂ w ㅈ e ㄷ r ㄱ t ㅅ y ㅛ u ㅕ i ㅑ o ㅐ p ㅔ a ㅁ s ㄴ d ㅇ f ㄹ g ㅎ h ㅗ j ㅓ k ㅏ l ㅣ z ㅋ x ㅌ c ㅊ v ㅍ b ㅠ n ㅜ m ㅡ'.split(' ');
    const shifted: Record<string, string> = { q: 'ㅃ', w: 'ㅉ', e: 'ㄸ', r: 'ㄲ', t: 'ㅆ', o: 'ㅒ', p: 'ㅖ' };
    for (let i = 0; i < layout.length; i += 2) {
      const letter = layout[i] ?? '';
      const jamo = layout[i + 1] ?? '';
      const up = letter.toUpperCase();
      expect(keyToJamo(letter)).toBe(jamo);
      expect(codeToJamo(`Key${up}`, false)).toBe(jamo);
      expect(keyToJamo(up)).toBe(shifted[letter] ?? jamo);
      expect(codeToJamo(`Key${up}`, true)).toBe(shifted[letter] ?? jamo);
    }
  });

  it('KEYBOARD_ROWS matches codeToJamo key for key', () => {
    const all = KEYBOARD_ROWS.flat();
    expect(all).toHaveLength(26);
    expect(new Set(all.map((k) => k.code)).size).toBe(26);
    for (const k of all) {
      expect(k.base).toBe(codeToJamo(k.code, false));
      expect(k.shifted).toBe(codeToJamo(k.code, true));
    }
    expect(KEYBOARD_ROWS.map((r) => r.map((k) => k.code.slice(3)).join(''))).toEqual([
      'QWERTYUIOP', 'ASDFGHJKL', 'ZXCVBNM',
    ]);
  });

  it('typed key strings build words through the composer', () => {
    const typeKeys = (keys: string) =>
      composerText(Array.from(keys).reduce((s, k) => typeChar(s, keyToJamo(k) ?? k), emptyComposer()));
    expect(typeKeys('gksrmf')).toBe('한글');
    expect(typeKeys('dkssudgktpdy')).toBe('안녕하세요');
    expect(typeKeys('dlfrdjdy')).toBe('읽어요');
    expect(typeKeys('RkaRk')).toBe('깜까'); // shift letters: ㄲ ㅏ ㅁ ㄲ ㅏ
    expect(typeKeys('dhkd')).toBe('왕');
    expect(typeKeys('dO')).toBe('얘');
    expect(typeKeys('dP')).toBe('예');
    expect(typeKeys('rk rk')).toBe('가 가');
    expect(typeKeys('Ekfkdy')).toBe('따라요');
    // Shift on a key with no shifted jamo gives the base jamo.
    expect(typeKeys('GKS')).toBe('한');
  });
});
