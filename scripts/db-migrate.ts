// Applies supabase/migrations/*.sql in order, each once, inside a transaction.
// Usage: npm run db:migrate            (reads SUPABASE_DB_URL from .env.local)
//        npm run db:migrate -- --dry   (lists what would run)
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { connectDb } from './lib/db.ts';

const MIGRATIONS_DIR = path.resolve(import.meta.dirname, '..', 'supabase', 'migrations');
const dry = process.argv.includes('--dry');

const files = (await readdir(MIGRATIONS_DIR)).filter((f) => /^\d{4}_.+\.sql$/.test(f)).sort();

const client = await connectDb();

try {
  await client.query(`
    create schema if not exists app_private;
    revoke all on schema app_private from public, anon, authenticated;
    create table if not exists app_private.schema_migrations (
      name text primary key,
      applied_at timestamptz not null default now()
    );
  `);
  const { rows } = await client.query<{ name: string }>('select name from app_private.schema_migrations');
  const applied = new Set(rows.map((r) => r.name));
  const pending = files.filter((f) => !applied.has(f));

  if (pending.length === 0) {
    console.log(`Database is up to date (${files.length} migration(s) applied).`);
  }
  for (const file of pending) {
    if (dry) {
      console.log(`would apply ${file}`);
      continue;
    }
    const sql = await readFile(path.join(MIGRATIONS_DIR, file), 'utf8');
    process.stdout.write(`applying ${file} ... `);
    await client.query('begin');
    try {
      await client.query(sql);
      await client.query('insert into app_private.schema_migrations (name) values ($1)', [file]);
      await client.query('commit');
      console.log('ok');
    } catch (err) {
      await client.query('rollback');
      console.log('FAILED');
      throw err;
    }
  }
} finally {
  await client.end();
}
