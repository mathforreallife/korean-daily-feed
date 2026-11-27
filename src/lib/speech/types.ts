// Shared types for speech input (build step 6, docs/step6-speech-spec.md §1).
// Pure types only: no browser access here.

/** Which engine checked a spoken answer. 'self' = the learner tapped "Skip, I said it". */
export type Engine = 'browser' | 'gemini' | 'self';

export type SpeechErrorCode =
  | 'no-speech'
  | 'aborted'
  | 'audio-capture'
  | 'network'
  | 'not-allowed'
  | 'service-not-allowed'
  | 'language-not-supported'
  /** No recogniser / recorder at all, or the iPhone Home Screen app. */
  | 'unsupported'
  | 'no-mic'
  | 'mic-busy'
  | 'timeout'
  | 'gemini-key'
  | 'gemini-model'
  | 'gemini-quota'
  | 'gemini-region'
  | 'gemini-blocked'
  | 'gemini-failed';

export const SPEECH_ERROR_CODES: readonly SpeechErrorCode[] = [
  'no-speech',
  'aborted',
  'audio-capture',
  'network',
  'not-allowed',
  'service-not-allowed',
  'language-not-supported',
  'unsupported',
  'no-mic',
  'mic-busy',
  'timeout',
  'gemini-key',
  'gemini-model',
  'gemini-quota',
  'gemini-region',
  'gemini-blocked',
  'gemini-failed',
];

export type Transcription =
  /** transcripts: best first, NFC, trimmed, non-empty, no duplicates. */
  | { ok: true; engine: 'browser' | 'gemini'; transcripts: string[] }
  /** byUs: we aborted (unmount / cancel); never shown to the learner. */
  | { ok: false; error: SpeechErrorCode; byUs?: boolean };

/** Minimal Web Speech surface we use (lib.dom lacks the SpeechRecognition interface itself). */
export interface RecognitionLike extends EventTarget {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((e: SpeechRecognitionEvent) => void) | null;
  onerror: ((e: SpeechRecognitionErrorEvent) => void) | null;
  onend: ((e: Event) => void) | null;
  onstart: ((e: Event) => void) | null;
  onspeechstart?: ((e: Event) => void) | null;
}

export type RecognitionCtor = new () => RecognitionLike;

/** A running recognition: `stop()` asks for the final result ("Done"), `abort()` drops it. */
export interface Session {
  result: Promise<Transcription>;
  stop(): void;
  abort(): void;
}

/** Timer functions, injectable so tests can use fake timers. */
export interface SpeechTimers {
  setTimeout: typeof setTimeout;
  clearTimeout: typeof clearTimeout;
}

/** NFC, trimmed, inner whitespace collapsed. */
export function cleanTranscript(text: string): string {
  return text.normalize('NFC').replace(/\s+/g, ' ').trim();
}

/** Cleans, drops empties and duplicates, keeps order (best first). */
export function cleanTranscripts(texts: readonly string[]): string[] {
  const out: string[] = [];
  for (const t of texts) {
    const c = cleanTranscript(t);
    if (c && !out.includes(c)) out.push(c);
  }
  return out;
}
