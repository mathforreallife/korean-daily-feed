// Lesson validation (PLAN §9, `npm run validate:lesson`): the JSON Schema
// first, then every rule from the lesson-format skill that a script can check.
//
// Relative imports carry an explicit .ts so Node (type stripping) can run the
// CLI in scripts/validate-lesson.ts directly.
import Ajv2020 from 'ajv/dist/2020.js';
import type { ErrorObject, ValidateFunction } from 'ajv/dist/2020.js';
import { jamoSimilarity } from '../grading/similarity.ts';
import { findRomanization, isCleanKorean, isNFC } from '../text.ts';
import { checkLessonVocab, type VocabContext } from '../vocab/control.ts';
import lessonSchema from './lesson.schema.json' with { type: 'json' };
import { ALLOWED_SKILLS, HANDS_FREE } from './types.ts';
import type { DialogueExercise, Exercise, Lesson, TileBuildExercise } from './types.ts';

export { lessonSchema };

/** What the validator knows about the course and today's generator run. */
export interface LessonContext {
  /** Word bank by id. Without it, word ids are not checked for existence. */
  words?: Map<string, { hangul: string; english: string }>;
  /** Grammar ids (g000). Without it, grammar ids are not checked. */
  grammarIds?: Set<string>;
  /** "My words" ids listed in the context (bare uuid or myword:<uuid>). */
  myWordIds?: Set<string>;
  /** Hangul letter ids (j00). Without it, jamo refs are not checked. */
  jamoIds?: Set<string>;
  /** The number of new words this lesson must teach. */
  newWordTarget?: number;
  /**
   * Vocab control (PLAN §17): the word bank, curriculum and grammar, plus the
   * learner's known words (--known). Without it, words are not checked.
   */
  vocab?: VocabContext;
}

export interface LessonReport {
  errors: string[];
  warnings: string[];
}

export const LESSON_LIMITS = {
  minTotalSeconds: 480,
  maxTotalSeconds: 720,
  minTotalMinutes: 8,
  maxTotalMinutes: 12,
  /** Section seconds may differ from minutes*60 by this fraction (warning). */
  sectionTolerance: 0.5,
  maxWritingShare: 0.2,
  /** Practice over vocab: new_word exercises above this share of the time get a warning… */
  maxNewWordShare: 0.25,
  /** …and above this share an error. */
  maxNewWordShareHard: 0.35,
  maxNewWords: 3,
  minSections: 2,
  maxSections: 5,
  minExerciseSeconds: 10,
  maxExerciseSeconds: 120,
  /** Each new word: ≥ this many exercises, of ≥ this many types, in ≥ minNewWordSkills skills. */
  minNewWordUses: 4,
  minNewWordTypes: 3,
  minNewWordSkills: 2,
  /** A Korean distractor tile needs at least this jamo similarity to some answer tile. */
  minLookAlike: 0.4,
  /** translate_type answers longer than this many syllables get a warning. */
  maxTypedSyllables: 12,
  /** A dialogue has this many lines, at least one of them the learner's ('you'). */
  minDialogueLines: 3,
  maxDialogueLines: 8,
  /** Each 'you' line offers this many replies. */
  minReplyOptions: 2,
  maxReplyOptions: 4,
} as const;

export const FORMAL_TIP_PREFIX = 'Formal way: ';

const EPS = 1e-9;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REF = /^(?:word:(w\d{4})|grammar:(g\d{3})|jamo:(j\d{2})|myword:(.+))$/;
const WORD_ID = /^w\d{4}$/;
const GRAMMAR_ID = /^g\d{3}$/;
const BLANK = '___';

/** The ref an exercise uses for a new_word_ids entry (w0031 → word:w0031). */
export function refForNewWord(id: string): string {
  return id.startsWith('myword:') ? id : `word:${id}`;
}

/** Comparison key for a ref or id: a myword uuid is case-insensitive. */
const refKey = (r: string) => (r.startsWith('myword:') ? r.toLowerCase() : r);

/** True for a real calendar date written YYYY-MM-DD. */
export function isValidDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

const collapse = (s: string) => s.replace(/\s+/g, ' ').trim();
const isWordChar = (ch: string | undefined) => ch !== undefined && /[\p{L}\p{N}]/u.test(ch);
const isDigit = (ch: string | undefined) => ch !== undefined && /[0-9]/.test(ch);

/**
 * Removes punctuation and symbols, keeping apostrophes and hyphens inside a
 * word (I'm, well-known) and separators inside a number (3,000원, 3.5, 3:30),
 * then collapses spaces:
 * "안녕하세요, 저도 학생이에요." → "안녕하세요 저도 학생이에요".
 */
export function stripPunctuation(s: string): string {
  const chars = Array.from(s);
  const kept = chars.filter((ch, i) => {
    if (!/[\p{P}\p{S}]/u.test(ch)) return true;
    const [prev, next] = [chars[i - 1], chars[i + 1]];
    if (/['’-]/.test(ch) && isWordChar(prev) && isWordChar(next)) return true;
    return /[.,:]/.test(ch) && isDigit(prev) && isDigit(next);
  });
  return collapse(kept.join(''));
}

/** Korean texts that differ only in spacing are the same text (and sound the same). */
const koKey = (s: string) => s.replace(/\s+/g, '');
/** English texts that differ only in case or punctuation show the learner the same meaning. */
const enKey = (s: string) => stripPunctuation(s).toLowerCase();
/** Typed or spoken answers that the grader treats as the same (spacing and punctuation ignored). */
const answerKey = (s: string) => koKey(stripPunctuation(s));

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const SYLLABLE_FIRST = 0xac00;
const SYLLABLE_COUNT = 11172;
const MEDIALS = 'ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ';
/** Vowel changes when a verb stem's last syllable contracts with 아/어 (마시+어 → 마셔). */
const CONTRACTED: Record<string, string> = {
  ㅗ: 'ㅘ', // 오다 → 와요, 보다 → 봐요
  ㅜ: 'ㅝ', // 배우다 → 배워요
  ㅣ: 'ㅕ', // 마시다 → 마셔요
  ㅡ: 'ㅓㅏ', // 쓰다 → 써요, 바쁘다 → 바빠요, 모르다 → 몰라요
  ㅏ: 'ㅐ', // 하다 → 해요
  ㅓ: 'ㅐ', // 그렇다 → 그래요
  ㅑ: 'ㅒ', // 하얗다 → 하얘요
  ㅚ: 'ㅙ', // 되다 → 돼요
};

/** [initial index, medial jamo] of a Hangul syllable, or undefined. */
function onsetAndVowel(ch: string | undefined): [number, string] | undefined {
  const idx = ch === undefined ? -1 : ch.codePointAt(0)! - SYLLABLE_FIRST;
  if (idx < 0 || idx >= SYLLABLE_COUNT) return undefined;
  return [Math.floor(idx / 588), MEDIALS[Math.floor((idx % 588) / 28)]!];
}

/**
 * True if `sentence` uses `word`, possibly with a particle or ending attached
 * (SKILL: "sentence.ko must contain word.ko"). A dictionary-form verb or
 * adjective (X다) also counts when its stem appears conjugated: 가다 → 가요,
 * 마시다 → 마셔요, 살다 → 사세요, 모르다 → 몰라요, 공부하다 → 공부를 해요.
 */
export function sentenceHasWord(sentence: string, word: string): boolean {
  if (sentence.includes(word)) return true;
  const chars = Array.from(word);
  if (chars.length < 2 || chars[chars.length - 1] !== '다') return false;
  const stem = chars.slice(0, -1);
  if (sentence.includes(stem.join(''))) return true;
  // X하다 verbs split by a particle: 공부하다 → 공부를 해요.
  if (stem.length >= 2 && stem[stem.length - 1] === '하' && sentence.includes(stem.slice(0, -1).join(''))) {
    return true;
  }
  // Conjugated stem: every syllable exact except the last two. The one before
  // last may gain or lose a final (모르 → 몰라); the last keeps its initial
  // consonant and keeps or contracts its vowel (마시 → 마셔, 덥 → 더워).
  const s = Array.from(sentence);
  const n = stem.length;
  const fits = (i: number, k: number): boolean => {
    const want = stem[k]!;
    const got = s[i + k];
    if (k < n - 2) return got === want;
    const a = onsetAndVowel(want);
    const b = onsetAndVowel(got);
    if (!a || !b || a[0] !== b[0]) return false;
    if (k === n - 2) return a[1] === b[1];
    return a[1] === b[1] || (CONTRACTED[a[1]] ?? '').includes(b[1]);
  };
  for (let i = 0; i + n <= s.length; i++) {
    if (stem.every((_, k) => fits(i, k))) return true;
  }
  return false;
}

/** Values that repeat an earlier one (compared by `key`); each repeat is listed once. */
function duplicates(values: string[], key: (v: string) => string = (v) => v): string[] {
  const seen = new Set<string>();
  const dup = new Map<string, string>();
  for (const v of values) {
    const k = key(v);
    if (seen.has(k)) {
      if (!dup.has(k)) dup.set(k, v);
    } else seen.add(k);
  }
  return [...dup.values()];
}

function hangulSyllables(s: string): number {
  return Array.from(s).filter((ch) => /[가-힣]/.test(ch)).length;
}

/** Visits every string in a value, with a path like sections[0].exercises[2].prompt. */
function walkStrings(value: unknown, path: string, visit: (path: string, s: string) => void): void {
  if (typeof value === 'string') visit(path, value);
  else if (Array.isArray(value)) value.forEach((v, i) => walkStrings(v, `${path}[${i}]`, visit));
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) walkStrings(v, path ? `${path}.${k}` : k, visit);
  }
}

/**
 * Checks every rule of the lesson-format skill that a script can check.
 * Expects a lesson that already passed the JSON Schema (see validateLesson).
 */
export function validateLessonRules(lesson: Lesson, ctx: LessonContext = {}): LessonReport {
  const errors: string[] = [];
  const warnings: string[] = [];
  const err = (m: string) => errors.push(m);
  const warn = (m: string) => warnings.push(m);
  const L = LESSON_LIMITS;

  const korean = (where: string, s: string) => {
    if (!isCleanKorean(s)) {
      err(`${where}: "${s}" is not clean Korean (Hangul, digits, spaces and plain punctuation only)`);
    }
  };
  const english = (where: string, s: string | undefined) => {
    if (s === undefined) return;
    const hits = findRomanization(s);
    if (hits.length) err(`${where}: romanization is not allowed (${hits.join(', ')})`);
  };
  const myWordKnown = (uuid: string) => {
    const ids = ctx.myWordIds;
    if (!ids) return true;
    return [uuid, uuid.toLowerCase()].some((id) => ids.has(id) || ids.has(`myword:${id}`));
  };

  /** Format and existence of one ref. */
  const checkRef = (where: string, ref: string) => {
    const m = REF.exec(ref);
    if (!m) {
      err(`${where}: "${ref}" is not a valid ref (word:w0000, grammar:g000, jamo:j00 or myword:<uuid>)`);
      return;
    }
    const [, word, grammar, jamo, myword] = m;
    if (word && ctx.words && !ctx.words.has(word)) err(`${where}: ${ref} is not in the word bank`);
    if (grammar && ctx.grammarIds && !ctx.grammarIds.has(grammar)) {
      err(`${where}: ${ref} is not in data/grammar.json`);
    }
    if (jamo && ctx.jamoIds && !ctx.jamoIds.has(jamo)) err(`${where}: ${ref} is not in data/hangul.json`);
    if (myword !== undefined) {
      if (!UUID.test(myword)) err(`${where}: "${ref}" must be myword:<uuid>`);
      else if (!myWordKnown(myword)) err(`${where}: ${ref} is not listed in the context`);
    }
  };

  // ---- Top level -------------------------------------------------------
  if (lesson.schema_version !== 1) err(`schema_version must be 1`);
  if (!isValidDate(lesson.for_date)) err(`for_date "${lesson.for_date}" is not a valid YYYY-MM-DD date`);
  if (!lesson.id.startsWith(lesson.for_date)) {
    err(`id "${lesson.id}" must start with for_date "${lesson.for_date}"`);
  } else if (!new RegExp(`^${escapeRegExp(`${lesson.for_date}-${lesson.kind}`)}(-\\d+)?$`).test(lesson.id)) {
    warn(`id "${lesson.id}" should be "${lesson.for_date}-${lesson.kind}" (or with -2, -3...)`);
  }
  english('title', lesson.title);
  english('summary', lesson.summary);

  // scenario: practice is built around a real-life situation (PLAN §16).
  if (lesson.scenario) {
    for (const key of ['title', 'setting'] as const) {
      const value = lesson.scenario[key];
      if (!value.trim()) err(`scenario.${key} is empty`);
      english(`scenario.${key}`, value);
    }
  } else if (lesson.kind === 'daily' || lesson.kind === 'sample') {
    warn(`scenario: a ${lesson.kind} lesson should be built around a real-life scenario (add scenario { title, setting })`);
  }

  walkStrings(lesson, '', (path, s) => {
    if (!isNFC(s)) err(`${path}: not NFC Unicode ("${s}")`);
  });

  // new_word_ids
  const newIds = lesson.new_word_ids;
  if (newIds.length > L.maxNewWords) err(`new_word_ids: ${newIds.length} new words (at most ${L.maxNewWords})`);
  if (ctx.newWordTarget !== undefined && newIds.length !== ctx.newWordTarget) {
    err(`new_word_ids: ${newIds.length} new words, but the context asks for exactly ${ctx.newWordTarget}`);
  }
  for (const d of duplicates(newIds, refKey)) err(`new_word_ids: "${d}" is listed twice`);
  newIds.forEach((id, i) => {
    if (WORD_ID.test(id) || id.startsWith('myword:')) checkRef(`new_word_ids[${i}]`, refForNewWord(id));
    else err(`new_word_ids[${i}]: "${id}" must be w0000 or myword:<uuid>`);
  });

  // names: proper names in Hangul, accepted by vocab control (PLAN §17).
  const names = lesson.names ?? [];
  for (const d of duplicates(names)) err(`names: "${d}" is listed twice`);
  const bankHangul = ctx.words ? new Set([...ctx.words.values()].map((w) => w.hangul)) : undefined;
  const allText: string[] = [];
  walkStrings(lesson.sections, '', (_p, s) => allText.push(s));
  allText.push(lesson.title, lesson.summary);
  names.forEach((name, i) => {
    if (!/^[가-힣]+$/u.test(name)) err(`names[${i}]: "${name}" must be a name in Hangul only (no spaces or punctuation)`);
    else if (bankHangul?.has(name)) {
      err(`names[${i}]: "${name}" is a word in the word bank, not a name; teach it as a new word or use a known word`);
    } else if (!allText.some((t) => t.includes(name))) warn(`names[${i}]: "${name}" is not used in the lesson`);
  });

  lesson.review_refs.forEach((r, i) => checkRef(`review_refs[${i}]`, r));
  for (const d of duplicates(lesson.review_refs, refKey)) err(`review_refs: "${d}" is listed twice`);
  lesson.grammar_ids.forEach((g, i) => {
    if (!GRAMMAR_ID.test(g)) err(`grammar_ids[${i}]: "${g}" must be g000`);
    else checkRef(`grammar_ids[${i}]`, `grammar:${g}`);
  });
  for (const d of duplicates(lesson.grammar_ids)) err(`grammar_ids: "${d}" is listed twice`);

  // ---- Sections and time -------------------------------------------------
  const sections = lesson.sections;
  if (sections.length < L.minSections || sections.length > L.maxSections) {
    err(`sections: ${sections.length} sections (need ${L.minSections}–${L.maxSections})`);
  }
  for (const d of duplicates(sections.map((s) => s.id))) err(`section id "${d}" is used twice`);
  const exercises = sections.flatMap((s) => s.exercises);
  for (const d of duplicates(exercises.map((e) => e.id))) err(`exercise id "${d}" is used twice`);

  let totalMinutes = 0;
  for (const s of sections) {
    english(`${s.id}.title`, s.title);
    if (s.exercises.length === 0) err(`${s.id}: has no exercises`);
    totalMinutes += s.minutes;
    const secs = s.exercises.reduce((n, e) => n + e.est_seconds, 0);
    const planned = s.minutes * 60;
    if (
      secs < planned * (1 - L.sectionTolerance) - EPS ||
      secs > planned * (1 + L.sectionTolerance) + EPS
    ) {
      warn(`${s.id}: exercises take ${secs}s but the section plans ${s.minutes} min (${planned}s ±50%)`);
    }
  }
  if (totalMinutes < L.minTotalMinutes - EPS || totalMinutes > L.maxTotalMinutes + EPS) {
    err(`section minutes add up to ${totalMinutes} (need ${L.minTotalMinutes}–${L.maxTotalMinutes})`);
  }

  const total = exercises.reduce((n, e) => n + e.est_seconds, 0);
  if (total < L.minTotalSeconds || total > L.maxTotalSeconds) {
    err(`total est_seconds is ${total} (need ${L.minTotalSeconds}–${L.maxTotalSeconds})`);
  }
  const writing = exercises.filter((e) => e.skill === 'writing').reduce((n, e) => n + e.est_seconds, 0);
  if (total > 0 && writing / total > L.maxWritingShare + EPS) {
    err(
      `writing takes ${writing}s of ${total}s (${Math.round((writing / total) * 100)}%); at most ${L.maxWritingShare * 100}%`,
    );
  }
  const newWordSecs = exercises.filter((e) => e.type === 'new_word').reduce((n, e) => n + e.est_seconds, 0);
  if (total > 0) {
    const share = newWordSecs / total;
    const message =
      `new_word exercises take ${newWordSecs}s of ${total}s (${Math.round(share * 100)}%); ` +
      `keep them at most ${L.maxNewWordShare * 100}% (practice over vocab)`;
    if (share > L.maxNewWordShareHard + EPS) err(`${message}; above ${L.maxNewWordShareHard * 100}% is an error`);
    else if (share > L.maxNewWordShare + EPS) warn(message);
  }
  // A dialogue with skill "speaking" counts: the learner says every reply aloud.
  if (!exercises.some((e) => e.skill === 'speaking')) err(`the lesson needs at least one speaking exercise`);
  if (!exercises.some((e) => e.type === 'tile_build' || e.type === 'translate_type')) {
    err(`the lesson needs at least one tile_build or translate_type exercise`);
  }
  if (exercises.length > 0 && exercises.every((e) => e.type === 'new_word')) {
    err(`the lesson only introduces new words`);
  }

  // ---- Exercises ---------------------------------------------------------
  for (const e of exercises) checkExercise(e);

  // ---- New-word coverage -------------------------------------------------
  for (const id of new Set(newIds)) {
    const ref = refForNewWord(id);
    const uses = exercises.filter((e) => e.refs.some((r) => refKey(r) === refKey(ref)));
    const types = new Set(uses.map((e) => e.type));
    const skills = new Set(uses.map((e) => e.skill));
    if (
      uses.length < L.minNewWordUses ||
      types.size < L.minNewWordTypes ||
      skills.size < L.minNewWordSkills
    ) {
      err(
        `new word ${id}: used in ${uses.length} exercises, ${types.size} types, ${skills.size} skills ` +
          `(need ≥${L.minNewWordUses} exercises, ≥${L.minNewWordTypes} types, ≥${L.minNewWordSkills} skills; counted by refs "${ref}")`,
      );
    }
    if (!uses.some((e) => e.type === 'new_word')) warn(`new word ${id}: has no new_word exercise introducing it`);
  }

  // ---- Vocab control (PLAN §17) --------------------------------------------
  if (ctx.vocab) {
    const vocab = checkLessonVocab(lesson, ctx.vocab, { minNewWordUses: L.minNewWordUses });
    errors.push(...vocab.errors);
    warnings.push(...vocab.warnings);
  }

  return { errors, warnings };

  function checkExercise(e: Exercise): void {
    const at = `${e.id} (${e.type})`;
    // Own keys only: a type like "constructor" must not find Object.prototype.
    const known = Object.hasOwn(ALLOWED_SKILLS, e.type);
    const allowed: readonly string[] = known ? ALLOWED_SKILLS[e.type] : [];
    if (known && !allowed.includes(e.skill)) {
      err(`${at}: skill "${e.skill}" is not allowed (use ${allowed.join(' or ')})`);
    }
    if (known && e.hands_free !== HANDS_FREE[e.type]) {
      err(`${at}: hands_free must be ${HANDS_FREE[e.type]}`);
    }
    if (e.refs.length === 0) err(`${at}: refs is empty`);
    e.refs.forEach((r, i) => checkRef(`${at} refs[${i}]`, r));
    for (const d of duplicates(e.refs, refKey)) err(`${at}: ref "${d}" is listed twice`);
    if (
      !Number.isInteger(e.est_seconds) ||
      e.est_seconds < L.minExerciseSeconds ||
      e.est_seconds > L.maxExerciseSeconds
    ) {
      err(`${at}: est_seconds ${e.est_seconds} must be a whole number from ${L.minExerciseSeconds} to ${L.maxExerciseSeconds}`);
    }
    english(`${at} instruction`, e.instruction);
    english(`${at} tip`, e.tip);
    if (e.formal_tip !== undefined) {
      if (!e.formal_tip.startsWith(FORMAL_TIP_PREFIX)) {
        err(`${at}: formal_tip must start with "${FORMAL_TIP_PREFIX}"`);
      } else if (!e.formal_tip.slice(FORMAL_TIP_PREFIX.length).trim()) {
        err(`${at}: formal_tip has nothing after "${FORMAL_TIP_PREFIX}"`);
      }
      english(`${at} formal_tip`, e.formal_tip);
    }

    switch (e.type) {
      case 'dialogue':
        checkDialogue(at, e);
        break;
      case 'new_word': {
        korean(`${at} word.ko`, e.word.ko);
        english(`${at} word.en`, e.word.en);
        korean(`${at} sentence.ko`, e.sentence.ko);
        english(`${at} sentence.en`, e.sentence.en);
        if (!sentenceHasWord(e.sentence.ko, e.word.ko)) {
          err(`${at}: sentence.ko "${e.sentence.ko}" does not contain word.ko "${e.word.ko}"`);
        }
        if (!lesson.new_word_ids.some((id) => refKey(id) === refKey(e.word.id))) {
          err(`${at}: word.id "${e.word.id}" is not in new_word_ids`);
        }
        if (!e.refs.some((r) => refKey(r) === refKey(refForNewWord(e.word.id)))) {
          err(`${at}: refs must include ${refForNewWord(e.word.id)}`);
        }
        const bank = ctx.words?.get(e.word.id);
        if (bank && bank.hangul !== e.word.ko) {
          err(`${at}: word.ko "${e.word.ko}" does not match the word bank's "${bank.hangul}" for ${e.word.id}`);
        }
        break;
      }
      case 'listen_choose': {
        korean(`${at} audio_ko`, e.audio_ko);
        e.options.forEach((o, i) => {
          korean(`${at} options[${i}].ko`, o.ko);
          english(`${at} options[${i}].en`, o.en);
        });
        if (e.options.length < 3 || e.options.length > 4) err(`${at}: has ${e.options.length} options (need 3–4)`);
        for (const d of duplicates(e.options.map((o) => o.ko), koKey)) err(`${at}: option ko "${d}" appears twice`);
        for (const d of duplicates(e.options.map((o) => o.en), enKey)) err(`${at}: option en "${d}" appears twice`);
        const right = e.options[e.answer];
        if (!Number.isInteger(e.answer) || !right) {
          err(`${at}: answer ${e.answer} is out of range (0–${e.options.length - 1})`);
        } else {
          if (right.ko !== e.audio_ko) err(`${at}: options[${e.answer}].ko "${right.ko}" must equal audio_ko "${e.audio_ko}"`);
          e.options.forEach((o, i) => {
            if (i !== e.answer && jamoSimilarity(o.ko, e.audio_ko) < L.minLookAlike - EPS) {
              warn(`${at}: options[${i}].ko "${o.ko}" does not sound like "${e.audio_ko}"`);
            }
          });
        }
        break;
      }
      case 'tile_build':
        checkTiles(at, e);
        break;
      case 'choose_form': {
        const blanks = e.sentence_ko.match(/_+/g) ?? [];
        if (blanks.length !== 1 || blanks[0] !== BLANK) {
          err(`${at}: sentence_ko must have exactly one ${BLANK} blank`);
        }
        korean(`${at} sentence_ko`, e.sentence_ko.split(BLANK).join(''));
        english(`${at} sentence_en`, e.sentence_en);
        english(`${at} explanation`, e.explanation);
        e.options.forEach((o, i) => korean(`${at} options[${i}]`, o));
        if (e.options.length < 2 || e.options.length > 4) err(`${at}: has ${e.options.length} options (need 2–4)`);
        for (const d of duplicates(e.options, koKey)) err(`${at}: option "${d}" appears twice`);
        if (!Number.isInteger(e.answer) || e.answer < 0 || e.answer >= e.options.length) {
          err(`${at}: answer ${e.answer} is out of range (0–${e.options.length - 1})`);
        }
        break;
      }
      case 'match_pairs': {
        if (e.pairs.length < 4 || e.pairs.length > 5) err(`${at}: has ${e.pairs.length} pairs (need 4–5)`);
        e.pairs.forEach((p, i) => {
          korean(`${at} pairs[${i}].ko`, p.ko);
          english(`${at} pairs[${i}].en`, p.en);
        });
        for (const d of duplicates(e.pairs.map((p) => p.ko), koKey)) err(`${at}: pair ko "${d}" appears twice`);
        for (const d of duplicates(e.pairs.map((p) => p.en), enKey)) err(`${at}: pair en "${d}" appears twice`);
        break;
      }
      case 'translate_type': {
        english(`${at} prompt_en`, e.prompt_en);
        english(`${at} hint`, e.hint);
        korean(`${at} answer_ko`, e.answer_ko);
        (e.accepted_ko ?? []).forEach((a, i) => korean(`${at} accepted_ko[${i}]`, a));
        if ((e.accepted_ko ?? []).some((a) => answerKey(a) === answerKey(e.answer_ko))) {
          warn(`${at}: accepted_ko repeats answer_ko`);
        }
        for (const d of duplicates(e.accepted_ko ?? [], answerKey)) warn(`${at}: accepted_ko "${d}" appears twice`);
        const n = hangulSyllables(e.answer_ko);
        if (n > L.maxTypedSyllables) {
          warn(`${at}: answer_ko has ${n} syllables; keep typing short (about ${L.maxTypedSyllables})`);
        }
        break;
      }
      case 'speak_repeat':
        korean(`${at} ko`, e.ko);
        english(`${at} en`, e.en);
        break;
      case 'speak_respond': {
        korean(`${at} prompt_ko`, e.prompt_ko);
        english(`${at} prompt_en`, e.prompt_en);
        e.expected_ko.forEach((x, i) => korean(`${at} expected_ko[${i}]`, x));
        korean(`${at} model_answer_ko`, e.model_answer_ko);
        if (!e.expected_ko.includes(e.model_answer_ko)) {
          err(`${at}: expected_ko must include model_answer_ko "${e.model_answer_ko}"`);
        }
        for (const d of duplicates(e.expected_ko, answerKey)) warn(`${at}: expected_ko "${d}" appears twice`);
        break;
      }
      case 'listen_repeat_chain': {
        if (e.steps.length < 2 || e.steps.length > 6) err(`${at}: has ${e.steps.length} steps (need 2–6)`);
        e.steps.forEach((s, i) => {
          korean(`${at} steps[${i}].ko`, s.ko);
          english(`${at} steps[${i}].en`, s.en);
        });
        break;
      }
      default: {
        const unknown: never = e;
        err(`${(unknown as { id?: string }).id ?? '?'}: unknown exercise type`);
      }
    }
  }

  function checkDialogue(at: string, e: DialogueExercise): void {
    english(`${at} scenario`, e.scenario);
    const n = e.lines.length;
    if (n < L.minDialogueLines || n > L.maxDialogueLines) {
      err(`${at}: has ${n} lines (need ${L.minDialogueLines}–${L.maxDialogueLines})`);
    }
    if (!e.lines.some((line) => line.speaker === 'you')) err(`${at}: has no 'you' line (the learner needs at least one turn)`);
    const exerciseRefs = new Set(e.refs.map(refKey));

    e.lines.forEach((line, i) => {
      const where = `${at} lines[${i}]`;
      korean(`${where}.ko`, line.ko);
      english(`${where}.en`, line.en);
      if (line.speaker !== 'you') return;

      const { options, answer } = line;
      options.forEach((o, j) => korean(`${where}.options[${j}]`, o));
      if (options.length < L.minReplyOptions || options.length > L.maxReplyOptions) {
        err(`${where}: has ${options.length} options (need ${L.minReplyOptions}–${L.maxReplyOptions})`);
      }
      // Replies that differ only in spacing or punctuation are the same reply to the learner.
      for (const d of duplicates(options, answerKey)) err(`${where}: option "${d}" appears twice`);
      const right = options[answer];
      if (!Number.isInteger(answer) || right === undefined) {
        err(`${where}: answer ${answer} is out of range (0–${options.length - 1})`);
      } else {
        if (right !== line.ko) err(`${where}: options[${answer}] "${right}" must equal ko "${line.ko}"`);
        options.forEach((o, j) => {
          if (j === answer || answerKey(o) === answerKey(right)) return;
          const sim = jamoSimilarity(o, line.ko);
          if (sim < L.minLookAlike - EPS) {
            err(
              `${where}: options[${j}] "${o}" is not a look-alike of the right reply "${line.ko}" ` +
                `(jamo similarity ${sim.toFixed(2)}, need ≥ ${L.minLookAlike})`,
            );
          }
        });
      }

      const lineRefs = line.refs ?? [];
      lineRefs.forEach((r, j) => {
        checkRef(`${where}.refs[${j}]`, r);
        if (!exerciseRefs.has(refKey(r))) err(`${where}: ref "${r}" is not in the exercise's refs`);
      });
      for (const d of duplicates(lineRefs, refKey)) err(`${where}: ref "${d}" is listed twice`);
    });
  }

  function checkTiles(at: string, e: TileBuildExercise): void {
    const toKorean = e.direction === 'en_to_ko';
    const tileField = toKorean ? korean : english;
    const textField = toKorean ? korean : english;
    const promptField = toKorean ? english : korean;
    promptField(`${at} prompt`, e.prompt);
    textField(`${at} answer_text`, e.answer_text);

    const { answer_tiles: answers, distractor_tiles: distractors } = e;
    if (answers.length < 2 || answers.length > 7) err(`${at}: has ${answers.length} answer tiles (need 2–7)`);
    if (distractors.length < 2 || distractors.length > 4) {
      err(`${at}: has ${distractors.length} distractor tiles (need 2–4)`);
    }
    const all = [...answers, ...distractors];
    all.forEach((t, i) => {
      const where = i < answers.length ? `answer_tiles[${i}]` : `distractor_tiles[${i - answers.length}]`;
      tileField(`${at} ${where}`, t);
      if (stripPunctuation(t) !== t) err(`${at}: ${where} "${t}" has punctuation or extra spaces`);
    });
    for (const d of duplicates(answers)) err(`${at}: answer tile "${d}" appears twice`);
    for (const d of duplicates(distractors)) err(`${at}: distractor tile "${d}" appears twice`);
    for (const d of distractors) {
      if (answers.includes(d)) err(`${at}: distractor tile "${d}" is also an answer tile`);
    }

    const joined = collapse(answers.join(' '));
    const expected = stripPunctuation(e.answer_text);
    if (joined !== expected) {
      err(`${at}: answer_tiles join to "${joined}" but answer_text without punctuation is "${expected}"`);
    }

    if (toKorean) {
      for (const d of distractors) {
        const best = Math.max(0, ...answers.map((a) => jamoSimilarity(d, a)));
        if (best < L.minLookAlike - EPS) {
          err(
            `${at}: distractor tile "${d}" is not a look-alike of any answer tile ` +
              `(best jamo similarity ${best.toFixed(2)}, need ≥ ${L.minLookAlike})`,
          );
        }
      }
    }
  }
}

// ---- JSON Schema ---------------------------------------------------------

let compiled: ValidateFunction | undefined;

function schemaValidator(): ValidateFunction {
  compiled ??= new Ajv2020({ allErrors: true, strict: true }).compile(lessonSchema);
  return compiled;
}

/** "/sections/1/exercises/2/refs/0" → "sections[1].exercises[2].refs[0]". */
function toPath(pointer: string): string {
  let out = '';
  for (const raw of pointer.split('/').slice(1)) {
    const part = raw.replace(/~1/g, '/').replace(/~0/g, '~');
    out += /^\d+$/.test(part) ? `[${part}]` : out ? `.${part}` : part;
  }
  return out;
}

function describeSchemaError(json: unknown, e: ErrorObject): string {
  let where = toPath(e.instancePath) || 'lesson';
  // Name the exercise, e.g. "sections[1].exercises[2] (e06).answer_tiles[0]".
  const m = /^\/sections\/(\d+)\/exercises\/(\d+)/.exec(e.instancePath);
  if (m) {
    const lesson = json as { sections?: { exercises?: { id?: unknown }[] }[] };
    const id = lesson.sections?.[Number(m[1])]?.exercises?.[Number(m[2])]?.id;
    if (typeof id === 'string') {
      where = `${toPath(m[0])} (${id})${toPath(e.instancePath.slice(m[0].length)).replace(/^(?=[^[])/, '.')}`;
    }
  }
  const p = e.params as Record<string, unknown>;
  switch (e.keyword) {
    case 'required':
      return `${where}: missing field "${String(p.missingProperty)}"`;
    case 'additionalProperties':
      return `${where}: unknown field "${String(p.additionalProperty)}"`;
    case 'enum':
      return `${where}: must be one of ${(p.allowedValues as unknown[]).map((v) => JSON.stringify(v)).join(', ')}`;
    case 'const':
      return `${where}: must be ${JSON.stringify(p.allowedValue)}`;
    default:
      return `${where}: ${e.message ?? e.keyword}`;
  }
}

/** Checks the JSON Schema only. Errors name the JSON path. */
export function validateLessonSchema(json: unknown): string[] {
  const validate = schemaValidator();
  if (validate(json)) return [];
  const messages = (validate.errors ?? [])
    .filter((e) => e.keyword !== 'if')
    .map((e) => describeSchemaError(json, e));
  return [...new Set(messages)];
}

/**
 * Full check: the JSON Schema first; if that passes, every rule. Rules are
 * skipped when the schema fails, because they assume the lesson's shape.
 */
export function validateLesson(json: unknown, ctx?: LessonContext): LessonReport {
  const schemaErrors = validateLessonSchema(json);
  if (schemaErrors.length) return { errors: schemaErrors, warnings: [] };
  return validateLessonRules(json as Lesson, ctx);
}
