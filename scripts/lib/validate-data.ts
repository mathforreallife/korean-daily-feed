// Checks data/curriculum.json, grammar.json, words.json and hangul.json for
// consistency. Used by `npm run validate:data` and by the unit tests.
import { findRomanization, hasLatin, isNFC } from '../../src/lib/text.ts';

export interface Unit {
  id: string;
  title: string;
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
    if (!u.review_of_duolingo && (n < 8 || n > 16)) warn(`${at}: ${n} core words (aim for 10–15)`);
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
