import { beforeEach, describe, expect, it } from 'vitest';
import {
  __resetForTests,
  blockGemini,
  getSessionEngine,
  isGeminiBlocked,
  isRecordingBroken,
  markRecordingBroken,
  setSessionEngine,
} from './sessionEngine.ts';

beforeEach(() => __resetForTests());

describe('sessionEngine (memory only, per page load)', () => {
  it('starts with no engine and remembers the one chosen', () => {
    expect(getSessionEngine()).toBeNull();
    setSessionEngine('gemini');
    expect(getSessionEngine()).toBe('gemini');
    setSessionEngine(null);
    expect(getSessionEngine()).toBeNull();
  });

  it('blocks a refused key + model pair only, and drops Gemini as the session engine', () => {
    setSessionEngine('gemini');
    blockGemini('key-1', 'gemini-3.5-flash-lite');
    expect(getSessionEngine()).toBeNull();
    expect(isGeminiBlocked('key-1', 'gemini-3.5-flash-lite')).toBe(true);
    expect(isGeminiBlocked(' key-1 ', 'gemini-3.5-flash-lite ')).toBe(true);
    // A new key or another model is tried again.
    expect(isGeminiBlocked('key-2', 'gemini-3.5-flash-lite')).toBe(false);
    expect(isGeminiBlocked('key-1', 'gemini-3.5-transcribe')).toBe(false);
  });

  it('keeps the browser as the session engine when Gemini is blocked', () => {
    setSessionEngine('browser');
    blockGemini('k', 'm');
    expect(getSessionEngine()).toBe('browser');
  });

  it('remembers that recording is broken for the page, and drops Gemini as the engine', () => {
    expect(isRecordingBroken()).toBe(false);
    setSessionEngine('gemini');
    markRecordingBroken();
    expect(isRecordingBroken()).toBe(true);
    expect(getSessionEngine()).toBeNull();
    __resetForTests();
    expect(isRecordingBroken()).toBe(false);
  });
});
