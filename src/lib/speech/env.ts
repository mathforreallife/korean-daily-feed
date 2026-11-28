// The dependency-injection seam for speech (spec §1). Production code reads the
// real browser through browserSpeechEnv(); tests and render tests pass fakes
// through SpeechEnvContext.
//
// Everything is resolved lazily, at call time, so importing this module (and
// creating the context default) never touches `window`, and it works in Node.

import { createContext } from 'react';
import { stopSpeaking } from '../audio/speak.ts';
import type { RecognitionCtor } from './types.ts';

export interface SpeechEnv {
  /**
   * window.SpeechRecognition ?? window.webkitSpeechRecognition ?? null. Feature
   * detection only: the iPhone Home Screen app gets it too when WebKit has it.
   */
  recognitionCtor(): RecognitionCtor | null;
  getUserMedia: ((c: MediaStreamConstraints) => Promise<MediaStream>) | null;
  MediaRecorder: typeof MediaRecorder | null;
  fetch: typeof fetch;
  /** navigator.standalone === true || matchMedia('(display-mode: standalone)').matches */
  isStandalone(): boolean;
  isOnline(): boolean;
  /** Cancels TTS; called before the mic opens. */
  stopSpeaking(): void;
  setTimeout: typeof setTimeout;
  clearTimeout: typeof clearTimeout;
  /** iPhone / iPad (including iPadOS that reports itself as a Mac). Optional so older fakes still fit. */
  isIOS?(): boolean;
  /**
   * Safari 16.4+ (navigator.audioSession): 'play-and-record' before the Gemini
   * recorder opens the mic, 'auto' once it is released, so speech afterwards
   * comes out of the loudspeaker again rather than the earpiece. A no-op
   * elsewhere. Never set before the browser's own recogniser starts: on
   * iOS 27.2 that made every recognition session deaf.
   */
  setAudioSession?(type: AudioSessionKind): void;
}

export type AudioSessionKind = 'play-and-record' | 'auto';

/** The parts of `window` browserSpeechEnv reads; injectable for tests. */
export interface SpeechHost {
  SpeechRecognition?: unknown;
  webkitSpeechRecognition?: unknown;
  MediaRecorder?: unknown;
  fetch?: typeof fetch;
  matchMedia?: (q: string) => { matches: boolean };
  setTimeout?: typeof setTimeout;
  clearTimeout?: typeof clearTimeout;
  navigator?: {
    standalone?: boolean;
    onLine?: boolean;
    userAgent?: string;
    platform?: string;
    maxTouchPoints?: number;
    mediaDevices?: { getUserMedia?: (c: MediaStreamConstraints) => Promise<MediaStream> };
    audioSession?: { type?: string };
  };
}

function defaultHost(): SpeechHost | null {
  return typeof window === 'undefined' ? null : (window as unknown as SpeechHost);
}

/** iPhone, iPod or iPad (iPadOS 13+ says "Macintosh" but has touch points). */
export function isIOSNavigator(nav: SpeechHost['navigator'] | undefined): boolean {
  if (!nav) return false;
  const ua = nav.userAgent ?? '';
  if (/iPhone|iPad|iPod/i.test(ua)) return true;
  return (nav.platform === 'MacIntel' || /Macintosh/.test(ua)) && (nav.maxTouchPoints ?? 0) > 1;
}

/**
 * The real browser environment. `host` defaults to `window`, read lazily on
 * every call (so it is safe to create before the DOM exists).
 */
export function browserSpeechEnv(host?: SpeechHost | (() => SpeechHost | null)): SpeechEnv {
  const h = (): SpeechHost | null =>
    typeof host === 'function' ? host() : host === undefined ? defaultHost() : host;

  const isStandalone = (): boolean => {
    const w = h();
    if (!w) return false;
    if (w.navigator?.standalone === true) return true;
    try {
      return w.matchMedia?.('(display-mode: standalone)').matches === true;
    } catch {
      return false;
    }
  };
  const isIOS = (): boolean => isIOSNavigator(h()?.navigator);

  return {
    recognitionCtor(): RecognitionCtor | null {
      const w = h();
      if (!w) return null;
      // Feature detection only, also in the iPhone Home Screen app. WebKit bug
      // 225298 (2021, "RESOLVED LATER") said Home Screen web apps had no
      // recognition, but newer reports (WebKit 321436, 326069, 331739; caniuse
      // PR #7609) show webkitSpeechRecognition there returning results on
      // iOS 26.6 and 27, ko-KR included. Apple doesn't document it, so the
      // speaking exercises fall back to Gemini or self-grading when it fails
      // (machine.ts).
      const ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
      return typeof ctor === 'function' ? (ctor as RecognitionCtor) : null;
    },
    get getUserMedia() {
      const md = h()?.navigator?.mediaDevices;
      if (!md || typeof md.getUserMedia !== 'function') return null;
      // Bound call: Safari throws "Illegal invocation" on a detached method.
      return (c: MediaStreamConstraints) => md.getUserMedia!(c);
    },
    get MediaRecorder() {
      const mr = h()?.MediaRecorder;
      return typeof mr === 'function' ? (mr as typeof MediaRecorder) : null;
    },
    get fetch() {
      const w = h();
      const f = w?.fetch ?? (typeof fetch === 'function' ? fetch : undefined);
      if (!f) return (() => Promise.reject(new TypeError('fetch is not available'))) as typeof fetch;
      return ((input: RequestInfo | URL, init?: RequestInit) => f.call(w ?? globalThis, input, init)) as typeof fetch;
    },
    isStandalone,
    isOnline(): boolean {
      return h()?.navigator?.onLine !== false;
    },
    stopSpeaking(): void {
      try {
        stopSpeaking();
      } catch {
        /* no speechSynthesis */
      }
    },
    setTimeout: ((fn: () => void, ms?: number) =>
      (h()?.setTimeout ?? globalThis.setTimeout)(fn, ms)) as unknown as typeof setTimeout,
    clearTimeout: ((id: ReturnType<typeof setTimeout> | undefined) =>
      (h()?.clearTimeout ?? globalThis.clearTimeout)(id)) as typeof clearTimeout,
    isIOS,
    setAudioSession(type: AudioSessionKind): void {
      const session = h()?.navigator?.audioSession;
      if (!session || typeof session !== 'object' || !('type' in session)) return;
      try {
        if (session.type !== type) session.type = type;
      } catch {
        /* not supported here */
      }
    },
  };
}

export type RecognitionAvailability = 'ok' | 'unsupported' | 'home-screen';

/**
 * For Settings: can this device use the browser's speech recognition? 'ok'
 * whenever a recogniser exists (the Home Screen app included); 'home-screen'
 * only for the iPhone Home Screen app without one.
 */
export function recognitionAvailability(env: SpeechEnv): RecognitionAvailability {
  if (env.recognitionCtor()) return 'ok';
  if (env.isStandalone() && (env.isIOS?.() ?? true)) return 'home-screen';
  return 'unsupported';
}

/** True when the Gemini fallback can record here (getUserMedia and MediaRecorder exist). */
export function canRecord(env: Pick<SpeechEnv, 'getUserMedia' | 'MediaRecorder'>): boolean {
  return env.getUserMedia !== null && env.MediaRecorder !== null;
}

export const SpeechEnvContext = createContext<SpeechEnv>(browserSpeechEnv());
