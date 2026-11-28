// The browser's own speech recognition (Safari: Apple's service; Chrome:
// Google's servers), spec §1. One short, single-utterance session per tap.
//
// iOS rule: startBrowserRecognition must be called synchronously inside the tap
// handler (no `await` before it); it calls rec.start() before returning.
//
// WebKit quirks handled here:
// - `isFinal` is unreliable, so if `end` arrives with only interim results the
//   last interim text is used.
// - `end` sometimes never arrives after stop() or an error, so a 1500 ms grace
//   timer aborts and resolves with what we have.
// - Every tap creates a fresh recogniser, and the previous one is aborted
//   first (even if it has ended; abort() is then a no-op by the spec). On
//   iOS 27 often only the first session in a tab worked, and a fresh instance
//   after abort() helped (WebKit 326069).

import type { RecognitionCtor, RecognitionLike, Session, SpeechErrorCode, SpeechTimers, Transcription } from './types.ts';
import { cleanTranscript, cleanTranscripts } from './types.ts';

export const RECOGNITION_LANG = 'ko-KR';
export const DEFAULT_MAX_ALTERNATIVES = 5;
export const DEFAULT_RECOGNITION_MAX_MS = 10_000;
/** How long we wait for `end` after stop(), an error or the time limit. */
export const END_GRACE_MS = 1500;

export interface BrowserRecognitionOptions {
  lang?: 'ko-KR';
  maxAlternatives?: number;
  maxMs?: number;
  /** Live "hearing…" text (interim and final results so far). */
  onInterim?(text: string): void;
  onSpeechStart?(): void;
  timers?: SpeechTimers;
}

const PASS_THROUGH: ReadonlySet<string> = new Set([
  'no-speech',
  'aborted',
  'audio-capture',
  'network',
  'not-allowed',
  'service-not-allowed',
  'language-not-supported',
]);

/** Maps a SpeechRecognitionErrorEvent.error string to our code. */
export function mapRecognitionError(code: string | undefined | null): SpeechErrorCode {
  const c = String(code ?? '');
  if (PASS_THROUGH.has(c)) return c as SpeechErrorCode;
  if (c === 'phrases-not-supported' || c === 'bad-grammar') return 'service-not-allowed';
  return 'network';
}

/** Maps an exception thrown by `new Ctor()` or `rec.start()`. */
function mapStartException(err: unknown): SpeechErrorCode {
  const name = (err as { name?: unknown } | null)?.name;
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'not-allowed';
  if (name === 'InvalidStateError') return 'mic-busy';
  return 'unsupported';
}

interface Slot {
  final: boolean;
  alternatives: string[];
}

function readResults(e: SpeechRecognitionEvent, slots: Slot[]): void {
  const list = e.results;
  if (!list) return;
  const from = Math.max(0, Math.min(Number(e.resultIndex) || 0, list.length));
  for (let i = from; i < list.length; i++) {
    const r = list[i];
    if (!r) continue;
    const alternatives: string[] = [];
    for (let k = 0; k < r.length; k++) alternatives.push(String(r[k]?.transcript ?? ''));
    slots[i] = { final: r.isFinal === true, alternatives };
  }
}

function liveText(slots: Slot[]): string {
  return cleanTranscript(slots.map((s) => s?.alternatives[0] ?? '').join(' '));
}

/** The latest session's recogniser: retired (aborted) before the next one is created. */
let latest: { retire(): void } | null = null;

function retirePrevious(): void {
  const p = latest;
  latest = null;
  p?.retire();
}

/** Transcripts from final results only: the joined primary, plus alternatives when there is a single result. */
function finalTranscripts(slots: Slot[]): string[] {
  const finals = slots.filter((s) => s?.final);
  if (finals.length === 0) return [];
  if (finals.length === 1) return cleanTranscripts(finals[0]!.alternatives);
  return cleanTranscripts([finals.map((s) => s.alternatives[0] ?? '').join(' ')]);
}

export function startBrowserRecognition(ctor: RecognitionCtor, opts: BrowserRecognitionOptions = {}): Session {
  const timers: SpeechTimers = opts.timers ?? { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout };
  const maxMs = opts.maxMs ?? DEFAULT_RECOGNITION_MAX_MS;

  let resolve!: (t: Transcription) => void;
  const result = new Promise<Transcription>((r) => (resolve = r));
  let settled = false;
  const slots: Slot[] = [];
  let lastInterim = '';
  let error: SpeechErrorCode | null = null;
  let stopRequested = false;
  let maxTimer: ReturnType<typeof setTimeout> | undefined;
  let graceTimer: ReturnType<typeof setTimeout> | undefined;
  let rec: RecognitionLike | null = null;
  let aborted = false;

  /** rec.abort(), once. */
  const abortRec = () => {
    if (aborted || !rec) return;
    aborted = true;
    try {
      rec.abort();
    } catch {
      /* already ended */
    }
  };

  const clearTimers = () => {
    if (maxTimer !== undefined) timers.clearTimeout(maxTimer);
    if (graceTimer !== undefined) timers.clearTimeout(graceTimer);
    maxTimer = graceTimer = undefined;
  };

  const detach = () => {
    if (!rec) return;
    rec.onresult = null;
    rec.onerror = null;
    rec.onend = null;
    rec.onstart = null;
    if ('onspeechstart' in rec) rec.onspeechstart = null;
  };

  const settle = (t: Transcription) => {
    if (settled) return;
    settled = true;
    clearTimers();
    detach();
    resolve(t);
  };

  /** What we have so far: final results, else the last interim text (WebKit quirk), else the fallback error. */
  const outcome = (fallback: SpeechErrorCode): Transcription => {
    const finals = finalTranscripts(slots);
    if (finals.length > 0) return { ok: true, engine: 'browser', transcripts: finals };
    if (error) return { ok: false, error };
    if (lastInterim) return { ok: true, engine: 'browser', transcripts: [lastInterim] };
    return { ok: false, error: fallback };
  };

  /** After stop(), an error or the time limit: wait for `end`, then force it. */
  const armGrace = (fallback: SpeechErrorCode) => {
    if (settled || graceTimer !== undefined) return;
    graceTimer = timers.setTimeout(() => {
      graceTimer = undefined;
      if (settled) return;
      abortRec();
      settle(outcome(fallback));
    }, END_GRACE_MS);
  };

  // One recogniser at a time, and never reuse one: abort the last before creating the next.
  retirePrevious();
  const self = {
    retire() {
      if (!settled) settle({ ok: false, error: 'aborted', byUs: true });
      abortRec();
    },
  };
  latest = self;

  try {
    rec = new ctor();
    rec.lang = opts.lang ?? RECOGNITION_LANG;
    rec.continuous = false;
    rec.interimResults = true;
    rec.maxAlternatives = opts.maxAlternatives ?? DEFAULT_MAX_ALTERNATIVES;

    rec.onresult = (e) => {
      if (settled) return;
      readResults(e, slots);
      const text = liveText(slots);
      if (text) {
        lastInterim = text;
        opts.onInterim?.(text);
      }
    };
    rec.onspeechstart = () => {
      if (!settled) opts.onSpeechStart?.();
    };
    rec.onerror = (e) => {
      if (settled) return;
      let code = mapRecognitionError((e as { error?: string }).error);
      // Our own stop() can surface as 'aborted' when nothing was said.
      if (code === 'aborted' && stopRequested) code = 'no-speech';
      if (!error) error = code;
      // Resolve on `end`, so the next start never overlaps this one.
      armGrace(code);
    };
    rec.onend = () => {
      if (settled) return;
      settle(outcome('no-speech'));
    };
    rec.onstart = () => {};

    rec.start();
  } catch (err) {
    const code = mapStartException(err);
    abortRec();
    settle({ ok: false, error: code });
    return { result, stop() {}, abort() {} };
  }

  maxTimer = timers.setTimeout(() => {
    maxTimer = undefined;
    if (settled) return;
    stopRequested = true;
    try {
      rec?.stop();
    } catch {
      /* already ended */
    }
    armGrace('timeout');
  }, maxMs);

  return {
    result,
    stop() {
      if (settled || stopRequested) return;
      stopRequested = true;
      if (maxTimer !== undefined) {
        timers.clearTimeout(maxTimer);
        maxTimer = undefined;
      }
      try {
        rec?.stop();
      } catch {
        /* already ended */
      }
      armGrace('no-speech');
    },
    abort() {
      if (settled) return;
      settle({ ok: false, error: 'aborted', byUs: true });
      abortRec();
    },
  };
}
