import { describe, expect, it, vi } from 'vitest';
import { browserSpeechEnv, canRecord, isIOSNavigator, recognitionAvailability, type SpeechEnv, type SpeechHost } from './env.ts';

const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1';
const CHROME_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36';

class FakeRec {}

function host(extra: Partial<SpeechHost> & { nav?: SpeechHost['navigator']; standaloneMedia?: boolean } = {}): SpeechHost {
  const { nav, standaloneMedia, ...rest } = extra;
  return {
    matchMedia: (q: string) => ({ matches: q === '(display-mode: standalone)' && standaloneMedia === true }),
    navigator: { userAgent: CHROME_UA, onLine: true, ...nav },
    ...rest,
  };
}

describe('browserSpeechEnv', () => {
  it('is safe without a window (Node)', () => {
    const env = browserSpeechEnv();
    expect(env.recognitionCtor()).toBeNull();
    expect(env.getUserMedia).toBeNull();
    expect(env.MediaRecorder).toBeNull();
    expect(env.isStandalone()).toBe(false);
    expect(env.isOnline()).toBe(true);
    expect(() => env.stopSpeaking()).not.toThrow();
    expect(recognitionAvailability(env)).toBe('unsupported');
  });

  it('prefers SpeechRecognition, then webkitSpeechRecognition', () => {
    class Std {}
    expect(browserSpeechEnv(host({ SpeechRecognition: Std, webkitSpeechRecognition: FakeRec })).recognitionCtor()).toBe(Std);
    expect(browserSpeechEnv(host({ webkitSpeechRecognition: FakeRec })).recognitionCtor()).toBe(FakeRec);
    expect(browserSpeechEnv(host({ webkitSpeechRecognition: 'nope' })).recognitionCtor()).toBeNull();
  });

  it('feature-detects the recogniser in the iPhone Home Screen app too (WebKit 321436/326069, caniuse #7609)', () => {
    // Home Screen app with webkitSpeechRecognition: it is used.
    const a = browserSpeechEnv(host({ webkitSpeechRecognition: FakeRec, nav: { userAgent: IPHONE_UA, standalone: true } }));
    expect(a.isStandalone()).toBe(true);
    expect(a.recognitionCtor()).toBe(FakeRec);
    expect(recognitionAvailability(a)).toBe('ok');
    const b = browserSpeechEnv(host({ webkitSpeechRecognition: FakeRec, standaloneMedia: true, nav: { userAgent: IPHONE_UA } }));
    expect(b.isStandalone()).toBe(true);
    expect(b.recognitionCtor()).toBe(FakeRec);
    // Home Screen app without one: 'home-screen' (for the Settings and manual-mode wording).
    const none = browserSpeechEnv(host({ nav: { userAgent: IPHONE_UA, standalone: true } }));
    expect(none.recognitionCtor()).toBeNull();
    expect(recognitionAvailability(none)).toBe('home-screen');
    // Safari tab on iPhone: available.
    const c = browserSpeechEnv(host({ webkitSpeechRecognition: FakeRec, nav: { userAgent: IPHONE_UA } }));
    expect(c.recognitionCtor()).toBe(FakeRec);
    expect(recognitionAvailability(c)).toBe('ok');
    // An installed Chrome app on a PC keeps recognition; without one it is just 'unsupported'.
    const d = browserSpeechEnv(host({ webkitSpeechRecognition: FakeRec, standaloneMedia: true }));
    expect(d.recognitionCtor()).toBe(FakeRec);
    expect(recognitionAvailability(browserSpeechEnv(host({ standaloneMedia: true })))).toBe('unsupported');
  });

  it('detects iOS, including iPadOS reporting as a Mac', () => {
    expect(isIOSNavigator({ userAgent: IPHONE_UA })).toBe(true);
    expect(isIOSNavigator({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', platform: 'MacIntel', maxTouchPoints: 5 })).toBe(true);
    expect(isIOSNavigator({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', platform: 'MacIntel', maxTouchPoints: 0 })).toBe(false);
    expect(isIOSNavigator({ userAgent: CHROME_UA })).toBe(false);
    expect(isIOSNavigator(undefined)).toBe(false);
  });

  it('binds getUserMedia to mediaDevices and exposes MediaRecorder', async () => {
    const md = {
      calls: 0,
      getUserMedia(this: { calls: number }, _c: MediaStreamConstraints) {
        this.calls++;
        return Promise.resolve({} as MediaStream);
      },
    };
    class MR {}
    const env = browserSpeechEnv(host({ MediaRecorder: MR, nav: { mediaDevices: md } }));
    const gum = env.getUserMedia!;
    await gum({ audio: true });
    expect(md.calls).toBe(1);
    expect(env.MediaRecorder).toBe(MR);
    expect(canRecord(env)).toBe(true);
    expect(canRecord(browserSpeechEnv(host()))).toBe(false);
  });

  it('reads the host lazily', () => {
    let current: SpeechHost | null = null;
    const env = browserSpeechEnv(() => current);
    expect(env.recognitionCtor()).toBeNull();
    current = host({ webkitSpeechRecognition: FakeRec });
    expect(env.recognitionCtor()).toBe(FakeRec);
  });

  it('isOnline follows navigator.onLine', () => {
    expect(browserSpeechEnv(host({ nav: { onLine: false } })).isOnline()).toBe(false);
    expect(browserSpeechEnv(host({ nav: { onLine: true } })).isOnline()).toBe(true);
  });

  it("calls the host's fetch and timers", async () => {
    const f = vi.fn(async () => new Response('ok'));
    const st = vi.fn(() => 7 as unknown as ReturnType<typeof setTimeout>);
    const ct = vi.fn();
    const env = browserSpeechEnv(host({ fetch: f as unknown as typeof fetch, setTimeout: st as unknown as typeof setTimeout, clearTimeout: ct as unknown as typeof clearTimeout }));
    await env.fetch('https://example.test/');
    expect(f).toHaveBeenCalledWith('https://example.test/', undefined);
    const id = env.setTimeout(() => {}, 10);
    env.clearTimeout(id);
    expect(st).toHaveBeenCalledTimes(1);
    expect(ct).toHaveBeenCalledWith(7);
  });
});

describe('setAudioSession', () => {
  it('sets navigator.audioSession.type where Safari has it', () => {
    const audioSession = { type: 'auto' };
    const env = browserSpeechEnv(host({ nav: { audioSession } }));
    env.setAudioSession?.('play-and-record');
    expect(audioSession.type).toBe('play-and-record');
    env.setAudioSession?.('auto');
    expect(audioSession.type).toBe('auto');
  });

  it('is a no-op without navigator.audioSession, or when setting it throws', () => {
    expect(() => browserSpeechEnv(host()).setAudioSession?.('auto')).not.toThrow();
    expect(() => browserSpeechEnv().setAudioSession?.('play-and-record')).not.toThrow();
    const throwing = {
      get type() {
        return 'auto';
      },
      set type(_v: string) {
        throw new Error('nope');
      },
    };
    expect(() => browserSpeechEnv(host({ nav: { audioSession: throwing } })).setAudioSession?.('play-and-record')).not.toThrow();
  });
});

describe('recognitionAvailability', () => {
  const base: SpeechEnv = {
    recognitionCtor: () => null,
    getUserMedia: null,
    MediaRecorder: null,
    fetch: (() => Promise.reject(new TypeError('x'))) as unknown as typeof fetch,
    isStandalone: () => false,
    isOnline: () => true,
    stopSpeaking: () => {},
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
  };
  it('ok / unsupported / home-screen, also for fakes without isIOS', () => {
    expect(recognitionAvailability({ ...base, recognitionCtor: () => FakeRec as never })).toBe('ok');
    // A recogniser in the Home Screen app is 'ok' too.
    expect(recognitionAvailability({ ...base, recognitionCtor: () => FakeRec as never, isStandalone: () => true, isIOS: () => true })).toBe('ok');
    expect(recognitionAvailability(base)).toBe('unsupported');
    expect(recognitionAvailability({ ...base, isStandalone: () => true })).toBe('home-screen');
    expect(recognitionAvailability({ ...base, isStandalone: () => true, isIOS: () => false })).toBe('unsupported');
  });
});
