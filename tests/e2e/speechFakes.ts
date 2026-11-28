// Fakes for the speech tests (build step 6, spec §5): speechSynthesis,
// SpeechRecognition, getUserMedia + MediaRecorder, and the Gemini endpoint.
// Everything browser-side is installed with addInitScript, before app code.
//
// Recognition is scripted from the test: push outcomes onto window.__sf.queue
// (see SrOutcome). With an empty queue a session "hangs" (listens until it is
// stopped or aborted). Every mic call records whether it came after a real
// user gesture and right after a TTS cancel().
import type { Page, Request } from '@playwright/test';
import { FAKE_SUPABASE_URL } from './fixtures';

export type SrOutcome =
  /** Alternatives of one final result (best first), optionally after an interim text. */
  | { final: string[]; interim?: string; delayMs?: number }
  /** A recognition error event, then end. */
  | { error: string }
  /** Only an interim result, then end (the WebKit quirk). */
  | { interimOnly: string }
  /** Listen until stop() or abort(). */
  | { hang: true };

export interface MicCall {
  kind: 'recognition' | 'getUserMedia';
  afterGesture: boolean;
  ttsCancelledBefore: boolean;
  lang?: string;
  maxAlternatives?: number;
  interimResults?: boolean;
  continuous?: boolean;
  constraints?: unknown;
  /** navigator.audioSession.type when the mic call was made. */
  audioSession?: string;
}

export interface SpokenCall {
  text: string;
  rate: number;
  afterGesture: boolean;
}

export interface FakeState {
  log: string[];
  mic: MicCall[];
  spoken: SpokenCall[];
  queue: SrOutcome[];
  /** getUserMedia outcomes: a DOMException name to reject with, or null to grant. */
  gumQueue: (string | null)[];
  /** Live mic tracks (getUserMedia). */
  live: number;
  /** A recognition session is running (started, not ended or aborted). */
  recActive: boolean;
  /** abort() on a running recognition session. */
  recAborts: number;
  /** abort() on a recognition that had already ended (the app retires the last one before a new one). */
  recStaleAborts: number;
  recStops: number;
  /** navigator.audioSession.type now, and every change to it. */
  audioSession: string;
  /** TTS that started while the mic was open (recognition running or tracks live). Must stay empty. */
  ttsWhileMicOpen: string[];
}

export interface SpeechFakeOptions {
  /** MediaRecorder.isTypeSupported answers true for these. [] = no MediaRecorder at all. */
  recorderTypes: string[];
  /** Leave SpeechRecognition out entirely. */
  noRecognition?: boolean;
  /** Pretend to be a Home Screen web app (navigator.standalone). */
  standalone?: boolean;
  /** How long each fake utterance "plays" (ms). Default 30. */
  ttsMs?: number;
}

/** MediaRecorder types per project: Safari before 18.4 records only mp4; Chrome records webm/opus. */
export function recorderTypesFor(project: string): string[] {
  return project.includes('webkit') ? ['audio/mp4'] : ['audio/webm;codecs=opus', 'audio/webm'];
}

/** The MIME type the app must send to Gemini for each project's recording. */
export function geminiMimeForProject(project: string): string {
  return project.includes('webkit') ? 'audio/m4a' : 'audio/webm';
}

export async function installSpeechFakes(page: Page, opts: SpeechFakeOptions): Promise<void> {
  await page.addInitScript((o: SpeechFakeOptions) => {
    const w = window as unknown as Record<string, unknown> & Window;
    const sf: FakeState = {
      log: [],
      mic: [],
      spoken: [],
      queue: [],
      gumQueue: [],
      live: 0,
      recActive: false,
      recAborts: 0,
      recStaleAborts: 0,
      recStops: 0,
      audioSession: 'auto',
      ttsWhileMicOpen: [],
    };
    w.__sf = sf;
    let gesture = false;
    let lastTts: 'cancel' | 'speak' | null = null;
    const mark = (e: Event) => {
      if (e.isTrusted) gesture = true;
    };
    for (const t of ['pointerdown', 'mousedown', 'touchstart', 'keydown', 'click']) {
      window.addEventListener(t, mark, true);
    }

    // ── navigator.audioSession (Safari 16.4+): logs every change ──
    const audioSession = {
      get type() {
        return sf.audioSession;
      },
      set type(v: string) {
        sf.audioSession = v;
        sf.log.push(`audio:${v}`);
      },
    };
    Object.defineProperty(navigator, 'audioSession', { configurable: true, get: () => audioSession });

    // ── speechSynthesis ──
    class FakeUtterance {
      text: string;
      lang = '';
      rate = 1;
      pitch = 1;
      volume = 1;
      voice: unknown = null;
      onend: ((e: Event) => void) | null = null;
      onerror: ((e: Event) => void) | null = null;
      onstart: ((e: Event) => void) | null = null;
      constructor(text = '') {
        this.text = text;
      }
      addEventListener() {}
      removeEventListener() {}
    }
    let current: FakeUtterance | null = null;
    const cancelled = new WeakSet<FakeUtterance>();
    const synth = {
      speaking: false,
      pending: false,
      paused: false,
      onvoiceschanged: null,
      speak(u: FakeUtterance) {
        lastTts = 'speak';
        if (u.text.trim()) {
          sf.spoken.push({ text: u.text, rate: u.rate, afterGesture: gesture });
          sf.log.push(`tts.speak:${u.text}@${u.rate}`);
          if (sf.recActive || sf.live > 0) sf.ttsWhileMicOpen.push(`${u.text}@${u.rate}`);
        }
        current = u;
        setTimeout(() => {
          if (cancelled.has(u)) return; // cancelled: onerror already fired
          if (current === u) current = null;
          u.onend?.(new Event('end'));
        }, o.ttsMs ?? 30);
      },
      cancel() {
        lastTts = 'cancel';
        sf.log.push('tts.cancel');
        const u = current;
        current = null;
        if (u) {
          cancelled.add(u);
          u.onerror?.(new Event('error'));
        }
      },
      pause() {},
      resume() {},
      getVoices() {
        return [{ lang: 'ko-KR', localService: true, name: 'Fake Korean', default: false, voiceURI: 'fake-ko' }];
      },
      addEventListener() {},
      removeEventListener() {},
    };
    Object.defineProperty(window, 'speechSynthesis', { configurable: true, get: () => synth });
    Object.defineProperty(window, 'SpeechSynthesisUtterance', { configurable: true, writable: true, value: FakeUtterance });

    // ── SpeechRecognition ──
    type Handler = ((e: Event) => void) | null;
    function resultEvent(texts: string[], isFinal: boolean): Event {
      const alts = texts.map((t) => ({ transcript: t, confidence: 0.9 }));
      const result = Object.assign(Object.create(null) as object, alts, { length: alts.length, isFinal });
      const results = Object.assign(Object.create(null) as object, { 0: result, length: 1 });
      return Object.assign(new Event('result'), { resultIndex: 0, results });
    }
    class FakeRecognition extends EventTarget {
      lang = '';
      continuous = true;
      interimResults = false;
      maxAlternatives = 1;
      onresult: Handler = null;
      onerror: Handler = null;
      onend: Handler = null;
      onstart: Handler = null;
      onspeechstart: Handler = null;
      private ended = false;
      private timers: number[] = [];
      private fire(type: string, ev: Event) {
        if (this.ended) return;
        const h = (this as unknown as Record<string, Handler>)[`on${type}`];
        h?.call(this, ev);
        this.dispatchEvent(ev);
        if (type === 'end') {
          this.ended = true;
          sf.recActive = false;
          sf.log.push('rec.end');
        }
      }
      private later(ms: number, fn: () => void) {
        this.timers.push(window.setTimeout(fn, ms));
      }
      start() {
        sf.mic.push({
          kind: 'recognition',
          afterGesture: gesture,
          ttsCancelledBefore: lastTts === 'cancel',
          lang: this.lang,
          maxAlternatives: this.maxAlternatives,
          interimResults: this.interimResults,
          continuous: this.continuous,
          audioSession: sf.audioSession,
        });
        sf.log.push('rec.start');
        sf.recActive = true;
        (w as unknown as { __rec: FakeRecognition }).__rec = this;
        const next = sf.queue.shift() ?? { hang: true };
        this.later(20, () => this.fire('start', new Event('start')));
        if ('hang' in next) return;
        if ('error' in next) {
          this.later(60, () => this.fire('error', Object.assign(new Event('error'), { error: next.error, message: '' })));
          this.later(90, () => this.fire('end', new Event('end')));
          return;
        }
        if ('interimOnly' in next) {
          this.later(60, () => this.fire('result', resultEvent([next.interimOnly], false)));
          this.later(90, () => this.fire('end', new Event('end')));
          return;
        }
        const delay = next.delayMs ?? 60;
        if (next.interim) this.later(40, () => this.fire('result', resultEvent([next.interim!], false)));
        this.later(delay, () => this.fire('result', resultEvent(next.final, true)));
        this.later(delay + 30, () => this.fire('end', new Event('end')));
      }
      stop() {
        sf.recStops++;
        sf.log.push('rec.stop');
        this.later(30, () => this.fire('end', new Event('end')));
      }
      abort() {
        if (this.ended) {
          sf.recStaleAborts++;
          sf.log.push('rec.abort-ended');
          return;
        }
        sf.recAborts++;
        sf.log.push('rec.abort');
        for (const t of this.timers) clearTimeout(t);
        this.fire('error', Object.assign(new Event('error'), { error: 'aborted', message: '' }));
        this.fire('end', new Event('end'));
      }
      /** Test hook: a result that arrives after the session is over. */
      lateResult(text: string) {
        this.ended = false;
        this.fire('result', resultEvent([text], true));
        this.fire('end', new Event('end'));
      }
    }
    if (o.noRecognition) {
      delete (w as { SpeechRecognition?: unknown }).SpeechRecognition;
      delete (w as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition;
      Object.defineProperty(window, 'SpeechRecognition', { configurable: true, writable: true, value: undefined });
      Object.defineProperty(window, 'webkitSpeechRecognition', { configurable: true, writable: true, value: undefined });
    } else {
      Object.defineProperty(window, 'SpeechRecognition', { configurable: true, writable: true, value: FakeRecognition });
      Object.defineProperty(window, 'webkitSpeechRecognition', { configurable: true, writable: true, value: FakeRecognition });
    }
    if (o.standalone) {
      Object.defineProperty(navigator, 'standalone', { configurable: true, get: () => true });
    }

    // ── getUserMedia ──
    const getUserMedia = (constraints: MediaStreamConstraints): Promise<MediaStream> => {
      sf.mic.push({
        kind: 'getUserMedia',
        afterGesture: gesture,
        ttsCancelledBefore: lastTts === 'cancel',
        constraints,
        audioSession: sf.audioSession,
      });
      sf.log.push('gum');
      const reject = sf.gumQueue.shift() ?? null;
      if (reject) return Promise.reject(new DOMException('denied', reject));
      sf.live++;
      let stopped = false;
      const track = {
        kind: 'audio',
        stop() {
          if (stopped) return;
          stopped = true;
          sf.live--;
          sf.log.push('track.stop');
        },
      };
      const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
      return Promise.resolve(stream as unknown as MediaStream);
    };
    if (navigator.mediaDevices) {
      Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { configurable: true, writable: true, value: getUserMedia });
    } else {
      Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });
    }

    // ── MediaRecorder ──
    if (o.recorderTypes.length === 0) {
      Object.defineProperty(window, 'MediaRecorder', { configurable: true, writable: true, value: undefined });
    } else {
      class FakeMediaRecorder extends EventTarget {
        static isTypeSupported(t: string) {
          return o.recorderTypes.includes(t);
        }
        mimeType: string;
        state: 'inactive' | 'recording' = 'inactive';
        ondataavailable: ((e: Event) => void) | null = null;
        onstop: ((e: Event) => void) | null = null;
        onerror: ((e: Event) => void) | null = null;
        constructor(_stream: unknown, options?: { mimeType?: string }) {
          super();
          this.mimeType = options?.mimeType ?? o.recorderTypes[0]!;
        }
        start() {
          this.state = 'recording';
          sf.log.push(`mr.start:${this.mimeType}`);
        }
        stop() {
          if (this.state === 'inactive') return;
          this.state = 'inactive';
          sf.log.push('mr.stop');
          setTimeout(() => {
            const data = new Blob([new Uint8Array(2048).fill(7)], { type: this.mimeType });
            const ev = Object.assign(new Event('dataavailable'), { data });
            this.ondataavailable?.(ev);
            this.dispatchEvent(ev);
            const stop = new Event('stop');
            this.onstop?.(stop);
            this.dispatchEvent(stop);
          }, 20);
        }
      }
      Object.defineProperty(window, 'MediaRecorder', { configurable: true, writable: true, value: FakeMediaRecorder });
    }
  }, opts);
}

export function fakeState(page: Page): Promise<FakeState> {
  return page.evaluate(() => JSON.parse(JSON.stringify((window as unknown as { __sf: FakeState }).__sf)) as FakeState);
}

/** Queue recognition outcomes for the next sessions. */
export async function scriptRecognition(page: Page, ...outcomes: SrOutcome[]): Promise<void> {
  await page.evaluate((list) => {
    (window as unknown as { __sf: FakeState }).__sf.queue.push(...list);
  }, outcomes);
}

/** Queue getUserMedia outcomes: a DOMException name to reject with, or null to grant. */
export async function scriptGetUserMedia(page: Page, ...outcomes: (string | null)[]): Promise<void> {
  await page.evaluate((list) => {
    (window as unknown as { __sf: FakeState }).__sf.gumQueue.push(...list);
  }, outcomes);
}

/** Fires a result on the last recognition after it is over (it must change nothing). */
export async function fireLateResult(page: Page, text: string): Promise<void> {
  await page.evaluate((t) => {
    (window as unknown as { __rec?: { lateResult(t: string): void } }).__rec?.lateResult(t);
  }, text);
}

// ── Gemini endpoint ──────────────────────────────────────────────────────────

export type GeminiReply =
  | { transcript: string; delayMs?: number }
  | { status: number; body?: unknown; delayMs?: number }
  /** A 200 with this exact JSON body (e.g. a blocked prompt). */
  | { raw: unknown; delayMs?: number };

export interface GeminiCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
  /** Live mic tracks when the request arrived (must be 0: the mic is released before the upload). */
  liveAtRequest: number;
}

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'content-type, x-goog-api-key',
  'access-control-allow-methods': 'POST',
};

/** Answers https://generativelanguage.googleapis.com/** with scripted replies, recording every POST. */
export async function mockGemini(page: Page): Promise<{ calls: GeminiCall[]; replies: GeminiReply[] }> {
  const state = { calls: [] as GeminiCall[], replies: [] as GeminiReply[] };
  await page.route('https://generativelanguage.googleapis.com/**', async (route) => {
    const req: Request = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS, body: '' });
    let liveAtRequest = -1;
    try {
      liveAtRequest = await page.evaluate(() => (window as unknown as { __sf: FakeState }).__sf.live);
    } catch {
      /* page gone */
    }
    let body: unknown;
    try {
      body = req.postDataJSON();
    } catch {
      body = req.postData();
    }
    state.calls.push({ url: req.url(), method: req.method(), headers: await req.allHeaders(), body, liveAtRequest });
    const reply = state.replies.shift() ?? { transcript: '' };
    if (reply.delayMs) await new Promise((r) => setTimeout(r, reply.delayMs));
    try {
      if ('status' in reply) {
        return await route.fulfill({ status: reply.status, headers: CORS, json: reply.body ?? { error: { code: reply.status } } });
      }
      if ('raw' in reply) return await route.fulfill({ status: 200, headers: CORS, json: reply.raw });
    } catch {
      return; // the request was aborted while we waited
    }
    return route.fulfill({
      status: 200,
      headers: CORS,
      json: {
        candidates: [
          { content: { role: 'model', parts: [{ text: JSON.stringify({ transcript: reply.transcript }) }] }, finishReason: 'STOP' },
        ],
      },
    });
  });
  return state;
}

// ── Supabase data: a lesson and the settings row ─────────────────────────────

export const TEST_GEMINI_KEY = 'test-gemini-key';
export const LESSON_ID = '5e1f0000-0000-4000-8000-000000000006';

/**
 * Serves `lesson` as today's lesson and the settings row (with or without a
 * Gemini key). Register after recordSupabaseWrites() so these GETs win.
 */
export async function serveLessonAndSettings(
  page: Page,
  lesson: object,
  o: { geminiKey: string | null; speechModel?: string },
): Promise<void> {
  const settingsRow = {
    gemini_api_key: o.geminiKey,
    speech_model: o.speechModel ?? 'gemini-3.5-flash-lite',
    pc_keyboard: true,
    new_word_target: null,
    prefs: { soundEffects: false },
  };
  await page.route(`${FAKE_SUPABASE_URL}/rest/v1/**`, async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (req.method() !== 'GET') return route.fallback();
    const single = (req.headers()['accept'] ?? '').includes('vnd.pgrst.object');
    if (path === '/rest/v1/lessons') {
      return route.fulfill({ json: [{ id: LESSON_ID, for_date: '2026-01-01', status: 'ready', json: lesson }] });
    }
    if (path === '/rest/v1/settings') return route.fulfill({ json: single ? settingsRow : [settingsRow] });
    return route.fallback();
  });
  // The device cache too, so the key is there before the server answers.
  await page.addInitScript((row) => {
    localStorage.setItem(
      'kdf-settings',
      JSON.stringify({
        settings: {
          voiceName: null,
          speechRate: 0.9,
          pcKeyboard: true,
          physicalKeyMapping: true,
          geminiApiKey: row.gemini_api_key,
          speechModel: row.speech_model,
          newWordTarget: null,
          soundEffects: false,
        },
        voiceHistory: [],
        otherPrefs: {},
        dirty: false,
      }),
    );
  }, settingsRow);
}
