// App settings (PLAN §8, §16): one row per learner in Supabase `settings`,
// cached in localStorage so getSettings() is synchronous (speak() needs it).
//
// - Every change is written to the cache at once and pushed to Supabase after a
//   short debounce (the speed slider fires many changes).
// - On the first load while signed in, the server row wins over the cache,
//   unless this device has a change it couldn't push yet; then the local
//   change is pushed instead.
// - Column mapping: gemini_api_key, speech_model, pc_keyboard, new_word_target
//   are columns; voiceName, speechRate, physicalKeyMapping, soundEffects live in
//   prefs (jsonb).
//   Unknown prefs keys written by anything else are kept untouched.

import { useSyncExternalStore } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { supabase } from '../supabase.ts';

// Per-device pauses for speaking/listening exercises (PLAN §17). Not synced.
export * from './pauses.ts';

export interface AppSettings {
  /** Chosen Korean voice name; null = pick the best one automatically. */
  voiceName: string | null;
  /** Korean speech rate, 0.6–1.2. 0.9 is the lesson default. */
  speechRate: number;
  /** Show the on-screen Korean keyboard on PC (mouse, no touch). */
  pcKeyboard: boolean;
  /** Map the physical keyboard to 2-beolsik Hangul in Korean fields. */
  physicalKeyMapping: boolean;
  /** Free Gemini key, used only as the speech-recognition fallback. */
  geminiApiKey: string | null;
  speechModel: string;
  /** New words per lesson; null = Auto (the generator decides). */
  newWordTarget: number | null;
  /** Short synthesised sound effects (PLAN §17). On by default. */
  soundEffects: boolean;
}

/** PLAN §18: gemini-2.5-flash retires on 1 Dec 2026. Keep in step with gemini.ts DEFAULT_GEMINI_MODEL. */
export const DEFAULT_SPEECH_MODEL = 'gemini-3.5-flash-lite';
/** Old defaults: a saved one (local cache or synced row) moves to DEFAULT_SPEECH_MODEL silently. */
export const LEGACY_DEFAULT_MODELS: readonly string[] = Object.freeze(['gemini-2.5-flash']);
/** Offered in the Settings model field (a datalist; any other name can still be typed). */
export const SPEECH_MODEL_SUGGESTIONS: readonly string[] = Object.freeze([
  'gemini-3.5-flash-lite',
  'gemini-3.5-transcribe',
  'gemini-3.1-flash-lite',
  'gemini-3.6-flash',
]);
export const MIN_SPEECH_RATE = 0.6;
export const MAX_SPEECH_RATE = 1.2;
export const DEFAULT_SPEECH_RATE = 0.9;
const MAX_NEW_WORD_TARGET = 5; // DB check constraint: 0..5
const MAX_VOICE_HISTORY = 6;

export const DEFAULT_SETTINGS: Readonly<AppSettings> = Object.freeze({
  voiceName: null,
  speechRate: DEFAULT_SPEECH_RATE,
  pcKeyboard: true,
  physicalKeyMapping: true,
  geminiApiKey: null,
  speechModel: DEFAULT_SPEECH_MODEL,
  newWordTarget: null,
  soundEffects: true,
});

const CACHE_KEY = 'kdf-settings';
const PUSH_DELAY_MS = 600;

interface CacheShape {
  settings: AppSettings;
  /**
   * Voices picked on any device, newest first. The iPhone and the PC have
   * different voices, so speak() uses the first one available here instead of
   * the two devices overwriting each other's choice.
   */
  voiceHistory: string[];
  /** prefs keys this module doesn't own, kept so an upsert doesn't erase them. */
  otherPrefs: Record<string, unknown>;
  /** A local change that hasn't reached Supabase yet. */
  dirty: boolean;
}

// ── normalising ──────────────────────────────────────────────────────────────

function clampRate(n: unknown): number {
  const v = typeof n === 'number' && Number.isFinite(n) ? n : DEFAULT_SPEECH_RATE;
  return Math.round(Math.min(MAX_SPEECH_RATE, Math.max(MIN_SPEECH_RATE, v)) * 100) / 100;
}

function cleanTarget(n: unknown): number | null {
  if (typeof n !== 'number' || !Number.isInteger(n)) return null;
  return n >= 0 && n <= MAX_NEW_WORD_TARGET ? n : null;
}

function cleanString(s: unknown): string | null {
  if (typeof s !== 'string') return null;
  const t = s.trim();
  return t === '' ? null : t;
}

/** True for Gemini 2.5 Flash / Pro, which Google retires on 1 Dec 2026. */
export function isRetiringModel(model: string): boolean {
  return /^gemini-2\.5-(flash|pro)$/.test(model.trim());
}

/** Blank → the default; an old default → the new default; otherwise the trimmed name. */
export function normalizeSpeechModel(model: unknown): string {
  const m = cleanString(model);
  if (!m || LEGACY_DEFAULT_MODELS.includes(m)) return DEFAULT_SPEECH_MODEL;
  return m;
}

export function normalizeSettings(raw: Partial<Record<keyof AppSettings, unknown>>): AppSettings {
  return {
    voiceName: cleanString(raw.voiceName),
    speechRate: clampRate(raw.speechRate),
    pcKeyboard: typeof raw.pcKeyboard === 'boolean' ? raw.pcKeyboard : DEFAULT_SETTINGS.pcKeyboard,
    physicalKeyMapping:
      typeof raw.physicalKeyMapping === 'boolean' ? raw.physicalKeyMapping : DEFAULT_SETTINGS.physicalKeyMapping,
    geminiApiKey: cleanString(raw.geminiApiKey),
    speechModel: normalizeSpeechModel(raw.speechModel),
    newWordTarget: cleanTarget(raw.newWordTarget),
    soundEffects: typeof raw.soundEffects === 'boolean' ? raw.soundEffects : DEFAULT_SETTINGS.soundEffects,
  };
}

function cleanHistory(h: unknown): string[] {
  if (!Array.isArray(h)) return [];
  const out: string[] = [];
  for (const v of h) {
    const s = cleanString(v);
    if (s && !out.includes(s)) out.push(s);
  }
  return out.slice(0, MAX_VOICE_HISTORY);
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

// ── server row mapping ───────────────────────────────────────────────────────

export interface SettingsRow {
  gemini_api_key: string | null;
  speech_model: string;
  pc_keyboard: boolean;
  new_word_target: number | null;
  prefs: Record<string, unknown>;
}

const OWN_PREFS = ['voiceName', 'voiceHistory', 'speechRate', 'physicalKeyMapping', 'soundEffects'] as const;

export function toRow(c: Pick<CacheShape, 'settings' | 'voiceHistory' | 'otherPrefs'>): SettingsRow {
  const s = c.settings;
  return {
    gemini_api_key: s.geminiApiKey,
    speech_model: s.speechModel,
    pc_keyboard: s.pcKeyboard,
    new_word_target: s.newWordTarget,
    prefs: {
      ...c.otherPrefs,
      voiceName: s.voiceName,
      voiceHistory: c.voiceHistory,
      speechRate: s.speechRate,
      physicalKeyMapping: s.physicalKeyMapping,
      soundEffects: s.soundEffects,
    },
  };
}

export function fromRow(row: Partial<Record<keyof SettingsRow, unknown>>): Omit<CacheShape, 'dirty'> {
  const prefs = isRecord(row.prefs) ? row.prefs : {};
  const otherPrefs: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(prefs)) {
    if (!(OWN_PREFS as readonly string[]).includes(k)) otherPrefs[k] = v;
  }
  const settings = normalizeSettings({
    voiceName: prefs.voiceName,
    speechRate: prefs.speechRate,
    physicalKeyMapping: prefs.physicalKeyMapping,
    soundEffects: prefs.soundEffects,
    geminiApiKey: row.gemini_api_key,
    speechModel: row.speech_model,
    pcKeyboard: row.pc_keyboard,
    newWordTarget: row.new_word_target,
  });
  const voiceHistory = cleanHistory(prefs.voiceHistory);
  if (settings.voiceName && !voiceHistory.includes(settings.voiceName)) voiceHistory.unshift(settings.voiceName);
  return { settings, voiceHistory: voiceHistory.slice(0, MAX_VOICE_HISTORY), otherPrefs };
}

// ── local cache ──────────────────────────────────────────────────────────────

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function readCache(): CacheShape {
  const empty: CacheShape = { settings: { ...DEFAULT_SETTINGS }, voiceHistory: [], otherPrefs: {}, dirty: false };
  try {
    const raw = storage()?.getItem(CACHE_KEY);
    if (!raw) return empty;
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return empty;
    const rawSettings = isRecord(parsed.settings) ? parsed.settings : {};
    const settings = normalizeSettings(rawSettings);
    const cache: CacheShape = {
      settings,
      voiceHistory: cleanHistory(parsed.voiceHistory),
      otherPrefs: isRecord(parsed.otherPrefs) ? parsed.otherPrefs : {},
      dirty: parsed.dirty === true,
    };
    // An old default model in the cache: store the new one now. The server row
    // is moved over by loadSettingsFromServer (and by migration 0005).
    if (isLegacyModel(rawSettings.speechModel)) writeCache(cache);
    return cache;
  } catch {
    return empty;
  }
}

function isLegacyModel(model: unknown): boolean {
  const m = cleanString(model);
  return m !== null && LEGACY_DEFAULT_MODELS.includes(m);
}

function writeCache(c: CacheShape): void {
  try {
    storage()?.setItem(CACHE_KEY, JSON.stringify(c));
  } catch {
    // Private mode / quota: settings still work for this session.
  }
}

// ── store ────────────────────────────────────────────────────────────────────

let state: CacheShape = readCache();
const listeners = new Set<() => void>();

function commit(next: CacheShape): void {
  state = next;
  writeCache(state);
  for (const l of listeners) l();
}

/** Current settings, synchronously, from the local cache. */
export function getSettings(): AppSettings {
  return state.settings;
}

/**
 * Voices to try, in order: the chosen one, then ones picked on other devices.
 * Empty = automatic.
 */
export function getVoicePreferences(): string[] {
  const { voiceName } = state.settings;
  if (!voiceName) return [];
  return [voiceName, ...state.voiceHistory.filter((v) => v !== voiceName)];
}

/** Listen for any settings change. Returns an unsubscribe function. */
export function subscribeSettings(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Change settings: saved locally at once, pushed to Supabase shortly after. */
export function updateSettings(patch: Partial<AppSettings>): void {
  const settings = normalizeSettings({ ...state.settings, ...patch });
  let voiceHistory = state.voiceHistory;
  if ('voiceName' in patch) {
    // Picking "Automatic" clears the history too, so no device keeps an old pick.
    voiceHistory = settings.voiceName
      ? [settings.voiceName, ...voiceHistory.filter((v) => v !== settings.voiceName)].slice(0, MAX_VOICE_HISTORY)
      : [];
  }
  const changed =
    JSON.stringify(settings) !== JSON.stringify(state.settings) ||
    JSON.stringify(voiceHistory) !== JSON.stringify(state.voiceHistory);
  if (!changed) return;
  commit({ ...state, settings, voiceHistory, dirty: true });
  schedulePush();
}

/** React hook: the settings plus an update function. */
export function useSettings(): { settings: AppSettings; update(patch: Partial<AppSettings>): void } {
  const settings = useSyncExternalStore(subscribeWithAutoStart, getSettings, getSettings);
  return { settings, update: updateSettings };
}

function subscribeWithAutoStart(listener: () => void): () => void {
  startSettingsSync();
  return subscribeSettings(listener);
}

// ── Supabase sync ────────────────────────────────────────────────────────────

let clientOverride: { client: SupabaseClient | null } | null = null;
function client(): SupabaseClient | null {
  return clientOverride ? clientOverride.client : supabase;
}

let pushTimer: ReturnType<typeof setTimeout> | null = null;
let pushing: Promise<boolean> | null = null;
let started = false;
let stopFns: (() => void)[] = [];

async function sessionUserId(c: SupabaseClient): Promise<string | null> {
  try {
    const { data } = await c.auth.getSession();
    return data.session?.user.id ?? null;
  } catch {
    return null;
  }
}

function schedulePush(): void {
  if (pushTimer) clearTimeout(pushTimer);
  pushTimer = setTimeout(() => {
    pushTimer = null;
    void pushSettings();
  }, PUSH_DELAY_MS);
}

/**
 * Upsert this learner's settings row. Resolves true when the server has the
 * current settings (or there is nothing to push), false when it must retry.
 */
export async function pushSettings(): Promise<boolean> {
  if (pushTimer) {
    clearTimeout(pushTimer);
    pushTimer = null;
  }
  if (pushing) await pushing;
  if (!state.dirty) return true;
  const c = client();
  if (!c) return false;
  pushing = (async () => {
    const userId = await sessionUserId(c);
    if (!userId) return false;
    const sent = state;
    try {
      // user_id defaults to auth.uid(); sending it too makes the conflict target explicit.
      const { error } = await c.from('settings').upsert({ user_id: userId, ...toRow(sent) }, { onConflict: 'user_id' });
      if (error) return false;
    } catch {
      return false;
    }
    // Only clear dirty if nothing changed while the request was in flight.
    if (state === sent) commit({ ...state, dirty: false });
    return true;
  })();
  try {
    return await pushing;
  } finally {
    pushing = null;
  }
}

/**
 * Load the settings row while signed in. The server wins over the cache,
 * except when this device has an unpushed change; that change is pushed.
 * A missing row is created from the current settings.
 */
export async function loadSettingsFromServer(): Promise<'loaded' | 'pushed' | 'skipped' | 'failed'> {
  const c = client();
  if (!c) return 'skipped';
  if (!(await sessionUserId(c))) return 'skipped';
  if (state.dirty) return (await pushSettings()) ? 'pushed' : 'failed';
  try {
    const { data, error } = await c
      .from('settings')
      .select('gemini_api_key, speech_model, pc_keyboard, new_word_target, prefs')
      .maybeSingle();
    if (error) return 'failed';
    if (!data) {
      commit({ ...state, dirty: true });
      return (await pushSettings()) ? 'pushed' : 'failed';
    }
    if (state.dirty) return (await pushSettings()) ? 'pushed' : 'failed'; // edited while loading
    const raw = data as Partial<Record<keyof SettingsRow, unknown>>;
    const server = fromRow(raw);
    if (isLegacyModel(raw.speech_model)) {
      // The row still has the old default model: keep the server's other
      // settings and push the new model back, so the other device moves too.
      commit({ ...server, dirty: true });
      return (await pushSettings()) ? 'pushed' : 'failed';
    }
    commit({ ...server, dirty: false });
    return 'loaded';
  } catch {
    return 'failed';
  }
}

/**
 * Start syncing: load now, reload on sign-in, retry unpushed changes when
 * back online, and drop the Gemini key from this device on sign-out.
 * Safe to call more than once. useSettings() calls it automatically.
 */
export function startSettingsSync(): () => void {
  if (started) return stopSettingsSync;
  started = true;
  void loadSettingsFromServer();

  const c = client();
  if (c) {
    const { data } = c.auth.onAuthStateChange((event) => {
      // Don't call Supabase inside this callback (supabase-js can deadlock); defer.
      if (event === 'SIGNED_IN') setTimeout(() => void loadSettingsFromServer(), 0);
      if (event === 'SIGNED_OUT' && state.settings.geminiApiKey) {
        commit({ ...state, settings: { ...state.settings, geminiApiKey: null }, dirty: false });
      }
    });
    stopFns.push(() => data.subscription.unsubscribe());
  }

  if (typeof window !== 'undefined') {
    const onOnline = () => {
      if (state.dirty) void pushSettings();
    };
    window.addEventListener('online', onOnline);
    stopFns.push(() => window.removeEventListener('online', onOnline));
  }
  return stopSettingsSync;
}

function stopSettingsSync(): void {
  for (const f of stopFns) f();
  stopFns = [];
  started = false;
}

/** Tests only: swap the Supabase client (undefined restores the real one) and reset state. */
export function __resetSettingsForTests(c?: SupabaseClient | null): void {
  stopSettingsSync();
  if (pushTimer) clearTimeout(pushTimer);
  pushTimer = null;
  pushing = null;
  clientOverride = c === undefined ? null : { client: c };
  state = readCache();
  listeners.clear();
}
