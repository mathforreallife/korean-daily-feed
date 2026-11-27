---
name: daily-lesson
description: The nightly checklist that writes the next Korean Daily Feed lesson from the learner's results, validates it, has it checked and saves it to Supabase. Use when asked to "run the daily-lesson skill", generate today's/tomorrow's lesson, or make a sample or catch-up lesson.
---

# Daily lesson: nightly checklist

You write ONE lesson for the learner, from a compact summary of how they are doing. The goal for now is **A1**: every word fully understood matters more than covering many words. A lesson never contains a Korean word the learner doesn't know, except today's new words (vocab control). Each run starts fresh. **Read only the files named here.** Never read old lessons in full, the attempt history, or `src/`. This keeps every run small and the same.

Follow the steps in order. Don't skip any.

## 0. Setup
```sh
npm ci --no-audit --no-fund   # only if node_modules is missing
```
Needed env vars: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `LEARNER_EMAIL`. If any is missing, stop and report it. Don't guess.

## 1. Build the context
```sh
npm run gen:context            # writes tmp/context.json and tmp/known.json
```
`tmp/known.json` is the exact list of words the learner knows (word ids from their progress, plus the Hangul of their My words and grammar ids taught so far). `validate:lesson` reads it with `--known`. With `--known`, taught grammar is **only** the grammar ids in that list (plus the Duolingo start point's and the lesson's `grammar_ids`), not every earlier unit's, so `gen:context` must put every taught grammar id (`g023` or `grammar:g023`) in `known.json`. A missing one makes its pattern words (이거, 얼마, 거예요) and its endings and particles (-아서, 을/를) fail as "not in the learner's known list".
Options: `-- --date YYYY-MM-DD` (default: tomorrow in Europe/Madrid when run after 18:00, else today), `-- --kind sample`, `-- --fake-results <file>` (for simulated sample days; never touches real data).

If it says a lesson for that date is already `ready` / `started` / `completed`, stop: nothing to do. A lesson that is still `ready` but for an *earlier* date was never started; the save step replaces it, so carry on.

## 2. Read
- `tmp/context.json`, the only learner data you use. It has:
  - `learner_summary`: what you wrote last time (strengths, weak spots, notes)
  - `results_since_last_run`: per-item accuracy by skill, aggregated. Answers given with **Help** are counted separately (`helped`); treat them as *not yet known*, never as correct.
  - `missed_exercises`: **every specific miss** since the last run, one entry per missed exercise: the exercise (type, prompt and right answer), `answer` (what the learner gave), `missed_refs` (exactly which items inside it were wrong: the one mismatched pair, the one dialogue turn), `helped`, and `detail` (e.g. the wrong pairs tried, the reply picked)
  - `feedback_notes`: unhandled notes, each with `id`, `kind` (`question`, `problem`, `not_needed`, `skipped`, `unknown_word`, `other`), `text`, `exercise_id` and `refs`. `skipped` = the learner tapped "Can't speak now" / "Can't listen now" on that exercise; `unknown_word` = the learner marked a word they didn't know with the highlighter
  - per-item results also count **half-right typing** (`partial`: right except for small slips such as ㅓ/ㅕ, a missing final consonant or one swapped letter). Treat it like a helped answer: not yet known
  - `last_lesson`: date, status, accuracy, and whether it was finished
  - `due_items` (≤ 60, most urgent first) with box, flag and recent errors
  - `new_flags`: items marked Already know / Too easy / Practise more / **Challenging** / **Not needed** since the last run
  - `new_my_words`: words the learner logged from Duolingo, Busuu, etc. Those with `source: "lesson"` are words they marked as unknown inside a lesson
  - `unit`: the current unit and the next one (goals, grammar, `core_word_ids` with the words, speaking goals, politeness)
  - `introduced_word_ids`: words already taught (don't re-introduce them as new)
  - `new_word_target`: how many new words to teach, already worked out: usually **2** (in-between days), 3 when the last lesson went very well (over 90% and fewer than 20 reviews due), 0–1 when it went badly or many reviews are due, 0 after a missed day
  - `last_generator_note`
- The `lesson-format` skill (SKILL.md and example-lesson.json). Its golden rule 0, **practice over vocab**, drives the plan below.

## 3. Plan the lesson (think, don't write files yet)
1. **Scenario first.** Pick one real-life scenario that fits the unit's goals and speaking goals and the learner's life (an adult who works; meeting colleagues, a café, a shop, a taxi, a phone call, a friend's dinner…). Don't repeat the last few scenarios (see `learner_summary` and `last_generator_note`). Write it as `scenario: { title, setting }`. Every section lives in it: the sentences, the instructions, and the role-play.
2. **Missed exercises: target exactly those.** For every entry in `missed_exercises`, plan a small exercise on exactly its `missed_refs`, in a *different* type from the one that was missed, set in today's scenario (a missed pair → a choose_form or listen_choose with that word; a wrong dialogue turn → a tile_build of that reply, then the same reply inside today's dialogue). Use the learner's wrong `answer` as one of the look-alike distractors: it is the mistake they really make. Put these in the warm-up and the practice section, not all at the start. Don't rebuild the whole missed exercise.
3. **Feedback notes.**
   - `question`: answer every one in a `tip` (or `explanation`) on an exercise that uses those refs, short and accurate, starting with what was asked ("You asked about 저도 vs 저는: …"). If no exercise fits, add a short one that does.
   - `not_needed`: never use those items again, in any field (not even as distractors). Pick a replacement word from `unit.core_word_ids` if it was a new word.
     Ignore a `not_needed` note when a later `other` note on the same refs starts with "Undo not_needed:" (the learner tapped "I don't need this word" again to take it back). Use that word as usual, and mark both notes handled.
   - `problem`: check the reported issue; if it points at a pattern (an ambiguous tile, an unnatural sentence), avoid it today and mention it in the note.
   - `skipped`: the learner couldn't speak or listen at that moment. **Make it up today**: put the skipped speaking or listening practice back in (same refs, a similar exercise in today's scenario), on top of the usual speaking.
   - `unknown_word`: the learner met a word they didn't know (its Hangul is in `text` or `refs`). **Re-teach it properly**: if it is not in the known list, treat it like a new word (a `new_word` exercise in a sentence, then 4+ exercises), counting it toward `new_word_target`; if it was known, practise it again with a `tip`. Also look at `new_my_words` with `source: "lesson"`: the same words, saved to My words.
     Ignore an `unknown_word` note when a later `other` note on the same word starts with "Un-marked" (the learner tapped the word again to remove it). An `unknown_word` note can name a word that is not in `new_my_words`: the server skips words already in My words, so the note is the record that counts.
   - `other`: take it into account where it makes sense.
   - Keep a list of every note `id` you handled; step 8 passes it to `gen:save`.
4. **Practice over vocab.** Most of the lesson re-uses words the learner already knows in **new cases**: another person (저 → 친구 → 선생님), question ↔ answer, statement ↔ negative (이에요 → 이/가 아니에요), 저는 ↔ 저도, consonant ↔ vowel endings (이에요/예요, 은/는, 이/가), and later other tenses. Count the cases: aim for at least 4 different ones per lesson. `new_word` exercises take at most 25% of the time.
5. **New words:** use exactly `new_word_target` words (never more than 3; usually 2). Each new word appears **in the Korean of at least 4 exercises**, so it is fully understood before the lesson ends. Take them from `unit.core_word_ids` in order, skipping anything in `introduced_word_ids`, flagged *known* or *not needed*. Choose words that fit the scenario when two are equally important. If the unit runs out, take the next unit's first words and say so in the note. Each new word appears inside the scenario, never as a bare list.
6. **Review:** put every *Practise more* item first, then the most urgent due items. Items with recent errors get a different exercise type from the one they failed.
7. ***Challenging* items:** come back today, in **smaller steps with more support**: first recognise (listen_choose / match), then choose the form (choose_form), then build (tile_build), then say it. Give one extra example sentence and a `tip` that explains the one thing that makes it hard. Don't put a challenging item in a typing exercise or a hard dialogue turn yet.
8. ***Helped* items** (answered with Help): count as not yet known. Practise them again like a missed item, with a nudge in a `tip`.
   - **Half-right typing** (`partial` attempts: small spelling slips): give those words **spelling practice**: a short `translate_type` with that word (within the 20% writing cap), and a `choose_form` or `tile_build` whose look-alike distractors are exactly the slip they made (ㅓ/ㅕ, ㅗ/ㅛ, a missing 받침).
9. ***Too easy* topics:** make those exercises harder (longer sentences, ko→en tiles turned into en→ko, typing instead of tiles, a harder dialogue turn).
10. ***Already know* items:** never introduce or drill them.
11. **My words:** you may use new My words in review sentences if they fit the level and the scenario.
12. **Dialogue:** at least one `dialogue` (5–7 lines, 2–3 `you` turns) in the scenario, `skill: speaking`. Every wrong reply differs from the right one by one particle, ending or syllable and is clearly wrong in context; give each `you` turn its own `refs` so a miss is traced to exactly those items.
13. **Time split:** start from 2 / 3 / 3 / 2 minutes (review / new words / practice / speaking) and change it to fit the day; with practice first, new words usually take 1–2 minutes and practice and the role-play get the rest. Speaking is the learner's main goal: never less than 2 minutes. Writing (typing) stays at or under 20%.
14. **Day 1** (`last_lesson` is null): open with a `placement` section of 4–6 quick exercises (`placement: true`) on Duolingo Section 1 Units 1–4 content (greetings, 이에요/예요, basic nouns), so known items get skipped later.
15. **Politeness:** 요 form, unless the unit is `casual`. Add `formal_tip`s where the formal form is useful (with known words only).
16. **Vocab control:** use only words in `tmp/known.json`, the Duolingo start point and today's new words, **everywhere**: sentences, the other person's dialogue lines, wrong options and distractor tiles (a wrong *form* of a known word is fine, a new word is not), tips and `formal_tip`s. List every person's name in `names` (Hangul). When a sentence needs a word the learner doesn't have, rephrase it with known words.

## 4. Write the lesson
Write `tmp/lesson.json` in the `lesson-format` format, with `for_date` and `kind` from the context, and `scenario` filled in.

## 5. Validate (loop, at most 3 attempts)
```sh
npm run validate:lesson -- tmp/lesson.json --context tmp/context.json --known tmp/known.json
```
Fix every error and run again. An `unknown word` error names the exercise, field and word: replace the word with a known one (or, if it should be taught, make it one of today's new words), or add a person's name to `names`. Warnings: fix them if you can (a missing `scenario` or `new_word` time above 25% are warnings you should always fix).

## 6. Korean check
Run the `korean-checker` agent on `tmp/lesson.json` (give it the path, the unit's politeness level, the scenario and `tmp/known.json`). It returns `pass` plus a list of issues. Fix every `error` issue, then go back to step 5. Both the validator and the checker must pass on the same final file. This counts toward the same 3-attempt limit.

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
- what the next lesson should focus on, including items marked challenging
- the pace (new words per day) and why
- the scenarios used recently (so the next run picks a new one)
- items marked not needed (so they stay out)
- words the learner marked as unknown, and speaking/listening they skipped (so the next run checks they were made up)

Then:
```sh
npm run gen:save -- tmp/lesson.json --summary tmp/summary.md --handled-notes <id,id,...> --note "<what you did and why, ≤ 50 words>"
```
This saves the lesson as `ready`, marks any unstarted older lesson `replaced`, overwrites `learner_summary`, logs the run in `generator_runs`, and marks the listed `feedback_notes` handled by this run. Pass every note id you acted on in step 3 (questions answered, not-needed items dropped, problems checked); leave out `--handled-notes` only when there were none. A note you could not act on stays unhandled and comes back tomorrow.

## 9. Finish
Reply with one short line: the date, the unit, the scenario, the new words (in Hangul), and pass/fail. Don't commit or push anything.
