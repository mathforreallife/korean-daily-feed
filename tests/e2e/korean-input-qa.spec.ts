// app-tester QA for step 7 (PLAN §5, §6): Korean input on both projects.
//
// PC (desktop-chromium):
//   - every on-screen letter key types its jamo; Shift gives ㅃ ㅉ ㄸ ㄲ ㅆ ㅒ ㅖ, the other keys stay
//   - compound vowels and finals from the on-screen keys, a final moving on (각+ㅏ→가가, 닭+ㅏ→달가),
//     Backspace one jamo at a time through them
//   - every physical Shift letter, Shift on a key without a shifted jamo, typing at the caret / over a selection
//   - Settings: mapping off (keys type English, no chip), on-screen keyboard off (chip only)
//   - a real Chromium IME composition (CDP): Enter while composing doesn't grade
//   - Tab order skips the keys, Space/Enter on Check, no sideways scroll at 1280 / 960 px,
//     keys at least 44 px at 960 px, nothing covers the keyboard or Check
// iPhone (iphone-webkit):
//   - no on-screen keyboard anywhere (typing field, More note, Settings)
//   - 16px inputs, lang="ko", no sideways scroll, Check not covered
//   - Enter keydown with isComposing doesn't grade; input events with isComposing don't grade
import { expect, test, type Locator, type Page } from '@playwright/test';
import { recordSupabaseWrites, signedIn } from './fixtures';

test.describe.configure({ timeout: 90_000 });

const ANSWER = '저는 선생님이 아니에요.';

const exercise = (page: Page) => page.locator('.lesson-exercise');
const field = (page: Page) => exercise(page).getByRole('textbox', { name: 'Your answer in Korean' });
const checkButton = (page: Page) => exercise(page).getByRole('button', { name: /^Check( again)?$/ });
const feedback = (page: Page) => page.locator('.feedback-bar');
const keyboard = (page: Page) => page.getByRole('group', { name: 'Korean keyboard' });
const key = (kb: Locator, name: string) => kb.getByRole('button', { name, exact: true });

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
  return { writes, errors };
}

/** Clicks on-screen keys in order (Shift is clicked first for a shifted jamo). */
async function clickKeys(page: Page, jamo: string) {
  const kb = keyboard(page);
  const SHIFTED = 'ㅃㅉㄸㄲㅆㅒㅖ';
  for (const j of Array.from(jamo)) {
    if (j === ' ') {
      await key(kb, 'Space').click();
    } else if (j === '⌫') {
      await key(kb, 'Backspace').click();
    } else {
      if (SHIFTED.includes(j)) await key(kb, 'Shift').click();
      await key(kb, j).click();
    }
  }
}

/** Clicks the on-screen keys with exactly these labels, nothing else. */
async function clickKeysRaw(page: Page, labels: string[]) {
  for (const l of labels) await key(keyboard(page), l).click();
}

async function clearField(page: Page) {
  await field(page).fill('');
  await field(page).focus();
}

async function sidewaysScroll(page: Page): Promise<number> {
  return page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
}

/** Elements with position fixed/sticky that overlap `loc` (something drawn over it). */
async function coveredBy(loc: Locator): Promise<string[]> {
  return loc.evaluate((target) => {
    const r = target.getBoundingClientRect();
    const out: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>('body *')) {
      if (el.contains(target) || target.contains(el)) continue;
      const cs = getComputedStyle(el);
      if (cs.position !== 'fixed' && cs.position !== 'sticky') continue;
      if (cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) === 0) continue;
      const o = el.getBoundingClientRect();
      if (o.width === 0 || o.height === 0) continue;
      const overlap = Math.min(r.bottom, o.bottom) - Math.max(r.top, o.top) > 1 && Math.min(r.right, o.right) - Math.max(r.left, o.left) > 1;
      if (overlap) out.push(`${el.tagName.toLowerCase()}.${el.className}`);
    }
    return out;
  });
}

// ── PC ───────────────────────────────────────────────────────────────────────

test.describe('QA: Korean input on a PC', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'desktop only (desktop-chromium)');

  test('every on-screen letter key types its jamo; Shift gives the 7 doubled letters and leaves the rest', async ({ page }, testInfo) => {
    const { errors } = await reachTyping(page);
    const kb = keyboard(page);
    await expect(field(page)).toBeFocused(); // focused at once on a PC
    const BASE = 'ㅂㅈㄷㄱㅅㅛㅕㅑㅐㅔㅁㄴㅇㄹㅎㅗㅓㅏㅣㅋㅌㅊㅍㅠㅜㅡ';
    for (const j of Array.from(BASE)) {
      await clearField(page);
      await key(kb, j).click();
      await expect(field(page), `key ${j}`).toHaveValue(j);
    }
    // Shift: the labels change on the 7 shiftable keys and only there.
    await clearField(page);
    await key(kb, 'Shift').click();
    await expect(key(kb, 'Shift')).toHaveAttribute('aria-pressed', 'true');
    await page.screenshot({ path: testInfo.outputPath('pc-shift-on.png') });
    const labels = await kb.locator('.kk-letter').allTextContents();
    expect(labels.join('')).toBe('ㅃㅉㄸㄲㅆㅛㅕㅑㅒㅖㅁㄴㅇㄹㅎㅗㅓㅏㅣㅋㅌㅊㅍㅠㅜㅡ');
    await page.waitForTimeout(450); // a second tap within 400 ms would lock Shift
    await key(kb, 'Shift').click(); // off again (one tap after a while, not a double tap)
    await page.waitForTimeout(600);
    for (const j of Array.from('ㅃㅉㄸㄲㅆㅒㅖ')) {
      await clearField(page);
      await key(kb, 'Shift').click();
      await key(kb, j).click();
      await expect(field(page), `Shift + ${j}`).toHaveValue(j);
      await expect(key(kb, 'Shift'), 'Shift is one-shot').toHaveAttribute('aria-pressed', 'false');
      await page.waitForTimeout(450); // no double tap (that locks Shift)
    }
    // Shift on a key without a doubled letter types the plain jamo.
    await clearField(page);
    await key(kb, 'Shift').click();
    await key(kb, 'ㅁ').click();
    await expect(field(page)).toHaveValue('ㅁ');
    expect(errors).toEqual([]);
  });

  test('on-screen keys: compound vowels and finals, finals moving on, Backspace one jamo at a time', async ({ page }) => {
    const { errors } = await reachTyping(page);
    const cases: [string, string][] = [
      ['ㄱㅗㅏ', '과'], ['ㄱㅗㅐ', '괘'], ['ㄱㅗㅣ', '괴'], ['ㄱㅜㅓ', '궈'], ['ㄱㅜㅔ', '궤'], ['ㄱㅜㅣ', '귀'], ['ㅇㅡㅣ', '의'],
      ['ㄴㅓㄱㅅ', '넋'], ['ㅇㅏㄴㅈ', '앉'], ['ㅇㅏㄴㅎ', '않'], ['ㄷㅏㄹㄱ', '닭'], ['ㅅㅏㄹㅁ', '삶'], ['ㄴㅓㄹㅂ', '넓'],
      ['ㄱㅗㄹㅅ', '곬'], ['ㅎㅏㄹㅌ', '핥'], ['ㅇㅡㄹㅍ', '읊'], ['ㅅㅣㄹㅎ', '싫'], ['ㅇㅓㅂㅅ', '없'],
      // A final moves to the next syllable when a vowel follows; a compound final splits.
      ['ㄱㅏㄱㅏ', '가가'], ['ㄷㅏㄹㄱㅏ', '달가'], ['ㅇㅓㅂㅅㅓ', '업서'], ['ㅇㅏㄴㅈㅏ', '안자'],
      // ㄲ / ㅆ finals (Shift) and a vowel after them.
      ['ㅇㅣㅆㅇㅓ', '있어'], ['ㅂㅏㄲㅏ', '바까'],
      // Space ends a syllable: no moving across it.
      ['ㄱㅏㄱ ㅏ', '각 ㅏ'],
      // ㄸ ㅃ ㅉ can't end a syllable: they start the next one.
      ['ㄱㅏㄸ', '가ㄸ'], ['ㄱㅏㄸㅏ', '가따'], ['ㅂㅏㅃㅏ', '바빠'], ['ㅇㅏㅉ', '아ㅉ'],
    ];
    for (const [keys, want] of cases) {
      await clearField(page);
      await clickKeys(page, keys);
      await expect(field(page), `${keys} → ${want}`).toHaveValue(want);
    }

    // Backspace one jamo at a time: 닭 → 달 → 다 → ㄷ → (empty); 괘 → 고 → ㄱ.
    await clearField(page);
    await clickKeys(page, 'ㄷㅏㄹㄱ');
    for (const want of ['달', '다', 'ㄷ', '']) {
      await key(keyboard(page), 'Backspace').click();
      await expect(field(page)).toHaveValue(want);
    }
    await clickKeys(page, 'ㄱㅗㅐ');
    await expect(field(page)).toHaveValue('괘');
    await key(keyboard(page), 'Backspace').click();
    await expect(field(page)).toHaveValue('고');
    await key(keyboard(page), 'Backspace').click();
    await expect(field(page)).toHaveValue('ㄱ');
    // After a space the earlier syllable is done: Backspace removes whole characters.
    await clearField(page);
    await clickKeys(page, 'ㅎㅏㄴ ');
    await key(keyboard(page), 'Backspace').click();
    await expect(field(page)).toHaveValue('한');
    await key(keyboard(page), 'Backspace').click();
    await expect(field(page)).toHaveValue('');
    expect(errors).toEqual([]);
  });

  test('physical keys: all 7 Shift letters, Shift on a plain key, typing at the caret and over a selection', async ({ page }) => {
    const { errors } = await reachTyping(page);
    const input = field(page);
    await input.click();
    const shifted: [string, string][] = [['Q', 'ㅃ'], ['W', 'ㅉ'], ['E', 'ㄸ'], ['R', 'ㄲ'], ['T', 'ㅆ'], ['O', 'ㅒ'], ['P', 'ㅖ']];
    for (const [k, want] of shifted) {
      await input.fill('');
      await page.keyboard.press(`Shift+Key${k}`);
      await expect(input, `Shift+${k}`).toHaveValue(want);
    }
    await input.fill('');
    await page.keyboard.press('Shift+KeyA');
    await page.keyboard.press('Shift+KeyK');
    await expect(input).toHaveValue('마');

    // Compound vowel / final and Backspace from physical keys.
    await input.fill('');
    await page.keyboard.type('ekfr'); // 닭
    await expect(input).toHaveValue('닭');
    await page.keyboard.type('k'); // 달가
    await expect(input).toHaveValue('달가');
    await page.keyboard.type('dhk'); // 와
    await expect(input).toHaveValue('달가와');
    await page.keyboard.press('Backspace');
    await expect(input).toHaveValue('달가오');

    // Typing at the caret in the middle of the text.
    await input.fill('한글');
    await page.keyboard.press('End');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.type('dl');
    await expect(input).toHaveValue('한이글');

    // Typing over a selection replaces it.
    await input.fill('안녕');
    await page.keyboard.press('ControlOrMeta+KeyA');
    await page.keyboard.type('sp');
    await expect(input).toHaveValue('네');
    expect(errors).toEqual([]);
  });

  test('Settings: mapping off types English with no chip; on-screen keyboard off leaves the chip', async ({ page }, testInfo) => {
    const { errors } = await reachTyping(page, async () => {
      await page.goto('./#/settings');
      await page.getByRole('switch', { name: /Map my physical keyboard to Korean/ }).uncheck();
    });
    await expect(keyboard(page)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Computer keys type Korean' })).toHaveCount(0);
    await field(page).click();
    await page.keyboard.type('gksrmf');
    await expect(field(page)).toHaveValue('gksrmf');
    // The on-screen keys still type Korean.
    await field(page).fill('');
    await clickKeys(page, 'ㅎㅏㄴ');
    await expect(field(page)).toHaveValue('한');
    await page.screenshot({ path: testInfo.outputPath('pc-mapping-off.png') });
    expect(errors).toEqual([]);
  });

  test('a real Chromium IME composition: Enter while composing does not grade; after commit it does', async ({ page }) => {
    const { errors } = await reachTyping(page);
    const cdp = await page.context().newCDPSession(page);
    await field(page).click();
    await field(page).fill('저는 선생님이 아니에');
    await page.keyboard.press('End');
    const log: string[] = [];
    await page.exposeFunction('__log', (s: string) => log.push(s));
    await field(page).evaluate((el) => {
      const w = window as unknown as { __log: (s: string) => void };
      for (const t of ['compositionstart', 'compositionend']) el.addEventListener(t, () => w.__log(t));
      el.addEventListener('keydown', (e) => w.__log(`keydown ${(e as KeyboardEvent).key} composing=${(e as KeyboardEvent).isComposing}`));
    });
    await cdp.send('Input.imeSetComposition', { text: 'ㅇ', selectionStart: 1, selectionEnd: 1 });
    await cdp.send('Input.imeSetComposition', { text: '요', selectionStart: 1, selectionEnd: 1 });
    await expect(field(page)).toHaveValue('저는 선생님이 아니에요');
    // Enter as the IME sends it while composing (keyCode 229).
    await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 229 });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 229 });
    await page.waitForTimeout(300);
    await expect(feedback(page)).toHaveCount(0);
    // The IME commits; '.' and Enter grade it once.
    await cdp.send('Input.insertText', { text: '요' });
    await expect(field(page)).toHaveValue('저는 선생님이 아니에요');
    await page.keyboard.type('.');
    await page.keyboard.press('Enter');
    await expect(feedback(page).locator('.feedback-title')).toHaveText('Correct!');
    expect(log).toContain('compositionstart');
    expect(errors).toEqual([]);
  });

  test('keyboard only: Tab skips the keys, Space on Check grades, nothing covers the keyboard, screenshots', async ({ page }, testInfo) => {
    const { errors } = await reachTyping(page);
    await expect(field(page)).toBeFocused();
    await page.keyboard.type('wjsms');
    await page.keyboard.press('Tab');
    const focused = await page.evaluate(() => {
      const a = document.activeElement as HTMLElement | null;
      return { inKeyboard: !!a?.closest('.korean-keyboard'), text: a?.textContent ?? '', label: a?.getAttribute('aria-label') };
    });
    expect(focused.inKeyboard, `Tab went to ${focused.label ?? focused.text}`).toBe(false);
    await expect(checkButton(page)).toBeFocused();
    await expect(field(page)).toHaveValue('저는');

    await page.screenshot({ path: testInfo.outputPath('pc-typing-1280.png'), fullPage: true });
    expect(await sidewaysScroll(page)).toBe(0);
    expect(await coveredBy(keyboard(page)), 'something fixed over the keyboard').toEqual([]);
    expect(await coveredBy(checkButton(page)), 'something fixed over Check').toEqual([]);
    const fs = await field(page).evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    expect(fs).toBeGreaterThanOrEqual(16);

    await page.keyboard.press('Space'); // Check, wrong answer
    await expect(feedback(page).locator('.feedback-title')).toBeVisible();
    await expect(keyboard(page)).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test('at a 960px window: no sideways scroll and keys still at least 44px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 960, height: 700 });
    const { errors } = await reachTyping(page);
    await expect(keyboard(page)).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('pc-typing-960.png'), fullPage: true });
    expect(await sidewaysScroll(page)).toBe(0);
    const small = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('.korean-keyboard button')]
        .map((b) => ({ name: b.getAttribute('aria-label') ?? b.textContent, r: b.getBoundingClientRect() }))
        .filter(({ r }) => r.width < 43.5 || r.height < 43.5)
        .map(({ name, r }) => `${name} ${Math.round(r.width)}×${Math.round(r.height)}`),
    );
    expect(small).toEqual([]);
    expect(errors).toEqual([]);
  });


  test('on-screen Shift double-tap locks; keys at the caret mid-text; Backspace mid-text removes one character', async ({ page }) => {
    const { errors } = await reachTyping(page);
    const kb = keyboard(page);
    // Double tap: locked until tapped again.
    await key(kb, 'Shift').click();
    await key(kb, 'Shift').click();
    await expect(key(kb, 'Shift (locked)')).toHaveAttribute('aria-pressed', 'true');
    await clickKeysRaw(page, ['ㄲ', 'ㅏ', 'ㄲ', 'ㅏ']);
    await expect(field(page)).toHaveValue('까까');
    await key(kb, 'Shift (locked)').click();
    await expect(key(kb, 'Shift')).toHaveAttribute('aria-pressed', 'false');

    // Caret in the middle (moved with the arrow keys), then on-screen keys.
    await field(page).fill('한글');
    await field(page).focus();
    await page.keyboard.press('End');
    await page.keyboard.press('ArrowLeft');
    await clickKeys(page, 'ㅇㅣ');
    await expect(field(page)).toHaveValue('한이글');
    await expect.poll(() => field(page).evaluate((el: HTMLInputElement) => el.selectionStart)).toBe(2);
    // Commit by moving the caret, then Backspace removes 이 as one character.
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowLeft');
    await key(kb, 'Backspace').click();
    await expect(field(page)).toHaveValue('한글');
    // Empty field: Backspace does nothing and throws nothing.
    await field(page).fill('');
    await key(kb, 'Backspace').click();
    await expect(field(page)).toHaveValue('');
    expect(errors).toEqual([]);
  });

  test('after an answer the field is read-only: physical keys type nothing and the keyboard goes away', async ({ page }) => {
    const { errors } = await reachTyping(page);
    await field(page).click();
    await page.keyboard.type('gksrmf');
    await page.keyboard.press('Enter');
    await expect(feedback(page).locator('.feedback-title')).toBeVisible();
    await expect(field(page)).toHaveValue('한글');
    await field(page).click({ force: true });
    await page.keyboard.type('rk');
    await expect(field(page)).toHaveValue('한글');
    await expect(keyboard(page)).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test('the 한/EN chip can be reached and switched without a mouse', async ({ page }) => {
    const { errors } = await reachTyping(page);
    await expect(field(page)).toBeFocused();
    const chip = keyboard(page).getByRole('button', { name: 'Computer keys type Korean' });
    await expect(chip).toHaveAttribute('aria-pressed', 'true');
    // The chip is not a Tab stop (Tab goes from the field to Check); Ctrl+Space flips it.
    await expect(chip).toHaveAttribute('aria-keyshortcuts', 'Control+Space');
    await page.keyboard.type('gk'); // 하, still composing
    await page.keyboard.press('Control+Space');
    await expect(chip).toHaveAttribute('aria-pressed', 'false');
    await expect(field(page)).toBeFocused();
    await page.keyboard.type('n'); // the syllable ended; English now
    await expect(field(page)).toHaveValue('하n');
    await page.keyboard.press('Control+Space');
    await expect(chip).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.type('sk');
    await expect(field(page)).toHaveValue('하n나'); // no space was typed by the shortcut
    expect(errors).toEqual([]);
  });

  test('the More sheet note with the PC keyboard fits a 1280×720 window, Send reachable, no sideways scroll', async ({ page }, testInfo) => {
    const { errors } = await reachTyping(page);
    await field(page).click();
    await page.keyboard.type('wjsms tjstodsladl dksldpdy.');
    await page.keyboard.press('Enter');
    await expect(feedback(page).locator('.feedback-title')).toHaveText('Correct!');
    await feedback(page).getByRole('button', { name: 'More', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Ask a question' }).click();
    const kb = page.getByRole('dialog').getByRole('group', { name: 'Korean keyboard' });
    await expect(kb).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('pc-note-keyboard.png') });
    expect(await sidewaysScroll(page)).toBe(0);
    const send = page.getByRole('dialog').getByRole('button', { name: 'Send question' });
    await send.scrollIntoViewIfNeeded();
    const box = (await send.boundingBox())!;
    const vh = page.viewportSize()!.height;
    expect(box.y, 'Send top on screen').toBeGreaterThanOrEqual(0);
    expect(box.y + box.height, 'Send bottom on screen').toBeLessThanOrEqual(vh);
    const note = page.getByRole('dialog').getByRole('textbox');
    const fs = await note.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    expect(fs).toBeGreaterThanOrEqual(16);
    expect(errors).toEqual([]);
  });

  test('the note maxlength holds while the PC keys build syllables (각 + ㅏ at the limit)', async ({ page }) => {
    const { errors } = await reachTyping(page);
    await field(page).click();
    await page.keyboard.type('wjsms tjstodsladl dksldpdy.');
    await page.keyboard.press('Enter');
    await expect(feedback(page).locator('.feedback-title')).toHaveText('Correct!');
    await feedback(page).getByRole('button', { name: 'More', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Ask a question' }).click();
    const note = page.getByRole('dialog').getByRole('textbox');
    const max = await note.evaluate((el: HTMLTextAreaElement) => el.maxLength);
    expect(max).toBeGreaterThan(2);
    // Fill to one short of the limit, caret at the end: 각 takes the last place.
    await note.evaluate((el: HTMLTextAreaElement, n) => {
      el.focus();
      document.execCommand('insertText', false, 'a'.repeat(n));
    }, max - 1);
    const chip = page.getByRole('dialog').getByRole('button', { name: 'Computer keys type Korean' });
    if ((await chip.getAttribute('aria-pressed')) !== 'true') await chip.click();
    await expect(chip).toHaveAttribute('aria-pressed', 'true');
    await note.evaluate((el) => el.addEventListener('input', () => ((window as unknown as { __inputs: number }).__inputs = ((window as unknown as { __inputs?: number }).__inputs ?? 0) + 1)));
    await page.keyboard.type('rkrk'); // 각 + ㅏ → 가가 needs one place more than there is
    const value = await note.inputValue();
    expect(value.length, 'never past maxlength').toBe(max);
    expect(value.endsWith('a각'), `ends with ${value.slice(-3)}`).toBe(true);
    const inputs = await page.evaluate(() => (window as unknown as { __inputs?: number }).__inputs ?? 0);
    expect(inputs, 'one input event per key that changed the text').toBe(3);
    // The on-screen keys stop at the limit too, and Backspace still works there.
    const kb = page.getByRole('dialog').getByRole('group', { name: 'Korean keyboard' });
    await key(kb, 'ㅏ').click();
    expect((await note.inputValue()).length).toBeLessThanOrEqual(max);
    await key(kb, 'Backspace').click();
    await expect(note).toHaveValue('a'.repeat(max - 1) + '가');
    expect(errors).toEqual([]);
  });

  test('the Gemini key field in Settings gets no Korean keyboard or mapping', async ({ page }) => {
    await signedIn(page);
    const errors = collectErrors(page);
    await page.goto('./#/settings');
    const keyField = page.getByLabel('Gemini API key', { exact: true });
    await expect(keyField).toBeVisible();
    await keyField.click();
    await page.keyboard.type('abc');
    await expect(keyField).toHaveValue('abc');
    await expect(page.locator('.korean-keyboard')).toHaveCount(0);
    expect(await sidewaysScroll(page)).toBe(0);
    expect(errors).toEqual([]);
  });
});

// ── iPhone ───────────────────────────────────────────────────────────────────

test.describe('QA: Korean input on iPhone', () => {
  test.skip(({ browserName }) => browserName !== 'webkit', 'iPhone only (iphone-webkit)');

  test('no on-screen keyboard, 16px Korean field, no sideways scroll, Check not covered', async ({ page }, testInfo) => {
    const { errors } = await reachTyping(page);
    await expect(field(page)).not.toBeFocused(); // the iOS keyboard opens only from a tap
    await field(page).tap();
    await expect(field(page)).toBeFocused();
    await expect(page.locator('.korean-keyboard, .kk-chip')).toHaveCount(0);
    const attrs = await field(page).evaluate((el: HTMLInputElement) => ({
      fontSize: parseFloat(getComputedStyle(el).fontSize),
      lang: el.lang,
      autocorrect: el.getAttribute('autocorrect'),
      autocapitalize: el.getAttribute('autocapitalize'),
      spellcheck: el.spellcheck,
      height: el.getBoundingClientRect().height,
    }));
    expect(attrs.fontSize).toBeGreaterThanOrEqual(16);
    expect(attrs.lang).toBe('ko');
    expect(attrs.autocorrect).toBe('off');
    expect(attrs.autocapitalize).toBe('off');
    expect(attrs.spellcheck).toBe(false);
    expect(attrs.height).toBeGreaterThanOrEqual(44);
    const check = (await checkButton(page).boundingBox())!;
    expect(check.height).toBeGreaterThanOrEqual(44);
    expect(await sidewaysScroll(page)).toBe(0);
    expect(await coveredBy(checkButton(page)), 'something fixed over Check').toEqual([]);
    expect(await coveredBy(field(page)), 'something fixed over the field').toEqual([]);
    await page.screenshot({ path: testInfo.outputPath('iphone-typing.png'), fullPage: true });
    expect(errors).toEqual([]);
  });

  test('Enter keydown while composing and input events with isComposing never grade', async ({ page }) => {
    const { writes, errors } = await reachTyping(page);
    await field(page).tap();
    // Chromium/Blink-like order: compositionstart, input (composing), Enter keydown with isComposing.
    await field(page).evaluate((el: HTMLInputElement) => {
      el.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '' }));
      for (const v of ['저는 선생님이 아니에ㅇ', '저는 선생님이 아니에요', '저는 선생님이 아니에요.']) {
        el.value = v;
        el.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true, inputType: 'insertCompositionText', data: v.slice(-1) }));
      }
      el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, isComposing: true }));
      el.dispatchEvent(new KeyboardEvent('keypress', { key: 'Enter', bubbles: true, cancelable: true, isComposing: true }));
      el.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', bubbles: true, cancelable: true, isComposing: true }));
    });
    await page.waitForTimeout(400);
    await expect(feedback(page)).toHaveCount(0);
    await expect(exercise(page).locator('.translate-type-almost')).toHaveCount(0);
    expect(writes.rows('attempts').length).toBe(0);

    // compositionend, then a plain Enter: graded once, as the full NFC answer.
    await field(page).evaluate((el: HTMLInputElement) => {
      el.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '.' }));
    });
    await page.keyboard.press('Enter');
    await expect(feedback(page).locator('.feedback-title')).toHaveText('Correct!');
    await expect.poll(() => writes.rows('attempts').filter((a) => a.exercise_id === 'e12').length, { timeout: 10_000 }).toBe(1);
    expect(errors).toEqual([]);
  });

  test('the More sheet note and Settings show no on-screen keyboard; Settings has no sideways scroll', async ({ page }, testInfo) => {
    const { errors } = await reachTyping(page);
    await field(page).fill(ANSWER);
    await checkButton(page).tap();
    await feedback(page).getByRole('button', { name: 'More', exact: true }).tap();
    await page.getByRole('dialog').getByRole('button', { name: 'Ask a question' }).tap();
    const note = page.getByRole('dialog').getByRole('textbox');
    await note.tap();
    expect(await note.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(16);
    await expect(page.locator('.korean-keyboard, .kk-chip')).toHaveCount(0);
    expect(await sidewaysScroll(page)).toBe(0);
    await page.screenshot({ path: testInfo.outputPath('iphone-note.png') });

    await page.goto('./#/settings');
    await expect(page.getByRole('heading', { name: 'Typing' })).toBeVisible();
    await page.getByRole('heading', { name: 'Typing' }).scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath('iphone-settings-typing.png') });
    expect(await sidewaysScroll(page)).toBe(0);
    const small = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLInputElement>('input, textarea, select')]
        .filter((el) => el.offsetParent !== null && parseFloat(getComputedStyle(el).fontSize) < 16)
        .map((el) => `${el.tagName} ${el.type} ${el.getAttribute('aria-label') ?? el.id}`),
    );
    expect(small, 'inputs under 16px zoom Safari').toEqual([]);
    expect(errors).toEqual([]);
  });
});

// ── QA round 2: gaps (narrow PC windows, retry on a PC, mouse Check mid-IME, chip mid-syllable) ──

test.describe('QA 2: Korean input on a PC', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'desktop only (desktop-chromium)');

  for (const [w, h] of [
    [683, 768], // half of a 1366 laptop screen, next to Duolingo
    [420, 800], // a very narrow window
  ] as const) {
    test(`a ${w}px wide window: keyboard fits, no sideways scroll, keys 44px tall and still type`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: w, height: h });
      const { errors } = await reachTyping(page);
      const kb = keyboard(page);
      await expect(kb).toBeVisible();
      await page.screenshot({ path: testInfo.outputPath(`pc-typing-${w}.png`), fullPage: true });
      expect(await sidewaysScroll(page)).toBe(0);
      const out = await page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>('.korean-keyboard button')]
          .map((b) => ({ name: b.getAttribute('aria-label') ?? b.textContent, r: b.getBoundingClientRect() }))
          .filter(({ r }) => r.left < 0 || r.right > document.documentElement.clientWidth || r.height < 43.5)
          .map(({ name, r }) => `${name} x${Math.round(r.left)}-${Math.round(r.right)} h${Math.round(r.height)}`),
      );
      expect(out, 'keys off screen or under 44px tall').toEqual([]);
      await clickKeys(page, 'ㅎㅏㄴㄱㅡㄹ');
      await expect(field(page)).toHaveValue('한글');
      expect(errors).toEqual([]);
    });
  }

  test('Almost on a PC (1280×720): text, focus, keyboard and mapping stay; Check again is on screen; the fix grades', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    const { writes, errors } = await reachTyping(page);
    await expect(field(page)).toBeFocused();
    await page.keyboard.type('wusms tjstodsladl dksldpdy.'); // 져는 선생님이 아니에요.
    await expect(field(page)).toHaveValue('져는 선생님이 아니에요.');
    await page.keyboard.press('Enter');
    await expect(exercise(page).locator('.translate-type-almost')).toBeVisible();
    await expect(feedback(page)).toHaveCount(0);
    await expect(field(page)).toBeFocused();
    await expect(field(page)).toHaveValue('져는 선생님이 아니에요.');
    await expect(keyboard(page)).toBeVisible();
    await page.waitForTimeout(400);
    await page.screenshot({ path: testInfo.outputPath('pc-almost-720.png') });
    const again = exercise(page).getByRole('button', { name: 'Check again' });
    const box = (await again.boundingBox())!;
    expect.soft(box.y + box.height, 'Check again is on screen without scrolling (720px window)').toBeLessThanOrEqual(720);
    // Fix the slip with the physical keys: Home, select the first syllable, type 저.
    await page.keyboard.press('Home');
    await page.keyboard.press('Shift+ArrowRight');
    await page.keyboard.type('wj');
    await expect(field(page)).toHaveValue(ANSWER);
    await page.keyboard.press('Enter');
    await expect(feedback(page).locator('.feedback-title')).toBeVisible();
    await expect
      .poll(() => writes.rows('attempts').filter((a) => a.exercise_id === 'e12').map((a) => a.answer_given), { timeout: 10_000 })
      .toContain(ANSWER);
    expect(errors).toEqual([]);
  });

  test('a mouse click on Check during a real IME composition grades the whole text, once', async ({ page }) => {
    const { writes, errors } = await reachTyping(page);
    const cdp = await page.context().newCDPSession(page);
    await field(page).click();
    await field(page).fill('저는 선생님이 아니에');
    await page.keyboard.press('End');
    await cdp.send('Input.imeSetComposition', { text: 'ㅇ', selectionStart: 1, selectionEnd: 1 });
    await cdp.send('Input.imeSetComposition', { text: '요', selectionStart: 1, selectionEnd: 1 });
    await expect(field(page)).toHaveValue('저는 선생님이 아니에요');
    await checkButton(page).click();
    await expect(feedback(page).locator('.feedback-title')).toBeVisible();
    await expect(field(page)).toHaveValue('저는 선생님이 아니에요');
    await expect
      .poll(() => writes.rows('attempts').filter((a) => a.exercise_id === 'e12').length, { timeout: 10_000 })
      .toBeGreaterThan(0);
    const given = [...new Set(writes.rows('attempts').filter((a) => a.exercise_id === 'e12').map((a) => String(a.answer_given)))];
    expect(given).toEqual(['저는 선생님이 아니에요']);
    expect(errors).toEqual([]);
  });

  test('physical keys: Space, digits and punctuation pass through; Backspace after a space deletes whole characters', async ({ page }) => {
    const { errors } = await reachTyping(page);
    const input = field(page);
    await input.click();
    await page.keyboard.type('gks rmf?');
    await expect(input).toHaveValue('한 글?');
    await page.keyboard.type('12,');
    await expect(input).toHaveValue('한 글?12,');
    for (const want of ['한 글?12', '한 글?1', '한 글?', '한 글']) {
      await page.keyboard.press('Backspace');
      await expect(input).toHaveValue(want);
    }
    // Native Backspace on a finished syllable removes it whole.
    await page.keyboard.press('Backspace');
    await expect(input).toHaveValue('한 ');
    // Composing again after the deletes: Backspace is one jamo at a time.
    await page.keyboard.type('ekfr');
    await expect(input).toHaveValue('한 닭');
    await page.keyboard.press('Backspace');
    await expect(input).toHaveValue('한 달');
    expect(errors).toEqual([]);
  });

  test('the 한/EN chip mid-syllable: ends the syllable, keeps the focus, and switches back', async ({ page }) => {
    const { errors } = await reachTyping(page);
    const chip = keyboard(page).getByRole('button', { name: 'Computer keys type Korean' });
    await field(page).click();
    await page.keyboard.type('gk');
    await expect(field(page)).toHaveValue('하');
    await chip.click();
    await expect(chip).toHaveAttribute('aria-pressed', 'false');
    await expect(field(page)).toBeFocused();
    await page.keyboard.type('n');
    await expect(field(page)).toHaveValue('하n');
    await chip.click();
    await expect(chip).toHaveAttribute('aria-pressed', 'true');
    await expect(field(page)).toBeFocused();
    await page.keyboard.type('sk');
    await expect(field(page)).toHaveValue('하n나');
    expect(errors).toEqual([]);
  });

  test('an on-screen key with the field unfocused focuses it and types at the end; a fast double click gives two jamo', async ({ page }) => {
    const { errors } = await reachTyping(page);
    await field(page).fill('한');
    await exercise(page).locator('.translate-type-prompt').click();
    await expect(field(page)).not.toBeFocused();
    await key(keyboard(page), 'ㄱ').click();
    await expect(field(page)).toBeFocused();
    await expect(field(page)).toHaveValue('한ㄱ');
    await key(keyboard(page), 'ㅡ').click();
    await expect(field(page)).toHaveValue('한그');
    await field(page).fill('');
    await field(page).focus();
    await key(keyboard(page), 'ㄱ').dblclick();
    await expect(field(page)).toHaveValue('ㄱㄱ');
    const sel = await field(page).evaluate((el: HTMLInputElement) => [el.selectionStart, el.selectionEnd]);
    expect(sel, 'no text selected by the double click').toEqual([2, 2]);
    expect(errors).toEqual([]);
  });
});

test.describe('QA 2: Korean input on iPhone', () => {
  test.skip(({ browserName }) => browserName !== 'webkit', 'iPhone only (iphone-webkit)');

  test('text inserted without composition events (iOS Korean keyboard) grades from a Check tap', async ({ page }) => {
    const { writes, errors } = await reachTyping(page);
    await expect(checkButton(page)).toBeDisabled();
    await field(page).tap();
    await page.keyboard.insertText(ANSWER);
    await expect(field(page)).toHaveValue(ANSWER);
    await expect(checkButton(page)).toBeEnabled();
    await checkButton(page).tap();
    await expect(feedback(page).locator('.feedback-title')).toHaveText('Correct!');
    await expect
      .poll(() => writes.rows('attempts').filter((a) => a.exercise_id === 'e12').map((a) => a.answer_given), { timeout: 10_000 })
      .toEqual([ANSWER]);
    expect(errors).toEqual([]);
  });

  test('every button and the field in the typing exercise are at least 44×44', async ({ page }) => {
    const { errors } = await reachTyping(page);
    await page.waitForTimeout(4500); // let the "Skipped" toast go
    const small = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('.lesson-exercise button, .lesson-exercise input, header button, .lesson-top button')]
        .filter((el) => el.offsetParent !== null)
        .map((el) => ({ name: el.getAttribute('aria-label') ?? el.textContent?.trim(), r: el.getBoundingClientRect() }))
        .filter(({ r }) => r.width < 43.5 || r.height < 43.5)
        .map(({ name, r }) => `${name} ${Math.round(r.width)}×${Math.round(r.height)}`),
    );
    expect(small).toEqual([]);
    expect(errors).toEqual([]);
  });

  test('landscape (844×390): no sideways scroll, field and Check reachable', async ({ page }, testInfo) => {
    const { errors } = await reachTyping(page);
    await page.setViewportSize({ width: 844, height: 390 });
    await field(page).tap();
    await field(page).fill('저는');
    await checkButton(page).scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath('iphone-landscape.png') });
    expect(await sidewaysScroll(page)).toBe(0);
    expect(await coveredBy(checkButton(page)), 'something fixed over Check').toEqual([]);
    expect(errors).toEqual([]);
  });
});
