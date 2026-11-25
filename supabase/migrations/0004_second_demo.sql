-- Korean Daily Feed: feedback after the second demo (PLAN.md §17).
--
-- - Attempts record a half-right typed answer (small slips, fixed on retry).
-- - feedback_notes gain two kinds: 'skipped' (a speaking or listening exercise
--   skipped with "Can't speak now" / "Can't listen now") and 'unknown_word' (a
--   word marked with the highlighter and saved to practise).
-- - my_words gains the source 'lesson' (saved with the highlighter) and the
--   lesson it was saved from. The app inserts these rows with an id made on the
--   device (so offline re-sends are idempotent) and deletes them again when the
--   learner un-marks the word.
--
-- Same security model as 0001_init.sql: owner-only RLS, nothing for anon, and
-- explicit grants (0001 revoked default privileges, so new objects start locked).
-- No new tables: the existing policies and grants still cover every column.

-- ── Attempts ─────────────────────────────────────────────────────────────────

alter table public.attempts
  add column partial boolean not null default false;

-- ── Feedback notes ───────────────────────────────────────────────────────────

alter table public.feedback_notes drop constraint feedback_notes_kind_check;
alter table public.feedback_notes add constraint feedback_notes_kind_check
  check (kind in ('question', 'problem', 'not_needed', 'skipped', 'unknown_word', 'other'));

-- The column-level insert grant from 0003 doesn't change: no new columns.

-- ── My words ─────────────────────────────────────────────────────────────────

alter table public.my_words drop constraint my_words_source_check;
alter table public.my_words add constraint my_words_source_check
  check (source in ('duolingo', 'busuu', 'lesson', 'other'));

-- lessons.id is the lesson JSON id (text), so this is text too.
alter table public.my_words
  add column lesson_id text references public.lessons (id) on delete set null;

-- "owner all" on my_words (0001) already lets the owner select, insert, update
-- and delete only their own rows, and authenticated already has those table
-- grants. Restated here so this migration documents what the app relies on.
grant select, insert, update, delete on public.my_words to authenticated;
grant all on public.my_words to service_role;
