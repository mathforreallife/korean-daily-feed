// Speech grading: jamo-level similarity and a syllable diff (PLAN §9 Grading).
//
// Self-contained on purpose (no dependency on src/lib/hangul) so the lesson
// validator script can import it too. Compound vowels (ㅘ) and compound finals
// (ㄳ) stay single jamo.

const SYLLABLE_BASE = 0xac00;
const SYLLABLE_LAST = 0xd7a3;
const INITIALS = [...'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ'];
const MEDIALS = [...'ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ'];
const FINALS = ['', ...'ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ'];

/** Spaces, punctuation and symbols: irrelevant to what was said. */
const IGNORED = /[\s\p{P}\p{S}]/u;

/** A pass needs at least this jamo similarity. */
export const SPEECH_PASS = 0.8;

export type SyllableDiff = { text: string; status: 'ok' | 'wrong' | 'missing' | 'extra' };

export interface SpeechGrade {
  pass: boolean;
  similarity: number;
  /** The expected answer closest to what was heard ('' if none given). */
  best: string;
  /** Syllable alignment of `best` against what was heard. */
  diff: SyllableDiff[];
}

function decompose(ch: string): string[] {
  const code = ch.codePointAt(0)!;
  if (code < SYLLABLE_BASE || code > SYLLABLE_LAST) return [ch];
  const idx = code - SYLLABLE_BASE;
  const jamo = [INITIALS[Math.floor(idx / 588)]!, MEDIALS[Math.floor((idx % 588) / 28)]!];
  const final = FINALS[idx % 28]!;
  if (final) jamo.push(final);
  return jamo;
}

/** Characters that count as spoken content (no spaces or punctuation), NFC. */
function syllables(s: string): string[] {
  return Array.from(s.normalize('NFC')).filter((ch) => !IGNORED.test(ch));
}

/**
 * NFC-normalises, drops spaces and punctuation, and splits Hangul syllables
 * into compatibility jamo: '학생!' → ['ㅎ','ㅏ','ㄱ','ㅅ','ㅐ','ㅇ'].
 * Other characters (digits, stray letters, lone jamo) are kept as they are.
 */
export function toJamoSequence(s: string): string[] {
  return syllables(s).flatMap(decompose);
}

/** Edit distance (insert, delete, substitute all cost 1) between two sequences. */
export function levenshtein(a: string[], b: string[]): number {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      const sub = prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1);
      cur.push(Math.min(prev[j]! + 1, cur[j - 1]! + 1, sub));
    }
    prev = cur;
  }
  return prev[b.length]!;
}

function similarityOf(a: string[], b: string[]): number {
  const longest = Math.max(a.length, b.length);
  if (longest === 0) return 1;
  return 1 - levenshtein(a, b) / longest;
}

/** 1 - jamoDistance / longerLength, in [0, 1]. Two empty strings give 1. */
export function jamoSimilarity(a: string, b: string): number {
  return similarityOf(toJamoSequence(a), toJamoSequence(b));
}

const EPS = 1e-9;

/**
 * Aligns expected against heard syllable by syllable. Substitution costs
 * 1 - jamo similarity of the two syllables, so near-misses line up with each
 * other. Spaces and punctuation from `expected` are kept as 'ok' entries so the
 * diff reads like the sentence.
 */
function alignSyllables(expected: string, heard: string): SyllableDiff[] {
  const exp = Array.from(expected.normalize('NFC').trim().replace(/\s+/gu, ' '));
  const expIdx: number[] = []; // positions in exp of content syllables
  exp.forEach((ch, i) => {
    if (!IGNORED.test(ch)) expIdx.push(i);
  });
  const e = expIdx.map((i) => exp[i]!);
  const h = syllables(heard);
  const eJamo = e.map(decompose);
  const hJamo = h.map(decompose);
  const subCost = (i: number, j: number): number =>
    e[i] === h[j] ? 0 : 1 - similarityOf(eJamo[i]!, hJamo[j]!);

  // d[i][j]: cost of aligning e[0..i) with h[0..j).
  const d: number[][] = [];
  for (let i = 0; i <= e.length; i++) {
    const row: number[] = [];
    for (let j = 0; j <= h.length; j++) {
      if (i === 0) row.push(j);
      else if (j === 0) row.push(i);
      else {
        row.push(
          Math.min(d[i - 1]![j]! + 1, row[j - 1]! + 1, d[i - 1]![j - 1]! + subCost(i - 1, j - 1)),
        );
      }
    }
    d.push(row);
  }

  // Backtrace from the end; ops come out reversed.
  type Op = { kind: 'ok' | 'wrong' | 'missing'; e: number } | { kind: 'extra'; h: number };
  const ops: Op[] = [];
  let i = e.length;
  let j = h.length;
  while (i > 0 || j > 0) {
    const here = d[i]![j]!;
    if (i > 0 && j > 0 && Math.abs(here - (d[i - 1]![j - 1]! + subCost(i - 1, j - 1))) < EPS) {
      ops.push({ kind: e[i - 1] === h[j - 1] ? 'ok' : 'wrong', e: i - 1 });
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
  ops.reverse();

  const out: SyllableDiff[] = [];
  let next = 0; // next position in exp not yet emitted
  for (const op of ops) {
    if (op.kind === 'extra') {
      out.push({ text: h[op.h]!, status: 'extra' });
      continue;
    }
    const pos = expIdx[op.e]!;
    for (; next < pos; next++) out.push({ text: exp[next]!, status: 'ok' });
    out.push({ text: exp[pos]!, status: op.kind });
    next = pos + 1;
  }
  for (; next < exp.length; next++) out.push({ text: exp[next]!, status: 'ok' });
  return out;
}

/**
 * Grades what the speech recogniser heard against the accepted answers.
 * Picks the expected answer with the highest jamo similarity (first wins on a
 * tie) and passes at SPEECH_PASS or above. Hearing nothing never passes.
 */
export function gradeSpeech(heard: string, expected: string[]): SpeechGrade {
  if (expected.length === 0) return { pass: false, similarity: 0, best: '', diff: [] };
  const heardJamo = toJamoSequence(heard);
  let best = expected[0]!;
  let bestSim = -1;
  for (const candidate of expected) {
    const sim = heardJamo.length === 0 ? 0 : similarityOf(toJamoSequence(candidate), heardJamo);
    if (sim > bestSim) {
      best = candidate;
      bestSim = sim;
    }
  }
  return {
    pass: heardJamo.length > 0 && bestSim >= SPEECH_PASS,
    similarity: bestSim,
    best,
    diff: alignSyllables(best, heard),
  };
}

/**
 * Syllable alignment of `expected` against what was `heard` (the same diff
 * `gradeSpeech` returns): 'wrong' and 'missing' entries carry the expected
 * syllable, 'extra' entries the heard one, and spaces and punctuation from
 * `expected` come back as 'ok' so the diff reads like the sentence.
 */
export function syllableDiff(expected: string, heard: string): SyllableDiff[] {
  return alignSyllables(expected, heard);
}
