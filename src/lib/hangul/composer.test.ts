import { describe, expect, it } from 'vitest';
import {
  backspace,
  commit,
  composerText,
  emptyComposer,
  isComposing,
  typeChar,
  typeJamo,
  type ComposerState,
} from './composer.ts';
import { toJamo } from './jamo.ts';

function type(keys: string, from: ComposerState = emptyComposer()): ComposerState {
  return Array.from(keys).reduce(typeChar, from);
}
const text = (keys: string) => composerText(type(keys));
/** Types a word the way a 2-beolsik typist would, one jamo per key. */
const typeWord = (word: string) => composerText(toJamo(word, { splitCompounds: true }).reduce(typeJamo, emptyComposer()));

function backspaces(s: ComposerState, n: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    s = backspace(s);
    out.push(composerText(s));
  }
  return out;
}

describe('composer basics', () => {
  it('starts empty', () => {
    const s = emptyComposer();
    expect(composerText(s)).toBe('');
    expect(isComposing(s)).toBe(false);
  });
  it('builds initial + medial + final', () => {
    expect(text('ㄱ')).toBe('ㄱ');
    expect(text('ㄱㅏ')).toBe('가');
    expect(text('ㄱㅏㄱ')).toBe('각');
    expect(isComposing(type('ㄱㅏㄱ'))).toBe(true);
  });
  it('is immutable', () => {
    const a = type('ㄱㅏ');
    const before = JSON.stringify(a);
    typeJamo(a, 'ㄴ');
    backspace(a);
    commit(a);
    expect(JSON.stringify(a)).toBe(before);
  });
});

describe('compound vowels', () => {
  it('combines vowels typed in sequence', () => {
    expect(text('ㄱㅗㅏ')).toBe('과');
    expect(text('ㄱㅗㅐ')).toBe('괘');
    expect(text('ㅇㅗㅣ')).toBe('외');
    expect(text('ㅁㅜㅓ')).toBe('뭐');
    expect(text('ㄱㅜㅔ')).toBe('궤');
    expect(text('ㅅㅜㅣ')).toBe('쉬');
    expect(text('ㅇㅡㅣ')).toBe('의');
  });
  it('commits when the vowels do not combine', () => {
    expect(text('ㄱㅏㅗ')).toBe('가ㅗ');
    expect(text('ㄱㅗㅏㅣ')).toBe('과ㅣ');
  });
  it('combines lone vowels too', () => {
    expect(text('ㅗㅏ')).toBe('ㅘ');
  });
});

describe('compound finals', () => {
  it('combines every compound final', () => {
    expect(text('ㄱㅏㄱㅅ')).toBe('갃');
    expect(text('ㅇㅏㄴㅈ')).toBe('앉');
    expect(text('ㅁㅏㄴㅎ')).toBe('많');
    expect(text('ㄷㅏㄹㄱ')).toBe('닭');
    expect(text('ㅅㅏㄹㅁ')).toBe('삶');
    expect(text('ㅇㅕㄹㅂ')).toBe('엷');
    expect(text('ㄱㅗㄹㅅ')).toBe('곬');
    expect(text('ㅎㅏㄹㅌ')).toBe('핥');
    expect(text('ㅇㅡㄹㅍ')).toBe('읊');
    expect(text('ㅇㅏㄹㅎ')).toBe('앓');
    expect(text('ㄱㅏㅂㅅ')).toBe('값');
  });
  it('starts a new syllable when the consonants do not combine', () => {
    expect(text('ㄱㅏㄱㄱ')).toBe('각ㄱ');
    expect(text('ㄷㅏㄹㄱㄱ')).toBe('닭ㄱ');
    expect(text('ㄱㅏㄴㄴ')).toBe('간ㄴ');
  });
});

describe('final consonant moves to the next syllable', () => {
  it('moves a simple final', () => {
    expect(text('ㄱㅏㄱㅏ')).toBe('가가');
    expect(text('ㄱㅏㅆㅓ')).toBe('가써');
  });
  it('moves the second half of a compound final', () => {
    expect(text('ㄷㅏㄹㄱㅏ')).toBe('달가');
    expect(text('ㄱㅏㅂㅅㅓ')).toBe('갑서');
    expect(text('ㅇㅏㄴㅈㅏ')).toBe('안자');
  });
});

describe('consonants that cannot be finals', () => {
  it('start a new syllable', () => {
    expect(text('ㄱㅏㄸ')).toBe('가ㄸ');
    expect(text('ㄱㅏㄸㅏ')).toBe('가따');
    expect(text('ㅇㅏㅃㅏ')).toBe('아빠');
    expect(text('ㄱㅏㅉㅏ')).toBe('가짜');
  });
});

describe('lone jamo', () => {
  it('shows a lone vowel and commits it when the next jamo arrives', () => {
    const s = type('ㅏ');
    expect(composerText(s)).toBe('ㅏ');
    expect(isComposing(s)).toBe(true);
    expect(text('ㅏㄱ')).toBe('ㅏㄱ');
    expect(text('ㅏㄱㅏ')).toBe('ㅏ가');
    expect(text('ㅏㅓ')).toBe('ㅏㅓ');
  });
  it('keeps two consonants with no vowel separate', () => {
    expect(text('ㄱㅅ')).toBe('ㄱㅅ');
    expect(text('ㄱㅅㅏ')).toBe('ㄱ사');
  });
});

describe('typeChar with non-jamo', () => {
  it('commits the syllable and appends', () => {
    expect(text('ㄱㅏ ㄴㅏ')).toBe('가 나');
    expect(text('ㄱㅏㄱ ㅏ')).toBe('각 ㅏ');
    expect(text('ㄴㅔ?')).toBe('네?');
    expect(text('ㅅㅏ1')).toBe('사1');
    const s = type('ㄱㅏ.');
    expect(isComposing(s)).toBe(false);
    expect(s.committed).toBe('가.');
  });
  it('typeJamo with a non-jamo behaves the same', () => {
    expect(composerText(typeJamo(type('ㄱㅏ'), ' '))).toBe('가 ');
  });
  it('appends whole syllables and compound consonants that cannot start a syllable', () => {
    expect(text('ㄱㅏ한')).toBe('가한');
    expect(text('ㄳ')).toBe('ㄳ');
    expect(text('ㄱㅏㄳ')).toBe('갃');
  });
});

describe('commit', () => {
  it('finishes the current syllable', () => {
    const s = commit(type('ㅎㅏㄴ'));
    expect(s).toEqual({ committed: '한', cho: null, jung: null, jong: null });
    // A vowel after commit no longer steals the final.
    expect(composerText(typeJamo(s, 'ㅏ'))).toBe('한ㅏ');
    expect(commit(emptyComposer())).toEqual(emptyComposer());
  });
});

describe('backspace', () => {
  it('removes one jamo at a time while composing', () => {
    expect(backspaces(type('ㄱㅏㄱㅅ'), 5)).toEqual(['각', '가', 'ㄱ', '', '']);
  });
  it('splits a compound vowel', () => {
    expect(backspaces(type('ㄱㅗㅏ'), 3)).toEqual(['고', 'ㄱ', '']);
    expect(backspaces(type('ㅗㅏ'), 2)).toEqual(['ㅗ', '']);
  });
  it('splits a compound final', () => {
    expect(backspaces(type('ㄷㅏㄹㄱ'), 2)).toEqual(['달', '다']);
  });
  it('deletes the last committed character when nothing is composing', () => {
    let s = commit(type('ㅎㅏㄴㄱㅡㄹ'));
    expect(composerText(s)).toBe('한글');
    s = backspace(s);
    expect(composerText(s)).toBe('한');
    expect(isComposing(s)).toBe(false);
    s = backspace(backspace(s));
    expect(composerText(s)).toBe('');
  });
  it('only touches the composing syllable when there is committed text', () => {
    const s = type('ㅎㅏㄴㄱㅡㄹ');
    expect(backspaces(s, 4)).toEqual(['한그', '한ㄱ', '한', '']);
  });
  it('lets you keep typing after a backspace', () => {
    const s = backspace(type('ㄱㅏㄱ'));
    expect(composerText(typeJamo(s, 'ㄴ'))).toBe('간');
  });
});

describe('whole words typed jamo by jamo', () => {
  const words = [
    '한글',
    '안녕하세요',
    '읽어요',
    '괜찮아요',
    '앉아요',
    '없어요',
    '쉬워요',
    '의사',
    '닭이에요',
    '값이',
    '뭐예요',
  ];
  for (const word of words) {
    it(word, () => {
      expect(typeWord(word)).toBe(word);
    });
  }
  it('a sentence with spaces and punctuation', () => {
    expect(typeWord('안녕하세요? 저는 학생이에요.')).toBe('안녕하세요? 저는 학생이에요.');
  });
});
