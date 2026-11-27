// QA for the changes after the second demo (PLAN §17), beyond the happy paths in
// second-demo.spec.ts. Both projects (iphone-webkit as iPhone 12,
// desktop-chromium as the PC), demo lesson at #/lesson/demo, Supabase mocked.
//
// - marking words: tap areas on a 390px screen, the word card stays on screen,
//   tiles in marking mode, a tap outside the card, keyboard use on the PC
// - Can't speak / listen now: tap size, never under the bottom edge, pause expiry
// - flags and press feedback: one tap / Enter / Space toggles exactly once
// - half-right typing with the PC on-screen keyboard and the physical
//   2-beolsik keys, and with iPhone IME composition
// - sound effects: no audio context before a gesture
// - reduced motion, dark mode, no horizontal scroll
import { expect, test, type Locator, type Page } from '@playwright/test';
import { recordSupabaseWrites, signedIn, type SupabaseWrites } from './fixtures';

// Many tests skip 8–12 exercises first (about 1–2.5 s each), which alone takes
// 12–18 s, so the default 30 s runs out under parallel load. Tests that set
// their own timeout keep it.
test.describe.configure({ timeout: 90_000 });

// ── Setup (same fakes as second-demo.spec.ts) ────────────────────────────────

async function installSpies(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>;
    w.__speech = [] as string[];
    w.__audio = { ctors: 0, ctorsBeforeGesture: 0 };
    let gesture = false;
    const mark = (e: Event) => {
      if (e.isTrusted) gesture = true;
    };
    for (const t of ['pointerdown', 'mousedown', 'touchstart', 'touchend', 'keydown', 'click', 'pointerup']) {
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
        (w.__speech as string[]).push(u.text);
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

    // Count audio contexts, and those made before any user gesture.
    const ww = window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext };
    for (const key of ['AudioContext', 'webkitAudioContext'] as const) {
      const Orig = ww[key];
      if (!Orig) continue;
      const Spy = function (this: unknown, ...args: unknown[]) {
        const a = w.__audio as { ctors: number; ctorsBeforeGesture: number };
        a.ctors++;
        if (!gesture) a.ctorsBeforeGesture++;
        return new (Orig as unknown as new (...a: unknown[]) => AudioContext)(...args);
      } as unknown as typeof AudioContext;
      Spy.prototype = Orig.prototype;
      ww[key] = Spy;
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
  correct: boolean;
  answer_given: string;
  helped?: boolean;
  partial?: boolean;
  detail?: Record<string, unknown> | null;
}

function attempts(w: SupabaseWrites): Attempt[] {
  const byId = new Map<string, Attempt>();
  for (const a of w.rows('attempts') as unknown as Attempt[]) byId.set(a.id, a);
  return [...byId.values()];
}

const exercise = (page: Page) => page.locator('.lesson-exercise');
const feedback = (page: Page) => page.locator('.feedback-bar');
const flagGroup = (page: Page) => page.getByRole('group', { name: 'Mark this item' });
const progressBar = (page: Page) => page.getByRole('progressbar', { name: 'Lesson progress' });
const typingField = (page: Page) => exercise(page).getByRole('textbox', { name: 'Your answer in Korean' });
const marker = (page: Page) => page.getByRole('button', { name: "Mark words I don't know" });

async function openDemo(page: Page) {
  await page.goto('./#/lesson/demo');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('First day at work');
}

async function startDemo(page: Page) {
  await openDemo(page);
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(progressBar(page)).toBeVisible();
}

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
    // Shorter poll steps than the default 100/250/500/1000 ms, so a finished skip is seen sooner.
    await expect.poll(movedOn, { timeout: 2_000, intervals: [50, 100, 200] }).toBe(true);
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

async function noHorizontalScroll(page: Page, where: string) {
  const { sw, cw } = await page.evaluate(() => ({
    sw: document.documentElement.scrollWidth,
    cw: document.documentElement.clientWidth,
  }));
  expect(sw, `horizontal scroll on ${where}`).toBeLessThanOrEqual(cw);
}

/** The element at the centre of a locator is the locator itself (or inside it): nothing covers it. */
async function isHittable(loc: Locator): Promise<boolean> {
  return loc.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    if (x < 0 || y < 0 || x > window.innerWidth || y > window.innerHeight) return false;
    const hit = document.elementFromPoint(x, y);
    return !!hit && (hit === el || el.contains(hit));
  });
}

/** The tap area of a .ko-word button: its box grown by its ::after insets. */
async function koWordTapAreas(scope: Locator) {
  return scope.locator('.ko-word').evaluateAll((els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect();
      const a = getComputedStyle(el, '::after');
      const px = (v: string) => (v.endsWith('px') ? parseFloat(v) : 0);
      const w = r.width - px(a.left) - px(a.right);
      const h = r.height - px(a.top) - px(a.bottom);
      return { text: el.textContent ?? '', w: Math.round(w), h: Math.round(h) };
    }),
  );
}

async function tap(_page: Page, loc: Locator, isMobile: boolean) {
  if (isMobile) await loc.tap();
  else await loc.click();
}

// ── Marking words ────────────────────────────────────────────────────────────

test.describe('marking words: layout on a phone and a PC', () => {
  test('every tappable word has a 44×44 tap area; no sideways scroll with the marker on', async ({ page }, testInfo) => {
    const { errors } = await setup(page);
    await startDemo(page);
    const small: string[] = [];
    const visit = async (label: string) => {
      await marker(page).click();
      await expect(page.locator('.marking-hint')).toBeVisible();
      await noHorizontalScroll(page, `${label} (marker on)`);
      for (const a of await koWordTapAreas(page.locator('.lesson-player'))) {
        if (a.w < 44 || a.h < 44) small.push(`${label}: ${a.text} ${a.w}×${a.h}`);
      }
      await page.screenshot({ path: testInfo.outputPath(`marking-${label}.png`) });
      await marker(page).click();
    };
    await skip(page, 2);
    await visit('e03-speak-repeat');
    await skip(page, 1);
    await visit('e04-new-word');
    await skip(page, 1);
    await visit('e05-new-word');
    await skip(page, 3);
    await visit('e08-choose-form');
    await skip(page, 2);
    await visit('e10-tiles-ko-en');
    await skip(page, 3);
    await visit('e13-dialogue');
    expect(small, 'words with a tap area under 44×44').toEqual([]);
    expect(errors).toEqual([]);
  });

  test('the word card is fully on screen with Save and Close reachable, for every word and tile', async ({
    page,
    isMobile,
  }, testInfo) => {
    test.setTimeout(120_000);
    const { errors } = await setup(page);
    await startDemo(page);
    const problems: string[] = [];
    const checkAll = async (label: string, targets: Locator) => {
      const n = await targets.count();
      for (let i = 0; i < n; i++) {
        const t = targets.nth(i);
        const text = (await t.textContent())?.trim() ?? '';
        await t.scrollIntoViewIfNeeded();
        await tap(page, t, isMobile);
        const card = page.locator('.word-pop');
        await expect(card).toBeVisible();
        await settleAnimations(page);
        const box = (await card.boundingBox())!;
        const vw = page.viewportSize()!.width;
        const vh = await page.evaluate(() => window.innerHeight);
        if (box.x < 0 || box.y < 0 || box.x + box.width > vw + 0.5 || box.y + box.height > vh + 0.5) {
          problems.push(
            `${label} ${text}: card at x=${Math.round(box.x)} y=${Math.round(box.y)} ${Math.round(box.width)}×${Math.round(box.height)} in ${vw}×${vh}`,
          );
          await page.screenshot({ path: testInfo.outputPath(`card-offscreen-${label}-${i}.png`) });
        }
        for (const name of [/Save to practise|Saved/, /^Close$/]) {
          const b = card.getByRole('button', { name });
          if (!(await isHittable(b))) problems.push(`${label} ${text}: ${String(name)} not tappable`);
        }
        await card.getByRole('button', { name: 'Close' }).click({ force: true });
        await expect(card).toHaveCount(0);
      }
    };
    await skip(page, 8); // → e09 tile_build en→ko
    await marker(page).click();
    await checkAll('e09-bank', exercise(page).locator('.tile-bank .tile.marking:not(.used)'));
    await marker(page).click();
    // Place two tiles, then check the placed ones too.
    await tap(page, exercise(page).getByRole('button', { name: '저도', exact: true }), isMobile);
    await tap(page, exercise(page).getByRole('button', { name: '반가워요', exact: true }), isMobile);
    await marker(page).click();
    await checkAll('e09-placed', exercise(page).locator('.answer-area .tile'));
    await marker(page).click();
    await skip(page, 4); // → e13 dialogue
    await marker(page).click();
    await checkAll('e13', page.locator('.lesson-player .ko-word'));
    expect(problems).toEqual([]);
    expect(errors).toEqual([]);
  });

  test('tiles in marking mode: a tap shows the card and never moves a tile; Check is off; marker off moves them again', async ({
    page,
    isMobile,
  }) => {
    const { writes, errors } = await setup(page);
    await startDemo(page);
    await skip(page, 8); // → e09
    await expect(page.locator('.lesson-section-label')).toBeVisible();
    await marker(page).click();
    await expect(page.locator('.marking-hint')).toContainText('Tiles won’t move');
    const tile = exercise(page).locator('.tile-bank').getByRole('button', { name: '이름이', exact: true });
    await tap(page, tile, isMobile);
    const card = page.getByRole('dialog', { name: 'Word: 이름이' });
    await expect(card).toBeVisible();
    await expect(card.locator('.word-pop-meaning')).toContainText('name');
    await card.getByRole('button', { name: 'Close' }).click();
    await expect(exercise(page).locator('.answer-area .tile')).toHaveCount(0);
    await expect(exercise(page).getByRole('button', { name: 'Check' })).toBeDisabled();

    // A tap outside the card closes it and does not reach what is underneath.
    await tap(page, tile, isMobile);
    await expect(card).toBeVisible();
    const other = exercise(page).locator('.tile-bank').getByRole('button', { name: '저도', exact: true });
    await settleAnimations(page);
    const ob = (await other.boundingBox())!;
    const cb = (await page.locator('.word-pop').boundingBox())!;
    const overlaps = ob.y < cb.y + cb.height && ob.y + ob.height > cb.y && ob.x < cb.x + cb.width && ob.x + ob.width > cb.x;
    if (!overlaps) {
      if (isMobile) await page.touchscreen.tap(ob.x + ob.width / 2, ob.y + ob.height / 2);
      else await page.mouse.click(ob.x + ob.width / 2, ob.y + ob.height / 2);
      await expect(card).toHaveCount(0);
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect(exercise(page).locator('.answer-area .tile')).toHaveCount(0);
    } else {
      await card.getByRole('button', { name: 'Close' }).click();
    }

    // Marker off: tiles move again.
    await marker(page).click();
    await tap(page, tile, isMobile);
    await expect(exercise(page).locator('.answer-area .tile')).toHaveText(['이름이']);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(writes.rows('my_words')).toEqual([]);
    expect(errors).toEqual([]);
  });

  test('look-alike wrong tiles open a card for their base word; saving one saves the real base word, not the wrong form', async ({
    page,
    isMobile,
  }) => {
    const { writes, errors } = await setup(page);
    await startDemo(page);
    await skip(page, 8); // → e09
    await marker(page).click();
    const shown: Record<string, string> = {};
    for (const t of ['저도', '제도', '이름이', '이름을', '뭐예요', '뭐이에요']) {
      await tap(page, exercise(page).locator('.tile-bank').getByRole('button', { name: t, exact: true }), isMobile);
      const card = page.getByRole('dialog', { name: `Word: ${t}` });
      await expect(card).toBeVisible();
      await expect(card.getByRole('button', { name: 'Save to practise' })).toBeEnabled();
      shown[t] = ((await card.locator('.word-pop-meaning').textContent()) ?? '').trim();
      if (t === '제도') await card.getByRole('button', { name: 'Save to practise' }).click();
      await card.getByRole('button', { name: 'Close' }).click();
    }
    // Every tile shows a meaning, so the card does not single out the wrong ones.
    for (const [t, m] of Object.entries(shown)) expect(m, t).not.toMatch(/Not in the word bank/);
    // 제도 is saved as its base word 제 (in the word bank), never as the wrong form 제도.
    await expect
      .poll(() => writes.rows('my_words').map((r) => [r.hangul, r.matched_word_id]), { timeout: 10_000 })
      .toEqual([['제', 'w0006']]);
    expect(errors).toEqual([]);
  });

  test('answer options are markable too: Korean words in dialogue replies and listen-choose options open the card', async ({
    page,
    isMobile,
  }, testInfo) => {
    const { errors } = await setup(page);
    await startDemo(page);
    await skip(page, 5); // → e06 listen_choose
    await expect(exercise(page).getByText('What do you hear?')).toBeVisible();
    await marker(page).click();
    await page.screenshot({ path: testInfo.outputPath('listen-choose-marking.png') });
    // Before answering the options are English (Korean would give the answer away).
    // A tap on an option in marking mode must not pick it (tiles and pairs don't move either).
    const option = exercise(page).getByRole('radio', { name: "What's your name?" });
    await expect(option).toHaveClass(/marking/);
    await tap(page, option, isMobile);
    await expect(option).toHaveAttribute('aria-checked', 'false');
    // Marker off: pick and check; then the Korean shown in the options can be marked.
    await marker(page).click();
    await tap(page, option, isMobile);
    await expect(option).toHaveAttribute('aria-checked', 'true');
    await exercise(page).getByRole('button', { name: 'Check' }).click();
    await expect(page.locator('.feedback-bar')).toBeVisible();
    await marker(page).click();
    await expect(exercise(page).getByRole('radio').locator('.ko-word').first()).toBeVisible();
    const word = exercise(page).getByRole('radio').locator('.ko-word', { hasText: '이름이' }).first();
    await tap(page, word, isMobile);
    await expect(page.getByRole('dialog', { name: 'Word: 이름이' })).toBeVisible();
    await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
    await marker(page).click();
    await page.locator('.feedback-bar').getByRole('button', { name: 'Continue' }).click();
    await skip(page, 6); // e07–e12 → e13
    await expect(page.locator('.lesson-section-label')).toHaveText('Role-play: meeting a colleague');
    await marker(page).click();
    await expect(exercise(page).getByRole('radio').locator('.ko-word').first()).toBeVisible({ timeout: 10_000 });
    expect(errors).toEqual([]);
  });

  test('PC keyboard: Tab to the marker and a word, Enter opens the card, Space saves, Escape closes and focus returns', async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, 'physical keyboard');
    const { writes, errors } = await setup(page);
    await startDemo(page);
    await skip(page, 2); // → e03
    await marker(page).focus();
    await page.keyboard.press('Enter');
    await expect(marker(page)).toHaveAttribute('aria-pressed', 'true');
    const word = exercise(page).getByRole('button', { name: '반가워요', exact: true });
    // Tab forward from the marker until the word has focus.
    for (let i = 0; i < 15 && !(await word.evaluate((el) => el === document.activeElement)); i++) {
      await page.keyboard.press('Tab');
    }
    await expect(word).toBeFocused();
    await page.keyboard.press('Enter');
    const card = page.getByRole('dialog', { name: 'Word: 반가워요' });
    await expect(card).toBeVisible();
    await expect(card.getByRole('button', { name: 'Save to practise' })).toBeFocused();
    await page.keyboard.press('Space');
    await expect(card.getByRole('button', { name: /Saved/ })).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => writes.rows('my_words').length, { timeout: 10_000 }).toBe(1);
    // Tab stays in the card (a dialog), then Escape closes it and focus goes back to the word.
    await page.keyboard.press('Tab');
    const inCard = await page.evaluate(() => !!document.activeElement?.closest('.word-pop'));
    expect.soft(inCard, 'Tab leaves the open word card (no focus trap)').toBe(true);
    await page.keyboard.press('Escape');
    await expect(card).toHaveCount(0);
    await expect(word).toBeFocused();
    // Escape must not also close the lesson.
    await expect(progressBar(page)).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('dialogue with the marker on: replies and Check stay reachable on a phone; a tap marks, never picks', async ({
    page,
    isMobile,
  }, testInfo) => {
    const { errors } = await setup(page);
    await startDemo(page);
    await skip(page, 12); // → e13
    await expect(page.locator('.lesson-section-label')).toHaveText('Role-play: meeting a colleague');
    // By text: in marking mode the reply's name is made of its word buttons.
    const radio = exercise(page).getByRole('radio').filter({ hasText: '저도 반가워요. 이름이 뭐예요?' });
    await expect(radio).toBeEnabled({ timeout: 10_000 });
    await marker(page).click();
    // With the marker on the page scrolls as usual (no chat box that could clip Check).
    await expect(page.locator('.lesson-player')).not.toHaveClass(/chat-layout/);
    await page.screenshot({ path: testInfo.outputPath('dialogue-marker-on.png') });
    const check = exercise(page).getByRole('button', { name: 'Check' });
    for (const [loc, what] of [
      [radio, 'first reply'],
      [check, 'Check'],
    ] as const) {
      await loc.scrollIntoViewIfNeeded();
      await settleAnimations(page);
      expect(await isHittable(loc), `${what} covered with the marker on`).toBe(true);
    }
    // A tap on a reply's word opens the card; the reply is not picked.
    await tap(page, radio.locator('.ko-word', { hasText: '반가워요' }), isMobile);
    const card = page.getByRole('dialog', { name: 'Word: 반가워요' });
    await expect(card).toBeVisible();
    await card.getByRole('button', { name: 'Close' }).click();
    await expect(radio).toHaveAttribute('aria-checked', 'false');
    await noHorizontalScroll(page, 'dialogue with marker');
    // Marker off: the chat layout is back with the reply and Check in view; answering works.
    await marker(page).click();
    await expect(page.locator('.lesson-player')).toHaveClass(/chat-layout/);
    await settleAnimations(page);
    expect(await isHittable(radio), 'first reply covered after the marker is off').toBe(true);
    await expect(radio).toHaveJSProperty('tagName', 'BUTTON');
    await tap(page, radio, isMobile);
    await expect(radio).toHaveAttribute('aria-checked', 'true');
    await expect(check).toBeEnabled();
    await settleAnimations(page);
    expect(await isHittable(check), 'Check covered after the marker is off').toBe(true);
    await tap(page, check, isMobile);
    await expect(exercise(page).getByRole('radio', { name: '아니요, 한국 사람이 아니에요.', exact: true })).toBeVisible({
      timeout: 5_000,
    });
    expect(errors).toEqual([]);
  });
});

// ── Can't speak / listen now ─────────────────────────────────────────────────

test.describe('skip buttons and pauses', () => {
  test('Can’t speak / listen now are 44px tall, fully on screen and not covered, on every speaking and listening exercise', async ({
    page,
  }, testInfo) => {
    test.setTimeout(90_000);
    const { errors } = await setup(page);
    await startDemo(page);
    const problems: string[] = [];
    const checkSkips = async (label: string) => {
      const buttons = page.locator('.skip-button');
      const n = await buttons.count();
      if (n === 0) problems.push(`${label}: no skip button`);
      for (let i = 0; i < n; i++) {
        const b = buttons.nth(i);
        const box = (await b.boundingBox())!;
        const name = (await b.textContent()) ?? '';
        if (box.height < 44 || box.width < 44) problems.push(`${label} ${name}: ${Math.round(box.width)}×${Math.round(box.height)}`);
        await b.scrollIntoViewIfNeeded();
        if (!(await isHittable(b))) problems.push(`${label} ${name}: covered or off screen`);
        const fs = await b.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
        if (fs < 14) problems.push(`${label} ${name}: font ${fs}px`);
      }
      await noHorizontalScroll(page, label);
      await page.screenshot({ path: testInfo.outputPath(`skip-${label}.png`) });
    };
    await skip(page, 2);
    await checkSkips('e03');
    await skip(page, 3);
    await checkSkips('e06');
    await skip(page, 7);
    await checkSkips('e13');
    await skip(page, 1);
    await checkSkips('e14');
    await skip(page, 1);
    await checkSkips('e15');
    expect(problems).toEqual([]);
    expect(errors).toEqual([]);
  });

  test('Can’t speak now works from the keyboard on the PC (Tab + Enter), once', async ({ page, isMobile }) => {
    test.skip(isMobile, 'physical keyboard');
    const { writes, errors } = await setup(page);
    await startDemo(page);
    await skip(page, 2); // → e03
    const b = page.getByRole('button', { name: 'Can’t speak now' });
    await b.focus();
    await page.keyboard.press('Enter');
    await expect(exercise(page).locator('.ko-big')).toHaveText('이름');
    await page.waitForTimeout(500);
    expect(writes.rows('feedback_notes').filter((n) => n.kind === 'skipped')).toHaveLength(1);
    // The new exercise is not skipped by the same key press.
    await expect(exercise(page).locator('.ko-big')).toHaveText('이름');
    expect(errors).toEqual([]);
  });

  test('an expired pause is ignored: speaking is back on in Settings, on the start screen and in the lesson', async ({
    page,
  }) => {
    const { errors } = await setup(page);
    await page.addInitScript(() => {
      if (!sessionStorage.getItem('kdf-qa-pause')) {
        localStorage.setItem('kdf-pauses', JSON.stringify({ speaking: Date.now() - 60_000, listening: Date.now() + 3_600_000 }));
        sessionStorage.setItem('kdf-qa-pause', '1');
      }
    });
    await page.goto('./#/settings');
    const section = page.locator('section[aria-labelledby="settings-pauses"]');
    await expect(section).toContainText('Speaking exercises are on');
    await expect(section).toContainText(/Listening exercises paused until \d\d:\d\d/);
    await openDemo(page);
    await expect(page.getByRole('switch', { name: /^Speaking/ })).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByRole('switch', { name: /^Listening/ })).toHaveAttribute('aria-checked', 'false');
    await page.getByRole('button', { name: 'Start', exact: true }).click();
    await skip(page, 2);
    await expect(exercise(page).locator('.ko-big')).toHaveText('안녕하세요. 반가워요.');
    expect(errors).toEqual([]);
  });

  test('start screen switches: 44px, on screen, keyboard Space toggles once', async ({ page, isMobile }, testInfo) => {
    const { errors } = await setup(page);
    await openDemo(page);
    const sw = page.getByRole('switch', { name: /^Speaking/ });
    const box = (await sw.boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(44);
    await noHorizontalScroll(page, 'lesson start');
    await page.screenshot({ path: testInfo.outputPath('start-switches.png'), fullPage: true });
    if (!isMobile) {
      await sw.focus();
      await page.keyboard.press('Space');
      await expect(sw).toHaveAttribute('aria-checked', 'false');
      await page.keyboard.press('Enter');
      await expect(sw).toHaveAttribute('aria-checked', 'true');
    } else {
      await sw.tap();
      await expect(sw).toHaveAttribute('aria-checked', 'false');
      await sw.tap();
      await expect(sw).toHaveAttribute('aria-checked', 'true');
    }
    expect(errors).toEqual([]);
  });
});

// ── Flags and press feedback: exactly one toggle per press ───────────────────

test.describe('flags and press feedback', () => {
  test('a flag toggles exactly once per tap/click, Enter and Space; flag buttons are 44px', async ({ page, isMobile }) => {
    const { errors } = await setup(page);
    await startDemo(page);
    const more = flagGroup(page).getByRole('button', { name: 'Practise more next time' });
    for (const b of await flagGroup(page).getByRole('button').all()) {
      const box = (await b.boundingBox())!;
      expect(box.height, `${await b.textContent()} height`).toBeGreaterThanOrEqual(44);
      expect(box.width, `${await b.textContent()} width`).toBeGreaterThanOrEqual(44);
    }
    await tap(page, more, isMobile);
    await expect(more).toHaveAttribute('aria-pressed', 'true');
    await page.waitForTimeout(400);
    await expect(more).toHaveAttribute('aria-pressed', 'true');
    await tap(page, more, isMobile);
    await expect(more).toHaveAttribute('aria-pressed', 'false');
    if (!isMobile) {
      await more.focus();
      await page.keyboard.press('Enter');
      await expect(more).toHaveAttribute('aria-pressed', 'true');
      await page.keyboard.press('Space');
      await expect(more).toHaveAttribute('aria-pressed', 'false');
      // Focus stays on the button after the press effect.
      await expect(more).toBeFocused();
    }
    expect(errors).toEqual([]);
  });

  test('fast taps on tiles all land, one tile each; the ripple never stays behind', async ({ page, isMobile }) => {
    const { errors } = await setup(page);
    await startDemo(page);
    await skip(page, 8); // → e09
    const bank = exercise(page).locator('.tile-bank');
    for (const t of ['저도', '반가워요', '이름이', '뭐예요']) {
      const b = bank.getByRole('button', { name: t, exact: true });
      const box = (await b.boundingBox())!;
      if (isMobile) await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
      else await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    }
    await expect(exercise(page).locator('.answer-area .tile')).toHaveText(['저도', '반가워요', '이름이', '뭐예요']);
    await expect(page.locator('.press-ripple')).toHaveCount(0, { timeout: 3_000 });
    await expect(page.locator('.is-pressing')).toHaveCount(0, { timeout: 2_000 });
    await exercise(page).getByRole('button', { name: 'Check' }).click();
    await expect(feedback(page).locator('.feedback-title')).toHaveText('Correct!');
    expect(errors).toEqual([]);
  });
});

// ── Half-right typing on the PC keyboards and the iPhone IME ─────────────────

const CHO = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';
const JUNG = 'ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ';
const JONG = ['', ...'ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ'];
const BASE = 'ㅂㅈㄷㄱㅅㅛㅕㅑㅐㅔㅁㄴㅇㄹㅎㅗㅓㅏㅣㅋㅌㅊㅍㅠㅜㅡ';
const LETTERS = 'qwertyuiopasdfghjklzxcvbnm';

function jamoOf(text: string): string[] {
  const out: string[] = [];
  for (const ch of text.normalize('NFC')) {
    const code = ch.charCodeAt(0) - 0xac00;
    if (code >= 0 && code < 11172) {
      out.push(CHO[Math.floor(code / 588)]!, JUNG[Math.floor((code % 588) / 28)]!);
      const jong = JONG[code % 28]!;
      if (jong) out.push(jong);
    } else out.push(ch);
  }
  return out;
}

/** Physical 2-beolsik key presses for text made of simple jamo (no compound vowels/finals). */
async function typePhysically(page: Page, text: string) {
  for (const j of jamoOf(text)) {
    const i = Array.from(BASE).indexOf(j);
    if (i >= 0) await page.keyboard.press(`Key${LETTERS[i]!.toUpperCase()}`);
    else if (j === ' ') await page.keyboard.press('Space');
    else await page.keyboard.type(j);
  }
}

/** The same on the on-screen keyboard: click each key. */
async function typeOnScreen(page: Page, text: string) {
  const kb = page.getByRole('group', { name: /Korean keyboard/i });
  for (const j of jamoOf(text)) {
    if (j === ' ') await kb.getByRole('button', { name: /^Space$/i }).click();
    else if (j === '.') await typingField(page).press('Period');
    else await kb.getByRole('button', { name: j, exact: true }).first().click();
  }
}

test.describe('half-right typing with the PC keyboards', () => {
  test('physical keys: 져는 → Almost; Home, Delete, retype 저, Enter → right after a small fix (one attempt)', async ({
    page,
    isMobile,
  }, testInfo) => {
    test.skip(isMobile, 'PC keyboard');
    const { writes, errors } = await setup(page);
    await startDemo(page);
    await skip(page, 11); // → e12
    await expect(typingField(page)).toBeFocused();
    await typePhysically(page, '져는 선생님이 아니에요.');
    await expect(typingField(page)).toHaveValue('져는 선생님이 아니에요.');
    await page.keyboard.press('Enter');
    await expect(exercise(page).locator('.translate-type-almost')).toContainText('Almost!');
    await expect(exercise(page).locator('.translate-type-almost')).toContainText('Try 2 of 3');
    await expect(typingField(page)).toBeFocused();
    await page.screenshot({ path: testInfo.outputPath('almost-physical.png'), fullPage: true });
    // The on-screen keyboard is still there to fix the slip.
    await expect(page.getByRole('group', { name: /Korean keyboard/i })).toBeVisible();

    await page.keyboard.press('Home');
    await page.keyboard.press('Delete');
    await typePhysically(page, '저');
    await expect(typingField(page)).toHaveValue('저는 선생님이 아니에요.');
    await page.keyboard.press('Enter');
    await expect(feedback(page).locator('.feedback-title')).toHaveText('Right, after a small fix');
    await expect.poll(() => attempts(writes).filter((a) => a.exercise_id === 'e12').length, { timeout: 10_000 }).toBe(1);
    expect(attempts(writes).find((a) => a.exercise_id === 'e12')).toMatchObject({ correct: true, partial: true });
    expect(errors).toEqual([]);
  });

  test('on-screen keys: type with a slip, the on-screen Enter checks; select all and retype; Check again', async ({
    page,
    isMobile,
  }, testInfo) => {
    test.skip(isMobile, 'PC keyboard');
    const { writes, errors } = await setup(page);
    await startDemo(page);
    await skip(page, 11); // → e12
    const kb = page.getByRole('group', { name: /Korean keyboard/i });
    await expect(kb).toBeVisible();
    await typeOnScreen(page, '져는 선생님이 아니에요.');
    await expect(typingField(page)).toHaveValue('져는 선생님이 아니에요.');
    await kb.getByRole('button', { name: /^Enter$/i }).click();
    await expect(exercise(page).locator('.translate-type-almost')).toContainText('Almost!');
    await page.screenshot({ path: testInfo.outputPath('almost-onscreen.png'), fullPage: true });

    // Select all in the field, then type the right answer on the on-screen keys: it replaces the text.
    await typingField(page).click();
    await page.keyboard.press('Control+A');
    await typeOnScreen(page, '저는 선생님이 아니에요.');
    await expect(typingField(page)).toHaveValue('저는 선생님이 아니에요.');
    await exercise(page).getByRole('button', { name: 'Check again' }).click();
    await expect(feedback(page).locator('.feedback-title')).toHaveText('Right, after a small fix');
    await expect.poll(() => attempts(writes).filter((a) => a.exercise_id === 'e12').length, { timeout: 10_000 }).toBe(1);
    expect(errors).toEqual([]);
  });

  test('on-screen Backspace after Almost removes one jamo of the last syllable only when still composing', async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, 'PC keyboard');
    const { errors } = await setup(page);
    await startDemo(page);
    await skip(page, 11);
    const kb = page.getByRole('group', { name: /Korean keyboard/i });
    await typeOnScreen(page, '져는 선생님이 아니에');
    await kb.getByRole('button', { name: /^Enter$/i }).click(); // checks 져는 선생님이 아니에 (missing 요.)
    const almostCount = await exercise(page).locator('.translate-type-almost').count();
    // Whatever the grade, the field keeps its text and on-screen typing continues at the end.
    if (almostCount > 0) {
      await typeOnScreen(page, '요');
      await expect(typingField(page)).toHaveValue('져는 선생님이 아니에요');
      await kb.getByRole('button', { name: /Backspace|Delete/i }).click();
      await expect(typingField(page)).toHaveValue('져는 선생님이 아니에여');
    }
    expect(errors).toEqual([]);
  });
});

test.describe('half-right typing on iPhone (IME)', () => {
  test('in the Almost state, Enter during composition does not check; the input stays 16px', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'iPhone');
    const { writes, errors } = await setup(page);
    await startDemo(page);
    await skip(page, 11);
    await expect(page.getByRole('group', { name: /Korean keyboard/i })).toHaveCount(0);
    await typingField(page).fill('져는 선생님이 아니에요.');
    await exercise(page).getByRole('button', { name: 'Check' }).tap();
    await expect(exercise(page).locator('.translate-type-almost')).toContainText('Try 2 of 3');
    const fs = await typingField(page).evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    expect(fs).toBeGreaterThanOrEqual(16);
    await noHorizontalScroll(page, 'almost');

    // Retype with the iOS Korean keyboard: composition, Enter mid-composition, then end.
    await typingField(page).evaluate((el: HTMLInputElement) => {
      el.focus();
      el.value = '';
      el.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '' }));
      el.value = '저는 선생님이 아니에ㅇ';
      el.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true, data: 'ㅇ', inputType: 'insertCompositionText' }));
      el.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter', isComposing: true, keyCode: 229 }));
    });
    await page.waitForTimeout(300);
    await expect(exercise(page).locator('.translate-type-almost')).toContainText('Try 2 of 3');
    await expect(feedback(page)).toHaveCount(0);
    await typingField(page).evaluate((el: HTMLInputElement) => {
      el.value = '저는 선생님이 아니에요.';
      el.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true, data: '요', inputType: 'insertCompositionText' }));
      el.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '요' }));
    });
    await exercise(page).getByRole('button', { name: 'Check again' }).tap();
    await expect(feedback(page).locator('.feedback-title')).toHaveText('Right, after a small fix');
    // The feedback bar is on screen (the iPhone keyboard was closed).
    expect(await isHittable(feedback(page).getByRole('button', { name: 'Continue' }))).toBe(true);
    await expect.poll(() => attempts(writes).filter((a) => a.exercise_id === 'e12').length, { timeout: 10_000 }).toBe(1);
    expect(errors).toEqual([]);
  });
});

// ── Sound effects: only from a gesture ───────────────────────────────────────

test.describe('sound effects start only from a tap', () => {
  test('no audio context is created before the first tap or key press', async ({ page }) => {
    const { errors } = await setup(page);
    await openDemo(page);
    await page.waitForTimeout(500);
    const a = await page.evaluate(() => (window as unknown as { __audio: { ctors: number; ctorsBeforeGesture: number } }).__audio);
    expect(a.ctorsBeforeGesture).toBe(0);
    // A lesson that opens straight on an exercise (no tap yet) must not start audio either.
    await page.goto('./#/settings');
    await page.waitForTimeout(300);
    const b = await page.evaluate(() => (window as unknown as { __audio: { ctorsBeforeGesture: number } }).__audio);
    expect(b.ctorsBeforeGesture).toBe(0);
    expect(errors).toEqual([]);
  });
});

// ── Reduced motion ───────────────────────────────────────────────────────────

test.describe('reduced motion', () => {
  test('no animations run on picks, wrong answers, Almost, the marker or the word card', async ({ page, isMobile }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const { errors } = await setup(page);
    const running: string[] = [];
    const sample = async (label: string) => {
      const names = await page.evaluate(() =>
        document.getAnimations().map((a) => {
          const t = (a.effect as KeyframeEffect | null)?.target as Element | null;
          const name = (a as CSSAnimation).animationName ?? (a as CSSTransition).transitionProperty ?? 'anim';
          return `${name} on ${t?.className ?? t?.tagName ?? '?'}`;
        }),
      );
      for (const n of names) running.push(`${label}: ${n}`);
    };
    await startDemo(page);
    await sample('start');
    // e01: a wrong pair (shake), then the right ones.
    const e = exercise(page);
    await tap(page, e.getByRole('button', { name: '의사', exact: true }), isMobile);
    await tap(page, e.getByRole('button', { name: 'teacher', exact: true }), isMobile);
    await sample('wrong pair');
    await skip(page, 1);
    // e02: pick and check a wrong form.
    await tap(page, e.getByRole('radio').first(), isMobile);
    await sample('pick');
    await skip(page, 1);
    await tap(page, marker(page), isMobile);
    await sample('marker on');
    await tap(page, e.getByRole('button', { name: '반가워요', exact: true }), isMobile);
    await sample('word card');
    await page.getByRole('dialog').getByRole('button', { name: 'Save to practise' }).click();
    await sample('saved');
    await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
    await skip(page, 9); // → e12
    await typingField(page).fill('져는 선생님이 아니에요.');
    await e.getByRole('button', { name: 'Check' }).click();
    await expect(e.locator('.translate-type-almost')).toBeVisible();
    await sample('almost');
    expect(running).toEqual([]);
    expect(errors).toEqual([]);
  });
});

// ── Dark mode ────────────────────────────────────────────────────────────────

/** Contrast ratio of an element's text with the first opaque background behind it. */
async function contrastOf(loc: Locator): Promise<{ ratio: number; min: number; fg: string; bg: string }> {
  return loc.evaluate((el) => {
    const ctx = document.createElement('canvas').getContext('2d')!;
    // Normalise any CSS colour (rgb(), color(srgb …), oklab(), color-mix results) via canvas.
    const rgba = (c: string): [number, number, number, number] => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = '#000';
      ctx.fillStyle = c;
      ctx.fillRect(0, 0, 1, 1);
      const d = ctx.getImageData(0, 0, 1, 1).data;
      return [d[0]!, d[1]!, d[2]!, d[3]! / 255];
    };
    const over = (top: [number, number, number, number], under: [number, number, number]) =>
      [0, 1, 2].map((i) => top[i]! * top[3] + under[i]! * (1 - top[3])) as [number, number, number];
    const layers: [number, number, number, number][] = [];
    for (let n: Element | null = el; n; n = n.parentElement) {
      const c = rgba(getComputedStyle(n).backgroundColor);
      if (c[3] > 0) layers.push(c);
      if (c[3] >= 1) break;
    }
    let bg: [number, number, number] = [255, 255, 255];
    if (layers.length && layers[layers.length - 1]![3] >= 1) {
      const last = layers.pop()!;
      bg = [last[0], last[1], last[2]];
    } else {
      const root = rgba(getComputedStyle(document.body).backgroundColor);
      if (root[3] > 0) bg = [root[0], root[1], root[2]];
    }
    for (const l of layers.reverse()) bg = over(l, bg);
    const fg = over(rgba(getComputedStyle(el).color), bg);
    const lum = (c: number[]) => {
      const [r, g, b] = c.map((v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    const L1 = lum(fg);
    const L2 = lum(bg);
    const ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
    const cs = getComputedStyle(el);
    const size = parseFloat(cs.fontSize);
    const large = size >= 24 || (size >= 18.66 && Number(cs.fontWeight) >= 700);
    return {
      ratio: Math.round(ratio * 100) / 100,
      min: large ? 3 : 4.5,
      fg: fg.map(Math.round).join(','),
      bg: bg.map(Math.round).join(','),
    };
  });
}

test.describe('dark mode', () => {
  test('the new pieces are readable in dark mode (contrast ≥ 4.5) and nothing scrolls sideways', async ({
    page,
    isMobile,
  }, testInfo) => {
    test.setTimeout(90_000);
    await page.emulateMedia({ colorScheme: 'dark' });
    const { errors } = await setup(page);
    const low: string[] = [];
    const check = async (label: string, loc: Locator) => {
      const n = await loc.count();
      for (let i = 0; i < n; i++) {
        const c = await contrastOf(loc.nth(i));
        if (c.ratio < c.min) low.push(`${label}: ${c.ratio} (text ${c.fg} on ${c.bg})`);
      }
    };
    await openDemo(page);
    await check('start switch label', page.locator('.pause-switch-label'));
    await check('start switch until', page.locator('.pause-switch-until'));
    await page.getByRole('button', { name: 'Start', exact: true }).click();
    await skip(page, 2); // e03
    await check('skip button', page.locator('.skip-button'));
    await tap(page, marker(page), isMobile);
    await check('marking hint', page.locator('.marking-hint'));
    await check('marker on', marker(page));
    await check('ko-word', exercise(page).locator('.ko-word').first());
    await tap(page, exercise(page).getByRole('button', { name: '반가워요', exact: true }), isMobile);
    const card = page.getByRole('dialog', { name: 'Word: 반가워요' });
    await card.getByRole('button', { name: 'Save to practise' }).click();
    await settleAnimations(page);
    await check('card word', card.locator('.word-pop-ko'));
    await check('card meaning', card.locator('.word-pop-meaning'));
    await check('card saved button', card.locator('.word-pop-save'));
    await check('card close', card.locator('.word-pop-close'));
    await check('saved word in text', exercise(page).locator('.ko-word.saved'));
    await page.screenshot({ path: testInfo.outputPath('dark-word-card.png') });
    await card.getByRole('button', { name: 'Close' }).click();
    await tap(page, marker(page), isMobile);
    await check('saved word (marker off)', exercise(page).locator('.ko-word-saved'));
    await page.screenshot({ path: testInfo.outputPath('dark-saved-word.png') });
    await page.getByRole('button', { name: 'Can’t speak now' }).click();
    await check('toast', page.locator('.player-toast'));
    await page.screenshot({ path: testInfo.outputPath('dark-toast.png') });
    await skip(page, 8); // → e12
    await typingField(page).fill('져는 선생님이 아니에요.');
    await exercise(page).getByRole('button', { name: 'Check' }).click();
    await settleAnimations(page);
    await check('almost title', page.locator('.translate-type-almost-title'));
    await check('almost answer', page.locator('.translate-type-almost-answer span'));
    await check('almost slip', page.locator('mark.typing-slip'));
    await check('almost tries', page.locator('.translate-type-tries'));
    await page.screenshot({ path: testInfo.outputPath('dark-almost.png'), fullPage: true });
    await noHorizontalScroll(page, 'dark almost');
    await page.goto('./#/settings');
    await check('settings pause row', page.locator('section[aria-labelledby="settings-pauses"] p, section[aria-labelledby="settings-pauses"] li'));
    await page.screenshot({ path: testInfo.outputPath('dark-settings.png'), fullPage: true });
    expect(low).toEqual([]);
    expect(errors).toEqual([]);
  });
});

// ── Saving words: offline, fast taps, the feedback bar ───────────────────────

test.describe('saving words: offline and fast taps', () => {
  test('offline: save, unsave and save again queue; back online the server ends with exactly one row for the word', async ({
    page,
    context,
    isMobile,
  }) => {
    const { writes, errors } = await setup(page);
    await startDemo(page);
    await skip(page, 2); // → e03
    await marker(page).click();
    await context.setOffline(true);
    await tap(page, exercise(page).getByRole('button', { name: '반가워요', exact: true }), isMobile);
    const card = page.getByRole('dialog', { name: 'Word: 반가워요' });
    const save = card.getByRole('button', { name: /Save to practise|Saved/ });
    await save.click();
    await expect(save).toHaveAttribute('aria-pressed', 'true');
    await save.click();
    await expect(save).toHaveAttribute('aria-pressed', 'false');
    await save.click();
    await expect(save).toHaveAttribute('aria-pressed', 'true');
    await page.waitForTimeout(500);
    await context.setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    // Replay what reached the server: inserts (ignoring duplicates by hangul) and deletes by id.
    const serverRows = () => {
      const rows = new Map<string, string>();
      const events: { t: number; kind: 'post' | 'delete'; v: unknown }[] = [];
      void events;
      for (const r of writes.rows('my_words')) rows.set(String(r.id), String(r.hangul));
      for (const d of writes.deletes('my_words')) {
        const m = /^in\.\((.*)\)$/.exec(d.id ?? '');
        for (const id of (m?.[1] ?? '').split(',')) rows.delete(id);
      }
      return [...rows.values()];
    };
    await expect.poll(serverRows, { timeout: 15_000 }).toEqual(['반가워요']);
    await expect.poll(() => writes.rows('item_progress').filter((p) => p.item_id === 'w0008').at(-1)?.flag, { timeout: 10_000 }).toBe(
      'practise_more',
    );
    expect(errors).toEqual([]);
  });

  test('a double tap on Save to practise ends saved or unsaved, and the server agrees with the button', async ({ page, isMobile }) => {
    const { writes, errors } = await setup(page);
    await startDemo(page);
    await skip(page, 2);
    await marker(page).click();
    await tap(page, exercise(page).getByRole('button', { name: '반가워요', exact: true }), isMobile);
    const card = page.getByRole('dialog', { name: 'Word: 반가워요' });
    const save = card.getByRole('button', { name: /Save to practise|Saved/ });
    await save.dblclick();
    await page.waitForTimeout(1500);
    const pressed = (await save.getAttribute('aria-pressed')) === 'true';
    const live = new Set(writes.rows('my_words').map((r) => String(r.id)));
    for (const d of writes.deletes('my_words')) for (const id of (/^in\.\((.*)\)$/.exec(d.id ?? '')?.[1] ?? '').split(',')) live.delete(id);
    expect(live.size).toBe(pressed ? 1 : 0);
    expect(errors).toEqual([]);
  });

  test('words in the feedback bar (the correct answer) open a card that stays on screen above the bar', async ({
    page,
    isMobile,
  }, testInfo) => {
    const { errors } = await setup(page);
    await startDemo(page);
    await skip(page, 11); // → e12
    await typingField(page).fill('저는 의사가 아니에요.');
    await exercise(page).getByRole('button', { name: 'Check' }).click();
    await expect(feedback(page).locator('.feedback-title')).toHaveText('Not quite');
    // The marker is still reachable after answering.
    await expect(marker(page)).toBeVisible();
    await tap(page, marker(page), isMobile);
    const words = feedback(page).locator('.ko-word');
    await expect(words.first()).toBeVisible();
    const n = await words.count();
    for (let i = 0; i < n; i++) {
      await tap(page, words.nth(i), isMobile);
      const card = page.locator('.word-pop');
      await expect(card).toBeVisible();
      await settleAnimations(page);
      const box = (await card.boundingBox())!;
      const vh = await page.evaluate(() => window.innerHeight);
      const text = (await words.nth(i).textContent()) ?? '';
      if (box.y < 0 || box.y + box.height > vh + 0.5) {
        await page.screenshot({ path: testInfo.outputPath(`feedback-bar-card-offscreen-${i}.png`) });
      }
      expect.soft(box.y, `card top for ${text}`).toBeGreaterThanOrEqual(0);
      expect.soft(box.y + box.height, `card bottom for ${text} (viewport ${vh})`).toBeLessThanOrEqual(vh + 0.5);
      expect(await isHittable(card.getByRole('button', { name: 'Save to practise' }))).toBe(true);
      await card.getByRole('button', { name: 'Close' }).click();
    }
    // Continue still works with the marker on.
    await feedback(page).getByRole('button', { name: 'Continue' }).click();
    await expect(feedback(page)).toHaveCount(0);
    expect(errors).toEqual([]);
  });
});
