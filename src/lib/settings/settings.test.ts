import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  DEFAULT_SETTINGS,
  __resetSettingsForTests,
  fromRow,
  getSettings,
  getVoicePreferences,
  loadSettingsFromServer,
  pushSettings,
  startSettingsSync,
  subscribeSettings,
  toRow,
  updateSettings,
} from './index.ts';

// ── fakes ────────────────────────────────────────────────────────────────────

class MemoryStorage {
  data = new Map<string, string>();
  getItem(k: string) {
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.data.set(k, v);
  }
  removeItem(k: string) {
    this.data.delete(k);
  }
}

type Row = Record<string, unknown>;

class FakeClient {
  row: Row | null = null;
  session: { user: { id: string } } | null = { user: { id: 'user-1' } };
  failUpsert = 0;
  upserts: { row: Row; options: unknown }[] = [];
  selects = 0;
  authCb: ((event: string) => void) | null = null;

  auth = {
    getSession: async () => ({ data: { session: this.session }, error: null }),
    onAuthStateChange: (cb: (event: string) => void) => {
      this.authCb = cb;
      return { data: { subscription: { unsubscribe: () => (this.authCb = null) } } };
    },
  };

  from(table: string) {
    expect(table).toBe('settings');
    return {
      select: () => ({
        maybeSingle: async () => {
          this.selects++;
          return { data: this.row ? structuredClone(this.row) : null, error: null, status: 200 };
        },
      }),
      upsert: async (row: Row, options: unknown) => {
        if (this.failUpsert > 0) {
          this.failUpsert--;
          return { data: null, error: { message: 'Failed to fetch' }, status: 0 };
        }
        this.upserts.push({ row: structuredClone(row), options });
        this.row = { ...this.row, ...structuredClone(row) };
        return { data: null, error: null, status: 201 };
      },
    };
  }
}

let store: MemoryStorage;
let fake: FakeClient;

function reset(client: FakeClient | null = fake) {
  __resetSettingsForTests(client as unknown as SupabaseClient | null);
}

beforeEach(() => {
  store = new MemoryStorage();
  vi.stubGlobal('localStorage', store);
  fake = new FakeClient();
  reset();
});

afterEach(() => {
  __resetSettingsForTests(null);
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const serverRow = {
  gemini_api_key: 'server-key',
  speech_model: 'gemini-2.5-pro',
  pc_keyboard: false,
  new_word_target: 2,
  prefs: { voiceName: 'Yuna (Premium)', speechRate: 0.8, physicalKeyMapping: false, theme: 'dark' },
};

// ── tests ────────────────────────────────────────────────────────────────────

describe('defaults and local cache', () => {
  it('starts with the defaults', () => {
    expect(getSettings()).toEqual(DEFAULT_SETTINGS);
    expect(getSettings().speechRate).toBe(0.9);
    expect(getSettings().speechModel).toBe('gemini-2.5-flash');
  });

  it('saves to localStorage at once and reloads from it', () => {
    updateSettings({ speechRate: 1.1, pcKeyboard: false });
    expect(getSettings().speechRate).toBe(1.1);
    expect(store.getItem('kdf-settings')).toContain('"speechRate":1.1');
    reset();
    expect(getSettings()).toMatchObject({ speechRate: 1.1, pcKeyboard: false });
  });

  it('clamps and cleans values', () => {
    updateSettings({ speechRate: 3, newWordTarget: 9, speechModel: '  ', voiceName: '' });
    expect(getSettings()).toMatchObject({
      speechRate: 1.2,
      newWordTarget: null,
      speechModel: 'gemini-2.5-flash',
      voiceName: null,
    });
    updateSettings({ speechRate: 0.1 });
    expect(getSettings().speechRate).toBe(0.6);
  });

  it('survives broken or unavailable storage', () => {
    store.setItem('kdf-settings', '{not json');
    reset();
    expect(getSettings()).toEqual(DEFAULT_SETTINGS);
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    });
    reset();
    expect(() => updateSettings({ speechRate: 1 })).not.toThrow();
    expect(getSettings().speechRate).toBe(1);
  });

  it('notifies subscribers only on real changes', () => {
    const l = vi.fn();
    subscribeSettings(l);
    updateSettings({ pcKeyboard: false });
    updateSettings({ pcKeyboard: false });
    expect(l).toHaveBeenCalledTimes(1);
  });
});

describe('row mapping', () => {
  it('maps columns and prefs both ways, keeping unknown prefs', () => {
    const c = fromRow(serverRow);
    expect(c.settings).toEqual({
      voiceName: 'Yuna (Premium)',
      speechRate: 0.8,
      pcKeyboard: false,
      physicalKeyMapping: false,
      geminiApiKey: 'server-key',
      speechModel: 'gemini-2.5-pro',
      newWordTarget: 2,
      soundEffects: true,
    });
    expect(c.otherPrefs).toEqual({ theme: 'dark' });
    expect(toRow(c)).toEqual({
      gemini_api_key: 'server-key',
      speech_model: 'gemini-2.5-pro',
      pc_keyboard: false,
      new_word_target: 2,
      prefs: {
        theme: 'dark',
        voiceName: 'Yuna (Premium)',
        voiceHistory: ['Yuna (Premium)'],
        speechRate: 0.8,
        physicalKeyMapping: false,
        soundEffects: true,
      },
    });
  });

  it('keeps soundEffects in prefs (default on, off when the row says so)', () => {
    expect(DEFAULT_SETTINGS.soundEffects).toBe(true);
    const off = fromRow({ prefs: { soundEffects: false } });
    expect(off.settings.soundEffects).toBe(false);
    expect(off.otherPrefs).toEqual({});
    expect(toRow(off).prefs.soundEffects).toBe(false);
    expect(fromRow({ prefs: { soundEffects: 'yes' } }).settings.soundEffects).toBe(true);
  });

  it('saves a soundEffects change locally', () => {
    updateSettings({ soundEffects: false });
    expect(getSettings().soundEffects).toBe(false);
    expect(JSON.parse(store.getItem('kdf-settings') ?? '{}').settings.soundEffects).toBe(false);
  });

  it('treats an empty row as defaults', () => {
    expect(fromRow({ prefs: {} }).settings).toEqual(DEFAULT_SETTINGS);
  });
});

describe('Supabase sync', () => {
  it('server wins over the cache on first load', async () => {
    store.setItem(
      'kdf-settings',
      JSON.stringify({ settings: { ...DEFAULT_SETTINGS, speechRate: 1.2 }, voiceHistory: [], otherPrefs: {}, dirty: false }),
    );
    reset();
    fake.row = structuredClone(serverRow);
    expect(await loadSettingsFromServer()).toBe('loaded');
    expect(getSettings().speechRate).toBe(0.8);
    expect(getSettings().geminiApiKey).toBe('server-key');
    expect(fake.upserts).toHaveLength(0);
  });

  it('creates the row when there is none', async () => {
    updateSettings({ newWordTarget: 1 });
    reset(); // simulate a restart: the change is still marked unpushed
    fake.row = null;
    // A dirty cache is pushed rather than overwritten.
    expect(await loadSettingsFromServer()).toBe('pushed');
    expect(fake.upserts[0]?.row).toMatchObject({ user_id: 'user-1', new_word_target: 1 });
    expect(fake.upserts[0]?.options).toEqual({ onConflict: 'user_id' });
  });

  it('upserts a missing row from the current settings', async () => {
    fake.row = null;
    expect(await loadSettingsFromServer()).toBe('pushed');
    expect(fake.upserts[0]?.row).toMatchObject({ speech_model: 'gemini-2.5-flash', pc_keyboard: true });
  });

  it('skips when signed out or not configured', async () => {
    fake.session = null;
    expect(await loadSettingsFromServer()).toBe('skipped');
    reset(null);
    expect(await loadSettingsFromServer()).toBe('skipped');
  });

  it('debounces pushes and sends prefs as one jsonb object, keeping unknown keys', async () => {
    vi.useFakeTimers();
    fake.row = structuredClone(serverRow);
    await loadSettingsFromServer();
    updateSettings({ speechRate: 1 });
    updateSettings({ speechRate: 1.05 });
    updateSettings({ physicalKeyMapping: true });
    expect(fake.upserts).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(700);
    expect(fake.upserts).toHaveLength(1);
    expect(fake.upserts[0]?.row.prefs).toEqual({
      theme: 'dark',
      voiceName: 'Yuna (Premium)',
      voiceHistory: ['Yuna (Premium)'],
      speechRate: 1.05,
      physicalKeyMapping: true,
      soundEffects: true,
    });
  });

  it('keeps a failed change and retries it', async () => {
    fake.failUpsert = 1;
    updateSettings({ geminiApiKey: 'my-key' });
    expect(await pushSettings()).toBe(false);
    expect(fake.upserts).toHaveLength(0);
    expect(await pushSettings()).toBe(true);
    expect(fake.upserts[0]?.row.gemini_api_key).toBe('my-key');
    // Nothing left to push.
    expect(await pushSettings()).toBe(true);
    expect(fake.upserts).toHaveLength(1);
  });

  it('reloads on sign-in and forgets the Gemini key on sign-out', async () => {
    vi.useFakeTimers();
    fake.row = structuredClone(serverRow);
    startSettingsSync();
    await vi.advanceTimersByTimeAsync(0);
    expect(getSettings().geminiApiKey).toBe('server-key');
    fake.authCb?.('SIGNED_OUT');
    expect(getSettings().geminiApiKey).toBeNull();
    fake.row = { ...structuredClone(serverRow), speech_model: 'gemini-x' };
    fake.authCb?.('SIGNED_IN');
    await vi.advanceTimersByTimeAsync(10);
    expect(getSettings()).toMatchObject({ geminiApiKey: 'server-key', speechModel: 'gemini-x' });
    // Forgetting the key on sign-out is local only: nothing was pushed.
    expect(fake.upserts).toHaveLength(0);
  });
});

describe('voice preferences across devices', () => {
  it('keeps recent picks so each device can use one it has', () => {
    updateSettings({ voiceName: 'Yuna (Premium)' });
    updateSettings({ voiceName: 'Microsoft SunHi Online (Natural) - Korean (Korea)' });
    expect(getVoicePreferences()).toEqual(['Microsoft SunHi Online (Natural) - Korean (Korea)', 'Yuna (Premium)']);
    updateSettings({ voiceName: 'Yuna (Premium)' });
    expect(getVoicePreferences()).toEqual(['Yuna (Premium)', 'Microsoft SunHi Online (Natural) - Korean (Korea)']);
  });

  it('Automatic clears the picks', () => {
    updateSettings({ voiceName: 'Yuna (Premium)' });
    updateSettings({ voiceName: null });
    expect(getVoicePreferences()).toEqual([]);
  });
});
