// "What does this mean?": a word-by-word breakdown of an exercise's Korean,
// looked up in the word bank (data/words.json), plus grammar notes from
// data/grammar.json. Pure: the data is passed in (the UI loads it lazily).
//
// Lookup order for one word (eojeol) of a sentence:
//   1. exact match (also multi-word entries such as 안녕히 가세요, 보고 싶어요)
//   2. a verb/adjective stem (dictionary form minus 다, plus its common
//      contracted forms: 하→해, 마시→마셔, 보→봐, 가→갔) followed by a
//      common ending (요, 어요, 세요, 고, 서, 았어요, ...)
//   3. strip particles/endings from the end (은/는/이/가/을/를/에/에서/도/요/
//      이에요/예요/...) one at a time, checking for an exact match each time
//   4. the longest word-bank prefix of at least two syllables
import { composeSyllable, decomposeSyllable } from '../lib/hangul/jamo.ts';
import type { Exercise } from '../lib/lesson/types.ts';

export interface WordEntry {
  id: string;
  hangul: string;
  english: string;
  pos?: string;
}

export interface GrammarEntry {
  id: string;
  pattern: string;
  meaning: string;
  form_rules: string[];
}

export interface BreakdownRow {
  /** The word (or words, for a phrase) as written in the sentence, without punctuation. */
  text: string;
  /** The word-bank entry, or null when nothing was found. */
  word: WordEntry | null;
}

export interface SentenceBreakdown {
  ko: string;
  rows: BreakdownRow[];
}

export interface GrammarNote {
  id: string;
  pattern: string;
  meaning: string;
  /** The first form rule, or null if there is none. */
  rule: string | null;
}

/** Particles and copula endings stripped from the end of a noun, longest first. */
const PARTICLES = [
  '이에요',
  '이세요',
  '입니다',
  '에서는',
  '에서도',
  '이었어요',
  '였어요',
  '에게',
  '한테',
  '까지',
  '부터',
  '이랑',
  '으로',
  '에서',
  '처럼',
  '보다',
  '예요',
  '이요',
  '하고',
  '랑',
  '로',
  '은',
  '는',
  '이',
  '가',
  '을',
  '를',
  '에',
  '도',
  '의',
  '와',
  '과',
  '만',
  '요',
] as const;

/** Endings that may follow a verb/adjective stem (or one of its contracted forms). */
const VERB_ENDINGS = new Set([
  '',
  '요',
  '아요',
  '어요',
  '여요',
  '아',
  '어',
  '세요',
  '으세요',
  '셨어요',
  '으셨어요',
  '서',
  '아서',
  '어서',
  '고',
  '고요',
  '지',
  '지요',
  '죠',
  '지만',
  '는',
  '는데',
  '은데',
  '는데요',
  '면',
  '으면',
  '네요',
  '어요?',
  '았어요',
  '었어요',
  '였어요',
  '어서요',
  '니다',
  '습니다',
  '습니까',
  '니까',
  '게요',
  '을게요',
  '까요',
  '을까요',
  '래요',
  '을래요',
  '기',
  '게',
  '자',
  '읍시다',
  '시다',
  '겠어요',
]);

const PUNCT = /^[\s.,?!~…·'"“”‘’()[\]:;-]+|[\s.,?!~…·'"“”‘’()[\]:;-]+$/gu;
const HANGUL = /[가-힣]/u;

function clean(token: string): string {
  return token.normalize('NFC').replace(PUNCT, '');
}

/** Replaces the last syllable of s with one built from new parts. */
function withLast(s: string, cho: string, jung: string, jong = ''): string | null {
  try {
    return s.slice(0, -1) + composeSyllable(cho, jung, jong);
  } catch {
    return null;
  }
}

/** Contracted vowel per stem-final vowel (가+아요 → 가요, 마시+어요 → 마셔요, 보+아요 → 봐요). */
const CONTRACT: Readonly<Record<string, readonly string[]>> = {
  ㅣ: ['ㅕ'],
  ㅗ: ['ㅘ'],
  ㅜ: ['ㅝ'],
  ㅡ: ['ㅓ', 'ㅏ'],
  ㅚ: ['ㅙ'],
};

/**
 * The forms a stem takes before an ending: the stem itself, its contracted
 * forms, and those forms with ㅆ (past), ㅂ (습니다 form) and ㄹ (을까요 form)
 * as the final consonant.
 */
export function stemForms(stem: string): string[] {
  const last = decomposeSyllable(stem.slice(-1));
  if (!last) return [stem];
  const forms = new Set<string>([stem]);
  if (last.jong === '') {
    const open: string[] = [stem];
    if (last.cho === 'ㅎ' && last.jung === 'ㅏ') {
      const hae = withLast(stem, 'ㅎ', 'ㅐ');
      if (hae) open.push(hae);
    }
    for (const v of CONTRACT[last.jung] ?? []) {
      const c = withLast(stem, last.cho, v);
      if (c) open.push(c);
    }
    for (const f of open) {
      forms.add(f);
      const p = decomposeSyllable(f.slice(-1));
      if (!p) continue;
      const past = withLast(f, p.cho, p.jung, 'ㅆ');
      if (past) forms.add(past);
    }
    for (const jong of ['ㅂ', 'ㄹ']) {
      const f = withLast(stem, last.cho, last.jung, jong);
      if (f) forms.add(f);
    }
  }
  return [...forms];
}

function isVerbLike(w: WordEntry): boolean {
  if (!w.hangul.endsWith('다') || w.hangul.length < 2) return false;
  return w.pos === 'verb' || w.pos === 'adjective' || w.hangul.includes(' ');
}

export interface WordIndex {
  /** Exact one-word entries. */
  exact: Map<string, WordEntry>;
  /** Stem form → verb/adjective entry. Plain stems win over contracted forms. */
  stems: Map<string, WordEntry>;
  /** Multi-word entries, split into words. */
  phrases: { words: string[]; entry: WordEntry }[];
}

export function createWordIndex(words: readonly WordEntry[]): WordIndex {
  const exact = new Map<string, WordEntry>();
  const stems = new Map<string, WordEntry>();
  const phrases: { words: string[]; entry: WordEntry }[] = [];
  for (const w of words) {
    const hangul = w.hangul.normalize('NFC').trim();
    if (!hangul) continue;
    if (hangul.includes(' ')) {
      phrases.push({ words: hangul.split(/\s+/u), entry: w });
      continue;
    }
    if (!exact.has(hangul)) exact.set(hangul, w);
    if (isVerbLike(w)) {
      const stem = hangul.slice(0, -1);
      if (!stems.has(stem)) stems.set(stem, w);
    }
  }
  // Contracted forms after every plain stem, so a plain stem is never shadowed.
  for (const [stem, w] of [...stems]) {
    for (const f of stemForms(stem)) if (!stems.has(f)) stems.set(f, w);
  }
  // Longest phrases first.
  phrases.sort((a, b) => b.words.length - a.words.length);
  return { exact, stems, phrases };
}

function matchStem(token: string, stems: ReadonlyMap<string, WordEntry>): WordEntry | null {
  for (let k = token.length; k >= 1; k--) {
    const entry = stems.get(token.slice(0, k));
    if (entry && VERB_ENDINGS.has(token.slice(k))) return entry;
  }
  return null;
}

/** Finds the word-bank entry for one word (eojeol) of a sentence. */
export function lookupWord(raw: string, index: WordIndex): WordEntry | null {
  const token = clean(raw);
  if (!token || !HANGUL.test(token)) return null;

  const exact = index.exact.get(token);
  if (exact) return exact;

  const verb = matchStem(token, index.stems);
  if (verb) return verb;

  // Strip particles one at a time (물이요 → 물이 → 물).
  let rest = token;
  for (let round = 0; round < 3; round++) {
    const particle = PARTICLES.find((p) => rest.length > p.length && rest.endsWith(p));
    if (!particle) break;
    rest = rest.slice(0, -particle.length);
    const hit = index.exact.get(rest);
    if (hit) return hit;
  }

  // Longest prefix of two or more syllables.
  for (let k = token.length - 1; k >= 2; k--) {
    const prefix = token.slice(0, k);
    const hit = index.exact.get(prefix) ?? index.stems.get(prefix);
    if (hit) return hit;
  }
  return null;
}

/** True if a sentence word matches one word of a multi-word entry. */
function phraseWordMatches(token: string, word: string, isLast: boolean): boolean {
  if (token === word) return true;
  if (!isLast || !word.endsWith('다') || word.length < 2) return false;
  const stem = word.slice(0, -1);
  return stemForms(stem).some((f) => token.startsWith(f) && VERB_ENDINGS.has(token.slice(f.length)));
}

/** Splits one Korean sentence into words and looks each one up. */
export function breakdownSentence(sentence: string, index: WordIndex): BreakdownRow[] {
  const tokens = sentence
    .normalize('NFC')
    .split(/\s+/u)
    .map(clean)
    .filter((t) => t && HANGUL.test(t));
  const rows: BreakdownRow[] = [];
  let i = 0;
  while (i < tokens.length) {
    const phrase = index.phrases.find(({ words }) =>
      words.every((w, j) => {
        const t = tokens[i + j];
        return t !== undefined && phraseWordMatches(t, w, j === words.length - 1);
      }),
    );
    if (phrase) {
      rows.push({ text: tokens.slice(i, i + phrase.words.length).join(' '), word: phrase.entry });
      i += phrase.words.length;
      continue;
    }
    const token = tokens[i]!;
    rows.push({ text: token, word: lookupWord(token, index) });
    i += 1;
  }
  return rows;
}

/** Every Korean sentence the exercise shows or says, without duplicates. */
export function koreanSentences(e: Exercise): string[] {
  let list: string[];
  switch (e.type) {
    case 'new_word':
      list = [e.word.ko, e.sentence.ko];
      break;
    case 'listen_choose':
      list = [e.audio_ko];
      break;
    case 'tile_build':
      list = [e.direction === 'en_to_ko' ? e.answer_text : e.prompt];
      break;
    case 'choose_form':
      list = [e.sentence_ko.replace('___', e.options[e.answer] ?? '')];
      break;
    case 'match_pairs':
      list = e.pairs.map((p) => p.ko);
      break;
    case 'translate_type':
      list = [e.answer_ko];
      break;
    case 'speak_repeat':
      list = [e.ko];
      break;
    case 'speak_respond':
      list = [e.prompt_ko, e.model_answer_ko];
      break;
    case 'listen_repeat_chain':
      list = e.steps.map((s) => s.ko);
      break;
    case 'dialogue':
      list = e.lines.map((l) => l.ko);
      break;
  }
  return [...new Set(list.map((s) => s.trim()).filter((s) => HANGUL.test(s)))];
}

/** The word-by-word breakdown of every Korean sentence of the exercise. */
export function breakdownExercise(e: Exercise, words: readonly WordEntry[] | WordIndex): SentenceBreakdown[] {
  const index = 'exact' in words ? words : createWordIndex(words);
  return koreanSentences(e).map((ko) => ({ ko, rows: breakdownSentence(ko, index) }));
}

/** Grammar notes for the exercise's grammar:gNNN refs, in ref order. */
export function grammarNotes(e: Exercise, grammar: readonly GrammarEntry[]): GrammarNote[] {
  const byId = new Map(grammar.map((g) => [g.id, g]));
  const notes: GrammarNote[] = [];
  for (const ref of e.refs) {
    if (!ref.startsWith('grammar:')) continue;
    const g = byId.get(ref.slice('grammar:'.length));
    if (!g || notes.some((n) => n.id === g.id)) continue;
    notes.push({ id: g.id, pattern: g.pattern, meaning: g.meaning, rule: g.form_rules[0] ?? null });
  }
  return notes;
}

export interface WordRef {
  /** The ref as in exercise.refs (word:w0001 or myword:<uuid>). */
  ref: string;
  /** Hangul, or null when unknown (a My-words entry not shown in this exercise). */
  ko: string | null;
  en: string | null;
}

/** The exercise's word refs with their Hangul, for "I don't need this word". */
export function wordRefsOf(e: Exercise, words: readonly WordEntry[]): WordRef[] {
  const byId = new Map(words.map((w) => [w.id, w]));
  const out: WordRef[] = [];
  for (const ref of new Set(e.refs)) {
    if (ref.startsWith('word:')) {
      const w = byId.get(ref.slice('word:'.length));
      out.push({ ref, ko: w?.hangul ?? null, en: w?.english ?? null });
    } else if (ref.startsWith('myword:')) {
      const own =
        e.type === 'new_word' && (e.word.id === ref || `myword:${e.word.id}` === ref) ? e.word : null;
      out.push({ ref, ko: own?.ko ?? null, en: own?.en ?? null });
    }
  }
  return out;
}

/** The Korean to read out for "Play slower", in order. */
export function mainKorean(e: Exercise): string[] {
  switch (e.type) {
    case 'new_word':
      return [e.word.ko, e.sentence.ko];
    case 'speak_respond':
      return [e.prompt_ko, e.model_answer_ko];
    default:
      return koreanSentences(e);
  }
}
