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
  for (const t of ['words', 'grammar_points', 'lessons', 'settings', 'attempts', 'learner_summary', 'item_progress', 'my_words', 'generator_runs']) {
    it(`cannot read ${t}`, async () => {
      expect(denied(await as('anon', null, `select * from ${t}`))).toBe(true);
    });
  }
  it('cannot write', async () => {
    expect((await as('anon', null, `insert into settings (user_id) values ('${A}')`)).error).toBeDefined();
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
