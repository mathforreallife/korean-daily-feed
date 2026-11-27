import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  RECORDER_STOP_GRACE_MS,
  geminiMimeFor,
  mapMediaError,
  pickRecorderMime,
  startRecording,
} from './recorder.ts';
import type { SpeechEnv } from './env.ts';

const SAFARI_OLD = ['audio/mp4'];
const SAFARI_NEW = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'];
const CHROME = ['audio/webm;codecs=opus', 'audio/webm'];

class FakeTrack {
  live = true;
  stop() {
    this.live = false;
  }
}

class FakeStream {
  tracks = [new FakeTrack()];
  getTracks() {
    return this.tracks;
  }
}

/** A MediaRecorder stand-in. `dataSize` bytes are delivered on stop. */
function makeRecorder(types: string[], opts: { dataSize?: number; silentStop?: boolean } = {}) {
  const instances: FakeRecorder[] = [];
  class FakeRecorder {
    static isTypeSupported(t: string) {
      return types.includes(t);
    }
    state: 'inactive' | 'recording' = 'inactive';
    mimeType: string;
    ondataavailable: ((e: { data: Blob }) => void) | null = null;
    onstop: (() => void) | null = null;
    onerror: (() => void) | null = null;
    calls: string[] = [];
    constructor(
      public stream: FakeStream,
      o?: { mimeType?: string },
    ) {
      this.mimeType = o?.mimeType ?? '';
      instances.push(this);
    }
    start(timeslice?: number) {
      this.calls.push(timeslice === undefined ? 'start' : `start:${timeslice}`);
      this.state = 'recording';
    }
    stop() {
      this.calls.push('stop');
      this.state = 'inactive';
      if (opts.silentStop) return;
      this.ondataavailable?.({ data: new Blob([new Uint8Array(opts.dataSize ?? 4000)], { type: this.mimeType }) });
      this.onstop?.();
    }
    fail() {
      this.onerror?.();
    }
  }
  return { Ctor: FakeRecorder as unknown as typeof MediaRecorder, instances };
}

function makeEnv(types: string[], opts: { dataSize?: number; silentStop?: boolean; gum?: (c: MediaStreamConstraints) => Promise<MediaStream> } = {}) {
  const streams: FakeStream[] = [];
  const constraints: MediaStreamConstraints[] = [];
  const rec = makeRecorder(types, opts);
  const env: Pick<SpeechEnv, 'getUserMedia' | 'MediaRecorder' | 'setTimeout' | 'clearTimeout'> = {
    getUserMedia:
      opts.gum ??
      ((c) => {
        constraints.push(c);
        const s = new FakeStream();
        streams.push(s);
        return Promise.resolve(s as unknown as MediaStream);
      }),
    MediaRecorder: rec.Ctor,
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
  };
  const live = () => streams.flatMap((s) => s.tracks).filter((t) => t.live).length;
  return { env, streams, constraints, recorders: rec.instances, live };
}

let clock = 0;
const now = () => clock;
const flush = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

beforeEach(() => {
  clock = 0;
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('pickRecorderMime', () => {
  it('Safari before 18.4 records mp4 only', () => {
    expect(pickRecorderMime((t) => SAFARI_OLD.includes(t))).toBe('audio/mp4');
  });
  it('Safari 18.4+ and Chrome prefer webm/opus', () => {
    expect(pickRecorderMime((t) => SAFARI_NEW.includes(t))).toBe('audio/webm;codecs=opus');
    expect(pickRecorderMime((t) => CHROME.includes(t))).toBe('audio/webm;codecs=opus');
  });
  it('mp4 with the AAC codec string, ogg, and nothing', () => {
    expect(pickRecorderMime((t) => t === 'audio/mp4;codecs=mp4a.40.2' || t === 'audio/mp4')).toBe('audio/mp4;codecs=mp4a.40.2');
    expect(pickRecorderMime((t) => t.startsWith('audio/ogg'))).toBe('audio/ogg;codecs=opus');
    expect(pickRecorderMime(() => false)).toBeNull();
    expect(
      pickRecorderMime(() => {
        throw new Error('x');
      }),
    ).toBeNull();
  });
});

describe('geminiMimeFor', () => {
  it.each([
    ['audio/webm;codecs=opus', 'audio/webm'],
    ['audio/webm', 'audio/webm'],
    ['video/webm;codecs=opus', 'audio/webm'],
    ['audio/mp4', 'audio/m4a'],
    ['audio/mp4;codecs=mp4a.40.2', 'audio/m4a'],
    ['audio/x-m4a', 'audio/m4a'],
    ['audio/ogg;codecs=opus', 'audio/ogg'],
    ['audio/wav', 'audio/wav'],
    ['', 'audio/webm'],
  ])('%s → %s', (recorded, sent) => {
    expect(geminiMimeFor(recorded)).toBe(sent);
  });
});

describe('mapMediaError', () => {
  it.each([
    ['NotAllowedError', 'not-allowed'],
    ['SecurityError', 'not-allowed'],
    ['NotFoundError', 'no-mic'],
    ['OverconstrainedError', 'no-mic'],
    ['NotReadableError', 'mic-busy'],
    ['AbortError', 'mic-busy'],
    ['WeirdError', 'audio-capture'],
  ])('%s → %s', (name, code) => {
    expect(mapMediaError(Object.assign(new Error('x'), { name }))).toBe(code);
  });
});

describe('startRecording', () => {
  it('calls getUserMedia synchronously with echo cancellation on', () => {
    const { env, constraints } = makeEnv(CHROME);
    const r = startRecording(env, { now });
    expect(constraints).toEqual([{ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 } }]);
    r.abort();
  });

  it('records with the picked MIME, no timeslice, and returns the clip on stop; tracks stopped', async () => {
    const { env, recorders, live } = makeEnv(SAFARI_OLD);
    const r = startRecording(env, { now });
    await flush();
    expect(recorders[0]!.mimeType).toBe('audio/mp4');
    expect(recorders[0]!.calls).toEqual(['start']);
    expect(live()).toBe(1);
    clock = 2000;
    r.stop();
    const res = await r.result;
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.mimeType).toBe('audio/mp4');
      expect(res.blob.size).toBe(4000);
      expect(res.ms).toBe(2000);
    }
    expect(live()).toBe(0);
  });

  it('Chrome records webm/opus', async () => {
    const { env } = makeEnv(CHROME);
    const r = startRecording(env, { now });
    await flush();
    clock = 1500;
    r.stop();
    const res = await r.result;
    expect(res.ok && res.mimeType).toBe('audio/webm;codecs=opus');
  });

  it('stops at maxMs and stops the tracks', async () => {
    const { env, recorders, live } = makeEnv(CHROME);
    const r = startRecording(env, { now, maxMs: 8000 });
    await flush();
    clock = 8000;
    vi.advanceTimersByTime(8000);
    const res = await r.result;
    expect(res.ok).toBe(true);
    expect(recorders[0]!.calls).toEqual(['start', 'stop']);
    expect(live()).toBe(0);
  });

  it('too short → no-speech, tracks stopped', async () => {
    const { env, live } = makeEnv(CHROME);
    const r = startRecording(env, { now, minMs: 500 });
    await flush();
    clock = 300;
    r.stop();
    expect(await r.result).toEqual({ ok: false, error: 'no-speech' });
    expect(live()).toBe(0);
  });

  it('too small → no-speech', async () => {
    const { env, live } = makeEnv(CHROME, { dataSize: 200 });
    const r = startRecording(env, { now, minBytes: 1000 });
    await flush();
    clock = 3000;
    r.stop();
    expect(await r.result).toEqual({ ok: false, error: 'no-speech' });
    expect(live()).toBe(0);
  });

  it('abort → aborted byUs, tracks stopped, recorder stopped', async () => {
    const { env, recorders, live } = makeEnv(CHROME);
    const r = startRecording(env, { now });
    await flush();
    r.abort();
    expect(await r.result).toEqual({ ok: false, error: 'aborted', byUs: true });
    expect(recorders[0]!.calls).toEqual(['start', 'stop']);
    expect(live()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('abort while the permission prompt is up → tracks stopped when the stream arrives', async () => {
    let give!: (s: MediaStream) => void;
    const stream = new FakeStream();
    const { env, recorders } = makeEnv(CHROME, { gum: () => new Promise((r) => (give = r)) });
    const r = startRecording(env, { now });
    r.abort();
    expect(await r.result).toEqual({ ok: false, error: 'aborted', byUs: true });
    give(stream as unknown as MediaStream);
    await flush();
    expect(stream.tracks[0]!.live).toBe(false);
    expect(recorders).toHaveLength(0);
  });

  it('recorder error → audio-capture, tracks stopped', async () => {
    const { env, recorders, live } = makeEnv(CHROME);
    const r = startRecording(env, { now });
    await flush();
    (recorders[0] as unknown as { fail(): void }).fail();
    expect(await r.result).toEqual({ ok: false, error: 'audio-capture' });
    expect(live()).toBe(0);
  });

  it('recorder that never fires stop → gives up after the grace period, tracks stopped', async () => {
    const { env, live } = makeEnv(CHROME, { silentStop: true });
    const r = startRecording(env, { now });
    await flush();
    clock = 2000;
    r.stop();
    vi.advanceTimersByTime(RECORDER_STOP_GRACE_MS);
    expect(await r.result).toEqual({ ok: false, error: 'no-speech' });
    expect(live()).toBe(0);
  });

  it.each([
    ['NotAllowedError', 'not-allowed'],
    ['NotFoundError', 'no-mic'],
    ['NotReadableError', 'mic-busy'],
  ])('getUserMedia %s → %s', async (name, code) => {
    const { env } = makeEnv(CHROME, { gum: () => Promise.reject(Object.assign(new Error('x'), { name })) });
    expect(await startRecording(env, { now }).result).toEqual({ ok: false, error: code });
  });

  it('getUserMedia throwing synchronously is mapped too', async () => {
    const { env } = makeEnv(CHROME, {
      gum: () => {
        throw Object.assign(new Error('x'), { name: 'SecurityError' });
      },
    });
    expect(await startRecording(env, { now }).result).toEqual({ ok: false, error: 'not-allowed' });
  });

  it('no MediaRecorder, no getUserMedia or no MIME → unsupported without opening the mic', async () => {
    const a = makeEnv(CHROME);
    expect(await startRecording({ ...a.env, MediaRecorder: null }, { now }).result).toEqual({ ok: false, error: 'unsupported' });
    expect(await startRecording({ ...a.env, getUserMedia: null }, { now }).result).toEqual({ ok: false, error: 'unsupported' });
    const b = makeEnv([]);
    expect(await startRecording(b.env, { now }).result).toEqual({ ok: false, error: 'unsupported' });
    expect(a.constraints).toHaveLength(0);
    expect(b.constraints).toHaveLength(0);
  });

  it('calls onStarted only once the recorder has started (after the permission prompt)', async () => {
    let give!: (s: MediaStream) => void;
    const { env, recorders } = makeEnv(CHROME, { gum: () => new Promise((r) => (give = r)) });
    const started: string[] = [];
    const r = startRecording(env, { now, onStarted: () => started.push(recorders[0]?.state ?? 'none') });
    await flush();
    expect(started).toEqual([]);
    give(new FakeStream() as unknown as MediaStream);
    await flush();
    expect(started).toEqual(['recording']);
    r.abort();
  });

  it('never calls onStarted when aborted while the permission prompt is up', async () => {
    let give!: (s: MediaStream) => void;
    const { env } = makeEnv(CHROME, { gum: () => new Promise((r) => (give = r)) });
    const onStarted = vi.fn();
    const r = startRecording(env, { now, onStarted });
    r.abort();
    give(new FakeStream() as unknown as MediaStream);
    await flush();
    expect(onStarted).not.toHaveBeenCalled();
  });

  it('stop before the stream arrives → no-speech, tracks stopped', async () => {
    const { env, live } = makeEnv(CHROME);
    const r = startRecording(env, { now });
    r.stop();
    expect(await r.result).toEqual({ ok: false, error: 'no-speech' });
    expect(live()).toBe(0);
  });
});
