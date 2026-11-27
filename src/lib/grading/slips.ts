// "Almost right" typed answers (PLAN §17 Typing: small mistakes are half right).
//
// A typed answer that is wrong only by small slips counts as half right: the app
// shows the closest accepted answer with the wrong syllables highlighted and the
// learner types it again.
//
// Both texts are compared character by character with spaces removed (spacing
// never matters here, like the existing spacing rule), using a small alignment
// where every edit is either a slip or not allowed at all. The rule:
//
// SOFT slips (always allowed):
// - a look-alike vowel in one syllable, exactly the PLAN §17 pairs: ㅓ/ㅕ, ㅗ/ㅛ,
//   ㅜ/ㅠ, ㅏ/ㅑ, ㅐ/ㅔ, ㅒ/ㅖ (any other vowel change is a hard slip at most);
// - a plain/tense/aspirated consonant (ㄱㄲㅋ, ㄷㄸㅌ, ㅂㅃㅍ, ㅅㅆ, ㅈㅉㅊ), as the
//   first or the final consonant;
// - a missing or extra final consonant (학생 → 하생), including one half of a
//   double final (없어요 → 업어요).
// Punctuation is ignored altogether (gradeTyped already accepts an answer that
// differs only in punctuation), so a comma never counts as a slip.
//
// HARD slips ("one extra, missing or swapped letter" that is not a look-alike):
// - one other substituted letter in a syllable (가 → 와 is ㄱ → ㅇ);
// - one extra or missing key that may also shift the syllable split
//   (먹어 → 머거, 생 → ㅅㅇ, an extra lone ㅇ);
// - two adjacent keys typed in the wrong order.
// At most one hard slip is allowed, at any answer length (PLAN §17 limits slips
// only by the count below), so 이써요 / 머거요 / 친그 are half right.
// A hard slip changes a letter, so it can make a different real word (고기 →
// 거기, 사요 → 자요). When the caller passes `isWord` (e.g. backed by the word
// bank), a hard slip never counts if the typed word it lands in is a real word
// that is not in the accepted answer: that is a different word or form, wrong.
//
// Limits: at most one slip per syllable; at most 2 slips overall and at most
// 1 per 4 syllables (ceil(syllables / 4), so 1–4 syllables allow 1, 5+ allow 2).
//
// NOT slips: a particle or short ending swapped for another particle at the end
// of a word (은/는/이/가/을/를/의/에/도/와/과/로/만/서/게/께/랑), e.g. 학생은 → 학생는,
// 책을 → 책를, 학교에 → 학교의, and the copula 이에요/예요 mixed up (지수에요,
// 학생이예요: 에 and 예 before 요). Those are grammar mistakes and stay wrong. A
// missing or extra syllable is never a slip either (가요 / 가세요). The
// particle rule only applies where a particle can be: a one-syllable word and a
// whole word that just ends in a particle-like syllable (사과, 아이, 그래서) have
// none, so 사과 → 사가 is a normal one-key slip.

import { decomposeSyllable, isJamo, isSyllable, splitCompoundFinal, splitCompoundVowel, toJamo } from '../hangul/jamo.ts';

export interface DiffRun {
  text: string;
  wrong: boolean;
}

export interface SlipOptions {
  /**
   * True when a typed word (one eojeol, no punctuation) is a real word or
   * word form, e.g. backed by the word bank's matchWord. A hard slip that
   * makes such a word (one not in the accepted answer) is a different word
   * or form, never a slip. Without it, hard slips are judged on letters only.
   */
  isWord?: (word: string) => boolean;
}

export interface SlipAnalysis {
  /** Number of slips (1 or 2). */
  slips: number;
  /** How many of them are hard slips (0 or 1). */
  hard: number;
  /** The accepted answer split into runs, wrong=true where the learner slipped. */
  diff: DiffRun[];
}

type Kind = 'soft' | 'hard';

const LOOKALIKE_VOWELS: readonly (readonly string[])[] = [
  ['ㅓ', 'ㅕ'],
  ['ㅗ', 'ㅛ'],
  ['ㅜ', 'ㅠ'],
  ['ㅏ', 'ㅑ'],
  ['ㅐ', 'ㅔ'],
  ['ㅒ', 'ㅖ'],
];

const CONSONANT_FAMILIES: readonly string[] = ['ㄱㄲㅋ', 'ㄷㄸㅌ', 'ㅂㅃㅍ', 'ㅅㅆ', 'ㅈㅉㅊ'];

/**
 * Particles (and the verb endings 가/와, as in 나가/들어와) that must never be
 * swapped for one another at the end of a word of 2+ syllables (see units()).
 */
export const PARTICLES: ReadonlySet<string> = new Set([...'은는이가을를의에도와과로만서게께랑']);

/**
 * Words whose last syllable looks like a particle but is part of the word, so a
 * slip there is not a particle swap. Every such one-word entry of the word bank
 * (data/words.json; slips.test.ts checks it stays complete), plus a few common
 * nouns outside it. Kept inline so grading never waits for the lazy word bank.
 */
export const WHOLE_WORDS: ReadonlySet<string> = new Set([
  // Word bank.
  '아이', '나이', '가게', '같이', '어떻게', '많이', '나중에', '가을', '별로', '그래서',
  '이렇게', '이따가', '바로', '회의', '하지만', '다음에', '어서',
  // Common words outside the bank.
  '사과', '오이', '누가',
]);

/** The copula's 에/예 (이에요 / 예요): mixing them up is a grammar mistake, not a slip. */
const COPULA = new Set(['에', '예']);

const PUNCT = /[\p{P}\p{S}]/u;

function sameGroup(groups: readonly (readonly string[] | string)[], a: string, b: string): boolean {
  return groups.some((g) => g.includes(a) && g.includes(b));
}

export function isLookalikeVowel(a: string, b: string): boolean {
  return a !== b && sameGroup(LOOKALIKE_VOWELS, a, b);
}

export function isConsonantFamily(a: string, b: string): boolean {
  return a !== b && a !== '' && b !== '' && sameGroup(CONSONANT_FAMILIES, a, b);
}

/** The 2-beolsik key sequence of a few characters (compounds split). */
function keys(chars: readonly string[]): string[] {
  return toJamo(chars.join(''), { splitCompounds: true });
}

/** Optimal string alignment distance (insert, delete, substitute, adjacent swap all cost 1). */
function osa(a: readonly string[], b: readonly string[]): number {
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) =>
    Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)),
  );
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const row = d[i]!;
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(d[i - 1]![j]! + 1, row[j - 1]! + 1, d[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, d[i - 2]![j - 2]! + 1);
      row[j] = v;
    }
  }
  return d[a.length]![b.length]!;
}

/** Final consonants: one missing or extra (also half of a double final) is soft. */
function finalSlip(a: string, b: string): Kind {
  if (a === '' || b === '') return 'soft';
  if (isConsonantFamily(a, b)) return 'soft';
  const pa = splitCompoundFinal(a);
  const pb = splitCompoundFinal(b);
  const [long, short] = pa.length > pb.length ? [pa, pb] : [pb, pa];
  if (long.length === 2 && short.length === 1 && long.includes(short[0]!)) return 'soft';
  return 'hard';
}

/**
 * The slip that turns accepted character `a` into typed character `g`
 * (null = not a small slip). Exported for tests.
 */
export function charSlip(a: string, g: string): Kind | null {
  if (a === g) return null;
  if (PUNCT.test(a) && PUNCT.test(g)) return 'soft';
  const pa = decomposeSyllable(a);
  const pg = decomposeSyllable(g);
  if (pa && pg) {
    const diffs: Kind[] = [];
    if (pa.cho !== pg.cho) diffs.push(isConsonantFamily(pa.cho, pg.cho) ? 'soft' : 'hard');
    if (pa.jung !== pg.jung) diffs.push(isLookalikeVowel(pa.jung, pg.jung) ? 'soft' : 'hard');
    if (pa.jong !== pg.jong) diffs.push(finalSlip(pa.jong, pg.jong));
    if (diffs.length !== 1) return null;
    if (diffs[0] === 'hard') {
      // A compound vowel with one key missing or extra (ㅘ / ㅗ) is a hard slip too.
      const ka = splitCompoundVowel(pa.jung);
      const kg = splitCompoundVowel(pg.jung);
      if (pa.jung !== pg.jung && osa(ka, kg) > 1) return null;
    }
    return diffs[0]!;
  }
  // A lone jamo against a syllable or another jamo: one key off.
  if ((isSyllable(a) || isJamo(a)) && (isSyllable(g) || isJamo(g))) {
    return osa(keys([a]), keys([g])) === 1 ? 'hard' : null;
  }
  return null;
}

interface Unit {
  ch: string;
  /** Index in the raw string (used on the accepted side only). */
  at: number;
  /** The word (between spaces, no punctuation) this character is in. */
  word: string;
  /** True for a particle-like last syllable of a word that can have a particle (see WHOLE_WORDS). */
  particle: boolean;
  /** True for the copula's 에/예 (followed by 요). */
  copula: boolean;
}

/** The characters compared: no spaces and no punctuation (both are ignored). */
function units(text: string): Unit[] {
  const out: Unit[] = [];
  let at = 0;
  // Split on spaces but keep them, so `at` stays an index into `text`.
  for (const part of text.split(/(\s+)/u)) {
    const chars = Array.from(part).filter((c) => !PUNCT.test(c));
    const word = chars.join('');
    // A particle needs something before it: a one-syllable word is the word itself.
    const canHaveParticle = chars.length >= 2 && !WHOLE_WORDS.has(word);
    let k = 0;
    for (const ch of Array.from(part)) {
      if (!/\s/u.test(ch) && !PUNCT.test(ch)) {
        const last = k === chars.length - 1;
        out.push({ ch, at, word, particle: last && canHaveParticle && PARTICLES.has(ch), copula: COPULA.has(ch) && chars[k + 1] === '요' });
        k++;
      }
      at += ch.length;
    }
  }
  return out;
}

/**
 * True when an edit would be a grammar mistake, never a slip: a particle at
 * the end of a word swapped for another particle, or the copula's 에/예 swapped.
 * `a` and `g` are the accepted and typed characters one edit covers; they are
 * compared both from the start and from the end, so a two-character edit
 * can't hide a swap.
 */
function grammarSwap(a: readonly Unit[], g: readonly string[]): boolean {
  return a.some((u, k) => {
    const typed = [g[k], g[g.length - a.length + k]].filter((c): c is string => c !== undefined && c !== u.ch);
    if (u.particle && typed.some((c) => PARTICLES.has(c))) return true;
    return u.copula && typed.some((c) => COPULA.has(c));
  });
}

interface Cell {
  slips: number;
  hard: number;
  /** How we got here: accepted units consumed, given units consumed, wrong accepted indices. */
  di: number;
  dj: number;
  marks: number[];
}

const INF: Cell = { slips: Infinity, hard: Infinity, di: 0, dj: 0, marks: [] };

function better(a: Cell, b: Cell): boolean {
  return a.slips < b.slips || (a.slips === b.slips && a.hard < b.hard);
}

/**
 * Compare a typed answer with one accepted answer (both already normalised:
 * NFC, single spaces, no trailing mark). Returns null when the answer is
 * correct as typed (apart from spacing) or is more than small slips away.
 * `display` is the accepted answer as shown in the diff; `accepted` must be a
 * prefix of it (normalizeAnswer of a tidied text is).
 */
export function analyzeSlips(
  given: string,
  accepted: string,
  display: string = accepted,
  options: SlipOptions = {},
): SlipAnalysis | null {
  const A = units(accepted);
  const typedUnits = units(given);
  const G = typedUnits.map((u) => u.ch);
  const syllables = A.filter((u) => isSyllable(u.ch)).length;
  if (syllables === 0) return null;
  const maxSlips = Math.min(2, Math.ceil(syllables / 4));
  const maxHard = 1;

  // Typed characters inside a real word the answer doesn't have: a hard slip
  // there made a different word or form (고기 → 거기), not a typo.
  const acceptedWords = new Set(A.map((u) => u.word));
  const realCache = new Map<string, boolean>();
  const otherWord = typedUnits.map(({ word }) => {
    if (!options.isWord || acceptedWords.has(word)) return false;
    if (!realCache.has(word)) realCache.set(word, options.isWord(word));
    return realCache.get(word)!;
  });

  // best[i][j]: the cheapest way to turn A[0..i) into G[0..j).
  const best: Cell[][] = Array.from({ length: A.length + 1 }, () => Array.from({ length: G.length + 1 }, () => INF));
  best[0]![0] = { slips: 0, hard: 0, di: 0, dj: 0, marks: [] };

  const relax = (i: number, j: number, di: number, dj: number, kind: Kind | 'match', marks: number[]) => {
    const from = best[i - di]?.[j - dj];
    if (!from || from.slips === Infinity) return;
    if (kind === 'hard' && otherWord.slice(j - dj, j).some(Boolean)) return;
    const cell: Cell = {
      slips: from.slips + (kind === 'match' ? 0 : 1),
      hard: from.hard + (kind === 'hard' ? 1 : 0),
      di,
      dj,
      marks,
    };
    if (cell.slips > maxSlips || cell.hard > maxHard) return;
    if (better(cell, best[i]![j]!)) best[i]![j] = cell;
  };

  for (let i = 0; i <= A.length; i++) {
    for (let j = 0; j <= G.length; j++) {
      if (i === 0 && j === 0) continue;
      const a = A[i - 1];
      const g = G[j - 1];
      // Same character.
      if (a && g !== undefined && a.ch === g) relax(i, j, 1, 1, 'match', []);
      // One character changed by a slip.
      if (a && g !== undefined && a.ch !== g && !grammarSwap([a], [g])) {
        const kind = charSlip(a.ch, g);
        if (kind) relax(i, j, 1, 1, kind, [i - 1]);
      }
      // An extra lone letter typed (hard).
      if (g !== undefined && isJamo(g)) relax(i, j, 0, 1, 'hard', [Math.min(i, A.length - 1)]);
      // A lone letter left out (hard).
      if (a && isJamo(a.ch)) relax(i, j, 1, 0, 'hard', [i - 1]);
      // One key extra, missing or swapped across two characters (the syllable
      // split moves: 먹어 → 머거, 생 → ㅅㅇ).
      for (let di = 1; di <= 2; di++) {
        for (let dj = 1; dj <= 2; dj++) {
          if (di === 1 && dj === 1) continue;
          if (i < di || j < dj) continue;
          const as = A.slice(i - di, i);
          const gs = G.slice(j - dj, j);
          if (as.some((u) => !isSyllable(u.ch) && !isJamo(u.ch)) || gs.some((c) => !isSyllable(c) && !isJamo(c))) continue;
          if (grammarSwap(as, gs)) continue;
          if (osa(keys(as.map((u) => u.ch)), keys(gs)) !== 1) continue;
          relax(i, j, di, dj, 'hard', as.map((_, k) => i - di + k));
        }
      }
    }
  }

  const end = best[A.length]![G.length]!;
  if (end.slips === Infinity || end.slips === 0) return null;

  // Walk back to collect the wrong accepted characters.
  const wrong = new Set<number>();
  for (let i = A.length, j = G.length; i > 0 || j > 0; ) {
    const c = best[i]![j]!;
    for (const m of c.marks) wrong.add(m);
    if (c.di === 0 && c.dj === 0) break;
    i -= c.di;
    j -= c.dj;
  }
  return { slips: end.slips, hard: end.hard, diff: diffRuns(display, A, wrong) };
}

/** Split `text` into runs of right and wrong characters. */
function diffRuns(text: string, A: readonly Unit[], wrong: ReadonlySet<number>): DiffRun[] {
  const wrongAt = new Set([...wrong].map((k) => A[k]?.at).filter((n): n is number => n !== undefined));
  const runs: DiffRun[] = [];
  let at = 0;
  for (const ch of Array.from(text)) {
    const isWrong = wrongAt.has(at);
    const last = runs[runs.length - 1];
    if (last && last.wrong === isWrong) last.text += ch;
    else runs.push({ text: ch, wrong: isWrong });
    at += ch.length;
  }
  return runs;
}
