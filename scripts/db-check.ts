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
