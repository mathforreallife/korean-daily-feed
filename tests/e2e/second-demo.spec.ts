// End-to-end tests for the changes after the second demo (PLAN §17), on both
// projects (iphone-webkit, desktop-chromium), using the demo lesson at
// #/lesson/demo (src/data/demo-lesson.json):
// - marking a word you don't know (save + unsave; the end-of-lesson review)
// - "Can't speak now" / "Can't listen now" (skip, pause, Settings, start screen)
// - undoing flags (a pressed flag, the "Already know" toast)
// - half-right typing (a small slip, retry, partial: true; out of tries)
// - one Help button on typing (no "Show hint")
// - the sound-effects switch (Web Audio only when it is on)
// - the press squish and ripple never break a tap
//
// Supabase is mocked (fixtures.ts): every POST/PATCH/DELETE to /rest/v1/* is
// recorded. speechSynthesis is a fake; Web Audio is spied on (sources made).
import { expect, test, type Page } from '@playwright/test';
import { recordSupabaseWrites, signedIn, type SupabaseWrites } from './fixtures';

// ── Setup ────────────────────────────────────────────────────────────────────

/** Fake speechSynthesis and a counter of Web Audio sources (sound effects), before any app code runs. */
async function installSpies(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>;
    const speech: string[] = [];
    w.__speech = speech;
    w.__sfx = 0;
    class FakeUtterance {
      text: string;
      lang = '';
      rate = 1;
      pitch = 1;
      volume = 1;
      voice: unknown = null;
      onend: ((e: Event) => void) | null = null;
      onerror: ((e: Event) => void) | null = null;
      onstart: ((e: Event) => void) | null = null;
      constructor(text = '') {
        this.text = text;
      }
      addEventListener() {}
      removeEventListener() {}
    }
    const fake = {
      speaking: false,
      pending: false,
      paused: false,
      onvoiceschanged: null,
      speak(u: FakeUtterance) {
        speech.push(u.text);
        setTimeout(() => u.onend?.(new Event('end')), 10);
      },
      cancel() {},
      pause() {},
      resume() {},
      getVoices() {
        return [{ lang: 'ko-KR', localService: true, name: 'Fake Korean', default: false, voiceURI: 'fake-ko' }];
      },
      addEventListener() {},
      removeEventListener() {},
    };
    Object.defineProperty(window, 'speechSynthesis', { configurable: true, get: () => fake });
    Object.defineProperty(window, 'SpeechSynthesisUtterance', { configurable: true, writable: true, value: FakeUtterance });

    // Count the oscillators and noise sources the sound effects make.
    const Ctor = (window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext })
      .AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (Ctor) {
      const proto = Ctor.prototype as unknown as Record<string, (...args: unknown[]) => unknown>;
      for (const name of ['createOscillator', 'createBufferSource']) {
        const orig = proto[name];
        if (!orig) continue;
        proto[name] = function (this: unknown, ...args: unknown[]) {
          w.__sfx = (w.__sfx as number) + 1;
          return orig.apply(this, args);
        };
      }
    }
  });
}

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const text = m.text();
    if (/ERR_INTERNET_DISCONNECTED|network connection was lost|Load failed|Failed to fetch/i.test(text)) return;
    errors.push(`console: ${text}`);
  });
  return errors;
}

async function setup(page: Page) {
  await signedIn(page);
  const writes = await recordSupabaseWrites(page);
  await installSpies(page);
  const errors = collectErrors(page);
  return { writes, errors };
}

interface Attempt {
  id: string;
  exercise_id: string;
  skill?: string;
  correct: boolean;
  answer_given: string;
  helped?: boolean;
  partial?: boolean;
  missed_refs?: string[];
  detail?: Record<string, unknown> | null;
}

function attempts(w: SupabaseWrites): Attempt[] {
  const byId = new Map<string, Attempt>();
  for (const a of w.rows('attempts') as unknown as Attempt[]) byId.set(a.id, a);
  return [...byId.values()];
}

function notes(w: SupabaseWrites, kind: string) {
  return w.rows('feedback_notes').filter((n) => n.kind === kind);
}

/** The last row sent for one item (the outbox sends the latest state per ref). */
function lastProgress(w: SupabaseWrites, itemId: string): Record<string, unknown> | undefined {
  return w.rows('item_progress').filter((p) => p.item_id === itemId).at(-1);
}

/** Waits until every finite CSS animation/transition has finished. */
async function settleAnimations(page: Page) {
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getComputedTiming().endTime !== Infinity)
        .map((a) => a.finished.catch(() => undefined)),
    ),
  );
}

const sfxCount = (page: Page) => page.evaluate(() => (window as unknown as { __sfx: number }).__sfx);

// ── Locators and actions ─────────────────────────────────────────────────────

const exercise = (page: Page) => page.locator('.lesson-exercise');
const feedback = (page: Page) => page.locator('.feedback-bar');
const flagGroup = (page: Page) => page.getByRole('group', { name: 'Mark this item' });
const progressBar = (page: Page) => page.getByRole('progressbar', { name: 'Lesson progress' });
const toast = (page: Page) => page.locator('.player-toast');
const typingField = (page: Page) => exercise(page).getByRole('textbox', { name: 'Your answer in Korean' });

const WARM_PAIRS = [
  { ko: '반가워요', en: 'nice to meet you' },
  { ko: '회사원', en: 'office worker' },
  { ko: '의사', en: 'doctor' },
  { ko: '선생님', en: 'teacher' },
  { ko: '아니요', en: 'no' },
];

async function openDemo(page: Page) {
  await page.goto('./#/lesson/demo');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('First day at work');
}

async function startDemo(page: Page) {
  await openDemo(page);
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(progressBar(page)).toBeVisible();
}

async function continueOn(page: Page) {
  await feedback(page).getByRole('button', { name: 'Continue' }).click();
  await expect(feedback(page)).toHaveCount(0);
}

async function matchPairs(page: Page) {
  const e = exercise(page);
  for (const p of WARM_PAIRS) {
    await e.getByRole('button', { name: p.ko, exact: true }).click();
    await e.getByRole('button', { name: p.en, exact: true }).click();
  }
}

/** Skips the current exercise with "Already know"; after the last one the summary counts as moved on. */
async function skipWithAlreadyKnow(page: Page) {
  const before = Number(await progressBar(page).getAttribute('aria-valuenow'));
  const done = page.getByRole('heading', { level: 1, name: 'Lesson done' });
  const movedOn = async () =>
    (await done.isVisible()) ||
    Number((await progressBar(page).getAttribute('aria-valuenow', { timeout: 500 }).catch(() => null)) ?? NaN) > before;
  await expect(async () => {
    if (!(await movedOn())) {
      await flagGroup(page).getByRole('button', { name: 'Already know' }).click({ timeout: 2_000 });
    }
    await expect.poll(movedOn, { timeout: 2_000 }).toBe(true);
  }).toPass({ timeout: 15_000 });
}

async function skip(page: Page, n: number) {
  for (let i = 0; i < n; i++) await skipWithAlreadyKnow(page);
}

/** Types into the answer field and taps Check (or "Check again"). */
async function typeAndCheck(page: Page, text: string) {
  await typingField(page).fill(text);
  await exercise(page).getByRole('button', { name: /^Check/ }).click();
}

// ── Mark a word you don't know ───────────────────────────────────────────────

test.describe('mark a word you don’t know', () => {
  test('the marker makes words tappable; Save to practise sends my_words, practise_more and a note; a second tap removes it', async ({
    page,
  }, testInfo) => {
    const { writes, errors } = await setup(page);
    await startDemo(page);
    await skip(page, 2); // → e03 speak_repeat 안녕하세요. 반가워요.
    await expect(exercise(page).locator('.ko-big')).toHaveText('안녕하세요. 반가워요.');

    const marker = page.getByRole('button', { name: "Mark words I don't know" });
    await expect(marker).toHaveAttribute('aria-pressed', 'false');
    // Words are plain text until the marker is on.
    await expect(exercise(page).locator('.ko-word')).toHaveCount(0);
    await marker.click();
    await expect(marker).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.marking-hint')).toBeVisible();
    const word = exercise(page).getByRole('button', { name: '반가워요', exact: true });
    await expect(word).toBeVisible();

    await word.click();
    const card = page.getByRole('dialog', { name: 'Word: 반가워요' });
    await expect(card).toBeVisible();
    await expect(card.locator('.word-pop-meaning')).toContainText('nice to meet you');
    await page.screenshot({ path: testInfo.outputPath('word-card.png') });
    const save = card.getByRole('button', { name: 'Save to practise' });
    await save.click();
    const saved = card.getByRole('button', { name: /Saved/ });
    await expect(saved).toHaveAttribute('aria-pressed', 'true');

    await expect
      .poll(() => writes.rows('my_words').map((r) => [r.hangul, r.source, r.matched_word_id, r.lesson_id]), {
        timeout: 10_000,
      })
      .toEqual([['반가워요', 'lesson', 'w0008', null]]);
    await expect
      .poll(() => notes(writes, 'unknown_word').map((n) => [n.exercise_id, n.refs, n.text]), { timeout: 10_000 })
      .toEqual([['e03', ['word:w0008'], '반가워요 = nice to meet you; good to see you']]);
    await expect.poll(() => lastProgress(writes, 'w0008')?.flag, { timeout: 10_000 }).toBe('practise_more');
    const rowId = writes.rows('my_words')[0]!.id as string;

    // Tapping it again removes it: the my_words row is deleted by its own id and the flag is undone.
    await saved.click();
    await expect(card.getByRole('button', { name: 'Save to practise' })).toHaveAttribute('aria-pressed', 'false');
    await expect.poll(() => writes.deletes('my_words'), { timeout: 10_000 }).toEqual([{ id: `in.(${rowId})` }]);
    await expect
      .poll(() => notes(writes, 'other').map((n) => String(n.text)), { timeout: 10_000 })
      .toEqual([expect.stringContaining('Un-marked 반가워요')]);
    // w0008 goes back exactly to before the save ("Already know" from e01), not practise_more.
    await expect.poll(() => lastProgress(writes, 'w0008')?.flag, { timeout: 10_000 }).toBe('known');

    await card.getByRole('button', { name: 'Close' }).click();
    await expect(card).toHaveCount(0);
    // The marker turns off on the next exercise.
    await skipWithAlreadyKnow(page);
    await expect(marker).toHaveAttribute('aria-pressed', 'false');
    // No attempt was recorded for e03 (it was skipped with Already know).
    expect(attempts(writes)).toEqual([]);
    expect(errors).toEqual([]);
  });

  test('a saved word comes back at the end under "Words you saved" and is listed in the summary', async ({ page }) => {
    test.setTimeout(90_000);
    const { writes, errors } = await setup(page);
    await startDemo(page);
    await skip(page, 2); // → e03
    await page.getByRole('button', { name: "Mark words I don't know" }).click();
    await exercise(page).getByRole('button', { name: '안녕하세요', exact: true }).click();
    const card = page.getByRole('dialog', { name: 'Word: 안녕하세요' });
    await card.getByRole('button', { name: 'Save to practise' }).click();
    await expect(card.getByRole('button', { name: /Saved/ })).toBeVisible();
    await card.getByRole('button', { name: 'Close' }).click();
    // Once saved, the word stays highlighted with the marker off.
    await page.getByRole('button', { name: "Mark words I don't know" }).click();
    await expect(exercise(page).locator('.ko-word-saved')).toHaveText('안녕하세요');

    await skip(page, 13); // e03 … e15
    await expect(page.locator('.lesson-section-label')).toHaveText('Words you saved');
    await expect(exercise(page).getByRole('radio', { name: 'hello', exact: true })).toBeVisible();
    await exercise(page).getByRole('radio', { name: 'hello', exact: true }).click();
    await exercise(page).getByRole('button', { name: 'Check' }).click();
    await expect(feedback(page).locator('.feedback-title')).toHaveText('Correct!');
    await continueOn(page);

    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Lesson done');
    await expect(page.locator('.lesson-summary-saved .lesson-summary-ko')).toHaveText(['안녕하세요']);
    await expect.poll(() => attempts(writes).map((a) => [a.exercise_id, a.correct]), { timeout: 10_000 }).toEqual([
      [expect.stringMatching(/^saved-1-/), true], // the id carries a per-lesson hash
    ]);
    expect(errors).toEqual([]);
  });
});

// ── Can't speak / listen now ─────────────────────────────────────────────────

test.describe('skip speaking or listening for now', () => {
  test('Can’t speak now and Can’t listen now skip with no penalty, pause for an hour, send skipped notes and show in Settings', async ({
    page,
  }, testInfo) => {
    test.setTimeout(90_000);
    const { writes, errors } = await setup(page);
    await startDemo(page);
    await skip(page, 2); // → e03 speak_repeat
    await expect(exercise(page).locator('.ko-big')).toHaveText('안녕하세요. 반가워요.');
    // A speaking exercise offers only "Can't speak now"; a typing one offers neither.
    await expect(page.getByRole('button', { name: 'Can’t listen now' })).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath('cant-speak.png') });

    await page.getByRole('button', { name: 'Can’t speak now' }).click();
    await expect(toast(page)).toContainText('Can’t speak now? Speaking exercises are off for 1 hour.');
    // e03 is skipped (not answered, no retry): e04 new_word is next.
    await expect(exercise(page).locator('.ko-big')).toHaveText('이름');
    const pauses = await page.evaluate(() => JSON.parse(localStorage.getItem('kdf-pauses') ?? '{}') as Record<string, unknown>);
    expect(Object.keys(pauses)).toContain('speaking');
    await expect
      .poll(() => notes(writes, 'skipped').map((n) => [n.exercise_id, n.text, n.refs]), { timeout: 10_000 })
      .toEqual([['e03', 'speaking', ['word:w0001', 'word:w0008']]]);

    await exercise(page).getByRole('button', { name: 'Got it' }).click();
    await continueOn(page); // the formal tip
    await exercise(page).getByRole('button', { name: 'Got it' }).click(); // e05 뭐
    // e06 listen_choose: only "Can't listen now".
    await expect(exercise(page).getByText('What do you hear?')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Can’t speak now' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Can’t listen now' }).click();
    await expect(toast(page)).toContainText('Can’t listen now? Listening exercises are off for 1 hour.');
    await expect(exercise(page)).toContainText('제 이름은 지수'); // e07 choose_form
    await expect
      .poll(() => notes(writes, 'skipped').map((n) => [n.exercise_id, n.text]), { timeout: 10_000 })
      .toEqual([
        ['e03', 'speaking'],
        ['e06', 'listening'],
      ]);

    // e07–e12, then the dialogue: it still asks for the replies but not to say them, and has no skip button.
    await skip(page, 6);
    await expect(page.locator('.lesson-section-label')).toHaveText('Role-play: meeting a colleague');
    await expect(page.getByRole('button', { name: /Can’t (speak|listen) now/ })).toHaveCount(0);
    for (const reply of ['저도 반가워요. 이름이 뭐예요?', '아니요, 한국 사람이 아니에요.', '네, 감사합니다.']) {
      const radio = exercise(page).getByRole('radio', { name: reply, exact: true });
      await expect(radio).toBeEnabled({ timeout: 10_000 });
      await radio.click();
      await exercise(page).getByRole('button', { name: 'Check' }).click();
    }
    await expect(feedback(page).locator('.feedback-title')).toHaveText('Correct!');
    await expect(exercise(page).locator('.dialogue-say')).toHaveCount(0);
    await continueOn(page);
    // e14 (speaking) and e15 (speaking + listening) are skipped: the lesson is done.
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Lesson done');
    // Exercises a pause skipped on its own are sent as skipped notes too (once each), and so is
    // the dialogue's left-out "say it" step (e13).
    await expect
      .poll(() => notes(writes, 'skipped').map((n) => [n.exercise_id, n.text]), { timeout: 10_000 })
      .toEqual([
        ['e03', 'speaking'],
        ['e06', 'listening'],
        ['e13', 'speaking'],
        ['e14', 'speaking'],
        ['e15', 'speaking'],
      ]);

    await expect.poll(() => attempts(writes).map((a) => a.exercise_id), { timeout: 10_000 }).toEqual(['e04', 'e05', 'e13']);
    // The dialogue was only read (its say-it step was left out): no speaking credit.
    expect(attempts(writes).find((a) => a.exercise_id === 'e13')).toMatchObject({
      skill: 'reading',
      detail: expect.objectContaining({ speaking_skipped: true }),
    });

    // Settings shows both pauses with Resume.
    await page.goto('./#/settings');
    const section = page.locator('section[aria-labelledby="settings-pauses"]');
    await expect(section).toContainText(/Speaking exercises paused until \d\d:\d\d/);
    await expect(section).toContainText(/Listening exercises paused until \d\d:\d\d/);
    await section.getByRole('button', { name: 'Resume' }).first().click();
    await expect(section).toContainText('Speaking exercises are on');
    await expect(section.getByRole('button', { name: 'Resume' })).toHaveCount(1);
    await page.screenshot({ path: testInfo.outputPath('settings-pauses.png'), fullPage: true });

    // The lesson start screen has the same two switches.
    await openDemo(page);
    const speaking = page.getByRole('switch', { name: /^Speaking/ });
    const listening = page.getByRole('switch', { name: /^Listening/ });
    await expect(speaking).toHaveAttribute('aria-checked', 'true');
    await expect(listening).toHaveAttribute('aria-checked', 'false');
    await expect(listening).toContainText(/Off until \d\d:\d\d/);
    await listening.click();
    await expect(listening).toHaveAttribute('aria-checked', 'true');
    await speaking.click();
    await expect(speaking).toHaveAttribute('aria-checked', 'false');
    // Speaking off from the start: the first speaking exercise (e03) is left out.
    await page.getByRole('button', { name: 'Start', exact: true }).click();
    await skip(page, 2);
    await expect(exercise(page).locator('.ko-big')).toHaveText('이름');
    expect(errors).toEqual([]);
  });
});

// ── Undo ─────────────────────────────────────────────────────────────────────

test.describe('every flag can be undone', () => {
  test('a pressed flag clears on a second tap; an answer given after the flag is kept', async ({ page }) => {
    const { writes, errors } = await setup(page);
    await startDemo(page);
    const more = flagGroup(page).getByRole('button', { name: 'Practise more next time' });
    await more.click();
    await expect(more).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => lastProgress(writes, 'w0008')?.flag, { timeout: 10_000 }).toBe('practise_more');

    // Answer e01, then undo the flag in the feedback bar: the answer stays, only the flag goes.
    await matchPairs(page);
    await expect(feedback(page).locator('.feedback-title')).toHaveText('Correct!');
    const barMore = feedback(page).getByRole('button', { name: 'Practise more next time' });
    await expect(barMore).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => lastProgress(writes, 'w0008')?.correct_count, { timeout: 10_000 }).toBe(1);
    await barMore.click();
    await expect(barMore).toHaveAttribute('aria-pressed', 'false');
    await expect(toast(page)).toContainText('Undone');
    await expect
      .poll(() => ({ flag: lastProgress(writes, 'w0008')?.flag, correct: lastProgress(writes, 'w0008')?.correct_count }), {
        timeout: 10_000,
      })
      .toEqual({ flag: null, correct: 1 });
    expect(writes.deletes('item_progress')).toEqual([]);
    expect(errors).toEqual([]);
  });

  test('a flag on the next item closes the "Already know" Undo, so it can never undo the wrong item', async ({ page }) => {
    const { writes, errors } = await setup(page);
    await startDemo(page);
    await flagGroup(page).getByRole('button', { name: 'Already know' }).click();
    await expect(exercise(page)).toContainText("I'm a doctor."); // e02
    await expect(toast(page).getByRole('button', { name: 'Undo' })).toBeVisible();
    const tooEasy = flagGroup(page).getByRole('button', { name: 'Too easy' });
    await tooEasy.click();
    await expect(tooEasy).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('button', { name: 'Undo' })).toHaveCount(0);
    await expect.poll(() => lastProgress(writes, 'w0015')?.flag, { timeout: 10_000 }).toBe('too_easy');
    expect(errors).toEqual([]);
  });

  test('"Already know" before answering skips with an Undo that brings the exercise back', async ({ page }) => {
    const { writes, errors } = await setup(page);
    await startDemo(page);
    await flagGroup(page).getByRole('button', { name: 'Already know' }).click();
    await expect(exercise(page)).toContainText("I'm a doctor."); // e02
    await expect(toast(page)).toContainText('Skipped: you already know this.');
    await expect.poll(() => lastProgress(writes, 'w0008')?.flag, { timeout: 10_000 }).toBe('known');

    await toast(page).getByRole('button', { name: 'Undo' }).click();
    await expect(exercise(page).getByText('Match the pairs')).toBeVisible();
    await expect(progressBar(page)).toHaveAttribute('aria-valuenow', '0');
    await expect(flagGroup(page).getByRole('button', { name: 'Already know' })).toHaveAttribute('aria-pressed', 'false');
    // The items had no progress before, so their rows are removed again.
    await expect
      .poll(() => writes.deletes('item_progress').map((d) => d.item_id).sort(), { timeout: 10_000 })
      .toEqual(['eq.w0008', 'eq.w0013', 'eq.w0014', 'eq.w0015', 'eq.w0031']);
    expect(errors).toEqual([]);
  });
});

// ── Half-right typing ────────────────────────────────────────────────────────

test.describe('typing: small mistakes are half right', () => {
  test('a small slip (져는 for 저는) shows Almost with the slip marked; fixing it saves partial: true', async ({
    page,
  }, testInfo) => {
    const { writes, errors } = await setup(page);
    await startDemo(page);
    await skip(page, 11); // → e12 translate_type
    await expect(exercise(page)).toContainText("I'm not a teacher.");

    await typeAndCheck(page, '져는 선생님이 아니에요.');
    const almost = exercise(page).locator('.translate-type-almost');
    await expect(almost).toContainText('Almost! Fix the small mistake and try again.');
    await expect(almost.locator('mark.typing-slip')).toHaveText(['저']);
    await expect(almost.locator('.translate-type-almost-answer')).toHaveText('저는 선생님이 아니에요.');
    await expect(almost).toContainText('Try 2 of 3');
    await expect(feedback(page)).toHaveCount(0);
    // The text stays in the field to fix, and the button says Check again.
    await expect(typingField(page)).toHaveValue('져는 선생님이 아니에요.');
    await expect(exercise(page).getByRole('button', { name: 'Check again' })).toBeEnabled();
    await page.screenshot({ path: testInfo.outputPath('typing-almost.png') });

    await typeAndCheck(page, '저는 선생님이 아니에요.');
    await expect(feedback(page).locator('.feedback-title')).toHaveText('Right, after a small fix');
    await expect.poll(() => attempts(writes).filter((a) => a.exercise_id === 'e12').length, { timeout: 10_000 }).toBe(1);
    const [e12] = attempts(writes).filter((a) => a.exercise_id === 'e12');
    expect(e12).toMatchObject({ correct: true, partial: true, answer_given: '저는 선생님이 아니에요.' });
    expect(e12?.detail).toMatchObject({ partial: true, firstTry: '져는 선생님이 아니에요.', tries: 2 });
    // Fixed in the lesson, so it is not practised again today (the scheduler brings it back tomorrow).
    await expect(progressBar(page)).toHaveAttribute('aria-valuemax', '15');
    expect(errors).toEqual([]);
  });

  test('after 3 tries the answer is shown and it counts as wrong; a plain mistake ends at once', async ({ page }) => {
    const { writes, errors } = await setup(page);
    await startDemo(page);
    await skip(page, 11); // → e12
    for (let i = 0; i < 2; i++) {
      await typeAndCheck(page, '져는 선생님이 아니에요.');
      await expect(exercise(page).locator('.translate-type-almost')).toContainText(`Try ${i + 2} of 3`);
    }
    await typeAndCheck(page, '져는 선생님이 아니에요.');
    await expect(feedback(page).locator('.feedback-title')).toHaveText('Not quite');
    await expect(feedback(page).locator('.feedback-answer')).toContainText('저는 선생님이 아니에요.');
    await expect.poll(() => attempts(writes).filter((a) => a.exercise_id === 'e12').length, { timeout: 10_000 }).toBe(1);
    const [e12] = attempts(writes).filter((a) => a.exercise_id === 'e12');
    expect(e12).toMatchObject({ correct: false, partial: false });
    expect(e12?.detail).toMatchObject({ partial_tries: 3 });
    await continueOn(page);

    // The retry at the end: a particle mistake (선생님가) is not a small slip, so it is wrong at once.
    await skip(page, 3); // e13–e15
    await expect(page.locator('.lesson-section-label')).toHaveText('Practise again');
    await typeAndCheck(page, '저는 선생님가 아니에요.');
    await expect(feedback(page).locator('.feedback-title')).toHaveText('Not quite');
    await expect(exercise(page).locator('.translate-type-almost')).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test('one Help button: no Show hint on typing; Help gives the hint, then the answer', async ({ page }) => {
    const { writes, errors } = await setup(page);
    await startDemo(page);
    await skip(page, 11); // → e12
    await expect(page.getByRole('button', { name: 'Show hint' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Help', exact: true }).click();
    const panel = page.getByRole('region', { name: 'Help' });
    await expect(panel.locator('.help-hint')).toContainText('선생님 ends in a consonant, so it takes 이.');
    await expect(panel.locator('.help-answer')).toHaveCount(0);
    await panel.getByRole('button', { name: 'Show answer' }).click();
    await expect(panel.locator('.help-answer')).toContainText('저는 선생님이 아니에요.');
    await typeAndCheck(page, '저는 선생님이 아니에요.');
    await expect(feedback(page).locator('.feedback-title')).toHaveText('Answered with help');
    await expect.poll(() => attempts(writes).filter((a) => a.exercise_id === 'e12').length, { timeout: 10_000 }).toBe(1);
    expect(attempts(writes).find((a) => a.exercise_id === 'e12')).toMatchObject({ correct: false, helped: true });
    expect(errors).toEqual([]);
  });
});

// ── Sound effects ────────────────────────────────────────────────────────────

test.describe('sound effects', () => {
  test('play on taps while the switch is on; the Settings switch turns them off and is saved', async ({ page }) => {
    const { writes, errors } = await setup(page);
    await page.goto('./#/settings');
    const sw = page.getByRole('switch', { name: 'Sound effects' });
    await expect(sw).toBeChecked();

    // On: picking and checking answers makes sounds.
    await startDemo(page);
    const before = await sfxCount(page);
    await matchPairs(page);
    await expect(feedback(page)).toBeVisible();
    // Playwright's WebKit build on Windows has no Web Audio: the effects are then a silent no-op (no errors).
    const webAudio = await page.evaluate(() => 'AudioContext' in window || 'webkitAudioContext' in window);
    if (webAudio) await expect.poll(() => sfxCount(page)).toBeGreaterThan(before);

    // Off: saved in settings (synced in prefs) and nothing plays any more.
    await page.goto('./#/settings');
    await sw.click();
    await expect(sw).not.toBeChecked();
    await expect
      .poll(
        () =>
          writes
            .rows('settings')
            .map((r) => (r.prefs as Record<string, unknown> | undefined)?.soundEffects)
            .at(-1),
        { timeout: 10_000 },
      )
      .toBe(false);
    await page.reload();
    await expect(page.getByRole('switch', { name: 'Sound effects' })).not.toBeChecked();
    await startDemo(page);
    const off = await sfxCount(page);
    await matchPairs(page);
    await expect(feedback(page)).toBeVisible();
    await page.waitForTimeout(300);
    expect(await sfxCount(page)).toBe(off);
    expect(errors).toEqual([]);
  });
});

// ── Press feedback ───────────────────────────────────────────────────────────

test.describe('press feedback', () => {
  test('a press squishes and ripples inside the button, and the tap still works', async ({ page, isMobile }) => {
    const { errors } = await setup(page);
    await openDemo(page);
    const start = page.getByRole('button', { name: 'Start', exact: true });
    if (!isMobile) {
      await start.scrollIntoViewIfNeeded();
      await settleAnimations(page);
      const box = (await start.boundingBox())!;
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await expect(start).toHaveClass(/is-pressing/);
      await expect(start.locator('.press-ripple')).toHaveCount(1);
      await page.mouse.up();
    } else {
      await start.tap();
    }
    await expect(progressBar(page)).toBeVisible();
    await expect(page.locator('.is-pressing')).toHaveCount(0, { timeout: 2_000 });
    await expect(page.locator('.press-ripple')).toHaveCount(0, { timeout: 3_000 });

    // Quick taps on match items and tiles all land (no tap is swallowed by the press effect).
    await matchPairs(page);
    await expect(feedback(page).locator('.feedback-title')).toHaveText('Correct!');
    await continueOn(page);
    const radio = exercise(page).getByRole('radio', { name: '예요', exact: true });
    if (isMobile) await radio.tap();
    else await radio.click();
    await expect(radio).toHaveAttribute('aria-checked', 'true');
    expect(errors).toEqual([]);
  });

  test('under reduced motion a press adds no squish or ripple', async ({ page, isMobile }) => {
    test.skip(isMobile, 'mouse press');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const { errors } = await setup(page);
    await openDemo(page);
    const start = page.getByRole('button', { name: 'Start', exact: true });
    await start.scrollIntoViewIfNeeded();
    const box = (await start.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(100);
    await expect(start).not.toHaveClass(/is-pressing/);
    await expect(start.locator('.press-ripple')).toHaveCount(0);
    await page.mouse.up();
    await expect(progressBar(page)).toBeVisible();
    expect(errors).toEqual([]);
  });
});
