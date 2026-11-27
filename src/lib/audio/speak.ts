// Korean text-to-speech with the browser's speechSynthesis (PLAN §5, §16).
// iOS rules: audio may only start inside a tap handler, so the first tap calls
// unlockAudio(); after that, speak() works from anywhere. Always cancel before
// a new utterance.
//
// Voice: the learner's choice from Settings when this device has it,
// otherwise the best Korean voice available (see voices.ts). Re-picked when
// the browser's voice list changes and when settings change.
// Rate: Settings' speed is the default. An explicit Korean rate from a caller
// is scaled by settingsRate / 0.9, so "slow" stays relatively slow.
// The mic: nothing plays into an open mic. Every utterance first aborts the
// speaking session holding the mic (lib/speech/micLock.ts), which goes back
// quietly to where it was, as if cancelled.

import { DEFAULT_SPEECH_RATE, getSettings, getVoicePreferences, subscribeSettings } from '../settings/index.ts';
import { abortActiveMic } from '../speech/micLock.ts';
import { chooseVoice, describeVoice, rankKoreanVoices, type KoreanVoiceInfo } from './voices.ts';

export type { KoreanVoiceInfo, VoiceQuality } from './voices.ts';

export const PREVIEW_TEXT = '안녕하세요, 만나서 반가워요.';

let unlocked = false;
/** Bumped by every utterance and every stop, so a queued follow-up can tell it was interrupted. */
let playback = 0;
let koVoice: SpeechSynthesisVoice | null = null;
const voiceListeners = new Set<() => void>();

function synth(): SpeechSynthesis | null {
  return typeof window !== 'undefined' && 'speechSynthesis' in window ? window.speechSynthesis : null;
}

function allVoices(): SpeechSynthesisVoice[] {
  try {
    return synth()?.getVoices() ?? [];
  } catch {
    return [];
  }
}

function pickVoice() {
  koVoice = chooseVoice(allVoices(), getVoicePreferences());
}

function onVoicesChanged() {
  pickVoice();
  for (const l of voiceListeners) l();
}

if (synth()) {
  pickVoice();
  synth()!.addEventListener?.('voiceschanged', onVoicesChanged);
  subscribeSettings(pickVoice);
}

/** True if this browser can speak at all. */
export function canSpeak(): boolean {
  return synth() !== null;
}

/** Call from a tap handler (e.g. "Start lesson") to unlock audio on iOS. */
export function unlockAudio(): void {
  const s = synth();
  if (!s || unlocked) return;
  const u = new SpeechSynthesisUtterance(' ');
  u.volume = 0;
  u.lang = 'ko-KR';
  s.speak(u);
  unlocked = true;
}

export interface SpeakOptions {
  /** 1 = normal; lessons use 0.9 by default, "slow" buttons 0.6. Scaled by the Settings speed. */
  rate?: number;
  lang?: 'ko-KR' | 'en-US';
}

/** The rate actually used for a Korean utterance, given the caller's rate and the Settings speed. */
export function effectiveRate(callerRate: number | undefined, settingsRate: number): number {
  const r = callerRate === undefined ? settingsRate : callerRate * (settingsRate / DEFAULT_SPEECH_RATE);
  return Math.round(Math.min(2, Math.max(0.3, r)) * 100) / 100;
}

function utter(text: string, voice: SpeechSynthesisVoice | null, rate: number, lang: string): Promise<void> {
  const s = synth();
  if (!s || !text.trim()) return Promise.resolve();
  abortActiveMic();
  playback++;
  s.cancel();
  return new Promise((resolve) => {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = lang;
    if (voice) u.voice = voice;
    u.rate = rate;
    u.onend = () => resolve();
    u.onerror = () => resolve();
    s.speak(u);
  });
}

/** Speaks text; resolves when finished (or at once if speech is unavailable). */
export function speak(text: string, opts: SpeakOptions = {}): Promise<void> {
  const lang = opts.lang ?? 'ko-KR';
  if (lang !== 'ko-KR') return utter(text, null, opts.rate ?? DEFAULT_SPEECH_RATE, lang);
  if (!koVoice) pickVoice(); // Safari can fill the list late without firing voiceschanged.
  return utter(text, koVoice, effectiveRate(opts.rate, getSettings().speechRate), lang);
}

/** Stops any speech in progress. */
export function stopSpeaking(): void {
  playback++;
  synth()?.cancel();
}

/**
 * Changes whenever something else is spoken or speech is stopped. Read it right
 * after starting an utterance; if it differs once that one ends, something
 * interrupted it (e.g. the learner tapped another play button).
 */
export function playbackToken(): number {
  return playback;
}

/** Korean voices on this device, best first. May be empty until the browser has loaded them. */
export function listKoreanVoices(): KoreanVoiceInfo[] {
  return rankKoreanVoices(allVoices()).map(describeVoice);
}

/** Name of the voice speak() uses right now, or null (browser default / no Korean voice). */
export function currentVoiceName(): string | null {
  if (!koVoice) pickVoice();
  return koVoice?.name ?? null;
}

/** Call from a tap: plays a sample with the named voice (or the current one) at the Settings speed. */
export function previewVoice(name?: string | null, text: string = PREVIEW_TEXT): Promise<void> {
  unlockAudio();
  const voice = (name ? allVoices().find((v) => v.name === name) : null) ?? koVoice;
  return utter(text, voice, effectiveRate(undefined, getSettings().speechRate), 'ko-KR');
}

/** Listen for the browser's voice list changing (voices load late in some browsers). */
export function subscribeVoices(listener: () => void): () => void {
  voiceListeners.add(listener);
  return () => {
    voiceListeners.delete(listener);
  };
}
