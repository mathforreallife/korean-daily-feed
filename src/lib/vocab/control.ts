// Vocab control (PLAN §17): every Korean word in a lesson must be a word the
// learner already knows or one of today's new words. Used by the lesson
// validator (`npm run validate:lesson`).
//
// Known words are, without --known: every word of an earlier unit (in
// data/curriculum.json order) plus the Duolingo start point (units with
// review_of_duolingo). With --known (written by gen:context from the learner's
// progress): the known list plus the Duolingo start point. Always added:
// today's new_word_ids, lesson.names, the learner's My words, and the Korean
// words of taught grammar patterns (싶어요 of V-고 싶어요, 거예요 of
// V-(으)ㄹ 거예요). Particles and endings attach to known stems through the
// lookup (lookup.ts).
//
// Taught grammar is, without --known: the grammar of earlier units and the
// Duolingo start point plus lesson.grammar_ids. With --known: the grammar ids
// in the known list, the start point's grammar and lesson.grammar_ids only,
// so gen:context must list every taught grammar id in known.json.
//
// Three limits keep the check honest:
// - a form of a word-bank verb the learner hasn't met is unknown, even when a
//   set expression (주세요 → 줘요) or an example in a grammar pattern (안녕히
//   가세요 → 갔어요, 안 먹어요 → 먹어요) shares its stem;
// - the past tense needs its grammar point: -았/었/했어요 (g042) on verbs and
//   N이었어요/였어요 (g043) on nouns;
// - every other ending and particle needs its grammar point too (커피를 needs
//   g029, 가서 g055; endings.ts has the table). The 요 form, the copula and the
//   formal form are always fine. Wrong options and English text may use a
//   wrong form of a known word (가요 / 가세요 / 가서), so this limit skips them.
import type { Exercise, Lesson } from '../lesson/types.ts';
import {
  PARTICLES,
  VERB_ENDINGS,
  cleanWord,
  createWordIndex,
  matchPhrase,
  matchWord,
  splitNumber,
  type WordEntry,
  type WordIndex,
  type WordMatch,
} from './lookup.ts';
import { tokenizeKorean } from './tokenize.ts';
import { BASIC_PARTICLE_GRAMMAR, endingNeeds, type EndingNeed } from './endings.ts';
import { decomposeSyllable } from '../hangul/jamo.ts';

export interface VocabWord extends WordEntry {
  /** The unit that teaches the word; when absent, the first unit listing it in core_word_ids. */
  unit_id?: string;
}

export interface VocabUnit {
  id: string;
  core_word_ids?: readonly string[];
  grammar_ids?: readonly string[];
  review_grammar_ids?: readonly string[];
  /** The Duolingo start point: its words count as known from day 1. */
  review_of_duolingo?: boolean;
}

export interface GrammarPattern {
  id: string;
  pattern: string;
}

export interface MyWord {
  id?: string;
  hangul: string;
  english?: string;
}

/** What the vocab check needs: the word bank and curriculum, plus the learner's known words. */
export interface VocabContext {
  /** The whole word bank (data/words.json). */
  words: readonly VocabWord[];
  /** The units in course order (data/curriculum.json). */
  units: readonly VocabUnit[];
  /** Grammar patterns (data/grammar.json); their Korean words count once the point is taught. */
  grammar?: readonly GrammarPattern[];
  /**
   * The learner's known items (--known): word ids (w0012 or word:w0012),
   * Hangul words, and grammar ids (g012 or grammar:g012). When given, it
   * replaces "every word of an earlier unit".
   */
  known?: readonly string[];
  /** The learner's My words (Duolingo, Busuu, marked in lessons): known by their Hangul. */
  myWords?: readonly MyWord[];
}

export interface VocabOptions {
  /** Each new word must appear in the Korean of at least this many exercises. Default 4. */
  minNewWordUses?: number;
}

export interface VocabIssue {
  exerciseId: string | null;
  field: string;
  word: string;
  message: string;
}

export interface VocabReport {
  errors: string[];
  warnings: string[];
  /** One per unknown word (deduplicated per exercise), with the same text as in errors. */
  issues: VocabIssue[];
  /** New word id → ids of the exercises whose Korean uses it. */
  newWordUses: Record<string, string[]>;
}

/** One string of the lesson that may hold Korean. */
export interface VocabField {
  exerciseId: string | null;
  exerciseType: string | null;
  /** Path inside the exercise (lines[3].options[1]) or the lesson (summary, sections[0].title). */
  field: string;
  text: string;
  /** 'korean' = a Korean field; 'english' = English text that may quote Korean (tips, translations). */
  kind: 'korean' | 'english';
  /** A wrong option or tile: never counts as a use of a new word. */
  distractor: boolean;
  /** A bare particle or ending (이에요, -세요) is fine here: choose_form options and English text. */
  fragmentOk: boolean;
  /** choose_form: the sentence with the ___ blank this option fills. */
  blankSentence?: string;
  /**
   * An extra accepted answer (accepted_ko, expected_ko): its words must be
   * known, but it may use an ending not taught yet. The learner never sees it
   * as a model; it only stops a right answer they know from elsewhere being
   * marked wrong.
   */
  alternative?: boolean;
  /** An answer tile: the next tile, which some endings of its last word depend on (가고 | 싶어요). */
  next?: string;
}

const BLANK = '___';
const SKIP_KEYS = new Set([
  'id',
  'type',
  'skill',
  'refs',
  'hands_free',
  'est_seconds',
  'direction',
  'speaker',
  'answer',
  'placement',
  'pause_seconds',
]);
const LESSON_SKIP_KEYS = new Set([
  'schema_version',
  'id',
  'for_date',
  'kind',
  'unit_id',
  'new_word_ids',
  'review_refs',
  'grammar_ids',
  'names',
  'sections',
]);
const HANGUL = /[가-힣]/u;

/** Visits every string in a value, with a path like lines[2].ko. */
function walkStrings(value: unknown, path: string, visit: (path: string, s: string) => void, skip: ReadonlySet<string>): void {
  if (typeof value === 'string') visit(path, value);
  else if (Array.isArray(value)) value.forEach((v, i) => walkStrings(v, `${path}[${i}]`, visit, skip));
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      if (skip.has(k)) continue;
      walkStrings(v, path ? `${path}.${k}` : k, visit, skip);
    }
  }
}

/** The Korean fields of one exercise, by role. */
function exerciseKoreanFields(e: Exercise): Omit<VocabField, 'exerciseId' | 'exerciseType'>[] {
  const out: Omit<VocabField, 'exerciseId' | 'exerciseType'>[] = [];
  const ko = (field: string, text: string, distractor = false) =>
    out.push({ field, text, kind: 'korean', distractor, fragmentOk: false });
  const alt = (field: string, text: string) => out.push({ field, text, kind: 'korean', distractor: false, fragmentOk: false, alternative: true });
  switch (e.type) {
    case 'new_word':
      ko('word.ko', e.word.ko);
      ko('sentence.ko', e.sentence.ko);
      break;
    case 'listen_choose':
      ko('audio_ko', e.audio_ko);
      e.options.forEach((o, i) => ko(`options[${i}].ko`, o.ko, i !== e.answer));
      break;
    case 'tile_build':
      if (e.direction === 'en_to_ko') {
        ko('answer_text', e.answer_text);
        // Each tile is checked alone, so it carries the next tile: 마시고 | 싶어요 is g044, not g054.
        e.answer_tiles.forEach((t, i) =>
          out.push({ field: `answer_tiles[${i}]`, text: t, kind: 'korean', distractor: false, fragmentOk: false, next: e.answer_tiles[i + 1] }),
        );
        e.distractor_tiles.forEach((t, i) => ko(`distractor_tiles[${i}]`, t, true));
      } else {
        ko('prompt', e.prompt);
      }
      break;
    case 'choose_form': {
      const right = e.options[e.answer] ?? '';
      ko('sentence_ko', e.sentence_ko.split(BLANK).join(right));
      e.options.forEach((o, i) =>
        out.push({
          field: `options[${i}]`,
          text: o,
          kind: 'korean',
          distractor: i !== e.answer,
          fragmentOk: true,
          blankSentence: e.sentence_ko,
        }),
      );
      break;
    }
    case 'match_pairs':
      e.pairs.forEach((p, i) => ko(`pairs[${i}].ko`, p.ko));
      break;
    case 'translate_type':
      ko('answer_ko', e.answer_ko);
      (e.accepted_ko ?? []).forEach((a, i) => alt(`accepted_ko[${i}]`, a));
      break;
    case 'speak_repeat':
      ko('ko', e.ko);
      break;
    case 'speak_respond':
      ko('prompt_ko', e.prompt_ko);
      ko('model_answer_ko', e.model_answer_ko);
      e.expected_ko.forEach((x, i) => alt(`expected_ko[${i}]`, x));
      break;
    case 'listen_repeat_chain':
      e.steps.forEach((s, i) => ko(`steps[${i}].ko`, s.ko));
      break;
    case 'dialogue':
      e.lines.forEach((l, i) => {
        ko(`lines[${i}].ko`, l.ko);
        if (l.speaker === 'you') l.options.forEach((o, j) => ko(`lines[${i}].options[${j}]`, o, j !== l.answer));
      });
      break;
  }
  return out;
}

/**
 * Every string of the lesson that may hold Korean, with its role: the Korean
 * fields of each exercise (right answers, wrong options, prompts, dialogue
 * lines) and all other text (tips, translations, titles) as 'english'.
 */
export function lessonVocabFields(lesson: Lesson): VocabField[] {
  const fields: VocabField[] = [];
  walkStrings(
    lesson,
    '',
    (field, text) => {
      if (HANGUL.test(text)) fields.push({ exerciseId: null, exerciseType: null, field, text, kind: 'english', distractor: false, fragmentOk: true });
    },
    LESSON_SKIP_KEYS,
  );
  lesson.sections.forEach((s, i) => {
    if (HANGUL.test(s.title)) {
      fields.push({ exerciseId: null, exerciseType: null, field: `sections[${i}].title`, text: s.title, kind: 'english', distractor: false, fragmentOk: true });
    }
    for (const e of s.exercises) {
      const korean = exerciseKoreanFields(e);
      const koPaths = new Set(korean.map((f) => f.field));
      for (const f of korean) fields.push({ ...f, exerciseId: e.id, exerciseType: e.type });
      // choose_form's sentence_ko is checked filled in (above); everything else is English text.
      walkStrings(
        e,
        '',
        (field, text) => {
          if (koPaths.has(field) || field === 'sentence_ko' || field === 'word.id' || !HANGUL.test(text)) return;
          fields.push({ exerciseId: e.id, exerciseType: e.type, field, text, kind: 'english', distractor: false, fragmentOk: true });
        },
        SKIP_KEYS,
      );
    }
  });
  return fields;
}

// ---- Known words -----------------------------------------------------------

const WORD_ID = /^(?:word:)?(w\d{4})$/;
const GRAMMAR_ID = /^(?:grammar:)?(g\d{3})$/;
const SYLLABLES = /^[가-힣]+$/u;

/** Bits of Korean that may stand alone when a tip or option talks about grammar. */
const FRAGMENTS: ReadonlySet<string> = new Set([
  ...PARTICLES,
  ...VERB_ENDINGS,
  '으',
  '이',
  '시',
  '으시',
  '았',
  '었',
  '였',
  '겠',
  '해',
  '했',
  '예',
  '에',
  '아',
  '어',
  '와',
  '워',
]);

/** True if a chunk of Korean is made of at most `max` grammar fragments (이예요 = 이 + 예요). */
function isFragmentChain(t: string, max: number): boolean {
  if (FRAGMENTS.has(t)) return true;
  if (max <= 1) return false;
  for (let k = 1; k < t.length; k++) {
    if (FRAGMENTS.has(t.slice(0, k)) && isFragmentChain(t.slice(k), max - 1)) return true;
  }
  return false;
}

/**
 * A bare particle or ending quoted where grammar is talked about: 이에요 as a
 * choose_form option; -세요, ~요, N을 or a misspelling like 이예요 in English
 * text. `isWord` says whether a token is a real word (가게, 가세요, 보다 "to
 * see"): in English text such a token is checked as a word, never let through
 * as a chain of fragments (가 + 게) or as a homograph of a particle (보다).
 */
function isFragment(t: string, prev: string | undefined, inEnglish: boolean, isWord: (t: string, whole: boolean) => boolean): boolean {
  if (FRAGMENTS.has(t)) return !inEnglish || !isWord(t, true);
  if (!inEnglish) return false;
  // Marked as a bit of grammar: -세요, ~요, N을, V-고, (으)세요.
  if (prev === '-' || prev === '~' || (prev !== undefined && /[NVA)]/u.test(prev))) return true;
  return t.length <= 4 && !isWord(t, false) && isFragmentChain(t, 2);
}

/** Korean words of a grammar pattern ("V-고 싶어요" → 싶어요), as word entries. */
export function grammarPatternEntries(g: GrammarPattern): WordEntry[] {
  const out: WordEntry[] = [];
  const english = `grammar ${g.id}: ${g.pattern}`;
  const id = `grammar:${g.id}`;
  const strip = (chunk: string) => chunk.replace(/^[(["“]+|[)\]"”.?!]+$/gu, '');
  // Alternatives joined by "/" stay together ("이 / 그 / 저" → 이/그/저).
  const groups = g.pattern.normalize('NFC').replace(/\s*\/\s*/gu, '/').split(/[\s·…,;:+=→]+/u);
  for (const group of groups) {
    const alts = group.split('/').map(strip);
    // A particle-like chunk is a word among other words (이 "this" of 이 / 그 / 저,
    // 나 of 나 / 너), but an ending among endings (가 of N이/가, 이/가).
    const amongWords = alts.some((a) => SYLLABLES.test(a) && !PARTICLES.includes(a));
    for (const raw of alts) {
      // "(한" and "괜찮아요.)" keep their word; N(이)랑, V-(으)ㄹ, N이에요 are endings, skipped.
      if (!SYLLABLES.test(raw) || (PARTICLES.includes(raw) && !amongWords)) continue;
      out.push({ id, hangul: raw, english, pos: 'grammar' });
      // 거예요 → the noun 거; 아니야 → 아니.
      for (const cop of ['이에요', '예요', '이야', '야']) {
        if (raw.length > cop.length && raw.endsWith(cop)) {
          out.push({ id, hangul: raw.slice(0, -cop.length), english, pos: 'grammar' });
          break;
        }
      }
      // 싶어요 → 싶다, 아니에요 → 아니다, 마세요 → 마다: a verb whose stem takes endings.
      if (!raw.endsWith('요') && !raw.endsWith('야')) continue;
      let best = '';
      for (const end of VERB_ENDINGS) {
        if (end.length > best.length && raw.length > end.length && raw.endsWith(end)) best = end;
      }
      if (best) out.push({ id, hangul: `${raw.slice(0, -best.length)}다`, english, pos: 'verb' });
    }
  }
  return out;
}

/** Unit id → position in the course; word id → its unit. */
function unitMaps(ctx: VocabContext): { order: Map<string, number>; wordUnit: Map<string, string> } {
  const order = new Map(ctx.units.map((u, i) => [u.id, i]));
  const wordUnit = new Map<string, string>();
  for (const u of ctx.units) for (const id of u.core_word_ids ?? []) if (!wordUnit.has(id)) wordUnit.set(id, u.id);
  for (const w of ctx.words) if (w.unit_id && order.has(w.unit_id)) wordUnit.set(w.id, w.unit_id);
  return { order, wordUnit };
}

/** Words first, grammar-pattern words second, both (for numbers and phrases) last. */
interface Indexes {
  words: WordIndex;
  grammar: WordIndex;
  all: WordIndex;
}

function buildIndexes(entries: readonly WordEntry[]): Indexes {
  const isGrammar = (e: WordEntry) => e.id.startsWith('grammar:');
  return {
    words: createWordIndex(entries.filter((e) => !isGrammar(e))),
    grammar: createWordIndex(entries.filter(isGrammar)),
    all: createWordIndex(entries),
  };
}

interface KnownSet {
  index: Indexes;
  /** Entry ids that are allowed (bank ids, grammar:gNNN, name:…, known:…, myword:…). */
  allowedIds: Set<string>;
  /** New word id (as in new_word_ids) → its entry. */
  newWords: Map<string, WordEntry>;
  /** Grammar ids taught so far: earlier units (without --known) or the known list (with it), plus grammar_ids. */
  taughtGrammar: Set<string>;
  /** Grammar ids of the lesson's own unit and every unit before it (for the core particles). */
  unitGrammar: Set<string>;
  errors: string[];
}

function buildKnown(lesson: Lesson, ctx: VocabContext): KnownSet {
  const errors: string[] = [];
  const { order, wordUnit } = unitMaps(ctx);
  const lessonPos = order.get(lesson.unit_id);
  if (lessonPos === undefined) {
    errors.push(`unit_id "${lesson.unit_id}" is not in data/curriculum.json, so vocab control can't tell which words are known`);
  }
  const startUnits = ctx.units.filter((u) => u.review_of_duolingo);
  const start = new Set((startUnits.length ? startUnits : ctx.units.slice(0, 1)).map((u) => u.id));
  const earlier = (unitId: string | undefined) =>
    unitId !== undefined && (start.has(unitId) || (lessonPos !== undefined && (order.get(unitId) ?? Infinity) < lessonPos));

  const entries: WordEntry[] = [];
  const allowedIds = new Set<string>();
  const bankById = new Map(ctx.words.map((w) => [w.id, w]));
  const bankByHangul = new Map<string, VocabWord[]>();
  for (const w of ctx.words) {
    const h = w.hangul.normalize('NFC').trim();
    bankByHangul.set(h, [...(bankByHangul.get(h) ?? []), w]);
  }
  const allowWord = (w: WordEntry) => {
    if (allowedIds.has(w.id) && !w.id.startsWith('grammar:')) return;
    allowedIds.add(w.id);
    entries.push(w);
  };

  // (a) earlier units + the Duolingo start point, or (d) the known list + the start point.
  const knownGrammar = new Set<string>();
  for (const w of ctx.words) {
    const unit = wordUnit.get(w.id);
    if (ctx.known ? unit !== undefined && start.has(unit) : earlier(unit)) allowWord(w);
  }
  for (const item of ctx.known ?? []) {
    const k = item.normalize('NFC').trim();
    const word = WORD_ID.exec(k);
    const grammar = GRAMMAR_ID.exec(k);
    if (word) {
      const w = bankById.get(word[1]!);
      if (w) allowWord(w);
    } else if (grammar) {
      knownGrammar.add(grammar[1]!);
    } else if (HANGUL.test(k) && !k.startsWith('myword:')) {
      const bank = bankByHangul.get(k);
      if (bank) bank.forEach(allowWord);
      else allowWord({ id: `known:${k}`, hangul: k, english: '(known word)', pos: k.endsWith('다') ? 'verb' : undefined });
    }
  }

  // (b) today's new words.
  const newWords = new Map<string, WordEntry>();
  const newWordExercises = lesson.sections.flatMap((s) => s.exercises).filter((e) => e.type === 'new_word');
  for (const id of lesson.new_word_ids) {
    let entry: WordEntry | undefined = bankById.get(id);
    if (!entry && id.startsWith('myword:')) {
      const ex = newWordExercises.find((e) => e.word.id.toLowerCase() === id.toLowerCase());
      const my = ctx.myWords?.find((m) => m.id && `myword:${m.id.replace(/^myword:/, '')}`.toLowerCase() === id.toLowerCase());
      const hangul = ex?.word.ko ?? my?.hangul;
      if (hangul) {
        entry = { id, hangul, english: ex?.word.en ?? my?.english ?? '', pos: hangul.endsWith('다') ? 'verb' : undefined };
      }
    }
    if (entry) {
      newWords.set(id, entry);
      allowWord(entry);
    }
  }

  // (c) names, and the learner's own words.
  for (const name of lesson.names ?? []) {
    const h = name.normalize('NFC').trim();
    if (h) allowWord({ id: `name:${h}`, hangul: h, english: '(name)', pos: 'name' });
  }
  for (const m of ctx.myWords ?? []) {
    const h = m.hangul.normalize('NFC').trim();
    if (!h) continue;
    const id = m.id ? `myword:${m.id.replace(/^myword:/, '')}` : `myword:${h}`;
    allowWord({ id, hangul: h, english: m.english ?? '', pos: h.endsWith('다') ? 'verb' : undefined });
  }

  // Grammar taught so far: its pattern words count as known. With --known the
  // list is exact, like the words: only its grammar ids and the Duolingo start
  // point's, never "everything of an earlier unit" (이거, 누구 and 얼마 of
  // u04–u05 patterns would otherwise sneak past the known list).
  const taughtGrammar = new Set<string>([...lesson.grammar_ids, ...knownGrammar]);
  for (const u of ctx.units) {
    if (ctx.known ? !start.has(u.id) : !earlier(u.id)) continue;
    for (const g of [...(u.grammar_ids ?? []), ...(u.review_grammar_ids ?? [])]) taughtGrammar.add(g);
  }
  for (const g of ctx.grammar ?? []) {
    if (taughtGrammar.has(g.id)) for (const e of grammarPatternEntries(g)) allowWord(e);
  }
  const unitGrammar = new Set<string>();
  for (const u of ctx.units) {
    if (earlier(u.id) || u.id === lesson.unit_id) for (const g of u.grammar_ids ?? []) unitGrammar.add(g);
  }

  return { index: buildIndexes(entries), allowedIds, newWords, taughtGrammar, unitGrammar, errors };
}

/** A verb or adjective in its dictionary form (가다, 비싸다). */
function isVerbEntry(w: WordEntry): boolean {
  return w.hangul.length >= 2 && w.hangul.endsWith('다') && (w.pos === 'verb' || w.pos === 'adjective') && !w.id.startsWith('grammar:');
}

/** The past-tense grammar point a word's form uses (g042 verbs, g043 nouns), or null. */
const PAST_VERB = 'g042';
const PAST_NOUN = 'g043';

function pastGrammarOf(r: { entries: readonly WordEntry[]; base: string }, clean: string): string | null {
  const [e] = r.entries;
  if (r.entries.length !== 1 || !e || !clean.startsWith(r.base)) return null;
  const rest = clean.slice(r.base.length);
  const verbLike = isVerbEntry(e) || e.pos === 'verb' || e.pos === 'adjective' || e.pos === 'expression';
  if (/^이었/u.test(rest) || (/^였/u.test(rest) && !verbLike)) return PAST_NOUN;
  if (/^(았|었|였|했)/u.test(rest)) return PAST_VERB;
  // A past stem form: 갔(어요), 비쌌(어요), 반가웠(어요) — ㅆ that the word itself doesn't have.
  const last = decomposeSyllable(r.base.slice(-1));
  if (last?.jong === 'ㅆ' && !e.hangul.normalize('NFC').includes(r.base)) return PAST_VERB;
  return null;
}

// ---- The check ---------------------------------------------------------------

interface Resolved {
  entries: WordEntry[];
  base: string;
  /** The reading and the index it came from (absent for a compound number). */
  match?: WordMatch;
  index?: WordIndex;
}

function resolve(index: Indexes, token: string): Resolved | null {
  // A bank word wins over a grammar-pattern word (이름이 is 이름 + 이, not g009's 이름이).
  for (const idx of [index.words, index.grammar]) {
    const m = matchWord(idx, token);
    if (m) return { entries: [m.entry], base: m.base, match: m, index: idx };
  }
  const clean = cleanWord(token);
  const parts = splitNumber(index.all, clean);
  return parts ? { entries: parts, base: clean } : null;
}

/** The Hangul run touching the blank on each side: "저는 의사___." → ["의사", ""]. */
function blankNeighbours(sentence: string): [string, string] {
  const at = sentence.indexOf(BLANK);
  if (at < 0) return ['', ''];
  const before = /[가-힣]*$/u.exec(sentence.slice(0, at))?.[0] ?? '';
  const after = /^[가-힣]*/u.exec(sentence.slice(at + BLANK.length))?.[0] ?? '';
  return [before, after];
}

/**
 * True when the sentence with the option filled in has a known multi-word
 * entry covering the whole option (안녕히 ___ + 가세요 = 안녕히 가세요).
 */
function phraseCoversBlank(index: WordIndex, sentence: string, option: string): boolean {
  const at = sentence.indexOf(BLANK);
  if (at < 0) return false;
  const filled = sentence.slice(0, at) + option + sentence.slice(at + BLANK.length);
  const end = at + option.length;
  const words = tokenizeKorean(filled.normalize('NFC')).filter((t) => t.isWord);
  const texts = words.map((t) => t.text);
  for (let i = 0; i < words.length; i++) {
    const phrase = matchPhrase(index, texts, i);
    if (!phrase) continue;
    const first = words[i]!;
    const last = words[i + phrase.words.length - 1]!;
    if (first.start <= at && last.end >= end) return true;
    i += phrase.words.length - 1;
  }
  return false;
}

/**
 * Checks that every Korean word of the lesson is known or new today, and that
 * each new word is used in enough exercises. Errors name the exercise, the
 * field and the word, and say how to fix it.
 */
export function checkLessonVocab(lesson: Lesson, ctx: VocabContext, opts: VocabOptions = {}): VocabReport {
  const minUses = opts.minNewWordUses ?? 4;
  const known = buildKnown(lesson, ctx);
  const errors = [...known.errors];
  const warnings: string[] = [];
  const issues: VocabIssue[] = [];

  // Everything in the bank and every grammar pattern, to explain what a word is.
  const fullEntries: WordEntry[] = [...ctx.words];
  for (const g of ctx.grammar ?? []) fullEntries.push(...grammarPatternEntries(g));
  const full = buildIndexes(fullEntries);
  const bankVerbs = createWordIndex(ctx.words.filter(isVerbEntry));
  /** Why a word was rejected although part of it is known (cleaned word → reason). */
  const why = new Map<string, string>();
  const { order, wordUnit } = unitMaps(ctx);
  const grammarById = new Map((ctx.grammar ?? []).map((g) => [g.id, g]));

  const newIdByEntry = new Map<string, string>();
  for (const [id, e] of known.newWords) newIdByEntry.set(e.id, id);
  const uses = new Map<string, Set<string>>(lesson.new_word_ids.map((id) => [id, new Set<string>()]));
  const seen = new Set<string>();

  const recordUse = (f: VocabField, entries: readonly WordEntry[]) => {
    if (f.kind !== 'korean' || f.distractor || !f.exerciseId) return;
    for (const e of entries) {
      const id = newIdByEntry.get(e.id);
      if (id) uses.get(id)?.add(f.exerciseId);
    }
  };

  const notTaughtWhere = ctx.known ? "not in the learner's known list (--known) or this lesson's grammar_ids" : "not in an earlier unit or this lesson's grammar_ids";

  /** Why an ending or particle isn't allowed yet. */
  const endingReason = (need: EndingNeed): string => {
    if (!need.ids.length) {
      return `uses ${need.label}, which no grammar point in data/grammar.json teaches, so the learner hasn't met it. Say it with a taught ending or particle`;
    }
    const points = need.ids.map((id) => {
      const g = grammarById.get(id);
      return g ? `${id} (${g.pattern})` : id;
    });
    return `uses ${need.label}, grammar ${points.join(' or ')}, which is not taught yet (${notTaughtWhere}). Say it with a taught ending, or add ${need.ids[0]} to grammar_ids if today teaches it`;
  };

  /**
   * True if a token is a real word rather than a bit of grammar: a whole bank
   * or grammar-pattern word (가게, 보다 "to see"), a verb form (가세요) or a
   * noun with particles (학교예요). `whole` asks only about a whole verb
   * (보다, not 보다 "than"). 이예요 is not: its "word" 이 is itself a particle.
   */
  const isRealWord = (t: string, whole: boolean): boolean => {
    const clean = cleanWord(t);
    for (const idx of [full.words, full.grammar]) {
      const m = matchWord(idx, clean);
      if (!m) continue;
      if (whole) {
        if (m.base === clean && m.via === 'exact' && isVerbEntry(m.entry)) return true;
        continue;
      }
      if (m.base === clean || m.via === 'stem' || m.via === 'compound' || !FRAGMENTS.has(m.base)) return true;
    }
    return false;
  };

  const explain = (word: string): string => {
    const reason = why.get(cleanWord(word));
    if (reason) return reason;
    const e = (matchWord(full.words, word) ?? matchWord(full.grammar, word))?.entry;
    if (!e) {
      return `is not in the word bank and not a known word. Use a word the learner knows instead; if it is a person's name, add it to "names"`;
    }
    if (e.id.startsWith('grammar:')) {
      const gid = e.id.slice('grammar:'.length);
      const g = grammarById.get(gid);
      return `belongs to grammar ${gid}${g ? ` (${g.pattern})` : ''}, which is not taught yet (${notTaughtWhere}). Leave it out, or add ${gid} to grammar_ids if today teaches it`;
    }
    return wordReason(e);
  };

  const wordReason = (e: WordEntry): string => {
    const what = `${e.hangul} (${e.id}, "${e.english}")`;
    if (ctx.known) {
      return `is ${what}, which is not in the learner's known words (--known). Use a known word, or teach it as one of today's new_word_ids`;
    }
    const unit = wordUnit.get(e.id);
    if (!unit) return `is ${what}, which is in no unit of data/curriculum.json. Use a known word instead`;
    if (unit === lesson.unit_id) {
      return `is ${what} from this lesson's own unit ${unit}, so it isn't known yet. Teach it as one of today's new_word_ids or use a known word`;
    }
    const later = (order.get(unit) ?? 0) > (order.get(lesson.unit_id) ?? Infinity);
    return `is ${what} from unit ${unit}${later ? ', which comes later in the course' : ''}. Use a known word, or teach it as one of today's new_word_ids`;
  };

  const report = (f: VocabField, word: string) => {
    const key = `${f.exerciseId ?? ''}|${word}`;
    if (seen.has(key)) return;
    seen.add(key);
    const where = f.exerciseId ? `${f.exerciseId} (${f.exerciseType}) ${f.field}` : f.field;
    let message = `${where}: unknown word "${word}" ${explain(word)}.`;
    if (f.distractor) message += ' Wrong options must use known words too (a wrong form of a known word is fine).';
    errors.push(message);
    issues.push({ exerciseId: f.exerciseId, field: f.field, word, message });
  };

  /**
   * Checks one word; returns its entries or null when it is unknown. In a
   * wrong option (`distractor`), a wrong form of a known expression's verb is
   * fine (안녕히 ___: 가요), so the verb-stem limit is skipped there; the
   * past-tense limit is not (the learner still reads the option). `next` is
   * the next word (가고 싶어요 vs 가고); `mention` is English text quoting
   * Korean, where, as in wrong options, untaught endings are fine.
   */
  const checkWord = (word: string, distractor = false, next = '', mention = false): Resolved | null => {
    const r = resolve(known.index, word);
    if (!r) return null;
    // A longer reading in the bank that isn't known wins: 사과 is "apple", not 사 + 과.
    const f = matchWord(full.words, word);
    if (f && f.base.length > r.base.length && !known.allowedIds.has(f.entry.id)) return null;
    const clean = cleanWord(word);
    // A form of a bank verb the learner hasn't met: unknown, even if a set
    // expression (주세요 → 줘요) or a grammar example (안녕히 가세요 → 갔어요,
    // 안 먹어요) shares the stem. The exact set expression itself stays fine.
    const [only] = r.entries;
    if (!distractor && r.entries.length === 1 && only && !isVerbEntry(only)) {
      const fromGrammar = only.id.startsWith('grammar:');
      const v = r.base !== clean || fromGrammar ? matchWord(bankVerbs, word) : null;
      if (v && !known.allowedIds.has(v.entry.id) && (fromGrammar || v.base.length >= r.base.length)) {
        why.set(clean, wordReason(v.entry));
        return null;
      }
    }
    // The past tense only once its grammar point is taught.
    const past = pastGrammarOf(r, clean);
    if (past && !known.taughtGrammar.has(past)) {
      const g = grammarById.get(past);
      why.set(
        clean,
        `is in the past tense, grammar ${past}${g ? ` (${g.pattern})` : ''}, which is not taught yet. Use the present 요 form, or add ${past} to grammar_ids if today teaches it`,
      );
      return null;
    }
    // Every other ending and particle once its grammar point is taught. A
    // wrong option or English text may show a wrong form of a known word.
    if (!distractor && !mention && r.match) {
      for (const need of endingNeeds(r.match, clean, cleanWord(next), r.index)) {
        if (need.ids.some((id) => known.taughtGrammar.has(id) || (BASIC_PARTICLE_GRAMMAR.has(id) && known.unitGrammar.has(id)))) continue;
        // A taught pattern's own chunk is fine as it stands (저는 of g003, 이름이 of g009).
        if (matchWord(known.index.grammar, clean)?.via === 'exact') break;
        why.set(clean, endingReason(need));
        return null;
      }
    }
    return r;
  };

  for (const f of lessonVocabFields(lesson)) {
    const tokens = tokenizeKorean(f.text.normalize('NFC'));
    // A choose_form option: fine as a fragment, alone, or filled into the blank.
    if (f.blankSentence !== undefined) {
      const option = f.text.trim();
      if (FRAGMENTS.has(cleanWord(option))) continue;
      const [before, after] = blankNeighbours(f.blankSentence);
      const filled = `${before}${option}${after}`;
      const words = tokenizeKorean(option).filter((t) => t.isWord);
      // The word after the blank decides some endings (___ 싶어요: 가고).
      const next = after ? '' : (tokenizeKorean(f.blankSentence.slice(f.blankSentence.indexOf(BLANK) + BLANK.length)).find((t) => t.isWord)?.text ?? '');
      const nextOf = (j: number) => words[j + 1]?.text ?? next;
      if (words.every((t, j) => checkWord(t.text, f.distractor, nextOf(j)))) continue;
      if (!/\s/u.test(filled) && SYLLABLES.test(cleanWord(filled)) && checkWord(filled, f.distractor, next)) continue;
      if (phraseCoversBlank(known.index.all, f.blankSentence, option)) continue;
      words.forEach((t, j) => {
        if (!checkWord(t.text, f.distractor, nextOf(j))) report(f, t.text);
      });
      continue;
    }

    const words = tokens.filter((t) => t.isWord);
    const texts = words.map((t) => t.text);
    for (let i = 0; i < words.length; i++) {
      const phrase = matchPhrase(known.index.all, texts, i);
      if (phrase) {
        recordUse(f, [phrase.entry]);
        i += phrase.words.length - 1;
        continue;
      }
      const t = words[i]!;
      const r = checkWord(t.text, f.distractor, texts[i + 1] ?? f.next, f.kind === 'english' || f.alternative === true);
      if (r) {
        recordUse(f, r.entries);
        continue;
      }
      if (f.fragmentOk && isFragment(cleanWord(t.text), f.text[t.start - 1], f.kind === 'english', isRealWord)) continue;
      report(f, t.text);
    }
  }

  const newWordUses: Record<string, string[]> = {};
  for (const id of lesson.new_word_ids) {
    const list = [...(uses.get(id) ?? [])];
    newWordUses[id] = list;
    const entry = known.newWords.get(id);
    if (!entry) continue;
    if (list.length < minUses) {
      errors.push(
        `new word ${entry.hangul} (${id}): its Korean appears in only ${list.length} exercise(s)` +
          `${list.length ? ` (${list.join(', ')})` : ''}; use it in at least ${minUses} exercises ` +
          `(in the Korean itself, not only in refs) so it is fully understood before the lesson ends`,
      );
    }
  }

  return { errors, warnings, issues, newWordUses };
}
