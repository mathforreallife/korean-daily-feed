// Explaining a spoken mistake (PLAN §18 "Explain after 2 misses").
//
// Right after the second miss, the app shows what was heard next to the right
// sentence with the wrong sounds highlighted, says in plain English which
// sound was off ("You said ㅂ where it should be ㅁ in 물") and gives a short
// tip for that sound pair. This module builds all three from a syllable
// alignment followed by a jamo comparison of each mismatched syllable
// (first consonant, vowel, final consonant).
//
// Hangul only, never romanization: sounds are named by their Hangul letter and
// tips describe the mouth, not Latin spellings.

import { spokenVariantFor } from '../grading/spoken.ts';
import { decomposeSyllable } from '../hangul/jamo.ts';

export type ExplainPartKind = 'same' | 'wrong' | 'missing' | 'extra';

export interface ExplainPart {
  /** Text of the right sentence ('same', 'wrong', 'missing') or of what was heard ('extra'). */
  text: string;
  kind: ExplainPartKind;
  /** For 'wrong' parts: the syllables that were heard in their place. */
  heard?: string;
}

export interface Explanation {
  /** The right sentence, split into runs, plus any extra syllables where they were said. */
  parts: ExplainPart[];
  /** Up to MAX_EXPLAIN_LINES plain-English lines, most important first. */
  lines: string[];
  /** Up to MAX_EXPLAIN_TIPS short pronunciation tips for the sounds that were off. */
  tips: string[];
}

export const MAX_EXPLAIN_LINES = 3;
export const MAX_EXPLAIN_TIPS = 2;

export const NOTHING_HEARD_LINE = "I didn't catch anything that time";
/** What was heard has no Hangul at all (another language, or noise). */
export const NOT_KOREAN_LINE = "That didn't sound like Korean";
/** The spelling differs but every sound was right (e.g. 머거요 for 먹어요). */
export const SOUNDS_RIGHT_LINE = 'Every sound was right, it just wasn’t clear enough. Say it again a little slower and more clearly.';

/** Spaces, punctuation and symbols: not part of what was said. */
const IGNORED = /[\s\p{P}\p{S}]/u;
/** Hangul syllables and letters. */
const HANGUL = /[\u1100-\u11FF\u3130-\u318F\uAC00-\uD7A3]/u;
const EPS = 1e-9;

// ---------------------------------------------------------------- tips

type Slot = 'initial' | 'vowel' | 'final';

/** Plain / tense / aspirated series ('' where a series has no aspirated letter). */
const SERIES: readonly (readonly [string, string, string])[] = [
  ['ㄱ', 'ㄲ', 'ㅋ'],
  ['ㄷ', 'ㄸ', 'ㅌ'],
  ['ㅂ', 'ㅃ', 'ㅍ'],
  ['ㅅ', 'ㅆ', ''],
  ['ㅈ', 'ㅉ', 'ㅊ'],
];

/** How a final consonant sounds: finals collapse to seven sounds. */
const FINAL_SOUND: Readonly<Record<string, string>> = {
  ㄱ: 'ㄱ', ㄲ: 'ㄱ', ㅋ: 'ㄱ', ㄳ: 'ㄱ', ㄺ: 'ㄱ',
  ㄴ: 'ㄴ', ㄵ: 'ㄴ', ㄶ: 'ㄴ',
  ㄷ: 'ㄷ', ㅅ: 'ㄷ', ㅆ: 'ㄷ', ㅈ: 'ㄷ', ㅊ: 'ㄷ', ㅌ: 'ㄷ', ㅎ: 'ㄷ',
  ㄹ: 'ㄹ', ㄼ: 'ㄹ', ㄽ: 'ㄹ', ㄾ: 'ㄹ', ㅀ: 'ㄹ',
  ㅁ: 'ㅁ', ㄻ: 'ㅁ',
  ㅂ: 'ㅂ', ㅍ: 'ㅂ', ㅄ: 'ㅂ', ㄿ: 'ㅂ',
  ㅇ: 'ㅇ',
};
const STOP_FINALS = new Set(['ㄱ', 'ㄷ', 'ㅂ']);
const NASAL_FINALS = new Set(['ㄴ', 'ㅁ', 'ㅇ']);

/** Vowels with a ㅣ glide in front, and the vowel they glide into. */
const Y_GLIDE: Readonly<Record<string, string>> = { ㅑ: 'ㅏ', ㅕ: 'ㅓ', ㅛ: 'ㅗ', ㅠ: 'ㅜ', ㅒ: 'ㅐ', ㅖ: 'ㅔ' };
/** Vowels that start with rounded lips, and the vowel they slide into. */
const W_GLIDE: Readonly<Record<string, string>> = { ㅘ: 'ㅏ', ㅙ: 'ㅐ', ㅝ: 'ㅓ', ㅞ: 'ㅔ', ㅟ: 'ㅣ', ㅚ: 'ㅔ' };

const TIP = {
  missingSyllable:
    'Give every syllable its own beat, including small endings and particles like 요, 는 and 에: they change the meaning.',
  extraSyllable: "Say only what's in the sentence: play it again and copy it syllable by syllable.",
  stopFinal:
    "A final ㄱ, ㄷ or ㅂ is held, not released: close at the back of the mouth for ㄱ, with the tongue tip for ㄷ, with the lips for ㅂ, and stop there with no puff of air.",
  nasalFinal:
    'Hold a final ㄴ, ㅁ or ㅇ as a hum through the nose: tongue tip behind the top teeth for ㄴ, lips closed for ㅁ, back of the tongue raised and the tip down for ㅇ.',
  liquidFinal:
    'A final ㄹ: lift the tongue tip to just behind the top teeth and keep it there for a moment, so the sound stays clear.',
  extraFinal: 'End that syllable on its vowel and move straight on, with no consonant at the end.',
  ㅂㅁ:
    'ㅂ and ㅁ both start with closed lips. For ㅁ the air hums out through your nose; for ㅂ hold the air back, then open your lips with no hum.',
  ㄷㄴ:
    'ㄷ and ㄴ both put the tongue tip behind the top teeth. For ㄴ the air hums out through your nose; for ㄷ hold the air back, then let go with no hum.',
  ㄴㄹ:
    'ㄴ and ㄹ: for ㄴ press the tongue tip behind the top teeth and hum through your nose; for ㄹ give one light tap of the tongue tip, with no nose sound.',
  ㄷㄹ: 'ㄷ and ㄹ: ㄷ is a firm stop of the tongue tip; ㄹ is a quick, light tap that barely touches.',
  ㅇㅎ: 'ㅎ is a breath of air from the throat; a ㅇ at the start of a syllable is silent, so the vowel starts straight away.',
  ㅅㅆ: 'ㅅ and ㅆ: ㅅ is soft and a little breathy; ㅆ is tense and sharp, with the tongue held tight and no extra air.',
  ㅓㅗ: 'ㅓ and ㅗ: for ㅓ drop your jaw and keep your lips relaxed, not rounded; for ㅗ push your lips into a small, tight circle.',
  ㅗㅜ: 'ㅗ and ㅜ both round the lips. For ㅗ the mouth is a little more open; for ㅜ push the lips further forward and raise the tongue.',
  ㅐㅔ: 'ㅐ and ㅔ sound almost the same in everyday Seoul speech, so learn which one each word uses. If anything, open the mouth a little wider for ㅐ.',
  ㅡㅜ: 'ㅡ and ㅜ: for ㅡ keep your lips flat and spread, like a slight smile, with no rounding; for ㅜ round them and push them forward.',
  ㅡㅓ: 'ㅡ and ㅓ: for ㅡ the mouth is nearly closed and the lips spread flat; for ㅓ drop the jaw and open the mouth.',
  ㅏㅓ: 'ㅏ and ㅓ: ㅏ is the most open vowel, jaw well down; ㅓ is a bit further back in the mouth, with the jaw less open.',
  ㅢ: 'ㅢ glides quickly from ㅡ to ㅣ. At the start of a word say both parts (의사); after a consonant it sounds like ㅣ (희 sounds like 히), and the particle 의 usually sounds like 에.',
  ㅚㅙㅞ: 'ㅚ, ㅙ and ㅞ sound alike in everyday speech: round the lips briefly, then slide into an ㅔ sound. Learn which one each word is spelt with.',
} as const;

function tensionTip(series: readonly [string, string, string]): string {
  const [plain, tense, aspirated] = series;
  if (!aspirated) return TIP.ㅅㅆ;
  return `${plain}, ${tense} and ${aspirated}: ${plain} is soft with a little puff of air, ${tense} is tight and sharp with no air at all, and ${aspirated} has a strong puff of air. Hold a hand in front of your mouth to feel the difference.`;
}

const pairIs = (a: string, b: string, x: string, y: string) => (a === x && b === y) || (a === y && b === x);

/** A short tip for saying `want` instead of `said` in a slot, or null when there is none. */
export function soundTip(slot: Slot, said: string, want: string): string | null {
  if (said === want) return null;
  if (slot === 'final') {
    if (!said) return finalTip(want);
    if (!want) return TIP.extraFinal;
    const s = FINAL_SOUND[said] ?? said;
    const w = FINAL_SOUND[want] ?? want;
    if (s === w) return null; // spelt differently, sounds the same
    if (NASAL_FINALS.has(s) && NASAL_FINALS.has(w)) return TIP.nasalFinal;
    if (STOP_FINALS.has(s) && STOP_FINALS.has(w)) return TIP.stopFinal;
    return consonantTip(s, w) ?? finalTip(w);
  }
  if (slot === 'initial') return consonantTip(said, want);
  return vowelTip(said, want);
}

function finalTip(want: string): string {
  const sound = FINAL_SOUND[want] ?? want;
  if (NASAL_FINALS.has(sound)) return TIP.nasalFinal;
  if (sound === 'ㄹ') return TIP.liquidFinal;
  return TIP.stopFinal;
}

function consonantTip(a: string, b: string): string | null {
  const series = SERIES.find((s) => s.includes(a) && s.includes(b) && a !== '' && b !== '');
  if (series) return tensionTip(series);
  if (a === 'ㅁ' || b === 'ㅁ') {
    const other = a === 'ㅁ' ? b : a;
    if (['ㅂ', 'ㅃ', 'ㅍ'].includes(other)) return TIP.ㅂㅁ;
  }
  if (a === 'ㄴ' || b === 'ㄴ') {
    const other = a === 'ㄴ' ? b : a;
    if (['ㄷ', 'ㄸ', 'ㅌ'].includes(other)) return TIP.ㄷㄴ;
    if (other === 'ㄹ') return TIP.ㄴㄹ;
  }
  if (pairIs(a, b, 'ㄷ', 'ㄹ')) return TIP.ㄷㄹ;
  if (pairIs(a, b, 'ㅇ', 'ㅎ')) return TIP.ㅇㅎ;
  return null;
}

function vowelTip(a: string, b: string): string | null {
  if (a === 'ㅢ' || b === 'ㅢ') return TIP.ㅢ;
  const ya = Y_GLIDE[a];
  const yb = Y_GLIDE[b];
  if (ya && yb) {
    // ㅕ/ㅛ, ㅑ/ㅕ…: the same glide, so the vowel after it is what differs.
    const base = vowelTip(ya, yb);
    return base ? `${a} and ${b} both start with a quick ㅣ glide. After it, ${base}` : null;
  }
  if (pairIs(a, b, 'ㅓ', 'ㅗ')) return TIP.ㅓㅗ;
  if (pairIs(a, b, 'ㅗ', 'ㅜ')) return TIP.ㅗㅜ;
  if (pairIs(a, b, 'ㅐ', 'ㅔ') || pairIs(a, b, 'ㅒ', 'ㅖ')) return TIP.ㅐㅔ;
  if (pairIs(a, b, 'ㅡ', 'ㅜ')) return TIP.ㅡㅜ;
  if (pairIs(a, b, 'ㅡ', 'ㅓ')) return TIP.ㅡㅓ;
  if (pairIs(a, b, 'ㅏ', 'ㅓ')) return TIP.ㅏㅓ;
  const wSame = ['ㅚ', 'ㅙ', 'ㅞ'];
  if (wSame.includes(a) && wSame.includes(b)) return TIP.ㅚㅙㅞ;
  for (const [glide, plain] of Object.entries(Y_GLIDE)) {
    if (pairIs(a, b, glide, plain)) {
      return `${plain} and ${glide}: ${glide} starts with a quick ㅣ glide that slides into ${plain}; ${plain} starts straight on the vowel.`;
    }
  }
  for (const [glide, plain] of Object.entries(W_GLIDE)) {
    if (pairIs(a, b, glide, plain)) {
      return `${plain} and ${glide}: ${glide} starts with rounded lips, like a quick ㅗ or ㅜ, then slides into ${plain}; ${plain} has no rounding.`;
    }
  }
  return null;
}

// ---------------------------------------------------------------- alignment

type Op =
  | { kind: 'same' | 'wrong'; e: number; h: number }
  | { kind: 'missing'; e: number }
  | { kind: 'extra'; h: number };

/** Jamo of one character: a syllable's parts, or the character itself. */
function jamoOf(ch: string): string[] {
  const p = decomposeSyllable(ch);
  if (!p) return [ch];
  return p.jong ? [p.cho, p.jung, p.jong] : [p.cho, p.jung];
}

function editDistance(a: string[], b: string[]): number {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur.push(Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)));
    }
    prev = cur;
  }
  return prev[b.length]!;
}

/**
 * Aligns expected syllables with heard ones. A substitution costs 1 - jamo
 * similarity of the two syllables (the same rule as the grader's diff), so
 * near-misses line up with each other.
 */
function align(e: string[], h: string[]): Op[] {
  const eJ = e.map(jamoOf);
  const hJ = h.map(jamoOf);
  const sub = (i: number, j: number) => {
    if (e[i] === h[j]) return 0;
    const longest = Math.max(eJ[i]!.length, hJ[j]!.length);
    return editDistance(eJ[i]!, hJ[j]!) / longest;
  };
  const d: number[][] = [];
  for (let i = 0; i <= e.length; i++) {
    const row: number[] = [];
    for (let j = 0; j <= h.length; j++) {
      if (i === 0) row.push(j);
      else if (j === 0) row.push(i);
      else row.push(Math.min(d[i - 1]![j]! + 1, row[j - 1]! + 1, d[i - 1]![j - 1]! + sub(i - 1, j - 1)));
    }
    d.push(row);
  }
  const ops: Op[] = [];
  let i = e.length;
  let j = h.length;
  while (i > 0 || j > 0) {
    const here = d[i]![j]!;
    if (i > 0 && j > 0 && Math.abs(here - (d[i - 1]![j - 1]! + sub(i - 1, j - 1))) < EPS) {
      ops.push({ kind: e[i - 1] === h[j - 1] ? 'same' : 'wrong', e: i - 1, h: j - 1 });
      i--;
      j--;
    } else if (i > 0 && Math.abs(here - (d[i - 1]![j]! + 1)) < EPS) {
      ops.push({ kind: 'missing', e: i - 1 });
      i--;
    } else {
      ops.push({ kind: 'extra', h: j - 1 });
      j--;
    }
  }
  return ops.reverse();
}

// ---------------------------------------------------------------- pronunciation

/** A double final splits in two before a vowel: the first stays, the second moves on. */
const SPLIT_FINAL: Readonly<Record<string, readonly [string, string]>> = {
  ㄳ: ['ㄱ', 'ㅅ'], ㄵ: ['ㄴ', 'ㅈ'], ㄶ: ['ㄴ', 'ㅎ'], ㄺ: ['ㄹ', 'ㄱ'], ㄻ: ['ㄹ', 'ㅁ'], ㄼ: ['ㄹ', 'ㅂ'],
  ㄽ: ['ㄹ', 'ㅅ'], ㄾ: ['ㄹ', 'ㅌ'], ㄿ: ['ㄹ', 'ㅍ'], ㅀ: ['ㄹ', 'ㅎ'], ㅄ: ['ㅂ', 'ㅅ'],
};
/** A final stop followed by ㅎ: they merge into one puff of air (축하 sounds like 추카). */
const ASPIRATE_BEFORE_ㅎ: Readonly<Record<string, string>> = {
  ㄱ: 'ㅋ', ㄲ: 'ㅋ', ㄷ: 'ㅌ', ㅅ: 'ㅌ', ㅆ: 'ㅌ', ㅈ: 'ㅊ', ㅊ: 'ㅊ', ㅂ: 'ㅍ',
};
/** A final ㅎ followed by these: they merge (좋다 sounds like 조타). */
const AFTER_ㅎ: Readonly<Record<string, string>> = { ㄱ: 'ㅋ', ㄷ: 'ㅌ', ㅈ: 'ㅊ', ㅅ: 'ㅆ' };
/** Final stops before ㄴ or ㅁ become nasals (합니다 sounds like 함니다). */
const NASAL_OF: Readonly<Record<string, string>> = { ㄱ: 'ㅇ', ㄷ: 'ㄴ', ㅂ: 'ㅁ' };

/** How a syllable sounds in its place in the sentence. */
interface Sound {
  cho: string;
  jung: string;
  jong: string;
  /** The first consonant came from the syllable before (이름이 sounds like 이르미). */
  moved: boolean;
}

/**
 * How each syllable sounds, as far as a learner's mistakes go: inside a word a
 * final moves on to a following silent ㅇ (먹어요 → 머거요, 괜찮아요 → 괜차나요),
 * merges with ㅎ, and stops turn nasal before ㄴ or ㅁ; every other final is
 * one of the seven final sounds. `joined[k]` is true when syllable k and k+1
 * are in the same word. Non-syllables are null.
 */
function pronounce(sylls: readonly string[], joined: readonly boolean[]): (Sound | null)[] {
  const p: (Sound | null)[] = sylls.map((ch) => {
    const d = decomposeSyllable(ch);
    return d ? { cho: d.cho, jung: d.jung, jong: d.jong, moved: false } : null;
  });
  for (let k = 0; k + 1 < p.length; k++) {
    const cur = p[k];
    const next = p[k + 1];
    if (!cur || !next || !joined[k] || !cur.jong) continue;
    const [stay, move] = SPLIT_FINAL[cur.jong] ?? ['', cur.jong];
    if (next.cho === 'ㅇ') {
      if (cur.jong === 'ㅇ') continue;
      if (move === 'ㅎ') {
        // ㅎ goes silent before a vowel; a ㄴ or ㄹ in front of it moves on (않아 → 아나).
        cur.jong = '';
        if (stay) {
          next.cho = stay;
          next.moved = true;
        }
        continue;
      }
      cur.jong = stay;
      next.cho = move;
      next.moved = true;
    } else if (next.cho === 'ㅎ' && ASPIRATE_BEFORE_ㅎ[move]) {
      cur.jong = stay;
      next.cho = ASPIRATE_BEFORE_ㅎ[move]!;
      next.moved = true;
    } else if (move === 'ㅎ' && AFTER_ㅎ[next.cho]) {
      cur.jong = stay;
      next.cho = AFTER_ㅎ[next.cho]!;
      next.moved = true;
    }
  }
  p.forEach((cur, k) => {
    if (!cur || !cur.jong) return;
    let f = FINAL_SOUND[cur.jong] ?? cur.jong;
    const next = p[k + 1];
    if (next && joined[k] && (next.cho === 'ㄴ' || next.cho === 'ㅁ')) f = NASAL_OF[f] ?? f;
    cur.jong = f;
  });
  return p;
}

function sameSound(a: Sound | null, b: Sound | null, ca: string, cb: string): boolean {
  if (!a || !b) return ca === cb;
  return a.cho === b.cho && a.jung === b.jung && a.jong === b.jong;
}

// ---------------------------------------------------------------- issues

interface Issue {
  /** 0 = a whole sound or syllable; 1 = a final consonant. Lower is more important. */
  tier: number;
  /** Position in the sentence, for a stable order within a tier. */
  at: number;
  line: string;
  tip: string | null;
}

/**
 * What differs between how an expected and a heard syllable sound, as lines
 * and tips. `before` is the expected syllable in front (for a consonant that
 * moved over from it). Lines name the written syllables.
 */
function syllableIssues(want: string, said: string, w: Sound | null, s: Sound | null, before: string, at: number): Issue[] {
  if (!w || !s) {
    return [{ tier: 0, at, line: `You said ${said} where it should be ${want}`, tip: null }];
  }
  const diffs: { slot: Slot; said: string; want: string }[] = [];
  if (w.cho !== s.cho) diffs.push({ slot: 'initial', said: s.cho, want: w.cho });
  if (w.jung !== s.jung) diffs.push({ slot: 'vowel', said: s.jung, want: w.jung });
  if (w.jong !== s.jong) diffs.push({ slot: 'final', said: s.jong, want: w.jong });
  if (diffs.length === 0) return [];

  if (diffs.length > 1) {
    // A different syllable: only a first-consonant or vowel tip is worth giving.
    const tip =
      diffs
        .filter((d) => d.slot !== 'final')
        .map((d) => soundTip(d.slot, d.said, d.want))
        .find((t) => t !== null) ?? null;
    return [{ tier: 0, at, line: `You said ${said} where it should be ${want}`, tip }];
  }
  const d = diffs[0]!;
  const tip = soundTip(d.slot, d.said, d.want);
  if (d.slot === 'initial') {
    // A ㅇ at the start of a syllable is silent: never name it as a sound.
    const where = w.moved && before ? before + want : want;
    let line: string;
    if (d.want === 'ㅇ') line = `You added ${d.said} at the start of ${want}`;
    else if (d.said === 'ㅇ') line = w.moved && before ? `You left out the ${d.want} in ${where}` : `You left out the ${d.want} at the start of ${want}`;
    else line = `You said ${d.said} where it should be ${d.want} in ${where}`;
    return [{ tier: 0, at, line, tip }];
  }
  if (d.slot === 'vowel') {
    return [{ tier: 0, at, line: `You said ${d.said} where it should be ${d.want} in ${want}`, tip }];
  }
  // Finals: name the written letter (옷's ㅅ, not the ㄷ it sounds like) when it differs.
  const wantJong = decomposeSyllable(want)?.jong || d.want;
  const saidJong = decomposeSyllable(said)?.jong || d.said;
  const [sn, wn] = saidJong === wantJong ? [d.said, d.want] : [saidJong, wantJong];
  let line: string;
  if (!d.said) line = `You left out the ${wn} at the end of ${want}`;
  else if (!d.want) line = `You added ${sn} at the end of ${want}`;
  else line = `You said ${sn} where it should be ${wn} at the end of ${want}`;
  return [{ tier: 1, at, line, tip }];
}

// ---------------------------------------------------------------- main

function normalizeExpected(s: string): string {
  return s.normalize('NFC').trim().replace(/\s+/gu, ' ');
}

/** The characters of `text` that are spoken, their positions, and whether each is in the same word as the next. */
function spoken(chars: readonly string[]): { pos: number[]; joined: boolean[] } {
  const pos: number[] = [];
  chars.forEach((ch, i) => {
    if (!IGNORED.test(ch)) pos.push(i);
  });
  return { pos, joined: pos.map((p, k) => pos[k + 1] === p + 1) };
}

/**
 * Explains how `heard` differs from the right sentence `expected`. Numbers in
 * `heard` are spelt out first (3시 → 세시), and spaces and punctuation never
 * count. Syllables are compared by how they sound, not how they are spelt: a
 * transcript written as it sounds (머거요 for 먹어요, 이르미 for 이름이) is not
 * a mistake. Lines and tips are capped and ordered most important first:
 * missing, extra and changed syllables, first consonants and vowels come
 * before final consonants; within that, sentence order. When nothing differs,
 * `lines` and `tips` are empty.
 */
export function explainMistake(heard: string, expected: string): Explanation {
  const exp = Array.from(normalizeExpected(expected));
  const { pos: content, joined: eJoined } = spoken(exp);
  const e = content.map((i) => exp[i]!);
  const hv = Array.from(spokenVariantFor(heard, expected));
  const { pos: hPos, joined: hJoined } = spoken(hv);
  const h = hPos.map((i) => hv[i]!);
  const ops = align(e, h);
  const eSound = pronounce(e, eJoined);
  const hSound = pronounce(h, hJoined);

  // Issues per op; `flag` marks the ops shown as wrong in the sentence.
  const noHangul = h.length > 0 && !h.some((ch) => HANGUL.test(ch));
  const issues: Issue[] = [];
  const flag = ops.map((op) => op.kind === 'missing' || op.kind === 'extra');
  let spellingOnly = false;
  for (let k = 0; k < ops.length; k++) {
    const op = ops[k]!;
    if (op.kind === 'same' || op.kind === 'wrong') {
      const w = eSound[op.e] ?? null;
      const s = hSound[op.h] ?? null;
      if (sameSound(w, s, e[op.e]!, h[op.h]!)) {
        if (op.kind === 'wrong') spellingOnly = true;
        continue;
      }
      // Same spelling, different sound: only a consonant that should have moved
      // over from the syllable before is worth naming (이르이 for 이름이).
      if (op.kind === 'same' && !(w && s && w.moved && w.cho !== s.cho)) continue;
      const found =
        op.kind === 'same'
          ? syllableIssues(e[op.e]!, h[op.h]!, { ...w!, jung: s!.jung, jong: s!.jong }, s, e[op.e - 1] ?? '', k)
          : syllableIssues(e[op.e]!, h[op.h]!, w, s, e[op.e - 1] ?? '', k);
      if (found.length === 0) continue;
      issues.push(...found);
      flag[k] = true;
      const prev = ops[k - 1];
      // A consonant that should have moved over: highlight where it comes from too.
      const movedOff = w !== null && s !== null && w.moved && w.cho !== s.cho;
      if (movedOff && prev && prev.kind !== 'extra' && prev.kind !== 'missing') flag[k - 1] = true;
      continue;
    }
    let end = k;
    while (end + 1 < ops.length && ops[end + 1]!.kind === op.kind) end++;
    const run = ops.slice(k, end + 1);
    if (op.kind === 'missing') {
      const first = content[(run[0] as { e: number }).e]!;
      const last = content[(run[run.length - 1] as { e: number }).e]!;
      const text = exp.slice(first, last + 1).join('');
      issues.push({ tier: 0, at: k, line: `You left out ${text}`, tip: TIP.missingSyllable });
    } else {
      const text = run.map((o) => h[(o as { h: number }).h]!).join('');
      issues.push({ tier: 0, at: k, line: `You added ${text}`, tip: TIP.extraSyllable });
    }
    k = end;
  }

  // Parts: the right sentence with spaces and punctuation kept, extras in place.
  const raw: ExplainPart[] = [];
  let next = 0;
  ops.forEach((op, k) => {
    if (op.kind === 'extra') {
      // Said between two words: put it after the space, so 학교에 안 가요 reads
      // 학교에 [안]가요 rather than 학교에[안] 가요.
      for (; next < exp.length && /\s/u.test(exp[next]!); next++) raw.push({ text: exp[next]!, kind: 'same' });
      raw.push({ text: h[op.h]!, kind: 'extra' });
      return;
    }
    const pos = content[op.e]!;
    for (; next < pos; next++) raw.push({ text: exp[next]!, kind: 'same' });
    if (op.kind === 'missing') raw.push({ text: exp[pos]!, kind: 'missing' });
    else if (flag[k]) raw.push({ text: exp[pos]!, kind: 'wrong', heard: h[op.h]! });
    else raw.push({ text: exp[pos]!, kind: 'same' });
    next = pos + 1;
  });
  for (; next < exp.length; next++) raw.push({ text: exp[next]!, kind: 'same' });
  const parts: ExplainPart[] = [];
  for (const p of raw) {
    const prev = parts[parts.length - 1];
    if (prev && prev.kind === p.kind) {
      prev.text += p.text;
      if (p.heard !== undefined) prev.heard = (prev.heard ?? '') + p.heard;
    } else {
      parts.push({ ...p });
    }
  }

  if (h.length === 0 && e.length > 0) return { parts, lines: [NOTHING_HEARD_LINE], tips: [] };
  if (noHangul) return { parts, lines: [NOT_KOREAN_LINE], tips: [] };
  if (issues.length === 0) return { parts, lines: spellingOnly ? [SOUNDS_RIGHT_LINE] : [], tips: [] };

  issues.sort((a, b) => a.tier - b.tier || a.at - b.at);
  const lines = [...new Set(issues.map((i) => i.line))].slice(0, MAX_EXPLAIN_LINES);
  // Tips only for the mistakes the lines mention, so every tip matches a line.
  const shown = issues.filter((i) => lines.includes(i.line));
  const tips = [...new Set(shown.flatMap((i) => (i.tip ? [i.tip] : [])))].slice(0, MAX_EXPLAIN_TIPS);
  return { parts, lines, tips };
}
