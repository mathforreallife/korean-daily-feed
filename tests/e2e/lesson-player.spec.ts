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
  helped: boolean;
  missed_refs: string[];
  detail: Record<string, unknown> | null;
}

interface ProgressRow {
  item_type: string;
  item_id: string;
  flag: string | null;
}

interface NoteRow {
  id: string;
  lesson_id: string | null;
  exercise_id: string | null;
  refs: string[];
  kind: string;
  text: string;
}

interface Recorder {
  attempts: AttemptRow[];
  progress: ProgressRow[];
  notes: NoteRow[];
  /** DELETEs: the table and the query filter (e.g. item_id=eq.w0008). */
  deletes: { table: string; filter: Record<string, string> }[];
}

interface SpeechCall {
  text: string;
  lang: string;
  volume: number;
  afterGesture: boolean;
}

// ── Setup ────────────────────────────────────────────────────────────────────

/** Records POSTs to the Supabase REST API (attempts, item_progress, feedback_notes) and answers them like PostgREST. */
async function recordWrites(page: Page): Promise<Recorder> {
  const rec: Recorder = { attempts: [], progress: [], notes: [], deletes: [] };
  // Registered after signedIn()'s catch-all, so this one wins for /rest/v1/.
  await page.route(`${FAKE_SUPABASE_URL}/rest/v1/**`, async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (req.method() === 'POST') {
      const body = req.postDataJSON() as unknown;
      const rows = (Array.isArray(body) ? body : [body]) as Record<string, unknown>[];
      if (path === '/rest/v1/attempts') rec.attempts.push(...(rows as unknown as AttemptRow[]));
      if (path === '/rest/v1/item_progress') rec.progress.push(...(rows as unknown as ProgressRow[]));
      if (path === '/rest/v1/feedback_notes') rec.notes.push(...(rows as unknown as NoteRow[]));
      return route.fulfill({ status: 201, body: '' });
    }
    if (req.method() === 'PATCH') return route.fulfill({ status: 204, body: '' });
    if (req.method() === 'DELETE') {
      const filter: Record<string, string> = {};
      for (const [k, v] of new URL(req.url()).searchParams) filter[k] = v;
      rec.deletes.push({ table: path.replace('/rest/v1/', ''), filter });
      return route.fulfill({ status: 204, body: '' });
    }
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
    // A minimal recogniser: each session hears the next text queued with
    // sayNext() (a final result, then end); with nothing queued it listens
    // until stopped or aborted.
    const toSay: string[] = [];
    (window as unknown as { __sayNext: (t: string) => void }).__sayNext = (t: string) => {
      toSay.push(t);
    };
    type Handler = ((e: unknown) => void) | null;
    class FakeRecognition {
      lang = '';
      continuous = false;
      interimResults = false;
      maxAlternatives = 1;
      onresult: Handler = null;
      onerror: Handler = null;
      onend: Handler = null;
      onstart: Handler = null;
      onspeechstart: Handler = null;
      private live = false;
      start() {
        mic.push({ kind: 'recognition.start', afterGesture: gesture });
        this.live = true;
        setTimeout(() => {
          if (!this.live) return;
          this.onstart?.(new Event('start'));
          const text = toSay.shift();
          if (text === undefined) return;
          const result = Object.assign([{ transcript: text, confidence: 0.9 }], { isFinal: true });
          this.onresult?.({ resultIndex: 0, results: [result] });
          this.live = false;
          this.onend?.(new Event('end'));
        }, 30);
      }
      stop() {
        if (!this.live) return;
        this.live = false;
        setTimeout(() => this.onend?.(new Event('end')), 0);
      }
      abort() {
        if (!this.live) return;
        this.live = false;
        setTimeout(() => {
          this.onerror?.({ error: 'aborted' });
          this.onend?.(new Event('end'));
        }, 0);
      }
      addEventListener() {}
      removeEventListener() {}
    }
    Object.defineProperty(window, 'webkitSpeechRecognition', { configurable: true, writable: true, value: FakeRecognition });
    Object.defineProperty(window, 'SpeechRecognition', { configurable: true, writable: true, value: FakeRecognition });
  });
}

/** The next recognition session hears `text`. */
function sayNext(page: Page, text: string): Promise<void> {
  return page.evaluate((t) => (window as unknown as { __sayNext: (t: string) => void }).__sayNext(t), text);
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
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('First day at work');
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
const moreSheet = (page: Page) => page.getByRole('dialog');
const FLAG_NAMES = ['Already know', 'Too easy', 'Challenging', 'Practise more next time'];
const progressBar = (page: Page) => page.getByRole('progressbar', { name: 'Lesson progress' });

async function continueOn(page: Page) {
  await feedback(page).getByRole('button', { name: 'Continue' }).click();
  await expect(feedback(page)).toHaveCount(0);
}

async function expectFeedback(page: Page, correct: boolean, correctAnswer?: string | string[]) {
  const bar = feedback(page);
  await expect(bar).toBeVisible();
  await expect(bar.locator('.feedback-title')).toHaveText(correct ? 'Correct!' : 'Not quite');
  if (!correct && correctAnswer) {
    for (const part of Array.isArray(correctAnswer) ? correctAnswer : [correctAnswer]) {
      await expect(bar.locator('.feedback-answer')).toContainText(part);
    }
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

/** Plays a dialogue: picks each reply in turn and checks it. The next turn appears after the other person's line. */
async function playDialogue(page: Page, replies: string[]) {
  await expect(exercise(page).getByText('Play your part')).toBeVisible();
  for (const reply of replies) await chooseOption(page, reply);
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
  // A dialogue grows while its lines appear, which can move the button between Playwright's
  // stability check and the tap; tap again only if the progress bar has not moved.
  await expect(async () => {
    if (Number(await progressBar(page).getAttribute('aria-valuenow')) === before) {
      await flags(page).getByRole('button', { name: 'Already know' }).click();
    }
    await expect(progressBar(page)).toHaveAttribute('aria-valuenow', String(before + 1), { timeout: 2_000 });
  }).toPass({ timeout: 15_000 });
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
  await settleAnimations(page); // measure the layout, not a tile or bubble mid-animation
  const r = await screenReport(page);
  if (r.overflowX > 0) problems.push(`${label}: horizontal overflow ${r.overflowX}px`);
  for (const t of r.smallTargets) problems.push(`${label}: tap target under 44px: ${t}`);
  for (const t of r.smallInputs) problems.push(`${label}: input font under 16px: ${t}`);
  for (const t of r.latinInKorean) problems.push(`${label}: Latin letters in Korean text: ${t}`);
  if (opts.flags !== false) {
    const names = await flags(page).getByRole('button').allTextContents();
    if (names.join('|') !== FLAG_NAMES.join('|')) {
      problems.push(`${label}: flag buttons are [${names.join(', ')}]`);
    }
  }
}

/** The Continue button must be fully on screen (not under the home indicator / below the fold). */
async function checkContinueOnScreen(page: Page, label: string, problems: string[]) {
  await settleAnimations(page); // the feedback bar slides up; measure it after it lands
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

/** Waits until every finite CSS animation/transition on the page has finished (motion.css). */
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

function uniqueAttempts(rec: Recorder): AttemptRow[] {
  const byId = new Map<string, AttemptRow>();
  for (const a of rec.attempts) byId.set(a.id, a);
  return [...byId.values()];
}

// ── Tests ────────────────────────────────────────────────────────────────────

const SCENARIO_TITLE = 'First day at a new job: meeting colleagues';

/** e01's pairs (refs w0008, w0014, w0015, w0013, w0031, in this order). */
const WARM_PAIRS = [
  { ko: '반가워요', en: 'nice to meet you' },
  { ko: '회사원', en: 'office worker' },
  { ko: '의사', en: 'doctor' },
  { ko: '선생님', en: 'teacher' },
  { ko: '아니요', en: 'no' },
];

/** The learner's three replies in e13, right and look-alike wrong. */
const REPLY_1 = '저도 반가워요. 이름이 뭐예요?';
const REPLY_2 = '아니요, 한국 사람이 아니에요.';
const REPLY_2_WRONG = '아니요, 한국 사람가 아니에요.';
const REPLY_3 = '네, 감사합니다.';

test.describe('lesson player (demo lesson)', () => {
  test('plays every exercise type, re-queues only what was missed and shows the summary', async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    const { rec, errors } = await setup(page);
    const problems: string[] = [];

    await openDemo(page);
    // The start screen shows the lesson's real-life scenario.
    await expect(page.locator('.lesson-scenario-card')).toContainText(SCENARIO_TITLE);
    await checkScreen(page, 'start screen', problems, { flags: false });
    await page.screenshot({ path: testInfo.outputPath('start.png'), fullPage: true });
    await page.getByRole('button', { name: 'Start', exact: true }).click();
    await expect(page.getByRole('navigation', { name: 'Main' })).toHaveCount(0); // full screen
    await expect(progressBar(page)).toHaveAttribute('aria-valuemax', '15');
    // The scenario stays in view above every exercise.
    await expect(page.locator('.lesson-scenario-banner')).toHaveText(SCENARIO_TITLE);

    const shot = (name: string) => page.screenshot({ path: testInfo.outputPath(`${name}.png`) });

    // e01 match_pairs: one mistake (반가워요 → "office worker") → wrong; only that pair comes back later
    await expect(page.locator('.lesson-section-label')).toHaveText("Warm-up: who's who at work");
    await checkScreen(page, 'e01 match_pairs', problems);
    await matchPairs(page, WARM_PAIRS, true);
    await expectFeedback(page, false, '반가워요 = nice to meet you');
    await checkContinueOnScreen(page, 'e01 feedback', problems);
    await checkScreen(page, 'e01 feedback', problems);
    await shot('e01-feedback');
    await continueOn(page);
    await expect(progressBar(page)).toHaveAttribute('aria-valuemax', '16');

    // e02 choose_form: wrong (look-alike 이에요 after a vowel)
    await checkScreen(page, 'e02 choose_form', problems);
    await chooseOption(page, '이에요');
    await expectFeedback(page, false, '저는 의사예요.');
    await expect(exercise(page).locator('.choose-form-explanation')).toBeVisible();
    await checkContinueOnScreen(page, 'e02 feedback', problems);
    await continueOn(page);
    await expect(progressBar(page)).toHaveAttribute('aria-valuemax', '17');

    // e03 speak_repeat: said right (the recogniser hears it)
    await checkScreen(page, 'e03 speak_repeat', problems);
    await expect(exercise(page).locator('.ko-big')).toHaveText('안녕하세요. 반가워요.');
    await sayNext(page, '안녕하세요 반가워요');
    await exercise(page).getByRole('button', { name: 'Tap and say it' }).click();
    await expectFeedback(page, true);
    await continueOn(page);

    // e04 new_word with a "Formal way:" tip
    await expect(page.locator('.lesson-section-label')).toHaveText('Asking a name: 이름, 뭐');
    await checkScreen(page, 'e04 new_word', problems);
    await shot('e04-new-word');
    await newWordGotIt(page, '이름', '제 이름은 지수입니다.');
    await checkContinueOnScreen(page, 'e04 formal tip', problems);
    await shot('e04-formal-tip');
    await continueOn(page);

    // e05 new_word without a formal tip: "Got it" moves straight on
    await expect(exercise(page).locator('.ko-big')).toHaveText('뭐');
    await exercise(page).getByRole('button', { name: 'Got it' }).click();
    await expect(exercise(page).getByText('What do you hear?')).toBeVisible();
    await expect(feedback(page)).toHaveCount(0);

    // e06 listen_choose: right
    await checkScreen(page, 'e06 listen_choose', problems);
    await chooseOption(page, "What's your name?");
    await expectFeedback(page, true);
    await continueOn(page);

    // e07 choose_form: right (a name ending in a vowel)
    await expect(page.locator('.lesson-section-label')).toHaveText('Practice: introductions in different cases');
    await chooseOption(page, '예요');
    await expectFeedback(page, true);
    await continueOn(page);

    // e08 choose_form: right (가 before 아니에요 after a vowel)
    await chooseOption(page, '가');
    await expectFeedback(page, true);
    await continueOn(page);

    // e09 tile_build en→ko: wrong look-alike tile 이름을
    await checkScreen(page, 'e09 tile_build', problems);
    await shot('e09-tiles');
    await buildTiles(page, ['저도', '반가워요', '이름을', '뭐예요']);
    await expectFeedback(page, false, '저도 반가워요. 이름이 뭐예요?');
    await continueOn(page);
    await expect(progressBar(page)).toHaveAttribute('aria-valuemax', '18');

    // e10 tile_build ko→en: right
    await checkScreen(page, 'e10 tile_build', problems);
    const beforeEnTiles = (await speechCalls(page)).length;
    await buildTiles(page, ["I'm", 'not', 'Korean']);
    // English tiles are not read aloud.
    expect((await speechCalls(page)).slice(beforeEnTiles).filter((c) => /[A-Za-z]/.test(c.text))).toEqual([]);
    await expectFeedback(page, true);
    await continueOn(page);

    // e11 tile_build en→ko: right
    await buildTiles(page, ['저도', '한국', '사람이', '아니에요']);
    await expectFeedback(page, true);
    await continueOn(page);

    // e12 translate_type: wrong (look-alike particle)
    await checkScreen(page, 'e12 translate_type', problems);
    // One Help button (PLAN §17): the typing exercise has no "Show hint" of its own (see the PLAN §17 spec).
    await expect(exercise(page).getByRole('button', { name: 'Show hint' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Help', exact: true })).toBeVisible();
    await shot('e12-typing');
    await typeAnswer(page, '저는 선생님가 아니에요.');
    await expectFeedback(page, false, '저는 선생님이 아니에요.');
    // The dialogue starts speaking as soon as it appears, so count speech before Continue.
    const speechBeforeDialogue = (await speechCalls(page)).length;
    await continueOn(page);
    await expect(progressBar(page)).toHaveAttribute('aria-valuemax', '19');

    // e13 dialogue: turns 1 and 3 right, turn 2 a look-alike → wrong; only turn 2 comes back
    await expect(page.locator('.lesson-section-label')).toHaveText('Role-play: meeting a colleague');
    await expect(exercise(page).locator('.dialogue-line.them').first()).toContainText('안녕하세요. 반가워요.');
    await checkScreen(page, 'e13 dialogue', problems);
    await shot('e13-dialogue');
    await playDialogue(page, [REPLY_1]);
    await expect(exercise(page).locator('.dialogue-line.you.correct')).toHaveCount(1);
    await chooseOption(page, REPLY_2_WRONG);
    await expect(exercise(page).locator('.dialogue-wrong-choice')).toContainText(REPLY_2_WRONG);
    await checkScreen(page, 'e13 dialogue turn 2', problems);
    await chooseOption(page, REPLY_3);
    await expectFeedback(page, false, [REPLY_1, REPLY_2, REPLY_3]);
    await expect(exercise(page).locator('.dialogue-say')).toHaveCount(3);
    await checkContinueOnScreen(page, 'e13 feedback', problems);
    // The other person's lines and the correct replies were spoken.
    const dialogueSpeech = (await speechCalls(page)).slice(speechBeforeDialogue).map((c) => c.text);
    for (const line of ['안녕하세요. 반가워요.', '제 이름은 지수예요. 한국 사람이에요?', REPLY_1, REPLY_2]) {
      expect(dialogueSpeech).toContain(line);
    }
    await continueOn(page);
    await expect(progressBar(page)).toHaveAttribute('aria-valuemax', '20');

    // e14 speak_respond: example answer toggle, then right
    await checkScreen(page, 'e14 speak_respond', problems);
    await exercise(page).getByRole('button', { name: 'Show an example answer' }).click();
    await expect(exercise(page).locator('.speak-respond-model')).toContainText('아니요, 저는 회사원이에요.');
    await sayNext(page, '아니요 저는 회사원이에요');
    await exercise(page).getByRole('button', { name: 'Tap and say it' }).click();
    await expectFeedback(page, true);
    await continueOn(page);

    // e15 listen_repeat_chain: hands-free, finishes and reports by itself
    await checkScreen(page, 'e15 listen_repeat_chain', problems);
    await exercise(page).getByRole('button', { name: 'Start' }).click();
    await expect(exercise(page).locator('.lrc-done')).toBeVisible({ timeout: 30_000 });
    await expectFeedback(page, true);
    await continueOn(page);

    // Review: only what was missed comes back under "Practise again", in order.
    // e01-r1: just the mismatched pair, as a small listen-and-choose
    await expect(page.locator('.lesson-section-label')).toHaveText('Practise again');
    await expect(exercise(page).getByText('What do you hear?')).toBeVisible();
    await expect(exercise(page).getByRole('radio')).toHaveCount(3);
    await checkScreen(page, 'e01-r1 focused retry', problems);
    await chooseOption(page, 'nice to meet you');
    await expectFeedback(page, true);
    await continueOn(page);
    // e02, e09 and e12 whole
    await expect(page.locator('.lesson-section-label')).toHaveText('Practise again');
    await chooseOption(page, '예요');
    await expectFeedback(page, true);
    await continueOn(page);
    await buildTiles(page, ['저도', '반가워요', '이름이', '뭐예요']);
    await expectFeedback(page, true);
    await continueOn(page);
    await typeAnswer(page, '저는 선생님이 아니에요.');
    await expectFeedback(page, true);
    await continueOn(page);
    // e13-r1: only the missed turn, with the line before it
    await expect(page.locator('.lesson-section-label')).toHaveText('Practise again');
    await playDialogue(page, [REPLY_2]);
    await expectFeedback(page, true);
    await expect(exercise(page).locator('.dialogue-line')).toHaveCount(2);
    await expect(exercise(page).locator('.dialogue-line.them')).toContainText('제 이름은 지수예요. 한국 사람이에요?');
    await feedback(page).getByRole('button', { name: 'Continue' }).click();

    // Summary: 8 of 13 graded first tries right (new word cards don't count), with the celebration
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Lesson done');
    const summary = page.locator('.lesson-summary');
    await expect(summary.locator('.celebration-score')).toContainText('62%');
    await expect(summary.locator('.celebration-cheer-ko')).toHaveText('수고했어요!');
    await expect(summary.locator('.lesson-summary-stats')).toContainText('8 of 13');
    await expect(summary).toContainText('5 exercises practised again.');
    await expect(summary.locator('.lesson-summary-ko')).toHaveText(['이름', '뭐']);
    await checkScreen(page, 'summary', problems, { flags: false });
    await page.screenshot({ path: testInfo.outputPath('summary.png'), fullPage: true });

    // Attempts: 15 first tries + 5 retries, all synced.
    await expect.poll(() => uniqueAttempts(rec).length, { timeout: 15_000 }).toBe(20);
    const attempts = uniqueAttempts(rec);
    expect(attempts.every((a) => a.lesson_id === null)).toBe(true);
    expect(attempts.filter((a) => a.helped)).toEqual([]);
    const byExercise = (id: string) => attempts.filter((a) => a.exercise_id === id);
    expect(byExercise('e02').map((a) => [a.correct, a.answer_given])).toEqual([
      [false, '이에요'],
      [true, '예요'],
    ]);
    expect(byExercise('e12').map((a) => [a.correct, a.answer_given])).toEqual([
      [false, '저는 선생님가 아니에요.'],
      [true, '저는 선생님이 아니에요.'],
    ]);
    // The mismatched pair is saved as the specific miss, and its retry practises only that word.
    const [e01] = byExercise('e01');
    expect(e01).toMatchObject({ correct: false, missed_refs: ['word:w0008'] });
    expect(e01?.detail?.missed_pairs).toEqual([{ ko: '반가워요', en: 'nice to meet you' }]);
    expect(byExercise('e01-r1').map((a) => [a.correct, a.item_ids])).toEqual([[true, ['word:w0008']]]);
    // The dialogue saves the replies chosen and the refs of the missed turn.
    const [e13] = byExercise('e13');
    expect(e13).toMatchObject({ correct: false, answer_given: [REPLY_1, REPLY_2_WRONG, REPLY_3].join(' / ') });
    expect([...(e13?.missed_refs ?? [])].sort()).toEqual(['grammar:g008', 'word:w0009', 'word:w0010', 'word:w0031']);
    expect(byExercise('e13-r1').map((a) => a.correct)).toEqual([true]);
    expect(rec.progress.some((p) => p.item_type === 'word' && p.item_id === 'w0047')).toBe(true);

    await page.getByRole('button', { name: 'Done' }).click();
    await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();

    expect(errors).toEqual([]);
    expect(problems).toEqual([]);
  });

  test('the four flag buttons record flags; "Already know" skips or cancels a retry', async ({ page }) => {
    const { rec, errors } = await setup(page);
    await startDemo(page);

    const tooEasy = flags(page).getByRole('button', { name: 'Too easy' });
    const challenging = flags(page).getByRole('button', { name: 'Challenging' });
    const more = flags(page).getByRole('button', { name: 'Practise more next time' });
    const known = flags(page).getByRole('button', { name: 'Already know' });
    const hasFlag = (id: string, flag: string) => rec.progress.some((p) => p.item_id === id && p.flag === flag);

    // e01 (refs w0008, w0014, w0015, w0013, w0031)
    await expect(tooEasy).toHaveAttribute('aria-pressed', 'false');
    await tooEasy.click();
    await expect(tooEasy).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => hasFlag('w0008', 'too_easy'), { timeout: 10_000 }).toBe(true);
    // Pressing it again undoes it (PLAN §17): these items had no progress row before, so their rows are deleted.
    await tooEasy.click();
    await expect(tooEasy).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('.player-toast')).toContainText('Undone');
    await expect
      .poll(() => rec.deletes.filter((d) => d.table === 'item_progress').map((d) => d.filter.item_id).sort(), {
        timeout: 10_000,
      })
      .toEqual(['eq.w0008', 'eq.w0013', 'eq.w0014', 'eq.w0015', 'eq.w0031']);

    await challenging.click();
    await expect(challenging).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => hasFlag('w0014', 'challenging'), { timeout: 10_000 }).toBe(true);

    await more.click();
    await expect(more).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => hasFlag('w0031', 'practise_more'), { timeout: 10_000 }).toBe(true);

    // "Already know" before answering skips e01 without an attempt.
    await known.click();
    await expect(exercise(page).getByRole('radiogroup', { name: 'Forms' })).toBeVisible();
    await expect(exercise(page)).toContainText("I'm a doctor.");
    await expect.poll(() => hasFlag('w0008', 'known'), { timeout: 10_000 }).toBe(true);
    // Flags reset for the next exercise.
    for (const b of [known, tooEasy, challenging, more]) await expect(b).toHaveAttribute('aria-pressed', 'false');

    // e02 answered wrong → retry queued (16 items: 15 + 1). Already know then cancels the retry.
    await chooseOption(page, '이예요');
    await expectFeedback(page, false);
    await expect(progressBar(page)).toHaveAttribute('aria-valuemax', '16');
    await known.click();
    await expect(known).toHaveAttribute('aria-pressed', 'true');
    await expect(progressBar(page)).toHaveAttribute('aria-valuemax', '15');
    await expect.poll(() => hasFlag('w0005', 'known'), { timeout: 10_000 }).toBe(true);
    await continueOn(page);
    await expect(exercise(page).getByText('Listen, then say it')).toBeVisible();

    await expect.poll(() => uniqueAttempts(rec).map((a) => a.exercise_id), { timeout: 10_000 }).toEqual(['e02']);
    expect(errors).toEqual([]);
  });

  test('Help: a hint first, then the answer; an answer given with help is saved as helped and comes back', async ({
    page,
  }) => {
    const { rec, errors } = await setup(page);
    await startDemo(page);
    await skipWithAlreadyKnow(page); // e01 → e02 (choose_form)

    const help = page.getByRole('button', { name: 'Help', exact: true });
    await help.click();
    const panel = page.getByRole('region', { name: 'Help' });
    await expect(panel.locator('.help-hint')).toBeVisible();
    await expect(panel.locator('.help-answer')).toHaveCount(0);
    await expect(help).toHaveCount(0);
    await panel.getByRole('button', { name: 'Show answer' }).click();
    await expect(panel.locator('.help-answer')).toContainText('예요');

    await chooseOption(page, '예요');
    await expect(feedback(page).locator('.feedback-title')).toHaveText('Answered with help');
    await expect(panel).toHaveCount(0);
    // Not known yet: it comes back at the end of the lesson.
    await expect(progressBar(page)).toHaveAttribute('aria-valuemax', '16');

    await expect.poll(() => uniqueAttempts(rec).filter((a) => a.exercise_id === 'e02').length, { timeout: 10_000 }).toBe(1);
    const [e02] = uniqueAttempts(rec).filter((a) => a.exercise_id === 'e02');
    expect(e02).toMatchObject({ correct: false, helped: true, answer_given: '예요' });
    expect(e02?.detail?.help_level).toBe(2);
    expect(errors).toEqual([]);
  });

  test('More: "I don’t need this word" skips it for the rest of the lesson; a question is saved as a note', async ({
    page,
  }) => {
    const { rec, errors } = await setup(page);
    const problems: string[] = [];
    await startDemo(page);
    await matchPairs(page, WARM_PAIRS, false);
    await expectFeedback(page, true);

    await feedback(page).getByRole('button', { name: 'More', exact: true }).click();
    const sheet = moreSheet(page);
    await expect(sheet).toBeVisible();
    await checkScreen(page, 'more menu', problems);
    await sheet.getByRole('button', { name: /I don.t need this word/ }).click();
    const doctor = sheet.getByRole('button', { name: /^의사/ });
    await expect(doctor).toBeVisible();
    await checkScreen(page, 'more: not needed', problems);
    await doctor.click();
    await expect(doctor).toHaveAttribute('aria-pressed', 'true');
    await expect(sheet.getByRole('status')).toContainText('Skipped');
    // e02, e08 and e14 use 의사 (w0015): they leave the queue (15 → 12).
    await expect(progressBar(page)).toHaveAttribute('aria-valuemax', '12');
    await expect
      .poll(() => rec.progress.some((p) => p.item_id === 'w0015' && p.flag === 'not_needed'), { timeout: 10_000 })
      .toBe(true);
    await expect
      .poll(() => rec.notes.filter((n) => n.kind === 'not_needed').map((n) => [n.exercise_id, n.refs]), {
        timeout: 10_000,
      })
      .toEqual([['e01', ['word:w0015']]]);

    // Ask a question: saved as a note for the next lesson.
    await sheet.getByRole('button', { name: 'Back' }).click();
    await sheet.getByRole('button', { name: 'Ask a question' }).click();
    const field = sheet.getByRole('textbox');
    expect(await field.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(16);
    await field.fill('Why 반가워요 and not 반갑어요?');
    await sheet.getByRole('button', { name: 'Send question' }).click();
    await expect(sheet.getByRole('status')).toHaveText('Your next lesson will answer this.');
    await expect
      .poll(() => rec.notes.filter((n) => n.kind === 'question').map((n) => [n.exercise_id, n.text]), {
        timeout: 10_000,
      })
      .toEqual([['e01', 'Why 반가워요 and not 반갑어요?']]);

    await sheet.getByRole('button', { name: 'Close' }).click();
    await expect(sheet).toHaveCount(0);
    // Continue goes past the skipped e02 to e03.
    await continueOn(page);
    await expect(exercise(page).locator('.ko-big')).toHaveText('안녕하세요. 반가워요.');
    expect(errors).toEqual([]);
    expect(problems).toEqual([]);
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
      "en-US:What's your name?",
      'ko-KR:이름이 뭐예요?',
      'ko-KR:이름이 뭐예요?',
      'en-US:Nice to meet you too.',
      'ko-KR:저도 반가워요.',
      'ko-KR:저도 반가워요.',
      "en-US:I'm not Korean.",
      'ko-KR:저는 한국 사람이 아니에요.',
      'ko-KR:저는 한국 사람이 아니에요.',
      "en-US:I'm not Korean either.",
      'ko-KR:저도 한국 사람이 아니에요.',
      'ko-KR:저도 한국 사람이 아니에요.',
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
    await matchPairs(page, WARM_PAIRS, false);
    await expectFeedback(page, true);
    await continueOn(page);
    await chooseOption(page, '예요');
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
      el.value = '저는 선생님이 아니에ㅇ';
      el.dispatchEvent(
        new InputEvent('input', { bubbles: true, isComposing: true, inputType: 'insertCompositionText', data: 'ㅇ' }),
      );
      el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, isComposing: true }));
    });
    await page.waitForTimeout(300);
    await expect(feedback(page)).toHaveCount(0);

    // Safari: compositionend first, then a keydown Enter with keyCode 229 that only commits the syllable.
    await input.evaluate((el: HTMLInputElement) => {
      el.value = '저는 선생님이 아니에요';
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
      el.value = '저는 선생님이 아니에요.';
      el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: '.' }));
    });
    await expect(exercise(page).getByRole('button', { name: 'Check' })).toBeEnabled();
    await page.keyboard.press('Enter');
    await expectFeedback(page, true);
    await expect
      .poll(() => uniqueAttempts(rec).filter((a) => a.exercise_id === 'e12').map((a) => a.answer_given), {
        timeout: 10_000,
      })
      .toEqual(['저는 선생님이 아니에요.']);
    expect(errors).toEqual([]);
  });

  test('tiles: a tap moves a tile into the answer and back; the bank does not jump', async ({ page }, testInfo) => {
    const { errors } = await setup(page);
    await startDemo(page);
    for (let i = 0; i < 8; i++) await skipWithAlreadyKnow(page);

    const bank = exercise(page).getByRole('group', { name: 'Word tiles' });
    const answer = exercise(page).getByRole('group', { name: 'Your answer' });
    await expect(bank.getByRole('button')).toHaveCount(7);
    await expect(exercise(page).getByRole('button', { name: 'Check' })).toBeDisabled();

    const other = bank.getByRole('button', { name: '저도', exact: true });
    await settleAnimations(page); // measure layout, not the exercise's entrance animation
    const otherBox = await other.boundingBox();

    const beforeTap = (await speechCalls(page)).length;
    await bank.getByRole('button', { name: '뭐이에요', exact: true }).click();
    await expect(answer.getByRole('button')).toHaveText(['뭐이에요']);
    // Every tap on a Korean tile reads it aloud, from inside the tap.
    await expect.poll(async () => (await speechCalls(page)).slice(beforeTap).map((c) => c.text)).toEqual(['뭐이에요']);
    expect((await speechCalls(page)).at(-1)).toMatchObject({ lang: 'ko-KR', afterGesture: true });
    await expect(bank.getByRole('button', { name: '뭐이에요', exact: true })).toHaveCount(0);
    await settleAnimations(page);
    expect.soft(await other.boundingBox(), 'bank tiles should not move when a tile is placed').toEqual(otherBox);
    await page.screenshot({ path: testInfo.outputPath('tile-placed.png') });

    await answer.getByRole('button', { name: '뭐이에요', exact: true }).click();
    await expect(answer.getByRole('button')).toHaveCount(0);
    await expect.poll(async () => (await speechCalls(page)).slice(beforeTap).map((c) => c.text)).toEqual([
      '뭐이에요',
      '뭐이에요',
    ]);
    await expect(bank.getByRole('button', { name: '뭐이에요', exact: true })).toBeVisible();

    // The look-alike fails; the answer is then read-only.
    await buildTiles(page, ['저도', '반가워요', '이름을', '뭐예요']);
    await expectFeedback(page, false, '저도 반가워요. 이름이 뭐예요?');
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
    for (const { ko, en } of WARM_PAIRS) {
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
    await tabTo(page, '예요');
    await page.keyboard.press('Space');
    await tabTo(page, 'Check');
    await page.keyboard.press('Enter');
    await expectFeedback(page, true);
    // Enter continues even after focus moves off Continue.
    await page.locator('.lesson-section-label').click();
    await page.keyboard.press('Enter');
    await expect(feedback(page)).toHaveCount(0);

    // e03 speak_repeat: the mic by keyboard, the recogniser hears it
    await sayNext(page, '안녕하세요 반가워요');
    await tabTo(page, 'Tap and say it');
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
    await page.keyboard.insertText('저는 선생님이 아니에요.');
    await page.keyboard.press('Enter');
    await expectFeedback(page, true);
    await page.keyboard.press('Enter');
    await expect(feedback(page)).toHaveCount(0);
    await expect(page.locator('.lesson-section-label')).toHaveText('Role-play: meeting a colleague');

    // e13 dialogue by keyboard: Tab to a reply, Space picks it, Check grades the turn
    await expect(exercise(page).getByRole('radio', { name: REPLY_1, exact: true })).toBeVisible();
    await tabTo(page, REPLY_1);
    await page.keyboard.press('Space');
    await tabTo(page, 'Check');
    await page.keyboard.press('Enter');
    await expect(exercise(page).locator('.dialogue-line.you.correct')).toHaveCount(1);

    await expect.poll(() => uniqueAttempts(rec).map((a) => a.exercise_id).sort(), { timeout: 10_000 }).toEqual([
      'e01',
      'e02',
      'e03',
      'e04',
      'e12',
    ]);
    expect(errors).toEqual([]);
  });

  test('More sheet: Esc closes it and Enter does not continue while it is open', async ({ page }) => {
    const { errors } = await setup(page);
    await startDemo(page);
    await skipWithAlreadyKnow(page); // e01 → e02
    await chooseOption(page, '예요');
    await expectFeedback(page, true);
    const moreButton = feedback(page).getByRole('button', { name: 'More', exact: true });
    await moreButton.focus();
    await page.keyboard.press('Enter');
    await expect(moreSheet(page)).toBeVisible();
    // Enter on the sheet's heading must not continue the lesson behind it.
    await page.keyboard.press('Enter');
    await expect(moreSheet(page)).toBeVisible();
    await expect(feedback(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(moreSheet(page)).toHaveCount(0);
    await expectFocused(moreButton);
    expect(errors).toEqual([]);
  });
});

test.describe('flag buttons after answering', () => {
  test('move into the feedback bar and stay fully on screen', async ({ page }, testInfo) => {
    await setup(page);
    await startDemo(page);
    await skipWithAlreadyKnow(page); // e01 → e02 (choose_form)
    await chooseOption(page, '예요');
    await expectFeedback(page, true);

    const group = feedback(page).getByRole('group', { name: 'Mark this item' });
    await expect(group).toBeVisible();
    await expect(flags(page)).toHaveCount(1); // only the copy in the bar
    await expect(group.getByRole('button')).toHaveText(FLAG_NAMES);
    const viewport = page.viewportSize()!;
    const onScreen = [
      ...FLAG_NAMES.map((name) => group.getByRole('button', { name, exact: true })),
      feedback(page).getByRole('button', { name: 'More', exact: true }),
      feedback(page).getByRole('button', { name: 'Continue' }),
    ];
    for (const button of onScreen) {
      const box = (await button.boundingBox())!;
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
    }
    await page.screenshot({ path: testInfo.outputPath('feedback-with-flags.png') });
  });
});
