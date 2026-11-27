import { defineConfig, devices } from '@playwright/test';

const PORT = 4174; // separate from `npm run preview` (4173) so tests never hit a stale build

// UI tests run against the production build (vite preview), on:
// - WebKit with an iPhone profile (touch, small screen), like Safari on iPhone
// - Chromium on a desktop (mouse, no touch), like the PC
export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  // One retry everywhere: headless WebKit on Windows sometimes stalls its frame
  // clock under full parallel load, so an "element is stable" wait never ends.
  // A test that needs the retry is still reported as "flaky", not hidden.
  retries: 1,
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    baseURL: `http://localhost:${PORT}/`,
    // A click caught in a WebKit frame stall (see retries) fails after 20 s
    // and is retried, instead of using up the whole test timeout.
    actionTimeout: 20_000,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'iphone-webkit',
      // The frame stalls only showed up with 6–8 WebKit pages at once on a
      // 4-core PC, so at most 2 WebKit workers run (Chromium keeps the rest).
      workers: 2,
      use: { ...devices['iPhone 12'], locale: 'en-GB' },
    },
    {
      name: 'desktop-chromium',
      use: { ...devices['Desktop Chrome'], locale: 'en-GB' },
    },
  ],
  webServer: {
    command: `npm run build && npx vite preview --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}/`,
    reuseExistingServer: false,
    // A fake Supabase that tests mock with page.route (see tests/e2e/fixtures.ts).
    // Real env vars take priority over .env.local in Vite, so this never hits the real project.
    env: {
      VITE_SUPABASE_URL: 'http://127.0.0.1:54321',
      VITE_SUPABASE_ANON_KEY: 'test-anon-key',
    },
    timeout: 120_000,
  },
});
