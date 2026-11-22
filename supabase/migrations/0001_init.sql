-- Korean Daily Feed: initial schema (PLAN.md §11).
--
-- Security model
-- - Every learner table has user_id and Row Level Security: a signed-in user
--   only sees and changes their own rows.
-- - words and grammar_points are shared reference data (seeded from data/):
--   readable by signed-in users, writable only by the service role.
-- - The generator scripts use the service-role key, which bypasses RLS. That key
--   never reaches the browser.
-- - Public sign-up is switched off in the Supabase dashboard, so the only
--   signed-in user is the learner.
-- - The anon role gets no table access at all.

-- ── Helpers ──────────────────────────────────────────────────────────────────

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- ── Reference data ───────────────────────────────────────────────────────────

create table public.words (
  id              text primary key check (id ~ '^w[0-9]{4}$'),
  hangul          text not null,
  english         text not null,
  pos             text,
  krdict_grade    text,
  importance_rank integer,
  topic_tags      text[] not null default '{}',
  example_ko      text,
  example_en      text,
  updated_at      timestamptz not null default now()
);
create index words_hangul_idx on public.words (hangul);

create table public.grammar_points (
  id         text primary key check (id ~ '^g[0-9]{3}$'),
  pattern    text not null,
  meaning    text not null,
  data       jsonb not null default '{}'::jsonb,  -- form_rules, example, politeness_notes, common_mistakes
  updated_at timestamptz not null default now()
);

-- ── Learner data ─────────────────────────────────────────────────────────────

create table public.my_words (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null default auth.uid() references auth.users (id) on delete cascade,
  hangul          text not null check (length(btrim(hangul)) > 0),
  english         text not null default '',
  source          text not null default 'other' check (source in ('duolingo', 'busuu', 'other')),
  note            text,
  matched_word_id text references public.words (id) on delete set null, -- set when it is already in the word bank
  created_at      timestamptz not null default now(),
  unique (user_id, hangul)
);

create table public.item_progress (
  user_id        uuid not null default auth.uid() references auth.users (id) on delete cascade,
  item_type      text not null check (item_type in ('word', 'grammar', 'jamo', 'myword')),
  item_id        text not null,
  box            smallint not null default 0 check (box between 0 and 6),
  due_date       date not null default current_date,
  correct_count  integer not null default 0 check (correct_count >= 0),
  wrong_count    integer not null default 0 check (wrong_count >= 0),
  days_correct   date[] not null default '{}',   -- distinct days with a correct answer
  skills_correct text[] not null default '{}',   -- distinct skills answered correctly
  introduced_at  timestamptz,
  mastered_at    timestamptz,
  last_seen      timestamptz,
  flag           text check (flag in ('known', 'too_easy', 'practise_more')),
  flag_at        timestamptz,
  updated_at     timestamptz not null default now(),
  primary key (user_id, item_type, item_id)
);
create index item_progress_due_idx on public.item_progress (user_id, due_date);
create index item_progress_flag_idx on public.item_progress (user_id, flag_at) where flag is not null;

create table public.generator_runs (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users (id) on delete cascade,
  ran_at     timestamptz not null default now(),
  status     text not null check (status in ('ok', 'catch_up', 'failed', 'skipped')),
  lesson_id  text,
  note       text check (note is null or length(note) <= 600)  -- about 50 words
);
create index generator_runs_user_idx on public.generator_runs (user_id, ran_at desc);

create table public.lessons (
  id           text primary key,                     -- the lesson JSON id, e.g. 2026-11-23-daily
  user_id      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  for_date     date not null,
  kind         text not null check (kind in ('daily', 'catch_up', 'sample')),
  unit_id      text,
  json         jsonb not null,
  status       text not null default 'draft'
               check (status in ('draft', 'checked', 'ready', 'started', 'completed', 'replaced')),
  created_by   uuid references public.generator_runs (id) on delete set null,
  created_at   timestamptz not null default now(),
  started_at   timestamptz,
  completed_at timestamptz,
  updated_at   timestamptz not null default now()
);
create index lessons_user_date_idx on public.lessons (user_id, for_date desc);

alter table public.generator_runs
  add constraint generator_runs_lesson_fk foreign key (lesson_id) references public.lessons (id) on delete set null;

create table public.attempts (
  id           uuid primary key,                      -- made on the device, so offline re-sends are idempotent
  user_id      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  lesson_id    text references public.lessons (id) on delete set null,  -- null for vocab review / flashcards
  exercise_id  text,
  item_ids     text[] not null default '{}',          -- refs, e.g. {word:w0031,grammar:g003}
  skill        text not null check (skill in ('reading', 'listening', 'writing', 'speaking', 'grammar')),
  correct      boolean not null,
  answer_given text,
  ms           integer check (ms is null or ms >= 0),
  created_at   timestamptz not null default now()
);
create index attempts_user_time_idx on public.attempts (user_id, created_at desc);

create table public.learner_summary (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  summary    text not null default '',
  run_id     uuid references public.generator_runs (id) on delete set null,
  updated_at timestamptz not null default now()
);

create table public.settings (
  user_id           uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  gemini_api_key    text,
  speech_model      text not null default 'gemini-2.5-flash',
  pc_keyboard       boolean not null default true,
  new_word_target   smallint check (new_word_target is null or new_word_target between 0 and 5),
  study_time        time,
  timezone          text not null default 'Europe/Madrid',
  prefs             jsonb not null default '{}'::jsonb,
  updated_at        timestamptz not null default now()
);

-- ── updated_at triggers ──────────────────────────────────────────────────────

create trigger words_updated_at before update on public.words
  for each row execute function public.set_updated_at();
create trigger grammar_points_updated_at before update on public.grammar_points
  for each row execute function public.set_updated_at();
create trigger item_progress_updated_at before update on public.item_progress
  for each row execute function public.set_updated_at();
create trigger lessons_updated_at before update on public.lessons
  for each row execute function public.set_updated_at();
create trigger learner_summary_updated_at before update on public.learner_summary
  for each row execute function public.set_updated_at();
create trigger settings_updated_at before update on public.settings
  for each row execute function public.set_updated_at();

-- ── Row Level Security ──────────────────────────────────────────────────────

alter table public.words           enable row level security;
alter table public.grammar_points  enable row level security;
alter table public.my_words        enable row level security;
alter table public.item_progress   enable row level security;
alter table public.generator_runs  enable row level security;
alter table public.lessons         enable row level security;
alter table public.attempts        enable row level security;
alter table public.learner_summary enable row level security;
alter table public.settings        enable row level security;

-- Reference data: read-only for signed-in users.
create policy "signed-in read" on public.words
  for select to authenticated using (true);
create policy "signed-in read" on public.grammar_points
  for select to authenticated using (true);

-- Learner tables the app writes: owner-only, all operations.
create policy "owner all" on public.my_words
  for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "owner all" on public.item_progress
  for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "owner all" on public.settings
  for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- Attempts: insert and read own; never edited from the app.
create policy "owner read" on public.attempts
  for select to authenticated using (user_id = (select auth.uid()));
create policy "owner insert" on public.attempts
  for insert to authenticated with check (user_id = (select auth.uid()));

-- Lessons: the generator writes them; the app reads them and updates status/timestamps.
create policy "owner read" on public.lessons
  for select to authenticated using (user_id = (select auth.uid()));
create policy "owner update" on public.lessons
  for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- Generator output: read-only for the owner.
create policy "owner read" on public.learner_summary
  for select to authenticated using (user_id = (select auth.uid()));
create policy "owner read" on public.generator_runs
  for select to authenticated using (user_id = (select auth.uid()));

-- ── Grants (explicit, so it works whether or not tables are auto-exposed) ────

-- Supabase grants every API role full access to new tables by default.
-- Start from nothing, then grant exactly what the app needs; RLS then limits rows.
revoke all on all tables in schema public from anon, authenticated;
-- Functions are executable by PUBLIC (which includes anon) unless revoked from PUBLIC too.
revoke execute on all functions in schema public from public, anon, authenticated;
-- Objects added by later migrations start locked as well; each migration grants what it needs.
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke execute on functions from anon, authenticated;
-- PUBLIC can run new functions by a database-wide default, which a per-schema rule cannot remove.
alter default privileges revoke execute on functions from public;

grant select on public.words, public.grammar_points to authenticated;
grant select, insert, update, delete on public.my_words, public.item_progress, public.settings to authenticated;
grant select, insert on public.attempts to authenticated;
grant select on public.lessons to authenticated;
grant update (status, started_at, completed_at) on public.lessons to authenticated;
grant select on public.learner_summary, public.generator_runs to authenticated;

grant all on all tables in schema public to service_role;
