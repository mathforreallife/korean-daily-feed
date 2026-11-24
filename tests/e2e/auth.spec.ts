import { expect, test } from '@playwright/test';
import { TEST_EMAIL, TEST_PASSWORD, mockSupabase, signedIn } from './fixtures';

test.describe('login', () => {
  test('signed-out visitors see the login form, not the app', async ({ page }) => {
    await mockSupabase(page);
    await page.goto('./#/settings');
    await expect(page.getByRole('button', { name: 'Log in' })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Main' })).toHaveCount(0);
  });

  test('a wrong password shows a friendly error', async ({ page }) => {
    await mockSupabase(page);
    await page.goto('./');
    await page.getByLabel('Email').fill(TEST_EMAIL);
    await page.getByLabel('Password').fill('wrong');
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page.getByRole('alert')).toHaveText('That email and password don’t match.');
  });

  test('logging in opens the app, survives a reload, and logging out returns to login', async ({ page }) => {
    await mockSupabase(page);
    await page.goto('./');
    await page.getByLabel('Email').fill(TEST_EMAIL);
    await page.getByLabel('Password').fill(TEST_PASSWORD);
    await page.getByRole('button', { name: 'Log in' }).click();
    const nav = page.getByRole('navigation', { name: 'Main' });
    await expect(nav).toBeVisible();
    await expect(page.getByRole('button', { name: 'Log in' })).toHaveCount(0);

    await page.reload();
    await expect(nav).toBeVisible();
    await expect(page.getByRole('button', { name: 'Log in' })).toHaveCount(0);

    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Settings' }).click();
    await expect(page.getByText(TEST_EMAIL)).toBeVisible();
    await page.getByRole('button', { name: 'Log out' }).click();
    await expect(page.getByRole('button', { name: 'Log in' })).toBeVisible();
  });

  test('a network failure shows a friendly message', async ({ page }) => {
    await mockSupabase(page);
    await page.route('**/auth/v1/token**', (route) => route.abort('internetdisconnected'));
    await page.goto('./');
    await page.getByLabel('Email').fill(TEST_EMAIL);
    await page.getByLabel('Password').fill(TEST_PASSWORD);
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page.getByRole('alert')).toHaveText('Can’t reach the server. Check your connection and try again.', {
      timeout: 20_000,
    });
  });

  test('login inputs are at least 16px so Safari does not zoom', async ({ page }) => {
    await mockSupabase(page);
    await page.goto('./');
    // Wait for the login form: the session check renders it a moment after load.
    await expect(page.getByLabel('Password')).toBeVisible();
    const sizes = await page
      .locator('input')
      .evaluateAll((els) => els.map((el) => parseFloat(getComputedStyle(el).fontSize)));
    expect(sizes.length).toBeGreaterThan(0);
    for (const s of sizes) expect(s).toBeGreaterThanOrEqual(16);
  });
});

test.describe('signed in', () => {
  test.beforeEach(async ({ page }) => {
    await signedIn(page);
  });

  test('settings shows who is logged in', async ({ page }) => {
    await page.goto('./#/settings');
    await expect(page.getByText(TEST_EMAIL)).toBeVisible();
  });
});
