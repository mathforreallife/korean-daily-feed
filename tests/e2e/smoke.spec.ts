import { expect, test } from '@playwright/test';
import { signedIn } from './fixtures';

test.describe('app shell', () => {
  test.beforeEach(async ({ page }) => {
    await signedIn(page);
  });

  test('home renders with Korean heading', async ({ page }) => {
    await page.goto('./');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('오늘의 한국어');
    await expect(page.getByRole('link', { name: 'Start today’s lesson' })).toBeVisible();
  });

  test('hash routing moves between screens and back', async ({ page }) => {
    await page.goto('./');
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Hangul' }).click();
    await expect(page).toHaveURL(/#\/hangul$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Hangul chart');

    await page.goBack();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('오늘의 한국어');
  });

  test('deep links work on a fresh load', async ({ page }) => {
    await page.goto('./#/settings');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Settings');
  });

  test('unknown routes show not-found', async ({ page }) => {
    await page.goto('./#/nope');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Page not found');
  });

  test('no horizontal scroll and tap targets are at least 44px', async ({ page }) => {
    await page.goto('./');
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);

    const small = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('a, button, input, select, textarea')]
        .map((el) => ({ text: el.textContent?.trim() ?? el.tagName, rect: el.getBoundingClientRect() }))
        .filter(({ rect }) => rect.width > 0 && (rect.height < 44 || rect.width < 44))
        .map(({ text, rect }) => `${text} ${Math.round(rect.width)}x${Math.round(rect.height)}`),
    );
    expect(small).toEqual([]);
  });
});
