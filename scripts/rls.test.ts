// Runs every migration in an in-memory Postgres (PGlite) that mimics Supabase's
// roles and default grants, then checks Row Level Security from each role's view.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';

const MIGRATIONS = path.resolve(import.meta.dirname, '..', 'supabase', 'migrations');
const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';

type Result = { rows: Record<string, unknown>[]; error?: undefined } | { rows?: undefined; error: string };

let db: PGlite;

async function as(role: 'anon' | 'authenticated' | 'service_role', uid: string | null, q: string): Promise<Result> {
  await db.exec(`reset role; select set_config('request.jwt.claim.sub', '${uid ?? ''}', false); set role ${role};`);
  try {
    return { rows: (await db.query<Record<string, unknown>>(q)).rows };
  } catch (e) {
    return { error: (e as Error).message };
  } finally {
    await db.exec('reset role');
  }
}
const denied = (r: Result) => r.error !== undefined || r.rows.length === 0;

beforeAll(async () => {
  db = new PGlite();
  // Minimal stand-in for Supabase: API roles with its default grants, auth.users, auth.uid().
  await db.exec(`
    create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
    create schema auth; grant usage on schema auth to anon, authenticated, service_role;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable
      as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant execute on function auth.uid() to anon, authenticated, service_role;
    grant usage on schema public to anon, authenticated, service_role;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
    insert into auth.users values ('${A}'), ('${B}');
  `);
  for (const f of readdirSync(MIGRATIONS).filter((n) => n.endsWith('.sql')).sort()) {
    await db.exec(readFileSync(path.join(MIGRATIONS, f), 'utf8'));
  }
  const seed = [
    `insert into words (id, hangul, english) values ('w0001', '네', 'yes')`,
    `insert into lessons (id, user_id, for_date, kind, json, status) values
       ('L-A', '${A}', '2026-11-23', 'daily', '{}', 'ready'), ('L-B', '${B}', '2026-11-23', 'daily', '{}', 'ready')`,
    `insert into learner_summary (user_id, summary) values ('${A}', 'A summary'), ('${B}', 'B summary')`,
    `insert into settings (user_id, gemini_api_key) values ('${B}', 'b-secret')`,
  ];
  for (const q of seed) {
    const r = await as('service_role', null, q);
    expect(r.error).toBeUndefined();
  }
}, 60_000);

describe('every public table', () => {
  it('has RLS switched on', async () => {
    const { rows } = await db.query<{ relname: string; relrowsecurity: boolean }>(
      `select c.relname, c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind = 'r'`,
    );
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.filter((r) => !r.relrowsecurity).map((r) => r.relname)).toEqual([]);
  });
});

describe('anonymous visitors', () => {
  for (const t of ['words', 'grammar_points', 'lessons', 'settings', 'attempts', 'learner_summary', 'item_progress', 'my_words', 'generator_runs', 'feedback_notes']) {
    it(`cannot read ${t}`, async () => {
      expect(denied(await as('anon', null, `select * from ${t}`))).toBe(true);
    });
  }
  it('cannot write', async () => {
    expect((await as('anon', null, `insert into settings (user_id) values ('${A}')`)).error).toBeDefined();
    expect((await as('anon', null,
      `insert into feedback_notes (id, user_id, kind, text) values (gen_random_uuid(), '${A}', 'question', 'x')`)).error).toBeDefined();
  });
});

describe('the signed-in learner', () => {
  it('reads reference words but cannot change them', async () => {
    expect((await as('authenticated', A, 'select * from words')).rows).toHaveLength(1);
    expect((await as('authenticated', A, `insert into words (id, hangul, english) values ('w0002', '아니요', 'no')`)).error).toBeDefined();
  });

  it('sees only their own lessons and can only change status fields', async () => {
    const own = await as('authenticated', A, 'select id from lessons');
    expect(own.rows).toEqual([{ id: 'L-A' }]);
    expect((await as('authenticated', A, `update lessons set status = 'started', started_at = now() where id = 'L-A' returning id`)).rows).toHaveLength(1);
    expect((await as('authenticated', A, `update lessons set json = '{"x":1}' where id = 'L-A'`)).error).toBeDefined();
    expect(denied(await as('authenticated', A, `update lessons set status = 'completed' where id = 'L-B' returning id`))).toBe(true);
    expect((await as('authenticated', A, `insert into lessons (id, user_id, for_date, kind, json) values ('L-X', '${A}', '2026-11-24', 'daily', '{}')`)).error).toBeDefined();
  });

  it('owns their settings, and cannot see anyone else’s Gemini key', async () => {
    expect((await as('authenticated', A, 'insert into settings default values returning user_id')).rows).toEqual([{ user_id: A }]);
    expect((await as('authenticated', A, `insert into settings (user_id) values ('${B}')`)).error).toBeDefined();
    expect((await as('authenticated', A, 'select gemini_api_key from settings')).rows).toEqual([{ gemini_api_key: null }]);
  });

  it('can add attempts for themself only, and never edit them', async () => {
    const ok = await as('authenticated', A,
      `insert into attempts (id, lesson_id, exercise_id, item_ids, skill, correct)
       values (gen_random_uuid(), 'L-A', 'e01', '{word:w0001}', 'reading', true) returning user_id`);
    expect(ok.rows).toEqual([{ user_id: A }]);
    expect((await as('authenticated', A, `insert into attempts (id, user_id, skill, correct) values (gen_random_uuid(), '${B}', 'reading', true)`)).error).toBeDefined();
    expect(denied(await as('authenticated', A, 'update attempts set correct = false returning id'))).toBe(true);
    expect(denied(await as('authenticated', A, 'delete from attempts returning id'))).toBe(true);
  });

  it('tracks progress with valid boxes only', async () => {
    expect((await as('authenticated', A, `insert into item_progress (item_type, item_id, box) values ('word', 'w0001', 1) returning user_id`)).rows).toEqual([{ user_id: A }]);
    expect((await as('authenticated', A, `insert into item_progress (item_type, item_id, box) values ('word', 'w0002', 9)`)).error).toBeDefined();
    expect((await as('authenticated', B, 'select * from item_progress')).rows).toHaveLength(0);
  });

  it('can log My words, with duplicates rejected per user', async () => {
    expect((await as('authenticated', A, `insert into my_words (hangul, english, source) values ('사과', 'apple', 'duolingo') returning id`)).rows).toHaveLength(1);
    expect((await as('authenticated', A, `insert into my_words (hangul, english, source) values ('사과', 'apple', 'busuu')`)).error).toBeDefined();
    expect((await as('authenticated', B, `insert into my_words (hangul, english) values ('사과', 'apple') returning id`)).rows).toHaveLength(1);
  });

  it('reads only their own generator output and cannot write it', async () => {
    expect((await as('authenticated', A, 'select summary from learner_summary')).rows).toEqual([{ summary: 'A summary' }]);
    expect(denied(await as('authenticated', A, `update learner_summary set summary = 'x' returning user_id`))).toBe(true);
    expect((await as('authenticated', A, `insert into generator_runs (user_id, status) values ('${A}', 'ok')`)).error).toBeDefined();
  });
});

describe('feedback (0003)', () => {
  const note = (uid: string, id: string, extra = '') =>
    as('authenticated', uid,
      `insert into feedback_notes (id, lesson_id, exercise_id, refs, kind, text${extra ? ', handled_at' : ''})
       values ('${id}', 'L-A', 'e01', '{word:w0001}', 'question', '이게 뭐예요?'${extra}) returning user_id`);
  const NA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const NB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

  it('the owner can add and read their own notes only', async () => {
    expect((await note(A, NA)).rows).toEqual([{ user_id: A }]);
    expect((await as('authenticated', B,
      `insert into feedback_notes (id, kind, text) values ('${NB}', 'problem', '')`)).error).toBeUndefined();
    expect((await as('authenticated', A, 'select id, kind, handled_at from feedback_notes')).rows).toEqual([
      { id: NA, kind: 'question', handled_at: null },
    ]);
    expect((await as('authenticated', B, 'select id from feedback_notes')).rows).toEqual([{ id: NB }]);
  });

  it('cannot add notes for someone else, or with a bad kind or a too-long text', async () => {
    expect((await as('authenticated', A,
      `insert into feedback_notes (id, user_id, kind, text) values (gen_random_uuid(), '${B}', 'other', 'x')`)).error).toBeDefined();
    expect((await as('authenticated', A,
      `insert into feedback_notes (id, kind, text) values (gen_random_uuid(), 'rant', 'x')`)).error).toBeDefined();
    expect((await as('authenticated', A,
      `insert into feedback_notes (id, kind, text) values (gen_random_uuid(), 'other', repeat('가', 1001))`)).error).toBeDefined();
    expect((await as('authenticated', A,
      `insert into feedback_notes (id, kind, text) values (gen_random_uuid(), 'other', repeat('가', 1000)) returning id`)).rows).toHaveLength(1);
  });

  it('a re-sent note is ignored, not duplicated', async () => {
    const r = await as('authenticated', A,
      `insert into feedback_notes (id, kind, text) values ('${NA}', 'question', 'again') on conflict (id) do nothing returning id`);
    expect(r.error).toBeUndefined();
    expect(r.rows).toHaveLength(0);
  });

  it('the owner cannot mark notes handled, edit or delete them', async () => {
    expect((await note(A, crypto.randomUUID(), ', now()')).error).toBeDefined();
    expect(denied(await as('authenticated', A, `update feedback_notes set handled_at = now() returning id`))).toBe(true);
    expect(denied(await as('authenticated', A, `update feedback_notes set text = 'x' returning id`))).toBe(true);
    expect(denied(await as('authenticated', A, 'delete from feedback_notes returning id'))).toBe(true);
  });

  it('the generator (service role) marks notes handled', async () => {
    const run = await as('service_role', null, `insert into generator_runs (user_id, status) values ('${A}', 'ok') returning id`);
    const runId = run.rows?.[0]?.id as string;
    const r = await as('service_role', null,
      `update feedback_notes set handled_at = now(), handled_by = '${runId}' where id = '${NA}' returning id`);
    expect(r.rows).toEqual([{ id: NA }]);
    const seen = await as('authenticated', A, `select handled_by from feedback_notes where id = '${NA}'`);
    expect(seen.rows).toEqual([{ handled_by: runId }]);
  });

  it('accepts the new item flags and rejects unknown ones', async () => {
    for (const [i, f] of ['known', 'too_easy', 'practise_more', 'challenging', 'not_needed'].entries()) {
      const r = await as('authenticated', A,
        `insert into item_progress (item_type, item_id, flag, flag_at) values ('grammar', 'g10${i}', '${f}', now()) returning flag`);
      expect(r.rows, f).toEqual([{ flag: f }]);
    }
    expect((await as('authenticated', A,
      `insert into item_progress (item_type, item_id, flag) values ('grammar', 'g199', 'hard')`)).error).toBeDefined();
  });

  it('attempts store helped, missed_refs and detail (with sensible defaults)', async () => {
    const r = await as('authenticated', A,
      `insert into attempts (id, lesson_id, exercise_id, item_ids, skill, correct, helped, missed_refs, detail)
       values (gen_random_uuid(), 'L-A', 'e02', '{word:w0001,word:w0002}', 'reading', false, true, '{word:w0002}',
               '{"tried":[["네","no"]]}') returning helped, missed_refs, detail`);
    expect(r.rows).toEqual([{ helped: true, missed_refs: ['word:w0002'], detail: { tried: [['네', 'no']] } }]);
    const d = await as('authenticated', A,
      `insert into attempts (id, skill, correct) values (gen_random_uuid(), 'reading', true) returning helped, missed_refs, detail`);
    expect(d.rows).toEqual([{ helped: false, missed_refs: [], detail: null }]);
    expect((await as('authenticated', A,
      `insert into attempts (id, skill, correct, detail) values (gen_random_uuid(), 'reading', true, '[1]')`)).error).toBeDefined();
  });
});

describe('second demo (0004)', () => {
  const W1 = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const W2 = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  const WB = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';

  it('attempts store partial (half right), false by default', async () => {
    const r = await as('authenticated', A,
      `insert into attempts (id, lesson_id, exercise_id, item_ids, skill, correct, partial)
       values (gen_random_uuid(), 'L-A', 'e03', '{word:w0001}', 'writing', true, true) returning partial`);
    expect(r.rows).toEqual([{ partial: true }]);
    const d = await as('authenticated', A,
      `insert into attempts (id, skill, correct) values (gen_random_uuid(), 'writing', false) returning partial`);
    expect(d.rows).toEqual([{ partial: false }]);
    expect((await as('authenticated', A,
      `insert into attempts (id, skill, correct, partial) values (gen_random_uuid(), 'writing', true, null)`)).error).toBeDefined();
  });

  it('feedback notes accept skipped and unknown_word, and still reject unknown kinds', async () => {
    for (const kind of ['question', 'problem', 'not_needed', 'skipped', 'unknown_word', 'other']) {
      const r = await as('authenticated', A,
        `insert into feedback_notes (id, kind, text) values (gen_random_uuid(), '${kind}', 'x') returning kind`);
      expect(r.rows, kind).toEqual([{ kind }]);
    }
    expect((await as('authenticated', A,
      `insert into feedback_notes (id, kind, text) values (gen_random_uuid(), 'skip', 'x')`)).error).toBeDefined();
    expect((await as('anon', null,
      `insert into feedback_notes (id, user_id, kind, text) values (gen_random_uuid(), '${A}', 'skipped', 'x')`)).error).toBeDefined();
  });

  it('the owner saves a word from a lesson with a device-made id', async () => {
    const r = await as('authenticated', A,
      `insert into my_words (id, hangul, english, source, matched_word_id, lesson_id)
       values ('${W1}', '네', 'yes', 'lesson', 'w0001', 'L-A') returning user_id, source, lesson_id, matched_word_id`);
    expect(r.rows).toEqual([{ user_id: A, source: 'lesson', lesson_id: 'L-A', matched_word_id: 'w0001' }]);
    // A word not in the word bank, and no lesson.
    expect((await as('authenticated', A,
      `insert into my_words (id, hangul, source) values ('${W2}', '배', 'lesson') returning lesson_id`)).rows).toEqual([
      { lesson_id: null },
    ]);
  });

  it('a re-sent or duplicate word is ignored (on conflict do nothing), not an error', async () => {
    const again = await as('authenticated', A,
      `insert into my_words (id, hangul, source) values ('${W1}', '네', 'lesson')
       on conflict (user_id, hangul) do nothing returning id`);
    expect(again.error).toBeUndefined();
    expect(again.rows).toHaveLength(0);
    const dup = await as('authenticated', A,
      `insert into my_words (id, hangul, source) values (gen_random_uuid(), '네', 'lesson')
       on conflict (user_id, hangul) do nothing returning id`);
    expect(dup.error).toBeUndefined();
    expect(dup.rows).toHaveLength(0);
    // Another learner can have the same word.
    expect((await as('authenticated', B,
      `insert into my_words (id, hangul, source) values ('${WB}', '네', 'lesson') returning id`)).rows).toEqual([{ id: WB }]);
  });

  it('rejects a bad source, a missing lesson, or a row for someone else', async () => {
    expect((await as('authenticated', A,
      `insert into my_words (hangul, source) values ('물', 'highlighter')`)).error).toBeDefined();
    expect((await as('authenticated', A,
      `insert into my_words (hangul, source, lesson_id) values ('물', 'lesson', 'L-nope')`)).error).toBeDefined();
    expect((await as('authenticated', A,
      `insert into my_words (user_id, hangul, source) values ('${B}', '물', 'lesson')`)).error).toBeDefined();
    expect((await as('anon', null, `insert into my_words (hangul, source) values ('물', 'lesson')`)).error).toBeDefined();
  });

  it('the owner can delete only their own words', async () => {
    expect(denied(await as('authenticated', A, `delete from my_words where id = '${WB}' returning id`))).toBe(true);
    expect((await as('authenticated', B, `select id from my_words where id = '${WB}'`)).rows).toEqual([{ id: WB }]);
    expect((await as('authenticated', A, `select id from my_words where id = '${WB}'`)).rows).toEqual([]);
    expect((await as('authenticated', A, `delete from my_words where id = '${W2}' returning id`)).rows).toEqual([{ id: W2 }]);
    expect(denied(await as('anon', null, `delete from my_words where id = '${W1}' returning id`))).toBe(true);
    expect((await as('authenticated', A, `select id from my_words where id = '${W1}'`)).rows).toEqual([{ id: W1 }]);
  });

  it('removing a lesson keeps the saved word and clears its lesson_id', async () => {
    await as('service_role', null,
      `insert into lessons (id, user_id, for_date, kind, json, status) values ('L-A2', '${A}', '2026-11-24', 'daily', '{}', 'ready')`);
    const r = await as('authenticated', A,
      `insert into my_words (hangul, source, lesson_id) values ('빵', 'lesson', 'L-A2') returning id`);
    const id = r.rows?.[0]?.id as string;
    expect((await as('service_role', null, `delete from lessons where id = 'L-A2'`)).error).toBeUndefined();
    expect((await as('authenticated', A, `select lesson_id from my_words where id = '${id}'`)).rows).toEqual([{ lesson_id: null }]);
  });
});

describe('objects added by later migrations', () => {
  it('start with no access for anon or signed-in users until granted', async () => {
    await db.exec('create table public.later_table (id int); insert into later_table values (1);');
    expect((await as('anon', null, 'select * from later_table')).error).toBeDefined();
    expect((await as('authenticated', A, 'select * from later_table')).error).toBeDefined();
    await db.exec('drop table public.later_table');
  });

  it('functions are not executable by anon', async () => {
    await db.exec('create function public.later_fn() returns int language sql as $$ select 1 $$;');
    expect((await as('anon', null, 'select public.later_fn()')).error).toBeDefined();
    expect((await as('authenticated', A, 'select public.later_fn()')).error).toBeDefined();
    await db.exec('drop function public.later_fn()');
  });
});

describe('triggers', () => {
  it('still stamp updated_at when the learner edits a row', async () => {
    const r = await as('authenticated', B, `update settings set pc_keyboard = false returning updated_at`);
    expect(r.error).toBeUndefined();
    expect(r.rows).toHaveLength(1);
  });
});
