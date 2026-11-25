import type { Page } from '@playwright/test';

/** The test build points at this fake Supabase URL (see playwright.config.ts). Nothing listens there; tests mock it. */
export const FAKE_SUPABASE_URL = 'http://127.0.0.1:54321';
export const TEST_EMAIL = 'learner@example.com';
export const TEST_PASSWORD = 'correct-horse';

const USER = {
  id: '00000000-0000-4000-8000-000000000001',
  aud: 'authenticated',
  role: 'authenticated',
  email: TEST_EMAIL,
  email_confirmed_at: '2026-01-01T00:00:00Z',
  app_metadata: { provider: 'email', providers: ['email'] },
  user_metadata: {},
  created_at: '2026-01-01T00:00:00Z',
};

function b64url(obj: object): string {
  return Buffer.from(JSON.stringify(obj)).toString('base64url');
}

function fakeSession() {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const token = `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url({ sub: USER.id, role: 'authenticated', exp })}.sig`;
  return {
    access_token: token,
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: exp,
    refresh_token: 'fake-refresh-token',
    user: USER,
  };
}

/** Mocks the Supabase API: password login (accepts only TEST_EMAIL/TEST_PASSWORD), logout, and empty data. */
export async function mockSupabase(page: Page) {
  await page.route(`${FAKE_SUPABASE_URL}/**`, async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.pathname === '/auth/v1/token' && url.searchParams.get('grant_type') === 'password') {
      const body = req.postDataJSON() as { email?: string; password?: string };
      if (body.email === TEST_EMAIL && body.password === TEST_PASSWORD) {
        return route.fulfill({ json: fakeSession() });
      }
      return route.fulfill({
        status: 400,
        json: { code: 400, error_code: 'invalid_credentials', msg: 'Invalid login credentials' },
      });
    }
    if (url.pathname === '/auth/v1/logout') return route.fulfill({ status: 204, body: '' });
    if (url.pathname === '/auth/v1/user') return route.fulfill({ json: USER });
    if (url.pathname.startsWith('/rest/v1/')) return route.fulfill({ json: [] });
    return route.fulfill({ status: 404, json: { message: 'not mocked' } });
  });
}

/** Every write the app sent to the mocked Supabase REST API, by table. */
export interface SupabaseWrites {
  /** POST bodies (one entry per row), keyed by table name, e.g. 'attempts', 'item_progress', 'feedback_notes'. */
  posts: Record<string, Record<string, unknown>[]>;
  /** PATCH bodies, keyed by table name. */
  patches: Record<string, Record<string, unknown>[]>;
  /**
   * DELETE filters (the query string as an object, e.g. { id: 'eq.<uuid>' } or
   * { item_type: 'eq.word', item_id: 'eq.w0047' }), keyed by table name.
   */
  deleted: Record<string, Record<string, string>[]>;
  /** Rows POSTed to one table (empty if none). */
  rows(table: string): Record<string, unknown>[];
  /** DELETE filters sent for one table (empty if none). */
  deletes(table: string): Record<string, string>[];
}

/**
 * Records POSTs, PATCHes and DELETEs to /rest/v1/* (attempts, item_progress, feedback_notes,
 * my_words, settings, …) and answers like PostgREST. Call after signedIn()/mockSupabase() so this route wins for /rest/v1/.
 */
export async function recordSupabaseWrites(page: Page): Promise<SupabaseWrites> {
  const writes: SupabaseWrites = {
    posts: {},
    patches: {},
    deleted: {},
    rows(table) {
      return this.posts[table] ?? [];
    },
    deletes(table) {
      return this.deleted[table] ?? [];
    },
  };
  await page.route(`${FAKE_SUPABASE_URL}/rest/v1/**`, async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const table = url.pathname.replace('/rest/v1/', '');
    const method = req.method();
    if (method === 'DELETE') {
      const filter: Record<string, string> = {};
      for (const [k, v] of url.searchParams) if (k !== 'select') filter[k] = v;
      (writes.deleted[table] ??= []).push(filter);
      return route.fulfill({ status: 204, body: '' });
    }
    if (method === 'POST' || method === 'PATCH') {
      let body: unknown;
      try {
        body = req.postDataJSON();
      } catch {
        body = null;
      }
      const rows = (Array.isArray(body) ? body : body ? [body] : []) as Record<string, unknown>[];
      const store = method === 'POST' ? writes.posts : writes.patches;
      (store[table] ??= []).push(...rows);
      return route.fulfill(method === 'POST' ? { status: 201, body: '' } : { status: 204, body: '' });
    }
    return route.fulfill({ json: [] });
  });
  return writes;
}

/** Starts the page already logged in (a stored session), like a returning user. */
export async function signedIn(page: Page) {
  await mockSupabase(page);
  const session = fakeSession();
  await page.addInitScript((s) => {
    if (!sessionStorage.getItem('kdf-test-seeded')) {
      localStorage.setItem('kdf-auth', JSON.stringify(s));
      sessionStorage.setItem('kdf-test-seeded', '1');
    }
  }, session);
}
