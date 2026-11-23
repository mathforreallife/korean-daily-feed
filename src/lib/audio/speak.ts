// Korean text-to-speech with the browser's speechSynthesis (PLAN §5).
// iOS rules: audio may only start inside a tap handler, so the first tap calls
// unlockAudio(); after that, speak() works from anywhere. Always cancel before
// a new utterance, and pick a ko voice once voices have loaded.

let unlocked = false;
let koVoice: SpeechSynthesisVoice | null = null;

function synth(): SpeechSynthesis | null {
  return typeof window !== 'undefined' && 'speechSynthesis' in window ? window.speechSynthesis : null;
}

function pickVoice() {
  const s = synth();
  if (!s) return;
  const voices = s.getVoices();
  koVoice =
    voices.find((v) => v.lang === 'ko-KR' && v.localService) ??
    voices.find((v) => v.lang === 'ko-KR') ??
    voices.find((v) => v.lang.toLowerCase().startsWith('ko')) ??
    null;
}

if (synth()) {
  pickVoice();
  synth()!.addEventListener?.('voiceschanged', pickVoice);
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
  /** 1 = normal; lessons use 0.9 by default, "slow" buttons 0.6. */
  rate?: number;
  lang?: 'ko-KR' | 'en-US';
}

/** Speaks text; resolves when finished (or at once if speech is unavailable). */
export function speak(text: string, opts: SpeakOptions = {}): Promise<void> {
  const s = synth();
  if (!s || !text.trim()) return Promise.resolve();
  s.cancel();
  return new Promise((resolve) => {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = opts.lang ?? 'ko-KR';
    if (u.lang === 'ko-KR' && koVoice) u.voice = koVoice;
    u.rate = opts.rate ?? 0.9;
    u.onend = () => resolve();
    u.onerror = () => resolve();
    s.speak(u);
  });
}

/** Stops any speech in progress. */
export function stopSpeaking(): void {
  synth()?.cancel();
}
