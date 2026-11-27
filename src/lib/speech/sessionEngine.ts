// Which speech engine works on this page load (spec §1, PLAN §18: "once
// chosen, Gemini stays on until the page reloads"). Memory only: nothing is
// saved, so a reload always starts with the browser's recogniser again.

export type SessionEngine = 'browser' | 'gemini';

let engine: SessionEngine | null = null;
/** Key + model pairs Gemini refused (bad key, unknown model, region): not offered again on this page load. */
const refused = new Set<string>();
/** Recording failed in a way retrying can't fix (no mic, no recorder) on this page load. */
let recordingBroken = false;

/** The engine chosen earlier on this page load, or null. */
export function getSessionEngine(): SessionEngine | null {
  return engine;
}

export function setSessionEngine(next: SessionEngine | null): void {
  engine = next;
}

function pairOf(apiKey: string, model: string): string {
  return `${model.trim()}\u0000${apiKey.trim()}`;
}

/**
 * Gemini refused this key or model (gemini-key, gemini-model, gemini-region):
 * stop using and offering it until the key or model changes, or the page reloads.
 */
export function blockGemini(apiKey: string, model: string): void {
  refused.add(pairOf(apiKey, model));
  if (engine === 'gemini') engine = null;
}

export function isGeminiBlocked(apiKey: string, model: string): boolean {
  return refused.has(pairOf(apiKey, model));
}

/** Recording can't work on this page load (no mic, no usable recorder): Gemini isn't offered again. */
export function markRecordingBroken(): void {
  recordingBroken = true;
  if (engine === 'gemini') engine = null;
}

export function isRecordingBroken(): boolean {
  return recordingBroken;
}

export function __resetForTests(): void {
  engine = null;
  refused.clear();
  recordingBroken = false;
}
