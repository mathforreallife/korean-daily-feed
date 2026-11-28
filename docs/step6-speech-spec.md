# Build step 6 spec: Audio and speech (TTS, Safari recognition, Gemini fallback, Settings)

> **Decisions:** the learner answered the open questions on 2026-11-27. PLAN.md §18 overrides this spec wherever they differ, notably: a pass on any of the 3 tries is fully right; after 2 misses the app explains the mistake and plays the right pronunciation; "Skip, I said it" counts as helped.

Status: spec only. No source files were edited and Playwright was not run. Base commit: 54cd575.

## 0. What I found

**Code that exists and stays**
- `src/lib/audio/speak.ts` and `voices.ts` already cover TTS: `speak`, `stopSpeaking`, `unlockAudio`, the voice ranking and picker, and the speed setting. This step only adds one rule: never play TTS while the mic is open (§3.6).
- `src/lib/grading/similarity.ts` has what spoken answers need:
  - `gradeSpeech(heard, expected[])`, with NFC, spaces and punctuation stripped, a jamo Levenshtein distance and the best expected answer
  - `SyllableDiff[]` (ok / wrong / missing / extra)
  - `jamoSimilarity`, `toJamoSequence`
  - `SPEECH_PASS = 0.8`, which is PLAN §9
  
  Two things are missing: alternatives and digits. Recognisers write "2잔" and "3시", and the similarity drops (see §2).
- `SpeakControls` props `{ expected: string[]; onResult; disabled }` stay as they are. Only optional props are added. It is used by `SpeakRepeat` (`[ko]`) and `SpeakRespond` (`expected_ko`).
- The player (`LessonPlayer.handleAnswer`) records `answer`, `helped`, `partial`, `missedRefs` and `detail`. It does **not** record `selfGraded`: there is no column for it and it is not passed on.
- `attempts.detail` is jsonb, limited to 8000 bytes or less.
- `withHelp()` already handles Help.
- `SkipButtons` ("Can't speak now") is rendered by the player while `!result`. Tapping it unmounts the exercise, so SpeakControls must clean up when it unmounts.
- In `Dialogue`, the "say it" step is only the text "Say it out loud." and is hidden while speaking is paused.
- `ListenRepeatChain` is hands-free and self-graded. It has no mic.

**Settings and database**
- Settings already store `geminiApiKey` (column `gemini_api_key`), cached in localStorage under `kdf-settings`. The key is dropped on SIGNED_OUT.
- `DEFAULT_SPEECH_MODEL = 'gemini-2.5-flash'`, and the DB column defaults to the same in `0001_init.sql`.
- SettingsScreen already has key Save/Show/Remove and a model field. It has no Test button and no data-use note.

**Tests and types**
- Vitest has no DOM environment; render tests use `renderToStaticMarkup`. So all logic must live in pure modules or reducers, with fakes injected.
- `lib.dom.d.ts` in TS 6 declares `SpeechRecognitionEvent`, `SpeechRecognitionErrorEvent`, `SpeechRecognitionResult` and related types, but **not** the `SpeechRecognition` interface or a constructor. We need our own minimal interface.
- `tests/e2e/feedback-round.spec.ts` and `lesson-player.spec.ts` already install a fake `speechSynthesis`, a `getUserMedia` spy and a `FakeRecognition` that only records `start` with an `afterGesture` flag. Reuse that pattern.

**Web facts as of 27 Nov 2026** (sources at the end)

*Gemini models and API*
- **`gemini-2.5-flash` is deprecated.** It can no longer be selected in AI Studio, and API access is limited to existing users. From **1 Dec 2026**, requests are routed to `gemini-3.5-flash-lite`. So the default must change now.
- **`gemini-3.5-flash-lite`** is stable, takes audio input, is on the free tier and is the official replacement.
- **`gemini-3.5-transcribe`** is a dedicated speech-to-text model on the free tier. It supports `ko-KR` and has a verbatim mode by default. Its docs show only the **Interactions API** (`POST /v1beta/interactions`, `generation_config.transcription_config.language_codes`).
- Other free-tier models with audio input: gemini-3.6/3.8-flash and 3.1-flash-lite. The Gemini 4 Carbon, Neon and Argon models have no free tier.
- **The `generateContent` API is "legacy but fully supported"**: `POST https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent`, header `x-goog-api-key`.
  - Inline media goes in `contents[].parts[].inlineData {mimeType, data(base64)}`.
  - The reply is in `candidates[0].content.parts[].text`. A blocked prompt is reported in `promptFeedback.blockReason`; also check `finishReason`.
  - `generationConfig.thinkingConfig.thinkingLevel` (MINIMAL, LOW, MEDIUM, HIGH, XHIGH) is for Gemini 3 and later only. It is "an error" on earlier models.
  - For 3.x models, Google recommends not changing temperature, top_p or top_k.
- **The Interactions API stores requests by default** (1 day on the free tier). `store: false` turns that off.
- **Audio limits:**
  - Accepted MIME types: wav, mp3, aiff, aac, ogg, flac, mpeg, **m4a**, l16, opus, alaw, mulaw and **webm**. `audio/mp4` is not listed by name.
  - Inline requests can be 20 MB in total. Audio costs 32 tokens per second.
- **CORS:** a raw browser `fetch` with only `Content-Type` and `x-goog-api-key` works. The SDK's extra `api-revision` header caused a 403 in the browser (forum thread, July 2026). So send exactly those two headers.
- Google advises against keys in client code. That is acceptable here: it is a personal app, the key is entered by the learner and is never in the bundle.
- **Free-tier rate limits** are no longer published per model; the docs say to see AI Studio. A community report gives about 100 requests a day for the transcribe model. The fallback makes far fewer calls than that, but we must handle 429.
- **Errors:**
  - 403 PERMISSION_DENIED covers a leaked or blocked key, free tier not available, or verification needed.
  - 429 RESOURCE_EXHAUSTED: back off.
  - 500, 503 and 504: retry.
  - A 200 from `models.list` only proves the key exists. So the Test button should send a real tiny `generateContent`.

*Gemini data-use terms* (effective 23 Mar 2026)
- On unpaid services, Google uses the content you send to improve its products, and human reviewers may read it. The terms say "Do not submit sensitive, confidential, or personal information."
- **In the EEA, Switzerland and the UK, the Paid Services data terms apply even to unpaid quota.** Content is then not used to improve products and is logged only for abuse detection. The learner's settings timezone is Europe/Madrid.
- Users must be 18 or older.

*Speech recognition in browsers*
- Safari (macOS 14.1+, iOS 14.5+, up to iOS 27.x per caniuse) has "partial" support through `webkitSpeechRecognition`. It uses Apple's speech service and **needs Siri or Dictation turned on**, otherwise it returns `service-not-allowed`.
- **Web apps added to the Home Screen:** WebKit bug 225298 (2021, "RESOLVED LATER") said they had no recognition. **Update (Nov 2026):** newer WebKit bugs (321436, 326069, 331739) and caniuse PR #7609 show `webkitSpeechRecognition` present and returning results there on iOS 26.6 and 27 (one report with ko-KR). Apple doesn't document it, so the app feature-detects it and falls back fast. Known bugs: on 26.6 it can start and never fire `result` after audio or TTS played (321436); on 27 often only the first session per tab works, and a fresh instance after `abort()` helped (326069); on 27.2 setting `navigator.audioSession.type = 'play-and-record'` before `start()` made every session deaf; the mic permission lasts only for the current launch (327237). iOS 26 opens Home Screen sites as web apps by default.
- Interim results and `isFinal` are unreliable in WebKit (WebKit Documentation issue #120, still open). `continuous` is buggy on iOS.
- Error codes: `no-speech`, `aborted`, `audio-capture`, `network`, `not-allowed`, `service-not-allowed`, `language-not-supported`, `phrases-not-supported`. `bad-grammar` is obsolete.
- Chrome desktop recognises speech on Google's servers by default (`webkitSpeechRecognition`). On-device recognition (`processLocally`, `SpeechRecognition.available()` and `install()`) shipped in Chrome 139, but a Korean language pack is not guaranteed.

*Recording and audio on iOS*
- Safari added WebM/Opus and Ogg to MediaRecorder in 18.4. Before that only `audio/mp4` (AAC) was available. Chrome records `audio/webm;codecs=opus`.
- `MediaStreamTrack.stop()` on every track lets the browser release the mic and clear the indicator.
- `getUserMedia` switches the iOS audio session to play-and-record. With echo cancellation off, output moves to the quiet earpiece. On iOS 27.0, output crackles while an echo-cancelled mic is open; reported gone on 27.2.
- So: keep `echoCancellation: true`, never play TTS while the mic is open, and stop the tracks before playing anything.

## 1. Module layout (pure, injectable, no real network in tests)

### `src/lib/speech/types.ts`
```ts
export type Engine = 'browser' | 'gemini' | 'self';
export type SpeechErrorCode =
  | 'no-speech' | 'aborted' | 'audio-capture' | 'network' | 'not-allowed'
  | 'service-not-allowed' | 'language-not-supported' | 'unsupported'   // no ctor / Home Screen app
  | 'no-mic' | 'mic-busy' | 'timeout'
  | 'gemini-key' | 'gemini-model' | 'gemini-quota' | 'gemini-region' | 'gemini-blocked' | 'gemini-failed';
export type Transcription =
  | { ok: true; engine: 'browser' | 'gemini'; transcripts: string[] }     // best first, NFC, trimmed, non-empty
  | { ok: false; error: SpeechErrorCode; byUs?: boolean };                 // byUs: we aborted (unmount / cancel), never shown
/** Minimal Web Speech surface we use (lib.dom lacks the SpeechRecognition interface itself). */
export interface RecognitionLike extends EventTarget {
  lang: string; continuous: boolean; interimResults: boolean; maxAlternatives: number;
  start(): void; stop(): void; abort(): void;
  onresult: ((e: SpeechRecognitionEvent) => void) | null; onerror: ((e: SpeechRecognitionErrorEvent) => void) | null;
  onend: ((e: Event) => void) | null; onstart: ((e: Event) => void) | null; onspeechstart?: ((e: Event) => void) | null;
}
export type RecognitionCtor = new () => RecognitionLike;
export interface Session { result: Promise<Transcription>; stop(): void; abort(): void; }
```

### `src/lib/speech/env.ts`
This is the dependency-injection seam. Production code reads `window`; tests pass fakes.
```ts
export interface SpeechEnv {
  recognitionCtor(): RecognitionCtor | null;        // window.SpeechRecognition ?? window.webkitSpeechRecognition ?? null
  getUserMedia: ((c: MediaStreamConstraints) => Promise<MediaStream>) | null;
  MediaRecorder: (typeof MediaRecorder) | null;
  fetch: typeof fetch;
  isStandalone(): boolean;                          // navigator.standalone === true || matchMedia('(display-mode: standalone)').matches
  isOnline(): boolean;
  stopSpeaking(): void;                             // from lib/audio/speak
  setTimeout: typeof setTimeout; clearTimeout: typeof clearTimeout;
}
export function browserSpeechEnv(): SpeechEnv;
export const SpeechEnvContext: React.Context<SpeechEnv>;   // default = browserSpeechEnv() (lazy)
```
- `recognitionCtor()` returns null when `isStandalone()` is true **and** the platform is iOS. WebKit does not support recognition there, so the app goes straight to the fallback instead of failing first.
- Also export `recognitionAvailability(env): 'ok' | 'unsupported' | 'home-screen'` for Settings.

### `src/lib/speech/browserRecognizer.ts`
```ts
export function startBrowserRecognition(ctor: RecognitionCtor, opts?: {
  lang?: 'ko-KR'; maxAlternatives?: number /*5*/; maxMs?: number /*10000*/;
  onInterim?(text: string): void; onSpeechStart?(): void; timers?: Pick<SpeechEnv,'setTimeout'|'clearTimeout'>;
}): Session
```
It must be called **synchronously inside the tap handler**, with no `await` before it. It calls `rec.start()` before returning.

Settings on the recogniser:
- `lang = 'ko-KR'`
- `continuous = false`
- `interimResults = true` (used only for the live "hearing…" text)
- `maxAlternatives = 5`. Chrome usually returns 1; Safari passes the value through.

How it builds the transcripts:
- It collects every result. The primary transcript joins each `results[i][0].transcript`. The alternatives come from `results[last][k]` when there is a single result.
- It grades only final results. **If `end` arrives with only interim results (the WebKit quirk), it uses the last interim text.**

How it resolves `result`:
- `end` with no text → `{ok:false, error:'no-speech'}`.
- `error` event → the mapped code. Unknown codes become `'network'`; `phrases-not-supported` and `bad-grammar` become `'service-not-allowed'`. It waits for `end` before resolving, so the next start never overlaps.
- `maxMs` timeout → `rec.stop()`. If `end` doesn't arrive within 1500 ms → `abort()` and resolve with what it has, or `'timeout'`.
- `stop()` asks for the final result; the learner's "Done" button calls it.
- `abort()` → `{ok:false, error:'aborted', byUs:true}`.

`processLocally` is not used. Server recognition is better for Korean, and Chrome may not have the pack.

### `src/lib/speech/recorder.ts`
```ts
export const RECORDER_MIME_ORDER = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/ogg;codecs=opus'];
export function pickRecorderMime(isTypeSupported: (t: string) => boolean): string | null;
/** MIME to send to Gemini: webm→'audio/webm', mp4→'audio/m4a', ogg→'audio/ogg'; codecs stripped. */
export function geminiMimeFor(recorded: string): string;
export function startRecording(env: Pick<SpeechEnv,'getUserMedia'|'MediaRecorder'|'setTimeout'|'clearTimeout'>, opts?: {
  maxMs?: number /*8000*/; minMs?: number /*500*/; minBytes?: number /*1000*/;
}): { result: Promise<{ ok: true; blob: Blob; mimeType: string; ms: number } | { ok: false; error: SpeechErrorCode; byUs?: boolean }>; stop(): void; abort(): void }
```
- It calls `getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 } })` synchronously, inside the tap.
- `MediaRecorder` gets the picked MIME type, and `start()` is called with no timeslice. The chunks are joined on `stop`.
- **Every path (stop, abort, error, timeout, too short) runs `stream.getTracks().forEach(t => t.stop())` in a `finally`.**
- Error mapping:
  - getUserMedia `NotAllowedError` or `SecurityError` → `not-allowed`
  - `NotFoundError` or `OverconstrainedError` → `no-mic` (a PC without a mic)
  - `NotReadableError` or `AbortError` → `mic-busy`
  - no MediaRecorder, or no MIME type supported → `unsupported`
  - shorter than `minMs` or smaller than `minBytes` → `no-speech`

### `src/lib/speech/gemini.ts`
```ts
export const GEMINI_HOST = 'https://generativelanguage.googleapis.com';
export const TRANSCRIBE_PROMPT = `Transcribe the Korean speech in this audio exactly as spoken, in Hangul.
The speaker is a beginner learner: keep their mistakes; do not correct grammar, particles or vocabulary; do not add or drop words.
Write numbers as spoken, in Hangul words, never digits. No romanization, no translation.
If there is no speech, return an empty transcript.`;
export interface GeminiOptions { apiKey: string; model: string; fetch: typeof fetch; timeoutMs?: number /*15000*/; signal?: AbortSignal; online?: () => boolean }
export function isTranscribeModel(model: string): boolean;            // /transcribe/i
export function buildTranscribeRequest(model: string, base64: string, mime: string, apiKey: string): { url: string; init: RequestInit };
export function parseTranscribeResponse(json: unknown, kind: 'generate' | 'interactions'): Transcription;
export function mapGeminiError(status: number, body: unknown): SpeechErrorCode;
export async function transcribeWithGemini(audio: Blob, mime: string, o: GeminiOptions): Promise<Transcription>;
export async function testGeminiKey(o: GeminiOptions): Promise<{ ok: true } | { ok: false; error: SpeechErrorCode }>;
export function bytesToBase64(bytes: Uint8Array): string;             // chunked btoa (no FileReader dependency)
export function silentWav(ms: number, sampleRate?: number): Uint8Array; // for testGeminiKey
```

**The `generateContent` path** is the default, for any model that is not a transcribe model.
- URL: `${GEMINI_HOST}/v1beta/models/${encodeURIComponent(model)}:generateContent`. **The key never goes in the URL.**
- Headers: exactly `{'Content-Type':'application/json','x-goog-api-key': apiKey}`.
- Body:
  ```json
  { "contents": [{ "role": "user", "parts": [ { "text": TRANSCRIBE_PROMPT }, { "inlineData": { "mimeType": mime, "data": base64 } } ] }],
    "generationConfig": { "responseMimeType": "application/json",
      "responseSchema": { "type": "OBJECT", "properties": { "transcript": { "type": "STRING" } }, "required": ["transcript"] },
      "maxOutputTokens": 256, "thinkingConfig": <see below> } }
  ```
- `thinkingConfig` depends on the model:
  - `/^gemini-3(\.\d+)?-flash/` (this includes flash-lite) → `{thinkingLevel:'MINIMAL'}`
  - `/^gemini-2\.5-flash/` → `{thinkingBudget:0}`
  - anything else → omit it
  
  If the reply is 400 INVALID_ARGUMENT and the message mentions "thinking", retry once without `thinkingConfig`.
- No `temperature` is sent.
- **The expected answer is never put in the prompt**, because it would bias the transcript towards the right answer.
- Parsing: join `candidates[0].content.parts[].text`. Then `JSON.parse` → `.transcript`. If that fails, strip ```` ``` ```` fences and quotes and use the raw text.
- `promptFeedback.blockReason`, or `finishReason` of SAFETY or PROHIBITED_CONTENT → `gemini-blocked`. An empty transcript → `no-speech`.

**The Interactions path** (for `gemini-3.5-transcribe`) is less verified: it is covered by fakes only, so check it once with a real key.
- URL: `${GEMINI_HOST}/v1beta/interactions`, with the same two headers. **No `api-revision` header.**
- Body: `{ model, store: false, input: [{ type: 'audio', mime_type: mime, data: base64 }], generation_config: { transcription_config: { language_codes: ['ko-KR'] } } }`. This uses verbatim mode. Do not send `mode: 'smart'`, because it removes disfluencies. Do not send `custom_vocabulary`, because it would bias towards the answer.
- Parsing: `output_text`. Otherwise join the `text` items in the `content` of the `steps[]` entry whose `type === 'model_output'`.

**Error mapping**
| Response | Code |
|---|---|
| 400 with `API_KEY_INVALID` or "API key not valid" | `gemini-key` |
| 403 | `gemini-key` (refused, blocked or leaked key, or free tier not available) |
| 404 | `gemini-model` |
| 429 | `gemini-quota` |
| 400 `FAILED_PRECONDITION` with "location" | `gemini-region` |
| other 4xx | `gemini-failed` |
| 5xx, timeout, `TypeError` (fetch or CORS) | `gemini-failed`; `network` if `online()` is false |

- One automatic retry after 800 ms, only for 500 and 503. No retry for 429.
- Timeout through an `AbortController`, merged with the caller's `signal`.
- **The key must never appear in thrown errors, `detail`, notes or console output.**
- `testGeminiKey` sends `silentWav(300)` through the same path. It passes when the reply parses, including an empty transcript, which counts as `no-speech`. So it tests the key, the model, CORS and the audio path in one go.
- Size check: 8 s of audio is about 50–130 KB, or about 180 KB as base64, far below the 20 MB limit. Reject anything over 4 MB with `gemini-failed`.

### `src/lib/grading/numbers.ts` and `src/lib/grading/spoken.ts`
These live in grading, not speech, so the validator and tests can share them. See §2.

### `src/lib/speech/machine.ts`: the SpeakControls state machine as a pure reducer (see §3)
```ts
export function initialSpeakState(ctx: { browserOk: boolean; geminiReady: boolean; sessionEngine: Engine | null }): SpeakState;
export function speakReducer(s: SpeakState, ev: SpeakEvent): SpeakState;
export function resultFor(s: SpeakState): ExerciseResult | null;   // what to report (once) when s.phase === 'done'
```

### `src/lib/speech/sessionEngine.ts`
A per page-load memory of which engine works: `getSessionEngine(): 'browser'|'gemini'|null`, `setSessionEngine()`, `__resetForTests()`. It is not persisted (see open question 9).

### `src/lib/speech/messages.ts`
`messageFor(code, ctx:{standalone, hasKey, isIOS}) → { title: string; body: string }`. The texts are in §3.3.

## 2. Spoken-answer grading rules

Function: `gradeSpoken(heard: string[], expected: string[]): SpokenGrade` in `src/lib/grading/spoken.ts`.
```ts
export const SPOKEN_CORRECT = SPEECH_PASS; // 0.80 (PLAN §9), see open question 1
export const SPOKEN_CLOSE = 0.60;
export type SpokenBand = 'correct' | 'close' | 'wrong' | 'empty';
export interface SpokenGrade { band: SpokenBand; similarity: number; heard: string; best: string; diff: SyllableDiff[]; exact: boolean }
```

**Steps**
1. **Normalise** every heard alternative and every expected answer: NFC, trim, collapse whitespace, take the text before `\n`, and cap at 200 characters. `toJamoSequence` already removes spaces, punctuation and symbols, so "네, 맞아요" equals "네 맞아요" and "두잔" equals "두 잔".
2. **Expand numbers** in heard text with `numberVariants(text): string[]` (in `numbers.ts`), capped at 8 variants:
   - Remove thousands separators between digits (`1,000` → `1000`).
   - Every digit run N gives the Sino-Korean form (0 영, 1 일 … 십 백 천 만), for example `15` → `십오`.
   - For 1–99 it also gives the native form used before counters: 한 두 세 네 다섯 여섯 일곱 여덟 아홉 열 열한 … 스무 / 스물X … 아흔아홉. So `2잔` → `두잔`, `3시` → `세시`, `20살` → `스무살`.
   - `H:MM` gives `{native H}시 {sino MM}분`, and `H:30` also gives `{native H}시 반`. `H:00` gives `{native H}시`.
   - Combine the variants per digit run, keeping the first 8. Heard text with no digits gives `[text]`.
   - Expected answers are written in Hangul by the lesson rules, so they are not expanded.
3. **Score** each pair as `jamoSimilarity(variant, expected)`, for every variant of every heard alternative against every expected answer. Take the maximum.
   - Ties: earlier alternative first, then the expected answer's order in the lesson (matching `gradeSpeech`).
   - `best` is the winning expected answer. `heard` is the original text of the winning alternative, not the number variant, so the learner sees what was recognised. `diff = syllableDiff(best, winningVariant)`; export a wrapper from `similarity.ts`.
4. **Choose the band.** Exactly one band applies:
   - every alternative is empty after normalisation → `'empty'`. This is not a graded try; the machine treats it as `no-speech`.
   - `sim ≥ 0.80` → `'correct'` (`exact = sim === 1`)
   - `0.60 ≤ sim < 0.80` → `'close'` ("Almost", try again)
   - `sim < 0.60` → `'wrong'`

**Measured on the current `jamoSimilarity`** (I ran it at commit 54cd575). These become test fixtures.
| expected | heard | sim | band |
|---|---|---|---|
| 저는 학생이에요. | 저는 학생이에요 | 1.000 | correct (exact) |
| 저는 학생이에요. | 저는 학생이예요 | 0.941 | correct |
| 이거 얼마예요? | 이거 얼마에요 | 0.923 | correct |
| 안녕하세요. | 안녕하세여 | 0.917 | correct |
| 물 주세요. | 불 주세요 | 0.889 | correct (lenient, see open question 1) |
| 커피 두 잔 주세요. | 커피 2잔 주세요 | 0.867 raw, **1.000 after number expansion** | correct |
| 저는 학생이에요. | 저 학생이에요 | 0.824 | correct |
| 커피 두 잔 주세요. | 커피 한 잔 주세요 | 0.813 | correct (lenient, see open question 1) |
| 어디에 가요? | 어디 가요 | 0.800 | correct (boundary) |
| 학교에 가요. | 학교에 안 가요 | 0.786 | close |
| 학교에 가요. | 학교에 갔어요 | 0.786 | close |
| 세 시예요. | 3시예요 | 0.750 raw, **1.000 after expansion** | correct |
| 가요 | 과요 | 0.750 | close |
| 저는 학생이에요. | 저는 학생입니다 | 0.722 | close |
| 저는 학생이에요. | 저는 선생님이에요 | 0.700 | close |
| 가요 | 가세요 | 0.667 | close |
| 물 주세요. | 물 줘요 | 0.667 | close |
| 가요 | 가서 | 0.500 | wrong |
| 안녕하세요. | 안녕 | 0.500 | wrong |
| 세 시예요. | 3:00예요 | 0.500 raw, **1.000 after the H:MM rule** | correct |

**Mapping tries to an `ExerciseResult`** (at most 3 graded tries per exercise; `empty` and errors don't count as tries)
- Correct on the first graded try → `{correct:true}`.
- Correct on try 2 or 3, after a close or wrong try → `{correct:true, partial:true}`. This is "half right" as in PLAN §17: the box stays and the item is due tomorrow. The scheduler already handles `partial`.
- Three tries without a pass → `{correct:false}`. `answer` is the heard text of the best try.
- `answer` is always the heard Hangul, or `''` when self-graded.
- `detail` (kept under 8000 bytes):
  ```
  { engine: 'browser'|'gemini'|'self',
    heard: string (≤200),
    similarity: number (2 decimal places),
    band,
    tries: n,
    best_expected: string,
    errors: SpeechErrorCode[] (≤5),
    self_graded?: true }
  ```

## 3. SpeakControls: UX and state machine

### 3.1 States (`SpeakState.phase`)
| phase | Shown | Leaves on |
|---|---|---|
| `idle` | A big mic button, at least 64 px: "Tap and say it" (Gemini mode: "Tap to record"). Shows "Try N of 3" after the first try. | TAP_MIC → `listening` |
| `listening` | A pulsing mic, "Listening… say it now" and the live interim Hangul in grey. A **Done** button calls `stop()`. A thin countdown ring shows the time left. | FINAL → grade; ERROR → `error`; DONE_TAP → stays until FINAL or ERROR |
| `processing` (Gemini only) | A spinner, "Checking…" and a Cancel button. | FINAL / ERROR / CANCEL → `idle` |
| `feedback` (close or wrong) | "We heard: «heard»" in Hangul (`lang="ko"`). "Say: «best»" with the `diff`: wrong or missing syllables highlighted, extra ones struck through. A play button for `best` (TTS, allowed only once the mic is released). The message is "Almost! Listen and try again." for close, or "Not quite. Listen and try again." for wrong. **Try again (N left)** is primary; **Skip, I said it** is secondary. | TAP_MIC → `listening`; SELF → `done` |
| `error` | The friendly title and body for the code (§3.3), **Try again**, and the fallback offer (§3.2) when it applies. **Skip, I said it** appears from the first error on. | TAP_MIC / USE_GEMINI → `listening`; SELF → `done` |
| `manual` | When no engine is possible at all (no recognition and no MediaRecorder, or no recognition and no key): "Speech checking isn't available here: <reason>. Add a free Gemini key in Settings → Speech recognition to check your speaking." Shows **I couldn't** and **I said it**, the current self-graded buttons. | SELF(true or false) → `done` |
| `done` | Read-only. Shows "We heard: …" (Hangul) with the diff, or "You marked this as said." The player's FeedbackBar shows right or wrong below. | – |

Counters in the state: `engine`, `tries` (graded, at most 3), `errStreak` (in a row; reset by any non-empty transcript), `errors[]`.

**Reporting:** a `correct` grade, the third failed try or a SELF tap moves to `done`. The component calls `onResult(resultFor(state))` **exactly once**, guarded by a ref, as today. `disabled=true` at any time aborts the session and moves to `done` without reporting.

### 3.2 Engine choice and the Gemini fallback
**Start engine:** `sessionEngine` if it is set, otherwise `browser` when `recognitionCtor()` exists, otherwise `gemini` when a key is set and MediaRecorder works, otherwise `manual`.

**Offering Gemini**, PLAN §5: "after 2 failures in a row" means `errStreak ≥ 2` on the browser engine.
- **Proposed refinement:** errors that retrying can't fix offer the fallback on the **first** occurrence. These are `service-not-allowed`, `language-not-supported` and `unsupported` (which includes the Home Screen app). See open question 5.
- Key set → a primary button **"Check with Gemini instead"**. Tapping it is itself the gesture: it calls `startRecording` synchronously, sets `sessionEngine='gemini'` and goes to `listening`.
- No key → the text "To check your speaking another way, add a free Gemini key in Settings → Speech recognition.", with an **Open Settings** button. Settings is outside the lesson, so the button first asks "Leave this lesson? Your answers so far are saved." (the same confirm as the lesson's close button); Cancel stays on the exercise. **Skip, I said it** is shown.
- No MediaRecorder or no getUserMedia → no offer, only Skip.

**On the Gemini engine:** 2 errors in a row → offer only **Skip, I said it**, plus **Try again**. `gemini-key`, `gemini-model` and `gemini-region` disable Gemini for the session (`sessionEngine=null`). The message points to Settings.

**`not-allowed`:** Gemini needs the same mic permission, so offer it only if the browser `not-allowed` came from recognition while `getUserMedia` might still be allowed. On iOS, Safari can deny speech while allowing the mic. If `getUserMedia` then also fails with `not-allowed`, show the mic-blocked message and stop offering. Without a key, a browser `not-allowed` never shows the add-a-key hint (or the Settings button): a key can't unblock the mic, and the message already says how to allow it.

### 3.3 Friendly messages (`messages.ts`)
- **no-speech:** "I didn't hear anything." / "Tap the mic, then speak a little louder and closer."
- **aborted** (not ours): "Listening stopped." / "Tap the mic to try again."
- **audio-capture / mic-busy:** "Couldn't use the microphone." / "Another app may be using it. Close it and try again."
- **no-mic:** "No microphone found." / "Plug one in, or tap “Can't speak now”."
- **network:** "Speech checking needs the internet." / "Check your connection and try again."
- **not-allowed:**
  - Title: "The microphone is blocked for this site."
  - iPhone: "In Safari tap aA → Website Settings → Microphone → Allow, then try again."
  - PC: "Click the mic or lock icon in the address bar and allow the microphone."
- **service-not-allowed:**
  - Title: "Safari's speech recognition is off."
  - Body: "Turn on Dictation (Settings → General → Keyboard → Enable Dictation) or Siri, then try again."
  - Plus the Gemini offer.
- **unsupported, Home Screen, no recogniser:** "Speech checking isn't available in the Home Screen app." / "Use Gemini to check your speaking instead." (with a key) or "Add a free Gemini key in Settings → Speech recognition, or open the app in Safari." A recogniser that wouldn't start: "Speech checking didn't start in the Home Screen app." (never "open in Safari"). Right after Gemini failed, no text suggests Gemini.
- **unsupported, other:** "This browser can't check speech." / Gemini offer or Skip.
- **language-not-supported:** "This browser can't recognise Korean." / Gemini offer.
- **timeout:** "That took too long." / "Tap the mic and say it again."
- **gemini-key:** "Gemini didn't accept your key." / "Check it in Settings → Speech recognition (Test key)."
- **gemini-model:** "Gemini model “<model>” wasn't found." / "Use the default in Settings."
- **gemini-quota:** "The free Gemini limit is used up for now." / "Try again later, or skip this one."
- **gemini-region:** "Gemini's free tier isn't available here." / "Skip this one."
- **gemini-blocked / gemini-failed:** "Gemini couldn't check that." / "Try again."

### 3.4 What the learner sees
- **Correct:** SpeakControls shows "We heard: «heard»" with a check mark. Only when it isn't exact, it adds a small diff of `best`. FeedbackBar says "Correct!".
- **Partial:** FeedbackBar's `titleFor` says "Right, after a small fix", which is typing wording. **Change:** when `exercise.skill === 'speaking'` and `partial`, say "Right, on another try".
- **Wrong after 3 tries:** FeedbackBar shows the correct answer through `correctAnswerParts`, already Hangul. SpeakControls keeps showing what was heard.
- Do not put the heard text in `ExerciseResult.note`. FeedbackBar renders the note as a plain `<p>` without `lang="ko"`. Show it inside SpeakControls with `KoText` or `lang="ko"` instead.
- Hangul only; nothing is romanized. Interim and heard text are shown as recognised. When Latin letters or digits are heard, show them as they are; grading uses the number variants.

### 3.5 Interplay with the rest of the player
- **"Can't speak now" (SkipButtons):** stays visible in every phase until the exercise is answered. Tapping it unmounts the exercise. **The cleanup in SpeakControls' `useEffect` return must:**
  - abort the session (recognition `abort()`, recorder `abort()`, which stops the tracks)
  - abort the Gemini fetch
  - bump a generation counter so late `result` or `end` events and fetch replies are ignored.
  
  No attempt is recorded; the player already sends the 'skipped' note.
- **Help:** no change. `withHelp` wraps whatever SpeakControls reports. Help level 2 shows the answer, so saying it then counts as helped.
- **Already know** before answering: the same unmount cleanup applies.
- **Flags, More, word marking:** unaffected. Word marking taps must not start the mic; only the mic button does.
- **Dialogue "say it" step** (see open question 4): add `<SpeakControls variant="practice" expected={[line.ko]} …/>` under each answered "you" turn, in place of the plain "Say it out loud." text, while speaking isn't paused.
  - Practice mode is a compact mic, "Say it", that grades and shows the result inline (✓ / Almost + diff).
  - It **never calls onResult**, never blocks Check or Continue and never records an attempt.
  - New optional props, backward compatible:
    ```ts
    variant?: 'answer' | 'practice'; // default 'answer'
    onPractice?(g: SpokenGrade): void;
    ```
  - Only one practice session may run at a time: starting one aborts the others. A small module-level "active session" registry in `machine.ts` handles this.
  - Starting the mic calls `stopSpeaking()` and cancels the running `revealFrom` speech.
  - Hidden while speaking is paused (PLAN §17).
- **ListenRepeatChain:** no mic. It stays hands-free and self-graded. iOS recognition stops on silence and can't restart without a tap, so a hands-free loop would break "mic only from a tap".

### 3.6 iPhone and Safari constraints (each needs a test)
1. The mic starts only inside a click handler. `startBrowserRecognition` and `startRecording` are called **synchronously** in the handler. The only work before them is `env.stopSpeaking()`: **cancel TTS before the mic**, so the prompt's auto-play doesn't overlap.
2. Never auto-start the mic, not even on `speak_repeat` (hands_free).
3. Release the mic as soon as speech ends, before the play button or any TTS is enabled: on `end`, `stop`, an error or unmount. With Gemini, the tracks are stopped **before** the upload.
4. While `listening` or `processing`, the exercise's own play and slow buttons are disabled. Tapping one first aborts listening.
5. Keep `echoCancellation: true`. With it off, iOS routes output to the quiet earpiece (WebKit 326286).
6. Optional and feature-detected: if `navigator.audioSession` exists (WebKit's Audio Session API, Safari 16.4+, **verify on the device**), set `type = 'play-and-record'` before the **Gemini recording** and `'auto'` after the release, so TTS returns to the loudspeaker. Never before the browser's recogniser (iOS 27.2 deafness); it starts under `'auto'`.
7. The Home Screen app uses the browser recogniser when it exists (feature detection only). There, a session that heard nothing at all offers Gemini after the first one (with a key), `audio-capture` offers it at once, and two silent sessions in a row make Gemini the engine for the page load (any change of the page's engine starts a new run, so it is always two in a row). From the second silent session in a row on the page load (also on a later exercise), no-speech and timeout say "Safari's speech recognition didn't respond in the Home Screen app." / "Use Gemini to check your speaking instead." (with a key) or "Try again, open the app in Safari, or skip this one." plus the add-a-key hint at once (without a key). Every tap creates a fresh recogniser and aborts the previous one first.
8. Tap targets are at least 44 px and the mic at least 64 px. Interim and heard text use 16 px or more. Pulsing animations are off under `prefers-reduced-motion`.

## 4. Settings

**Changes in `src/lib/settings/index.ts`**
- `DEFAULT_SPEECH_MODEL = 'gemini-3.5-flash-lite'`.
- Add `LEGACY_DEFAULT_MODELS = ['gemini-2.5-flash']`. `normalizeSettings` maps these to the new default, so every existing row moves over silently.
- Export `SPEECH_MODEL_SUGGESTIONS = ['gemini-3.5-flash-lite', 'gemini-3.5-transcribe', 'gemini-3.1-flash-lite', 'gemini-3.6-flash']`.
- Export `isRetiringModel(m)` for `/^gemini-2\.5-(flash|pro)$/`.

**New migration `supabase/migrations/0005_speech_model.sql`**
```sql
alter table public.settings alter column speech_model set default 'gemini-3.5-flash-lite';
update public.settings set speech_model = 'gemini-3.5-flash-lite' where speech_model = 'gemini-2.5-flash';
```

**`SettingsScreen` SpeechSection**
1. **Status line** for this device:
   - "Speech checking: Safari's Korean recognition ✓"
   - or "not available in the Home Screen app" (only when there is no recogniser), with "Add a Gemini key below to check speaking, or open the app in Safari."
   - or "Not available in this browser"
   
   Then "Gemini fallback: key saved ✓ / no key".
2. A **"Test speech recognition"** button, as a tap. It runs a browser session and shows "Heard: «…»" or the friendly error. This is the quickest way to find out that Dictation or Siri is off.
3. **Key field** (existing Save, Show and Remove), plus:
   - **"Test key"**, which tests the *draft* value if it changed and the saved one otherwise, by calling `testGeminiKey({apiKey, model})`. On success: "Key works with gemini-3.5-flash-lite." On failure: the §3.3 message.
   - A helper line: "Get a free key in Google AI Studio (aistudio.google.com) → Get API key. Optional: restrict it to the Generative Language API and this site's address."
4. **Model field:** a text input with a `<datalist>` of `SPEECH_MODEL_SUGGESTIONS` and "Default: gemini-3.5-flash-lite". When `isRetiringModel`, warn: "This model is being retired (1 Dec 2026). Use the default."
5. **One-line data-use note:** "Clips of your spoken answers are sent to Google only when Gemini checks them. On the free tier Google may use them to improve its products and people may review them, except in the EEA, UK and Switzerland, where its paid-tier terms apply. Don't say anything private."

**Where things are stored**
- The key lives in `settings.gemini_api_key`, protected by owner-only RLS, and in the `kdf-settings` localStorage cache on the device. It is already removed on sign-out.
- It is never in `.env*`, the bundle, git, attempts, `detail`, `feedback_notes`, console output, URLs or error text.
- `tests/e2e` use the fake key `'test-gemini-key'`.
- `sessionEngine` lives only in memory.

## 5. Tests

### Unit tests (Vitest, no DOM, all fakes injected)
- `src/lib/grading/numbers.test.ts`:
  - Sino and native forms for 0–99 and 100, 1000, 10000
  - `1,000원`, `2잔` → `두잔`, `20살` → `스무살`, `11시` → `열한시`, `3:30` → `세시삼십분` / `세시반`, `3:00`
  - several digit runs, capped at 8; text without digits unchanged
- `src/lib/grading/spoken.test.ts`:
  - the §2 table (similarity to 3 decimal places, and the band)
  - exactly one band, including on the 0.80 and 0.60 boundaries
  - best of alternatives × expected, with tie order
  - `empty` for `['', '  ', '.']`
  - punctuation and spacing ignored; `heard` keeps the original text, digits included; `diff` statuses
- `src/lib/speech/browserRecognizer.test.ts` with a scriptable `FakeRecognition extends EventTarget`:
  - lang, continuous and maxAlternatives are set
  - `start` is called before the function returns, which proves it is synchronous
  - final result → transcripts with alternatives
  - interim only, then `end` → uses the last interim text
  - `end` without results → no-speech
  - every error code is mapped, and resolution waits for `end`
  - `maxMs` → `stop()`, then a forced `abort` 1500 ms later (fake timers)
  - our `abort()` → `byUs:true`
  - late events after `abort` are ignored
- `src/lib/speech/recorder.test.ts`:
  - `pickRecorderMime` for a Safari-before-18.4 set (mp4 only), a Safari-18.4+ set and a Chrome set
  - `geminiMimeFor`
  - tracks are stopped on stop, abort, error, timeout and a short clip
  - error names are mapped
  - the constraints include `echoCancellation: true`
- `src/lib/speech/gemini.test.ts` with an injected `fetch`:
  - request URL and method; headers are **exactly** the two; no `key=` in the URL
  - camelCase body, prompt text, `inlineData.mimeType`; no expected answer anywhere in the body
  - `thinkingConfig` per model, and the retry without it on a "thinking" 400
  - Interactions shape with `store:false` and `language_codes:['ko-KR']`
  - parsing JSON, fenced, plain, blocked, empty and Interactions `steps` replies
  - status mapping per the table
  - one retry on 503, none on 429
  - timeout and abort
  - `online()=false` → network
  - the key never appears in a returned or thrown value (scan with `JSON.stringify`)
  - `bytesToBase64` against `Buffer`; `silentWav` header bytes
- `src/lib/speech/machine.test.ts`:
  - the full table of transitions
  - errStreak 2 → offer: 'gemini' with a key, 'no-key' without one
  - immediate offer for the codes that can't be fixed by retrying
  - Gemini errors → Skip only; key, model and region errors clear sessionEngine
  - 3 tries → wrong; a pass on try 2 → partial
  - empty doesn't count as a try
  - SELF → `{correct:true, answer:'', selfGraded:true, detail:{engine:'self', self_graded:true}}`
  - manual mode; disabled → done without reporting
  - practice variant never produces a result
  - `resultFor` is called only once
- `src/lib/speech/messages.test.ts`: every code has a text, the iPhone and PC variants, and no romanization.
- `src/lib/settings/settings.test.ts`: the legacy model is mapped to the new default; `isRetiringModel`.
- `src/player/exercises/speakExercises.render.test.tsx`, extended:
  - SpeakControls renders the idle mic with an injected env that has a recogniser
  - manual mode with an empty env
  - practice variant markup
  - no romanization
- If open question 3 is accepted: `src/lib/review/scheduler.test.ts` and `src/lib/sync/progress` tests check that a self-graded correct answer moves the box but does not add 'speaking' to `skills_correct`.

### Playwright tests (new `tests/e2e/speech.spec.ts` and `tests/e2e/speechFakes.ts`; both projects)
These are to be written and run later by app-tester. Port 4174 is busy now.

`installSpeechFakes(page, { recorderTypes })` runs through `addInitScript` before app code and installs:
- **Gesture flag:** the existing pattern.
- **`FakeRecognition extends EventTarget`**, defined on both `window.SpeechRecognition` and `window.webkitSpeechRecognition`.
  - A script queue: `window.__sr.push({interim?:string[], final?:string[]} | {error:code})`.
  - `start()` records `{lang, maxAlternatives, interimResults, continuous, afterGesture, ttsCancelledBefore}`, then plays the next scripted outcome asynchronously (`start`, then `result` events built as array-likes with `isFinal`, `length` and `[k].transcript`, then `end`; or `error` then `end`).
  - It calls both `onX` and the listeners.
  - It records `abort()` and `stop()`.
- **Fake `navigator.mediaDevices.getUserMedia`** that resolves to `{ getTracks: () => [track] }`. Each `track.stop()` lowers `window.__mic.live`. Rejection can be scripted with a named `DOMException`.
- **Fake `MediaRecorder`** with `static isTypeSupported(t)` driven by `recorderTypes`: `['audio/mp4']` for `iphone-webkit` and `['audio/webm;codecs=opus','audio/webm']` for `desktop-chromium`. `stop()` dispatches `dataavailable` with a 2 KB Blob, then `stop`.
- **Settings and the Gemini endpoint:**
  - Seed the key by mocking `GET /rest/v1/settings` to return `{gemini_api_key:'test-gemini-key', speech_model:'gemini-3.5-flash-lite', …}` after `signedIn()`.
  - `page.route('https://generativelanguage.googleapis.com/**', …)` answers OPTIONS with 204 and the CORS headers `access-control-allow-origin:*`, `access-control-allow-headers: content-type, x-goog-api-key`, `access-control-allow-methods: POST`.
  - On POST it records the URL, headers and body, and fulfils with a scripted JSON reply (with the CORS headers) or a status (400 API_KEY_INVALID, 403, 404, 429, 503).

Scenarios:
1. No `speak`, `recognition.start` or `getUserMedia` happens before the first tap. Every mic call has `afterGesture` true and comes after a TTS `cancel()`.
2. `speak_repeat`, exact transcript → "Correct!". The attempt row has `answer_given` = the transcript, `detail.engine='browser'` and `similarity:1`; the recognition lang was `ko-KR`.
3. A close transcript (학교에 안 가요) → "Almost!", with "We heard" in Hangul and highlighted syllables. Try again, exact → correct with `partial:true` on the attempt.
4. Three wrong transcripts → wrong; FeedbackBar shows the correct answer.
5. Digits: "커피 2잔 주세요" passes against "커피 두 잔 주세요."
6. Each error code shows its message and Try again. `no-speech` twice with no key → the "add a free Gemini key in Settings" text and Skip.
7. Two errors with a key → "Check with Gemini instead":
   - `getUserMedia` after the gesture, then Done
   - one POST with the exact two headers, no `key=`, and `inlineData.mimeType` = `audio/m4a` (WebKit) or `audio/webm` (Chromium) with base64 data
   - graded correct; `__mic.live === 0` before the reply arrives
8. A single `service-not-allowed` → immediate offer plus the Dictation/Siri text.
9. Gemini 429, 403 and 404 replies and `context.setOffline(true)` each show the right message, and no key text appears in the DOM.
10. Skip, I said it → attempt `correct:true` with `detail.self_graded:true`.
11. "Can't speak now" while listening → `abort()` called, `__mic.live === 0`, no attempt. A scripted late `result` fired afterwards changes nothing.
12. `speak_respond` with two `expected_ko` answers → the best match is graded and diffed.
13. After switching to Gemini, the next speaking exercise starts recording directly, with no browser recognition start.
14. `SpeechRecognition` deleted and no key → manual mode with the explanation; "I said it" and "I couldn't" work.
15. Dialogue practice mic (if adopted):
    - shows inline ✓ or Almost and records no attempt
    - hidden while speaking is paused
    - starting it cancels TTS
16. Settings:
    - default model `gemini-3.5-flash-lite`; a seeded `gemini-2.5-flash` row is shown migrated
    - Test key passes on 200 and shows the key message on a scripted 400 or 403
    - the retiring-model warning appears
    - the data-use note is visible
    - the key input has `type=password`
    - "Test speech recognition" shows the heard text
    - 44 px targets, inputs at 16 px or more, no horizontal scroll at iPhone width
17. Reduced motion: no pulse animation on the mic.

**Manual checks on the real devices** (app-tester can't do these):
- iPhone Safari with Dictation and Siri off → confirm the actual error code.
- The Home Screen icon.
- TTS volume and loudspeaker route after using the mic (iOS 26 and 27).
- A real Gemini call from the deployed origin, which checks CORS and that `audio/m4a` is accepted for Safari's mp4 recording; fall back to `'audio/mp4'` if it is refused.
- Chrome on the PC with a real mic, and with no mic (`no-mic` message).

## 6. Open questions for the learner (ANSWERED: see PLAN.md §18, which overrides this spec)
1. **How strict should speaking be?** PLAN says 0.80 jamo similarity passes. That lets one-sound swaps through, such as 물 → 불 (0.89) and 두 잔 → 한 잔 (0.81).
   - **Default:** keep 0.80 as a pass, and add an "Almost, try again" band from 0.60 to 0.80.
   - Alternative: pass at 0.85, so 한 잔 and 어디 가요 become "Almost".
2. **Retries:** **Default:** up to 3 tries per speaking exercise. Passing on try 2 or 3 counts as half right (due tomorrow, like typing); 3 misses count as wrong.
3. **"Skip, I said it":** **Default:** it counts as correct for the review box, but not towards "mastered in 2 skills" for speaking. It is stored as `detail.self_graded`. If it made items due tomorrow, a device where recognition never works would pile up reviews.
4. **Dialogue "say it" step:** **Default:** add an optional practice mic that gives instant ✓ / Almost feedback and is never graded or recorded. Alternative: keep the plain "Say it out loud." text.
5. **When to offer Gemini:** PLAN says after 2 failures in a row. **Default:** keep that for most errors, but offer it after the **first** error that can't be fixed by trying again (speech recognition off, Home Screen app, Korean not supported).
6. **Gemini model:** `gemini-2.5-flash` is retired on 1 Dec 2026. **Default:** `gemini-3.5-flash-lite`, with saved settings moved over automatically. Alternative: `gemini-3.5-transcribe`, a dedicated speech-to-text model that keeps mistakes verbatim, but it uses Google's newer Interactions API, which we have only tested with fakes.
7. **Show what was heard even when correct?** **Default:** yes, small, in Hangul.
8. **Home Screen icon:** Safari's recognition is undocumented there (see §0). **Default:** use it when it exists, with quick Gemini fallbacks; without it, use Gemini automatically if a key is set, otherwise lead with "add a free Gemini key", then "open in Safari".
9. **Remember Gemini for the rest of the session once chosen:** **Default:** yes, until the page reloads. Nothing is saved.
10. **Data-use note:** Settings uses Europe/Madrid. Under Google's terms, EEA users get paid-tier data terms even for free quota. The terms also require users to be 18 or older. **Default:** the one-line note in §4. Confirm she is in Spain or elsewhere in the EEA.
11. **Listen-and-repeat chains:** **Default:** keep them hands-free and self-graded, with no mic.

## Sources
- Gemini models and deprecations: https://aistudio.google.com/docs/models (redirected from https://ai.google.dev/gemini-api/docs/models), https://aistudio.google.com/docs/models/gemini-2.5-flash, https://aistudio.google.com/docs/models/gemini-3.5-flash-lite, https://aistudio.google.com/docs/models/gemini-3.5-transcribe
- Pricing and free tier: https://aistudio.google.com/docs/pricing
- Rate limits: https://aistudio.google.com/docs/rate-limits ; community report on transcribe RPD: https://discuss.ai.google.dev/t/tier-2-gemini-3-5-transcribe-shows-10-000-rpd-but-api-enforces-100-rpd/183223
- Audio input, MIME types, 20 MB, 32 tokens/s: https://aistudio.google.com/docs/audio ; transcription: https://aistudio.google.com/docs/transcribe
- generateContent reference: https://aistudio.google.com/api-reference/generate-content ; Interactions API and the legacy status of generateContent: https://aistudio.google.com/docs/interactions , https://aistudio.google.com/docs/migrate-to-interactions.md.txt , https://blog.google/innovation-and-ai/technology/developers-tools/interactions-api-general-availability
- Gemini 3.5 thinking levels and sampling advice: https://ai.google.dev/gemini-api/docs/whats-new-gemini-3.5 , https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/gemini/3-5-flash-lite
- Browser fetch and the api-revision 403: https://discuss.ai.google.dev/t/interactions-api-javascript-sdk-403-error-when-running-in-browser-but-raw-fetch-request-works/173241 ; key guidance: https://ai.google.dev/gemini-api/docs/api-key
- Errors: https://aistudio.google.com/docs/troubleshooting
- Terms (data use, EEA/UK/CH, 18+): https://aistudio.google.com/docs/terms
- Web Speech API: https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition , https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognitionErrorEvent/error , https://caniuse.com/speech-recognition
- Safari Home Screen and Siri/Dictation: https://bugs.webkit.org/show_bug.cgi?id=225298 , https://developer.apple.com/forums/thread/748048 , https://heise.de/-10749652 , https://www.technetexperts.com/ios-safari-speechrecognition-not-working/
- WebKit interim-result quirks: https://github.com/WebKit/Documentation/issues/120 , https://webreflection.medium.com/taming-the-web-speech-api-ef64f5a245e1
- Chrome on-device recognition: https://developer.mozilla.org/docs/Web/API/SpeechRecognition/processLocally , https://groups.google.com/a/chromium.org/g/chrome-ai-dev-preview-discuss/c/Rlyc2uAsFCY
- MediaRecorder on Safari 18.4: https://bugs.webkit.org/show_bug.cgi?id=290002 , https://www.testmuai.com/web-technologies/mediarecorder/ ; MediaStreamTrack.stop: https://developer.mozilla.org/en-US/docs/Web/API/MediaStreamTrack/stop
- iOS mic and audio routing: https://bugs.webkit.org/show_bug.cgi?id=326286 , https://bugs.webkit.org/show_bug.cgi?id=218815 , https://bugs.webkit.org/show_bug.cgi?id=278598

## Relevant files
- Change:
  - C:\Users\Kevin\Desktop\Korean\src\player\exercises\SpeakControls.tsx
  - C:\Users\Kevin\Desktop\Korean\src\player\exercises\Dialogue.tsx
  - C:\Users\Kevin\Desktop\Korean\src\player\FeedbackBar.tsx (`titleFor`)
  - C:\Users\Kevin\Desktop\Korean\src\lib\settings\index.ts
  - C:\Users\Kevin\Desktop\Korean\src\screens\SettingsScreen.tsx (SpeechSection)
  - C:\Users\Kevin\Desktop\Korean\src\lib\sync\progress.ts and C:\Users\Kevin\Desktop\Korean\src\lib\review\scheduler.ts (only if open question 3 is accepted)
- New:
  - C:\Users\Kevin\Desktop\Korean\src\lib\speech\{types,env,browserRecognizer,recorder,gemini,machine,sessionEngine,messages}.ts
  - C:\Users\Kevin\Desktop\Korean\src\lib\grading\{numbers,spoken}.ts
  - C:\Users\Kevin\Desktop\Korean\supabase\migrations\0005_speech_model.sql
  - C:\Users\Kevin\Desktop\Korean\tests\e2e\{speech.spec,speechFakes}.ts
- Reuse:
  - C:\Users\Kevin\Desktop\Korean\src\lib\grading\similarity.ts (export a `syllableDiff` wrapper)
  - C:\Users\Kevin\Desktop\Korean\src\lib\audio\speak.ts (`stopSpeaking`)
  - C:\Users\Kevin\Desktop\Korean\tests\e2e\fixtures.ts
- Scratch script I used for the similarity table: C:\Users\Kevin\AppData\Local\Temp\claude\386c373c871188ce\ca11cb71-718a-4b77-9004-0be51b2fc97e\scratchpad\sim.mts