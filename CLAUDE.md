# Korean Daily Feed

A personal web app that gives me a fresh 10-minute Korean lesson every day.
PLAN.md has every detail. Read it before starting any step.

## Who and what
- It's just for me. There is one user and no sign-up for anyone else.
- Goal: read, write and speak Korean well, especially speak.
- I finished Duolingo Section 1 up to Unit 4 and can read Hangul pretty well. Start just after that.
- Make it intensive without overwhelming me: 3 new words a day, practised until I get them.
- Put important, common vocabulary first. Leave less useful words for later.
- Write in Hangul only, with no romanization whatsoever.

## Lessons
- Never make a lesson that only introduces new vocab. Keep a balance of reading, writing (typing) and speaking.
- A separate session just for practising vocab is great. Flashcards are fine.
- Default 10-minute split: 2 min review, 3 min new words in sentences, 3 min tiles/translation, 2 min speaking. Change it daily to fit what we're learning.
- Writing (typing Korean) takes up no more than 1/5 of a lesson.
- Most exercises are not hands-free. Use Duolingo-style sentence building from word tiles, and translation.
- The wrong tiles must look like the right ones (e.g. 가요 / 가세요 / 가서), so mistakes are easy to make. Exactly one answer is correct.
- Some exercises are hands-free, like listen and repeat.
- Teach the everyday polite 요 form first and casual 반말 later. Show the formal form as a side tip that starts with "Formal way:".
- Follow a tutor-style curriculum (greetings, verbs, sentence structure, casual vocabulary), shaped around my progress.
- Give every item three buttons: "Already know", "Too easy" and "Practise more next time". The next lessons must respect them.
- Extras:
  - a Hangul chart with every letter, but not every combination
  - flashcards
  - vocab review
  - a "My words" page for words I meet in Duolingo/Busuu, skipping duplicates

## Daily automation
- A Claude Code scheduled task makes new content every day, based on how well I did in previous lessons.
- Each run starts fresh and follows the checklist in the `daily-lesson` skill. Don't stack context between runs. Analyse my previous work from the database: the learner summary plus recent results.
- Every lesson must pass `npm run validate:lesson` and the `korean-checker` agent before it is saved.
- I review a sample of lessons before the scheduled task goes live.

## Platform and tech
- It's a web app built with React, Vite and TypeScript. It's a static build hosted on your hoster of choice, using hash routing.
- Use Supabase (free tier) to sync my iPhone and PC: progress, feedback and lessons.
- I use Safari on iPhone with a Korean keyboard. Test in WebKit at iPhone size. Start audio and the mic only from a tap.
- On a PC with no touchscreen, show an on-screen Korean keyboard that builds syllables, and map the physical keyboard (2-beolsik).
- Use no paid AI keys:
  - Claude Code writes the lessons on my Claude plan.
  - For speech, use Safari speech recognition (ko-KR) first, with a free Gemini key as the fallback.
  - The Korean voice comes from browser speech synthesis.
- Never commit keys. I enter the Gemini key in the app's Settings.

## How to work
- Work through PLAN.md one step at a time. Tick each step off, and stop for my OK at each checkpoint.
- Agents: `curriculum-planner`, `korean-checker`, `app-tester`. Skills: `daily-lesson`, `lesson-format`.
- Write tests for Hangul composition, answer grading, review scheduling and the lesson validator.
- If something in PLAN.md is unclear, tell me your best guess and check it with me. Asking me questions is the best choice you could make to deal with uncertainty.