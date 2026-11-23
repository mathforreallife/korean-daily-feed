// End-to-end tests for the lesson player (PLAN step 5), using the demo lesson
// at #/lesson/demo (src/data/demo-lesson.json). Supabase is mocked: writes to
// /rest/v1/attempts and /rest/v1/item_progress are recorded so tests can
// assert what was saved. speechSynthesis is replaced by a fake that records
// every utterance and ends it at once; getUserMedia and speech recognition are
// spied on so "no audio or mic before a tap" can be checked.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { FAKE_SUPABASE_URL, signedIn } from './fixtures';

// ── Types of what the app sends ──────────────────────────────────────────────

interface AttemptRow {
  id: string;
  lesson_id: string | null;
  exercise_id: string;
  item_ids: string[];
  skill: string;
  correct: boolean;
  answer_given: string;
  ms: number;
}

interface ProgressRow {
  item_type: string;
  item_id: string;
  flag: string | null;
}

interface Recorder {
  attempts: AttemptRow[];
  progress: ProgressRow[];
}

interface SpeechCall {
  text: string;
  lang: string;
  volume: number;
  afterGesture: boolean;
}

// ── Setup ────────────────────────────────────────────────────────────────────

/** Records POSTs to the Supabase REST API (attempts, item_progress) and answers them like PostgREST. */
async function recordWrites(page: Page): Promise<Recorder> {
  const rec: Recorder = { attempts: [], progress: [] };
  // Registered after signedIn()'s catch-all, so this one wins for /rest/v1/.
  await page.route(`${FAKE_SUPABASE_URL}/rest/v1/**`, async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (req.method() === 'POST') {
      const body = req.postDataJSON() as unknown;
      const rows = (Array.isArray(body) ? body : [body]) as Record<string, unknown>[];
      if (path === '/rest/v1/attempts') rec.attempts.push(...(rows as unknown as AttemptRow[]));
      if (path === '/rest/v1/item_progress') rec.progress.push(...(rows as unknown as ProgressRow[]));
      return route.fulfill({ status: 201, body: '' });
    }
    if (req.method() === 'PATCH') return route.fulfill({ status: 204, body: '' });
    return route.fulfill({ json: [] });
  });
  return rec;
}

/** Fake speechSynthesis + spies on getUserMedia / speech recognition, installed before any app code runs. */
async function installAudioSpies(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown> & Window;
    const speech: unknown[] = [];
    const mic: unknown[] = [];
    let gesture = false;
    w.__speech = speech;
    w.__mic = mic;
    const mark = (e: Event) => {
      if (e.isTrusted) gesture = true;
    };
    for (const t of ['pointerdown', 'mousedown', 'touchstart', 'keydown', 'click']) {
      window.addEventListener(t, mark, true);
    }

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
        speech.push({ text: u.text, lang: u.lang, volume: u.volume, afterGesture: gesture });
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

    const md = navigator.mediaDevices;
    if (md?.getUserMedia) {
      const orig = md.getUserMedia.bind(md);
      md.getUserMedia = (c?: MediaStreamConstraints) => {
        mic.push({ kind: 'getUserMedia', afterGesture: gesture });
        return orig(c);
      };
    }
    class FakeRecognition {
      lang = '';
      start() {
        mic.push({ kind: 'recognition.start', afterGesture: gesture });
      }
      stop() {}
      abort() {}
      addEventListener() {}
      removeEventListener() {}
    }
    Object.defineProperty(window, 'webkitSpeechRecognition', { configurable: true, writable: true, value: FakeRecognition });
    Object.defineProperty(window, 'SpeechRecognition', { configurable: true, writable: true, value: FakeRecognition });
  });
}

function speechCalls(page: Page): Promise<SpeechCall[]> {
  return page.evaluate(() => (window as unknown as { __speech: SpeechCall[] }).__speech.slice());
}

function micCalls(page: Page): Promise<unknown[]> {
  return page.evaluate(() => (window as unknown as { __mic: unknown[] }).__mic.slice());
}

/** Collects page errors and console errors. Ignores failed loads while the test is deliberately offline. */
function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const text = m.text();
    if (/ERR_INTERNET_DISCONNECTED|Failed to load resource|network connection was lost|Load failed|Failed to fetch/i.test(text)) {
      return;
    }
    errors.push(`console: ${text}`);
  });
  return errors;
}

async function setup(page: Page) {
  await signedIn(page);
  const rec = await recordWrites(page);
  await installAudioSpies(page);
  const errors = collectErrors(page);
  return { rec, errors };
}

async function openDemo(page: Page) {
  await page.goto('./#/lesson/demo');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Saying what you are');
}

async function startDemo(page: Page) {
  await openDemo(page);
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(page.getByRole('progressbar', { name: 'Lesson progress' })).toBeVisible();
}

// ── Locators and actions ─────────────────────────────────────────────────────

const exercise = (page: Page) => page.locator('.lesson-exercise');
const feedback = (page: Page) => page.locator('.feedback-bar');
const flags = (page: Page) => page.getByRole('group', { name: 'Mark this item' });
const progressBar = (page: Page) => page.getByRole('progressbar', { name: 'Lesson progress' });

async function continueOn(page: Page) {
  await feedback(page).getByRole('button', { name: 'Continue' }).click();
  await expect(feedback(page)).toHaveCount(0);
}

async function expectFeedback(page: Page, correct: boolean, correctAnswer?: string) {
  const bar = feedback(page);
  await expect(bar).toBeVisible();
  await expect(bar.locator('.feedback-title')).toHaveText(correct ? 'Correct!' : 'Not quite');
  if (!correct && correctAnswer) {
    await expect(bar.locator('.feedback-answer')).toContainText(correctAnswer);
  }
}

async function matchPairs(page: Page, pairs: { ko: string; en: string }[], withMistake: boolean) {
  const e = exercise(page);
  await expect(e.getByText('Match the pairs')).toBeVisible();
  if (withMistake) {
    await e.getByRole('button', { name: pairs[0]!.ko, exact: true }).click();
    await e.getByRole('button', { name: pairs[1]!.en, exact: true }).click();
    await expect(e.locator('.match-status')).toHaveText('1 mistake');
  }
  for (const p of pairs) {
    await e.getByRole('button', { name: p.ko, exact: true }).click();
    await e.getByRole('button', { name: p.en, exact: true }).click();
  }
}

async function chooseOption(page: Page, option: string) {
  const e = exercise(page);
  await e.getByRole('radio', { name: option, exact: true }).click();
  await expect(e.getByRole('radio', { name: option, exact: true })).toHaveAttribute('aria-checked', 'true');
  await e.getByRole('button', { name: 'Check' }).click();
}

async function buildTiles(page: Page, tiles: string[]) {
  const bank = exercise(page).getByRole('group', { name: 'Word tiles' });
  for (const t of tiles) await bank.getByRole('button', { name: t, exact: true }).click();
  await expect(exercise(page).getByRole('group', { name: 'Your answer' }).getByRole('button')).toHaveText(tiles);
  await exercise(page).getByRole('button', { name: 'Check' }).click();
}

async function typeAnswer(page: Page, text: string) {
  const input = exercise(page).getByRole('textbox', { name: 'Your answer in Korean' });
  await input.fill(text);
  await exercise(page).getByRole('button', { name: 'Check' }).click();
}

async function newWordGotIt(page: Page, ko: string, formal: string) {
  await expect(exercise(page).locator('.ko-big')).toHaveText(ko);
  await exercise(page).getByRole('button', { name: 'Got it' }).click();
  const bar = feedback(page);
  await expect(bar).toBeVisible();
  await expect(bar.locator('.feedback-title')).toHaveCount(0); // a new word card has no right/wrong
  await expect(bar.locator('.feedback-tip strong')).toHaveText('Formal way:');
  await expect(bar.locator('.feedback-tip')).toContainText(formal);
}

/** Skips the current exercise with "Already know" and waits for the progress bar to move. */
async function skipWithAlreadyKnow(page: Page) {
  const before = Number(await progressBar(page).getAttribute('aria-valuenow'));
  await flags(page).getByRole('button', { name: 'Already know' }).click();
  await expect(progressBar(page)).toHaveAttribute('aria-valuenow', String(before + 1));
}

// ── Per-screen checks ────────────────────────────────────────────────────────

interface ScreenReport {
  overflowX: number;
  smallTargets: string[];
  smallInputs: string[];
  latinInKorean: string[];
}

async function screenReport(page: Page): Promise<ScreenReport> {
  return page.evaluate(() => {
    const overflowX = document.documentElement.scrollWidth - document.documentElement.clientWidth;
    const visible = (el: Element) => {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none';
    };
    const smallTargets = [...document.querySelectorAll<HTMLElement>('a, button, input, select, textarea, [role="button"]')]
      .filter(visible)
      .map((el) => ({ el, r: el.getBoundingClientRect() }))
      .filter(({ r }) => r.height < 43.5 || r.width < 43.5)
      .map(({ el, r }) => `${(el.getAttribute('aria-label') ?? el.textContent ?? el.tagName).trim()} ${Math.round(r.width)}x${Math.round(r.height)}`);
    const smallInputs = [...document.querySelectorAll<HTMLElement>('input, textarea, select')]
      .filter(visible)
      .filter((el) => parseFloat(getComputedStyle(el).fontSize) < 16)
      .map((el) => `${el.getAttribute('aria-label') ?? el.tagName} ${getComputedStyle(el).fontSize}`);
    const latinInKorean = [...document.querySelectorAll<HTMLElement>('[lang="ko"]')]
      .filter(visible)
      .map((el) => (el.textContent ?? '').trim())
      .filter((t) => /[A-Za-z]/.test(t));
    return { overflowX, smallTargets, smallInputs, latinInKorean };
  });
}

/** Checks the current screen and stores problems instead of failing at once, so one run reports them all. */
async function checkScreen(page: Page, label: string, problems: string[], opts: { flags?: boolean } = {}) {
  const r = await screenReport(page);
  if (r.overflowX > 0) problems.push(`${label}: horizontal overflow ${r.overflowX}px`);
  for (const t of r.smallTargets) problems.push(`${label}: tap target under 44px: ${t}`);
  for (const t of r.smallInputs) problems.push(`${label}: input font under 16px: ${t}`);
  for (const t of r.latinInKorean) problems.push(`${label}: Latin letters in Korean text: ${t}`);
  if (opts.flags !== false) {
    const names = await flags(page).getByRole('button').allTextContents();
    if (names.join('|') !== 'Already know|Too easy|Practise more next time') {
      problems.push(`${label}: flag buttons are [${names.join(', ')}]`);
    }
  }
}

/** The Continue button must be fully on screen (not under the home indicator / below the fold). */
async function checkContinueOnScreen(page: Page, label: string, problems: string[]) {
  const box = await feedback(page).getByRole('button', { name: 'Continue' }).boundingBox();
  const vh = await page.evaluate(() => window.innerHeight);
  if (!box || box.y < 0 || box.y + box.height > vh + 0.5) {
    problems.push(`${label}: Continue not fully on screen (box ${JSON.stringify(box)}, viewport height ${vh})`);
  }
}

async function outboxCount(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      new Promise<number>((resolve, reject) => {
        const open = indexedDB.open('kdf-sync');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          if (!db.objectStoreNames.contains('outbox')) {
            db.close();
            resolve(0);
            return;
          }
          const count = db.transaction('outbox').objectStore('outbox').count();
          count.onsuccess = () => {
            resolve(count.result);
            db.close();
          };
          count.onerror = () => reject(count.error);
        };
      }),
  );
}

function uniqueAttempts(rec: Recorder): AttemptRow[] {
  const byId = new Map<string, AttemptRow>();
  for (const a of rec.attempts) byId.set(a.id, a);
  return [...byId.values()];
}

// ── Tests ────────────────────────────────────────────────────────────────────

test.describe('lesson player (demo lesson)', () => {
  test('plays every exercise type, re-queues wrong answers and shows the summary', async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    const { rec, errors } = await setup(page);
    const problems: string[] = [];

    await openDemo(page);
    await checkScreen(page, 'start screen', problems, { flags: false });
    await page.screenshot({ path: testInfo.outputPath('start.png'), fullPage: true });
    await page.getByRole('button', { name: 'Start', exact: true }).click();
    await expect(page.getByRole('navigation', { name: 'Main' })).toHaveCount(0); // full screen
    await expect(progressBar(page)).toHaveAttribute('aria-valuemax', '15');

    const shot = (name: string) => page.screenshot({ path: testInfo.outputPath(`${name}.png`) });

    // e01 match_pairs: one mistake → wrong
    await expect(page.locator('.lesson-section-label')).toHaveText('Warm-up');
    await checkScreen(page, 'e01 match_pairs', problems);
    const warmPairs = [
      { ko: '네', en: 'yes' },
      { ko: '아니요', en: 'no' },
      { ko: '감사합니다', en: 'thank you' },
      { ko: '안녕하세요', en: 'hello' },
    ];
    await matchPairs(page, warmPairs, true);
    await expectFeedback(page, false, '네 = yes');
    await checkContinueOnScreen(page, 'e01 feedback', problems);
    await checkScreen(page, 'e01 feedback', problems);
    await shot('e01-feedback');
    await continueOn(page);
    await expect(progressBar(page)).toHaveAttribute('aria-valuemax', '16');

    // e02 choose_form: wrong (look-alike 가세요)
    await checkScreen(page, 'e02 choose_form', problems);
    await chooseOption(page, '가세요');
    await expectFeedback(page, false, '안녕히 계세요.');
    await expect(exercise(page).locator('.choose-form-explanation')).toBeVisible();
    await checkContinueOnScreen(page, 'e02 feedback', problems);
    await continueOn(page);

    // e03 speak_repeat: self-graded right
    await checkScreen(page, 'e03 speak_repeat', problems);
    await expect(exercise(page).locator('.ko-big')).toHaveText('안녕히 계세요.');
    await exercise(page).getByRole('button', { name: 'I said it' }).click();
    await expectFeedback(page, true);
    await continueOn(page);

    // e04–e06 new_word with "Formal way:" tips
    await expect(page.locator('.lesson-section-label')).toHaveText('New words');
    await checkScreen(page, 'e04 new_word', problems);
    await shot('e04-new-word');
    await newWordGotIt(page, '학생', '저는 학생입니다.');
    await checkContinueOnScreen(page, 'e04 formal tip', problems);
    await shot('e04-formal-tip');
    await continueOn(page);
    await newWordGotIt(page, '선생님', '선생님입니까?');
    await continueOn(page);
    await newWordGotIt(page, '회사원', '저는 회사원입니다.');
    await continueOn(page);

    // e07 listen_choose: right
    await checkScreen(page, 'e07 listen_choose', problems);
    await chooseOption(page, "I'm a student.");
    await expectFeedback(page, true);
    await continueOn(page);

    // e08 choose_form: right
    await chooseOption(page, '이에요');
    await expectFeedback(page, true);
    await continueOn(page);

    // e09 tile_build en→ko: wrong look-alike tile 학생예요
    await expect(page.locator('.lesson-section-label')).toHaveText('Build and translate');
    await checkScreen(page, 'e09 tile_build', problems);
    await shot('e09-tiles');
    await buildTiles(page, ['안녕하세요', '저도', '학생예요']);
    await expectFeedback(page, false, '안녕하세요, 저도 학생이에요.');
    await continueOn(page);

    // e10 tile_build ko→en: right
    await checkScreen(page, 'e10 tile_build', problems);
    await buildTiles(page, ['Are', 'you', 'a', 'teacher']);
    await expectFeedback(page, true);
    await continueOn(page);

    // e11 match_pairs: right
    await matchPairs(
      page,
      [
        { ko: '학생', en: 'student' },
        { ko: '선생님', en: 'teacher' },
        { ko: '회사원', en: 'office worker' },
        { ko: '네', en: 'yes' },
      ],
      false,
    );
    await expectFeedback(page, true);
    await continueOn(page);

    // e12 translate_type: wrong
    await checkScreen(page, 'e12 translate_type', problems);
    await exercise(page).getByRole('button', { name: 'Show hint' }).click();
    await expect(exercise(page).locator('.translate-type-hint-text')).toBeVisible();
    await shot('e12-typing');
    await typeAnswer(page, '선생님이에요?');
    await expectFeedback(page, false, '회사원이에요?');
    await continueOn(page);

    // e13 speak_repeat: right
    await expect(page.locator('.lesson-section-label')).toHaveText('Say it');
    await exercise(page).getByRole('button', { name: 'I said it' }).click();
    await expectFeedback(page, true);
    await continueOn(page);

    // e14 speak_respond: example answer toggle, then right
    await checkScreen(page, 'e14 speak_respond', problems);
    await exercise(page).getByRole('button', { name: 'Show an example answer' }).click();
    await expect(exercise(page).locator('.speak-respond-model')).toContainText('아니요, 저는 회사원이에요.');
    await exercise(page).getByRole('button', { name: 'I said it' }).click();
    await expectFeedback(page, true);
    await continueOn(page);

    // e15 listen_repeat_chain: hands-free, finishes and reports by itself
    await checkScreen(page, 'e15 listen_repeat_chain', problems);
    await exercise(page).getByRole('button', { name: 'Start' }).click();
    await expect(exercise(page).locator('.lrc-done')).toBeVisible({ timeout: 30_000 });
    await expectFeedback(page, true);
    await continueOn(page);

    // The four wrong ones come back under "Practise again", in order.
    await expect(page.locator('.lesson-section-label')).toHaveText('Practise again');
    await matchPairs(page, warmPairs, false);
    await expectFeedback(page, true);
    await continueOn(page);
    await expect(page.locator('.lesson-section-label')).toHaveText('Practise again');
    await chooseOption(page, '계세요');
    await expectFeedback(page, true);
    await continueOn(page);
    await buildTiles(page, ['안녕하세요', '저도', '학생이에요']);
    await expectFeedback(page, true);
    await continueOn(page);
    await typeAnswer(page, '회사원이에요?');
    await expectFeedback(page, true);
    await feedback(page).getByRole('button', { name: 'Continue' }).click();

    // Summary
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Lesson done');
    const summary = page.locator('.lesson-summary');
    await expect(summary).toContainText('67%');
    await expect(summary).toContainText('8 of 12 right first time');
    await expect(summary).toContainText('4 exercises practised again.');
    await expect(summary.locator('.lesson-summary-ko')).toHaveText(['학생', '선생님', '회사원']);
    await checkScreen(page, 'summary', problems, { flags: false });
    await page.screenshot({ path: testInfo.outputPath('summary.png'), fullPage: true });

    // Attempts: 15 first tries + 4 retries, all synced.
    await expect.poll(() => uniqueAttempts(rec).length, { timeout: 15_000 }).toBe(19);
    const attempts = uniqueAttempts(rec);
    expect(attempts.every((a) => a.lesson_id === null)).toBe(true);
    const e02 = attempts.filter((a) => a.exercise_id === 'e02').map((a) => [a.correct, a.answer_given]);
    expect(e02).toEqual([
      [false, '가세요'],
      [true, '계세요'],
    ]);
    const e12 = attempts.filter((a) => a.exercise_id === 'e12').map((a) => [a.correct, a.answer_given]);
    expect(e12).toEqual([
      [false, '선생님이에요?'],
      [true, '회사원이에요?'],
    ]);
    expect(rec.progress.some((p) => p.item_type === 'word' && p.item_id === 'w0050')).toBe(true);

    await page.getByRole('button', { name: 'Done' }).click();
    await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();

    expect(errors).toEqual([]);
    expect(problems).toEqual([]);
  });

  test('the three flag buttons record flags; "Already know" skips or cancels a retry', async ({ page }) => {
    const { rec, errors } = await setup(page);
    await startDemo(page);

    const tooEasy = flags(page).getByRole('button', { name: 'Too easy' });
    const more = flags(page).getByRole('button', { name: 'Practise more next time' });
    const known = flags(page).getByRole('button', { name: 'Already know' });

    // e01 (refs w0001, w0002, w0005, w0008)
    await expect(tooEasy).toHaveAttribute('aria-pressed', 'false');
    await tooEasy.click();
    await expect(tooEasy).toHaveAttribute('aria-pressed', 'true');
    await expect
      .poll(() => rec.progress.some((p) => p.item_id === 'w0001' && p.flag === 'too_easy'), { timeout: 10_000 })
      .toBe(true);
    // Pressing it again records nothing new (it is aria-disabled, so force the click).
    const countAfterFirst = rec.progress.length;
    await tooEasy.click({ force: true });
    await page.waitForTimeout(500);
    expect(rec.progress.length).toBe(countAfterFirst);

    await more.click();
    await expect(more).toHaveAttribute('aria-pressed', 'true');
    await expect
      .poll(() => rec.progress.some((p) => p.item_id === 'w0008' && p.flag === 'practise_more'), { timeout: 10_000 })
      .toBe(true);

    // "Already know" before answering skips e01 without an attempt.
    await known.click();
    await expect(exercise(page).getByText('Choose the right form')).toBeVisible();
    await expect
      .poll(() => rec.progress.some((p) => p.item_id === 'w0001' && p.flag === 'known'), { timeout: 10_000 })
      .toBe(true);
    // Flags reset for the next exercise.
    for (const b of [known, tooEasy, more]) await expect(b).toHaveAttribute('aria-pressed', 'false');

    // e02 answered wrong → retry queued (16 items: 15 + 1). Already know then cancels the retry.
    await chooseOption(page, '가요');
    await expectFeedback(page, false);
    await expect(progressBar(page)).toHaveAttribute('aria-valuemax', '16');
    await known.click();
    await expect(known).toHaveAttribute('aria-pressed', 'true');
    await expect(progressBar(page)).toHaveAttribute('aria-valuemax', '15');
    await expect
      .poll(() => rec.progress.some((p) => p.item_id === 'w0010' && p.flag === 'known'), { timeout: 10_000 })
      .toBe(true);
    await continueOn(page);
    await expect(exercise(page).getByText('Listen, then say it')).toBeVisible();

    await expect.poll(() => uniqueAttempts(rec).map((a) => a.exercise_id), { timeout: 10_000 }).toEqual(['e02']);
    expect(errors).toEqual([]);
  });

  test('no audio or mic before the first tap; audio is unlocked inside the Start tap', async ({ page }) => {
    test.setTimeout(60_000);
    const { errors } = await setup(page);

    await page.goto('./');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('오늘의 한국어');
    await openDemo(page);
    await page.waitForTimeout(800);
    expect(await speechCalls(page)).toEqual([]);
    expect(await micCalls(page)).toEqual([]);

    await page.getByRole('button', { name: 'Start', exact: true }).click();
    const afterStart = await speechCalls(page);
    expect(afterStart.length).toBeGreaterThan(0);
    // The unlock utterance is silent and spoken during the tap.
    expect(afterStart[0]).toMatchObject({ volume: 0, afterGesture: true });

    // Skip to the chain (e15) and run it: English, then Korean, then Korean again for each step.
    for (let i = 0; i < 14; i++) await skipWithAlreadyKnow(page);
    await expect(exercise(page).getByText('Listen and repeat')).toBeVisible();
    const before = (await speechCalls(page)).length;
    await exercise(page).getByRole('button', { name: 'Start' }).click();
    await expect(exercise(page).locator('.lrc-done')).toBeVisible({ timeout: 30_000 });
    const chain = (await speechCalls(page)).slice(before).filter((c) => c.text.trim() !== '');
    expect(chain.map((c) => `${c.lang}:${c.text}`)).toEqual([
      'en-US:student',
      'ko-KR:학생',
      'ko-KR:학생',
      'en-US:Are you a teacher?',
      'ko-KR:선생님이에요?',
      'ko-KR:선생님이에요?',
      'en-US:I am an office worker.',
      'ko-KR:저는 회사원이에요.',
      'ko-KR:저는 회사원이에요.',
    ]);
    await expectFeedback(page, true);

    const all = await speechCalls(page);
    expect(all.filter((c) => !c.afterGesture)).toEqual([]);
    expect((await micCalls(page)).filter((c) => !(c as { afterGesture: boolean }).afterGesture)).toEqual([]);
    expect(errors).toEqual([]);
  });

  test('attempts made offline are queued and sync when back online', async ({ page, context }) => {
    const { rec, errors } = await setup(page);
    await startDemo(page);
    await page.waitForTimeout(300);

    await context.setOffline(true);
    // e01 and e02 answered right while offline
    await matchPairs(
      page,
      [
        { ko: '네', en: 'yes' },
        { ko: '아니요', en: 'no' },
        { ko: '감사합니다', en: 'thank you' },
        { ko: '안녕하세요', en: 'hello' },
      ],
      false,
    );
    await expectFeedback(page, true);
    await continueOn(page);
    await chooseOption(page, '계세요');
    await expectFeedback(page, true);
    await continueOn(page);
    await page.waitForTimeout(1500);
    expect(rec.attempts).toEqual([]);
    // 2 attempts + progress rows for their refs are waiting in the outbox.
    expect(await outboxCount(page)).toBeGreaterThanOrEqual(2);

    await context.setOffline(false);
    await expect
      .poll(() => uniqueAttempts(rec).map((a) => a.exercise_id).sort(), { timeout: 15_000 })
      .toEqual(['e01', 'e02']);
    await expect.poll(() => outboxCount(page), { timeout: 15_000 }).toBe(0);
    expect(errors).toEqual([]);
  });

  test('typing: nothing is graded while the Korean IME is composing', async ({ page }) => {
    const { rec, errors } = await setup(page);
    await startDemo(page);
    for (let i = 0; i < 11; i++) await skipWithAlreadyKnow(page);
    const input = exercise(page).getByRole('textbox', { name: 'Your answer in Korean' });
    await expect(input).toBeVisible();

    const fontSize = await input.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    expect(fontSize).toBeGreaterThanOrEqual(16);

    await input.focus();
    // Composition in progress: Enter (isComposing) must not grade.
    await input.evaluate((el: HTMLInputElement) => {
      el.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '' }));
      el.value = '회사원이에ㅇ';
      el.dispatchEvent(
        new InputEvent('input', { bubbles: true, isComposing: true, inputType: 'insertCompositionText', data: 'ㅇ' }),
      );
      el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, isComposing: true }));
    });
    await page.waitForTimeout(300);
    await expect(feedback(page)).toHaveCount(0);

    // Safari: compositionend first, then a keydown Enter with keyCode 229 that only commits the syllable.
    await input.evaluate((el: HTMLInputElement) => {
      el.value = '회사원이에요';
      el.dispatchEvent(
        new InputEvent('input', { bubbles: true, isComposing: true, inputType: 'insertCompositionText', data: '요' }),
      );
      el.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '요' }));
      const ev = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
      Object.defineProperty(ev, 'keyCode', { get: () => 229 });
      Object.defineProperty(ev, 'which', { get: () => 229 });
      el.dispatchEvent(ev);
    });
    await page.waitForTimeout(300);
    await expect(feedback(page)).toHaveCount(0);
    expect(uniqueAttempts(rec).some((a) => a.exercise_id === 'e12')).toBe(false);

    // Finish the sentence and press a real Enter: graded once, correct.
    await input.evaluate((el: HTMLInputElement) => {
      el.value = '회사원이에요?';
      el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: '?' }));
    });
    await expect(exercise(page).getByRole('button', { name: 'Check' })).toBeEnabled();
    await page.keyboard.press('Enter');
    await expectFeedback(page, true);
    await expect
      .poll(() => uniqueAttempts(rec).filter((a) => a.exercise_id === 'e12').map((a) => a.answer_given), {
        timeout: 10_000,
      })
      .toEqual(['회사원이에요?']);
    expect(errors).toEqual([]);
  });

  test('tiles: a tap moves a tile into the answer and back; the bank does not jump', async ({ page }, testInfo) => {
    const { errors } = await setup(page);
    await startDemo(page);
    for (let i = 0; i < 8; i++) await skipWithAlreadyKnow(page);

    const bank = exercise(page).getByRole('group', { name: 'Word tiles' });
    const answer = exercise(page).getByRole('group', { name: 'Your answer' });
    await expect(bank.getByRole('button')).toHaveCount(6);
    await expect(exercise(page).getByRole('button', { name: 'Check' })).toBeDisabled();

    const other = bank.getByRole('button', { name: '저도', exact: true });
    const otherBox = await other.boundingBox();

    await bank.getByRole('button', { name: '학생예요', exact: true }).click();
    await expect(answer.getByRole('button')).toHaveText(['학생예요']);
    await expect(bank.getByRole('button', { name: '학생예요', exact: true })).toHaveCount(0);
    expect.soft(await other.boundingBox(), 'bank tiles should not move when a tile is placed').toEqual(otherBox);
    await page.screenshot({ path: testInfo.outputPath('tile-placed.png') });

    await answer.getByRole('button', { name: '학생예요', exact: true }).click();
    await expect(answer.getByRole('button')).toHaveCount(0);
    await expect(bank.getByRole('button', { name: '학생예요', exact: true })).toBeVisible();

    // The look-alike fails; the answer is then read-only.
    await buildTiles(page, ['안녕하세요', '저는', '학생이에요']);
    await expectFeedback(page, false, '안녕하세요, 저도 학생이에요.');
    await expect(answer.getByRole('button').first()).toBeDisabled();
    expect(errors).toEqual([]);
  });

  test('closing asks first; cancelling stays in the lesson', async ({ page }) => {
    const { errors } = await setup(page);
    await startDemo(page);
    page.once('dialog', (d) => void d.dismiss());
    await page.getByRole('button', { name: 'Close lesson' }).click();
    await expect(progressBar(page)).toBeVisible();
    page.once('dialog', (d) => void d.accept());
    await page.getByRole('button', { name: 'Close lesson' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('오늘의 한국어');
    await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
    expect(errors).toEqual([]);
  });
});

// ── Desktop keyboard ─────────────────────────────────────────────────────────

/** Presses Tab until the focused element's accessible text matches, then returns. */
async function tabTo(page: Page, name: string, max = 40) {
  for (let i = 0; i < max; i++) {
    await page.keyboard.press('Tab');
    const label = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      return (el?.getAttribute('aria-label') ?? el?.textContent ?? '').trim();
    });
    if (label === name) return;
  }
  throw new Error(`Tab never reached "${name}"`);
}

async function expectFocused(locator: Locator) {
  await expect(locator).toBeFocused();
}

test.describe('lesson player with a keyboard (desktop)', () => {
  test.skip(({ isMobile }) => isMobile, 'desktop only');

  test('Tab, Space and Enter play the lesson; Enter continues; typing field is focused', async ({ page }) => {
    const { rec, errors } = await setup(page);
    await openDemo(page);
    await tabTo(page, 'Start');
    await page.keyboard.press('Enter');
    await expect(progressBar(page)).toBeVisible();

    // e01 match_pairs by keyboard
    for (const [ko, en] of [
      ['네', 'yes'],
      ['아니요', 'no'],
      ['감사합니다', 'thank you'],
      ['안녕하세요', 'hello'],
    ] as const) {
      await tabTo(page, ko);
      await page.keyboard.press('Space');
      await tabTo(page, en);
      await page.keyboard.press('Enter');
    }
    await expectFeedback(page, true);
    await expectFocused(feedback(page).getByRole('button', { name: 'Continue' }));
    await page.keyboard.press('Enter');
    await expect(feedback(page)).toHaveCount(0);

    // e02 choose_form
    await tabTo(page, '계세요');
    await page.keyboard.press('Space');
    await tabTo(page, 'Check');
    await page.keyboard.press('Enter');
    await expectFeedback(page, true);
    // Enter continues even after focus moves off Continue.
    await page.locator('.lesson-section-label').click();
    await page.keyboard.press('Enter');
    await expect(feedback(page)).toHaveCount(0);

    // e03 speak_repeat
    await tabTo(page, 'I said it');
    await page.keyboard.press('Enter');
    await expectFeedback(page, true);
    await page.keyboard.press('Enter');
    await expect(feedback(page)).toHaveCount(0);

    // e04 new_word: Got it, then Enter past the formal tip
    await tabTo(page, 'Got it');
    await page.keyboard.press('Enter');
    await expect(feedback(page).locator('.feedback-tip strong')).toHaveText('Formal way:');
    await page.keyboard.press('Enter');
    await expect(feedback(page)).toHaveCount(0);

    // Skip e05–e11 with the keyboard ("Already know")
    for (let i = 0; i < 7; i++) {
      const before = Number(await progressBar(page).getAttribute('aria-valuenow'));
      await tabTo(page, 'Already know');
      await page.keyboard.press('Enter');
      await expect(progressBar(page)).toHaveAttribute('aria-valuenow', String(before + 1));
    }

    // e12 translate_type: the field is focused on a PC; Enter checks
    const input = exercise(page).getByRole('textbox', { name: 'Your answer in Korean' });
    await expectFocused(input);
    await page.keyboard.insertText('회사원이세요?');
    await page.keyboard.press('Enter');
    await expectFeedback(page, true);
    await page.keyboard.press('Enter');
    await expect(feedback(page)).toHaveCount(0);
    await expect(page.locator('.lesson-section-label')).toHaveText('Say it');

    await expect.poll(() => uniqueAttempts(rec).map((a) => a.exercise_id).sort(), { timeout: 10_000 }).toEqual([
      'e01',
      'e02',
      'e03',
      'e04',
      'e12',
    ]);
    expect(errors).toEqual([]);
  });

  test.fixme('on-screen Korean keyboard and 2-beolsik mapping on the typing exercise (PLAN step 7)', async () => {
    // TranslateType.tsx has a TODO(step 7) for the on-screen keyboard; add this test when it lands.
  });
});

test.describe('flag buttons after answering', () => {
  test('move into the feedback bar and stay fully on screen', async ({ page }, testInfo) => {
    await setup(page);
    await startDemo(page);
    await skipWithAlreadyKnow(page); // e01 → e02 (choose_form)
    await chooseOption(page, '계세요');
    await expectFeedback(page, true);

    const group = feedback(page).getByRole('group', { name: 'Mark this item' });
    await expect(group).toBeVisible();
    await expect(flags(page)).toHaveCount(1); // only the copy in the bar
    const viewport = page.viewportSize()!;
    for (const name of ['Already know', 'Too easy', 'Practise more next time']) {
      const box = (await group.getByRole('button', { name }).boundingBox())!;
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
    }
    await page.screenshot({ path: testInfo.outputPath('feedback-with-flags.png') });
  });
});
