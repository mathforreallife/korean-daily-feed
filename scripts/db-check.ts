// Checks that the Supabase project is set up safely and completely.
// Usage: npm run db:check   (reads .env.local)
import { connectDb } from './lib/db.ts';
import { createClient } from '@supabase/supabase-js';

const env = process.env;
let failures = 0;
const ok = (msg: string) => console.log(`  ok    ${msg}`);
const bad = (msg: string) => {
  failures++;
  console.log(`  FAIL  ${msg}`);
};

const required = [
  'VITE_SUPABASE_URL',
  'VITE_SUPABASE_ANON_KEY',
  'SUPABASE_URL',
  'SUPABASE_SERVICE_ROLE_KEY',
  'SUPABASE_DB_URL',
  'LEARNER_EMAIL',
];
console.log('Environment (.env.local)');
for (const k of required) {
  if (env[k] && !/your-|example\.com/.test(env[k]!)) ok(k);
  else bad(`${k} is missing or still a placeholder`);
}
if (failures) process.exit(1);
if (env.VITE_SUPABASE_URL !== env.SUPABASE_URL) bad('VITE_SUPABASE_URL and SUPABASE_URL differ');
if (env.VITE_SUPABASE_ANON_KEY === env.SUPABASE_SERVICE_ROLE_KEY) bad('the anon key is the service-role key!');

const TABLES = [
  'words',
  'grammar_points',
  'my_words',
  'item_progress',
  'generator_runs',
  'lessons',
  'attempts',
  'learner_summary',
  'settings',
  'feedback_notes',
];

console.log('Database');
const db = await connectDb();
try {
  const { rows } = await db.query<{ relname: string; relrowsecurity: boolean }>(
    `select c.relname, c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind = 'r'`,
  );
  const byName = new Map(rows.map((r) => [r.relname, r.relrowsecurity]));
  for (const t of TABLES) {
    if (!byName.has(t)) bad(`table ${t} missing (run npm run db:migrate)`);
    else if (!byName.get(t)) bad(`table ${t} has RLS OFF`);
    else ok(`table ${t} exists with RLS on`);
  }
  for (const [name, rls] of byName) {
    if (!TABLES.includes(name) && !rls) bad(`extra table ${name} has RLS OFF`);
  }

  // Columns and checks the app writes (later migrations).
  const COLUMNS: [table: string, column: string][] = [
    ['attempts', 'helped'],
    ['attempts', 'missed_refs'],
    ['attempts', 'detail'],
    ['attempts', 'partial'],
    ['my_words', 'lesson_id'],
  ];
  const cols = await db.query<{ table_name: string; column_name: string; column_default: string | null }>(
    `select table_name, column_name, column_default from information_schema.columns where table_schema = 'public'`,
  );
  const hasCol = new Set(cols.rows.map((r) => `${r.table_name}.${r.column_name}`));
  for (const [t, c] of COLUMNS) {
    if (hasCol.has(`${t}.${c}`)) ok(`column ${t}.${c} exists`);
    else bad(`column ${t}.${c} missing (run npm run db:migrate)`);
  }
  // Defaults the app relies on (0005: gemini-2.5-flash retires on 1 Dec 2026).
  const DEFAULTS: [table: string, column: string, value: string][] = [
    ['settings', 'speech_model', 'gemini-3.5-flash-lite'],
  ];
  for (const [t, c, value] of DEFAULTS) {
    // Postgres shows a text default as 'value'::text.
    const d = cols.rows.find((r) => r.table_name === t && r.column_name === c)?.column_default ?? null;
    if (d?.startsWith(`'${value}'`)) ok(`column ${t}.${c} defaults to ${value}`);
    else bad(`column ${t}.${c} defaults to ${d ?? 'nothing'}, not ${value} (run npm run db:migrate)`);
  }
  {
    const { rows: old } = await db.query<{ n: string }>(
      `select count(*)::text as n from public.settings where speech_model = 'gemini-2.5-flash'`,
    );
    const n = Number(old[0]?.n ?? 0);
    if (n === 0) ok('no settings row uses the retiring gemini-2.5-flash');
    else bad(`${n} settings row(s) still use gemini-2.5-flash (run npm run db:migrate)`);
  }
  const CHECKS: [constraint: string, mustAllow: string[]][] = [
    ['feedback_notes_kind_check', ['question', 'problem', 'not_needed', 'skipped', 'unknown_word', 'other']],
    ['my_words_source_check', ['duolingo', 'busuu', 'lesson', 'other']],
    ['item_progress_flag_check', ['known', 'too_easy', 'practise_more', 'challenging', 'not_needed']],
  ];
  const defs = await db.query<{ conname: string; def: string }>(
    `select c.conname, pg_get_constraintdef(c.oid) as def from pg_constraint c
     join pg_namespace n on n.oid = c.connamespace where n.nspname = 'public' and c.contype = 'c'`,
  );
  const defByName = new Map(defs.rows.map((r) => [r.conname, r.def]));
  for (const [name, values] of CHECKS) {
    const def = defByName.get(name);
    const missing = values.filter((v) => !def?.includes(`'${v}'`));
    if (def && missing.length === 0) ok(`${name} allows ${values.join(', ')}`);
    else bad(`${name} ${def ? `does not allow ${missing.join(', ')}` : 'is missing'} (run npm run db:migrate)`);
  }
  const grants = await db.query<{ privilege_type: string }>(
    `select privilege_type from information_schema.role_table_grants
     where table_schema = 'public' and table_name = 'my_words' and grantee = 'authenticated'`,
  );
  const privs = new Set(grants.rows.map((r) => r.privilege_type));
  const needed = ['SELECT', 'INSERT', 'DELETE'];
  if (needed.every((p) => privs.has(p))) ok('signed-in learner can read, add and delete their own My words');
  else bad(`authenticated lacks ${needed.filter((p) => !privs.has(p)).join(', ')} on my_words`);
} finally {
  await db.end();
}

console.log('API');
const anon = createClient(env.VITE_SUPABASE_URL!, env.VITE_SUPABASE_ANON_KEY!, {
  auth: { persistSession: false },
});
// Only a permission error proves the table is locked; an empty result could just mean no rows yet.
const isDenied = (e: { code?: string; message: string } | null) =>
  !!e && (e.code === '42501' || /permission denied/i.test(e.message));
for (const t of TABLES) {
  const { error } = await anon.from(t).select('*').limit(1);
  if (isDenied(error)) ok(`anonymous visitors can't read ${t}`);
  else bad(`anonymous visitors are not blocked from ${t}${error ? ` (unexpected error: ${error.message})` : ''}`);
}
{
  const { error } = await anon.from('settings').insert({ gemini_api_key: 'x' });
  if (isDenied(error)) ok("anonymous visitors can't write settings");
  else bad(`anonymous visitors are not blocked from writing settings${error ? ` (${error.message})` : ''}`);
}
{
  const { error } = await anon.from('my_words').insert({ hangul: '네', source: 'lesson' });
  if (isDenied(error)) ok("anonymous visitors can't add My words");
  else bad(`anonymous visitors are not blocked from adding My words${error ? ` (${error.message})` : ''}`);
}

const settingsRes = await fetch(`${env.SUPABASE_URL}/auth/v1/settings`, {
  headers: { apikey: env.VITE_SUPABASE_ANON_KEY! },
});
const authSettings = (await settingsRes.json()) as { disable_signup?: boolean; external?: { email?: boolean } };
if (authSettings.external?.email) ok('email + password login is enabled');
else bad('email login is disabled (Authentication → Sign In / Providers → Email)');
if (authSettings.disable_signup) ok('public sign-up is off');
else bad('public sign-up is ON. Turn off "Allow new users to sign up" (Authentication → Sign In / Providers)');

const admin = createClient(env.SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const { data: users, error: usersErr } = await admin.auth.admin.listUsers({ perPage: 50 });
if (usersErr) bad(`service-role key rejected: ${usersErr.message}`);
else {
  const me = users.users.find((u) => u.email?.toLowerCase() === env.LEARNER_EMAIL!.toLowerCase());
  if (!me) bad(`no user with LEARNER_EMAIL (Authentication → Users → Add user)`);
  else if (!me.email_confirmed_at) bad('your user exists but is not confirmed (tick "Auto Confirm User")');
  else ok('your login exists and is confirmed');
  if (users.users.length > 1) bad(`${users.users.length} users exist; expected only you`);
}

console.log(failures ? `\n${failures} problem(s) found.` : '\nAll good.');
process.exit(failures ? 1 : 0);
