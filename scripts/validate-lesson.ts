// Usage: npm run validate:lesson -- <lesson.json> [--context tmp/context.json]
//
// Checks a lesson against the JSON Schema and the lesson-format rules.
// data/words.json, data/grammar.json and data/hangul.json are used for
// existence checks when they exist (a missing bank skips its checks).
// --context reads new_word_target and the "My words" ids from gen:context.
// Prints errors and warnings; exits 1 on errors.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { validateLesson, type LessonContext } from '../src/lib/lesson/index.ts';

const DATA_DIR = path.resolve(import.meta.dirname, '..', 'data');
const MYWORD = /^(?:myword:)?([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

export interface CliArgs {
  lessonPath: string;
  contextPath?: string;
}

/** Parses `<lesson.json> [--context <file>]`; returns an error message on bad input. */
export function parseArgs(argv: string[]): CliArgs | { error: string } {
  let lessonPath: string | undefined;
  let contextPath: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--context') {
      contextPath = argv[++i];
      if (!contextPath) return { error: '--context needs a file path' };
    } else if (a.startsWith('--context=')) {
      contextPath = a.slice('--context='.length);
      if (!contextPath) return { error: '--context needs a file path' };
    } else if (a.startsWith('-')) {
      return { error: `unknown option ${a}` };
    } else if (lessonPath) {
      return { error: `unexpected argument ${a}` };
    } else {
      lessonPath = a;
    }
  }
  if (!lessonPath) return { error: 'no lesson file given' };
  return contextPath ? { lessonPath, contextPath } : { lessonPath };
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
  return { ctx, missing };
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
    log('Usage: npm run validate:lesson -- <lesson.json> [--context tmp/context.json]');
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
  for (const file of missing) log(`note     data/${file} not found; its ids are not checked`);
  if (args.contextPath) {
    try {
      applyRunContext(ctx, readJson(args.contextPath));
    } catch (e) {
      log(`ERROR    cannot read ${args.contextPath}: ${(e as Error).message}`);
      return 1;
    }
  }

  const { errors, warnings } = validateLesson(lesson, ctx);
  for (const w of warnings) log(`warning  ${w}`);
  for (const e of errors) log(`ERROR    ${e}`);
  log(`\n${args.lessonPath}: ${errors.length} error(s), ${warnings.length} warning(s).`);
  return errors.length ? 1 : 0;
}

if (import.meta.main) process.exit(run(process.argv.slice(2)));
