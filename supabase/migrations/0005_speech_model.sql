-- Korean Daily Feed: new default Gemini speech model (build step 6, PLAN.md §18).
--
-- gemini-2.5-flash retires on 1 Dec 2026. The new default is
-- gemini-3.5-flash-lite. A row that still has the old default moves over; a
-- model the learner chose on purpose is left alone. The app does the same on
-- load (src/lib/settings/index.ts, LEGACY_DEFAULT_MODELS), so either one alone
-- is enough.
--
-- Idempotent: running it again changes nothing.
-- Same security model as 0001_init.sql: no new tables, columns, functions or
-- grants, so the owner-only RLS policies and grants on settings are unchanged.

alter table public.settings
  alter column speech_model set default 'gemini-3.5-flash-lite';

update public.settings
  set speech_model = 'gemini-3.5-flash-lite'
  where speech_model = 'gemini-2.5-flash';
