// The Gemini fallback for checking spoken answers (spec §1, PLAN §4, §18).
//
// - Free key, entered by the learner in Settings; never in the bundle or git.
// - Raw fetch with exactly two headers (Content-Type, x-goog-api-key): the
//   SDK's extra headers break CORS in the browser. The key never goes in the URL.
// - Default path: generateContent with the audio inline (base64). Models whose
//   name contains "transcribe" use the Interactions API instead (store: false).
// - The expected answer is never sent: it would bias the transcript.
// - Results and errors are codes only, so the key can never leak into an
//   error, `detail`, a note or the console.

import type { SpeechErrorCode, Transcription } from './types.ts';
import { cleanTranscript } from './types.ts';

export const GEMINI_HOST = 'https://generativelanguage.googleapis.com';
/** PLAN §18: the default speech model (gemini-2.5-flash retires on 1 Dec 2026). */
export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
export const DEFAULT_GEMINI_TIMEOUT_MS = 15_000;
/** Larger clips are refused before upload (8 s of audio is about 180 KB as base64). */
export const MAX_GEMINI_AUDIO_BYTES = 4 * 1024 * 1024;
export const GEMINI_RETRY_DELAY_MS = 800;

export const TRANSCRIBE_PROMPT = `Transcribe the Korean speech in this audio exactly as spoken, in Hangul only.
The speaker is a beginner learner: keep their mistakes; do not correct grammar, particles or vocabulary; do not add or drop words.
Write numbers as spoken, in Hangul words, never digits. No romanization, no translation.
If there is no speech, return an empty transcript.`;

export interface GeminiOptions {
  apiKey: string;
  /** From Settings; blank means DEFAULT_GEMINI_MODEL. */
  model: string;
  fetch: typeof fetch;
  timeoutMs?: number;
  signal?: AbortSignal;
  online?: () => boolean;
}

export interface BuildRequestOptions {
  /** Leave thinkingConfig out (the retry after a "thinking" 400). */
  omitThinking?: boolean;
}

/** Blank → default; a leading "models/" is dropped. */
export function resolveGeminiModel(model: string | null | undefined): string {
  const m = (model ?? '').trim().replace(/^models\//, '');
  return m || DEFAULT_GEMINI_MODEL;
}

export function isTranscribeModel(model: string): boolean {
  return /transcribe/i.test(model);
}

/** thinkingConfig for generateContent: minimal thinking on Gemini 3 flash models, none on 2.5 flash, omitted otherwise. */
export function thinkingConfigFor(model: string): Record<string, unknown> | undefined {
  const m = resolveGeminiModel(model);
  if (/^gemini-3(\.\d+)?-flash/.test(m)) return { thinkingLevel: 'MINIMAL' };
  if (/^gemini-2\.5-flash/.test(m)) return { thinkingBudget: 0 };
  return undefined;
}

function headersFor(apiKey: string): Record<string, string> {
  return { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey };
}

export function buildTranscribeRequest(
  model: string,
  base64: string,
  mime: string,
  apiKey: string,
  opts: BuildRequestOptions = {},
): { url: string; init: RequestInit } {
  const m = resolveGeminiModel(model);
  if (isTranscribeModel(m)) {
    return {
      url: `${GEMINI_HOST}/v1beta/interactions`,
      init: {
        method: 'POST',
        headers: headersFor(apiKey),
        body: JSON.stringify({
          model: m,
          store: false,
          input: [{ type: 'audio', mime_type: mime, data: base64 }],
          // Verbatim mode (the default): no `mode: 'smart'`, no custom_vocabulary.
          generation_config: { transcription_config: { language_codes: ['ko-KR'] } },
        }),
      },
    };
  }
  const generationConfig: Record<string, unknown> = {
    responseMimeType: 'application/json',
    responseSchema: {
      type: 'OBJECT',
      properties: { transcript: { type: 'STRING' } },
      required: ['transcript'],
    },
    maxOutputTokens: 256,
  };
  const thinking = opts.omitThinking ? undefined : thinkingConfigFor(m);
  if (thinking) generationConfig.thinkingConfig = thinking;
  return {
    url: `${GEMINI_HOST}/v1beta/models/${encodeURIComponent(m)}:generateContent`,
    init: {
      method: 'POST',
      headers: headersFor(apiKey),
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [{ text: TRANSCRIBE_PROMPT }, { inlineData: { mimeType: mime, data: base64 } }],
          },
        ],
        generationConfig,
      }),
    },
  };
}

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);

const BLOCKED_FINISH = new Set(['SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'SPII']);

/** The transcript inside the model's text: JSON {transcript}, fenced JSON, or plain text. */
export function extractTranscript(text: string): string {
  const tryJson = (s: string): string | null => {
    try {
      const v: unknown = JSON.parse(s);
      if (isObj(v) && typeof v.transcript === 'string') return v.transcript;
      if (typeof v === 'string') return v;
    } catch {
      /* not JSON */
    }
    return null;
  };
  const raw = text.trim();
  const direct = tryJson(raw);
  if (direct !== null) return direct;
  const unfenced = raw
    .replace(/^```[a-zA-Z]*\s*/, '')
    .replace(/\s*```$/, '')
    .trim();
  const fenced = tryJson(unfenced);
  if (fenced !== null) return fenced;
  return unfenced.replace(/^["'“”‘’«»]+|["'“”‘’«»]+$/g, '');
}

function transcriptResult(text: string): Transcription {
  const t = cleanTranscript(text);
  return t ? { ok: true, engine: 'gemini', transcripts: [t] } : { ok: false, error: 'no-speech' };
}

export function parseTranscribeResponse(json: unknown, kind: 'generate' | 'interactions'): Transcription {
  if (!isObj(json)) return { ok: false, error: 'gemini-failed' };

  if (kind === 'interactions') {
    if (typeof json.output_text === 'string') return transcriptResult(json.output_text);
    const steps = Array.isArray(json.steps) ? json.steps : [];
    const step = steps.find((s) => isObj(s) && s.type === 'model_output');
    if (!isObj(step)) return { ok: false, error: 'gemini-failed' };
    const content = Array.isArray(step.content) ? step.content : [];
    const text = content
      .map((c) => (isObj(c) && typeof c.text === 'string' ? c.text : ''))
      .join('');
    return transcriptResult(text);
  }

  const feedback = json.promptFeedback;
  if (isObj(feedback) && feedback.blockReason) return { ok: false, error: 'gemini-blocked' };
  const candidates = Array.isArray(json.candidates) ? json.candidates : [];
  const first = candidates[0];
  if (!isObj(first)) return { ok: false, error: 'gemini-failed' };
  if (typeof first.finishReason === 'string' && BLOCKED_FINISH.has(first.finishReason)) {
    return { ok: false, error: 'gemini-blocked' };
  }
  const content = first.content;
  const parts = isObj(content) && Array.isArray(content.parts) ? content.parts : [];
  const text = parts
    .map((p) => (isObj(p) && typeof p.text === 'string' && p.thought !== true ? p.text : ''))
    .join('');
  return transcriptResult(extractTranscript(text));
}

function bodyText(body: unknown): string {
  if (typeof body === 'string') return body;
  try {
    return JSON.stringify(body) ?? '';
  } catch {
    return '';
  }
}

export function mapGeminiError(status: number, body: unknown): SpeechErrorCode {
  const text = bodyText(body);
  const lower = text.toLowerCase();
  if (status === 400 || status === 401) {
    if (status === 401 || /API_KEY_INVALID|API_KEY_EXPIRED/.test(text) || lower.includes('api key not valid') || lower.includes('api key expired')) {
      return 'gemini-key';
    }
    if (text.includes('FAILED_PRECONDITION') && lower.includes('location')) return 'gemini-region';
    return 'gemini-failed';
  }
  if (status === 403) return 'gemini-key';
  if (status === 404) return 'gemini-model';
  if (status === 429) return 'gemini-quota';
  return 'gemini-failed';
}

/** Base64 without FileReader (chunked so large clips don't overflow the call stack). */
export function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + CHUNK)));
  }
  return btoa(bin);
}

/** A silent 16-bit mono PCM WAV clip, used by testGeminiKey. */
export function silentWav(ms: number, sampleRate = 16_000): Uint8Array<ArrayBuffer> {
  const samples = Math.max(0, Math.round((ms * sampleRate) / 1000));
  const dataBytes = samples * 2;
  const buf = new Uint8Array(44 + dataBytes);
  const view = new DataView(buf.buffer);
  const ascii = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) buf[offset + i] = s.charCodeAt(i);
  };
  ascii(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  ascii(8, 'WAVE');
  ascii(12, 'fmt ');
  view.setUint32(16, 16, true); // fmt chunk size
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  ascii(36, 'data');
  view.setUint32(40, dataBytes, true);
  return buf;
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const id = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(id);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

async function readJson(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

/** Sends base64 audio through the right API, with timeout, caller abort, retries and error mapping. */
async function transcribeBase64(base64: string, mime: string, o: GeminiOptions): Promise<Transcription> {
  const apiKey = (o.apiKey ?? '').trim();
  if (!apiKey) return { ok: false, error: 'gemini-key' };
  const offline = () => o.online?.() === false;
  if (offline()) return { ok: false, error: 'network' };
  if (o.signal?.aborted) return { ok: false, error: 'aborted', byUs: true };

  const model = resolveGeminiModel(o.model);
  const kind = isTranscribeModel(model) ? 'interactions' : 'generate';
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, o.timeoutMs ?? DEFAULT_GEMINI_TIMEOUT_MS);
  const onCallerAbort = () => controller.abort();
  o.signal?.addEventListener('abort', onCallerAbort, { once: true });

  let omitThinking = false;
  let retried5xx = false;
  try {
    for (;;) {
      const { url, init } = buildTranscribeRequest(model, base64, mime, apiKey, { omitThinking });
      const res = await o.fetch(url, { ...init, signal: controller.signal });
      if (res.ok) {
        const json = await readJson(res);
        return parseTranscribeResponse(json, kind);
      }
      const body = await readJson(res);
      if (
        res.status === 400 &&
        kind === 'generate' &&
        !omitThinking &&
        thinkingConfigFor(model) &&
        /thinking/i.test(bodyText(body))
      ) {
        omitThinking = true;
        continue;
      }
      if ((res.status === 500 || res.status === 503) && !retried5xx) {
        retried5xx = true;
        await sleep(GEMINI_RETRY_DELAY_MS, controller.signal);
        continue;
      }
      const code = mapGeminiError(res.status, body);
      return code === 'gemini-failed' && res.status >= 500 && offline() ? { ok: false, error: 'network' } : { ok: false, error: code };
    }
  } catch {
    // Never rethrow: the error could carry request details.
    if (o.signal?.aborted && !timedOut) return { ok: false, error: 'aborted', byUs: true };
    return { ok: false, error: offline() ? 'network' : 'gemini-failed' };
  } finally {
    clearTimeout(timer);
    o.signal?.removeEventListener('abort', onCallerAbort);
  }
}

/** Transcribes a recorded clip. `mime` is what Gemini should be told (see geminiMimeFor). */
export async function transcribeWithGemini(audio: Blob, mime: string, o: GeminiOptions): Promise<Transcription> {
  if (audio.size > MAX_GEMINI_AUDIO_BYTES) return { ok: false, error: 'gemini-failed' };
  if (audio.size === 0) return { ok: false, error: 'no-speech' };
  let base64: string;
  try {
    base64 = bytesToBase64(new Uint8Array(await audio.arrayBuffer()));
  } catch {
    return { ok: false, error: 'gemini-failed' };
  }
  return transcribeBase64(base64, mime, o);
}

/**
 * Settings' "Test key": sends a short silent clip through the same path, so it
 * checks the key, the model, CORS and the audio upload at once. An empty
 * transcript (no-speech) is a pass.
 */
export async function testGeminiKey(o: GeminiOptions): Promise<{ ok: true } | { ok: false; error: SpeechErrorCode }> {
  const r = await transcribeBase64(bytesToBase64(silentWav(300)), 'audio/wav', o);
  if (r.ok || r.error === 'no-speech' || r.error === 'gemini-blocked') return { ok: true };
  return { ok: false, error: r.error };
}
