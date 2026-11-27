// speak(): nothing plays into an open mic, and a queued follow-up can tell it
// was interrupted (playbackToken). Runs in Node with a fake speechSynthesis.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { claimMic, micClaimed } from '../speech/micLock.ts';

type SpeakModule = typeof import('./speak.ts');

const log: string[] = [];
let mod: SpeakModule;
const saved = { window: (globalThis as Record<string, unknown>).window, utt: (globalThis as Record<string, unknown>).SpeechSynthesisUtterance };

class FakeUtterance {
  lang = '';
  rate = 1;
  voice: unknown = null;
  onend: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public text: string) {}
}

beforeAll(async () => {
  const synth = {
    cancel() {
      log.push('cancel');
    },
    speak(u: FakeUtterance) {
      log.push(`speak:${u.text}`);
      setTimeout(() => u.onend?.(), 0);
    },
    getVoices: () => [],
    addEventListener() {},
  };
  (globalThis as Record<string, unknown>).window = { speechSynthesis: synth };
  (globalThis as Record<string, unknown>).SpeechSynthesisUtterance = FakeUtterance;
  mod = await import('./speak.ts');
});

afterAll(() => {
  (globalThis as Record<string, unknown>).window = saved.window;
  (globalThis as Record<string, unknown>).SpeechSynthesisUtterance = saved.utt;
});

describe('speak and the mic', () => {
  it('aborts the session holding the mic before anything plays', async () => {
    log.length = 0;
    claimMic(() => log.push('mic aborted'));
    expect(micClaimed()).toBe(true);
    await mod.speak('물 주세요.');
    expect(log).toEqual(['mic aborted', 'cancel', 'speak:물 주세요.']);
    expect(micClaimed()).toBe(false);
  });

  it('plays normally when no mic is open', async () => {
    log.length = 0;
    await mod.speak('네.');
    expect(log).toEqual(['cancel', 'speak:네.']);
  });
});

describe('playbackToken', () => {
  it('changes when something else is spoken or speech is stopped', async () => {
    const first = mod.speak('하나');
    const token = mod.playbackToken();
    await first;
    expect(mod.playbackToken()).toBe(token);
    void mod.speak('둘');
    expect(mod.playbackToken()).not.toBe(token);
    const t2 = mod.playbackToken();
    mod.stopSpeaking();
    expect(mod.playbackToken()).not.toBe(t2);
  });
});
