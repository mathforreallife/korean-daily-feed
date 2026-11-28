# Korean Daily Feed: full plan

## 1. The idea in one paragraph
This is a personal web app that gives Amos a daily 10-minute Korean lesson, built around her and changing as he learns. A Claude Code scheduled task writes the next lesson every night. It reads how he did in earlier lessons and what he marked as known, too easy or needing more practice. It follows its own tutor-style curriculum, which is guided by published Korean courses but never copies them. The app syncs between her iPhone (Safari) and her PC. It costs nothing to run.

## 2. The learner
- He is the only user.
- Goal: read, write and speak Korean well, **especially speak**.
- Starting point: Duolingo Section 1 finished up to Unit 4. He can read Hangul pretty well.
- He wants an **intensive** course that **doesn't overwhelm her**: a little new vocabulary every day, practised until he gets it.
- He also uses Duolingo and Busuu herself, and logs new words from them in the app (see "My words").

## 3. Decisions so far (latest version of each)
| Topic | Decision |
|---|---|
| Original idea (bot completes Duolingo/Busuu, watches ads for energy, scrapes exercises) | **Dropped.** It breaks those apps' terms, and the ad-watching would be ad fraud. The app writes its own exercises instead. |
| Other courses | Researched at the start and used **only as guides to topic order and level**: Duolingo's unit outline, the King Sejong Institute / Korean Standard Curriculum, Talk To Me In Korean levels, TOPIK levels, and university course level descriptions. Nothing is copied. |
| New words per day | 3, chosen by importance and frequency. Fewer when reviews are piling up or accuracy is low (see §8). |
| Vocab balance | A lesson is never only new vocab. A separate vocab-practice session is welcome. Flashcards are fine. |
| Lesson length and split | 10 minutes. Default: 2 min review, 3 min new words in sentences, 3 min tiles/translation, 2 min speaking. The split changes daily to fit the content. |
| Writing | Typing with a Korean keyboard, **no more than 1/5 of a lesson**. Drawing Hangul was dropped. |
| Exercise style | Mostly not hands-free: Duolingo-style tile sentence building and translation. **Wrong tiles are look-alikes** (e.g. 가요 / 가세요 / 가서), unlike Duolingo where the words are very different. Some hands-free exercises (listen and repeat). |
| Politeness | Main form: everyday polite 요 form, with casual 반말 added later. The formal form shows as a side tip: "Formal way: …". |
| Feedback | Every item has three buttons: **Already know**, **Too easy**, **Practise more next time**. |
| Extras | Hangul chart (every letter, not combinations), flashcards, vocab review, "My words". |
| Platform | Web app. Safari on iPhone with a Korean keyboard. An on-screen Korean keyboard on PC. |
| Sync | Yes, through Supabase (free tier). |
| AI cost | No paid API keys. Claude Code (on her Claude plan) writes the lessons. Speech uses Safari speech recognition first and a free Gemini key as the fallback. |
| Daily content | A new lesson is generated every day by a Claude Code scheduled task. Each run starts fresh with a fixed checklist, so context never stacks up. |
| Romanization | Off by default because he reads Hangul. A toggle is available in Settings. |
| Go-live | He reviews a sample of lessons before the scheduled task is switched on. |

## 4. Tech stack
- **Front end:** React, Vite and TypeScript. Plain CSS or CSS modules, with no heavy UI kit. Use hash routing (`#/lesson`).
- **Data and sync:** Supabase (Postgres, Auth, Row Level Security) through `@supabase/supabase-js`.
- **Login:** email and password, with a persistent session. A magic link is a poor fit because an iPhone home-screen web app keeps its own session, separate from Safari.
- **Speech output:** the browser's `speechSynthesis` with a `ko-KR` voice. iOS ships one; pick a `ko` voice by `lang`.
- **Speech input:**
  1. `webkitSpeechRecognition` / `SpeechRecognition` with `lang = 'ko-KR'`.
  2. Fallback: record with `MediaRecorder` (Safari produces `audio/mp4`), then send it to the Gemini API on the free tier with a prompt to transcribe the Korean exactly.
  - The model name is a setting. Check Google's current free-tier terms: free-tier data may be used to improve Google's products.
- **Korean input on PC:** an on-screen 2-beolsik keyboard plus physical-key mapping, with a Hangul composer (your own small module, or a light library such as `es-hangul`; keep dependencies small).
- **Tests:** Vitest for the logic. Playwright for the UI with **WebKit (iPhone profile)** and Chromium (desktop).
- **Lesson tooling:** Node scripts in `scripts/` for building the generator context, validating a lesson (JSON Schema plus rule checks) and saving it.
- **Deploy:** run `npm run build` and upload `dist/`, using the CLI/API or a manual upload.

## 5. Safari / iPhone rules
- Audio playback and the microphone start **only inside a tap handler**. Speak a short silent or real utterance on the first tap to unlock audio.
- Call `speechSynthesis.cancel()` before each new utterance. Voices may load late, so listen for `voiceschanged`.
- Speech recognition:
  - Handle `not-allowed`, `no-speech`, `network` and `aborted` with friendly messages and a "Try again" button.
  - After 2 failures in a row, offer the Gemini fallback.
  - If nothing works, offer "Skip, I said it", which is self-graded.
- Korean keyboard input (IME):
  - Never grade while composing. Wait for `compositionend` and ignore `input` events where `isComposing` is true.
  - Normalise to NFC before comparing.
- Inputs use a font size of at least 16px, so Safari doesn't zoom in.
- Use `100dvh` and safe-area insets. Tap targets are at least 44px.
- Supporting "Add to Home Screen" is a nice-to-have: a manifest and icons.
- Offline tolerance:
  - Cache today's lesson and the due review items locally (IndexedDB).
  - Queue attempts and flags, and sync them when back online.

## 6. PC keyboard
- If the device has no touch and a fine pointer (`(pointer: fine)` and `(hover: hover)`), show the on-screen Korean keyboard under any Korean text field. Also map the physical QWERTY keys to 2-beolsik jamo, and include a toggle to turn the mapping off.
- Shift gives ㅃ ㅉ ㄸ ㄲ ㅆ ㅒ ㅖ.
- The composer handles:
  - initial + medial + final consonants
  - compound vowels (ㅘ ㅙ ㅚ ㅝ ㅞ ㅟ ㅢ)
  - compound finals (ㄳ ㄵ ㄶ ㄺ ㄻ ㄼ ㄽ ㄾ ㄿ ㅀ ㅄ)
  - moving a final consonant to the next syllable when a vowel follows (각 + ㅏ → 가가)
  - backspace one jamo at a time
- Unit tests cover all of the above.

## 7. Content and curriculum
### 7.1 Sources (guides only, never copied)
- Duolingo Korean unit outline: Section 1 = intro, Hangul first; Sections 2–3 = A1; Section 4 = A2.
- King Sejong Institute levels / the Korean Standard Curriculum by the National Institute of Korean Language (NIKL), which map to TOPIK 1–4.
- Talk To Me In Korean Core Grammar levels 1–10 (grammar order).
- University course level descriptions (Sogang, Yonsei, SNU): topic lists per level.
- TOPIK I vocabulary level lists and the KRDict word grades (초급 / 중급 / 고급).
- **Korean Learners' Dictionary (한국어기초사전, KRDict) Open API:** free key, words with English translations and difficulty grades. Use it for the word bank, glosses and checking meanings.

The curriculum-planner writes `docs/curriculum-sources.md`, listing what was used and for what.

### 7.2 Course map (`data/curriculum.json`)
- An ordered list of units. Each unit has:
  - `id`, `title`, `goals` ("can order a drink politely")
  - `grammar_ids`
  - `core_word_ids` (most important first)
  - `speaking_goals`
  - `politeness` (polite / casual / formal tip)
  - `prereqs`
- Tutor-style spine: greetings and self-introduction → 이에요/예요 and 은/는 → numbers (both systems) → 있어요/없어요 → present-tense 요 verbs and adjectives → object 을/를 → place 에/에서 → past tense → want (-고 싶어요) → future (-(으)ㄹ 거예요) → negation (안, 못) → connecting (-고, -아서/어서) → requests (-아/어 주세요) → casual 반말 → and onward.
- Start just after Duolingo Section 1 Unit 4. Day 1 includes a short placement check of Section 1 content and skips what he already knows.

### 7.3 Other data
- `data/grammar.json`: id, pattern, meaning, form rules, example (original), politeness notes and common mistakes. Common mistakes feed the look-alike distractors.
- `data/words.json` (seed, also loaded into Supabase): id, hangul, english, part of speech, KRDict grade, importance rank, topic tags and an original example sentence.
- `data/hangul.json`: all 40 letters, with name, sound and type, each tappable to hear:
  - 14 basic consonants
  - 5 double consonants
  - 10 basic vowels
  - 11 compound vowels

## 8. Learning logic
- **Review scheduling (Leitner style):**
  - Boxes 0–6 with intervals of 0, 1, 2, 4, 7, 14 and 30 days.
  - A wrong answer sends the item to box 1.
  - "Mastered" means box 6, or correct on 3 separate days in at least 2 skills (e.g. tiles plus speaking).
- **"Until I get it":** a new word stays in daily review until it's mastered.
- **Flags:**
  - "Already know": mark it mastered and never introduce it again.
  - "Too easy": move it up 2 boxes and note the topic so the generator raises the difficulty there.
  - "Practise more next time": move it to box 1 and give it top priority in the next lesson and in vocab review.
- **Number of new words:**
  - Target 3.
  - 0-1 if yesterday's accuracy was under 70% or more than 40 reviews are due.
  - 3 if accuracy was over 90% and fewer than 20 reviews are due.
  - 0 if yesterday's lesson wasn't done (the next lesson is a review-heavy catch-up).
- **Importance first:** new words come from the current unit's `core_word_ids` in rank order, then from high-frequency beginner words that fit the unit.
- **Each new word appears at least 3 times in its first lesson**, in different skills (e.g. intro in a sentence, tiles, listening or speaking).
- **Missed days:** lessons don't pile up. If the latest lesson wasn't started, the generator replaces it.
- **"My words":** words he logs (from Duolingo, Busuu, anywhere) are de-duplicated against the word bank and her progress. New ones enter the review queue, and the generator may use them in sentences.

## 9. Exercise types (exact format: `lesson-format` skill)
| Type | Skill | Hands-free | Notes |
|---|---|---|---|
| `new_word` | reading/listening | no | Word card inside a sentence, with audio and an optional tip. Never a bare list. |
| `listen_choose` | listening | no | Hear Korean, pick the meaning. Distractors are similar-sounding. |
| `tile_build` | reading | no | Build the Korean from tiles (EN→KO) or the English from tiles (KO→EN). Look-alike distractors, exactly one valid answer. |
| `choose_form` | reading/grammar | no | Pick the right ending or particle among look-alikes (예요/이에요, 은/는, 을/를). |
| `match_pairs` | reading | no | 4–5 Korean ↔ English pairs. |
| `translate_type` | writing | no | Type Korean. Counts toward the 1/5 writing limit. |
| `speak_repeat` | speaking | yes | Hear it, then say it. Graded by speech recognition. |
| `speak_respond` | speaking | no | Answer a question or prompt aloud using today's words. |
| `listen_repeat_chain` | listening/speaking | yes | A short hands-free run of hear → repeat → hear the answer. |

Grading:
- Typed answers: normalise with NFC, trim and ignore final punctuation. A spacing-only difference counts as correct, with a gentle note.
- Speech: compare at jamo level (decompose syllables) after normalising. Similarity of 0.8 or more is a pass. Show a diff that highlights mismatched syllables.

## 10. App screens
1. **Home:** today's lesson (start or continue), due-review count, streak, and buttons for Vocab review and Flashcards.
2. **Lesson player:** one exercise at a time, with a progress bar, "Formal way:" tips and the three flag buttons on every item. Every attempt is saved.
3. **Vocab review:** a session built on the device from due and "Practise more" items, with a choice of 5 or 10 minutes. No generation needed.
4. **Flashcards:** KO→EN, EN→KO and audio→meaning, filtered by unit, "My words" or flagged items.
5. **Hangul chart:** all 40 letters, tap to hear.
6. **My words:** add a word (Hangul and meaning, optional source: Duolingo/Busuu/other). Duplicates are detected.
7. **Progress:** words learning and mastered, accuracy by skill, speaking accuracy, current unit.
8. **Settings:** Gemini key (stored in her Supabase settings row and protected by RLS), speech model name, romanization toggle, PC keyboard toggle, new-word target override and log out.

## 11. Data (Supabase)
All tables have `user_id` and RLS set to owner-only. Migrations live in `supabase/migrations/`.
- `words`: the word bank (seeded from `data/words.json`).
- `grammar_points`: seeded from `data/grammar.json`.
- `my_words`: user-logged words. Unique on (user_id, hangul).
- `item_progress`:
  - item_type (word/grammar/jamo) and item_id
  - box, due_date
  - correct and wrong counts
  - days_correct, skills_correct
  - last_seen
  - flag (known / too_easy / practise_more / null), flag_at
- `lessons`:
  - id, for_date, kind (daily / catch_up / sample)
  - unit_id, json
  - status (draft / checked / ready / started / completed / replaced)
  - created_by (generator run id)
- `attempts`: lesson_id, exercise_id, item_ids, skill, correct, answer_given, ms, created_at.
- `learner_summary`: one row, overwritten by each generator run (see §12).
- `generator_runs`: id, ran_at, status, lesson_id, note (50 words or fewer).
- `settings`: one row (gemini key, preferences).

The browser uses the anon key and her login. The generator uses the service-role key from the scheduled task's environment, and never ships it to the browser.

## 12. Daily automation (no stacking context)
- **What:** a Claude Code scheduled task in the cloud, on her Claude plan, running on the GitHub repo. Its prompt is short: "Run the daily-lesson skill."
- **When:** 03:00 Europe/Madrid by default, so the lesson is ready in the morning. he hasn't given a study time yet; ask her at the go-live step.
- **Secrets:** `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` in the task's environment. Network access must allow the Supabase domain.
- **How context stays small:**
  - `npm run gen:context` writes one compact `tmp/context.json`:
    - the learner summary
    - per-item results since the last run (aggregated, not raw logs)
    - due items (60 at most)
    - new flags
    - new "My words"
    - the current and next curriculum unit slice
    - the latest generator note
  - The generator reads **only** that file plus the two skills. It never reads old lessons in full or the whole attempt history.
  - At the end, it **overwrites** `learner_summary` (400 words or fewer) and writes a note of 50 words or fewer to `generator_runs`.
- **Checklist:** see the `daily-lesson` skill.
- **Safety net:** if a lesson fails validation 3 times, save a review-only catch-up lesson built from due items, and log the failure.
- **Sample first:** the task is switched on only after he approves the sample lessons (step 10).

## 13. Build steps (stop for her OK at each ✅ checkpoint)
1. [x] **Scaffold:** Vite + React + TS, linting, Vitest, Playwright (WebKit iPhone and Chromium desktop), folder structure, `.env.example`, `.gitignore` (no keys). ✅ Runs locally.
2. [x] **Supabase:** guide her through creating the free project. Then migrations, RLS, email+password login and the env setup. ✅ He can log in on iPhone Safari and on PC.
3. [x] **Curriculum and data** (`curriculum-planner` agent):
   - research the sources in §7.1
   - write `curriculum.json`, `grammar.json`, `words.json` (needs her free KRDict key) and `hangul.json`
   - write `docs/curriculum-sources.md`
   - seed the database
   - ✅ He approves the course outline (unit titles and goals).
4. [x] **Core logic and tests:** Hangul composer, normaliser, grader, jamo similarity, review scheduler, lesson JSON Schema and rule validator (`npm run validate:lesson`).
5. [x] **Lesson player:** all exercise types, flag buttons, tips, saving attempts, offline queue. `app-tester` checks it. ✅ He plays a hand-made demo lesson on her iPhone.
6. **Audio and speech:** TTS, Safari recognition, Gemini fallback, Settings page. `app-tester` checks it.
7. [x] **Korean input:** IME-safe inputs on iPhone, and the on-screen keyboard plus key mapping on PC. `app-tester` checks it.
8. **Extra screens:** Home (with "Daily Duolingo" and the check-in, §19), Vocab review, Flashcards, Hangul chart, My words, Progress. `app-tester` checks them.
9. **Generator pipeline:** `gen:context` (including `duolingo_recent` and recent patterns, §19), `validate:lesson` and `gen:save` scripts, plus the `daily-lesson` skill. Do a local dry run.
10. **Sample lessons:** generate Day 1 (with the placement check) and a simulated Day 2–3 (using made-up results), each passing the validator and `korean-checker`. ✅ He reviews the samples and plays Day 1. Fix anything he flags.
11. **Go live:**
    - deploy
    - ask what time he studies
    - create the scheduled task
    - watch the first live run
    - ✅ The first automatic lesson is ready on her phone.
12. **After one week:** check accuracy, the word pace and the 1/5 writing share, and tune the rules with her.

## 14. Agents and skills
- `.claude/agents/curriculum-planner.md`: builds and updates the course map and word bank.
- `.claude/agents/korean-checker.md`: checks every lesson's Korean and answer logic before it's saved.
- `.claude/agents/app-tester.md`: tests screens and exercises in WebKit (iPhone) and Chromium (PC).
- `.claude/skills/daily-lesson/SKILL.md`: the nightly checklist.
- `.claude/skills/lesson-format/SKILL.md`: the lesson JSON format, rules and an example.

## 15. Out of scope (for now)
- Automating, logging into or scraping Duolingo, Busuu or any other app. Ad watching.
- Other languages, other users, payments.
- Handwriting recognition (replaced by typing).

## 16. Changes after the first demo (2026-11-23)
These come from the learner's feedback after playing the demo lesson. They override earlier sections where they differ.
- **Practice over vocab.** Every lesson is built around a real-life **scenario** (`lesson.scenario`): ordering at a café, meeting a colleague, asking directions… Most of the time goes to using known words in new situations, tenses, persons and particles. New words stay at 3 or fewer and get only a small share of the time. A new exercise type, **`dialogue`**, is a short role-play: the learner picks their reply among look-alikes (exactly one correct), hears it, and says it.
- **A fourth feedback button: "Challenging".** It means "this is hard for me", unlike "Practise more next time", which means "give me more reps". The item comes back tomorrow, and the generator breaks it into smaller steps with more support.
- **Help button** on every exercise. The first tap gives a hint; the second shows the answer. An answer given with help counts as "not yet known": the box doesn't go up and the item is due tomorrow. Attempts store `helped`.
- **"More" in the feedback bar.**
  - *What does this mean?*: a word-by-word breakdown from the word bank, plus grammar notes.
  - *I don't need this word*: flag `not_needed`; it is skipped for the rest of the lesson, and the generator stops using it.
  - *Ask a question*: a typed note; the next lesson answers it in a tip.
  - *Report a problem* with the exercise.
  - *Play slower.*
  - Notes are stored in `feedback_notes`, and the generator marks them handled.
- **Review only what was missed.**
  - At the end of a lesson, the player repeats only the specific missed parts. For example, a mismatched pair becomes a small focused exercise, instead of repeating the whole match exercise.
  - Each night, `gen:context` lists every specific missed exercise (the exercise, what was answered and which refs were missed), and the next lesson works on exactly those.
- **Voice.** The app picks the best Korean voice available (enhanced, premium or natural first). Settings has a voice picker with a preview and a speed slider, plus how-to notes for installing a better voice on iPhone and Windows.
- **Animations.** Transitions between exercises, feedback for right and wrong answers, tile movement and a celebration at the end. All are turned off under `prefers-reduced-motion`.
- **PC keyboard** (step 7, built now): an on-screen 2-beolsik keyboard under Korean text fields on devices with a mouse and no touch, plus mapping of the physical keyboard.
- **Romanization.** None at all, and no toggle (CLAUDE.md wins over §3).
- **New words on in-between days.** 2 (confirmed by the learner on 2026-11-24).

## 17. Changes after the second demo (2026-11-24)
From the learner's feedback on the second demo. These override earlier sections where they differ.
- **Goal for now: A1.** The course aims at CEFR A1 (about TOPIK I level 1) first. Each unit lists A1 can-do goals. Anything beyond A1 is marked `"level": "A2"` and comes after the A1 units. Understanding every word fully matters more than covering many words.
- **No unknown words in sentences (vocab control).** Every Korean word in a lesson must be either a word the learner has already met (a word from an earlier unit, from the Duolingo start point, or from the learner's progress) or one of today's new words. Proper names are listed in `lesson.names`. Grammar endings and particles are fine once their grammar point has been taught. `npm run validate:lesson` errors on any other word. In the nightly run, `gen:context` passes the exact known-word list (`--known`). Each new word is used in at least 4 exercises, so it is fully understood before the lesson ends.
- **Mark a word you don't know.** A highlighter button (quick access, next to Help) turns on word marking. In that mode every Korean word on screen can be tapped. Tapping shows its meaning, a play button and "Save to practise". Saved words go into My words (`source: 'lesson'`), get a `practise_more` flag when they are in the word bank, and come back in the end-of-lesson review and in the next lessons. Tapping a saved word again removes it.
- **Skip speaking or listening for now** (like Duolingo).
  - Speaking exercises show "Can't speak now" and listening exercises show "Can't listen now". Tapping it skips the exercise with no penalty and pauses that kind for 1 hour on this device.
  - Settings shows any pause with a Resume button, and the lesson start screen has the same two switches.
  - A dialogue still asks for the reply but skips saying it.
  - Skips are sent as notes (`kind: 'skipped'`), so the next lesson can make up the speaking or listening.
- **Every flag can be undone.** Tapping a pressed flag ("Challenging", "Practise more next time", "Too easy", "Already know") or "I don't need this word" clears it and restores the item exactly as it was before.
- **Typing: small mistakes are half right.** If a typed answer is wrong only by small slips, it counts as half right. Small slips are:
  - look-alike vowels (ㅓ/ㅕ, ㅗ/ㅛ, ㅜ/ㅠ, ㅏ/ㅑ, ㅐ/ㅔ, ㅒ/ㅖ)
  - plain/tense/aspirated consonants
  - a missing or extra final consonant
  - one extra, missing or swapped letter
  - at most 2 slips, and at most 1 for every 4 syllables

  The app shows the correct answer with the wrong letters highlighted and says "Almost! Fix the small mistake and try again". The learner retypes until it is right; after 3 tries the answer is shown. The attempt is stored with `partial: true`. For the scheduler, half right works like a helped answer: the box stays and the word is due tomorrow.
- **Snappier buttons.** Every button gives instant feedback:
  - a press-down squish and a springy release
  - a ripple from the tap point
  - a pop when something is selected
  - stronger right and wrong effects

  There are optional short sound effects (synthesised, no files). Settings has a "Sound effects" switch, on by default. All motion is off under `prefers-reduced-motion`.
- **One Help button.** Translate-type no longer has its own "Show hint"; the hint is Help's first step.
- **Negation:** 안 (안 가요) is taught first, because it is the most common in speech; -지 않아요 comes later as a formal and written alternative.
- **Korean names stay in Hangul**, even in English lines ("My name is 지수"), because there is no romanization.

## 18. Speech decisions for step 6 (2026-11-27)
The learner's answers to the step 6 questions. The full spec is `docs/step6-speech-spec.md`; where they differ, this section wins.
- **Strictness:** jamo similarity of 0.80 or more is right, 0.60–0.80 is "Almost, try again", and below 0.60 is wrong.
- **Tries:** up to 3 graded tries per speaking exercise. A pass on any try counts as **fully right** (not half right). 3 misses count as wrong.
- **Explain after 2 misses:** right after the second miss, the app explains the mistake. It shows what was heard next to the right sentence with the wrong sounds highlighted, says in plain English which sound was off (for example "You said ㅂ where it should be ㅁ in 물"), with a short tip for that sound pair, and plays the right pronunciation (normal, then slow; with play buttons to hear it again). The third try comes after that.
- **"Skip, I said it"** counts like a helped answer: not yet known, the box doesn't go up and the item is due tomorrow (`helped: true`, `detail.self_graded: true`).
- **Gemini model:** `gemini-3.5-flash-lite` by default (`gemini-2.5-flash` retires on 1 Dec 2026; saved settings with the old name move over automatically). The model stays a setting.
- **Data note:** the learner is in the EEA, so Settings says that under Google's terms her clips get paid-tier data terms even on the free quota.
- **Defaults taken from the spec:** an optional, ungraded practice mic on the dialogue "say it" step; Gemini is offered after the first error that retrying can't fix (speech recognition off, Home Screen app, Korean not supported), otherwise after 2 failures in a row; what was heard is always shown in Hangul; in the Home Screen app Safari's recogniser is used when it exists (newer iOS has it there), with Gemini offered sooner when it fails, and Gemini is used automatically when there is no recogniser and a key is set; once chosen, Gemini stays on until the page reloads; listen-and-repeat chains stay hands-free with no mic.

## 19. Daily Duolingo, check-ins and pattern repetition (added 2026-11-27)
Built after step 6, together with the Home screen in step 8 (the `gen:context` part lands in step 9). The learner confirmed every choice below on 2026-11-27.

### 19.1 "Daily Duolingo" button on Home
- **iPhone:** a plain link (`<a href>`, tapped, never `window.open` or a script redirect) to `https://www.duolingo.com/home`. Duolingo's universal-link file lists `/home` (checked 2026-11-27), so the tap should open the Duolingo app. *(Test on the phone at step 8: if it opens a web sheet instead, add a small second link with `duolingo://`, which shows an "Open in Duolingo?" prompt.)*
- **PC:** `https://www.duolingo.com/learn` in a new tab.
- Nothing is automated, logged into or scraped (§15 still holds).

### 19.2 Coming back to the Home Screen web app
Research (2026-11-27, two agents plus a fact-checker; sources in `docs/duolingo-return.md`):
- **iOS Shortcuts can't open a Home Screen web app in any supported way.** "Open URLs" with the app's address opens **Safari**, which keeps separate storage, so there the app isn't signed in. "Open App" isn't documented to list web apps.
- An undocumented trick, Open URLs with `webapp://mathforreallife.github.io/korean-daily-feed/`, opened the installed web app in some 2025 reports and failed in others. Also, iOS 26.6 has a bug where "When Duolingo is closed" fires when Control Center is opened inside Duolingo.
- **Closest reliable option, no automation:** after Duolingo, **swipe right along the bottom edge** (Face ID iPhones), which goes straight back to the previous app, or tap **◀** at the top left if iOS shows it.
- `docs/duolingo-return.md` is the how-to: the setup ("Open as Web App" on), daily use, and a one-minute test of the optional `webapp://` automation (keep it only if it opens the full-screen app and doesn't fire from Control Center).

### 19.3 Check-in after Duolingo
- **When:** tapping Daily Duolingo stores a timestamp on the device. When the app is shown again (startup, `visibilitychange`, `pageshow`, `focus`) within 12 hours, a check-in sheet opens. "Later" closes it and leaves a check-in card on Home until it's done or skipped for the day. A "Log Duolingo" link on Home opens it any time.
- **What you pick:** section and unit from `data/duolingo-course.json`, starting at the unit after the last check-in. Sections 1–3 have no named topics inside units, so the unit title is the topic; you also pick what you did: lessons, a story, practice/review.
- **New words (optional):** Hangul plus an optional meaning, several rows, with the PC keyboard on a PC. They go into My words with `source: 'duolingo'`, and duplicates are skipped.
- **Data file:** `data/duolingo-course.json`, static, researched once: Section 1 Unit 4 to Section 3 Unit 30 (the end of Duolingo's A1, 67 units). It holds the unit titles as Duolingo shows them and our own short theme notes; nothing else is copied. `validate:data` checks it. The learner confirmed it on 2026-11-27 (the learner's Section 1 Unit 4 is "Introduce yourself and others").
- **Sync:** a new table `duolingo_checkins` (id made on the device, user_id, created_at, section, unit, activity, words), owner-only RLS, sent through the offline outbox.
- **`gen:context`:** `duolingo_recent` lists the check-ins of the last 7 days (10 at most) with each unit's title and themes and the words logged. The generator echoes that unit's setting in the scenario when it fits, and reuses those words (they are in My words, so they count as known). Our curriculum stays the spine and the pace doesn't change.

### 19.4 Repetition with small variations
- The learner finds Duolingo-style repetition monotonous but effective, so lessons use it on purpose.
- **Within a lesson:** 1–2 sentence patterns (for example "N 주세요", "N에 가요") come back in 4–6 exercises of different types, each time changing one thing: the noun, the person, the tense or the particle.
- **Across days:** the next lessons bring yesterday's patterns back with a new variation, and the patterns of missed items come back first.
- **Format:** an optional `lesson.patterns` list (`id`, `frame`, what varies). `validate:lesson` warns when a declared pattern appears in fewer than 3 exercises, and `gen:context` lists the patterns of the last 3 lessons.
- Added to the `lesson-format` and `daily-lesson` skills.

### 19.5 Level and pace
- The aim stays A1 exam level (TOPIK I, level 1), but the learner won't take the exam: **no exam drills, no timers, no deadline.**
- The pace stays as it is: 3 new words a day, 2 on in-between days.
