// Usage: npm run validate:lesson -- <lesson.json> [--context tmp/context.json] [--known tmp/known.json]
//
// Checks a lesson against the JSON Schema and the lesson-format rules.
// data/words.json, data/grammar.json and data/hangul.json are used for
// existence checks when they exist (a missing bank skips its checks).
// With data/words.json and data/curriculum.json, vocab control (PLAN §17)
// checks that every Korean word is known or new today: known = words of
// earlier units + the Duolingo start point, or, with --known, the learner's
// known list (written by gen:context) + the Duolingo start point. Endings and
// particles need their grammar point taught: of earlier units, or, with
// --known, the grammar ids in the known list (plus grammar_ids either way).
// --context reads new_word_target and the "My words" from gen:context.
// Prints errors and warnings; exits 1 on errors.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { validateLesson, type LessonContext } from '../src/lib/lesson/index.ts';
import type { GrammarPattern, MyWord, VocabUnit, VocabWord } from '../src/lib/vocab/control.ts';

const DATA_DIR = path.resolve(import.meta.dirname, '..', 'data');
const MYWORD = /^(?:myword:)?([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

export interface CliArgs {
  lessonPath: string;
  contextPath?: string;
  knownPath?: string;
}

/** Parses `<lesson.json> [--context <file>] [--known <file>]`; returns an error message on bad input. */
export function parseArgs(argv: string[]): CliArgs | { error: string } {
  let lessonPath: string | undefined;
  const opts: { context?: string; known?: string } = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    const m = /^--(context|known)(?:=(.*))?$/.exec(a);
    if (m) {
      const name = m[1] as 'context' | 'known';
      const value = m[2] ?? argv[++i];
      if (!value) return { error: `--${name} needs a file path` };
      opts[name] = value;
    } else if (a.startsWith('-')) {
      return { error: `unknown option ${a}` };
    } else if (lessonPath) {
      return { error: `unexpected argument ${a}` };
    } else {
      lessonPath = a;
    }
  }
  if (!lessonPath) return { error: 'no lesson file given' };
  return {
    lessonPath,
    ...(opts.context ? { contextPath: opts.context } : {}),
    ...(opts.known ? { knownPath: opts.known } : {}),
  };
}

/** Reads a JSON file, ignoring a UTF-8 byte-order mark (Windows editors and PowerShell add one). */
function readJson(file: string): unknown {
  const text = readFileSync(file, 'utf8');
  return JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
}

/** Items of `{ <key>: [...] }` or of a bare array. */
function listOf(json: unknown, key: string): Record<string, unknown>[] {
  const list = Array.isArray(json) ? json : (json as Record<string, unknown> | null)?.[key];
  return Array.isArray(list) ? list.filter((x) => x && typeof x === 'object') : [];
}

/**
 * Builds the word/grammar/jamo part of the context from data/. Returns the
 * names of the banks that were missing (their checks are skipped).
 */
export function loadBanks(dataDir: string): { ctx: LessonContext; missing: string[] } {
  const ctx: LessonContext = {};
  const missing: string[] = [];
  const load = (file: string) => {
    const full = path.join(dataDir, file);
    if (existsSync(full)) {
      try {
        return readJson(full);
      } catch (e) {
        throw new Error(`cannot read ${full}: ${(e as Error).message}`, { cause: e });
      }
    }
    missing.push(file);
    return undefined;
  };

  const words = load('words.json');
  if (words !== undefined) {
    ctx.words = new Map(
      listOf(words, 'words').map((w) => [String(w.id), { hangul: String(w.hangul), english: String(w.english) }]),
    );
  }
  const grammar = load('grammar.json');
  if (grammar !== undefined) ctx.grammarIds = new Set(listOf(grammar, 'grammar').map((g) => String(g.id)));
  const hangul = load('hangul.json');
  if (hangul !== undefined) ctx.jamoIds = new Set(listOf(hangul, 'letters').map((l) => String(l.id)));
  const curriculum = load('curriculum.json');
  if (words !== undefined && curriculum !== undefined) {
    ctx.vocab = {
      words: listOf(words, 'words').map(toVocabWord),
      units: listOf(curriculum, 'units').map(toVocabUnit),
      grammar: grammar === undefined ? [] : listOf(grammar, 'grammar').map((g): GrammarPattern => ({ id: String(g.id), pattern: String(g.pattern ?? '') })),
    };
  }
  return { ctx, missing };
}

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

function toVocabWord(w: Record<string, unknown>): VocabWord {
  const out: VocabWord = { id: String(w.id), hangul: String(w.hangul), english: String(w.english ?? '') };
  if (typeof w.pos === 'string') out.pos = w.pos;
  if (typeof w.polite_form === 'string') out.polite_form = w.polite_form;
  if (typeof w.unit_id === 'string') out.unit_id = w.unit_id;
  return out;
}

function toVocabUnit(u: Record<string, unknown>): VocabUnit {
  return {
    id: String(u.id),
    core_word_ids: strings(u.core_word_ids),
    grammar_ids: strings(u.grammar_ids),
    review_grammar_ids: strings(u.review_grammar_ids),
    review_of_duolingo: u.review_of_duolingo === true,
  };
}

/**
 * Reads a --known file: an array of word ids (w0012 / word:w0012), Hangul
 * words and grammar ids (g012 / grammar:g012). Objects with id/ref/hangul and
 * { "known": [...] } / { "words": [...] } wrappers are accepted too.
 */
export function parseKnown(json: unknown): string[] | { error: string } {
  const list = Array.isArray(json)
    ? json
    : json && typeof json === 'object'
      ? ((json as Record<string, unknown>).known ?? (json as Record<string, unknown>).words)
      : undefined;
  if (!Array.isArray(list)) return { error: 'the --known file must be a JSON array of word ids and/or Hangul words' };
  const out: string[] = [];
  for (const item of list) {
    if (typeof item === 'string') out.push(item);
    else if (item && typeof item === 'object') {
      const o = item as Record<string, unknown>;
      for (const key of ['id', 'ref', 'hangul']) if (typeof o[key] === 'string') out.push(o[key] as string);
    }
  }
  return out;
}

/**
 * Adds what the generator context says: new_word_target, and every "My words"
 * id it lists (new_my_words[].id plus any myword:<uuid> mentioned anywhere,
 * e.g. in due_items).
 */
export function applyRunContext(ctx: LessonContext, context: unknown): LessonContext {
  const c = (context ?? {}) as Record<string, unknown>;
  if (typeof c.new_word_target === 'number') ctx.newWordTarget = c.new_word_target;

  const ids = new Set<string>();
  for (const w of listOf(c.new_my_words, 'new_my_words')) {
    const m = MYWORD.exec(String(w.id));
    if (m) ids.add(m[1]!.toLowerCase());
  }
  const visit = (v: unknown): void => {
    if (typeof v === 'string') {
      const m = /^myword:(.+)$/.exec(v);
      const id = m && MYWORD.exec(m[1]!);
      if (id) ids.add(id[1]!.toLowerCase());
    } else if (Array.isArray(v)) v.forEach(visit);
    else if (v && typeof v === 'object') Object.values(v).forEach(visit);
  };
  visit(c);
  ctx.myWordIds = ids;

  // My words are known by their Hangul (vocab control).
  if (ctx.vocab) {
    const mine: MyWord[] = [];
    for (const key of ['new_my_words', 'my_words']) {
      for (const w of listOf(c[key], key)) {
        if (typeof w.hangul !== 'string' || !w.hangul.trim()) continue;
        const m = MYWORD.exec(String(w.id ?? ''));
        mine.push({ hangul: w.hangul, ...(m ? { id: m[1]!.toLowerCase() } : {}), ...(typeof w.english === 'string' ? { english: w.english } : {}) });
      }
    }
    if (mine.length) ctx.vocab.myWords = [...(ctx.vocab.myWords ?? []), ...mine];
  }
  return ctx;
}

/** Runs the CLI; returns the exit code. */
export function run(
  argv: string[],
  opts: { dataDir?: string; log?: (line: string) => void } = {},
): number {
  const log = opts.log ?? ((line: string) => console.log(line));
  const args = parseArgs(argv);
  if ('error' in args) {
    log(`ERROR    ${args.error}`);
    log('Usage: npm run validate:lesson -- <lesson.json> [--context tmp/context.json] [--known tmp/known.json]');
    return 1;
  }

  let lesson: unknown;
  try {
    lesson = readJson(args.lessonPath);
  } catch (e) {
    log(`ERROR    cannot read ${args.lessonPath}: ${(e as Error).message}`);
    return 1;
  }

  let banks: ReturnType<typeof loadBanks>;
  try {
    banks = loadBanks(opts.dataDir ?? DATA_DIR);
  } catch (e) {
    log(`ERROR    ${(e as Error).message}`);
    return 1;
  }
  const { ctx, missing } = banks;
  for (const file of missing) {
    log(`note     data/${file} not found; ${file === 'curriculum.json' ? 'vocab control is off' : 'its ids are not checked'}`);
  }
  if (args.contextPath) {
    try {
      applyRunContext(ctx, readJson(args.contextPath));
    } catch (e) {
      log(`ERROR    cannot read ${args.contextPath}: ${(e as Error).message}`);
      return 1;
    }
  }
  if (args.knownPath) {
    let known: ReturnType<typeof parseKnown>;
    try {
      known = parseKnown(readJson(args.knownPath));
    } catch (e) {
      log(`ERROR    cannot read ${args.knownPath}: ${(e as Error).message}`);
      return 1;
    }
    if ('error' in known) {
      log(`ERROR    ${args.knownPath}: ${known.error}`);
      return 1;
    }
    if (ctx.vocab) ctx.vocab.known = known;
    else log('note     --known is ignored: vocab control needs data/words.json and data/curriculum.json');
  }

  const { errors, warnings } = validateLesson(lesson, ctx);
  for (const w of warnings) log(`warning  ${w}`);
  for (const e of errors) log(`ERROR    ${e}`);
  log(`\n${args.lessonPath}: ${errors.length} error(s), ${warnings.length} warning(s).`);
  return errors.length ? 1 : 0;
}

if (import.meta.main) process.exit(run(process.argv.slice(2)));
