-- Words also carry their polite 요 form and the unit that introduces them.
alter table public.words add column polite_form text;
alter table public.words add column unit_id text;
create index words_unit_idx on public.words (unit_id);
