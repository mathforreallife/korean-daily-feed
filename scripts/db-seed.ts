// Loads data/words.json and data/grammar.json into Supabase (upsert by id).
// Usage: npm run db:seed   (reads SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY from .env.local)
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';
import type { CourseData, GrammarPoint, Word } from './lib/validate-data.ts';

const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = process.env;
if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required (.env.local).');
  process.exit(1);
}
const dir = path.resolve(import.meta.dirname, '..', 'data');
const words: Word[] = JSON.parse(readFileSync(path.join(dir, 'words.json'), 'utf8')).words;
const units: CourseData['curriculum']['units'] = JSON.parse(readFileSync(path.join(dir, 'curriculum.json'), 'utf8')).units;
const unitOf = new Map(units.flatMap((u) => u.core_word_ids.map((id) => [id, u.id] as const)));
const grammar: GrammarPoint[] = JSON.parse(readFileSync(path.join(dir, 'grammar.json'), 'utf8')).grammar;

const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const wordRows = words.map((w) => ({
  id: w.id,
  hangul: w.hangul,
  english: w.english,
  pos: w.pos,
  krdict_grade: w.krdict_grade,
  importance_rank: w.importance_rank,
  topic_tags: w.topic_tags,
  example_ko: w.example.ko,
  example_en: w.example.en,
  polite_form: w.polite_form || null,
  unit_id: unitOf.get(w.id) ?? null,
}));
const grammarRows = grammar.map(({ id, pattern, meaning, ...rest }) => ({ id, pattern, meaning, data: rest }));

async function upsert(table: string, rows: Record<string, unknown>[]) {
  for (let i = 0; i < rows.length; i += 200) {
    const { error } = await db.from(table).upsert(rows.slice(i, i + 200), { onConflict: 'id' });
    if (error) {
      console.error(`${table}: ${error.message}`);
      process.exit(1);
    }
  }
  console.log(`${table}: ${rows.length} rows upserted`);
}

await upsert('words', wordRows);
await upsert('grammar_points', grammarRows);
