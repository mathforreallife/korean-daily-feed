import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_GEMINI_MODEL,
  GEMINI_HOST,
  MAX_GEMINI_AUDIO_BYTES,
  TRANSCRIBE_PROMPT,
  buildTranscribeRequest,
  bytesToBase64,
  extractTranscript,
  isTranscribeModel,
  mapGeminiError,
  parseTranscribeResponse,
  resolveGeminiModel,
  silentWav,
  testGeminiKey,
  thinkingConfigFor,
  transcribeWithGemini,
  type GeminiOptions,
} from './gemini.ts';

const KEY = 'AIzaSy-secret-test-key-123';

interface Call {
  url: string;
  init: RequestInit;
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function generateReply(text: string, extra: Record<string, unknown> = {}) {
  return { candidates: [{ content: { parts: [{ text }], role: 'model' }, finishReason: 'STOP', ...extra }] };
}

/** A fetch that answers from a queue of responses (or functions) and records every call. */
function fakeFetch(queue: Array<Response | ((c: Call) => Response | Promise<Response>)>) {
  const calls: Call[] = [];
  const f = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const call = { url: String(input), init: init ?? {} };
    calls.push(call);
    const next = queue.shift();
    if (!next) throw new Error('no more responses');
    return typeof next === 'function' ? next(call) : next;
  });
  return { fetch: f as unknown as typeof fetch, calls };
}

const clip = () => new Blob([new Uint8Array(3000).fill(7)], { type: 'audio/webm' });
const opts = (f: typeof fetch, extra: Partial<GeminiOptions> = {}): GeminiOptions => ({ apiKey: KEY, model: DEFAULT_GEMINI_MODEL, fetch: f, ...extra });
/** Independent reference: decode with atob and compare bytes. */
const fromBase64 = (b64: string) => Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
const body = (c: Call) => JSON.parse(String(c.init.body)) as Record<string, unknown>;

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('models', () => {
  it('default is gemini-3.5-flash-lite, blank resolves to it', () => {
    expect(DEFAULT_GEMINI_MODEL).toBe('gemini-3.5-flash-lite');
    expect(resolveGeminiModel('')).toBe('gemini-3.5-flash-lite');
    expect(resolveGeminiModel('  ')).toBe('gemini-3.5-flash-lite');
    expect(resolveGeminiModel(null)).toBe('gemini-3.5-flash-lite');
    expect(resolveGeminiModel('models/gemini-3.6-flash')).toBe('gemini-3.6-flash');
  });
  it('isTranscribeModel', () => {
    expect(isTranscribeModel('gemini-3.5-transcribe')).toBe(true);
    expect(isTranscribeModel('gemini-3.5-flash-lite')).toBe(false);
  });
  it('thinkingConfig per model', () => {
    expect(thinkingConfigFor('gemini-3.5-flash-lite')).toEqual({ thinkingLevel: 'MINIMAL' });
    expect(thinkingConfigFor('gemini-3-flash')).toEqual({ thinkingLevel: 'MINIMAL' });
    expect(thinkingConfigFor('gemini-3.6-flash')).toEqual({ thinkingLevel: 'MINIMAL' });
    expect(thinkingConfigFor('gemini-3.1-flash-lite')).toEqual({ thinkingLevel: 'MINIMAL' });
    expect(thinkingConfigFor('gemini-2.5-flash')).toEqual({ thinkingBudget: 0 });
    expect(thinkingConfigFor('gemini-2.5-flash-lite')).toEqual({ thinkingBudget: 0 });
    expect(thinkingConfigFor('gemini-2.5-pro')).toBeUndefined();
    expect(thinkingConfigFor('gemini-4-carbon')).toBeUndefined();
  });
});

describe('buildTranscribeRequest (generateContent)', () => {
  const { url, init } = buildTranscribeRequest('gemini-3.5-flash-lite', 'QUJD', 'audio/m4a', KEY);
  const b = JSON.parse(String(init.body));

  it('POSTs to the model URL with the key only in a header', () => {
    expect(url).toBe(`${GEMINI_HOST}/v1beta/models/gemini-3.5-flash-lite:generateContent`);
    expect(init.method).toBe('POST');
    expect(url).not.toContain('key=');
    expect(url).not.toContain(KEY);
    expect(init.headers).toEqual({ 'Content-Type': 'application/json', 'x-goog-api-key': KEY });
    expect(Object.keys(init.headers as object)).toHaveLength(2);
  });

  it('camelCase body with the prompt, inline audio and a JSON schema; no temperature', () => {
    expect(b.contents).toEqual([
      { role: 'user', parts: [{ text: TRANSCRIBE_PROMPT }, { inlineData: { mimeType: 'audio/m4a', data: 'QUJD' } }] },
    ]);
    expect(b.generationConfig.responseMimeType).toBe('application/json');
    expect(b.generationConfig.responseSchema).toEqual({
      type: 'OBJECT',
      properties: { transcript: { type: 'STRING' } },
      required: ['transcript'],
    });
    expect(b.generationConfig.maxOutputTokens).toBe(256);
    expect(b.generationConfig.thinkingConfig).toEqual({ thinkingLevel: 'MINIMAL' });
    expect(JSON.stringify(b)).not.toContain('temperature');
  });

  it('prompt asks for exact Hangul, mistakes kept, no romanization', () => {
    expect(TRANSCRIBE_PROMPT).toContain('exactly as spoken');
    expect(TRANSCRIBE_PROMPT).toContain('Hangul only');
    expect(TRANSCRIBE_PROMPT).toContain('keep their mistakes');
    expect(TRANSCRIBE_PROMPT).toContain('No romanization');
    expect(TRANSCRIBE_PROMPT).toContain('never digits');
  });

  it('omitThinking and per-model thinking', () => {
    const noThinking = JSON.parse(String(buildTranscribeRequest('gemini-3.5-flash-lite', 'x', 'audio/webm', KEY, { omitThinking: true }).init.body));
    expect(noThinking.generationConfig.thinkingConfig).toBeUndefined();
    const legacy = JSON.parse(String(buildTranscribeRequest('gemini-2.5-flash', 'x', 'audio/webm', KEY).init.body));
    expect(legacy.generationConfig.thinkingConfig).toEqual({ thinkingBudget: 0 });
  });

  it('encodes the model name', () => {
    expect(buildTranscribeRequest('a/b?c', 'x', 'audio/webm', KEY).url).toBe(`${GEMINI_HOST}/v1beta/models/a%2Fb%3Fc:generateContent`);
  });
});

describe('buildTranscribeRequest (Interactions)', () => {
  it('uses the Interactions API with store:false and ko-KR, same two headers', () => {
    const { url, init } = buildTranscribeRequest('gemini-3.5-transcribe', 'QUJD', 'audio/webm', KEY);
    expect(url).toBe(`${GEMINI_HOST}/v1beta/interactions`);
    expect(init.headers).toEqual({ 'Content-Type': 'application/json', 'x-goog-api-key': KEY });
    const b = JSON.parse(String(init.body));
    expect(b).toEqual({
      model: 'gemini-3.5-transcribe',
      store: false,
      input: [{ type: 'audio', mime_type: 'audio/webm', data: 'QUJD' }],
      generation_config: { transcription_config: { language_codes: ['ko-KR'] } },
    });
    expect(JSON.stringify(b)).not.toMatch(/smart|custom_vocabulary|api-revision/);
  });
});

describe('parseTranscribeResponse', () => {
  it('JSON transcript', () => {
    expect(parseTranscribeResponse(generateReply('{"transcript":"물 주세요"}'), 'generate')).toEqual({
      ok: true,
      engine: 'gemini',
      transcripts: ['물 주세요'],
    });
  });
  it('joins parts and skips thought parts', () => {
    const json = { candidates: [{ content: { parts: [{ text: 'thinking…', thought: true }, { text: '{"transcript":' }, { text: '"가요"}' }] } }] };
    expect(parseTranscribeResponse(json, 'generate')).toEqual({ ok: true, engine: 'gemini', transcripts: ['가요'] });
  });
  it('fenced JSON, plain text and quoted text', () => {
    expect(extractTranscript('```json\n{"transcript": "안녕하세요"}\n```')).toBe('안녕하세요');
    expect(extractTranscript('안녕하세요')).toBe('안녕하세요');
    expect(extractTranscript('"안녕하세요"')).toBe('안녕하세요');
    expect(parseTranscribeResponse(generateReply('```\n학교에 가요\n```'), 'generate')).toEqual({
      ok: true,
      engine: 'gemini',
      transcripts: ['학교에 가요'],
    });
  });
  it('NFC and trimmed', () => {
    const nfd = '저는 학생이에요'.normalize('NFD');
    const r = parseTranscribeResponse(generateReply(JSON.stringify({ transcript: `  ${nfd} ` })), 'generate');
    expect(r).toEqual({ ok: true, engine: 'gemini', transcripts: ['저는 학생이에요'] });
  });
  it('blocked prompt or safety finish → gemini-blocked', () => {
    expect(parseTranscribeResponse({ promptFeedback: { blockReason: 'SAFETY' } }, 'generate')).toEqual({ ok: false, error: 'gemini-blocked' });
    expect(parseTranscribeResponse(generateReply('', { finishReason: 'SAFETY' }), 'generate')).toEqual({ ok: false, error: 'gemini-blocked' });
    expect(parseTranscribeResponse(generateReply('', { finishReason: 'PROHIBITED_CONTENT' }), 'generate')).toEqual({ ok: false, error: 'gemini-blocked' });
  });
  it('empty transcript → no-speech', () => {
    expect(parseTranscribeResponse(generateReply('{"transcript":""}'), 'generate')).toEqual({ ok: false, error: 'no-speech' });
    expect(parseTranscribeResponse(generateReply('  '), 'generate')).toEqual({ ok: false, error: 'no-speech' });
  });
  it('malformed → gemini-failed', () => {
    expect(parseTranscribeResponse(null, 'generate')).toEqual({ ok: false, error: 'gemini-failed' });
    expect(parseTranscribeResponse({ candidates: [] }, 'generate')).toEqual({ ok: false, error: 'gemini-failed' });
    expect(parseTranscribeResponse({}, 'interactions')).toEqual({ ok: false, error: 'gemini-failed' });
  });
  it('Interactions output_text and steps', () => {
    expect(parseTranscribeResponse({ output_text: '세 시예요' }, 'interactions')).toEqual({
      ok: true,
      engine: 'gemini',
      transcripts: ['세 시예요'],
    });
    const steps = {
      steps: [
        { type: 'user_input', content: [{ type: 'audio' }] },
        { type: 'model_output', content: [{ type: 'text', text: '커피 ' }, { type: 'text', text: '두 잔 주세요' }] },
      ],
    };
    expect(parseTranscribeResponse(steps, 'interactions')).toEqual({ ok: true, engine: 'gemini', transcripts: ['커피 두 잔 주세요'] });
    expect(parseTranscribeResponse({ output_text: '' }, 'interactions')).toEqual({ ok: false, error: 'no-speech' });
  });
});

describe('mapGeminiError', () => {
  const err = (status: string, message: string, reason?: string) => ({
    error: { code: 400, status, message, details: reason ? [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason }] : [] },
  });
  it.each([
    [400, err('INVALID_ARGUMENT', 'API key not valid. Please pass a valid API key.', 'API_KEY_INVALID'), 'gemini-key'],
    [400, err('INVALID_ARGUMENT', 'API key not valid.'), 'gemini-key'],
    [400, err('FAILED_PRECONDITION', 'User location is not supported for the API use.'), 'gemini-region'],
    [400, err('INVALID_ARGUMENT', 'Bad audio'), 'gemini-failed'],
    [401, null, 'gemini-key'],
    [403, err('PERMISSION_DENIED', 'Your API key was reported as leaked.'), 'gemini-key'],
    [404, err('NOT_FOUND', 'models/x is not found'), 'gemini-model'],
    [429, err('RESOURCE_EXHAUSTED', 'Quota exceeded'), 'gemini-quota'],
    [413, null, 'gemini-failed'],
    [500, null, 'gemini-failed'],
    [503, null, 'gemini-failed'],
    [504, 'Gateway timeout', 'gemini-failed'],
  ])('%i → %s', (status, b, code) => {
    expect(mapGeminiError(status, b)).toBe(code);
  });
});

describe('transcribeWithGemini', () => {
  it('sends one request and returns the transcript', async () => {
    const { fetch, calls } = fakeFetch([jsonResponse(200, generateReply('{"transcript":"물 주세요"}'))]);
    const r = await transcribeWithGemini(clip(), 'audio/webm', opts(fetch));
    expect(r).toEqual({ ok: true, engine: 'gemini', transcripts: ['물 주세요'] });
    expect(calls).toHaveLength(1);
    const c = calls[0]!;
    expect(c.url).toBe(`${GEMINI_HOST}/v1beta/models/gemini-3.5-flash-lite:generateContent`);
    expect(c.url).not.toContain('key=');
    expect(c.init.headers).toEqual({ 'Content-Type': 'application/json', 'x-goog-api-key': KEY });
    expect(c.init.signal).toBeInstanceOf(AbortSignal);
    const b = body(c) as { contents: Array<{ parts: Array<{ inlineData?: { mimeType: string; data: string } }> }> };
    const inline = b.contents[0]!.parts[1]!.inlineData!;
    expect(inline.mimeType).toBe('audio/webm');
    expect(fromBase64(inline.data)).toEqual(new Uint8Array(3000).fill(7));
  });

  it('never puts an expected answer in the body (there is no parameter for it)', async () => {
    const { fetch, calls } = fakeFetch([jsonResponse(200, generateReply('{"transcript":"가요"}'))]);
    await transcribeWithGemini(clip(), 'audio/webm', opts(fetch));
    const text = String(calls[0]!.init.body);
    // The only Korean-free text part is the fixed prompt.
    expect(text).not.toMatch(/[가-힯]/);
  });

  it('blank model → default model URL', async () => {
    const { fetch, calls } = fakeFetch([jsonResponse(200, generateReply('{"transcript":"가요"}'))]);
    await transcribeWithGemini(clip(), 'audio/webm', opts(fetch, { model: '' }));
    expect(calls[0]!.url).toContain('/models/gemini-3.5-flash-lite:generateContent');
  });

  it('transcribe model → Interactions request and parsing', async () => {
    const { fetch, calls } = fakeFetch([jsonResponse(200, { output_text: '가요' })]);
    const r = await transcribeWithGemini(clip(), 'audio/m4a', opts(fetch, { model: 'gemini-3.5-transcribe' }));
    expect(r).toEqual({ ok: true, engine: 'gemini', transcripts: ['가요'] });
    expect(calls[0]!.url).toBe(`${GEMINI_HOST}/v1beta/interactions`);
    expect(body(calls[0]!).store).toBe(false);
  });

  it('retries once without thinkingConfig after a "thinking" 400', async () => {
    const { fetch, calls } = fakeFetch([
      jsonResponse(400, { error: { code: 400, status: 'INVALID_ARGUMENT', message: 'thinking_level is not supported for this model.' } }),
      jsonResponse(200, generateReply('{"transcript":"가요"}')),
    ]);
    const r = await transcribeWithGemini(clip(), 'audio/webm', opts(fetch));
    expect(r.ok).toBe(true);
    expect(calls).toHaveLength(2);
    expect((body(calls[0]!).generationConfig as Record<string, unknown>).thinkingConfig).toEqual({ thinkingLevel: 'MINIMAL' });
    expect((body(calls[1]!).generationConfig as Record<string, unknown>).thinkingConfig).toBeUndefined();
  });

  it('does not retry a "thinking" 400 twice', async () => {
    const bad = () => jsonResponse(400, { error: { message: 'thinking is bad' } });
    const { fetch, calls } = fakeFetch([bad(), bad()]);
    expect(await transcribeWithGemini(clip(), 'audio/webm', opts(fetch))).toEqual({ ok: false, error: 'gemini-failed' });
    expect(calls).toHaveLength(2);
  });

  it('one retry after 800 ms on 503', async () => {
    const { fetch, calls } = fakeFetch([jsonResponse(503, { error: { message: 'overloaded' } }), jsonResponse(200, generateReply('{"transcript":"가요"}'))]);
    const p = transcribeWithGemini(clip(), 'audio/webm', opts(fetch));
    await vi.advanceTimersByTimeAsync(799);
    expect(calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(await p).toEqual({ ok: true, engine: 'gemini', transcripts: ['가요'] });
    expect(calls).toHaveLength(2);
  });

  it('500 twice → gemini-failed after one retry', async () => {
    const { fetch, calls } = fakeFetch([jsonResponse(500, {}), jsonResponse(500, {})]);
    const p = transcribeWithGemini(clip(), 'audio/webm', opts(fetch));
    await vi.advanceTimersByTimeAsync(800);
    expect(await p).toEqual({ ok: false, error: 'gemini-failed' });
    expect(calls).toHaveLength(2);
  });

  it.each([
    [429, 'gemini-quota'],
    [403, 'gemini-key'],
    [404, 'gemini-model'],
    [504, 'gemini-failed'],
  ])('no retry on %i → %s', async (status, code) => {
    const { fetch, calls } = fakeFetch([jsonResponse(status, { error: { message: 'x' } })]);
    expect(await transcribeWithGemini(clip(), 'audio/webm', opts(fetch))).toEqual({ ok: false, error: code });
    expect(calls).toHaveLength(1);
  });

  it('region and bad-key 400s', async () => {
    const region = fakeFetch([jsonResponse(400, { error: { status: 'FAILED_PRECONDITION', message: 'User location is not supported for the API use.' } })]);
    expect(await transcribeWithGemini(clip(), 'audio/webm', opts(region.fetch))).toEqual({ ok: false, error: 'gemini-region' });
    const key = fakeFetch([jsonResponse(400, { error: { status: 'INVALID_ARGUMENT', message: 'API key not valid.', details: [{ reason: 'API_KEY_INVALID' }] } })]);
    expect(await transcribeWithGemini(clip(), 'audio/webm', opts(key.fetch))).toEqual({ ok: false, error: 'gemini-key' });
  });

  it('times out → gemini-failed, and aborts the fetch', async () => {
    let seen: AbortSignal | undefined;
    const { fetch } = fakeFetch([
      (c) =>
        new Promise<Response>((_, reject) => {
          seen = c.init.signal ?? undefined;
          seen?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        }),
    ]);
    const p = transcribeWithGemini(clip(), 'audio/webm', opts(fetch, { timeoutMs: 15_000 }));
    await vi.advanceTimersByTimeAsync(15_000);
    expect(await p).toEqual({ ok: false, error: 'gemini-failed' });
    expect(seen?.aborted).toBe(true);
  });

  it('timeout while offline → network', async () => {
    let online = true;
    const { fetch } = fakeFetch([
      (c) =>
        new Promise<Response>((_, reject) => {
          c.init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        }),
    ]);
    const p = transcribeWithGemini(clip(), 'audio/webm', opts(fetch, { timeoutMs: 5000, online: () => online }));
    await vi.advanceTimersByTimeAsync(10);
    online = false;
    await vi.advanceTimersByTimeAsync(5000);
    expect(await p).toEqual({ ok: false, error: 'network' });
  });

  it("the caller's abort signal → aborted byUs", async () => {
    const ctrl = new AbortController();
    const { fetch } = fakeFetch([
      (c) =>
        new Promise<Response>((_, reject) => {
          c.init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        }),
    ]);
    const p = transcribeWithGemini(clip(), 'audio/webm', opts(fetch, { signal: ctrl.signal }));
    await vi.advanceTimersByTimeAsync(10);
    ctrl.abort();
    expect(await p).toEqual({ ok: false, error: 'aborted', byUs: true });
  });

  it('an already-aborted signal sends nothing', async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    const { fetch, calls } = fakeFetch([]);
    expect(await transcribeWithGemini(clip(), 'audio/webm', opts(fetch, { signal: ctrl.signal }))).toEqual({ ok: false, error: 'aborted', byUs: true });
    expect(calls).toHaveLength(0);
  });

  it('a TypeError from fetch (CORS / network) → gemini-failed, or network when offline', async () => {
    const thrower = () => fakeFetch([() => Promise.reject(new TypeError('Failed to fetch'))]);
    expect(await transcribeWithGemini(clip(), 'audio/webm', opts(thrower().fetch))).toEqual({ ok: false, error: 'gemini-failed' });
    let online = true;
    const t = fakeFetch([
      () => {
        online = false;
        return Promise.reject(new TypeError('Failed to fetch'));
      },
    ]);
    expect(await transcribeWithGemini(clip(), 'audio/webm', opts(t.fetch, { online: () => online }))).toEqual({ ok: false, error: 'network' });
  });

  it('offline before the call → network, nothing sent', async () => {
    const { fetch, calls } = fakeFetch([]);
    expect(await transcribeWithGemini(clip(), 'audio/webm', opts(fetch, { online: () => false }))).toEqual({ ok: false, error: 'network' });
    expect(calls).toHaveLength(0);
  });

  it('no key → gemini-key, nothing sent', async () => {
    const { fetch, calls } = fakeFetch([]);
    expect(await transcribeWithGemini(clip(), 'audio/webm', opts(fetch, { apiKey: '  ' }))).toEqual({ ok: false, error: 'gemini-key' });
    expect(calls).toHaveLength(0);
  });

  it('too large → gemini-failed; empty → no-speech; nothing sent', async () => {
    const { fetch, calls } = fakeFetch([]);
    const big = new Blob([new Uint8Array(MAX_GEMINI_AUDIO_BYTES + 1)]);
    expect(await transcribeWithGemini(big, 'audio/webm', opts(fetch))).toEqual({ ok: false, error: 'gemini-failed' });
    expect(await transcribeWithGemini(new Blob([]), 'audio/webm', opts(fetch))).toEqual({ ok: false, error: 'no-speech' });
    expect(calls).toHaveLength(0);
  });

  it('a non-JSON 200 → gemini-failed', async () => {
    const { fetch } = fakeFetch([new Response('<html>oops</html>', { status: 200 })]);
    expect(await transcribeWithGemini(clip(), 'audio/webm', opts(fetch))).toEqual({ ok: false, error: 'gemini-failed' });
  });

  it('the key never appears in any returned value', async () => {
    const replies: Array<Response | ((c: Call) => Promise<Response>)> = [
      jsonResponse(400, { error: { message: `API key not valid: ${KEY}` } }),
      jsonResponse(403, { error: { message: `blocked ${KEY}` } }),
      jsonResponse(404, {}),
      jsonResponse(429, {}),
      () => Promise.reject(new TypeError(`fetch failed for ${KEY}`)),
      jsonResponse(200, generateReply('{"transcript":"가요"}')),
    ];
    for (const reply of replies) {
      const { fetch } = fakeFetch([reply]);
      const r = await transcribeWithGemini(clip(), 'audio/webm', opts(fetch));
      expect(JSON.stringify(r)).not.toContain(KEY);
      expect(JSON.stringify(r)).not.toContain('secret');
    }
  });
});

describe('testGeminiKey', () => {
  it('sends a silent WAV through the same path; an empty transcript passes', async () => {
    const { fetch, calls } = fakeFetch([jsonResponse(200, generateReply('{"transcript":""}'))]);
    expect(await testGeminiKey(opts(fetch))).toEqual({ ok: true });
    const b = body(calls[0]!) as { contents: Array<{ parts: Array<{ inlineData?: { mimeType: string; data: string } }> }> };
    const inline = b.contents[0]!.parts[1]!.inlineData!;
    expect(inline.mimeType).toBe('audio/wav');
    expect(String.fromCharCode(...fromBase64(inline.data).subarray(0, 4))).toBe('RIFF');
  });
  it('fails with the mapped code', async () => {
    const { fetch } = fakeFetch([jsonResponse(400, { error: { message: 'API key not valid.' } })]);
    expect(await testGeminiKey(opts(fetch))).toEqual({ ok: false, error: 'gemini-key' });
    const nf = fakeFetch([jsonResponse(404, {})]);
    expect(await testGeminiKey(opts(nf.fetch, { model: 'gemini-nope' }))).toEqual({ ok: false, error: 'gemini-model' });
  });
  it('the key never appears in the result', async () => {
    const { fetch } = fakeFetch([() => Promise.reject(new Error(KEY))]);
    const r = await testGeminiKey(opts(fetch));
    expect(r).toEqual({ ok: false, error: 'gemini-failed' });
    expect(JSON.stringify(r)).not.toContain(KEY);
  });
});

describe('bytesToBase64 and silentWav', () => {
  it('known vectors', () => {
    const enc = (s: string) => bytesToBase64(Uint8Array.from(s, (c) => c.charCodeAt(0)));
    expect(enc('')).toBe('');
    expect(enc('M')).toBe('TQ==');
    expect(enc('Ma')).toBe('TWE=');
    expect(enc('Man')).toBe('TWFu');
    expect(bytesToBase64(new Uint8Array([0xff, 0xfe, 0x00]))).toBe('//4A');
  });
  it('round-trips small and large inputs (chunk boundaries)', () => {
    for (const n of [1, 2, 3, 100, 0x8000 - 1, 0x8000, 0x8000 + 5, 200_000]) {
      const bytes = new Uint8Array(n);
      for (let i = 0; i < n; i++) bytes[i] = (i * 31 + 7) & 0xff;
      const b64 = bytesToBase64(bytes);
      expect(b64.length).toBe(Math.ceil(n / 3) * 4);
      expect(fromBase64(b64)).toEqual(bytes);
    }
  });
  it('writes a valid 16-bit mono PCM header', () => {
    const wav = silentWav(300);
    const view = new DataView(wav.buffer);
    const ascii = (o: number, n: number) => String.fromCharCode(...wav.subarray(o, o + n));
    expect(ascii(0, 4)).toBe('RIFF');
    expect(ascii(8, 4)).toBe('WAVE');
    expect(ascii(12, 4)).toBe('fmt ');
    expect(ascii(36, 4)).toBe('data');
    expect(view.getUint16(20, true)).toBe(1);
    expect(view.getUint16(22, true)).toBe(1);
    expect(view.getUint32(24, true)).toBe(16_000);
    expect(view.getUint16(34, true)).toBe(16);
    expect(view.getUint32(40, true)).toBe(9600);
    expect(view.getUint32(4, true)).toBe(36 + 9600);
    expect(wav.length).toBe(44 + 9600);
    expect(wav.subarray(44).every((b) => b === 0)).toBe(true);
  });
});
