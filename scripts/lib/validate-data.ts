// Checks data/curriculum.json, grammar.json, words.json and hangul.json for
// consistency. Used by `npm run validate:data` and by the unit tests.
import { findRomanization, hasLatin, isNFC } from '../../src/lib/text.ts';

export interface Unit {
  id: string;
  title: string;
  /** CEFR level (PLAN §17): every A1 unit comes before the first A2 unit. */
  level: 'A1' | 'A2';
  goals: string[];
  grammar_ids: string[];
  review_grammar_ids?: string[];
  core_word_ids: string[];
  speaking_goals: string[];
  politeness: 'polite' | 'casual' | 'formal tip';
  prereqs: string[];
  review_of_duolingo?: boolean;
}
export interface GrammarPoint {
  id: string;
  pattern: string;
  meaning: string;
  form_rules: string[];
  example: { ko: string; en: string };
  politeness_notes: string;
  common_mistakes: { wrong: string; right: string; why: string }[];
  /** Teach it for recognition (reading, listening) before asking the learner to produce it. */
  recognition_first?: boolean;
}
export interface Word {
  id: string;
  hangul: string;
  english: string;
  pos: string;
  krdict_grade: string;
  importance_rank: number;
  topic_tags: string[];
  example: { ko: string; en: string };
  polite_form?: string;
}
export interface Letter {
  id: string;
  letter: string;
  name: string;
  type: 'basic_consonant' | 'double_consonant' | 'basic_vowel' | 'compound_vowel';
  sound: string;
  say: string;
}
export interface CourseData {
  curriculum: { version: number; units: Unit[] };
  grammar: { version: number; grammar: GrammarPoint[] };
  words: { version: number; words: Word[] };
  hangul: { version: number; letters: Letter[] };
}

export interface Report {
  errors: string[];
  warnings: string[];
}

const POLITENESS = new Set(['polite', 'casual', 'formal tip']);
const LEVELS = new Set(['A1', 'A2']);
const GRADES = new Set(['초급', '중급', '고급', '없음']);

/** Walks every string in a value, with a path like words[3].example.ko. */
function* strings(value: unknown, path: string): Generator<[string, string]> {
  if (typeof value === 'string') yield [path, value];
  else if (Array.isArray(value)) for (let i = 0; i < value.length; i++) yield* strings(value[i], `${path}[${i}]`);
  else if (value && typeof value === 'object')
    for (const [k, v] of Object.entries(value)) yield* strings(v, path ? `${path}.${k}` : k);
}

export function validateCourseData(d: CourseData): Report {
  const errors: string[] = [];
  const warnings: string[] = [];
  const err = (m: string) => errors.push(m);
  const warn = (m: string) => warnings.push(m);

  // Every string: NFC; English-ish fields: no romanization.
  for (const [name, file] of Object.entries(d)) {
    for (const [p, s] of strings(file, name)) {
      if (!isNFC(s)) err(`${p}: not NFC-normalised`);
      if (s !== s.trim()) warn(`${p}: leading/trailing spaces`);
      const roman = findRomanization(s);
      if (roman.length) err(`${p}: romanization ${JSON.stringify(roman)} in "${s}"`);
    }
  }

  // ── Words
  const words = d.words.words;
  const wordIds = new Set<string>();
  const byHangul = new Map<string, Word>();
  words.forEach((w, i) => {
    const at = `words[${i}] ${w.id}`;
    if (!/^w\d{4}$/.test(w.id)) err(`${at}: bad id`);
    if (wordIds.has(w.id)) err(`${at}: duplicate id`);
    wordIds.add(w.id);
    if (!w.hangul || hasLatin(w.hangul)) err(`${at}: hangul must be Korean only`);
    // Homonyms (일 = one / day / work) are allowed when the meanings differ.
    const prev = byHangul.get(w.hangul);
    if (prev && prev.english.toLowerCase() === w.english.toLowerCase())
      err(`${at}: "${w.hangul}" duplicates ${prev.id}`);
    else if (prev) warn(`${at}: homonym of ${prev.id} ("${w.hangul}": ${prev.english} / ${w.english})`);
    byHangul.set(w.hangul, w);
    if (!w.english) err(`${at}: missing english`);
    if (!GRADES.has(w.krdict_grade)) err(`${at}: krdict_grade must be one of ${[...GRADES].join('/')}`);
    if (w.importance_rank !== i + 1) err(`${at}: importance_rank ${w.importance_rank} should be ${i + 1} (file order)`);
    if (!w.example?.ko || !w.example?.en) err(`${at}: missing example`);
    else {
      if (hasLatin(w.example.ko)) err(`${at}: Latin letters in example.ko`);
      if (!/[.?!]$/.test(w.example.ko)) warn(`${at}: example.ko should end with . ? or !`);
      if (w.example.ko.length > 50) warn(`${at}: long example (${w.example.ko.length} chars)`);
    }
    if (w.polite_form && hasLatin(w.polite_form)) err(`${at}: Latin letters in polite_form`);
    if ((w.pos === 'verb' || w.pos === 'adjective') && !w.polite_form) warn(`${at}: ${w.pos} without polite_form`);
  });

  // ── Grammar
  const grammar = d.grammar.grammar;
  const grammarIds = new Set<string>();
  grammar.forEach((g, i) => {
    const at = `grammar[${i}] ${g.id}`;
    if (!/^g\d{3}$/.test(g.id)) err(`${at}: bad id`);
    if (grammarIds.has(g.id)) err(`${at}: duplicate id`);
    grammarIds.add(g.id);
    if (!g.pattern || !g.meaning) err(`${at}: missing pattern or meaning`);
    if (!g.form_rules?.length) err(`${at}: no form_rules`);
    if (!g.example?.ko || hasLatin(g.example.ko)) err(`${at}: example.ko missing or has Latin letters`);
    if (!g.common_mistakes?.length) warn(`${at}: no common_mistakes (they feed look-alike distractors)`);
    for (const m of g.common_mistakes ?? []) {
      if (m.wrong === m.right) err(`${at}: a common mistake has wrong === right ("${m.wrong}")`);
      if (hasLatin(m.wrong) || hasLatin(m.right)) err(`${at}: Latin letters in a common mistake`);
    }
    if (/formal way/i.test(g.politeness_notes) && !/Formal way: /.test(g.politeness_notes))
      warn(`${at}: write formal tips as "Formal way: ..."`);
  });

  // ── Units
  const units = d.curriculum.units;
  const unitIndex = new Map<string, number>();
  const wordUnit = new Map<string, string>();
  const grammarUnit = new Map<string, string>();
  units.forEach((u, i) => {
    const at = `units[${i}] ${u.id}`;
    const expected = `u${String(i + 1).padStart(2, '0')}`;
    if (u.id !== expected) err(`${at}: id should be ${expected}`);
    unitIndex.set(u.id, i);
    if (!u.title) err(`${at}: missing title`);
    if (!u.goals?.length) err(`${at}: no goals`);
    if (!u.speaking_goals?.length) err(`${at}: no speaking_goals`);
    if (!POLITENESS.has(u.politeness)) err(`${at}: bad politeness "${u.politeness}"`);
    if (!LEVELS.has(u.level)) err(`${at}: level must be "A1" or "A2"`);
    else if (u.level === 'A1' && units.slice(0, i).some((p) => p.level === 'A2'))
      err(`${at}: an A1 unit must come before every A2 unit`);
    for (const p of u.prereqs ?? []) {
      const pi = unitIndex.get(p);
      if (pi === undefined) err(`${at}: prereq ${p} is not an earlier unit`);
    }
    for (const gid of u.grammar_ids) {
      if (!grammarIds.has(gid)) err(`${at}: unknown grammar ${gid}`);
      const prev = grammarUnit.get(gid);
      if (prev) err(`${at}: grammar ${gid} already introduced in ${prev}`);
      grammarUnit.set(gid, u.id);
    }
    for (const gid of u.review_grammar_ids ?? []) {
      if (!grammarIds.has(gid)) err(`${at}: unknown review grammar ${gid}`);
      else if (!grammarUnit.has(gid)) err(`${at}: reviews ${gid} before it is introduced`);
    }
    for (const wid of u.core_word_ids) {
      if (!wordIds.has(wid)) err(`${at}: unknown word ${wid}`);
      const prev = wordUnit.get(wid);
      if (prev) err(`${at}: word ${wid} already in ${prev}`);
      wordUnit.set(wid, u.id);
    }
    const n = u.core_word_ids.length;
    // About 10–15 words; up to 17 is fine at 2–3 new words a day.
    if (!u.review_of_duolingo && (n < 8 || n > 17)) warn(`${at}: ${n} core words (aim for 10–15)`);
  });
  for (const w of words) if (!wordUnit.has(w.id)) warn(`word ${w.id} ${w.hangul} is in no unit`);
  for (const g of grammar) if (!grammarUnit.has(g.id)) warn(`grammar ${g.id} ${g.pattern} is in no unit`);

  // Words should appear in the bank in course order (importance first).
  const order = units.flatMap((u) => u.core_word_ids);
  const pos = new Map(words.map((w, i) => [w.id, i]));
  for (let i = 1; i < order.length; i++) {
    if ((pos.get(order[i]!) ?? 0) < (pos.get(order[i - 1]!) ?? 0)) {
      warn(`words.json order differs from course order near ${order[i]}`);
      break;
    }
  }

  // ── Vocab control: Korean in goals and examples uses only words known by then.
  for (const p of checkDataVocab(d))
    err(`${p.path} (${p.unit}): "${p.word}" is not a word of ${p.unit} or an earlier unit, in "${p.text}"`);

  // ── Hangul chart
  const letters = d.hangul.letters;
  const counts: Record<string, number> = {};
  const seen = new Set<string>();
  letters.forEach((l, i) => {
    if (l.id !== `j${String(i + 1).padStart(2, '0')}`) err(`hangul[${i}]: id should be j${String(i + 1).padStart(2, '0')}`);
    if (seen.has(l.letter)) err(`hangul[${i}]: duplicate letter ${l.letter}`);
    seen.add(l.letter);
    counts[l.type] = (counts[l.type] ?? 0) + 1;
    if (!l.say || hasLatin(l.say)) err(`hangul[${i}]: "say" must be Korean`);
  });
  const want = { basic_consonant: 14, double_consonant: 5, basic_vowel: 10, compound_vowel: 11 };
  for (const [t, n] of Object.entries(want))
    if (counts[t] !== n) err(`hangul: expected ${n} ${t}, found ${counts[t] ?? 0}`);

  return { errors, warnings };
}

// ── Vocab control for the course data (PLAN §17) ────────────────────────────
// A simple lookup, kept separate from src/lib/vocab: every Korean word in a
// unit's title/goals/speaking goals, a grammar example or a word example must
// be a word of that unit or an earlier one (the Duolingo review unit comes
// first), a Korean word of a grammar point taught by then, or a listed name.
// A word matches exactly, or as a known stem/noun followed by particles and
// endings (먹 + 었어요, 학생 + 이에요, 카페 + 에서 + 는).

const S_BASE = 0xac00;
const S_LAST = 0xd7a3;
/** Final-consonant indexes used by verb forms: ㄴ ㄹ ㅁ ㅂ ㅆ. */
const FINALS = [4, 8, 16, 17, 20];

function finalIndex(syllable: string): number {
  const c = syllable.charCodeAt(0);
  return c >= S_BASE && c <= S_LAST ? (c - S_BASE) % 28 : -1;
}
function setFinal(syllable: string, final: number): string {
  const c = syllable.charCodeAt(0) - S_BASE;
  return String.fromCharCode(S_BASE + c - (c % 28) + final);
}

/** Particles, copula forms and verb endings that may follow a known stem, chained (에서 + 는, 었 + 어요). */
export const DATA_ENDINGS: readonly string[] = [
  // particles
  '은', '는', '이', '가', '을', '를', '에', '에서', '에게', '한테', '께', '도', '만', '랑', '이랑', '하고',
  '와', '과', '의', '로', '으로', '까지', '부터', '보다', '처럼', '요', '들', '씩',
  // copula
  '이에요', '예요', '에요', '이었어요', '였어요', '이었어', '였어', '이었', '였', '이야', '야', '이고', '이지만',
  '이라서', '라서', '이어서', '여서', '이니까', '니까', '이면', '면', '인', '이세요', '입니다', '이죠', '죠', '이네요',
  // verb endings (after the stem, the 요-form stem or a stem with a final ㄴ ㄹ ㅂ ㅆ added)
  '다', '고', '지', '지만', '지요', '네요', '네', '는데', '데', '기', '게', '겠', '습니다', '니다', '습니까', '니까',
  '으니까', '으면', '으러', '러', '으세요', '세요', '셨', '으셨', '셔', '시', '으시', '자', '을까요', '까요',
  '을까', '까', '을게요', '게요', '을', '은', '어', '아', '여', '어요', '아요', '었', '았', '서', '어서', '아서',
  '어야', '아야', '어도', '아도', '으니', '는지', '거든요', '잖아요', '구나', '군요',
];

/**
 * Korean words that belong to a grammar point rather than the word bank.
 * They count as known from the unit that teaches a grammar point whose
 * pattern contains `pattern`.
 */
const GRAMMAR_WORDS: readonly { pattern: string; words: { hangul: string; pos: string; polite_form?: string }[] }[] = [
  { pattern: '아니에요', words: [{ hangul: '아니다', pos: 'adjective', polite_form: '아니에요' }] },
  { pattern: '아니야', words: [{ hangul: '아니다', pos: 'adjective', polite_form: '아니에요' }] },
  { pattern: '이 / 그 / 저', words: [{ hangul: '그', pos: 'determiner' }] },
  { pattern: '거예요', words: [{ hangul: '거', pos: 'noun' }] },
  { pattern: '거야', words: [{ hangul: '거', pos: 'noun' }] },
  { pattern: '0 = 공', words: [{ hangul: '공', pos: 'number' }] },
  { pattern: '어때요', words: [{ hangul: '어떻다', pos: 'adjective', polite_form: '어때요' }] },
  {
    pattern: 'N년 N월',
    words: [
      { hangul: '년', pos: 'counter' },
      { hangul: '월', pos: 'counter' },
      { hangul: '유월', pos: 'noun' },
      { hangul: '시월', pos: 'noun' },
      { hangul: '며칠', pos: 'noun' },
    ],
  },
  { pattern: '반말', words: [{ hangul: '반말', pos: 'noun' }] },
  { pattern: '고 싶어요', words: [{ hangul: '싶다', pos: 'adjective', polite_form: '싶어요' }] },
  { pattern: '못', words: [{ hangul: '못', pos: 'adverb' }, { hangul: '잘하다', pos: 'verb', polite_form: '잘해요' }, { hangul: '못하다', pos: 'verb', polite_form: '못해요' }] },
  { pattern: '수 있어요', words: [{ hangul: '수', pos: 'noun' }] },
  { pattern: '마세요', words: [{ hangul: '말다', pos: 'verb', polite_form: '말아요' }] },
  { pattern: '않아요', words: [{ hangul: '않다', pos: 'verb', polite_form: '않아요' }] },
  { pattern: '전에', words: [{ hangul: '전', pos: 'noun' }, { hangul: '후', pos: 'noun' }] },
];

/** Pieces of grammar labels in English text: the 으 of -(으)ㄹ. */
const FRAGMENTS: ReadonlySet<string> = new Set(['으']);

/** Proper names used in examples. Lessons list theirs in lesson.names. */
export const DATA_NAMES: ReadonlySet<string> = new Set(['민수', '지수']);

/** Short forms of native numbers before a counter (하나 → 한). */
const NUMBER_SHORT: Record<string, string> = { 하나: '한', 둘: '두', 셋: '세', 넷: '네', 스물: '스무', 열하나: '열한', 열둘: '열두' };

interface Lexicon {
  exact: Set<string>;
  stems: Set<string>;
  numbers: Set<string>;
  /** Forms of 하다 (하, 해, 했, 할…), for noun + 하다 (숙제해요). */
  hada: Set<string>;
}

/** Contracted forms (누구 + 가 → 누가, 이거 + 이 → 이게). */
const ALIASES: Record<string, string[]> = {
  누구: ['누가'],
  이거: ['이게', '이건'],
  그거: ['그게', '그건'],
  저거: ['저게', '저건'],
  뭐: ['뭘'],
};

function addPoliteStem(stems: Set<string>, p: string): void {
  stems.add(p);
  const last = p.at(-1) ?? '';
  const head = p.slice(0, -1);
  if (head && (last === '어' || last === '아')) stems.add(head);
  if (head && last === '워') stems.add(head + '우');
  if (head && last === '해') stems.add(head + '하');
}

/** Adds a word's surface forms to the lexicon. */
function addEntry(lex: Lexicon, w: { hangul: string; pos: string; polite_form?: string }): void {
  const parts = w.hangul.split(' ').filter(Boolean);
  const last = parts.pop() ?? '';
  for (const p of parts) {
    lex.exact.add(p);
    lex.stems.add(p);
  }
  if (w.pos === 'number' || w.pos === 'counter') lex.numbers.add(last);
  const short = NUMBER_SHORT[last];
  if (short) {
    lex.stems.add(short);
    lex.numbers.add(short);
  }
  const forms = new Set<string>();
  if ((w.pos === 'verb' || w.pos === 'adjective' || w.pos === 'expression') && last.endsWith('다') && last.length > 1) {
    const stem = last.slice(0, -1);
    forms.add(stem);
    // ㄹ verbs drop ㄹ (살다 → 사세요, 산), and -하다 verbs also work as a noun (공부 안 해요).
    const end = stem.at(-1) ?? '';
    if (finalIndex(end) === 8) forms.add(stem.slice(0, -1) + setFinal(end, 0));
    if (stem.endsWith('하') && stem.length > 1) lex.stems.add(stem.slice(0, -1));
    const polite = w.polite_form?.split(' ').pop();
    if (polite?.endsWith('요')) addPoliteStem(forms, polite.slice(0, -1));
  } else if (last.endsWith('요') && last.length > 1) {
    lex.exact.add(last);
    addPoliteStem(forms, last.slice(0, -1));
  } else {
    lex.stems.add(last);
  }
  // Verb stems ending in a vowel also take a final ㄴ ㄹ ㅁ ㅂ ㅆ (가 → 간, 갈, 갑, 갔).
  for (const s of [...forms]) {
    const end = s.at(-1) ?? '';
    if (finalIndex(end) === 0) for (const f of FINALS) forms.add(s.slice(0, -1) + setFinal(end, f));
  }
  for (const s of forms) {
    lex.stems.add(s);
    if (last === '하다') lex.hada.add(s);
  }
  for (const a of ALIASES[last] ?? []) lex.stems.add(a);
}

const endingSet = new Set(DATA_ENDINGS);
const maxEnding = Math.max(...DATA_ENDINGS.map((e) => e.length));
function isEndingChain(s: string, depth = 0): boolean {
  if (s === '') return true;
  if (depth > 4) return false;
  for (let n = Math.min(maxEnding, s.length); n >= 1; n--)
    if (endingSet.has(s.slice(0, n)) && isEndingChain(s.slice(n), depth + 1)) return true;
  return false;
}

function isNumberChain(lex: Lexicon, s: string): boolean {
  // Two or more number words or counters (오천, 이십이, 십일월), then endings.
  const ok = (i: number, pieces: number): boolean => {
    if (pieces >= 2 && isEndingChain(s.slice(i))) return true;
    for (let j = s.length; j > i; j--) if (lex.numbers.has(s.slice(i, j)) && ok(j, pieces + 1)) return true;
    return false;
  };
  return ok(0, 0);
}

function knownToken(lex: Lexicon, token: string): boolean {
  if (lex.exact.has(token) || DATA_NAMES.has(token)) return true;
  for (let i = token.length; i >= 1; i--) {
    const head = token.slice(0, i);
    if ((lex.stems.has(head) || DATA_NAMES.has(head)) && isEndingChain(token.slice(i))) return true;
  }
  // Noun + 하다 (숙제 + 해야), when both are known.
  for (let i = token.length - 1; i >= 1; i--) {
    if (!lex.stems.has(token.slice(0, i))) continue;
    const rest = token.slice(i);
    for (let j = rest.length; j >= 1; j--) if (lex.hada.has(rest.slice(0, j)) && isEndingChain(rest.slice(j))) return true;
  }
  // A bare ending in a grammar label (이에요, 예요) or two number words (오천, 십일월).
  return FRAGMENTS.has(token) || endingSet.has(token) || isNumberChain(lex, token);
}

/** The Hangul words of a string (runs of Hangul syllables). */
export function hangulWords(s: string): string[] {
  return s.match(/[가-힣]+/g) ?? [];
}

export interface VocabProblem {
  path: string;
  unit: string;
  word: string;
  text: string;
}

/** Lists every Korean word in the course data that is not yet known at its unit. */
export function checkDataVocab(d: CourseData): VocabProblem[] {
  const units = d.curriculum.units;
  const byId = new Map(d.words.words.map((w) => [w.id, w]));
  const grammarUnit = new Map<string, number>();
  const wordUnit = new Map<string, number>();
  units.forEach((u, i) => {
    for (const g of u.grammar_ids) if (!grammarUnit.has(g)) grammarUnit.set(g, i);
    for (const w of u.core_word_ids) if (!wordUnit.has(w)) wordUnit.set(w, i);
  });
  // Cumulative lexicons: lexicons[i] knows everything up to and including unit i.
  const lexicons: Lexicon[] = [];
  const lex: Lexicon = { exact: new Set(), stems: new Set(), numbers: new Set(), hada: new Set() };
  units.forEach((u, i) => {
    for (const id of u.core_word_ids) {
      const w = byId.get(id);
      if (w) addEntry(lex, w);
    }
    for (const g of d.grammar.grammar) {
      if (grammarUnit.get(g.id) !== i) continue;
      for (const rule of GRAMMAR_WORDS) if (g.pattern.includes(rule.pattern)) for (const w of rule.words) addEntry(lex, w);
    }
    lexicons.push({ exact: new Set(lex.exact), stems: new Set(lex.stems), numbers: new Set(lex.numbers), hada: new Set(lex.hada) });
  });

  const problems: VocabProblem[] = [];
  const check = (path: string, unitIdx: number | undefined, text: string, extra: string[] = []) => {
    if (unitIdx === undefined) return;
    const known = lexicons[unitIdx];
    if (!known) return;
    for (const word of hangulWords(text)) {
      if (extra.includes(word) || knownToken(known, word)) continue;
      problems.push({ path, unit: units[unitIdx]!.id, word, text });
    }
  };
  units.forEach((u, i) => {
    check(`${u.id}.title`, i, u.title);
    u.goals.forEach((g, j) => check(`${u.id}.goals[${j}]`, i, g));
    u.speaking_goals.forEach((g, j) => check(`${u.id}.speaking_goals[${j}]`, i, g));
  });
  for (const g of d.grammar.grammar) {
    const i = grammarUnit.get(g.id);
    check(`${g.id}.example`, i, g.example.ko);
    g.common_mistakes.forEach((m, j) => check(`${g.id}.common_mistakes[${j}].right`, i, m.right));
  }
  for (const w of d.words.words) check(`${w.id}.example`, wordUnit.get(w.id), w.example.ko);
  return problems;
}
