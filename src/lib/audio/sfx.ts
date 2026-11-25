// Short sound effects (PLAN §17 "Snappier buttons"). Synthesised with Web
// Audio oscillators and a little filtered noise: no audio files.
//
// - playSfx(name) is a silent no-op when sound effects are off in Settings,
//   when the browser has no Web Audio (tests, jsdom, old browsers), or when
//   anything throws.
// - iOS only lets an AudioContext start inside a user gesture, so the context
//   is created lazily: by unlockSfx() (call it in a tap; installSfxUnlock()
//   does that for every tap) or by the first playSfx() inside a tap.
// - Volumes are modest. A new sound quickly fades out the one still playing,
//   so sounds never pile up, and the same sound twice within 50 ms plays once.

import { getSettings } from '../settings/index.ts';

export type SfxName = 'tap' | 'select' | 'correct' | 'almost' | 'wrong' | 'complete' | 'pop';

export const SFX_NAMES: readonly SfxName[] = ['tap', 'select', 'correct', 'almost', 'wrong', 'complete', 'pop'];

type AudioCtor = new () => AudioContext;

/** Overall volume (each sound's own peaks are below 0.4 on top of this). */
const MASTER_VOLUME = 0.55;
/** The same sound again within this window is dropped (double events). */
const REPEAT_GUARD_S = 0.05;
/** How fast a sound still playing fades when a new one starts. */
const CUT_FADE_S = 0.03;
/** Envelope floor: exponential ramps can't reach 0. */
const SILENT = 0.0001;

interface Voice {
  name: SfxName;
  gain: GainNode;
  sources: AudioScheduledSourceNode[];
  start: number;
  end: number;
}

let ctorOverride: { ctor: AudioCtor | null } | null = null;
let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let noiseBuffer: AudioBuffer | null = null;
let current: Voice | null = null;

function audioCtor(): AudioCtor | null {
  if (ctorOverride) return ctorOverride.ctor;
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { AudioContext?: AudioCtor; webkitAudioContext?: AudioCtor };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

/** True while the page is handling (or just handled) a user gesture. Unknown = assume yes. */
function hasUserActivation(): boolean {
  try {
    const ua = (globalThis.navigator as (Navigator & { userActivation?: { isActive: boolean } }) | undefined)
      ?.userActivation;
    return ua ? ua.isActive : true;
  } catch {
    return true;
  }
}

function soundOn(): boolean {
  try {
    return getSettings().soundEffects;
  } catch {
    return false;
  }
}

/** The audio context, created only when a gesture allows it. Resumes a suspended/interrupted one. */
function context(inGesture: boolean): AudioContext | null {
  if (!ctx) {
    const Ctor = audioCtor();
    if (!Ctor) return null;
    if (!inGesture && !hasUserActivation()) return null;
    try {
      ctx = new Ctor();
      master = ctx.createGain();
      master.gain.value = MASTER_VOLUME;
      master.connect(ctx.destination);
    } catch {
      ctx = null;
      master = null;
      return null;
    }
  }
  if (ctx.state !== 'running' && ctx.state !== 'closed') {
    try {
      void ctx.resume().catch(() => {});
    } catch {
      // ignore: the next tap tries again
    }
  }
  return ctx.state === 'closed' ? null : ctx;
}

/**
 * Create (or wake) the audio context. Call it inside a tap handler: iOS only
 * allows audio to start there. Plays one silent sample, which is what unlocks
 * Web Audio on older iOS. Does nothing when sound effects are off.
 */
export function unlockSfx(): void {
  if (!soundOn()) return;
  const c = context(true);
  if (!c) return;
  try {
    const buf = c.createBuffer(1, 1, c.sampleRate);
    const src = c.createBufferSource();
    src.buffer = buf;
    src.connect(c.destination);
    src.start(0);
  } catch {
    // ignore
  }
}

/**
 * Unlock audio on the first tap or key press anywhere, and again after iOS
 * interrupts it (a call, the app going to the background). Returns a remover.
 */
export function installSfxUnlock(): () => void {
  if (typeof document === 'undefined' || typeof document.addEventListener !== 'function') return () => {};
  const events = ['pointerup', 'touchend', 'click', 'keydown'] as const;
  const handler = () => {
    if (ctx && ctx.state === 'running') return;
    unlockSfx();
  };
  for (const e of events) document.addEventListener(e, handler, { capture: true, passive: true });
  return () => {
    for (const e of events) document.removeEventListener(e, handler, { capture: true });
  };
}

/** True when this browser can play the sound effects at all. */
export function sfxSupported(): boolean {
  return audioCtor() !== null;
}

// ── building blocks ──────────────────────────────────────────────────────────

interface ToneOptions {
  type: OscillatorType;
  /** Start frequency, Hz. */
  f0: number;
  /** End frequency (exponential glide), Hz. */
  f1?: number;
  /** Glide length, s (default: the whole tone). */
  glide?: number;
  /** Start, s from the voice start. */
  at: number;
  /** Length, s. */
  dur: number;
  peak: number;
  attack?: number;
}

function tone(c: AudioContext, out: AudioNode, t0: number, o: ToneOptions): AudioScheduledSourceNode {
  const start = t0 + o.at;
  const end = start + o.dur;
  const osc = c.createOscillator();
  osc.type = o.type;
  osc.frequency.setValueAtTime(o.f0, start);
  if (o.f1 !== undefined) osc.frequency.exponentialRampToValueAtTime(o.f1, start + (o.glide ?? o.dur));
  const g = c.createGain();
  g.gain.setValueAtTime(SILENT, start);
  g.gain.exponentialRampToValueAtTime(o.peak, start + (o.attack ?? 0.005));
  g.gain.exponentialRampToValueAtTime(SILENT, end);
  osc.connect(g);
  g.connect(out);
  osc.start(start);
  osc.stop(end + 0.02);
  return osc;
}

interface NoiseOptions {
  at: number;
  dur: number;
  peak: number;
  /** Low-pass cutoff, Hz. */
  cutoff: number;
}

function noise(c: AudioContext, out: AudioNode, t0: number, o: NoiseOptions): AudioScheduledSourceNode {
  if (!noiseBuffer || noiseBuffer.sampleRate !== c.sampleRate) {
    const len = Math.max(1, Math.floor(c.sampleRate * 0.3));
    noiseBuffer = c.createBuffer(1, len, c.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    // A fixed pseudo-random sequence (no Math.random: the same thud every time).
    let seed = 12345;
    for (let i = 0; i < len; i++) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      data[i] = (seed / 0x7fffffff) * 2 - 1;
    }
  }
  const start = t0 + o.at;
  const end = start + o.dur;
  const src = c.createBufferSource();
  src.buffer = noiseBuffer;
  const filter = c.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(o.cutoff, start);
  const g = c.createGain();
  g.gain.setValueAtTime(SILENT, start);
  g.gain.exponentialRampToValueAtTime(o.peak, start + 0.004);
  g.gain.exponentialRampToValueAtTime(SILENT, end);
  src.connect(filter);
  filter.connect(g);
  g.connect(out);
  src.start(start);
  src.stop(end + 0.02);
  return src;
}

// ── the sounds ───────────────────────────────────────────────────────────────

type Recipe = (c: AudioContext, out: AudioNode, t0: number) => AudioScheduledSourceNode[];

const C5 = 523.25;
const E5 = 659.25;
const G5 = 783.99;
const C6 = 1046.5;
const A5 = 880;
const E6 = 1318.51;

/** The recipes, exported for tests (lengths and note counts). */
export const RECIPES: Readonly<Record<SfxName, Recipe>> = {
  // A tiny tick.
  tap: (c, out, t) => [tone(c, out, t, { type: 'triangle', f0: 1400, f1: 900, at: 0, dur: 0.04, peak: 0.12, attack: 0.002 })],
  // A slightly brighter, rising tick.
  select: (c, out, t) => [
    tone(c, out, t, { type: 'sine', f0: 900, f1: 1300, at: 0, dur: 0.06, peak: 0.16, attack: 0.003 }),
    tone(c, out, t, { type: 'triangle', f0: 1800, at: 0, dur: 0.03, peak: 0.04, attack: 0.002 }),
  ],
  // A bubble: a fast upward glide.
  pop: (c, out, t) => [
    tone(c, out, t, { type: 'sine', f0: 320, f1: 980, glide: 0.07, at: 0, dur: 0.1, peak: 0.25, attack: 0.004 }),
  ],
  // A bright two-note chime, a fifth apart.
  correct: (c, out, t) => [
    tone(c, out, t, { type: 'sine', f0: A5, at: 0, dur: 0.16, peak: 0.22 }),
    tone(c, out, t, { type: 'triangle', f0: A5 * 2, at: 0, dur: 0.1, peak: 0.04 }),
    tone(c, out, t, { type: 'sine', f0: E6, at: 0.09, dur: 0.34, peak: 0.24 }),
    tone(c, out, t, { type: 'triangle', f0: E6 * 2, at: 0.09, dur: 0.16, peak: 0.04 }),
  ],
  // A neutral blip, slightly falling: "nearly".
  almost: (c, out, t) => [
    tone(c, out, t, { type: 'triangle', f0: 620, f1: 560, at: 0, dur: 0.14, peak: 0.2 }),
    tone(c, out, t, { type: 'sine', f0: 620, at: 0.1, dur: 0.12, peak: 0.12 }),
  ],
  // A soft, low thud.
  wrong: (c, out, t) => [
    tone(c, out, t, { type: 'sine', f0: 190, f1: 85, glide: 0.16, at: 0, dur: 0.24, peak: 0.36, attack: 0.004 }),
    noise(c, out, t, { at: 0, dur: 0.08, peak: 0.1, cutoff: 420 }),
  ],
  // A short rising arpeggio for the end of a lesson.
  complete: (c, out, t) => [
    tone(c, out, t, { type: 'triangle', f0: C5, at: 0, dur: 0.18, peak: 0.16 }),
    tone(c, out, t, { type: 'triangle', f0: E5, at: 0.08, dur: 0.18, peak: 0.16 }),
    tone(c, out, t, { type: 'triangle', f0: G5, at: 0.16, dur: 0.2, peak: 0.17 }),
    tone(c, out, t, { type: 'triangle', f0: C6, at: 0.24, dur: 0.5, peak: 0.2 }),
    tone(c, out, t, { type: 'sine', f0: C6 * 2, at: 0.24, dur: 0.35, peak: 0.05 }),
  ],
};

/** How long each sound lasts, s (matches the recipes above). */
const RECIPE_LENGTH: Readonly<Record<SfxName, number>> = {
  tap: 0.04,
  select: 0.06,
  pop: 0.1,
  correct: 0.43,
  almost: 0.22,
  wrong: 0.24,
  complete: 0.74,
};

function cut(v: Voice, now: number): void {
  try {
    v.gain.gain.cancelScheduledValues(now);
    v.gain.gain.setValueAtTime(v.gain.gain.value, now);
    v.gain.gain.linearRampToValueAtTime(0, now + CUT_FADE_S);
  } catch {
    // ignore
  }
  for (const s of v.sources) {
    try {
      s.stop(now + CUT_FADE_S + 0.01);
    } catch {
      // a source that already ended can throw on stop(); it's silent anyway
    }
  }
}

/**
 * Play a short sound effect. Silent no-op when sound effects are off, Web
 * Audio is missing, or the browser hasn't allowed audio yet.
 */
export function playSfx(name: SfxName): void {
  if (!soundOn()) return;
  const recipe = RECIPES[name];
  if (!recipe) return;
  try {
    const c = context(false);
    if (!c || !master) return;
    const now = c.currentTime;
    if (current && current.name === name && now - current.start < REPEAT_GUARD_S) return;
    if (current && current.end > now) cut(current, now);

    const t0 = now + 0.005;
    const gain = c.createGain();
    gain.gain.setValueAtTime(1, t0);
    gain.connect(master);
    const sources = recipe(c, gain, t0);
    const voice: Voice = { name, gain, sources, start: now, end: t0 + RECIPE_LENGTH[name] };
    current = voice;
    // Disconnect when every part has ended (they end at different times).
    let left = sources.length;
    const onEnded = () => {
      left--;
      if (left > 0) return;
      try {
        gain.disconnect();
      } catch {
        // ignore
      }
      if (current === voice) current = null;
    };
    for (const src of sources) src.onended = onEnded;
  } catch {
    // Sound effects must never break the lesson.
  }
}

/**
 * Tests only: use this AudioContext constructor (null = none; undefined =
 * the browser's) and forget the current context.
 */
export function __resetSfxForTests(ctor?: AudioCtor | null): void {
  ctorOverride = ctor === undefined ? null : { ctor };
  ctx = null;
  master = null;
  noiseBuffer = null;
  current = null;
}
