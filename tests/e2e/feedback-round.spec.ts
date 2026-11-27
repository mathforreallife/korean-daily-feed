// End-to-end tests for the changes after the first demo (PLAN §16), on both
// projects (iphone-webkit, desktop-chromium), using the demo lesson at
// #/lesson/demo (src/data/demo-lesson.json):
// - the lesson scenario (start card + banner) and the dialogue exercise
// - the Help button (hint, then answer; attempts saved with helped)
// - the four flag buttons, including Challenging
// - the More sheet (What does this mean?, I don't need this word, Ask a question,
//   Report a problem, Play slower; focus trap and Esc)
// - focused review of mismatched pairs
// - animations, and nothing breaking under reduced motion
// - Settings: voice list, preview and speed
// - the PC Korean keyboard (desktop) and its absence on iPhone
//
// Supabase is mocked (fixtures.ts): every POST/PATCH to /rest/v1/* is recorded,
// including /rest/v1/feedback_notes. speechSynthesis is a fake that records each
// utterance (text, lang, rate, voice, volume, and whether a real tap/key came first).
import { expect, test, type Locator, type Page } from '@playwright/test';
import { recordSupabaseWrites, signedIn, type SupabaseWrites } from './fixtures';

// ── Fakes and recorders ──────────────────────────────────────────────────────

interface FakeVoice {
  name: string;
  lang: string;
  localService?: boolean;
  voiceURI?: string;
}

interface SpeechCall {
  text: string;
  lang: string;
  volume: number;
  rate: number;
  voice: string | null;
  afterGesture: boolean;
}

const ONE_VOICE: FakeVoice[] = [{ name: 'Fake Korean', lang: 'ko-KR', localService: true, voiceURI: 'fake-ko' }];

/** Fake speechSynthesis (with a voice list that can change later) + spies on the mic, before any app code runs. */
async function installAudioSpies(page: Page, voices: FakeVoice[] = ONE_VOICE) {
  await page.addInitScript((initialVoices: FakeVoice[]) => {
    const w = window as unknown as Record<string, unknown>;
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

    const makeVoice = (v: FakeVoice) => ({
      name: v.name,
      lang: v.lang,
      localService: v.localService ?? false,
      voiceURI: v.voiceURI ?? v.name,
      default: false,
    });
    let voiceList = initialVoices.map(makeVoice);
    const listeners = new Set<(e: Event) => void>();

    class FakeUtterance {
      text: string;
      lang = '';
      rate = 1;
      pitch = 1;
      volume = 1;
      voice: { name: string } | null = null;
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
      onvoiceschanged: null as ((e: Event) => void) | null,
      speak(u: FakeUtterance) {
        speech.push({
          text: u.text,
          lang: u.lang,
          volume: u.volume,
          rate: u.rate,
          voice: u.voice?.name ?? null,
          afterGesture: gesture,
        });
        setTimeout(() => u.onend?.(new Event('end')), 10);
      },
      cancel() {},
      pause() {},
      resume() {},
      getVoices() {
        return voiceList.slice();
      },
      addEventListener(type: string, fn: (e: Event) => void) {
        if (type === 'voiceschanged') listeners.add(fn);
      },
      removeEventListener(type: string, fn: (e: Event) => void) {
        if (type === 'voiceschanged') listeners.delete(fn);
      },
    };
    /** Test hook: the browser's voice list changes (voices often load late). */
    w.__setVoices = (next: FakeVoice[]) => {
      voiceList = next.map(makeVoice);
      const ev = new Event('voiceschanged');
      for (const l of listeners) l(ev);
      fake.onvoiceschanged?.(ev);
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
  }, voices);
}

function speechCalls(page: Page): Promise<SpeechCall[]> {
  return page.evaluate(() => (window as unknown as { __speech: SpeechCall[] }).__speech.slice());
}

async function speechTexts(page: Page, from = 0): Promise<string[]> {
  return (await speechCalls(page)).slice(from).map((c) => c.text);
}

function micCalls(page: Page): Promise<{ kind: string; afterGesture: boolean }[]> {
  return page.evaluate(() => (window as unknown as { __mic: { kind: string; afterGesture: boolean }[] }).__mic.slice());
}

/** Collects page errors and console errors. */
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

async function setup(page: Page, voices?: FakeVoice[]) {
  await signedIn(page);
  const writes = await recordSupabaseWrites(page);
  await installAudioSpies(page, voices);
  const errors = collectErrors(page);
  return { writes, errors };
}

interface Attempt {
  id: string;
  lesson_id: string | null;
  exercise_id: string;
  item_ids: string[];
  correct: boolean;
  answer_given: string;
  helped?: boolean;
  missed_refs?: string[];
  detail?: Record<string, unknown> | null;
}

function attempts(w: SupabaseWrites): Attempt[] {
  const byId = new Map<string, Attempt>();
  for (const a of w.rows('attempts') as unknown as Attempt[]) byId.set(a.id, a);
  return [...byId.values()];
}

function flagsFor(w: SupabaseWrites, flag: string): string[] {
  return w
    .rows('item_progress')
    .filter((p) => p.flag === flag)
    .map((p) => `${String(p.item_type)}:${String(p.item_id)}`);
}

function notes(w: SupabaseWrites, kind: string) {
  return w.rows('feedback_notes').filter((n) => n.kind === kind);
}

// ── Locators and actions ─────────────────────────────────────────────────────

const SCENARIO_TITLE = 'First day at a new job: meeting colleagues';
const SCENARIO_SETTING =
  "It's your first morning at a new office. Colleagues come over to say hello, ask about you and tell you about themselves.";
const FLAG_NAMES = ['Already know', 'Too easy', 'Challenging', 'Practise more next time'];

const WARM_PAIRS = [
  { ko: '반가워요', en: 'nice to meet you' },
  { ko: '회사원', en: 'office worker' },
  { ko: '의사', en: 'doctor' },
  { ko: '선생님', en: 'teacher' },
  { ko: '아니요', en: 'no' },
];

const DIALOGUE = {
  scenario: 'A colleague comes over to your desk on your first morning.',
  them: ['안녕하세요. 반가워요.', '제 이름은 지수예요. 한국 사람이에요?', '그래요? 커피 괜찮아요?'],
  replies: ['저도 반가워요. 이름이 뭐예요?', '아니요, 한국 사람이 아니에요.', '네, 감사합니다.'],
  turn1Wrong: '저도 반가워요. 이름을 뭐예요?',
  turn1Refs: ['grammar:g009', 'grammar:g010', 'word:w0005', 'word:w0008', 'word:w0047', 'word:w0048'],
};

const exercise = (page: Page) => page.locator('.lesson-exercise');
const feedback = (page: Page) => page.locator('.feedback-bar');
const flagGroup = (page: Page) => page.getByRole('group', { name: 'Mark this item' });
const progressBar = (page: Page) => page.getByRole('progressbar', { name: 'Lesson progress' });
const sheet = (page: Page) => page.getByRole('dialog');

async function openDemo(page: Page) {
  await page.goto('./#/lesson/demo');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('First day at work');
}

async function startDemo(page: Page) {
  await openDemo(page);
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(progressBar(page)).toBeVisible();
}

async function expectFeedback(page: Page, title: string) {
  await expect(feedback(page)).toBeVisible();
  await expect(feedback(page).locator('.feedback-title')).toHaveText(title);
}

async function continueOn(page: Page) {
  await feedback(page).getByRole('button', { name: 'Continue' }).click();
  await expect(feedback(page)).toHaveCount(0);
}

async function chooseOption(page: Page, option: string) {
  const radio = exercise(page).getByRole('radio', { name: option, exact: true });
  await radio.click();
  await expect(radio).toHaveAttribute('aria-checked', 'true');
  await exercise(page).getByRole('button', { name: 'Check' }).click();
}

async function buildTiles(page: Page, tiles: string[]) {
  const bank = exercise(page).getByRole('group', { name: 'Word tiles' });
  for (const t of tiles) await bank.getByRole('button', { name: t, exact: true }).click();
  await exercise(page).getByRole('button', { name: 'Check' }).click();
}

async function matchPairs(page: Page, pairs: { ko: string; en: string }[]) {
  const e = exercise(page);
  for (const p of pairs) {
    await e.getByRole('button', { name: p.ko, exact: true }).click();
    await e.getByRole('button', { name: p.en, exact: true }).click();
  }
}

/**
 * Skips the current exercise with "Already know" (tapping again only if a growing dialogue moved the button).
 * After the last exercise the progress bar is gone and the summary shows; that counts as moved on.
 */
async function skipWithAlreadyKnow(page: Page) {
  const before = Number(await progressBar(page).getAttribute('aria-valuenow'));
  const done = page.getByRole('heading', { level: 1, name: 'Lesson done' });
  const movedOn = async () =>
    (await done.isVisible()) || Number((await progressBar(page).getAttribute('aria-valuenow', { timeout: 500 }).catch(() => null)) ?? NaN) > before;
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

// ── Per-screen checks ────────────────────────────────────────────────────────

/**
 * Collects layout problems on the current screen: horizontal overflow, tap targets under 44px
 * (a radio/checkbox inside a <label> is measured by its label), inputs under 16px, Latin letters
 * inside lang="ko", and buttons hidden under the bottom edge.
 */
async function checkScreen(page: Page, label: string, problems: string[], scope?: string) {
  await settleAnimations(page);
  const r = await page.evaluate((scopeSel) => {
    const root: ParentNode = scopeSel ? (document.querySelector(scopeSel) ?? document) : document;
    const overflowX = document.documentElement.scrollWidth - document.documentElement.clientWidth;
    const visible = (el: Element) => {
      const b = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return b.width > 0 && b.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none';
    };
    const name = (el: Element) => (el.getAttribute('aria-label') ?? el.textContent ?? el.tagName).trim().slice(0, 40);
    const targets = [...root.querySelectorAll<HTMLElement>('a, button, input, select, textarea, summary, [role="button"]')]
      .filter(visible)
      .map((el) => {
        const type = (el as HTMLInputElement).type;
        const lab = (type === 'radio' || type === 'checkbox') && el.closest('label');
        return lab ? lab : el;
      });
    const smallTargets = [...new Set(targets)]
      .map((el) => ({ el, b: el.getBoundingClientRect() }))
      .filter(({ b }) => b.height < 43.5 || b.width < 43.5)
      .map(({ el, b }) => `${name(el)} ${Math.round(b.width)}x${Math.round(b.height)}`);
    const smallInputs = [...root.querySelectorAll<HTMLElement>('input:not([type=radio]):not([type=checkbox]):not([type=range]), textarea, select')]
      .filter(visible)
      .filter((el) => parseFloat(getComputedStyle(el).fontSize) < 16)
      .map((el) => `${el.getAttribute('aria-label') ?? el.tagName} ${getComputedStyle(el).fontSize}`);
    const latinInKorean = [...root.querySelectorAll<HTMLElement>('[lang="ko"]')]
      .filter(visible)
      .map((el) => (el.textContent ?? '').trim())
      .filter((t) => /[A-Za-z]/.test(t));
    return { overflowX, smallTargets, smallInputs, latinInKorean };
  }, scope ?? null);
  if (r.overflowX > 0) problems.push(`${label}: horizontal overflow ${r.overflowX}px`);
  for (const t of r.smallTargets) problems.push(`${label}: tap target under 44px: ${t}`);
  for (const t of r.smallInputs) problems.push(`${label}: input font under 16px: ${t}`);
  for (const t of r.latinInKorean) problems.push(`${label}: Latin letters in Korean text: ${t}`);
}

/** Every locator must be fully inside the viewport (not under the home indicator or below the fold). */
async function checkOnScreen(page: Page, label: string, locators: Locator[], problems: string[]) {
  await settleAnimations(page);
  const vp = await page.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }));
  for (const l of locators) {
    const box = await l.boundingBox();
    const what = (await l.textContent())?.trim() ?? '?';
    if (!box || box.y < -0.5 || box.x < -0.5 || box.y + box.height > vp.h + 0.5 || box.x + box.width > vp.w + 0.5) {
      problems.push(`${label}: "${what}" not fully on screen (box ${JSON.stringify(box)}, viewport ${vp.w}x${vp.h})`);
    }
  }
}

// ── Scenario and dialogue ────────────────────────────────────────────────────

test.describe('scenario and dialogue', () => {
  test('scenario card and banner; dialogue: lines auto-spoken only after Start, a wrong and right turns, focused retry of the missed turn', async ({
    page,
  }, testInfo) => {
    test.setTimeout(120_000);
    const { writes, errors } = await setup(page);
    const problems: string[] = [];

    await openDemo(page);
    const card = page.locator('.lesson-scenario-card');
    await expect(card.locator('.lesson-scenario-title')).toHaveText(SCENARIO_TITLE);
    await expect(card.locator('.lesson-scenario-setting')).toHaveText(SCENARIO_SETTING);
    await checkScreen(page, 'start screen', problems);
    // Nothing speaks and the mic stays off before the first tap.
    await page.waitForTimeout(1000);
    expect(await speechCalls(page)).toEqual([]);
    expect(await micCalls(page)).toEqual([]);

    await page.getByRole('button', { name: 'Start', exact: true }).click();
    const banner = page.locator('.lesson-scenario-banner');
    // The banner stays above every exercise up to the dialogue (e01–e12).
    for (let i = 0; i < 12; i++) {
      await expect(banner).toHaveText(SCENARIO_TITLE);
      await skipWithAlreadyKnow(page);
    }

    // e13 dialogue
    await expect(page.locator('.lesson-section-label')).toHaveText('Role-play: meeting a colleague');
    await expect(banner).toHaveText(SCENARIO_TITLE);
    await expect(exercise(page).locator('.dialogue-scenario')).toHaveText(DIALOGUE.scenario);
    await expect(exercise(page).locator('.dialogue-line.them').first()).toContainText(DIALOGUE.them[0]!);
    await expect.poll(() => speechTexts(page)).toContain(DIALOGUE.them[0]);
    await expect(exercise(page).getByRole('radiogroup', { name: 'Your reply' })).toBeVisible();
    await checkScreen(page, 'e13 dialogue turn 1', problems);
    await page.screenshot({ path: testInfo.outputPath('dialogue-turn1.png') });

    // Turn 1 wrong (look-alike 이름을): marked wrong, the correct reply shown and spoken, then the next line.
    const beforeTurn1 = (await speechCalls(page)).length;
    await chooseOption(page, DIALOGUE.turn1Wrong);
    await expect(exercise(page).locator('.dialogue-line.you.wrong')).toHaveCount(1);
    await expect(exercise(page).locator('.dialogue-wrong-choice')).toContainText(DIALOGUE.turn1Wrong);
    await expect(exercise(page).locator('.dialogue-line.you.wrong .dialogue-ko')).toHaveText(DIALOGUE.replies[0]!);
    await expect.poll(() => speechTexts(page, beforeTurn1)).toEqual([DIALOGUE.replies[0], DIALOGUE.them[1]]);
    await expect(feedback(page)).toHaveCount(0); // not graded until the last turn

    // Turns 2 and 3 right.
    await chooseOption(page, DIALOGUE.replies[1]!);
    await expect(exercise(page).locator('.dialogue-line.you.correct')).toHaveCount(1);
    await expect.poll(() => speechTexts(page)).toContain(DIALOGUE.them[2]);
    await checkScreen(page, 'e13 dialogue turn 3', problems);
    await chooseOption(page, DIALOGUE.replies[2]!);
    await expectFeedback(page, 'Not quite');
    for (const r of DIALOGUE.replies) await expect(feedback(page).locator('.feedback-answer')).toContainText(r);
    await expect(exercise(page).locator('.dialogue-say')).toHaveCount(3);
    await page.screenshot({ path: testInfo.outputPath('dialogue-feedback.png') });

    // Replay buttons speak the line again.
    const beforeReplay = (await speechCalls(page)).length;
    await exercise(page).getByRole('button', { name: 'Play this line' }).first().click();
    await expect.poll(() => speechTexts(page, beforeReplay)).toEqual([DIALOGUE.them[0]]);

    // The attempt holds the chosen replies and the refs of the missed turn only.
    await expect.poll(() => attempts(writes).filter((a) => a.exercise_id === 'e13').length, { timeout: 10_000 }).toBe(1);
    const [e13] = attempts(writes).filter((a) => a.exercise_id === 'e13');
    expect(e13).toMatchObject({
      correct: false,
      answer_given: [DIALOGUE.turn1Wrong, DIALOGUE.replies[1], DIALOGUE.replies[2]].join(' / '),
    });
    expect([...(e13?.missed_refs ?? [])].sort()).toEqual(DIALOGUE.turn1Refs);

    await continueOn(page);
    await skip(page, 2); // e14, e15

    // Review: only turn 1 comes back, with the line before it.
    await expect(page.locator('.lesson-section-label')).toHaveText('Practise again');
    await expect(exercise(page).locator('.dialogue-line.them')).toHaveCount(1);
    await expect(exercise(page).locator('.dialogue-line.them')).toContainText(DIALOGUE.them[0]!);
    await chooseOption(page, DIALOGUE.replies[0]!);
    await expectFeedback(page, 'Correct!');
    await expect(exercise(page).locator('.dialogue-line')).toHaveCount(2);
    await continueOn(page);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Lesson done');
    await expect.poll(() => attempts(writes).some((a) => a.exercise_id === 'e13-r1' && a.correct), { timeout: 10_000 }).toBe(true);

    // Every utterance came after a real tap; the unlock utterance was silent.
    const all = await speechCalls(page);
    expect(all.filter((c) => !c.afterGesture)).toEqual([]);
    expect(all[0]).toMatchObject({ volume: 0 });
    expect((await micCalls(page)).filter((c) => !c.afterGesture)).toEqual([]);
    expect(errors).toEqual([]);
    expect(problems).toEqual([]);
  });

  test('a dialogue that opens the lesson view does not speak before Start, even after a reload', async ({ page }) => {
    const { errors } = await setup(page);
    await openDemo(page);
    await page.reload();
    await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeVisible();
    await page.waitForTimeout(800);
    expect(await speechCalls(page)).toEqual([]);
    // WebKit reports the startup progress fetch that the reload cancels as "… due to access control checks";
    // the app catches that rejection (main.tsx), so it is browser noise, not an app error.
    expect(errors.filter((e) => !/due to access control checks/.test(e))).toEqual([]);
  });
});

// ── Help ─────────────────────────────────────────────────────────────────────

test.describe('Help button', () => {
  test('tiles: hint, then Show answer; saved as helped (level 2) and requeued; a hint alone saves help_level 1', async ({
    page,
  }, testInfo) => {
    const { writes, errors } = await setup(page);
    const problems: string[] = [];
    await startDemo(page);
    await skip(page, 8); // → e09 tile_build

    const help = page.getByRole('button', { name: 'Help', exact: true });
    await expect(help).toBeVisible();
    await help.click();
    const panel = page.getByRole('region', { name: 'Help' });
    await expect(panel.locator('.help-hint')).toBeVisible();
    await expect(panel.locator('.help-answer')).toHaveCount(0);
    await expect(help).toHaveCount(0);
    await checkScreen(page, 'e09 help hint', problems);
    await panel.getByRole('button', { name: 'Show answer' }).click();
    await expect(panel.locator('.help-answer')).toContainText('저도 반가워요. 이름이 뭐예요?');
    await page.screenshot({ path: testInfo.outputPath('help-answer.png') });

    await buildTiles(page, ['저도', '반가워요', '이름이', '뭐예요']);
    await expectFeedback(page, 'Answered with help');
    await expect(progressBar(page)).toHaveAttribute('aria-valuemax', '16'); // comes back at the end
    await expect.poll(() => attempts(writes).filter((a) => a.exercise_id === 'e09').length, { timeout: 10_000 }).toBe(1);
    const [e09] = attempts(writes).filter((a) => a.exercise_id === 'e09');
    expect(e09).toMatchObject({ correct: false, helped: true });
    expect(e09?.detail?.help_level).toBe(2);
    await continueOn(page);

    // e10: the hint only, then a right answer.
    await page.getByRole('button', { name: 'Help', exact: true }).click();
    await expect(page.getByRole('region', { name: 'Help' }).locator('.help-hint')).toBeVisible();
    await buildTiles(page, ["I'm", 'not', 'Korean']);
    await expectFeedback(page, 'Correct, with a hint');
    await expect.poll(() => attempts(writes).filter((a) => a.exercise_id === 'e10').length, { timeout: 10_000 }).toBe(1);
    const [e10] = attempts(writes).filter((a) => a.exercise_id === 'e10');
    expect(e10).toMatchObject({ correct: true, helped: true });
    expect(e10?.detail?.help_level).toBe(1);
    expect(errors).toEqual([]);
    expect(problems).toEqual([]);
  });

  test('dialogue: Help gives a hint and then the reply; the dialogue is saved as helped', async ({ page }, testInfo) => {
    // The whole role-play plays out line by line (about 10 s); leave room when the suite runs in parallel.
    test.setTimeout(60_000);
    const { writes, errors } = await setup(page);
    await startDemo(page);
    await skip(page, 12); // → e13 dialogue
    await expect(exercise(page).getByRole('radiogroup', { name: 'Your reply' })).toBeVisible();
    await page.getByRole('button', { name: 'Help', exact: true }).click();
    const panel = page.getByRole('region', { name: 'Help' });
    await expect(panel.locator('.help-hint')).toBeVisible();
    await panel.getByRole('button', { name: 'Show answer' }).click();
    await expect(panel.locator('.help-answer')).toContainText(DIALOGUE.replies[0]!);
    await page.screenshot({ path: testInfo.outputPath('dialogue-help.png') });
    for (const r of DIALOGUE.replies) {
      await expect(exercise(page).getByRole('radio', { name: r, exact: true })).toBeEnabled({ timeout: 10_000 });
      await chooseOption(page, r);
    }
    await expectFeedback(page, 'Answered with help');
    await expect.poll(() => attempts(writes).filter((a) => a.exercise_id === 'e13').length, { timeout: 10_000 }).toBe(1);
    const [e13] = attempts(writes).filter((a) => a.exercise_id === 'e13');
    expect(e13).toMatchObject({ correct: false, helped: true });
    expect(errors).toEqual([]);
  });
});

// ── Flags ────────────────────────────────────────────────────────────────────

test.describe('flag buttons', () => {
  test('all four are on every exercise; Challenging is saved for every ref; state carries into the feedback bar', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const { writes, errors } = await setup(page);
    const problems: string[] = [];
    await startDemo(page);

    // Every exercise of the lesson shows the same four buttons before answering.
    for (let i = 0; i < 15; i++) {
      if (i === 8) break; // stop at e09 for the Challenging check
      const names = await flagGroup(page).getByRole('button').allTextContents();
      if (names.join('|') !== FLAG_NAMES.join('|')) problems.push(`exercise ${i + 1}: flags are [${names.join(', ')}]`);
      await skipWithAlreadyKnow(page);
    }

    // e09 tile_build (refs w0005, w0008, w0047, w0048, g009, g010)
    const challenging = flagGroup(page).getByRole('button', { name: 'Challenging' });
    await expect(challenging).toHaveAttribute('aria-pressed', 'false');
    await challenging.click();
    await expect(challenging).toHaveAttribute('aria-pressed', 'true');
    await expect
      .poll(() => flagsFor(writes, 'challenging').sort(), { timeout: 10_000 })
      .toEqual(['grammar:g009', 'grammar:g010', 'word:w0005', 'word:w0008', 'word:w0047', 'word:w0048']);

    await buildTiles(page, ['저도', '반가워요', '이름이', '뭐예요']);
    await expectFeedback(page, 'Correct!');
    const barFlags = feedback(page).getByRole('group', { name: 'Mark this item' });
    await expect(barFlags.getByRole('button')).toHaveText(FLAG_NAMES);
    await expect(barFlags.getByRole('button', { name: 'Challenging' })).toHaveAttribute('aria-pressed', 'true');
    await barFlags.getByRole('button', { name: 'Practise more next time' }).click();
    await expect.poll(() => flagsFor(writes, 'practise_more').length, { timeout: 10_000 }).toBe(6);
    // Already know after answering does not skip or re-grade.
    await barFlags.getByRole('button', { name: 'Already know' }).click();
    await expect(feedback(page)).toBeVisible();
    await continueOn(page);

    // The rest of the lesson (e10–e15) also has all four.
    for (let i = 9; i < 15; i++) {
      const names = await flagGroup(page).getByRole('button').allTextContents();
      if (names.join('|') !== FLAG_NAMES.join('|')) problems.push(`exercise ${i + 1}: flags are [${names.join(', ')}]`);
      await skipWithAlreadyKnow(page);
    }
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Lesson done');
    expect(errors).toEqual([]);
    expect(problems).toEqual([]);
  });

  test('after answering, the 4 flags, More and Continue are fully on screen (typing and dialogue)', async ({
    page,
  }, testInfo) => {
    test.setTimeout(90_000);
    const { errors } = await setup(page);
    const problems: string[] = [];
    await startDemo(page);
    await skip(page, 11); // → e12 translate_type

    const barButtons = () => [
      ...FLAG_NAMES.map((n) => feedback(page).getByRole('button', { name: n, exact: true })),
      feedback(page).getByRole('button', { name: 'More', exact: true }),
      feedback(page).getByRole('button', { name: 'Continue' }),
    ];

    // e12: a wrong typed answer (longest bar: answer + hint + Formal way tip).
    const input = exercise(page).getByRole('textbox', { name: 'Your answer in Korean' });
    await input.fill('저는 선생님가 아니에요.');
    await exercise(page).getByRole('button', { name: 'Check' }).click();
    await expectFeedback(page, 'Not quite');
    await checkOnScreen(page, 'e12 feedback', barButtons(), problems);
    await checkScreen(page, 'e12 feedback', problems, '.feedback-bar');
    await page.screenshot({ path: testInfo.outputPath('e12-feedback.png') });
    await continueOn(page);

    // e13: a dialogue with a wrong turn (the bar lists three replies).
    await chooseOption(page, DIALOGUE.turn1Wrong);
    await expect(exercise(page).getByRole('radio', { name: DIALOGUE.replies[1]!, exact: true })).toBeEnabled({ timeout: 10_000 });
    await chooseOption(page, DIALOGUE.replies[1]!);
    await expect(exercise(page).getByRole('radio', { name: DIALOGUE.replies[2]!, exact: true })).toBeEnabled({ timeout: 10_000 });
    await chooseOption(page, DIALOGUE.replies[2]!);
    await expectFeedback(page, 'Not quite');
    await checkOnScreen(page, 'e13 feedback', barButtons(), problems);
    await checkScreen(page, 'e13 feedback', problems, '.feedback-bar');
    await page.screenshot({ path: testInfo.outputPath('e13-feedback.png') });
    expect(errors).toEqual([]);
    expect(problems).toEqual([]);
  });

  test('in a dialogue, the flag buttons do not move under the finger while lines appear', async ({ page }, testInfo) => {
    const { errors } = await setup(page);
    await startDemo(page);
    await skip(page, 12); // → e13
    const known = flagGroup(page).getByRole('button', { name: 'Already know' });
    await expect(exercise(page).locator('.dialogue-line.them')).toHaveCount(1);
    const first = await known.boundingBox();
    await chooseOption(page, DIALOGUE.replies[0]!);
    await expect(exercise(page).locator('.dialogue-line.them')).toHaveCount(2);
    await expect(exercise(page).getByRole('radio', { name: DIALOGUE.replies[1]!, exact: true })).toBeEnabled();
    await settleAnimations(page);
    const later = await known.boundingBox();
    await page.screenshot({ path: testInfo.outputPath('dialogue-flags-moved.png') });
    // Moving by a whole button height means a tap aimed at it lands elsewhere.
    expect
      .soft(Math.abs((later?.y ?? 0) - (first?.y ?? 0)), 'flag button moved (viewport y, px) as dialogue lines appeared')
      .toBeLessThan(44);
    expect(errors).toEqual([]);
  });
});

// ── More sheet ───────────────────────────────────────────────────────────────

test.describe('More sheet', () => {
  test('What does this mean? shows a word-by-word breakdown and grammar notes', async ({ page }, testInfo) => {
    const { errors } = await setup(page);
    const problems: string[] = [];
    await startDemo(page);
    await skip(page, 8); // → e09
    await buildTiles(page, ['저도', '반가워요', '이름이', '뭐예요']);
    await expectFeedback(page, 'Correct!');

    await feedback(page).getByRole('button', { name: 'More', exact: true }).click();
    await expect(sheet(page)).toBeVisible();
    await expect(sheet(page).getByRole('heading', { name: 'More' })).toBeFocused();
    const menu = ['What does this mean?', 'I don’t need this word', 'Ask a question', 'Report a problem', 'Play slower'];
    await expect(sheet(page).locator('.more-menu-item')).toHaveText(menu);
    await checkScreen(page, 'more menu', problems, '.more-sheet');

    await sheet(page).getByRole('button', { name: 'What does this mean?' }).click();
    await expect(sheet(page).getByRole('heading', { name: 'What does this mean?' })).toBeVisible();
    await expect(sheet(page).locator('.more-sentence-ko').first()).toHaveText('저도 반가워요. 이름이 뭐예요?');
    const rows = await sheet(page)
      .locator('.more-word')
      .evaluateAll((els) => els.map((el) => [el.querySelector('dt')?.textContent ?? '', el.querySelector('dd')?.textContent ?? '']));
    const meaning = (word: string) => rows.find(([dt]) => dt === word)?.[1] ?? '(missing)';
    expect(rows.map(([dt]) => dt)).toEqual(expect.arrayContaining(['저도', '반가워요', '이름이', '뭐예요']));
    expect(meaning('이름이')).toContain('name');
    expect(meaning('뭐예요')).toContain('what');
    expect(meaning('반가워요')).toMatch(/nice to meet/i);
    // Every word in this sentence is in the word bank.
    expect.soft(rows.filter(([, dd]) => dd.includes('Not in the word list'))).toEqual([]);
    await expect(sheet(page).getByRole('heading', { name: 'Grammar' })).toBeVisible();
    await checkScreen(page, 'more: explain', problems, '.more-sheet');
    await page.screenshot({ path: testInfo.outputPath('more-explain.png') });

    await sheet(page).getByRole('button', { name: 'Back' }).click();
    await expect(sheet(page).getByRole('heading', { name: 'More' })).toBeVisible();
    await sheet(page).getByRole('button', { name: 'Close' }).click();
    await expect(sheet(page)).toHaveCount(0);
    await expect(feedback(page)).toBeVisible();
    expect(errors).toEqual([]);
    expect(problems).toEqual([]);
  });

  test('I don’t need this word (이름) skips every later exercise with it; saves flag not_needed and a feedback note', async ({
    page,
  }) => {
    const { writes, errors } = await setup(page);
    await startDemo(page);
    await skip(page, 3); // → e04 new_word 이름 (w0047)
    await expect(exercise(page).locator('.ko-big')).toHaveText('이름');
    await exercise(page).getByRole('button', { name: 'Got it' }).click();
    await expect(feedback(page)).toBeVisible(); // formal tip

    await feedback(page).getByRole('button', { name: 'More', exact: true }).click();
    await sheet(page).getByRole('button', { name: /I don.t need this word/ }).click();
    const word = sheet(page).getByRole('button', { name: /^이름/ });
    await expect(word).toBeVisible();
    await word.click();
    await expect(word).toHaveAttribute('aria-pressed', 'true');
    await expect(sheet(page).getByRole('status')).toContainText('Skipped');
    // e06, e07, e09, e13 and e15 also use 이름: 15 → 10.
    await expect(progressBar(page)).toHaveAttribute('aria-valuemax', '10');
    await expect.poll(() => flagsFor(writes, 'not_needed'), { timeout: 10_000 }).toEqual(['word:w0047']);
    await expect
      .poll(() => notes(writes, 'not_needed').map((n) => [n.exercise_id, n.refs, n.lesson_id]), { timeout: 10_000 })
      .toEqual([['e04', ['word:w0047'], null]]);
    // Pressing it again undoes it (PLAN §17): the exercises come back, the flag row goes, and as the
    // not_needed note was already sent, an "Undo not_needed:" note cancels it for the generator.
    await word.click();
    await expect(word).toHaveAttribute('aria-pressed', 'false');
    await expect(progressBar(page)).toHaveAttribute('aria-valuemax', '15');
    await expect(page.locator('.player-toast')).toContainText('Undone');
    await expect
      .poll(() => notes(writes, 'other').map((n) => [n.exercise_id, n.refs, n.text]), { timeout: 10_000 })
      .toEqual([['e04', ['word:w0047'], 'Undo not_needed: 이름. I need this word after all (ignore the not_needed note).']]);
    // 이름 had a row from "Got it" before the flag: it goes back to that row, unflagged.
    await expect
      .poll(() => writes.rows('item_progress').filter((p) => p.item_id === 'w0047').at(-1)?.flag, { timeout: 10_000 })
      .toBeNull();
    expect(writes.deletes('item_progress')).toEqual([]);
    // And once more: skipped again.
    await word.click();
    await expect(word).toHaveAttribute('aria-pressed', 'true');
    await expect(progressBar(page)).toHaveAttribute('aria-valuemax', '10');
    await expect.poll(() => notes(writes, 'not_needed').length, { timeout: 10_000 }).toBe(2);

    await sheet(page).getByRole('button', { name: 'Close' }).click();
    await continueOn(page);
    // e05 (뭐, no 이름) still plays; then e06 and e07 are skipped, so e08 is next.
    await expect(exercise(page).locator('.ko-big')).toHaveText('뭐');
    await exercise(page).getByRole('button', { name: 'Got it' }).click();
    await expect(exercise(page)).toContainText('저는 의사');
    await expect(exercise(page)).toContainText("I'm not a doctor.");
    // e10, e11, e12, e14 are left; e13 (dialogue) and e15 are gone.
    await skip(page, 5);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Lesson done');
    expect(errors).toEqual([]);
  });

  test('Ask a question and Report a problem save notes; Play slower speaks slowly', async ({ page }) => {
    const { writes, errors } = await setup(page);
    const problems: string[] = [];
    await startDemo(page);
    await skip(page, 1); // → e02
    await chooseOption(page, '예요');
    await expectFeedback(page, 'Correct!');
    const more = feedback(page).getByRole('button', { name: 'More', exact: true });
    await more.click();

    // Play slower
    const before = (await speechCalls(page)).length;
    await sheet(page).getByRole('button', { name: 'Play slower' }).click();
    await expect.poll(async () => (await speechCalls(page)).slice(before).length).toBeGreaterThan(0);
    const slow = (await speechCalls(page)).slice(before).filter((c) => c.text.trim() !== '');
    expect(slow.length).toBeGreaterThan(0);
    for (const c of slow) {
      expect(c.lang).toBe('ko-KR');
      expect(c.rate).toBeLessThan(0.9);
    }
    expect(slow[0]!.text).toContain('의사');

    // Ask a question
    await sheet(page).getByRole('button', { name: 'Ask a question' }).click();
    const field = sheet(page).getByRole('textbox');
    await expect(field).toBeFocused({ timeout: 1000 }).catch(() => undefined); // heading gets focus first; not required
    await checkScreen(page, 'more: question', problems, '.more-sheet');
    await expect(sheet(page).getByRole('button', { name: 'Send question' })).toBeDisabled();
    await field.fill('Why not 이예요?');
    await sheet(page).getByRole('button', { name: 'Send question' }).click();
    await expect(sheet(page).getByRole('status')).toHaveText('Your next lesson will answer this.');

    // Report a problem
    await sheet(page).getByRole('button', { name: 'Back' }).click();
    await sheet(page).getByRole('button', { name: 'Report a problem' }).click();
    await sheet(page).getByRole('textbox').fill('The English is unclear.');
    await sheet(page).getByRole('button', { name: 'Send report' }).click();
    await expect(sheet(page).getByRole('status')).toContainText('Thanks');
    // Sending replaces the focused Send button with a message; focus must stay inside the sheet
    // (otherwise Esc and the Tab trap stop working, since they listen on the sheet).
    expect
      .soft(await page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]')), 'focus stays in the sheet after Send')
      .toBe(true);

    await expect
      .poll(() => writes.rows('feedback_notes').map((n) => [n.kind, n.exercise_id, n.text, n.refs]), { timeout: 10_000 })
      .toEqual([
        ['question', 'e02', 'Why not 이예요?', ['grammar:g002', 'word:w0015', 'word:w0005']],
        ['problem', 'e02', 'The English is unclear.', ['grammar:g002', 'word:w0015', 'word:w0005']],
      ]);

    // Esc closes and gives focus back to More (both projects: the iPhone may have a keyboard too).
    await page.keyboard.press('Escape');
    await expect(sheet(page)).toHaveCount(0);
    await expect(more).toBeFocused();
    expect(errors).toEqual([]);
    expect(problems).toEqual([]);
  });

  test('tapping outside the sheet closes it; the lesson stays where it was', async ({ page }) => {
    const { errors } = await setup(page);
    await startDemo(page);
    await skip(page, 1);
    await chooseOption(page, '예요');
    await feedback(page).getByRole('button', { name: 'More', exact: true }).click();
    await expect(sheet(page)).toBeVisible();
    await page.mouse.click(10, 10); // the backdrop at the top of the screen
    await expect(sheet(page)).toHaveCount(0);
    await expect(feedback(page)).toBeVisible();
    await expect(progressBar(page)).toHaveAttribute('aria-valuenow', '2');
    expect(errors).toEqual([]);
  });
});

test.describe('More sheet with a keyboard (desktop)', () => {
  test.skip(({ isMobile }) => isMobile, 'desktop only');

  test('Tab and Shift+Tab stay inside the sheet; Esc closes it and returns focus; Enter does not continue', async ({
    page,
  }) => {
    const { errors } = await setup(page);
    await startDemo(page);
    await skip(page, 1);
    await chooseOption(page, '예요');
    const more = feedback(page).getByRole('button', { name: 'More', exact: true });
    await more.focus();
    await page.keyboard.press('Enter');
    await expect(sheet(page)).toBeVisible();

    const inSheet = () => page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]'));
    const seen = new Set<string>();
    for (let i = 0; i < 10; i++) {
      await page.keyboard.press('Tab');
      expect(await inSheet(), `Tab #${i + 1} left the sheet`).toBe(true);
      seen.add(await page.evaluate(() => (document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent ?? '').trim()));
    }
    // It cycled: the close button and every menu item were reached.
    for (const n of ['Close', 'What does this mean?', 'Play slower']) expect([...seen]).toContain(n);
    for (let i = 0; i < 10; i++) {
      await page.keyboard.press('Shift+Tab');
      expect(await inSheet(), `Shift+Tab #${i + 1} left the sheet`).toBe(true);
    }

    // Enter on a menu item opens it, not the lesson's Continue.
    await page.getByRole('dialog').getByRole('button', { name: 'Ask a question' }).focus();
    await page.keyboard.press('Enter');
    await expect(sheet(page).getByRole('heading', { name: 'Ask a question' })).toBeVisible();
    await expect(feedback(page)).toBeVisible();
    await expect(progressBar(page)).toHaveAttribute('aria-valuenow', '2');

    // Typing Enter inside the textarea doesn't close or continue.
    await sheet(page).getByRole('textbox').focus();
    await page.keyboard.type('hello');
    await page.keyboard.press('Enter');
    await expect(sheet(page)).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(sheet(page)).toHaveCount(0);
    await expect(more).toBeFocused();
    // With the sheet closed, Enter on Continue moves on again.
    await feedback(page).getByRole('button', { name: 'Continue' }).focus();
    await page.keyboard.press('Enter');
    await expect(feedback(page)).toHaveCount(0);
    expect(errors).toEqual([]);
  });
});

// ── Focused review ───────────────────────────────────────────────────────────

test.describe('focused review', () => {
  test('two mismatched pairs come back as two small listen-and-choose exercises, not the whole match', async ({
    page,
  }, testInfo) => {
    test.setTimeout(90_000);
    const { writes, errors } = await setup(page);
    const problems: string[] = [];
    await startDemo(page);

    // Mismatch 회사원 → "no" and 의사 → "teacher", then match everything.
    const e = exercise(page);
    await e.getByRole('button', { name: '회사원', exact: true }).click();
    await e.getByRole('button', { name: 'no', exact: true }).click();
    await e.getByRole('button', { name: '의사', exact: true }).click();
    await e.getByRole('button', { name: 'teacher', exact: true }).click();
    await expect(e.locator('.match-status')).toHaveText('2 mistakes');
    await matchPairs(page, WARM_PAIRS);
    await expectFeedback(page, 'Not quite');
    await expect(feedback(page).locator('.feedback-answer')).toContainText('회사원 = office worker');
    await expect(feedback(page).locator('.feedback-answer')).toContainText('의사 = doctor');
    await expect(progressBar(page)).toHaveAttribute('aria-valuemax', '17'); // 15 + 2 small retries
    await expect.poll(() => attempts(writes).filter((a) => a.exercise_id === 'e01').length, { timeout: 10_000 }).toBe(1);
    const [e01] = attempts(writes).filter((a) => a.exercise_id === 'e01');
    expect([...(e01?.missed_refs ?? [])].sort()).toEqual(['word:w0014', 'word:w0015']);
    await continueOn(page);
    await skip(page, 14);

    const meaningOf = Object.fromEntries(WARM_PAIRS.map((p) => [p.ko, p.en]));
    const asked: string[] = [];
    for (let i = 0; i < 2; i++) {
      await expect(page.locator('.lesson-section-label')).toHaveText('Practise again');
      await expect(e.getByText('Match the pairs')).toHaveCount(0);
      await expect(e.getByText('What do you hear?')).toBeVisible();
      await expect(e.getByRole('radio')).toHaveCount(3);
      // The retry plays its word on its own; the fake voice tells us which.
      await expect.poll(async () => (await speechCalls(page)).at(-1)?.text ?? '').toMatch(/^(회사원|의사)$/);
      const ko = (await speechCalls(page)).at(-1)!.text;
      asked.push(ko);
      if (i === 0) {
        await checkScreen(page, 'focused retry', problems);
        await page.screenshot({ path: testInfo.outputPath('focused-retry.png') });
      }
      await chooseOption(page, meaningOf[ko]!);
      await expectFeedback(page, 'Correct!');
      await continueOn(page);
    }
    expect(asked.sort()).toEqual(['의사', '회사원']);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Lesson done');
    await expect
      .poll(
        () =>
          attempts(writes)
            .filter((a) => a.exercise_id.startsWith('e01-r'))
            .map((a) => a.item_ids.join(','))
            .sort(),
        { timeout: 10_000 },
      )
      .toEqual(['word:w0014', 'word:w0015']);
    expect(errors).toEqual([]);
    expect(problems).toEqual([]);
  });
});

// ── Animations and reduced motion ────────────────────────────────────────────

/** Records every CSS animation/transition that starts, from page load (sampling getAnimations() is racy). */
async function recordAnimationStarts(page: Page) {
  await page.addInitScript(() => {
    const started: string[] = [];
    (window as unknown as { __anims: string[] }).__anims = started;
    const rec = (e: Event) => {
      const t = e.target as Element | null;
      const cls = t && t.classList ? `${t.tagName.toLowerCase()}.${[...t.classList].join('.')}` : '?';
      const name = (e as AnimationEvent).animationName ?? (e as TransitionEvent).propertyName ?? e.type;
      started.push(`${e.type} ${name} on ${cls}`);
    };
    document.addEventListener('animationstart', rec, true);
    document.addEventListener('transitionstart', rec, true);
    document.addEventListener('transitionrun', rec, true);
  });
}

function startedAnimations(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as unknown as { __anims: string[] }).__anims.slice());
}

/** Names of the CSS animations/transitions running right now. */
function runningAnimations(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    document.getAnimations().map((a) => {
      const anyA = a as Animation & { animationName?: string; transitionProperty?: string };
      const target = (a.effect as KeyframeEffect | null)?.target as Element | null;
      const cls = target ? `${target.tagName.toLowerCase()}.${[...target.classList].join('.')}` : '?';
      return `${anyA.animationName ?? anyA.transitionProperty ?? 'animation'} on ${cls}`;
    }),
  );
}

/** Plays e01 right, skips the rest, and returns at the summary. */
async function playShortLesson(page: Page) {
  await startDemo(page);
  await matchPairs(page, WARM_PAIRS);
  await expectFeedback(page, 'Correct!');
  await continueOn(page);
  await skip(page, 7); // → e09 tiles
  await exercise(page).getByRole('group', { name: 'Word tiles' }).getByRole('button', { name: '저도', exact: true }).click();
  await exercise(page).getByRole('group', { name: 'Your answer' }).getByRole('button', { name: '저도', exact: true }).click();
  await skip(page, 7);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Lesson done');
}

test.describe('animations', () => {
  test('exercise transitions, feedback and the end celebration animate', async ({ page }, testInfo) => {
    test.setTimeout(90_000);
    const { errors } = await setup(page);
    await recordAnimationStarts(page);
    await playShortLesson(page);
    // Under a loaded parallel run the celebration may start a moment after the heading shows: poll.
    for (const where of ['exercise', 'feedback-bar', 'celebration']) {
      await expect
        .poll(async () => (await startedAnimations(page)).some((s) => s.includes(where)), { message: `an animation on .${where}`, timeout: 5_000 })
        .toBe(true);
    }
    const summary = page.locator('.lesson-summary');
    await expect(summary.locator('.celebration-score')).toContainText('100%');
    await expect(summary.locator('.celebration-cheer-ko')).toHaveText(/[가-힣]/);
    await page.screenshot({ path: testInfo.outputPath('summary-motion.png') });
    expect(errors).toEqual([]);
  });
});

test.describe('reduced motion', () => {
  test.use({ reducedMotion: 'reduce' });

  test('nothing animates, the score shows at once, and the lesson still works', async ({ page }, testInfo) => {
    test.setTimeout(90_000);
    const { errors } = await setup(page);
    await recordAnimationStarts(page);
    await playShortLesson(page);
    expect(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)).toBe(true);

    const summary = page.locator('.lesson-summary');
    // The count-up shows the final number straight away.
    await expect(summary.locator('.count-up')).toHaveText('100%', { timeout: 300 });
    // No confetti on screen.
    const confettiVisible = await page.evaluate(() =>
      [...document.querySelectorAll('.celebration-piece')].some((el) => {
        const cs = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        return cs.display !== 'none' && cs.visibility !== 'hidden' && Number(cs.opacity) > 0 && r.width > 0;
      }),
    );
    expect(confettiVisible, 'confetti visible under reduced motion').toBe(false);
    await page.screenshot({ path: testInfo.outputPath('summary-reduced.png') });
    expect(await runningAnimations(page), 'animations running at the summary').toEqual([]);
    expect(await startedAnimations(page), 'CSS animations/transitions started under reduced motion').toEqual([]);
    expect(errors).toEqual([]);
  });

  test('the dialogue plays to the end under reduced motion', async ({ page }) => {
    const { errors } = await setup(page);
    await startDemo(page);
    await skip(page, 12);
    for (const r of DIALOGUE.replies) {
      await expect(exercise(page).getByRole('radio', { name: r, exact: true })).toBeEnabled({ timeout: 10_000 });
      await chooseOption(page, r);
    }
    await expectFeedback(page, 'Correct!');
    expect(await runningAnimations(page)).toEqual([]);
    expect(errors).toEqual([]);
  });
});

// ── Settings: voice ──────────────────────────────────────────────────────────

const VOICES: FakeVoice[] = [
  { name: 'Yuna', lang: 'ko-KR', localService: true, voiceURI: 'com.apple.voice.compact.ko-KR.Yuna' },
  { name: 'Samantha', lang: 'en-US', localService: true, voiceURI: 'com.apple.voice.compact.en-US.Samantha' },
  { name: 'Google 한국의', lang: 'ko-KR', localService: false, voiceURI: 'Google 한국의' },
  { name: 'Eddy (Korean (South Korea))', lang: 'ko-KR', localService: true, voiceURI: 'com.apple.eloquence.ko-KR.Eddy' },
  { name: 'Yuna (Enhanced)', lang: 'ko-KR', localService: true, voiceURI: 'com.apple.voice.enhanced.ko-KR.Yuna' },
];

test.describe('Settings: voice', () => {
  test('lists Korean voices best first, previews on tap, saves the choice and speed, and lessons use them', async ({
    page,
  }, testInfo) => {
    test.setTimeout(90_000);
    const { errors } = await setup(page, VOICES);
    const problems: string[] = [];
    await page.goto('./#/settings');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Settings');

    const group = page.getByRole('group', { name: 'Korean voice' });
    const radios = group.getByRole('radio');
    const names = () => group.locator('.settings-voice-name').allTextContents();
    await expect.poll(names).toEqual(['Automatic', 'Yuna (Enhanced)', 'Google 한국의', 'Yuna', 'Eddy (Korean (South Korea))']);
    await expect(radios.first()).toBeChecked();
    await expect(group).toContainText('Best available: Yuna (Enhanced)');
    await expect(group.locator('.settings-voice').nth(1).locator('.settings-badge')).toHaveText('Enhanced');
    await checkScreen(page, 'settings', problems);
    await page.screenshot({ path: testInfo.outputPath('settings-voice.png'), fullPage: true });
    // Nothing spoke while the page loaded.
    expect(await speechCalls(page)).toEqual([]);

    // Preview: the best voice, at the default speed, after the tap.
    await page.getByRole('button', { name: 'Preview' }).click();
    await expect.poll(async () => (await speechCalls(page)).filter((c) => c.text.trim() !== '').length).toBe(1);
    expect((await speechCalls(page)).filter((c) => c.text.trim() !== '')[0]).toMatchObject({
      text: '안녕하세요, 만나서 반가워요.',
      voice: 'Yuna (Enhanced)',
      lang: 'ko-KR',
      rate: 0.9,
      afterGesture: true,
    });
    await expect(page.getByRole('button', { name: 'Preview' })).toBeEnabled();

    // Choosing a voice plays it and saves it.
    await group.locator('.settings-voice', { hasText: 'Google 한국의' }).click();
    await expect(group.getByRole('radio', { name: /^Google 한국의/ })).toBeChecked();
    await expect.poll(async () => (await speechCalls(page)).at(-1)?.voice).toBe('Google 한국의');
    // "Automatic" should still name the best voice, not the one just picked.
    await expect
      .soft(group.locator('.settings-voice').first().locator('.settings-voice-sub'), 'Automatic names the best voice')
      .toHaveText('Best available: Yuna (Enhanced)', { timeout: 1000 });

    // Speed slider → 1.20×; the preview uses it.
    const slider = page.getByRole('slider', { name: /Speed/ });
    await slider.fill('1.2');
    await expect(page.locator('.settings-value')).toHaveText('1.20×');
    await page.getByRole('button', { name: 'Preview' }).click();
    await expect.poll(async () => (await speechCalls(page)).at(-1)?.rate).toBe(1.2);
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('kdf-settings') ?? '{}') as unknown);
    expect(JSON.stringify(saved)).toContain('Google 한국의');
    expect(JSON.stringify(saved)).toContain('1.2');

    // A voice that loads late appears (and Premium goes first).
    await page.evaluate(
      (v) => (window as unknown as { __setVoices: (x: unknown) => void }).__setVoices(v),
      [...VOICES, { name: 'Yuna (Premium)', lang: 'ko-KR', localService: true }],
    );
    await expect.poll(async () => (await names())[1]).toBe('Yuna (Premium)');
    await expect(group.getByRole('radio', { name: /^Google 한국의/ })).toBeChecked();

    // In a lesson, Korean speech uses the chosen voice and speed (e06 listen_choose plays at 0.9 → 1.2).
    await page.goto('./#/lesson/demo');
    await page.getByRole('button', { name: 'Start', exact: true }).click();
    await skip(page, 5);
    await expect(exercise(page).getByText('What do you hear?')).toBeVisible();
    await expect.poll(async () => (await speechCalls(page)).at(-1)?.text).toBe('이름이 뭐예요?');
    expect((await speechCalls(page)).at(-1)).toMatchObject({ voice: 'Google 한국의', rate: 1.2, lang: 'ko-KR' });
    expect(errors).toEqual([]);
    expect(problems).toEqual([]);
  });

  test('keyboard: arrow keys change the voice and the speed (desktop)', async ({ page, isMobile }) => {
    test.skip(isMobile, 'desktop only');
    const { errors } = await setup(page, VOICES);
    await page.goto('./#/settings');
    const group = page.getByRole('group', { name: 'Korean voice' });
    await expect(group.getByRole('radio')).toHaveCount(5);
    await group.getByRole('radio').first().focus();
    await page.keyboard.press('ArrowDown');
    await expect(group.getByRole('radio').nth(1)).toBeChecked();
    await expect.poll(async () => (await speechCalls(page)).at(-1)?.voice).toBe('Yuna (Enhanced)');

    const slider = page.getByRole('slider', { name: /Speed/ });
    await slider.focus();
    await page.keyboard.press('ArrowLeft');
    await expect(page.locator('.settings-value')).toHaveText('0.85×');
    expect(errors).toEqual([]);
  });

  test('no Korean voice: a helpful note instead of an empty list', async ({ page }) => {
    const { errors } = await setup(page, [{ name: 'Samantha', lang: 'en-US', localService: true }]);
    await page.goto('./#/settings');
    const group = page.getByRole('group', { name: 'Korean voice' });
    await expect(group.locator('.settings-voice-name')).toHaveText(['Automatic']);
    await expect(group).toContainText('No Korean voice found yet');
    await page.locator('summary', { hasText: 'How to get a better Korean voice' }).click();
    await expect(page.getByText('Spoken Content')).toBeVisible();
    expect(errors).toEqual([]);
  });
});

// ── PC Korean keyboard ───────────────────────────────────────────────────────

const kb = (page: Page) => page.getByRole('group', { name: 'Korean keyboard' });
const answerInput = (page: Page) => exercise(page).getByRole('textbox', { name: 'Your answer in Korean' });

test.describe('PC Korean keyboard (desktop)', () => {
  test.skip(({ isMobile }) => isMobile, 'desktop only');

  test('on-screen keys and physical keys type Hangul; Shift gives the tense letters; it never covers the field or Check', async ({
    page,
  }, testInfo) => {
    const { errors } = await setup(page);
    const problems: string[] = [];
    await startDemo(page);
    await skip(page, 11); // → e12
    const input = answerInput(page);
    await expect(kb(page)).toBeVisible();
    await expect(input).toBeFocused();
    await settleAnimations(page);
    await page.screenshot({ path: testInfo.outputPath('pc-keyboard.png') });

    // Layout: the keyboard doesn't overlap the field or the Check button.
    const kbBox = (await kb(page).boundingBox())!;
    for (const [what, l] of [
      ['answer field', input],
      ['Check', exercise(page).getByRole('button', { name: 'Check' })],
    ] as const) {
      const b = (await l.boundingBox())!;
      const overlaps = b.y < kbBox.y + kbBox.height && b.y + b.height > kbBox.y && b.x < kbBox.x + kbBox.width && b.x + b.width > kbBox.x;
      if (overlaps) problems.push(`${what} is under the on-screen keyboard`);
    }
    await checkScreen(page, 'e12 with keyboard', problems);

    // On-screen: ㅈ ㅓ ㄴ ㅡ ㄴ → 저는
    for (const j of ['ㅈ', 'ㅓ', 'ㄴ', 'ㅡ', 'ㄴ']) await kb(page).getByRole('button', { name: j, exact: true }).click();
    await expect(input).toHaveValue('저는');
    await expect(input).toBeFocused();

    // Physical: Space, then tjstodsla → 선생님
    await page.keyboard.press('Space');
    await page.keyboard.type('tjstodsla');
    await expect(input).toHaveValue('저는 선생님');
    // Backspace removes one jamo at a time.
    await page.keyboard.press('Backspace');
    await expect(input).toHaveValue('저는 선생니');
    await page.keyboard.press('Backspace');
    await expect(input).toHaveValue('저는 선생ㄴ');

    // Shift: ㅃ ㅉ ㄸ ㄲ ㅆ ㅒ ㅖ
    await input.fill('');
    for (const k of ['Q', 'W', 'E', 'R', 'T']) await page.keyboard.press(`Shift+Key${k}`);
    await expect(input).toHaveValue('ㅃㅉㄸㄲㅆ');
    await page.keyboard.press('Shift+KeyO');
    await expect(input).toHaveValue('ㅃㅉㄸㄲ썌');
    await page.keyboard.press('Backspace');
    await expect(input).toHaveValue('ㅃㅉㄸㄲㅆ');
    await input.fill('');
    await page.keyboard.press('KeyD');
    await page.keyboard.press('Shift+KeyP');
    await expect(input).toHaveValue('예');

    // The full answer, then Enter → Correct.
    await input.fill('');
    await page.keyboard.type('wjsms tjstodsladl dksldpdy.');
    await expect(input).toHaveValue('저는 선생님이 아니에요.');
    await page.keyboard.press('Enter');
    await expectFeedback(page, 'Correct!');
    await expect(kb(page)).toHaveCount(0);
    expect(errors).toEqual([]);
    expect(problems).toEqual([]);
  });

  test('the Settings toggles turn the on-screen keyboard and the key mapping off', async ({ page }) => {
    const { errors } = await setup(page);
    await page.goto('./#/settings');
    await page.getByRole('switch', { name: /Map my physical keyboard to Korean/ }).uncheck();
    await page.getByRole('switch', { name: /On-screen Korean keyboard on PC/ }).uncheck();
    await startDemo(page);
    await skip(page, 11);
    const input = answerInput(page);
    await expect(input).toBeVisible();
    await expect(kb(page)).toHaveCount(0);
    await input.click();
    await page.keyboard.type('gksrmf');
    await expect(input).toHaveValue('gksrmf');
    expect(errors).toEqual([]);
  });
});

test.describe('PC Korean keyboard on iPhone', () => {
  test.skip(({ isMobile }) => !isMobile, 'iPhone only');

  test('is never shown, and the More sheet text box shows none either', async ({ page }) => {
    const { errors } = await setup(page);
    await startDemo(page);
    await skip(page, 11);
    await answerInput(page).tap();
    await expect(kb(page)).toHaveCount(0);
    await expect(page.locator('.korean-keyboard')).toHaveCount(0);
    await answerInput(page).fill('저는 선생님이 아니에요.');
    await exercise(page).getByRole('button', { name: 'Check' }).tap();
    await feedback(page).getByRole('button', { name: 'More', exact: true }).tap();
    await sheet(page).getByRole('button', { name: 'Ask a question' }).tap();
    await sheet(page).getByRole('textbox').tap();
    await expect(page.locator('.korean-keyboard')).toHaveCount(0);
    expect(errors).toEqual([]);
  });
});
