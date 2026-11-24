// Ranking Korean speech-synthesis voices (PLAN §16 "Voice").
// Pure functions over voice-like objects, so they can be unit-tested without a browser.
//
// Better voices are found by name/URI keywords, roughly in this order:
// Premium > Enhanced > Natural/Neural > Online > Siri > Google, then voices
// that run on the device, then any other Korean voice. Apple's novelty
// "eloquence" voices (Eddy, Flo, Grandma…) sound robotic and go last.

export interface VoiceLike {
  name: string;
  lang: string;
  voiceURI?: string;
  localService?: boolean;
}

export type VoiceQuality = 'premium' | 'enhanced' | 'standard';

export interface KoreanVoiceInfo {
  name: string;
  lang: string;
  quality: VoiceQuality;
  local: boolean;
}

const KEYWORDS: readonly { re: RegExp; score: number }[] = [
  { re: /premium/i, score: 70 },
  { re: /enhanced/i, score: 60 },
  { re: /natural|neural/i, score: 50 },
  { re: /online/i, score: 40 },
  { re: /siri/i, score: 30 },
  { re: /google/i, score: 20 },
];

const NOVELTY = /eloquence|\b(eddy|flo|grandma|grandpa|reed|rocko|sandy|shelley)\b/i;

/** Korean voice? Accepts ko-KR, ko_KR (Android) and plain ko. */
export function isKorean(v: VoiceLike): boolean {
  return /^ko([-_]|$)/i.test(v.lang);
}

function haystack(v: VoiceLike): string {
  return `${v.name} ${v.voiceURI ?? ''}`;
}

/** Higher is better. Only meaningful for Korean voices. */
export function voiceScore(v: VoiceLike): number {
  const text = haystack(v);
  let score = 0;
  for (const k of KEYWORDS) if (k.re.test(text)) score = Math.max(score, k.score);
  if (v.localService) score += 5;
  if (/^ko-KR$/i.test(v.lang.replace('_', '-'))) score += 2;
  if (NOVELTY.test(text)) score -= 100;
  return score;
}

export function voiceQuality(v: VoiceLike): VoiceQuality {
  const text = haystack(v);
  if (NOVELTY.test(text)) return 'standard';
  if (/premium|natural|neural|online|siri/i.test(text)) return 'premium';
  if (/enhanced|google/i.test(text)) return 'enhanced';
  return 'standard';
}

/** Korean voices, best first, without duplicates (same name and language). */
export function rankKoreanVoices<V extends VoiceLike>(voices: readonly V[]): V[] {
  const seen = new Set<string>();
  const ko: V[] = [];
  for (const v of voices) {
    if (!isKorean(v)) continue;
    const key = `${v.name}|${v.lang}`;
    if (seen.has(key)) continue;
    seen.add(key);
    ko.push(v);
  }
  // Array.prototype.sort is stable, so equal scores keep the browser's order.
  return ko.sort((a, b) => voiceScore(b) - voiceScore(a));
}

/**
 * The voice to use: the first preferred name that is available, otherwise the
 * best-ranked Korean voice, otherwise null.
 */
export function chooseVoice<V extends VoiceLike>(voices: readonly V[], preferred: readonly string[] = []): V | null {
  const ranked = rankKoreanVoices(voices);
  for (const name of preferred) {
    const hit = ranked.find((v) => v.name === name);
    if (hit) return hit;
  }
  return ranked[0] ?? null;
}

export function describeVoice(v: VoiceLike): KoreanVoiceInfo {
  return { name: v.name, lang: v.lang, quality: voiceQuality(v), local: v.localService ?? false };
}
