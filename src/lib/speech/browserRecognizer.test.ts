import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  END_GRACE_MS,
  mapRecognitionError,
  startBrowserRecognition,
} from './browserRecognizer.ts';
import type { RecognitionLike } from './types.ts';

/** A scriptable SpeechRecognition stand-in. */
class FakeRecognition extends EventTarget implements RecognitionLike {
  static instances: FakeRecognition[] = [];
  static throwOnStart: unknown = null;
  lang = '';
  continuous = true;
  interimResults = false;
  maxAlternatives = 1;
  onresult: ((e: SpeechRecognitionEvent) => void) | null = null;
  onerror: ((e: SpeechRecognitionErrorEvent) => void) | null = null;
  onend: ((e: Event) => void) | null = null;
  onstart: ((e: Event) => void) | null = null;
  onspeechstart: ((e: Event) => void) | null = null;
  calls: string[] = [];

  constructor() {
    super();
    FakeRecognition.instances.push(this);
  }
  start() {
    this.calls.push('start');
    if (FakeRecognition.throwOnStart) throw FakeRecognition.throwOnStart;
  }
  stop() {
    this.calls.push('stop');
  }
  abort() {
    this.calls.push('abort');
  }

  /** results: one entry per result: [isFinal, ...alternatives]. */
  emitResult(results: Array<[boolean, ...string[]]>, resultIndex = 0) {
    const list = results.map(([isFinal, ...alts]) => {
      const r: Record<number, { transcript: string; confidence: number }> & { isFinal: boolean; length: number } = {
        isFinal,
        length: alts.length,
      };
      alts.forEach((t, k) => (r[k] = { transcript: t, confidence: 0.9 }));
      return r;
    });
    const e = Object.assign(new Event('result'), { resultIndex, results: Object.assign(list, { length: list.length }) });
    this.onresult?.(e as unknown as SpeechRecognitionEvent);
  }
  emitError(error: string) {
    const e = Object.assign(new Event('error'), { error, message: '' });
    this.onerror?.(e as unknown as SpeechRecognitionErrorEvent);
  }
  emitEnd() {
    this.onend?.(new Event('end'));
  }
  emitSpeechStart() {
    this.onspeechstart?.(new Event('speechstart'));
  }
}

const last = () => FakeRecognition.instances[FakeRecognition.instances.length - 1]!;
const timers = () => ({ setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout });

beforeEach(() => {
  FakeRecognition.instances = [];
  FakeRecognition.throwOnStart = null;
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('startBrowserRecognition', () => {
  it('sets ko-KR, single-shot, interim results and 5 alternatives, and starts synchronously', () => {
    const s = startBrowserRecognition(FakeRecognition, { timers: timers() });
    const rec = last();
    // start() already happened before the function returned.
    expect(rec.calls).toEqual(['start']);
    expect(rec.lang).toBe('ko-KR');
    expect(rec.continuous).toBe(false);
    expect(rec.interimResults).toBe(true);
    expect(rec.maxAlternatives).toBe(5);
    s.abort();
  });

  it('honours maxAlternatives', () => {
    startBrowserRecognition(FakeRecognition, { maxAlternatives: 3, timers: timers() }).abort();
    expect(last().maxAlternatives).toBe(3);
  });

  it('final result gives the transcript and its alternatives, NFC and trimmed', async () => {
    const interim: string[] = [];
    const s = startBrowserRecognition(FakeRecognition, { onInterim: (t) => interim.push(t), timers: timers() });
    const rec = last();
    rec.emitResult([[false, '저는']]);
    // Decomposed jamo input must come back NFC.
    const nfd = '저는 학생이에요'.normalize('NFD');
    rec.emitResult([[true, ` ${nfd} `, '저는 학생이예요', '저는 학생이에요', '']]);
    rec.emitEnd();
    expect(await s.result).toEqual({ ok: true, engine: 'browser', transcripts: ['저는 학생이에요', '저는 학생이예요'] });
    expect(interim).toEqual(['저는', '저는 학생이에요']);
  });

  it('joins several final results into one primary transcript', async () => {
    const s = startBrowserRecognition(FakeRecognition, { timers: timers() });
    const rec = last();
    rec.emitResult([[true, '커피', '코피'], [true, '두 잔 주세요']]);
    rec.emitEnd();
    expect(await s.result).toEqual({ ok: true, engine: 'browser', transcripts: ['커피 두 잔 주세요'] });
  });

  it('accumulates results delivered one index at a time', async () => {
    const s = startBrowserRecognition(FakeRecognition, { timers: timers() });
    const rec = last();
    rec.emitResult([[true, '커피']]);
    // A browser that sends only the changed slot at resultIndex 1.
    const e = Object.assign(new Event('result'), {
      resultIndex: 1,
      results: Object.assign([undefined, Object.assign({ 0: { transcript: '주세요' } }, { isFinal: true, length: 1 })], { length: 2 }),
    });
    rec.onresult?.(e as unknown as SpeechRecognitionEvent);
    rec.emitEnd();
    expect(await s.result).toEqual({ ok: true, engine: 'browser', transcripts: ['커피 주세요'] });
  });

  it('uses the last interim text when end arrives with only interim results (WebKit)', async () => {
    const s = startBrowserRecognition(FakeRecognition, { timers: timers() });
    const rec = last();
    rec.emitResult([[false, '물']]);
    rec.emitResult([[false, '물 주세요']]);
    rec.emitEnd();
    expect(await s.result).toEqual({ ok: true, engine: 'browser', transcripts: ['물 주세요'] });
  });

  it('end without results → no-speech', async () => {
    const s = startBrowserRecognition(FakeRecognition, { timers: timers() });
    last().emitEnd();
    expect(await s.result).toEqual({ ok: false, error: 'no-speech' });
  });

  it('calls onSpeechStart', () => {
    const onSpeechStart = vi.fn();
    const s = startBrowserRecognition(FakeRecognition, { onSpeechStart, timers: timers() });
    last().emitSpeechStart();
    expect(onSpeechStart).toHaveBeenCalledTimes(1);
    s.abort();
  });

  it.each([
    ['no-speech', 'no-speech'],
    ['aborted', 'aborted'],
    ['audio-capture', 'audio-capture'],
    ['network', 'network'],
    ['not-allowed', 'not-allowed'],
    ['service-not-allowed', 'service-not-allowed'],
    ['language-not-supported', 'language-not-supported'],
    ['phrases-not-supported', 'service-not-allowed'],
    ['bad-grammar', 'service-not-allowed'],
    ['something-new', 'network'],
  ])('error %s → %s, resolved only on end', async (raw, mapped) => {
    const s = startBrowserRecognition(FakeRecognition, { timers: timers() });
    const rec = last();
    let done = false;
    void s.result.then(() => (done = true));
    rec.emitError(raw);
    await Promise.resolve();
    expect(done).toBe(false);
    rec.emitEnd();
    expect(await s.result).toEqual({ ok: false, error: mapped });
    expect(mapRecognitionError(raw)).toBe(mapped);
  });

  it('error without a following end resolves after the grace period, with abort()', async () => {
    const s = startBrowserRecognition(FakeRecognition, { timers: timers() });
    const rec = last();
    rec.emitError('network');
    vi.advanceTimersByTime(END_GRACE_MS);
    expect(await s.result).toEqual({ ok: false, error: 'network' });
    expect(rec.calls).toContain('abort');
  });

  it('a final result survives a later error', async () => {
    const s = startBrowserRecognition(FakeRecognition, { timers: timers() });
    const rec = last();
    rec.emitResult([[true, '안녕하세요']]);
    rec.emitError('no-speech');
    rec.emitEnd();
    expect(await s.result).toEqual({ ok: true, engine: 'browser', transcripts: ['안녕하세요'] });
  });

  it('maxMs → stop(), then a forced abort 1500 ms later → timeout', async () => {
    const s = startBrowserRecognition(FakeRecognition, { maxMs: 10_000, timers: timers() });
    const rec = last();
    vi.advanceTimersByTime(9_999);
    expect(rec.calls).toEqual(['start']);
    vi.advanceTimersByTime(1);
    expect(rec.calls).toEqual(['start', 'stop']);
    vi.advanceTimersByTime(END_GRACE_MS - 1);
    expect(rec.calls).toEqual(['start', 'stop']);
    vi.advanceTimersByTime(1);
    expect(rec.calls).toEqual(['start', 'stop', 'abort']);
    expect(await s.result).toEqual({ ok: false, error: 'timeout' });
  });

  it('maxMs with interim text only → that text after the forced abort', async () => {
    const s = startBrowserRecognition(FakeRecognition, { maxMs: 1000, timers: timers() });
    last().emitResult([[false, '학교에 가요']]);
    vi.advanceTimersByTime(1000 + END_GRACE_MS);
    expect(await s.result).toEqual({ ok: true, engine: 'browser', transcripts: ['학교에 가요'] });
  });

  it('stop() (Done) asks for the final result', async () => {
    const s = startBrowserRecognition(FakeRecognition, { timers: timers() });
    const rec = last();
    rec.emitResult([[false, '가요']]);
    s.stop();
    expect(rec.calls).toEqual(['start', 'stop']);
    rec.emitResult([[true, '가요']]);
    rec.emitEnd();
    expect(await s.result).toEqual({ ok: true, engine: 'browser', transcripts: ['가요'] });
  });

  it('stop() with nothing said and no end → no-speech after the grace period', async () => {
    const s = startBrowserRecognition(FakeRecognition, { timers: timers() });
    s.stop();
    vi.advanceTimersByTime(END_GRACE_MS);
    expect(await s.result).toEqual({ ok: false, error: 'no-speech' });
  });

  it("our stop() surfacing as an 'aborted' error counts as no-speech", async () => {
    const s = startBrowserRecognition(FakeRecognition, { timers: timers() });
    const rec = last();
    s.stop();
    rec.emitError('aborted');
    rec.emitEnd();
    expect(await s.result).toEqual({ ok: false, error: 'no-speech' });
  });

  it('abort() → aborted byUs, and late events are ignored', async () => {
    const onInterim = vi.fn();
    const s = startBrowserRecognition(FakeRecognition, { onInterim, timers: timers() });
    const rec = last();
    s.abort();
    expect(rec.calls).toEqual(['start', 'abort']);
    rec.emitResult([[true, '늦은 결과']]);
    rec.emitError('network');
    rec.emitEnd();
    expect(await s.result).toEqual({ ok: false, error: 'aborted', byUs: true });
    expect(onInterim).not.toHaveBeenCalled();
    // Handlers are detached, timers cleared.
    expect(rec.onresult).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
    s.stop();
    s.abort();
    expect(rec.calls).toEqual(['start', 'abort']);
  });

  it('clears its timers after end', async () => {
    const s = startBrowserRecognition(FakeRecognition, { timers: timers() });
    last().emitEnd();
    await s.result;
    expect(vi.getTimerCount()).toBe(0);
  });

  it('start() throwing maps to a code', async () => {
    FakeRecognition.throwOnStart = Object.assign(new Error('x'), { name: 'NotAllowedError' });
    expect(await startBrowserRecognition(FakeRecognition, { timers: timers() }).result).toEqual({ ok: false, error: 'not-allowed' });
    FakeRecognition.throwOnStart = Object.assign(new Error('x'), { name: 'InvalidStateError' });
    expect(await startBrowserRecognition(FakeRecognition, { timers: timers() }).result).toEqual({ ok: false, error: 'mic-busy' });
    FakeRecognition.throwOnStart = new Error('boom');
    expect(await startBrowserRecognition(FakeRecognition, { timers: timers() }).result).toEqual({ ok: false, error: 'unsupported' });
  });

  it('uses the global timers when none are injected', async () => {
    const s = startBrowserRecognition(FakeRecognition, { maxMs: 500 });
    vi.advanceTimersByTime(500 + END_GRACE_MS);
    expect(await s.result).toEqual({ ok: false, error: 'timeout' });
  });

  it('a fresh recogniser on every start, and the last one is aborted first (WebKit 326069)', async () => {
    const a = startBrowserRecognition(FakeRecognition, { timers: timers() });
    const recA = last();
    recA.emitResult([[true, '안녕하세요']]);
    recA.emitEnd();
    expect(await a.result).toMatchObject({ ok: true });
    expect(recA.calls).toEqual(['start']);

    const b = startBrowserRecognition(FakeRecognition, { timers: timers() });
    const recB = last();
    expect(recB).not.toBe(recA);
    // The ended one is aborted (a no-op by the spec) before the new one starts.
    expect(recA.calls).toEqual(['start', 'abort']);
    expect(recB.calls).toEqual(['start']);

    // A still-running one is aborted too, and resolves as ours (never shown).
    const c = startBrowserRecognition(FakeRecognition, { timers: timers() });
    expect(recB.calls).toEqual(['start', 'abort']);
    expect(await b.result).toEqual({ ok: false, error: 'aborted', byUs: true });
    c.abort();
    // Each recogniser is aborted once at most.
    startBrowserRecognition(FakeRecognition, { timers: timers() }).abort();
    expect(recA.calls).toEqual(['start', 'abort']);
    expect(recB.calls).toEqual(['start', 'abort']);
    expect(FakeRecognition.instances).toHaveLength(4);
  });
});
