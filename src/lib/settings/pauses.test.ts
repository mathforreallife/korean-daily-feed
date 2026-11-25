import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  __resetPausesForTests,
  formatPauseTime,
  getPausesSnapshot,
  isPaused,
  pauseKind,
  pausedUntil,
  resumeKind,
  subscribePauses,
} from './pauses.ts';
// The settings index re-exports the pause API.
import * as settings from './index.ts';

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

/** A window with just the event methods the module uses. */
class FakeWindow {
  handlers = new Map<string, Set<(e: unknown) => void>>();
  addEventListener(type: string, h: (e: unknown) => void) {
    if (!this.handlers.has(type)) this.handlers.set(type, new Set());
    this.handlers.get(type)?.add(h);
  }
  removeEventListener(type: string, h: (e: unknown) => void) {
    this.handlers.get(type)?.delete(h);
  }
  dispatch(type: string, e: unknown) {
    for (const h of this.handlers.get(type) ?? []) h(e);
  }
  count(type: string) {
    return this.handlers.get(type)?.size ?? 0;
  }
}

const START = new Date(2026, 10, 24, 13, 5, 0); // local 13:05
let store: MemoryStorage;
let win: FakeWindow;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(START);
  store = new MemoryStorage();
  win = new FakeWindow();
  vi.stubGlobal('localStorage', store);
  vi.stubGlobal('window', win);
  __resetPausesForTests();
});

afterEach(() => {
  __resetPausesForTests();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('pauses', () => {
  it('is re-exported from the settings module', () => {
    expect(settings.pauseKind).toBe(pauseKind);
    expect(settings.usePauses).toBeTypeOf('function');
  });

  it('pauses a kind for 60 minutes by default, only that kind', () => {
    expect(isPaused('speaking')).toBe(false);
    pauseKind('speaking');
    expect(isPaused('speaking')).toBe(true);
    expect(isPaused('listening')).toBe(false);
    expect(pausedUntil('speaking')?.getTime()).toBe(START.getTime() + 60 * 60_000);
    expect(pausedUntil('listening')).toBeNull();
  });

  it('takes a custom length and a "now" for isPaused', () => {
    pauseKind('listening', 5);
    expect(isPaused('listening', new Date(START.getTime() + 4 * 60_000))).toBe(true);
    expect(isPaused('listening', new Date(START.getTime() + 5 * 60_000))).toBe(false);
  });

  it('falls back to 60 minutes for a nonsense length', () => {
    pauseKind('speaking', -3);
    expect(pausedUntil('speaking')?.getTime()).toBe(START.getTime() + 60 * 60_000);
  });

  it('resumes early', () => {
    pauseKind('speaking');
    resumeKind('speaking');
    expect(isPaused('speaking')).toBe(false);
    expect(pausedUntil('speaking')).toBeNull();
    expect(store.getItem('kdf-pauses')).toBeNull();
  });

  it('expires by itself', () => {
    pauseKind('speaking');
    vi.advanceTimersByTime(59 * 60_000);
    expect(isPaused('speaking')).toBe(true);
    vi.advanceTimersByTime(60_000);
    expect(isPaused('speaking')).toBe(false);
    expect(pausedUntil('speaking')).toBeNull();
  });

  it('is stored on this device and survives a reload', () => {
    pauseKind('listening');
    expect(JSON.parse(store.getItem('kdf-pauses') ?? '{}')).toEqual({
      speaking: null,
      listening: START.getTime() + 60 * 60_000,
    });
    __resetPausesForTests(); // simulate a reload
    expect(isPaused('listening')).toBe(true);
  });

  it('ignores broken storage', () => {
    store.setItem('kdf-pauses', '{not json');
    __resetPausesForTests();
    expect(isPaused('speaking')).toBe(false);
    store.setItem('kdf-pauses', JSON.stringify({ speaking: 'soon', listening: -1 }));
    __resetPausesForTests();
    expect(getPausesSnapshot()).toEqual({ speaking: null, listening: null });
  });

  it('works when localStorage throws', () => {
    vi.stubGlobal('localStorage', {
      getItem() {
        throw new Error('blocked');
      },
      setItem() {
        throw new Error('blocked');
      },
      removeItem() {
        throw new Error('blocked');
      },
    });
    __resetPausesForTests();
    pauseKind('speaking');
    expect(isPaused('speaking')).toBe(true);
  });

  it('keeps the same snapshot object until something changes', () => {
    const a = getPausesSnapshot();
    expect(getPausesSnapshot()).toBe(a);
    pauseKind('speaking');
    const b = getPausesSnapshot();
    expect(b).not.toBe(a);
    expect(b.speaking).toBeInstanceOf(Date);
    expect(b.listening).toBeNull();
    expect(getPausesSnapshot()).toBe(b);
  });

  it('tells every subscriber (every component) about a pause and a resume', () => {
    const one = vi.fn();
    const two = vi.fn();
    const off1 = subscribePauses(one);
    subscribePauses(two);
    pauseKind('speaking');
    expect(one).toHaveBeenCalledTimes(1);
    expect(two).toHaveBeenCalledTimes(1);
    resumeKind('speaking');
    expect(one).toHaveBeenCalledTimes(2);
    off1();
    pauseKind('listening');
    expect(one).toHaveBeenCalledTimes(2);
    expect(two).toHaveBeenCalledTimes(3);
  });

  it('does not notify when resuming a kind that is not paused', () => {
    const l = vi.fn();
    subscribePauses(l);
    resumeKind('listening');
    expect(l).not.toHaveBeenCalled();
  });

  it('tells subscribers when a pause runs out, and clears it from storage', () => {
    const l = vi.fn();
    subscribePauses(l);
    pauseKind('speaking', 10);
    pauseKind('listening', 30);
    l.mockClear();
    vi.advanceTimersByTime(10 * 60_000 + 5);
    expect(l).toHaveBeenCalledTimes(1);
    expect(getPausesSnapshot().speaking).toBeNull();
    expect(getPausesSnapshot().listening).not.toBeNull();
    expect(JSON.parse(store.getItem('kdf-pauses') ?? '{}').speaking).toBeNull();
    vi.advanceTimersByTime(20 * 60_000);
    expect(l).toHaveBeenCalledTimes(2);
    expect(getPausesSnapshot()).toEqual({ speaking: null, listening: null });
    expect(store.getItem('kdf-pauses')).toBeNull();
  });

  it('schedules the expiry for a pause that existed before subscribing', () => {
    pauseKind('speaking', 1);
    const l = vi.fn();
    subscribePauses(l);
    vi.advanceTimersByTime(60_000 + 5);
    expect(l).toHaveBeenCalledTimes(1);
    expect(isPaused('speaking')).toBe(false);
  });

  it('follows changes made in another tab (storage event)', () => {
    const l = vi.fn();
    const off = subscribePauses(l);
    expect(win.count('storage')).toBe(1);
    const until = START.getTime() + 15 * 60_000;
    store.setItem('kdf-pauses', JSON.stringify({ speaking: null, listening: until }));
    win.dispatch('storage', { key: 'other-key' });
    expect(l).not.toHaveBeenCalled();
    win.dispatch('storage', { key: 'kdf-pauses' });
    expect(l).toHaveBeenCalledTimes(1);
    expect(pausedUntil('listening')?.getTime()).toBe(until);
    off();
    expect(win.count('storage')).toBe(0);
  });

  it('formats the end time as HH:MM', () => {
    expect(formatPauseTime(new Date(2026, 0, 1, 9, 4))).toBe('09:04');
    expect(formatPauseTime(new Date(2026, 0, 1, 23, 59))).toBe('23:59');
  });
});
