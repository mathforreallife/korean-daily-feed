import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { __resetSfxForTests, installSfxUnlock, playSfx, RECIPES, SFX_NAMES, sfxSupported, unlockSfx } from './sfx.ts';
import { __resetSettingsForTests, updateSettings } from '../settings/index.ts';

// ── a fake Web Audio graph ───────────────────────────────────────────────────

class FakeParam {
  value = 1;
  events: [string, number, number][] = [];
  setValueAtTime(v: number, t: number) {
    this.value = v;
    this.events.push(['set', v, t]);
    return this;
  }
  linearRampToValueAtTime(v: number, t: number) {
    this.events.push(['linear', v, t]);
    return this;
  }
  exponentialRampToValueAtTime(v: number, t: number) {
    if (v <= 0) throw new RangeError('exponential ramp to 0');
    this.events.push(['exp', v, t]);
    return this;
  }
  cancelScheduledValues(t: number) {
    this.events.push(['cancel', 0, t]);
    return this;
  }
}

class FakeNode {
  connected: unknown[] = [];
  disconnected = false;
  connect(n: unknown) {
    this.connected.push(n);
    return n;
  }
  disconnect() {
    this.disconnected = true;
  }
}

class FakeSource extends FakeNode {
  startAt: number | null = null;
  stops: number[] = [];
  onended: (() => void) | null = null;
  start(t = 0) {
    this.startAt = t;
  }
  stop(t = 0) {
    this.stops.push(t);
  }
}

class FakeOsc extends FakeSource {
  type = 'sine';
  frequency = new FakeParam();
}

class FakeBufferSource extends FakeSource {
  buffer: unknown = null;
}

class FakeGain extends FakeNode {
  gain = new FakeParam();
}

class FakeFilter extends FakeNode {
  type = 'lowpass';
  frequency = new FakeParam();
}

class FakeContext {
  static instances: FakeContext[] = [];
  state: 'suspended' | 'running' | 'closed' = 'suspended';
  currentTime = 0;
  sampleRate = 8000;
  destination = new FakeNode();
  oscillators: FakeOsc[] = [];
  bufferSources: FakeBufferSource[] = [];
  gains: FakeGain[] = [];
  resumes = 0;
  constructor() {
    FakeContext.instances.push(this);
  }
  createOscillator() {
    const o = new FakeOsc();
    this.oscillators.push(o);
    return o;
  }
  createGain() {
    const g = new FakeGain();
    this.gains.push(g);
    return g;
  }
  createBiquadFilter() {
    return new FakeFilter();
  }
  createBuffer(_ch: number, len: number, sampleRate: number) {
    const data = new Float32Array(len);
    return { sampleRate, length: len, getChannelData: () => data };
  }
  createBufferSource() {
    const s = new FakeBufferSource();
    this.bufferSources.push(s);
    return s;
  }
  resume() {
    this.resumes++;
    this.state = 'running';
    return Promise.resolve();
  }
}

const Ctor = FakeContext as unknown as new () => AudioContext;

function only(): FakeContext {
  expect(FakeContext.instances).toHaveLength(1);
  return FakeContext.instances[0]!;
}

class MemoryStorage {
  data = new Map<string, string>();
  getItem(k: string) {
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.data.set(k, v);
  }
  removeItem(k: string) {
    this.data.delete(k);
  }
}

beforeEach(() => {
  vi.stubGlobal('localStorage', new MemoryStorage());
  __resetSettingsForTests(null);
  FakeContext.instances = [];
  __resetSfxForTests(Ctor);
});

afterEach(() => {
  __resetSfxForTests();
  __resetSettingsForTests(null);
  vi.unstubAllGlobals();
});

describe('playSfx', () => {
  it('is a silent no-op without Web Audio (node, jsdom)', () => {
    __resetSfxForTests(); // the real lookup: there is no window here
    expect(sfxSupported()).toBe(false);
    expect(() => playSfx('correct')).not.toThrow();
    expect(() => unlockSfx()).not.toThrow();
    __resetSfxForTests(null);
    expect(() => playSfx('wrong')).not.toThrow();
    expect(FakeContext.instances).toHaveLength(0);
  });

  it('does nothing when sound effects are off', () => {
    updateSettings({ soundEffects: false });
    unlockSfx();
    playSfx('correct');
    expect(FakeContext.instances).toHaveLength(0);
  });

  it('creates the context lazily, once, and resumes it', () => {
    expect(FakeContext.instances).toHaveLength(0);
    playSfx('tap');
    const c = only();
    expect(c.resumes).toBe(1);
    expect(c.state).toBe('running');
    playSfx('select');
    expect(FakeContext.instances).toHaveLength(1);
    expect(c.resumes).toBe(1); // already running
  });

  it('does not create a context outside a user gesture', () => {
    vi.stubGlobal('navigator', { userActivation: { isActive: false } });
    playSfx('correct');
    expect(FakeContext.instances).toHaveLength(0);
    // unlockSfx is called inside a tap, so it may create it.
    unlockSfx();
    expect(FakeContext.instances).toHaveLength(1);
  });

  it('unlockSfx plays one silent sample and resumes', () => {
    unlockSfx();
    const c = only();
    expect(c.state).toBe('running');
    expect(c.bufferSources).toHaveLength(1);
    expect(c.bufferSources[0]?.startAt).toBe(0);
  });

  it('plays the correct sound as a two-note chime (rising)', () => {
    playSfx('correct');
    const c = only();
    const sines = c.oscillators.filter((o) => o.type === 'sine');
    expect(sines).toHaveLength(2);
    const [first, second] = sines.map((o) => o.frequency.events[0]![1]);
    expect(second).toBeGreaterThan(first!);
    expect(sines[1]!.startAt).toBeGreaterThan(sines[0]!.startAt!);
  });

  it('plays the wrong sound low (a thud with a little noise)', () => {
    playSfx('wrong');
    const c = only();
    const f0 = c.oscillators[0]!.frequency.events[0]![1];
    expect(f0).toBeLessThan(250);
    expect(c.bufferSources).toHaveLength(1);
  });

  it('plays the complete sound as an arpeggio of rising notes', () => {
    playSfx('complete');
    const c = only();
    const tri = c.oscillators.filter((o) => o.type === 'triangle');
    const freqs = tri.map((o) => o.frequency.events[0]![1]);
    expect(freqs.length).toBeGreaterThanOrEqual(4);
    expect([...freqs].sort((a, b) => a - b)).toEqual(freqs);
  });

  it('every sound is short, modest and properly enveloped', () => {
    for (const name of SFX_NAMES) {
      FakeContext.instances = [];
      __resetSfxForTests(Ctor);
      playSfx(name);
      const c = only();
      const sources = [...c.oscillators, ...c.bufferSources];
      expect(sources.length, name).toBeGreaterThan(0);
      for (const s of sources) {
        expect(s.startAt, name).not.toBeNull();
        expect(Math.max(...s.stops), name).toBeLessThan(0.9);
      }
      // Peaks stay modest (each tone's gain envelope).
      for (const g of c.gains) {
        for (const [kind, v] of g.gain.events) if (kind === 'exp') expect(v, name).toBeLessThanOrEqual(0.4);
      }
    }
    expect(Object.keys(RECIPES).sort()).toEqual([...SFX_NAMES].sort());
  });

  it('fades out a sound still playing when a new one starts', () => {
    playSfx('complete');
    const c = only();
    const firstVoice = c.gains[1]!; // gains[0] is the master
    const firstSources = [...c.oscillators];
    c.currentTime = 0.1;
    playSfx('wrong');
    expect(firstVoice.gain.events.some(([k, v]) => k === 'linear' && v === 0)).toBe(true);
    for (const o of firstSources) expect(Math.min(...o.stops)).toBeLessThan(0.2);
  });

  it('drops the same sound fired twice at once', () => {
    playSfx('select');
    const c = only();
    const n = c.oscillators.length;
    playSfx('select');
    expect(c.oscillators.length).toBe(n);
    c.currentTime = 0.2;
    playSfx('select');
    expect(c.oscillators.length).toBe(n * 2);
  });

  it('disconnects a sound once every part has ended', () => {
    playSfx('correct');
    const c = only();
    const voice = c.gains[1]!;
    const parts = c.oscillators;
    for (const o of parts.slice(0, -1)) o.onended?.();
    expect(voice.disconnected).toBe(false);
    parts[parts.length - 1]!.onended?.();
    expect(voice.disconnected).toBe(true);
  });

  it('never throws when the audio graph fails', () => {
    class Broken extends FakeContext {
      createOscillator(): FakeOsc {
        throw new Error('nope');
      }
    }
    __resetSfxForTests(Broken as unknown as new () => AudioContext);
    expect(() => playSfx('pop')).not.toThrow();
  });
});

describe('installSfxUnlock', () => {
  it('unlocks on the first tap and stops listening when removed', () => {
    const handlers = new Map<string, () => void>();
    vi.stubGlobal('document', {
      addEventListener: (t: string, h: () => void) => handlers.set(t, h),
      removeEventListener: (t: string) => handlers.delete(t),
    });
    const remove = installSfxUnlock();
    expect([...handlers.keys()].sort()).toEqual(['click', 'keydown', 'pointerup', 'touchend']);
    handlers.get('pointerup')?.();
    expect(only().state).toBe('running');
    handlers.get('click')?.(); // already running: nothing new
    expect(only().bufferSources).toHaveLength(1);
    remove();
    expect(handlers.size).toBe(0);
  });
});
