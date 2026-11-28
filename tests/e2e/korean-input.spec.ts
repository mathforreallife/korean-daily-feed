// Korean input, step 7 (PLAN §5, §6): the shared KoreanTextInput / KoreanTextArea.
//
// iPhone (iphone-webkit, iPhone 12):
//   - a Check tap mid-composition ends the composition first, then grades
//   - WebKit event orders: compositionend before the last input, Safari's 229 Enter,
//     and the replace-style typing of the iOS Korean keyboard (no composition events)
//   - the field, the Almost box and Check stay above the keyboard (visualViewport stubbed)
//   - the More sheet's note moves above the keyboard, with Send visible
// PC (desktop-chromium):
//   - a click between keys keeps the focus and the syllable
//   - an OS Korean IME's keys pass through (Hangul e.key, Process / 229)
//   - Ctrl+V mid-syllable, Caps Lock, Ctrl+Z after mapped typing
//   - the note field gets the keyboard, starts in English, and its Enter makes a new line
//   - the 한/EN chip alone when the on-screen keyboard is off; keys at least 44px wide
// Both: the saved answer is NFC.
import { readFileSync } from 'node:fs';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { recordSupabaseWrites, signedIn, type SupabaseWrites } from './fixtures';

test.describe.configure({ timeout: 90_000 });

const ANSWER = '저는 선생님이 아니에요.';
const ALMOST = '져는 선생님이 아니에요.';
const KEYBOARD_VISIBLE = 330; // px left above a stubbed iPhone keyboard (664 - 334)

const exercise = (page: Page) => page.locator('.lesson-exercise');
const field = (page: Page) => exercise(page).getByRole('textbox', { name: 'Your answer in Korean' });
const checkButton = (page: Page) => exercise(page).getByRole('button', { name: /^Check( again)?$/ });
const feedback = (page: Page) => page.locator('.feedback-bar');
const keyboard = (page: Page) => page.getByRole('group', { name: 'Korean keyboard' });
const sheet = (page: Page) => page.getByRole('dialog');
const key = (kb: Locator, name: string) => kb.getByRole('button', { name, exact: true });

interface Attempt {
  exercise_id: string;
  answer_given: string;
  correct: boolean;
}

function attempts(w: SupabaseWrites, id: string): Attempt[] {
  const seen = new Map<string, Attempt>();
  for (const a of w.rows('attempts') as unknown as (Attempt & { id: string })[]) if (a.exercise_id === id) seen.set(a.id, a);
  return [...seen.values()];
}

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error' && !/Failed to fetch|Load failed|ERR_INTERNET_DISCONNECTED/i.test(m.text())) {
      errors.push(`console: ${m.text()}`);
    }
  });
  return errors;
}

/** Every translate_type answer in the demo lesson, by prompt. */
function demoAnswers(): Map<string, string> {
  const json: unknown = JSON.parse(readFileSync(new URL('../../src/data/demo-lesson.json', import.meta.url), 'utf8'));
  const out = new Map<string, string>();
  const walk = (v: unknown) => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') {
      const o = v as Record<string, unknown>;
      if (o.type === 'translate_type' && typeof o.prompt_en === 'string' && typeof o.answer_ko === 'string') {
        out.set(o.prompt_en.trim(), o.answer_ko);
      }
      Object.values(o).forEach(walk);
    }
  };
  walk(json);
  return out;
}

/** Signed in, Supabase recorded; opens the demo and skips to its first typing exercise (e12). */
async function reachTyping(page: Page, beforeLesson?: () => Promise<void>) {
  await signedIn(page);
  const writes = await recordSupabaseWrites(page);
  const errors = collectErrors(page);
  await beforeLesson?.();
  await page.goto('./#/lesson/demo');
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  const progress = page.getByRole('progressbar', { name: 'Lesson progress' });
  await expect(progress).toBeVisible();
  for (let i = 0; i < 40; i++) {
    await expect(exercise(page)).toHaveCount(1);
    if (await field(page).isVisible()) break;
    const before = (await progress.getAttribute('aria-valuenow')) ?? '';
    await page.getByRole('group', { name: 'Mark this item' }).getByRole('button', { name: 'Already know' }).click();
    await expect(progress).not.toHaveAttribute('aria-valuenow', before);
  }
  await expect(field(page)).toBeVisible();
  const prompt = ((await exercise(page).locator('.translate-type-prompt').textContent()) ?? '').trim();
  expect(demoAnswers().get(prompt), 'the first typing exercise of the demo is e12').toBe(ANSWER);
  return { writes, errors };
}

/** Pretends the iOS keyboard is open: the visual viewport is `visible` px tall. */
async function openFakeKeyboard(page: Page, visible = KEYBOARD_VISIBLE) {
  await page.evaluate((h) => {
    const vv = window.visualViewport!;
    Object.defineProperty(vv, 'height', { configurable: true, get: () => h });
    Object.defineProperty(vv, 'offsetTop', { configurable: true, get: () => 0 });
    vv.dispatchEvent(new Event('resize'));
  }, visible);
}

/** The fake keyboard closes: the visual viewport is the whole layout viewport again. */
async function closeFakeKeyboard(page: Page) {
  await page.evaluate(() => {
    const vv = window.visualViewport!;
    Object.defineProperty(vv, 'height', { configurable: true, get: () => document.documentElement.clientHeight });
    vv.dispatchEvent(new Event('resize'));
  });
}

/** Top and bottom of an element in layout-viewport pixels. */
async function span(loc: Locator): Promise<{ top: number; bottom: number }> {
  return loc.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { top: Math.round(r.top), bottom: Math.round(r.bottom) };
  });
}

async function expectAboveKeyboard(loc: Locator, what: string, visible = KEYBOARD_VISIBLE) {
  const s = await span(loc);
  expect(s.top, `${what}: top ${s.top} is on screen`).toBeGreaterThanOrEqual(0);
  expect(s.bottom, `${what}: bottom ${s.bottom} is above the keyboard (${visible})`).toBeLessThanOrEqual(visible);
}

// ── iPhone ───────────────────────────────────────────────────────────────────

test.describe('Korean input on iPhone', () => {
  test.skip(({ browserName }) => browserName !== 'webkit', 'iPhone only (iphone-webkit)');

  test('a Check tap mid-composition ends the composition first, keeps the keyboard on a retry, and grades the whole syllable', async ({
    page,
  }) => {
    const { writes, errors } = await reachTyping(page);
    await field(page).tap();
    // Log blur/focus to see the composition being ended (iOS doesn't on a button tap).
    await field(page).evaluate((el: HTMLInputElement) => {
      const log: string[] = [];
      (window as unknown as { __fieldLog: string[] }).__fieldLog = log;
      el.addEventListener('blur', () => log.push('blur'));
      el.addEventListener('focus', () => log.push('focus'));
    });
    const startComposing = async (value: string, last: string) =>
      field(page).evaluate(
        (el: HTMLInputElement, [v, d]) => {
          el.focus();
          el.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '' }));
          el.value = v!;
          el.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true, inputType: 'insertCompositionText', data: d }));
        },
        [value, last],
      );

    // Almost, with the last syllable still composing: graded, and the field gets focus straight back.
    await startComposing(ALMOST, '.');
    await page.evaluate(() => ((window as unknown as { __fieldLog: string[] }).__fieldLog.length = 0));
    await checkButton(page).tap();
    await expect(exercise(page).locator('.translate-type-almost')).toContainText('Try 2 of 3');
    expect(await page.evaluate(() => (window as unknown as { __fieldLog: string[] }).__fieldLog.slice(0, 2))).toEqual([
      'blur',
      'focus',
    ]);
    await expect(field(page)).toBeFocused();

    // Fixed, the last syllable still composing: Check again grades the full answer.
    await startComposing(ANSWER, '요');
    await checkButton(page).tap();
    await expect(feedback(page).locator('.feedback-title')).toHaveText('Right, after a small fix');
    await expect(field(page)).not.toBeFocused(); // the keyboard closed for the feedback bar
    await expect.poll(() => attempts(writes, 'e12').map((a) => a.answer_given), { timeout: 10_000 }).toEqual([ANSWER]);
    expect(errors).toEqual([]);
  });

  test('WebKit orders: compositionend before the last input, Safari’s 229 Enter, replace-style typing; one Enter grades once', async ({
    page,
  }) => {
    const { writes, errors } = await reachTyping(page);
    await field(page).tap();

    // WebKit: compositionend first, then the final input with isComposing false, then the 229 Enter.
    await field(page).evaluate((el: HTMLInputElement) => {
      el.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '' }));
      el.value = '저는 선생님이 아니에ㅇ';
      el.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true, inputType: 'insertCompositionText', data: 'ㅇ' }));
      el.value = '저는 선생님이 아니에요';
      el.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '요' }));
      el.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: false, inputType: 'insertFromComposition', data: '요' }));
      const ev = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
      Object.defineProperty(ev, 'keyCode', { get: () => 229 });
      el.dispatchEvent(ev);
    });
    await page.waitForTimeout(300);
    await expect(feedback(page)).toHaveCount(0);
    await expect(checkButton(page)).toBeEnabled();

    // The iOS Korean keyboard may also type by replacing the last syllable (no composition events).
    await field(page).evaluate((el: HTMLInputElement) => {
      el.value = '저는 선생님이 아니에';
      el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'deleteContentBackward' }));
      el.value = '저는 선생님이 아니에요';
      el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: '요' }));
      el.value = '저는 선생님이 아니에요.';
      el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: '.' }));
    });
    await page.waitForTimeout(200);
    await expect(feedback(page)).toHaveCount(0);

    await page.keyboard.press('Enter');
    await expect(feedback(page).locator('.feedback-title')).toHaveText('Correct!');
    await expect.poll(() => attempts(writes, 'e12').length, { timeout: 10_000 }).toBe(1);
    expect(errors).toEqual([]);
  });

  test('the field, the Almost box and Check stay above the iPhone keyboard', async ({ page }, testInfo) => {
    const { errors } = await reachTyping(page);
    await field(page).tap();
    await openFakeKeyboard(page);
    await expectAboveKeyboard(field(page), 'field');
    await expectAboveKeyboard(checkButton(page), 'Check');
    // Room was added under the page, so it could scroll.
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--kb-inset').trim())).toBe(
      '334px',
    );

    // An Almost answer puts the marked answer above the field while the keyboard stays open.
    await field(page).fill(ALMOST);
    await checkButton(page).tap();
    const almost = exercise(page).locator('.translate-type-almost');
    await expect(almost).toContainText('Try 2 of 3');
    await expect(field(page)).toBeFocused();
    await page.screenshot({ path: testInfo.outputPath('almost-above-keyboard.png') });
    await expectAboveKeyboard(almost, 'Almost box');
    await expectAboveKeyboard(field(page), 'field after Almost');
    await expectAboveKeyboard(checkButton(page), 'Check again');

    // The final answer closes the keyboard: the extra room goes away with it.
    await field(page).fill(ANSWER);
    await checkButton(page).tap();
    await expect(feedback(page)).toBeVisible();
    await expect(field(page)).not.toBeFocused();
    await closeFakeKeyboard(page);
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--kb-inset').trim())).toBe('');
    expect(errors).toEqual([]);
  });

  test('the More sheet note sits above the iPhone keyboard, with Send visible', async ({ page }) => {
    const { errors } = await reachTyping(page);
    await field(page).fill(ANSWER);
    await checkButton(page).tap();
    await feedback(page).getByRole('button', { name: 'More', exact: true }).tap();
    await sheet(page).getByRole('button', { name: 'Ask a question' }).tap();
    const note = sheet(page).getByRole('textbox');
    await note.tap();
    // Mostly English: autocorrect stays on and there is no lang="ko" (and no PC keyboard).
    expect(await note.evaluate((el) => [el.getAttribute('lang'), el.getAttribute('autocorrect')])).toEqual([null, null]);
    await expect(page.locator('.korean-keyboard')).toHaveCount(0);

    await openFakeKeyboard(page);
    await expect(page.locator('.more-layer.above-keyboard')).toHaveCount(1);
    await note.fill('Why 은요?');
    const send = sheet(page).getByRole('button', { name: 'Send question' });
    await expectAboveKeyboard(sheet(page), 'sheet');
    await expectAboveKeyboard(note, 'note');
    await expectAboveKeyboard(send, 'Send question');
    await send.tap();
    await expect(sheet(page).getByRole('status')).toHaveText('Your next lesson will answer this.');
    expect(errors).toEqual([]);
  });
});

// ── PC ───────────────────────────────────────────────────────────────────────

test.describe('Korean input on a PC', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'desktop only (desktop-chromium)');

  test('a click between keys or on the keyboard’s edge keeps the focus and the syllable', async ({ page }) => {
    const { errors } = await reachTyping(page);
    const kb = keyboard(page);
    await key(kb, 'ㅎ').click();
    // The gap between ㅎ and ㅗ, then the keyboard's padding and its footer note.
    const a = (await key(kb, 'ㅎ').boundingBox())!;
    const b = (await key(kb, 'ㅗ').boundingBox())!;
    await page.mouse.click((a.x + a.width + b.x) / 2, a.y + a.height / 2);
    await expect(field(page)).toBeFocused();
    await kb.click({ position: { x: 3, y: 3 } });
    await page.locator('.kk-footer-note').click();
    await expect(field(page)).toBeFocused();
    await key(kb, 'ㅏ').click();
    await expect(field(page)).toHaveValue('하');
    expect(errors).toEqual([]);
  });

  test('keys from an OS Korean IME are left to the IME (Hangul e.key, Process, 229)', async ({ page }) => {
    const { errors } = await reachTyping(page);
    await field(page).click();
    const handled = await field(page).evaluate((el: HTMLInputElement) => {
      const out: boolean[] = [];
      for (const init of [
        { code: 'KeyG', key: 'ㅎ', keyCode: 71 },
        { code: 'KeyK', key: '하', keyCode: 75 },
        { code: 'KeyG', key: 'Process', keyCode: 229 },
        { code: 'KeyG', key: 'g', keyCode: 229 },
      ]) {
        const ev = new KeyboardEvent('keydown', { code: init.code, key: init.key, bubbles: true, cancelable: true });
        Object.defineProperty(ev, 'keyCode', { get: () => init.keyCode });
        el.dispatchEvent(ev);
        out.push(ev.defaultPrevented);
      }
      return { prevented: out, value: el.value };
    });
    expect(handled).toEqual({ prevented: [false, false, false, false], value: '' });
    // A plain key is still mapped.
    await page.keyboard.press('KeyG');
    await expect(field(page)).toHaveValue('ㅎ');
    expect(errors).toEqual([]);
  });

  test('Ctrl+V mid-syllable pastes at the caret, Caps Lock is ignored, Ctrl+Z undoes mapped typing', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const { errors } = await reachTyping(page);
    const input = field(page);
    await input.click();

    // Ctrl+V while ㅎㅏ is composing: the syllable ends, the paste goes in at the caret, typing goes on after it.
    await page.evaluate(() => navigator.clipboard.writeText('는 '));
    await page.keyboard.type('gk');
    await expect(input).toHaveValue('하');
    await page.keyboard.press('ControlOrMeta+KeyV');
    await expect(input).toHaveValue('하는 ');
    await page.keyboard.type('sk');
    await expect(input).toHaveValue('하는 나');

    // Caps Lock: r is still ㄱ (only Shift gives ㄲ), Shift+K is still ㅏ.
    await input.fill('');
    await page.keyboard.press('CapsLock');
    await page.keyboard.press('KeyR');
    await page.keyboard.press('Shift+KeyK');
    await page.keyboard.press('CapsLock');
    await expect(input).toHaveValue('가');

    // Ctrl+Z after mapped typing goes back through the browser's own undo.
    await input.fill('');
    await page.keyboard.type('gksrmf');
    await expect(input).toHaveValue('한글');
    await page.keyboard.press('ControlOrMeta+KeyZ');
    const undone = await input.inputValue();
    expect(['', 'ㅎ', '하', '한', '한ㄱ', '한그']).toContain(undone);
    // Typing after the undo starts cleanly from the field.
    await page.keyboard.press('End');
    await page.keyboard.type('dl');
    await expect(input).toHaveValue(`${undone}이`);
    expect(errors).toEqual([]);
  });

  test('the note field gets the keyboard: English first, Hangul from the keys or the chip, Enter makes a new line', async ({
    page,
  }) => {
    const { writes, errors } = await reachTyping(page);
    await field(page).click();
    await page.keyboard.type('wjsms tjstodsladl dksldpdy.');
    await expect(field(page)).toHaveValue(ANSWER);
    await page.keyboard.press('Enter');
    await expect(feedback(page).locator('.feedback-title')).toHaveText('Correct!');

    await feedback(page).getByRole('button', { name: 'More', exact: true }).click();
    await sheet(page).getByRole('button', { name: 'Ask a question' }).click();
    const note = sheet(page).getByRole('textbox');
    const kb = sheet(page).getByRole('group', { name: 'Korean keyboard' });
    await expect(kb).toBeVisible();
    const chip = kb.getByRole('button', { name: 'Computer keys type Korean' });
    await expect(chip).toHaveAttribute('aria-pressed', 'false'); // mostly English

    await note.click();
    await page.keyboard.type('Why ');
    for (const j of ['ㅇ', 'ㅡ', 'ㄴ', 'ㅇ', 'ㅛ']) await key(kb, j).click();
    await expect(note).toHaveValue('Why 은요');
    await key(kb, 'Enter').click(); // a new line, not Send
    await chip.click();
    await expect(chip).toHaveAttribute('aria-pressed', 'true');
    await note.press('End');
    await page.keyboard.type('dkslrh?');
    await expect(note).toHaveValue('Why 은요\n아니고?');

    // Tab goes from the note to Send, never to a keyboard key.
    await note.focus();
    await page.keyboard.press('Tab');
    await expect(sheet(page).getByRole('button', { name: 'Send question' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(sheet(page).getByRole('status')).toHaveText('Your next lesson will answer this.');
    await expect
      .poll(() => writes.rows('feedback_notes').map((n) => n.text), { timeout: 10_000 })
      .toEqual(['Why 은요\n아니고?']);

    // The typing field's chip is separate: the next typing exercise still starts in Korean.
    expect(errors).toEqual([]);
  });

  test('with the on-screen keyboard off, the 한/EN chip stays under the field', async ({ page }) => {
    const { errors } = await reachTyping(page, async () => {
      await page.goto('./#/settings');
      await page.getByRole('switch', { name: /On-screen Korean keyboard on PC/ }).uncheck();
    });
    await expect(keyboard(page)).toHaveCount(0);
    const chip = exercise(page).getByRole('button', { name: 'Computer keys type Korean' });
    await expect(chip).toHaveAttribute('aria-pressed', 'true');
    await field(page).click();
    await page.keyboard.type('gksrmf');
    await expect(field(page)).toHaveValue('한글');
    await chip.click();
    await expect(field(page)).toBeFocused();
    await page.keyboard.type(' ok');
    await expect(field(page)).toHaveValue('한글 ok');
    await chip.click(); // back on for the rest of the session
    expect(errors).toEqual([]);
  });

  test('on a 1280px window every key is at least 44px wide and tall', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const { errors } = await reachTyping(page);
    const small = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('.korean-keyboard button')]
        .map((b) => ({ name: b.getAttribute('aria-label') ?? b.textContent, r: b.getBoundingClientRect() }))
        .filter(({ r }) => r.width < 43.5 || r.height < 43.5)
        .map(({ name, r }) => `${name} ${Math.round(r.width)}×${Math.round(r.height)}`),
    );
    expect(small).toEqual([]);
    expect(errors).toEqual([]);
  });
});

// ── Both ─────────────────────────────────────────────────────────────────────

test('the saved answer is NFC even when the field holds conjoining jamo', async ({ page }) => {
  const { writes, errors } = await reachTyping(page);
  const nfd = ANSWER.normalize('NFD');
  expect(nfd).not.toBe(ANSWER);
  await field(page).fill(nfd);
  await checkButton(page).click();
  await expect(feedback(page).locator('.feedback-title')).toHaveText('Correct!');
  await expect.poll(() => attempts(writes, 'e12').map((a) => a.answer_given), { timeout: 10_000 }).toEqual([ANSWER]);
  expect(errors).toEqual([]);
});
