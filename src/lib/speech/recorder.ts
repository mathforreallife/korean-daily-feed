// Mic recording for the Gemini fallback (spec §1, §3.6).
//
// - startRecording must be called synchronously inside the tap handler: it
//   calls getUserMedia before returning.
// - Safari before 18.4 records only audio/mp4 (AAC); Chrome and newer Safari
//   record audio/webm;codecs=opus.
// - Every path (stop, abort, error, time limit, too short) stops all tracks, so
//   the mic indicator goes off and TTS returns to the loudspeaker.
// - echoCancellation stays on: with it off iOS routes output to the earpiece.

import type { SpeechEnv } from './env.ts';
import type { SpeechErrorCode } from './types.ts';

export const RECORDER_MIME_ORDER = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/mp4;codecs=mp4a.40.2',
  'audio/mp4',
  'audio/ogg;codecs=opus',
] as const;

export const RECORDING_CONSTRAINTS: MediaStreamConstraints = {
  audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 },
};

export const DEFAULT_RECORDING_MAX_MS = 8000;
export const DEFAULT_RECORDING_MIN_MS = 500;
export const DEFAULT_RECORDING_MIN_BYTES = 1000;
/** How long we wait for the recorder's `stop` event before giving up on it. */
export const RECORDER_STOP_GRACE_MS = 1500;

export type RecordingResult =
  | { ok: true; blob: Blob; mimeType: string; ms: number }
  | { ok: false; error: SpeechErrorCode; byUs?: boolean };

export interface Recording {
  result: Promise<RecordingResult>;
  /** Finish and keep the clip (the "Done" button). */
  stop(): void;
  /** Drop the clip (unmount, "Can't speak now", cancel). */
  abort(): void;
}

export interface RecordingOptions {
  maxMs?: number;
  minMs?: number;
  minBytes?: number;
  /** Injectable clock for tests; defaults to Date.now. */
  now?: () => number;
  /** Called once recording has actually started (after the mic permission prompt); the time limit runs from then. */
  onStarted?: () => void;
}

/** The first MIME type in RECORDER_MIME_ORDER this browser can record, or null. */
export function pickRecorderMime(isTypeSupported: (t: string) => boolean): string | null {
  for (const t of RECORDER_MIME_ORDER) {
    try {
      if (isTypeSupported(t)) return t;
    } catch {
      /* treat as unsupported */
    }
  }
  return null;
}

/** MIME to send to Gemini: webm→'audio/webm', mp4→'audio/m4a', ogg→'audio/ogg'; codecs stripped. */
export function geminiMimeFor(recorded: string): string {
  const base = (recorded.split(';')[0] ?? '').trim().toLowerCase();
  if (base === 'audio/webm' || base === 'video/webm') return 'audio/webm';
  if (base === 'audio/mp4' || base === 'video/mp4' || base === 'audio/x-m4a' || base === 'audio/m4a') return 'audio/m4a';
  if (base === 'audio/ogg' || base === 'application/ogg') return 'audio/ogg';
  return base || 'audio/webm';
}

/** Maps a getUserMedia rejection to our code. */
export function mapMediaError(err: unknown): SpeechErrorCode {
  const name = (err as { name?: unknown } | null)?.name;
  switch (name) {
    case 'NotAllowedError':
    case 'SecurityError':
    case 'PermissionDeniedError':
      return 'not-allowed';
    case 'NotFoundError':
    case 'OverconstrainedError':
    case 'DevicesNotFoundError':
      return 'no-mic';
    case 'NotReadableError':
    case 'AbortError':
    case 'TrackStartError':
      return 'mic-busy';
    default:
      return 'audio-capture';
  }
}

export function startRecording(
  env: Pick<SpeechEnv, 'getUserMedia' | 'MediaRecorder' | 'setTimeout' | 'clearTimeout'>,
  opts: RecordingOptions = {},
): Recording {
  const maxMs = opts.maxMs ?? DEFAULT_RECORDING_MAX_MS;
  const minMs = opts.minMs ?? DEFAULT_RECORDING_MIN_MS;
  const minBytes = opts.minBytes ?? DEFAULT_RECORDING_MIN_BYTES;
  const now = opts.now ?? (() => Date.now());

  let resolve!: (r: RecordingResult) => void;
  const result = new Promise<RecordingResult>((r) => (resolve = r));
  let settled = false;
  let stream: MediaStream | null = null;
  let recorder: MediaRecorder | null = null;
  let mimeType = '';
  let startedAt = 0;
  const chunks: Blob[] = [];
  let maxTimer: ReturnType<typeof setTimeout> | undefined;
  let graceTimer: ReturnType<typeof setTimeout> | undefined;
  let stopRequested = false;
  let released = false;

  const release = () => {
    if (released || !stream) return;
    released = true;
    try {
      stream.getTracks().forEach((t) => t.stop());
    } catch {
      /* nothing to stop */
    }
  };

  const settle = (r: RecordingResult) => {
    if (settled) return;
    settled = true;
    try {
      if (maxTimer !== undefined) env.clearTimeout(maxTimer);
      if (graceTimer !== undefined) env.clearTimeout(graceTimer);
      maxTimer = graceTimer = undefined;
      if (recorder) {
        recorder.ondataavailable = null;
        recorder.onstop = null;
        recorder.onerror = null;
      }
    } finally {
      release();
      resolve(r);
    }
  };

  const finish = () => {
    const ms = Math.max(0, now() - startedAt);
    const type = mimeType || chunks[0]?.type || '';
    const blob = new Blob(chunks, type ? { type } : undefined);
    if (ms < minMs || blob.size < minBytes) settle({ ok: false, error: 'no-speech' });
    else settle({ ok: true, blob, mimeType: type, ms });
  };

  const stopRecorder = () => {
    if (!recorder) return;
    try {
      if (recorder.state !== 'inactive') recorder.stop();
      else {
        finish();
        return;
      }
    } catch {
      finish();
      return;
    }
    if (graceTimer === undefined) {
      graceTimer = env.setTimeout(() => {
        graceTimer = undefined;
        if (!settled) finish();
      }, RECORDER_STOP_GRACE_MS);
    }
  };

  const MR = env.MediaRecorder;
  const gum = env.getUserMedia;
  const fail = (error: SpeechErrorCode): Recording => {
    settle({ ok: false, error });
    return { result, stop() {}, abort() {} };
  };
  if (!MR || !gum) return fail('unsupported');

  let mime: string | null = '';
  if (typeof MR.isTypeSupported === 'function') {
    mime = pickRecorderMime((t) => MR.isTypeSupported(t));
    if (mime === null) return fail('unsupported');
  }

  let request: Promise<MediaStream>;
  try {
    // Synchronous, inside the tap.
    request = gum(RECORDING_CONSTRAINTS);
  } catch (err) {
    return fail(mapMediaError(err));
  }

  request.then(
    (s) => {
      stream = s;
      if (settled) {
        // Aborted or stopped while the permission prompt was up.
        release();
        return;
      }
      try {
        recorder = mime ? new MR(s, { mimeType: mime }) : new MR(s);
        mimeType = recorder.mimeType || mime || '';
        recorder.ondataavailable = (e: BlobEvent) => {
          if (e.data && e.data.size > 0) chunks.push(e.data);
        };
        recorder.onstop = () => {
          if (!settled) finish();
        };
        recorder.onerror = () => settle({ ok: false, error: 'audio-capture' });
        recorder.start();
        startedAt = now();
      } catch {
        settle({ ok: false, error: 'unsupported' });
        return;
      }
      if (stopRequested) {
        stopRecorder();
        return;
      }
      try {
        opts.onStarted?.();
      } catch {
        /* the caller's problem, not the recording's */
      }
      maxTimer = env.setTimeout(() => {
        maxTimer = undefined;
        if (!settled) stopRecorder();
      }, maxMs);
    },
    (err) => settle({ ok: false, error: mapMediaError(err) }),
  );

  return {
    result,
    stop() {
      if (settled || stopRequested) return;
      stopRequested = true;
      if (maxTimer !== undefined) {
        env.clearTimeout(maxTimer);
        maxTimer = undefined;
      }
      if (recorder) stopRecorder();
      // No recorder yet: the stream callback sees stopRequested and finishes at once (too short → no-speech).
    },
    abort() {
      if (settled) return;
      const r = recorder;
      settle({ ok: false, error: 'aborted', byUs: true });
      try {
        if (r && r.state !== 'inactive') r.stop();
      } catch {
        /* already stopped */
      }
    },
  };
}
