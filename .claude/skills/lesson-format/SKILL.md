---
name: lesson-format
description: The exact JSON format of a Korean Daily Feed lesson, the rules every lesson must follow (a real-life scenario, practice over vocab, no unknown words (vocab control), time split, writing and new-word shares, dialogue role-plays, look-alike distractors, one correct answer, Hangul only) and a full example. Use whenever writing, editing, validating or checking a lesson file.
---

# Lesson format

A lesson is one JSON file, about 10 minutes long. The app plays it one exercise at a time. `npm run validate:lesson <file>` checks it against the JSON Schema (`src/lib/lesson/lesson.schema.json`) and every rule below that a script can check. The `korean-checker` agent checks the rest (the Korean itself, meaning, one-correct-answer).

## The goal: A1, every word understood
The goal for now is **CEFR A1** (about TOPIK I level 1). Understanding every word fully matters more than covering many words.

**No unknown words (vocab control, PLAN §17).** Every Korean word anywhere in the lesson must be a word the learner already knows or one of today's `new_word_ids`. That means every Korean field (sentences, answers, prompts, dialogue lines, examples, `accepted_ko`/`expected_ko`), **wrong options and distractor tiles too**, and the Korean quoted in tips, explanations, hints, `formal_tip`s and English lines. Known words are:
- words of earlier units in `data/curriculum.json` and the Duolingo start point (the unit with `review_of_duolingo`); in the nightly run, instead, the learner's known list that `gen:context` writes (`--known tmp/known.json`) plus the Duolingo start point;
- the learner's My words;
- proper names listed in `names` (Hangul, e.g. `["지수", "민준"]`);
- the Korean words of a grammar pattern once it is taught (싶어요 of V-고 싶어요, 이 "this" of 이 / 그 / 저 + N): from its unit on, or when it is in `grammar_ids`; in the nightly run, only when its grammar id is in the known list or `grammar_ids`.

Particles and endings may be attached to a known word **once their grammar point is taught** (earlier units, or the grammar ids in `--known`, plus `grammar_ids`): 커피를 needs g029, 가서 g055, 가고 싶어요 g044, 갈 거예요 g047, 가세요 g056, 비싸면 g072. Always fine: the polite 요 form (가요, 먹어요, 괜찮아요), the copula 이에요/예요, the dictionary form and the formal 습니다/ㅂ니다 of a "Formal way:" tip. The core particles (은/는, 이/가, 을/를, 도, 에, 에서, 랑) are fine from the unit that teaches them on, even if `grammar_ids` leaves them out. An ending or particle that no grammar point teaches (-네요, -겠어요, -죠, -는데, 한테, 의, 만, 들…) is never fine. Everyday contractions of known words are fine with their particle's grammar (이게/이건/이걸 of 이거, 전 of 저, 누가 of 누구, 스무 살 of 스물). Two more limits: the **past tense** needs its grammar point taught (-았/었/했어요 = g042 for verbs, N이었어요/였어요 = g043 for nouns), in wrong options too; and a set phrase or a grammar example does not make its verb known (안녕히 가세요 does not let you use 가요/갔어요 before 가다 is known, 주세요 does not allow 줘요 before 주다). A wrong option, an extra `accepted_ko`/`expected_ko` answer or a tip may use a **wrong form of a known word** with an untaught ending (가요 / 가세요 / 가서, 이에요 / 예요 / 이예요), never a brand-new word. In English text, Korean that is a real word (가게, 가세요, 보다 "to see") is checked as a word; mark a bare ending or particle with `-`, `~` or `N`/`V` (-세요, ~요, N을, V-고). If you want a word the learner hasn't met, either teach it as a new word or leave it out; never "gloss it in the English". `validate:lesson` errors on every unknown word and says where it is and why.

## Golden rules
0. **Practice over vocab.** Every lesson is built around one real-life **scenario** (`scenario`: meeting colleagues, ordering at a café, asking the way…). Most of the time goes to *using known words in new situations*: other persons (저/친구/선생님), questions and answers, statements and negatives, other particles and endings. New words are 3 or fewer and their `new_word` exercises take **at most 25% of the time** (validator: warning above 25%, error above 35%). Every lesson has at least one `dialogue` role-play set in the scenario.
1. **Hangul only.** No romanization anywhere: not in Korean fields, not in English fields, not in tips. Write Korean words inside English text in Hangul ("Use 이에요 after a consonant"). Korean names stay in Hangul even in English lines ("My name is 지수."), and every name goes in `names`. Prefer 저/선생님/친구 when no name is needed.
2. **Polite 요 form by default.** Use 반말 only when the unit's `politeness` is `casual`. The formal form appears only as a `formal_tip` that starts with exactly `Formal way:`.
3. **Never only new words.** Every lesson has reading, a little writing, and speaking. New words always appear inside sentences.
4. **Exactly one correct answer** for every `tile_build`, `choose_form`, `listen_choose` and every `you` turn of a `dialogue`. Distractors must be **look-alikes** of the right answer (가요 / 가세요 / 가서, 이에요 / 예요 / 에요, 저는 / 저도 / 제가), made of **known words** (a look-alike word such as 학교 for 학생 only once 학교 is known), and must not combine into a second valid answer.
5. **Writing (typing Korean) is at most 1/5 of the lesson time**, counted from `est_seconds`.
6. **Each new word is used in at least 4 exercises** in its first lesson, so it is fully understood before the lesson ends: it must appear **in the Korean** of 4+ exercises (not only in `refs`; wrong options don't count) and be in the `refs` of 4+ exercises of at least 3 types covering at least 2 skills (e.g. `new_word` + `listen_choose` + `tile_build` + `dialogue`).
7. **Importance first, and few.** New words come from the current unit's `core_word_ids` in order (the generator context lists them). Usually 2 a day (3 on a strong day, 0–1 on a weak one; `gen:context` works out `new_word_target`).
8. **Recognise first.** A grammar point marked `"recognition_first": true` in `data/grammar.json` (for example g074, -지 않아요) is first practised only by reading and listening (`listen_choose`, `match_pairs`, `choose_form`, ko→en `tile_build`). Don't ask the learner to type or say it until a later lesson.
9. All strings are NFC Unicode. Korean uses normal spacing (띄어쓰기) and ends with `.` `?` or `!` when it is a full sentence.
10. Text is spoken by the browser's Korean voice, so `ko` text holds no symbols, emojis, brackets or slashes.

## Top level
```jsonc
{
  "schema_version": 1,
  "id": "2026-11-23-daily",          // "<for_date>-<kind>", or with "-2" etc. if replaced the same day
  "for_date": "2026-11-23",          // YYYY-MM-DD, Europe/Madrid date the lesson is for
  "kind": "daily",                   // "daily" | "catch_up" | "sample"
  "unit_id": "u03",                  // unit in data/curriculum.json
  "title": "First day at work",      // short English title
  "summary": "Meet a new colleague: ask their name and say what you are and are not.",  // one sentence, shown on Home
  "scenario": {                      // the real-life situation the whole lesson practises
    "title": "First day at a new job: meeting colleagues",
    "setting": "It's your first morning at a new office. Colleagues come over to say hello and ask about you."
  },
  "new_word_ids": ["w0047", "w0048"],            // 0–3, from data/words.json or "myword:<uuid>"
  "names": ["지수", "민준"],                     // optional: proper names used anywhere in the lesson, Hangul only
  "review_refs": ["word:w0008", "grammar:g002"], // items reviewed in this lesson
  "grammar_ids": ["g009", "g008", "g010"],       // grammar points taught or practised
  "sections": [ /* see below; 2–5 sections */ ]
}
```
`names` is optional: list every person's name the lesson uses (Hangul only, no spaces; not a word-bank word). Vocab control accepts them, with particles (지수예요, 민준 씨). An unused name is a warning.

`scenario` is optional in the schema, but `validate:lesson` warns when a `daily` or `sample` lesson has none (a `catch_up` lesson may skip it). Keep `title` and `setting` in English, with any Korean in Hangul. Exercises should live in the scenario too: sentences, instructions ("Your new colleague answers…") and the dialogue.

## Sections
Sections give the daily time split. Default: review 2 min, new words 3 min, practice 3 min, speaking 2 min. Change it to fit the day: practice-first lessons usually shrink new words to 1–2 min and give the time to practice and a role-play (the example uses 2 / 1 / 4 / 3). A catch-up lesson can be mostly review.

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
| `type` | string | one of the 10 types below |
| `skill` | string | `reading` `listening` `writing` `speaking` `grammar`. Must fit the type (table below) |
| `refs` | string[] | 1+ items this exercise practises, e.g. `word:w0050`, `grammar:g003`, `jamo:j05`, `myword:<uuid>`. Progress is saved per ref |
| `est_seconds` | integer | realistic time, 10–120 |
| `hands_free` | boolean | true only for `speak_repeat` and `listen_repeat_chain` |
| `placement` | boolean? | Day 1 placement check only. A correct answer marks the refs as already known (box 4); a wrong one starts them at box 1 |
| `instruction` | string? | English instruction; the player has a sensible default per type |
| `tip` | string? | short English note, may include Hangul |
| `formal_tip` | string? | must start with `Formal way: ` followed by the formal version, e.g. `Formal way: 저는 학생입니다.` |

The player adds these to every exercise by itself; they are not in the JSON:
- the four flag buttons **Already know**, **Too easy**, **Practise more next time** and **Challenging**. A flag applies to every ref of that exercise.
- **Help**: the first tap gives a hint, the second shows the answer, so write a short `tip`, `hint` or `explanation` wherever a nudge helps. An answer given with help counts as not yet known.
- **More**: *What does this mean?* (a word-by-word breakdown from the word bank, so use bank words and give every exercise accurate `refs`), *I don't need this word* (flag `not_needed`; the item is skipped for the rest of the lesson), *Ask a question*, *Report a problem*, *Play slower*.
- An end-of-lesson review of only the missed parts (one wrong pair, one wrong dialogue turn). Accurate `refs`, including per-turn `refs` in dialogues, make this precise.

| Type | Allowed `skill` | `hands_free` |
|---|---|---|
| `dialogue` | speaking, reading | false |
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

### `dialogue`: a short role-play in the scenario
```jsonc
{ "id": "e13", "type": "dialogue", "skill": "speaking", "est_seconds": 100, "hands_free": false,
  "refs": ["word:w0008", "word:w0047", "word:w0048", "grammar:g009", "grammar:g010", "word:w0031", "word:w0010", "word:w0009", "grammar:g008"],
  "scenario": "A colleague comes over to your desk on your first morning.",   // one English sentence setting the scene
  "lines": [
    { "speaker": "them", "ko": "안녕하세요. 반가워요.", "en": "Hello. Nice to meet you." },
    { "speaker": "you", "ko": "저도 반가워요. 이름이 뭐예요?", "en": "Nice to meet you too. What's your name?",
      "options": ["저도 반가워요. 이름이 뭐예요?", "저도 반가워요. 이름을 뭐예요?", "제도 반가워요. 이름이 뭐예요?"],
      "answer": 0,
      "refs": ["word:w0008", "word:w0047", "word:w0048", "grammar:g009", "grammar:g010"] },
    { "speaker": "them", "ko": "제 이름은 지수예요. 한국 사람이에요?", "en": "My name is 지수. Are you Korean?" },
    { "speaker": "you", "ko": "아니요, 한국 사람이 아니에요.", "en": "No, I'm not Korean.",
      "options": ["아니요, 한국 사람가 아니에요.", "아니요, 한국 사람이 아니에요.", "아니요, 한국 사람이 아니예요."],
      "answer": 1,
      "refs": ["word:w0031", "word:w0010", "word:w0009", "grammar:g008"] }
  ] }
```
The player speaks each `them` line (with its English shown), and on each `you` turn the learner picks a reply among the options, hears it, and says it aloud.
- 3–8 lines (aim for 5–7), at least one `you` line (aim for 2–3). `them` lines have `speaker`, `ko`, `en` only.
- Each `you` line: 2–4 `options`, all distinct (not just by spacing or punctuation), `answer` in range, and `options[answer]` exactly equal to `ko`.
- **Look-alike replies:** every wrong option is close to the right reply (jamo similarity ≥ 0.4; aim for one changed particle, ending or syllable: 이/가, 이에요/예요, 아니에요/아니예요, 저도/제도, 합니다/하세요) and **wrong in this context**, even without the English. Don't offer two replies that would both be fine answers (저는 반가워요 vs 저도 반가워요 is too close to call; 제도 is simply wrong).
- `refs` on a `you` line (optional, recommended) name what that turn practises, so a wrong turn is traced to exactly those items. They must be a subset of the exercise's `refs`.
- Every line (`them` and `you`) and every option uses only known words and this lesson's new words (vocab control, above). The other person's lines are where new words get heard in context.
- With `skill: "speaking"` the dialogue counts as the lesson's speaking exercise. Budget about 15 s per line.

### `new_word`: introduce a word inside a sentence
```jsonc
{ "id": "e03", "type": "new_word", "skill": "reading", "refs": ["word:w0050"], "est_seconds": 30, "hands_free": false,
  "word": { "id": "w0050", "ko": "학생", "en": "student" },
  "sentence": { "ko": "저는 학생이에요.", "en": "I am a student." },
  "tip": "학생 ends in a consonant, so it takes 이에요.",
  "formal_tip": "Formal way: 저는 학생입니다." }
```
`sentence.ko` must contain `word.ko` (possibly with a particle or ending attached).

### `listen_choose`: hear Korean, pick the meaning
```jsonc
{ "id": "e08", "type": "listen_choose", "skill": "listening", "refs": ["word:w0050"], "est_seconds": 20, "hands_free": false,
  "audio_ko": "학생이에요.",
  "options": [
    { "en": "I'm a student.", "ko": "학생이에요." },
    { "en": "It's a school.", "ko": "학교예요." },
    { "en": "It's my school year.", "ko": "학년이에요." }
  ],
  "answer": 0 }
```
3–4 options. `options[answer].ko` equals `audio_ko`. Each wrong option's `ko` sounds similar to `audio_ko` (shares syllables or most jamo) and uses only known words (this example assumes 학교 and 학년 are known). The player shuffles options.

### `tile_build`: build a sentence from tiles
```jsonc
{ "id": "e06", "type": "tile_build", "skill": "reading", "refs": ["word:w0050", "grammar:g003"], "est_seconds": 40, "hands_free": false,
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
{ "id": "e05", "type": "choose_form", "skill": "grammar", "refs": ["grammar:g003", "word:w0050"], "est_seconds": 20, "hands_free": false,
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
{ "id": "e09", "type": "translate_type", "skill": "writing", "refs": ["word:w0050", "grammar:g003"], "est_seconds": 45, "hands_free": false,
  "prompt_en": "I am a student.",
  "answer_ko": "저는 학생이에요.",
  "accepted_ko": ["학생이에요."],        // other fully correct answers (optional)
  "hint": "Start with 저는." }
```
Grading: NFC, trim, ignore final punctuation; a spacing-only difference is correct with a gentle note. Keep it short (1 sentence, at most about 12 syllables) because typing is slow.

### `speak_repeat`: hear it, say it (hands-free)
```jsonc
{ "id": "e10", "type": "speak_repeat", "skill": "speaking", "refs": ["word:w0050", "grammar:g003"], "est_seconds": 20, "hands_free": true,
  "ko": "저는 학생이에요.", "en": "I am a student." }
```
Graded by speech recognition: jamo similarity ≥ 0.8 passes.

### `speak_respond`: answer aloud
```jsonc
{ "id": "e11", "type": "speak_respond", "skill": "speaking", "refs": ["word:w0050", "word:w0013"], "est_seconds": 30, "hands_free": false,
  "prompt_ko": "선생님이에요?",          // spoken and shown
  "prompt_en": "Are you a teacher? Say no, you are a student.",
  "expected_ko": ["아니요, 학생이에요.", "아니요, 저는 학생이에요."],  // all good answers; best match is used
  "model_answer_ko": "아니요, 저는 학생이에요." }
```
The prompt must pin down the answer so a short list of `expected_ko` covers every reasonable reply (no open questions like "What's your name?").

### `listen_repeat_chain`: hands-free run
```jsonc
{ "id": "e12", "type": "listen_repeat_chain", "skill": "speaking", "refs": ["word:w0050", "word:w0013", "word:w0014"], "est_seconds": 45, "hands_free": true,
  "steps": [
    { "ko": "학생", "en": "student" },
    { "ko": "저는 학생이에요.", "en": "I am a student." },
    { "ko": "선생님이에요?", "en": "Are you a teacher?" }
  ],
  "pause_seconds": 3 }
```
2–6 steps. The player says the English, then the Korean, pauses for the learner to repeat, then says the Korean again.

## Checks done by `validate:lesson`
`npm run validate:lesson -- <lesson.json> [--context tmp/context.json] [--known tmp/known.json]`
- **Vocab control** (needs `data/words.json` and `data/curriculum.json`): every Korean word in every field, wrong options included, is known (earlier units + Duolingo start point, or `--known` + Duolingo start point), new today, a My word, a `names` entry or a word of a taught grammar pattern. Each error names the exercise, the field and the word, and says what it is ("from unit u12, which comes later", "not in the word bank", "belongs to grammar g047, not taught yet") and how to fix it. `unit_id` must be a unit in `data/curriculum.json`.
- Each new word appears in the Korean of ≥ 4 exercises.
- `names`: Hangul only, no duplicates, not a word-bank word; an unused name is a warning.
- JSON Schema: required fields, types, enums, id formats.
- Unique ids; every `refs`/`new_word_ids`/`grammar_ids` entry exists in `data/` (or is a `myword:` ref listed in the context).
- Total `est_seconds` 480–720; section minutes add up to 8–12.
- Writing share (`skill: writing`) ≤ 20% of total seconds.
- `new_word` share ≤ 25% of total seconds (warning above 25%, error above 35%).
- A `daily` or `sample` lesson without `scenario` gets a warning; `scenario.title`/`setting` are not empty and have no romanization.
- At least one speaking exercise (a `dialogue` with `skill: speaking` counts) and at least one `tile_build` or `translate_type`; the lesson is not only `new_word`.
- `dialogue`: 3–8 lines with at least one `you` line; per `you` line 2–4 distinct options, `answer` in range, `options[answer]` equal to `ko`, every wrong option a look-alike (jamo similarity ≥ 0.4, error), line `refs` a subset of the exercise `refs`; every `ko`/option is clean Korean and every `en` and the `scenario` free of romanization.
- 0–3 new words; each new word is in the `refs` of ≥ 4 exercises of ≥ 3 types and ≥ 2 skills.
- No Latin letters in any Korean field; no known romanizations in English fields.
- `formal_tip` starts with `Formal way: `.
- Answer indexes in range; options and tiles unique; `answer_tiles` join to `answer_text`; `sentence.ko` contains `word.ko`; `choose_form` has exactly one `___`.
- Korean distractor tiles are look-alikes (jamo similarity ≥ 0.4 to some answer tile).

## Full example
See `example-lesson.json` next to this file (the app's demo lesson, `src/data/demo-lesson.json`, is a copy). It is a valid sample lesson (0 errors, 0 warnings) and the starting shape for new lessons. Its shape, in the scenario "First day at a new job":
- **Warm-up (2 min):** known words of the scenario (match), 예요 after a vowel (의사예요), and a greeting said aloud.
- **New words (1 min):** only 2 (이름, 뭐), each in a scenario sentence, then heard among look-alikes.
- **Practice (4 min):** the same few words in different cases: a name with 예요, 이/가 아니에요 after a vowel and after a consonant, 저도 for "too" and "either", Korean→English and English→Korean tiles, one short typed sentence.
- **Role-play (3 min):** a 6-line dialogue with 3 `you` turns whose wrong replies differ by one particle or ending (the last one: a colleague offers coffee, 커피 괜찮아요?, and the learner thanks her with 감사합니다, not 감사하세요), an answer said aloud to a new question, and a hands-free listen-and-repeat chain.

Every Korean word in it is from u01–u02 (the lesson is in u03), one of the 2 new words, a word of the grammar it teaches (아니에요 of g008), or a name in `names` (지수, 민준). Each new word appears in the Korean of 5 or 6 exercises. New words take 11% of the time, writing 8%, speaking more than a third.
