// "Can't speak now" / "Can't listen now" (PLAN §17): pause speaking or
// listening exercises for a while on THIS device only (localStorage, never
// synced; the iPhone on the train and the PC at home are different places).
//
// - pauseKind('speaking') pauses for 60 minutes; resumeKind() ends it early.
// - A pause ends by itself: isPaused()/pausedUntil() ignore an expired pause,
//   and subscribers (usePauses) are told when it expires, so the UI updates.
// - Every component using usePauses() re-renders on any change, also when
//   another tab changes the pause (the storage event).

import { useSyncExternalStore } from 'react';

export type PauseKind = 'speaking' | 'listening';

export const PAUSE_KINDS: readonly PauseKind[] = ['speaking', 'listening'];
export const DEFAULT_PAUSE_MINUTES = 60;

const STORAGE_KEY = 'kdf-pauses';
/** setTimeout can't wait longer than this (about 24.8 days). */
const MAX_TIMEOUT_MS = 2_147_483_647;

/** Epoch ms each kind is paused until; null = not paused. */
type PauseState = Record<PauseKind, number | null>;

export interface PausesSnapshot {
  speaking: Date | null;
  listening: Date | null;
}

// ── storage ──────────────────────────────────────────────────────────────────

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function cleanUntil(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null;
}

function readStorage(): PauseState {
  const empty: PauseState = { speaking: null, listening: null };
  try {
    const raw = storage()?.getItem(STORAGE_KEY);
    if (!raw) return empty;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return empty;
    const p = parsed as Record<string, unknown>;
    return { speaking: cleanUntil(p.speaking), listening: cleanUntil(p.listening) };
  } catch {
    return empty;
  }
}

function writeStorage(s: PauseState): void {
  try {
    const st = storage();
    if (!st) return;
    if (s.speaking === null && s.listening === null) st.removeItem(STORAGE_KEY);
    else st.setItem(STORAGE_KEY, JSON.stringify(s));
  } catch {
    // Private mode / quota: the pause still works until the page reloads.
  }
}

// ── store ────────────────────────────────────────────────────────────────────

let state: PauseState = readStorage();
const listeners = new Set<() => void>();
let expiryTimer: ReturnType<typeof setTimeout> | null = null;
let snapshot: PausesSnapshot = { speaking: null, listening: null };
let snapshotKey = '';

/** The pause end for a kind if it is still in the future at `now`. */
function activeUntil(kind: PauseKind, now: number): number | null {
  const until = state[kind];
  return until !== null && until > now ? until : null;
}

function emit(): void {
  scheduleExpiry();
  for (const l of [...listeners]) l();
}

function commit(next: PauseState): void {
  state = next;
  writeStorage(state);
  emit();
}

/** Wake subscribers when the next pause runs out, so the UI drops it. */
function scheduleExpiry(): void {
  if (expiryTimer) {
    clearTimeout(expiryTimer);
    expiryTimer = null;
  }
  if (listeners.size === 0) return;
  const now = Date.now();
  const ends = PAUSE_KINDS.map((k) => activeUntil(k, now)).filter((v): v is number => v !== null);
  if (ends.length === 0) return;
  const delay = Math.min(MAX_TIMEOUT_MS, Math.max(0, Math.min(...ends) - now) + 1);
  expiryTimer = setTimeout(() => {
    expiryTimer = null;
    // Drop expired pauses from storage too.
    const t = Date.now();
    const next: PauseState = { speaking: activeUntil('speaking', t), listening: activeUntil('listening', t) };
    if (next.speaking !== state.speaking || next.listening !== state.listening) commit(next);
    else emit();
  }, delay);
}

function onStorage(e: StorageEvent): void {
  if (e.key !== null && e.key !== STORAGE_KEY) return;
  state = readStorage();
  emit();
}

// ── public API ───────────────────────────────────────────────────────────────

/** Pause a kind of exercise on this device for `minutes` (default 60). */
export function pauseKind(kind: PauseKind, minutes = DEFAULT_PAUSE_MINUTES): void {
  const ms = Number.isFinite(minutes) && minutes > 0 ? minutes * 60_000 : DEFAULT_PAUSE_MINUTES * 60_000;
  commit({ ...state, [kind]: Date.now() + ms });
}

/** End a pause now. */
export function resumeKind(kind: PauseKind): void {
  if (state[kind] === null) return;
  commit({ ...state, [kind]: null });
}

/** True while `kind` is paused. */
export function isPaused(kind: PauseKind, now: Date = new Date()): boolean {
  return activeUntil(kind, now.getTime()) !== null;
}

/** When the pause of `kind` ends, or null when it isn't paused. */
export function pausedUntil(kind: PauseKind): Date | null {
  const until = activeUntil(kind, Date.now());
  return until === null ? null : new Date(until);
}

/**
 * Both pauses. The same object is returned until something changes, so it is
 * safe as a useSyncExternalStore snapshot.
 */
export function getPausesSnapshot(): PausesSnapshot {
  const now = Date.now();
  const s = activeUntil('speaking', now);
  const l = activeUntil('listening', now);
  const key = `${s ?? ''}|${l ?? ''}`;
  if (key !== snapshotKey) {
    snapshotKey = key;
    snapshot = { speaking: s === null ? null : new Date(s), listening: l === null ? null : new Date(l) };
  }
  return snapshot;
}

/** Listen for any pause starting, ending or running out. Returns an unsubscribe function. */
export function subscribePauses(listener: () => void): () => void {
  const first = listeners.size === 0;
  listeners.add(listener);
  if (first && typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('storage', onStorage);
  }
  scheduleExpiry();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      if (expiryTimer) clearTimeout(expiryTimer);
      expiryTimer = null;
      if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
        window.removeEventListener('storage', onStorage);
      }
    }
  };
}

/** React hook: the current pauses plus pause/resume. Re-renders on any change or expiry. */
export function usePauses(): {
  speaking: Date | null;
  listening: Date | null;
  pause(kind: PauseKind, minutes?: number): void;
  resume(kind: PauseKind): void;
} {
  const snap = useSyncExternalStore(subscribePauses, getPausesSnapshot, getPausesSnapshot);
  return { speaking: snap.speaking, listening: snap.listening, pause: pauseKind, resume: resumeKind };
}

/** "14:05": the local time a pause ends, 24-hour HH:MM. */
export function formatPauseTime(d: Date): string {
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** Tests only: re-read storage and drop listeners and timers. */
export function __resetPausesForTests(): void {
  if (expiryTimer) clearTimeout(expiryTimer);
  expiryTimer = null;
  listeners.clear();
  if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
    window.removeEventListener('storage', onStorage);
  }
  state = readStorage();
  snapshotKey = '';
  snapshot = { speaking: null, listening: null };
}
