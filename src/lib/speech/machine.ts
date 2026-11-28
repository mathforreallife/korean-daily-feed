// The SpeakControls state machine as a pure reducer (spec §3, adjusted by
// PLAN §18). The component owns the side effects (the mic, Gemini, TTS) and
// feeds their outcomes in as events; this module decides what is shown and
// what is reported.
//
// PLAN §18:
// - up to 3 graded tries; a pass on ANY try is fully right (never partial);
// - right after the SECOND miss: 'explain' (what was heard vs the right
//   sentence, which sound was off, a tip, and the right pronunciation);
// - 3 misses → wrong;
// - "Skip, I said it" counts like a helped answer (helped, detail.self_graded).
// Spec §3.2: Gemini is offered after 2 errors in a row on the browser engine,
// or at once for errors that retrying can't fix.
//
// The iPhone Home Screen app (standalone): Safari's recogniser is used when it
// exists (env.ts), but it is undocumented there, so it gets a quicker way out:
// - audio-capture also offers Gemini at once there (and on any iPhone);
// - a session that heard nothing at all (no-speech or timeout, no interim
//   text: WebKit 321436, it can start and never give a result) offers Gemini
//   after the FIRST one when a key is usable, not after 2;
// - once SILENT_SWITCH_AFTER sessions in a row on the page load heard nothing
//   (`stuck`), the error says the recogniser didn't respond (not "speak
//   louder") and the add-a-key hint comes at once, also on a new exercise.

import { gradeSpoken, SPOKEN_MAX_CHARS, type SpokenBand, type SpokenGrade } from '../grading/spoken.ts';
import { SILENT_SWITCH_AFTER } from './sessionEngine.ts';
import type { Engine, SpeechErrorCode } from './types.ts';

export type SpeakVariant = 'answer' | 'practice';
export type ActiveEngine = 'browser' | 'gemini';

export type SpeakPhase =
  /** The mic button ("Tap and say it"). */
  | 'idle'
  /** The mic is open. */
  | 'listening'
  /** Gemini: the clip is recorded (mic released) and being checked. */
  | 'processing'
  /** First miss: "Almost!" / "Not quite." with the diff, then Try again. */
  | 'feedback'
  /** Second miss (PLAN §18): the explanation and the right pronunciation, then the last try. */
  | 'explain'
  /** A speech error: the friendly message, Try again, the Gemini offer, Skip. */
  | 'error'
  /** No engine at all: the self-graded "I couldn't" / "I said it" buttons. */
  | 'manual'
  /** Finished (reported once), or disabled before finishing. */
  | 'done';

/** Why there is no engine (manual mode). */
export type ManualReason =
  /** The iPhone Home Screen app without a recogniser, and no Gemini key saved. */
  | 'home-screen'
  /** No speech recognition here, and no Gemini key saved. */
  | 'no-recognition'
  /** No speech recognition and no way to record audio. */
  | 'no-engine'
  /** No speech recognition, and Gemini refused the saved key (or model, or region) on this page load. */
  | 'key-refused'
  /** No speech recognition, a key is saved, but Gemini was turned off after an error (the mic was blocked). */
  | 'gemini-off'
  /** No speech recognition, and recording failed on this page load in a way retrying can't fix. */
  | 'recording-broken';

/**
 * What the error screen offers besides Try again and Skip (spec §3.2):
 * the Gemini button, the "add a free key" hint, or (a key is saved but Gemini
 * refused it on this page load) the "check your key" hint.
 */
export type FallbackOffer = 'gemini' | 'no-key' | 'key-refused' | null;

export type SpeakOutcome = 'correct' | 'wrong' | 'self' | 'self-no' | 'cancelled';

export const MAX_SPEAK_TRIES = 3;
/** Errors in a row on the browser engine before Gemini is offered (PLAN §5). */
export const OFFER_AFTER_ERRORS = 2;
/** Errors that retrying can't fix: Gemini is offered at once (PLAN §18). */
export const IMMEDIATE_OFFER_CODES: readonly SpeechErrorCode[] = [
  'service-not-allowed',
  'language-not-supported',
  'unsupported',
  'not-allowed',
];
/** Also offered at once in the Home Screen app and on any iPhone (the recogniser's own mic failed). */
export const IMMEDIATE_OFFER_CODES_IOS: readonly SpeechErrorCode[] = [...IMMEDIATE_OFFER_CODES, 'audio-capture'];
/** Browser errors that mean nothing was heard at all (when no interim text came either). */
export const SILENT_CODES: readonly SpeechErrorCode[] = ['no-speech', 'timeout'];
/** Gemini errors that turn Gemini off for the session (spec §3.2). */
export const GEMINI_DISABLING_CODES: readonly SpeechErrorCode[] = ['gemini-key', 'gemini-model', 'gemini-region'];
/** Recording errors that mean this page can't record at all (no mic, no recorder). */
export const RECORDING_BROKEN_CODES: readonly SpeechErrorCode[] = ['no-mic', 'unsupported'];
/** Gemini errors after which later exercises start on the browser engine again. */
export const GEMINI_SESSION_CLEARING_CODES: readonly SpeechErrorCode[] = [
  ...GEMINI_DISABLING_CODES,
  ...RECORDING_BROKEN_CODES,
  'not-allowed',
  'gemini-quota',
];
/** At most this many error codes go into the attempt's detail. */
export const MAX_DETAIL_ERRORS = 5;
const MAX_KEPT_ERRORS = 20;

export interface SpeakContext {
  /** Every accepted answer. */
  expected: readonly string[];
  variant?: SpeakVariant;
  /** The browser has a speech recogniser here. */
  browserOk: boolean;
  /** getUserMedia and MediaRecorder exist (needed for Gemini). */
  canRecord: boolean;
  /** A Gemini key is saved and Gemini hasn't refused it on this page load. */
  hasKey: boolean;
  /** A Gemini key is saved but Gemini refused it (or the model, or the region) on this page load. */
  keyRefused?: boolean;
  /** Running as a Home Screen web app. */
  standalone: boolean;
  /** iPhone or iPad. */
  isIOS?: boolean;
  /** Recording failed earlier on this page load in a way retrying can't fix (sessionEngine.ts). */
  recordingBroken?: boolean;
  /** The engine chosen earlier on this page load (sessionEngine.ts). */
  sessionEngine: ActiveEngine | null;
  /** Already answered when shown: read-only from the start. */
  disabled?: boolean;
}

/** One graded try. */
export interface SpeakTry {
  engine: ActiveEngine;
  grade: SpokenGrade;
}

export interface SpeakState {
  phase: SpeakPhase;
  variant: SpeakVariant;
  expected: readonly string[];
  browserOk: boolean;
  canRecord: boolean;
  hasKey: boolean;
  keyRefused: boolean;
  standalone: boolean;
  isIOS: boolean;
  /** Recording can't work on this page load (no mic, no usable recorder). */
  recordingBroken: boolean;
  /** Gemini refused the key/model/region, or the mic was blocked for recording. */
  geminiOff: boolean;
  /** The engine the next mic tap uses; null when none can be used. */
  engine: ActiveEngine | null;
  /** The engine of the running (or last) session. */
  listeningEngine: ActiveEngine | null;
  /** The phase to return to when listening is cancelled. */
  resume: SpeakPhase;
  /** Graded tries (empty transcripts and errors don't count). */
  tries: number;
  /** Errors in a row; reset by anything heard. */
  errStreak: number;
  /** Every error so far, oldest first. */
  errors: SpeechErrorCode[];
  /** The error being shown. */
  error: SpeechErrorCode | null;
  /**
   * Home Screen app: the error shown is the SILENT_SWITCH_AFTER-th (or later)
   * browser session in a row on this page load that heard nothing at all, so
   * the recogniser itself is likely not responding (WebKit 321436/326069).
   */
  stuck: boolean;
  offer: FallbackOffer;
  /** Live text while listening. */
  interim: string;
  /** Done was tapped; waiting for the final result. */
  stopping: boolean;
  /** Gemini: the tap asked for the mic, and recording hasn't started yet (the permission prompt). */
  waitingForMic: boolean;
  /** The latest graded try. */
  last: SpeakTry | null;
  /** The graded try with the highest similarity (the earlier one on a tie). */
  best: SpeakTry | null;
  outcome: SpeakOutcome | null;
  manualReason: ManualReason | null;
}

export type SpeakEvent =
  /** The mic was started (synchronously, in the tap handler) with this engine. */
  | { type: 'START'; engine: ActiveEngine }
  | { type: 'INTERIM'; text: string }
  /** The Done button: finish listening and grade what was said. */
  | { type: 'DONE_TAP' }
  /** Gemini: the recorder has started (after the mic permission); the time limit runs from now. */
  | { type: 'MIC_OPEN' }
  /** Gemini: the clip is recorded and the mic released; uploading. */
  | { type: 'RECORDED' }
  /**
   * Cancel while listening or checking: back where it was, no try, no error.
   * A practice mic that was retrying after an error goes back to plain "Say it".
   */
  | { type: 'CANCEL' }
  | { type: 'RESULT'; engine: ActiveEngine; transcripts: readonly string[] }
  /**
   * heard: something came back (interim text, or a transcript that graded
   * empty), so a no-speech/timeout is not a "heard nothing at all" failure.
   */
  | {
      type: 'ERROR';
      engine: ActiveEngine;
      error: SpeechErrorCode;
      byUs?: boolean;
      heard?: boolean;
      /** Browser sessions in a row on this page load that heard nothing at all, this one included (sessionEngine.ts). */
      silentRun?: number;
    }
  /** "Skip, I said it" / "I said it" (said: true) or "I couldn't" (said: false). */
  | { type: 'SELF'; said: boolean }
  /** Settings changed while shown (a key was added or removed). */
  | { type: 'CONTEXT'; hasKey: boolean; keyRefused?: boolean }
  /** The exercise was answered or left: stop without reporting. */
  | { type: 'DISABLE' };

/** What SpeakControls reports; structurally an ExerciseResult (player/contract.ts). */
export interface SpeakResult {
  correct: boolean;
  answer: string;
  selfGraded?: boolean;
  helped?: boolean;
  detail: SpeakDetail;
}

/** attempts.detail for a spoken answer (spec §2, well under 8000 bytes). */
export type SpeakDetail = {
  engine: Engine;
  heard: string;
  similarity: number;
  band: SpokenBand | 'none';
  tries: number;
  best_expected: string;
  errors: SpeechErrorCode[];
  self_graded?: true;
};

// ── helpers ──────────────────────────────────────────────────────────────────

function geminiReady(s: Pick<SpeakState, 'hasKey' | 'canRecord' | 'geminiOff'>): boolean {
  return s.hasKey && s.canRecord && !s.geminiOff;
}

/** Which engine to use: the session's choice if it still works, else browser, else Gemini, else none. */
function pickEngine(
  s: Pick<SpeakState, 'browserOk' | 'hasKey' | 'canRecord' | 'geminiOff'>,
  preferred: ActiveEngine | null,
): ActiveEngine | null {
  if (preferred === 'gemini' && geminiReady(s)) return 'gemini';
  if (preferred === 'browser' && s.browserOk) return 'browser';
  if (s.browserOk) return 'browser';
  if (geminiReady(s)) return 'gemini';
  return null;
}

/**
 * Why there is no engine. Only 'home-screen' and 'no-recognition' suggest
 * adding a key, so it never says "add a key" when one is saved.
 */
function manualReasonOf(
  s: Pick<SpeakState, 'canRecord' | 'recordingBroken' | 'hasKey' | 'keyRefused' | 'geminiOff' | 'standalone'>,
): ManualReason {
  if (s.recordingBroken) return 'recording-broken';
  if (!s.canRecord) return 'no-engine';
  if (s.keyRefused) return 'key-refused';
  if (s.hasKey && s.geminiOff) return 'gemini-off';
  if (s.standalone) return 'home-screen';
  return 'no-recognition';
}

/** The phase to rest in when nothing is running (idle, or manual when no engine is left). */
function restingPhase(s: SpeakState): SpeakState {
  if (s.engine !== null) return s;
  return { ...s, phase: 'manual', manualReason: manualReasonOf(s) };
}

function better(a: SpeakTry | null, b: SpeakTry): SpeakTry {
  return a === null || b.grade.similarity > a.grade.similarity + 1e-9 ? b : a;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

// ── public API ───────────────────────────────────────────────────────────────

export function initialSpeakState(ctx: SpeakContext): SpeakState {
  const base: SpeakState = {
    phase: 'idle',
    variant: ctx.variant ?? 'answer',
    expected: ctx.expected,
    browserOk: ctx.browserOk,
    canRecord: ctx.canRecord,
    hasKey: ctx.hasKey,
    keyRefused: ctx.keyRefused === true && !ctx.hasKey,
    standalone: ctx.standalone,
    isIOS: ctx.isIOS === true,
    recordingBroken: ctx.recordingBroken === true,
    geminiOff: false,
    engine: null,
    listeningEngine: null,
    resume: 'idle',
    tries: 0,
    errStreak: 0,
    errors: [],
    error: null,
    stuck: false,
    offer: null,
    interim: '',
    stopping: false,
    waitingForMic: false,
    last: null,
    best: null,
    outcome: null,
    manualReason: null,
  };
  const engine = pickEngine(base, ctx.sessionEngine);
  const s = restingPhase({ ...base, engine });
  return ctx.disabled ? speakReducer(s, { type: 'DISABLE' }) : s;
}

/** True while the mic is open or Gemini is checking. */
export function isBusy(s: SpeakState): boolean {
  return s.phase === 'listening' || s.phase === 'processing';
}

/** The engine a mic tap ("Tap and say it", "Try again") starts, or null when the mic can't be used. */
export function engineForTap(s: SpeakState): ActiveEngine | null {
  if (s.phase === 'done' || s.phase === 'manual' || isBusy(s)) return null;
  if (s.variant === 'answer' && s.tries >= MAX_SPEAK_TRIES) return null;
  return s.engine;
}

/** True when "Check with Gemini instead" can start a recording now. */
export function canUseGemini(s: SpeakState): boolean {
  return s.phase === 'error' && s.offer === 'gemini' && geminiReady(s);
}

/** "Skip, I said it" is shown from the first error or miss on (answer variant only). */
export function canSkip(s: SpeakState): boolean {
  if (s.variant !== 'answer') return false;
  if (s.phase === 'error' || s.phase === 'feedback' || s.phase === 'explain') return true;
  return s.phase === 'idle' && (s.tries > 0 || s.errors.length > 0);
}

/**
 * True when a browser session heard nothing at all: no-speech or timeout,
 * with no interim text and nothing that graded empty.
 */
export function isSilentFailure(code: SpeechErrorCode, heard = false): boolean {
  return !heard && SILENT_CODES.includes(code);
}

/** True when this browser error offers Gemini at once (it can't be fixed by trying again). */
export function offersAtOnce(code: SpeechErrorCode, s: Pick<SpeakState, 'standalone' | 'isIOS'>): boolean {
  return (s.standalone || s.isIOS ? IMMEDIATE_OFFER_CODES_IOS : IMMEDIATE_OFFER_CODES).includes(code);
}

/** True when this error should switch Gemini off for the session. */
export function disablesGemini(code: SpeechErrorCode): boolean {
  return GEMINI_DISABLING_CODES.includes(code);
}

/** True when this Gemini-path error means the page can't record at all (later exercises don't try). */
export function breaksRecording(code: SpeechErrorCode): boolean {
  return RECORDING_BROKEN_CODES.includes(code);
}

/**
 * True when, after this Gemini-path error, later exercises should start on the
 * browser engine again instead of Gemini (the page-level engine choice is
 * cleared). Gemini is chosen for the page only after it has worked.
 */
export function clearsGeminiSession(code: SpeechErrorCode): boolean {
  return GEMINI_SESSION_CLEARING_CODES.includes(code);
}

/**
 * The add-a-key (or check-your-key) hint can help with this browser error.
 * Not for a blocked mic: Gemini records with the same mic permission, and the
 * fix is to allow it (the message says how).
 */
function keyHintHelps(code: SpeechErrorCode): boolean {
  return code !== 'not-allowed';
}

function noKeyOffer(s: Pick<SpeakState, 'keyRefused'>): FallbackOffer {
  return s.keyRefused ? 'key-refused' : 'no-key';
}

/** Tries left after the current one (for "Try again (N left)"). */
export function triesLeft(s: SpeakState): number {
  return Math.max(0, MAX_SPEAK_TRIES - s.tries);
}

export function speakReducer(s: SpeakState, ev: SpeakEvent): SpeakState {
  switch (ev.type) {
    case 'START': {
      const ok =
        s.phase === 'idle' ||
        s.phase === 'feedback' ||
        s.phase === 'explain' ||
        s.phase === 'error';
      if (!ok) return s;
      if (s.variant === 'answer' && s.tries >= MAX_SPEAK_TRIES) return s;
      if (ev.engine === 'gemini' && !geminiReady(s)) return s;
      if (ev.engine === 'browser' && !s.browserOk) return s;
      return {
        ...s,
        phase: 'listening',
        resume: s.phase,
        engine: ev.engine,
        listeningEngine: ev.engine,
        interim: '',
        stopping: false,
        waitingForMic: ev.engine === 'gemini',
      };
    }

    case 'MIC_OPEN':
      if (s.phase !== 'listening' || !s.waitingForMic) return s;
      return { ...s, waitingForMic: false };

    case 'INTERIM':
      if (s.phase !== 'listening') return s;
      return { ...s, interim: ev.text };

    case 'DONE_TAP':
      if (s.phase !== 'listening') return s;
      return { ...s, stopping: true };

    case 'RECORDED':
      if (s.phase !== 'listening' || s.listeningEngine !== 'gemini') return s;
      return { ...s, phase: 'processing', stopping: false, waitingForMic: false };

    case 'CANCEL':
      if (!isBusy(s)) return s;
      if (s.variant === 'practice' && s.resume === 'error') {
        return restingPhase({ ...s, phase: 'idle', error: null, offer: null, interim: '', stopping: false, waitingForMic: false });
      }
      return { ...s, phase: s.resume, interim: '', stopping: false, waitingForMic: false };

    case 'RESULT': {
      if (!isBusy(s) || ev.engine !== s.listeningEngine) return s;
      const grade = gradeSpoken(ev.transcripts, s.expected);
      if (grade.band === 'empty') {
        return speakReducer(s, { type: 'ERROR', engine: ev.engine, error: 'no-speech', heard: true });
      }
      const attempt: SpeakTry = { engine: ev.engine, grade };
      const tries = s.tries + 1;
      const heard: SpeakState = {
        ...s,
        tries,
        errStreak: 0,
        error: null,
        offer: null,
        interim: '',
        stopping: false,
        waitingForMic: false,
        last: attempt,
        best: better(s.best, attempt),
        stuck: false,
      };
      if (s.variant === 'practice') return { ...heard, phase: 'feedback' };
      if (grade.band === 'correct') return { ...heard, phase: 'done', outcome: 'correct' };
      if (tries >= MAX_SPEAK_TRIES) return { ...heard, phase: 'done', outcome: 'wrong' };
      return { ...heard, phase: tries === 2 ? 'explain' : 'feedback' };
    }

    case 'ERROR': {
      if (!isBusy(s) || ev.engine !== s.listeningEngine) return s;
      // We aborted it ourselves (cancel, unmount): not shown, not counted.
      if (ev.byUs) return speakReducer(s, { type: 'CANCEL' });
      const code = ev.error;
      const errors = [...s.errors, code].slice(-MAX_KEPT_ERRORS);
      const errStreak = s.errStreak + 1;
      let { browserOk, canRecord, geminiOff, recordingBroken } = s;
      if (ev.engine === 'browser' && (code === 'unsupported' || code === 'language-not-supported')) {
        browserOk = false; // retrying the browser can't help
      }
      if (ev.engine === 'gemini') {
        if (disablesGemini(code) || code === 'not-allowed') geminiOff = true;
        if (code === 'no-mic' || code === 'unsupported') {
          canRecord = false;
          recordingBroken = true;
        }
      }
      let next: SpeakState = {
        ...s,
        phase: 'error',
        resume: 'error',
        errors,
        errStreak,
        error: code,
        interim: '',
        stopping: false,
        waitingForMic: false,
        browserOk,
        canRecord,
        geminiOff,
        recordingBroken,
        stuck: false,
        offer: null,
      };
      // A browser that stopped working (no recogniser, no Korean) leaves no
      // engine: Gemini is offered, never started without its own tap. Gemini
      // switched off (refused, mic blocked, no mic) falls back to the browser,
      // and so does a used-up free quota when the browser can check speech.
      let engine: ActiveEngine | null;
      if (ev.engine === 'browser') engine = browserOk ? 'browser' : null;
      else if (code === 'gemini-quota' && browserOk) engine = 'browser';
      else engine = geminiReady(next) ? 'gemini' : browserOk ? 'browser' : null;
      next = { ...next, engine };
      if (ev.engine === 'browser') {
        // Home Screen app: a session that heard nothing at all may be the
        // "starts but never gives a result" bug, so Gemini comes at once.
        const silentHere = s.standalone && isSilentFailure(code, ev.heard === true || s.interim !== '');
        // Silent again and again on this page load: the recogniser isn't
        // responding, so the way out comes at once, also without a key.
        const stuck = silentHere && (ev.silentRun ?? 0) >= SILENT_SWITCH_AFTER;
        const offerNow = offersAtOnce(code, s) || errStreak >= OFFER_AFTER_ERRORS || stuck;
        next = { ...next, stuck };
        if (geminiReady(next) && (offerNow || silentHere)) next = { ...next, offer: 'gemini' };
        else if (offerNow && keyHintHelps(code) && !next.hasKey && next.canRecord && !next.geminiOff) {
          next = { ...next, offer: noKeyOffer(next) };
        }
      }
      return next;
    }

    case 'SELF': {
      if (s.variant !== 'answer' || s.phase === 'done' || isBusy(s)) return s;
      return { ...s, phase: 'done', outcome: ev.said ? 'self' : 'self-no', interim: '', stopping: false, waitingForMic: false };
    }

    case 'CONTEXT': {
      const keyRefused = ev.keyRefused === true && !ev.hasKey;
      if ((ev.hasKey === s.hasKey && keyRefused === s.keyRefused) || s.phase === 'done') return s;
      const next: SpeakState = { ...s, hasKey: ev.hasKey, keyRefused };
      if (isBusy(s)) return next;
      const engine = pickEngine(next, s.engine);
      if (s.phase === 'manual') {
        return engine === null
          ? { ...next, manualReason: manualReasonOf(next) }
          : { ...next, engine, phase: 'idle', manualReason: null };
      }
      // Only the plain mic screen turns into manual mode; an error or a miss stays
      // on screen (with Skip) when no engine is left.
      if (s.phase === 'idle' && engine === null) return restingPhase({ ...next, engine });
      let offer = next.offer;
      if (s.phase === 'error' && offer === 'gemini' && !geminiReady(next)) {
        offer = next.canRecord && (s.error === null || keyHintHelps(s.error)) ? noKeyOffer(next) : null;
      }
      else if (s.phase === 'error' && (offer === 'no-key' || offer === 'key-refused')) {
        offer = geminiReady(next) ? 'gemini' : noKeyOffer(next);
      }
      return { ...next, engine, offer };
    }

    case 'DISABLE':
      if (s.phase === 'done') return s;
      return { ...s, phase: 'done', outcome: 'cancelled', interim: '', stopping: false, waitingForMic: false };
  }
}

/**
 * What to report once the state is 'done' (null otherwise, for the practice
 * variant, and when disabled before finishing). The component calls it once,
 * guarded by a ref.
 */
export function resultFor(s: SpeakState): SpeakResult | null {
  if (s.phase !== 'done' || s.variant !== 'answer') return null;
  const best = s.outcome === 'correct' ? s.last : s.best;
  const heard = (best?.grade.heard ?? '').slice(0, SPOKEN_MAX_CHARS);
  const base: Omit<SpeakDetail, 'engine'> = {
    heard,
    similarity: round2(best?.grade.similarity ?? 0),
    band: best?.grade.band ?? 'none',
    tries: s.tries,
    best_expected: best?.grade.best ?? s.expected[0] ?? '',
    errors: s.errors.slice(-MAX_DETAIL_ERRORS),
  };
  switch (s.outcome) {
    case 'correct':
      return { correct: true, answer: heard, detail: { engine: best?.engine ?? 'browser', ...base } };
    case 'wrong':
      return { correct: false, answer: heard, detail: { engine: best?.engine ?? 'browser', ...base } };
    case 'self':
      // PLAN §18: "Skip, I said it" counts like a helped answer.
      return {
        correct: true,
        answer: '',
        selfGraded: true,
        helped: true,
        detail: { engine: 'self', ...base, self_graded: true },
      };
    case 'self-no':
      return { correct: false, answer: '', selfGraded: true, detail: { engine: 'self', ...base, self_graded: true } };
    default:
      return null;
  }
}

// ── one mic at a time ────────────────────────────────────────────────────────

export { abortActiveMic, claimMic, micClaimed } from './micLock.ts';
