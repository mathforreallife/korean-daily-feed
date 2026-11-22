---
name: lesson-format
description: The exact JSON format of a Korean Daily Feed lesson, the rules every lesson must follow (time split, writing share, look-alike distractors, one correct answer, Hangul only) and a full example. Use whenever writing, editing, validating or checking a lesson file.
---

# Lesson format

A lesson is one JSON file, about 10 minutes long. The app plays it one exercise at a time. `npm run validate:lesson <file>` checks it against the JSON Schema (`src/lib/lesson/lesson.schema.json`) and every rule below that a script can check. The `korean-checker` agent checks the rest (the Korean itself, meaning, one-correct-answer).

## Golden rules
1. **Hangul only.** No romanization anywhere: not in Korean fields, not in English fields, not in tips. Write Korean words inside English text in Hangul ("Use 이에요 after a consonant"). Avoid people's names in English translations; use 저/선생님/친구 instead of names.
2. **Polite 요 form by default.** Use 반말 only when the unit's `politeness` is `casual`. The formal form appears only as a `formal_tip` that starts with exactly `Formal way:`.
3. **Never only new words.** Every lesson has reading, a little writing, and speaking. New words always appear inside sentences.
4. **Exactly one correct answer** for every `tile_build`, `choose_form` and `listen_choose`. Distractors must be **look-alikes** of the right answer (가요 / 가세요 / 가서, 학생 / 학교 / 학년, 이에요 / 예요 / 에요) and must not combine into a second valid answer.
5. **Writing (typing Korean) is at most 1/5 of the lesson time**, counted from `est_seconds`.
6. **Each new word is used at least 3 times** in its first lesson, in at least 3 different exercise types covering at least 2 skills (e.g. `new_word` + `tile_build` + `speak_repeat`).
7. **Importance first.** New words come from the current unit's `core_word_ids` in order (the generator context lists them).
8. All strings are NFC Unicode. Korean uses normal spacing (띄어쓰기) and ends with `.` `?` or `!` when it is a full sentence.
9. Text is spoken by the browser's Korean voice, so `ko` text holds no symbols, emojis, brackets or slashes.

## Top level
```jsonc
{
  "schema_version": 1,
  "id": "2026-11-23-daily",          // "<for_date>-<kind>", or with "-2" etc. if replaced the same day
  "for_date": "2026-11-23",          // YYYY-MM-DD, Europe/Madrid date the lesson is for
  "kind": "daily",                   // "daily" | "catch_up" | "sample"
  "unit_id": "u03",                  // unit in data/curriculum.json
  "title": "Saying what you are",    // short English title
  "summary": "Use 이에요/예요 to say what something or someone is.",  // one sentence, shown on Home
  "new_word_ids": ["w0031", "w0032", "w0033"],   // 0–3, from data/words.json or "myword:<uuid>"
  "review_refs": ["word:w0012", "grammar:g002"], // items reviewed in this lesson
  "grammar_ids": ["g003"],                        // grammar points taught or practised
  "sections": [ /* see below; 2–5 sections */ ]
}
```

## Sections
Sections give the daily time split. Default: review 2 min, new words 3 min, practice 3 min, speaking 2 min. Change it to fit the day (a catch-up lesson can be mostly review; a grammar-heavy day can have a longer practice section).

```jsonc
{
  "id": "s1",                        // s1, s2, ... unique
  "kind": "review",                  // "placement" | "review" | "new_words" | "practice" | "speaking"
  "title": "Warm-up",
  "minutes": 2,                      // planned minutes; all sections add up to 8–12
  "exercises": [ /* 1+ exercises */ ]
}
```
Section minutes and the sum of exercise `est_seconds` in that section should match within ±50%; the lesson total `est_seconds` must be 480–720.

## Exercise: shared fields
Every exercise has:

| Field | Type | Notes |
|---|---|---|
| `id` | string | `e01`, `e02`, … unique in the lesson |
| `type` | string | one of the 9 types below |
| `skill` | string | `reading` `listening` `writing` `speaking` `grammar`. Must fit the type (table below) |
| `refs` | string[] | 1+ items this exercise practises, e.g. `word:w0031`, `grammar:g003`, `jamo:j05`, `myword:<uuid>`. Progress is saved per ref |
| `est_seconds` | integer | realistic time, 10–120 |
| `hands_free` | boolean | true only for `speak_repeat` and `listen_repeat_chain` |
| `placement` | boolean? | Day 1 placement check only. A correct answer marks the refs as already known (box 4); a wrong one starts them at box 1 |
| `instruction` | string? | English instruction; the player has a sensible default per type |
| `tip` | string? | short English note, may include Hangul |
| `formal_tip` | string? | must start with `Formal way: ` followed by the formal version, e.g. `Formal way: 저는 학생입니다.` |

The player adds the three flag buttons (**Already know**, **Too easy**, **Practise more next time**) to every exercise by itself; they are not in the JSON. A flag applies to every ref of that exercise.

| Type | Allowed `skill` | `hands_free` |
|---|---|---|
| `new_word` | reading, listening | false |
| `listen_choose` | listening | false |
| `tile_build` | reading, grammar | false |
| `choose_form` | grammar, reading | false |
| `match_pairs` | reading | false |
| `translate_type` | writing | false |
| `speak_repeat` | speaking | true |
| `speak_respond` | speaking | false |
| `listen_repeat_chain` | speaking, listening | true |

## Exercise types

### `new_word`: introduce a word inside a sentence
```jsonc
{ "id": "e03", "type": "new_word", "skill": "reading", "refs": ["word:w0031"], "est_seconds": 30, "hands_free": false,
  "word": { "id": "w0031", "ko": "학생", "en": "student" },
  "sentence": { "ko": "저는 학생이에요.", "en": "I am a student." },
  "tip": "학생 ends in a consonant, so it takes 이에요.",
  "formal_tip": "Formal way: 저는 학생입니다." }
```
`sentence.ko` must contain `word.ko` (possibly with a particle or ending attached).

### `listen_choose`: hear Korean, pick the meaning
```jsonc
{ "id": "e08", "type": "listen_choose", "skill": "listening", "refs": ["word:w0031"], "est_seconds": 20, "hands_free": false,
  "audio_ko": "학생이에요.",
  "options": [
    { "en": "I'm a student.", "ko": "학생이에요." },
    { "en": "It's a school.", "ko": "학교예요." },
    { "en": "It's my school year.", "ko": "학년이에요." }
  ],
  "answer": 0 }
```
3–4 options. `options[answer].ko` equals `audio_ko`. Each wrong option's `ko` sounds similar to `audio_ko` (shares syllables or most jamo). The player shuffles options.

### `tile_build`: build a sentence from tiles
```jsonc
{ "id": "e06", "type": "tile_build", "skill": "reading", "refs": ["word:w0031", "grammar:g003"], "est_seconds": 40, "hands_free": false,
  "direction": "en_to_ko",               // "en_to_ko": build Korean; "ko_to_en": build English
  "prompt": "Hello, I am a student too.", // the sentence to translate (English for en_to_ko, Korean for ko_to_en)
  "answer_tiles": ["안녕하세요", "저도", "학생이에요"],   // in correct order, no punctuation on tiles
  "distractor_tiles": ["안녕히", "저는", "학생예요"],
  "answer_text": "안녕하세요, 저도 학생이에요." }      // full sentence with punctuation, shown after answering
```
- 2–7 answer tiles, 2–4 distractor tiles. No tile appears twice. Tiles have no punctuation.
- `answer_tiles.join(" ")` equals `answer_text` with punctuation removed.
- **Look-alike distractors:** for Korean tiles, every distractor differs from some answer tile by one syllable, an ending or a particle (학생이에요 → 학생예요, 저는 → 저도/제가, 가요 → 가세요/가서). For English tiles, use near forms (go/goes/went, a/the, is/are, his/your).
- **One correct answer:** the player accepts only `answer_tiles` in that order, so no other arrangement of any tiles, **and no subset of them**, may also be a correct translation. Check especially:
  - dropped subjects: Korean often drops 저는, so "I am a student." would also accept just 학생이에요. Make every answer tile carry meaning from the prompt (here 저도 carries "too").
  - particle swaps (저는/저도/제가) and English word-order freedom
  - English articles: if the prompt allows "a" or "the", don't offer the other one as a distractor.
  - plurals: Korean rarely marks them, so 선생님 can be "teacher" or "teachers". Don't offer a plural English tile that makes another valid reading.

### `choose_form`: pick the right ending or particle
```jsonc
{ "id": "e05", "type": "choose_form", "skill": "grammar", "refs": ["grammar:g003", "word:w0031"], "est_seconds": 20, "hands_free": false,
  "sentence_ko": "저는 학생___.",        // exactly one ___ blank
  "sentence_en": "I am a student.",
  "options": ["이에요", "예요", "에요"],
  "answer": 0,
  "explanation": "학생 ends in a consonant (ㅇ), so it takes 이에요." }
```
2–4 options, all look-alikes. Exactly one fills the blank correctly.

### `match_pairs`: match Korean and English
```jsonc
{ "id": "e01", "type": "match_pairs", "skill": "reading", "refs": ["word:w0001", "word:w0002", "word:w0005", "word:w0008"], "est_seconds": 30, "hands_free": false,
  "pairs": [
    { "ko": "네", "en": "yes" }, { "ko": "아니요", "en": "no" },
    { "ko": "감사합니다", "en": "thank you" }, { "ko": "안녕하세요", "en": "hello" }
  ] }
```
4–5 pairs. No two `en` values could both match one `ko`.

### `translate_type`: type the Korean (writing)
```jsonc
{ "id": "e09", "type": "translate_type", "skill": "writing", "refs": ["word:w0031", "grammar:g003"], "est_seconds": 45, "hands_free": false,
  "prompt_en": "I am a student.",
  "answer_ko": "저는 학생이에요.",
  "accepted_ko": ["학생이에요."],        // other fully correct answers (optional)
  "hint": "Start with 저는." }
```
Grading: NFC, trim, ignore final punctuation; a spacing-only difference is correct with a gentle note. Keep it short (1 sentence, at most about 12 syllables) because typing is slow.

### `speak_repeat`: hear it, say it (hands-free)
```jsonc
{ "id": "e10", "type": "speak_repeat", "skill": "speaking", "refs": ["word:w0031", "grammar:g003"], "est_seconds": 20, "hands_free": true,
  "ko": "저는 학생이에요.", "en": "I am a student." }
```
Graded by speech recognition: jamo similarity ≥ 0.8 passes.

### `speak_respond`: answer aloud
```jsonc
{ "id": "e11", "type": "speak_respond", "skill": "speaking", "refs": ["word:w0031", "word:w0032"], "est_seconds": 30, "hands_free": false,
  "prompt_ko": "선생님이에요?",          // spoken and shown
  "prompt_en": "Are you a teacher? Say no, you are a student.",
  "expected_ko": ["아니요, 학생이에요.", "아니요, 저는 학생이에요."],  // all good answers; best match is used
  "model_answer_ko": "아니요, 저는 학생이에요." }
```
The prompt must pin down the answer so a short list of `expected_ko` covers every reasonable reply (no open questions like "What's your name?").

### `listen_repeat_chain`: hands-free run
```jsonc
{ "id": "e12", "type": "listen_repeat_chain", "skill": "speaking", "refs": ["word:w0031", "word:w0032", "word:w0033"], "est_seconds": 45, "hands_free": true,
  "steps": [
    { "ko": "학생", "en": "student" },
    { "ko": "저는 학생이에요.", "en": "I am a student." },
    { "ko": "선생님이에요?", "en": "Are you a teacher?" }
  ],
  "pause_seconds": 3 }
```
2–6 steps. The player says the English, then the Korean, pauses for the learner to repeat, then says the Korean again.

## Checks done by `validate:lesson`
- JSON Schema: required fields, types, enums, id formats.
- Unique ids; every `refs`/`new_word_ids`/`grammar_ids` entry exists in `data/` (or is a `myword:` ref listed in the context).
- Total `est_seconds` 480–720; section minutes add up to 8–12.
- Writing share (`skill: writing`) ≤ 20% of total seconds.
- At least one speaking exercise and at least one `tile_build` or `translate_type`; the lesson is not only `new_word`.
- 0–3 new words; each new word is in ≥ 3 exercises of ≥ 3 types and ≥ 2 skills.
- No Latin letters in any Korean field; no known romanizations in English fields.
- `formal_tip` starts with `Formal way: `.
- Answer indexes in range; options and tiles unique; `answer_tiles` join to `answer_text`; `sentence.ko` contains `word.ko`; `choose_form` has exactly one `___`.
- Korean distractor tiles are look-alikes (jamo similarity ≥ 0.4 to some answer tile).

## Full example
See `example-lesson.json` next to this file. It is a valid sample lesson and the starting shape for new lessons.
