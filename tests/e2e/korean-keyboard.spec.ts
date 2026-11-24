// PC Korean keyboard (PLAN §6, step 7): the on-screen 2-beolsik keyboard under
// the translate_type field, the physical QWERTY → jamo mapping, and that the
// keyboard never appears on iPhone. The demo lesson is reached at its first
// translate_type exercise by skipping earlier ones with "Already know".
import { readFileSync } from 'node:fs';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { signedIn } from './fixtures';

// ── Hangul → key presses (2-beolsik), kept here so the test doesn't import app code ──

const CHO = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';
const JUNG = 'ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ';
const JONG = ['', ...'ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ'];
const SPLIT: Record<string, string> = {
  ㅘ: 'ㅗㅏ', ㅙ: 'ㅗㅐ', ㅚ: 'ㅗㅣ', ㅝ: 'ㅜㅓ', ㅞ: 'ㅜㅔ', ㅟ: 'ㅜㅣ', ㅢ: 'ㅡㅣ',
  ㄳ: 'ㄱㅅ', ㄵ: 'ㄴㅈ', ㄶ: 'ㄴㅎ', ㄺ: 'ㄹㄱ', ㄻ: 'ㄹㅁ', ㄼ: 'ㄹㅂ', ㄽ: 'ㄹㅅ', ㄾ: 'ㄹㅌ', ㄿ: 'ㄹㅍ', ㅀ: 'ㄹㅎ', ㅄ: 'ㅂㅅ',
};
const BASE = 'ㅂㅈㄷㄱㅅㅛㅕㅑㅐㅔㅁㄴㅇㄹㅎㅗㅓㅏㅣㅋㅌㅊㅍㅠㅜㅡ';
const LETTERS = 'qwertyuiopasdfghjklzxcvbnm';
const SHIFTED: Record<string, string> = { ㅃ: 'q', ㅉ: 'w', ㄸ: 'e', ㄲ: 'r', ㅆ: 't', ㅒ: 'o', ㅖ: 'p' };

function jamoToPress(j: string): string {
  const shifted = SHIFTED[j];
  if (shifted) return `Shift+Key${shifted.toUpperCase()}`;
  const i = Array.from(BASE).indexOf(j);
  if (i < 0) throw new Error(`no key for ${j}`);
  return `Key${LETTERS[i]!.toUpperCase()}`;
}

/** The physical key presses for a Hangul text; other characters are typed as-is. */
function keyPlan(text: string): ({ press: string } | { type: string })[] {
  const out: ({ press: string } | { type: string })[] = [];
  const pushJamo = (j: string) => {
    for (const p of Array.from(SPLIT[j] ?? j)) out.push({ press: jamoToPress(p) });
  };
  for (const ch of text.normalize('NFC')) {
    const code = ch.charCodeAt(0) - 0xac00;
    if (code >= 0 && code < 11172) {
      pushJamo(CHO[Math.floor(code / 588)]!);
      pushJamo(JUNG[Math.floor((code % 588) / 28)]!);
      const jong = JONG[code % 28]!;
      if (jong) pushJamo(jong);
    } else if (ch === ' ') {
      out.push({ press: 'Space' });
    } else {
      out.push({ type: ch });
    }
  }
  return out;
}

async function typePhysically(page: Page, text: string) {
  for (const step of keyPlan(text)) {
    if ('press' in step) await page.keyboard.press(step.press);
    else await page.keyboard.type(step.type);
  }
}

// ── Demo lesson ──────────────────────────────────────────────────────────────

interface TranslateTypeJson {
  type: 'translate_type';
  prompt_en: string;
  answer_ko: string;
}

/** Every translate_type exercise in the demo lesson, wherever it sits in the JSON. */
function demoTranslateTypes(): TranslateTypeJson[] {
  const json: unknown = JSON.parse(readFileSync(new URL('../../src/data/demo-lesson.json', import.meta.url), 'utf8'));
  const found: TranslateTypeJson[] = [];
  const walk = (v: unknown) => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') {
      const o = v as Record<string, unknown>;
      if (o.type === 'translate_type' && typeof o.prompt_en === 'string' && typeof o.answer_ko === 'string') {
        found.push(o as unknown as TranslateTypeJson);
      }
      Object.values(o).forEach(walk);
    }
  };
  walk(json);
  return found;
}

const exercise = (page: Page) => page.locator('.lesson-exercise');
const answerInput = (page: Page) => exercise(page).getByRole('textbox', { name: 'Your answer in Korean' });
const keyboard = (page: Page) => page.getByRole('group', { name: 'Korean keyboard' });
const key = (kb: Locator, name: string) => kb.getByRole('button', { name, exact: true });

/** Opens the demo lesson and skips with "Already know" until the "Type this in Korean" exercise. Returns its answer. */
async function reachTranslateType(page: Page): Promise<string> {
  await signedIn(page);
  await page.goto('./#/lesson/demo');
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  const progress = page.getByRole('progressbar', { name: 'Lesson progress' });
  await expect(progress).toBeVisible();
  const instruction = exercise(page).getByText('Type this in Korean', { exact: true });

  for (let i = 0; i < 40; i++) {
    // Let the exercise transition settle, then look for the typing exercise.
    await expect(exercise(page)).toHaveCount(1);
    if ((await instruction.isVisible()) && (await answerInput(page).isVisible())) break;
    const before = (await progress.getAttribute('aria-valuenow')) ?? '';
    await page.getByRole('group', { name: 'Mark this item' }).getByRole('button', { name: 'Already know' }).click();
    await expect(progress).not.toHaveAttribute('aria-valuenow', before);
  }
  await expect(answerInput(page), 'the demo lesson has a "Type this in Korean" exercise').toBeVisible();

  const prompt = ((await exercise(page).locator('.translate-type-prompt').textContent()) ?? '').trim();
  const match = demoTranslateTypes().find((e) => e.prompt_en.trim() === prompt);
  expect(match, `translate_type with prompt "${prompt}" in demo-lesson.json`).toBeTruthy();
  return match!.answer_ko;
}

// ── Desktop ──────────────────────────────────────────────────────────────────

test.describe('PC Korean keyboard', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'desktop only (desktop-chromium)');

  test('on-screen keys build syllables, Shift is one-shot, Backspace removes one jamo', async ({ page }, testInfo) => {
    await reachTranslateType(page);
    const kb = keyboard(page);
    const input = answerInput(page);
    await expect(kb).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('keyboard.png'), fullPage: true });

    // Layout: three rows of letters (Hangul only), keys at least 44px tall, nothing overflowing.
    await expect(kb.locator('.kk-letter')).toHaveCount(26);
    const report = await page.evaluate(() => ({
      overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      short: [...document.querySelectorAll<HTMLElement>('.korean-keyboard button')]
        .filter((b) => b.getBoundingClientRect().height < 43.5)
        .map((b) => b.getAttribute('aria-label') ?? b.textContent),
      latin: (document.querySelector('.kk-rows')?.textContent ?? '').match(/[A-Za-z]/g) ?? [],
    }));
    expect(report).toEqual({ overflowX: 0, short: [], latin: [] });

    for (const j of ['ㅎ', 'ㅏ', 'ㄴ', 'ㄱ', 'ㅡ', 'ㄹ']) await key(kb, j).click();
    await expect(input).toHaveValue('한글');
    await expect(input).toBeFocused(); // keys never steal focus
    // The input event reached React: Check is enabled.
    await expect(exercise(page).getByRole('button', { name: 'Check' })).toBeEnabled();

    await key(kb, 'Backspace').click();
    await expect(input).toHaveValue('한그');
    await key(kb, 'Backspace').click();
    await expect(input).toHaveValue('한ㄱ');

    // One-shot Shift: ㄱ key types ㄲ once, then ㄱ again.
    await key(kb, 'Space').click();
    await key(kb, 'Shift').click();
    await expect(key(kb, 'ㄲ')).toBeVisible();
    await key(kb, 'ㄲ').click();
    await key(kb, 'ㅏ').click();
    await expect(key(kb, 'ㄱ')).toBeVisible();
    await key(kb, 'ㄱ').click();
    await key(kb, 'ㅏ').click();
    await expect(input).toHaveValue('한ㄱ 까가'); // 깍 + ㅏ moves the ㄱ: 까가
  });

  test('physical keys type Hangul (gksrmf → 한글, Shift+R → ㄲ) and the 한/EN chip turns it off', async ({ page }) => {
    await reachTranslateType(page);
    const input = answerInput(page);
    await input.click();

    await page.keyboard.type('gksrmf');
    await expect(input).toHaveValue('한글');
    await page.keyboard.press('Backspace');
    await expect(input).toHaveValue('한그');
    await page.keyboard.press('Backspace');
    await page.keyboard.press('Backspace');
    await expect(input).toHaveValue('한');

    await input.fill('');
    await page.keyboard.press('Shift+KeyR');
    await expect(input).toHaveValue('ㄲ');
    await page.keyboard.press('KeyK');
    await expect(input).toHaveValue('까');

    // Turn the mapping off: the keys type English again.
    await input.fill('');
    const chip = keyboard(page).getByRole('button', { name: 'Computer keys type Korean' });
    await expect(chip).toHaveAttribute('aria-pressed', 'true');
    await chip.click();
    await expect(chip).toHaveAttribute('aria-pressed', 'false');
    await input.click();
    await page.keyboard.type('gk');
    await expect(input).toHaveValue('gk');
    await chip.click(); // back on for the rest of the session
  });

  test('typing the answer and pressing the on-screen Enter checks it', async ({ page }) => {
    const answer = await reachTranslateType(page);
    const input = answerInput(page);
    await input.click();
    await typePhysically(page, answer);
    await expect(input).toHaveValue(answer);

    await key(keyboard(page), 'Enter').click();
    const bar = page.locator('.feedback-bar');
    await expect(bar).toBeVisible();
    await expect(bar.locator('.feedback-title')).toContainText('Correct');
    // Answered: the keyboard goes away and the field is read-only.
    await expect(keyboard(page)).toHaveCount(0);
    await expect(input).toHaveAttribute('readonly', '');
  });

  test('the Check button grades a wrong answer typed on the keyboard', async ({ page }) => {
    await reachTranslateType(page);
    await answerInput(page).click();
    await page.keyboard.type('gksrmf');
    await exercise(page).getByRole('button', { name: 'Check' }).click();
    await expect(page.locator('.feedback-bar .feedback-title')).toContainText('Not quite');
  });
});

// ── iPhone ───────────────────────────────────────────────────────────────────

test.describe('iPhone', () => {
  test.skip(({ browserName }) => browserName !== 'webkit', 'iPhone only (iphone-webkit)');

  test('the on-screen keyboard never appears', async ({ page }) => {
    await reachTranslateType(page);
    await answerInput(page).tap();
    await expect(answerInput(page)).toBeVisible();
    await expect(keyboard(page)).toHaveCount(0);
    await expect(page.locator('.korean-keyboard')).toHaveCount(0);
  });
});
