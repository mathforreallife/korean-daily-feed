// Migration 0005 (PLAN §18): the default Gemini speech model moves from
// gemini-2.5-flash (retiring 1 Dec 2026) to gemini-3.5-flash-lite.
// Runs the migrations in an in-memory Postgres (PGlite) with a minimal
// Supabase stand-in, the same way rls.test.ts does.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';

const MIGRATIONS = path.resolve(import.meta.dirname, '..', 'supabase', 'migrations');
const FILE = '0005_speech_model.sql';
// Same as DEFAULT_SPEECH_MODEL in src/lib/settings (not imported: that module needs the browser types).
const DEFAULT_SPEECH_MODEL = 'gemini-3.5-flash-lite';
const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const C = '33333333-3333-4333-8333-333333333333';

let db: PGlite;
const sql = (f: string) => readFileSync(path.join(MIGRATIONS, f), 'utf8');

async function models(): Promise<Record<string, string>> {
  const { rows } = await db.query<{ user_id: string; speech_model: string }>(
    'select user_id, speech_model from public.settings',
  );
  return Object.fromEntries(rows.map((r) => [r.user_id, r.speech_model]));
}

async function columnDefault(): Promise<string | null> {
  const { rows } = await db.query<{ column_default: string | null }>(
    `select column_default from information_schema.columns
     where table_schema = 'public' and table_name = 'settings' and column_name = 'speech_model'`,
  );
  return rows[0]?.column_default ?? null;
}

beforeAll(async () => {
  db = new PGlite();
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
    insert into auth.users values ('${A}'), ('${B}'), ('${C}');
  `);
  // Everything before 0005, then rows as the app saved them before step 6.
  const files = readdirSync(MIGRATIONS)
    .filter((n) => /^\d{4}_.+\.sql$/.test(n))
    .sort();
  expect(files).toContain(FILE);
  for (const f of files.filter((n) => n < FILE)) await db.exec(sql(f));
  await db.exec(`
    insert into public.settings (user_id) values ('${A}');
    insert into public.settings (user_id, speech_model) values ('${B}', 'gemini-2.5-pro');
    insert into public.settings (user_id, speech_model) values ('${C}', 'gemini-3.6-flash');
  `);
  for (const f of files.filter((n) => n >= FILE)) await db.exec(sql(f));
});

describe(`migration ${FILE}`, () => {
  it('sets the new default, matching the app', async () => {
    expect(await columnDefault()).toMatch(new RegExp(`^'${DEFAULT_SPEECH_MODEL.replace(/\./g, '\\.')}'`));
  });

  it('moves rows with the old default over and leaves chosen models alone', async () => {
    expect(await models()).toEqual({ [A]: 'gemini-3.5-flash-lite', [B]: 'gemini-2.5-pro', [C]: 'gemini-3.6-flash' });
  });

  it('gives a new row the new default', async () => {
    await db.exec(`delete from public.settings where user_id = '${A}'; insert into public.settings (user_id) values ('${A}');`);
    expect((await models())[A]).toBe('gemini-3.5-flash-lite');
  });

  it('can run again without changing anything', async () => {
    const before = await models();
    await db.exec(sql(FILE));
    expect(await models()).toEqual(before);
    expect(await columnDefault()).toMatch(/^'gemini-3\.5-flash-lite'/);
  });

  it('keeps owner-only access to settings', async () => {
    await db.exec(`select set_config('request.jwt.claim.sub', '${B}', false); set role authenticated;`);
    try {
      const { rows } = await db.query<{ user_id: string }>('select user_id from public.settings');
      expect(rows).toEqual([{ user_id: B }]);
    } finally {
      await db.exec('reset role');
    }
  });
});
