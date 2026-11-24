-- Korean Daily Feed: feedback after the first demo (PLAN.md §16).
--
-- - Two more item flags: 'challenging' ("this is hard for me") and
--   'not_needed' ("I don't need this word", from the More menu).
-- - Attempts record whether Help was used, which refs inside the exercise were
--   missed, and a small detail object for the nightly generator.
-- - feedback_notes: questions, problem reports and "not needed" notes typed in
--   the More menu. The app inserts and reads its own notes; the generator (service
--   role, bypasses RLS) marks them handled.
--
-- Same security model as 0001_init.sql: owner-only RLS, nothing for anon, and
-- explicit grants (0001 revoked default privileges, so new tables start locked).

-- ── Item flags ───────────────────────────────────────────────────────────────

alter table public.item_progress drop constraint item_progress_flag_check;
alter table public.item_progress add constraint item_progress_flag_check
  check (flag in ('known', 'too_easy', 'practise_more', 'challenging', 'not_needed'));

-- ── Attempts ─────────────────────────────────────────────────────────────────

alter table public.attempts
  add column helped      boolean not null default false,
  add column missed_refs text[]  not null default '{}',
  add column detail      jsonb
    check (detail is null or (jsonb_typeof(detail) = 'object' and octet_length(detail::text) <= 8000));

-- ── Feedback notes ───────────────────────────────────────────────────────────

create table public.feedback_notes (
  id          uuid primary key,                       -- made on the device, so offline re-sends are idempotent
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  lesson_id   text references public.lessons (id) on delete set null,
  exercise_id text,
  refs        text[] not null default '{}',
  kind        text not null check (kind in ('question', 'problem', 'not_needed', 'other')),
  text        text not null check (length(text) <= 1000),
  created_at  timestamptz not null default now(),
  handled_at  timestamptz,
  handled_by  uuid references public.generator_runs (id) on delete set null
);
create index feedback_notes_open_idx on public.feedback_notes (user_id, handled_at);

alter table public.feedback_notes enable row level security;

-- Insert and read own; never edited from the app (handled_* is the generator's).
create policy "owner read" on public.feedback_notes
  for select to authenticated using (user_id = (select auth.uid()));
create policy "owner insert" on public.feedback_notes
  for insert to authenticated with check (user_id = (select auth.uid()));

-- Column-level insert grant: the app can't pre-mark a note as handled.
grant select on public.feedback_notes to authenticated;
grant insert (id, user_id, lesson_id, exercise_id, refs, kind, text, created_at)
  on public.feedback_notes to authenticated;
grant all on public.feedback_notes to service_role;
