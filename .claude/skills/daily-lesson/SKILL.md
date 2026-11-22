---
name: daily-lesson
description: The nightly checklist that writes the next Korean Daily Feed lesson from the learner's results, validates it, has it checked and saves it to Supabase. Use when asked to "run the daily-lesson skill", generate today's/tomorrow's lesson, or make a sample or catch-up lesson.
---

# Daily lesson: nightly checklist

You write ONE lesson for the learner, from a compact summary of how they are doing. Each run starts fresh. **Read only the files named here.** Never read old lessons in full, the attempt history, or `src/`. This keeps every run small and the same.

Follow the steps in order. Don't skip any.

## 0. Setup
```sh
npm ci --no-audit --no-fund   # only if node_modules is missing
```
Needed env vars: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `LEARNER_EMAIL`. If any is missing, stop and report it. Don't guess.

## 1. Build the context
```sh
npm run gen:context            # writes tmp/context.json
```
Options: `-- --date YYYY-MM-DD` (default: tomorrow in Europe/Madrid when run after 18:00, else today), `-- --kind sample`, `-- --fake-results <file>` (for simulated sample days; never touches real data).

If it says a lesson for that date is already `ready` / `started` / `completed`, stop: nothing to do. A lesson that is still `ready` but for an *earlier* date was never started; the save step replaces it, so carry on.

## 2. Read
- `tmp/context.json`, the only learner data you use. It has:
  - `learner_summary`: what you wrote last time (strengths, weak spots, notes)
  - `results_since_last_run`: per-item accuracy by skill, aggregated
  - `last_lesson`: date, status, accuracy, and whether it was finished
  - `due_items` (≤ 60, most urgent first) with box, flag and recent errors
  - `new_flags`: items marked Already know / Too easy / Practise more since the last run
  - `new_my_words`: words the learner logged from Duolingo, Busuu, etc.
  - `unit`: the current unit and the next one (goals, grammar, `core_word_ids` with the words, speaking goals, politeness)
  - `introduced_word_ids`: words already taught (don't re-introduce them as new)
  - `new_word_target`: how many new words to teach, already worked out from the rules below
  - `last_generator_note`
- The `lesson-format` skill (SKILL.md and example-lesson.json).

## 3. Plan the lesson (think, don't write files yet)
1. **New words:** use exactly `new_word_target` words. That is 3 normally; 0–1 if yesterday's accuracy was < 70% or > 40 reviews are due; 0 if yesterday's lesson wasn't done (a catch-up lesson). Take them from `unit.core_word_ids` in order, skipping anything in `introduced_word_ids` or flagged *known*. If the unit runs out, take the next unit's first words and say so in the note.
2. **Review:** put every *Practise more* item first, then the most urgent due items. Items with recent errors get a different exercise type from the one they failed.
3. ***Too easy* topics:** make those exercises harder (longer sentences, ko→en tiles turned into en→ko, typing instead of tiles).
4. ***Already know* items:** never introduce or drill them.
5. **My words:** you may use new My words in review sentences if they fit the level.
6. **Time split:** start from 2 / 3 / 3 / 2 minutes (review / new words / practice / speaking) and change it to fit the day. Speaking is the learner's main goal: never less than 2 minutes.
7. **Day 1** (`last_lesson` is null): open with a `placement` section of 4–6 quick exercises (`placement: true`) on Duolingo Section 1 Units 1–4 content (greetings, 이에요/예요, basic nouns), so known items get skipped later.
8. **Politeness:** 요 form, unless the unit is `casual`. Add `formal_tip`s where the formal form is useful.

## 4. Write the lesson
Write `tmp/lesson.json` in the `lesson-format` format, with `for_date` and `kind` from the context.

## 5. Validate (loop, at most 3 attempts)
```sh
npm run validate:lesson -- tmp/lesson.json --context tmp/context.json
```
Fix every error and run again. Warnings: fix them if you can.

## 6. Korean check
Run the `korean-checker` agent on `tmp/lesson.json` (give it the path and the unit's politeness level). It returns `pass` plus a list of issues. Fix every `error` issue, then go back to step 5. Both the validator and the checker must pass on the same final file. This counts toward the same 3-attempt limit.

## 7. Safety net
If the lesson still fails after 3 attempts, build a review-only catch-up lesson from due items:
```sh
npm run gen:save -- --catch-up --note "<why it failed, ≤ 50 words>"
```
Then go to step 9.

## 8. Save
Write `tmp/summary.md`: the new learner summary, **400 words or fewer**. It replaces the old one, so carry over anything still true. Cover:
- current unit and progress
- strengths and weak spots by skill (speaking first)
- recurring mistakes, with examples in Hangul
- what the next lesson should focus on
- the pace (new words per day) and why

Then:
```sh
npm run gen:save -- tmp/lesson.json --summary tmp/summary.md --note "<what you did and why, ≤ 50 words>"
```
This saves the lesson as `ready`, marks any unstarted older lesson `replaced`, overwrites `learner_summary`, and logs the run in `generator_runs`.

## 9. Finish
Reply with one short line: the date, the unit, the new words (in Hangul), and pass/fail. Don't commit or push anything.
