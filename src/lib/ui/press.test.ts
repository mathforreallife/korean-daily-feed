import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  NO_PRESS_SELECTOR,
  PRESS_SELECTOR,
  PRESSING_CLASS,
  RIPPLE_CLASS,
  RIPPLE_HOST_CLASS,
  findPressTarget,
  installPressFeedback,
  pressScale,
  replayClass,
  rippleGeometry,
} from './press.ts';

// ── a tiny fake DOM (the tests run in node) ──────────────────────────────────

class FakeElement {
  className = '';
  parentNode: FakeElement | null = null;
  children: FakeElement[] = [];
  attrs = new Map<string, string>();
  listeners = new Map<string, () => void>();
  props = new Map<string, string>();
  style: Record<string, string> & { setProperty(k: string, v: string): void };
  pressable = false;
  noPress = false;
  disabled = false;
  rect = { left: 10, top: 100, width: 100, height: 40 };
  offsetWidthReads = 0;

  constructor(public tagName: string) {
    const props = this.props;
    this.style = {
      setProperty(k: string, v: string) {
        props.set(k, v);
      },
    } as FakeElement['style'];
  }

  classList = {
    add: (c: string) => {
      const set = new Set(this.className.split(' ').filter(Boolean));
      set.add(c);
      this.className = [...set].join(' ');
    },
    remove: (c: string) => {
      this.className = this.className
        .split(' ')
        .filter((x) => x && x !== c)
        .join(' ');
    },
    contains: (c: string) => this.className.split(' ').includes(c),
  };

  get firstChild(): FakeElement | null {
    return this.children[0] ?? null;
  }
  get offsetWidth() {
    this.offsetWidthReads++;
    return this.rect.width;
  }
  appendChild(c: FakeElement) {
    c.parentNode = this;
    this.children.push(c);
    return c;
  }
  remove() {
    if (!this.parentNode) return;
    this.parentNode.children = this.parentNode.children.filter((x) => x !== this);
    this.parentNode = null;
  }
  setAttribute(k: string, v: string) {
    this.attrs.set(k, v);
  }
  getAttribute(k: string) {
    return this.attrs.get(k) ?? null;
  }
  closest(sel: string): FakeElement | null {
    const hit = (e: FakeElement) =>
      (sel === PRESS_SELECTOR && e.pressable) || (sel === NO_PRESS_SELECTOR && e.noPress);
    if (hit(this)) return this;
    return this.parentNode ? this.parentNode.closest(sel) : null;
  }
  matches(sel: string) {
    return sel === ':disabled' && this.disabled;
  }
  getBoundingClientRect() {
    return this.rect;
  }
  addEventListener(type: string, fn: () => void) {
    this.listeners.set(type, fn);
  }
  find(cls: string): FakeElement | undefined {
    for (const c of this.children) {
      if (c.classList.contains(cls)) return c;
      const deep = c.find(cls);
      if (deep) return deep;
    }
    return undefined;
  }
}

type Handler = (e: unknown) => void;

class FakeTarget {
  handlers = new Map<string, Set<Handler>>();
  addEventListener(type: string, h: Handler) {
    if (!this.handlers.has(type)) this.handlers.set(type, new Set());
    this.handlers.get(type)?.add(h);
  }
  removeEventListener(type: string, h: Handler) {
    this.handlers.get(type)?.delete(h);
  }
  fire(type: string, e: unknown) {
    for (const h of this.handlers.get(type) ?? []) h(e);
  }
  total() {
    let n = 0;
    for (const s of this.handlers.values()) n += s.size;
    return n;
  }
}

class FakeDocument extends FakeTarget {
  createElement(tag: string) {
    return new FakeElement(tag);
  }
}

let doc: FakeDocument;
let win: FakeTarget & { matchMedia(q: string): { matches: boolean }; getComputedStyle(): { position: string } };
let reduce = false;
let remove: () => void;

function button(): { btn: FakeElement; label: FakeElement } {
  const btn = new FakeElement('button');
  btn.pressable = true;
  const label = new FakeElement('span');
  btn.appendChild(label);
  return { btn, label };
}

function pointer(type: string, target: FakeElement | null, extra: Partial<PointerEvent> = {}) {
  doc.fire(type, {
    target,
    isPrimary: true,
    pointerType: 'mouse',
    button: 0,
    pointerId: 1,
    clientX: 30,
    clientY: 110,
    ...extra,
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  reduce = false;
  doc = new FakeDocument();
  win = Object.assign(new FakeTarget(), {
    matchMedia: (q: string) => ({ matches: q.includes('reduce') && reduce }),
    getComputedStyle: () => ({ position: 'relative' }),
  });
  vi.stubGlobal('document', doc);
  vi.stubGlobal('window', win);
  remove = installPressFeedback();
});

afterEach(() => {
  remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

// ── pure helpers ─────────────────────────────────────────────────────────────

describe('pressScale', () => {
  it('squishes small buttons to 0.95 and wide ones by a few pixels', () => {
    expect(pressScale(44)).toBe(0.95);
    expect(pressScale(200)).toBe(0.95);
    expect(pressScale(350)).toBeCloseTo(0.971, 3);
    expect(pressScale(2000)).toBe(0.985);
    expect(pressScale(0)).toBe(0.96);
    expect(pressScale(Number.NaN)).toBe(0.96);
  });
});

describe('rippleGeometry', () => {
  it('covers the whole element from the tap point', () => {
    const g = rippleGeometry({ left: 0, top: 0, width: 100, height: 40 }, 50, 20);
    expect(g.size).toBe(Math.ceil(2 * Math.hypot(50, 20)));
    expect(g.left).toBe(Math.round(50 - g.size / 2));
    expect(g.top).toBe(Math.round(20 - g.size / 2));
  });

  it('reaches the far corner from a corner tap, and clamps taps outside', () => {
    const g = rippleGeometry({ left: 10, top: 10, width: 30, height: 40 }, 10, 10);
    expect(g.size).toBe(Math.ceil(2 * Math.hypot(30, 40)));
    expect(rippleGeometry({ left: 0, top: 0, width: 30, height: 40 }, -50, -50)).toEqual(g);
  });
});

describe('findPressTarget', () => {
  it('finds the button around the tapped element', () => {
    const { btn, label } = button();
    expect(findPressTarget(label as unknown as EventTarget)).toBe(btn);
  });

  it('skips disabled, aria-disabled and opted-out elements, and non-elements', () => {
    const { btn, label } = button();
    btn.disabled = true;
    expect(findPressTarget(label as unknown as EventTarget)).toBeNull();
    btn.disabled = false;
    btn.setAttribute('aria-disabled', 'true');
    expect(findPressTarget(btn as unknown as EventTarget)).toBeNull();
    const other = button().btn;
    other.noPress = true;
    expect(findPressTarget(other as unknown as EventTarget)).toBeNull();
    expect(findPressTarget(null)).toBeNull();
    expect(findPressTarget(new FakeElement('div') as unknown as EventTarget)).toBeNull();
  });
});

// ── installed behaviour ──────────────────────────────────────────────────────

describe('installPressFeedback', () => {
  it('squishes on mouse press, adds a ripple, and springs back on release', () => {
    const { btn, label } = button();
    pointer('pointerdown', label);
    expect(btn.classList.contains(PRESSING_CLASS)).toBe(true);
    expect(btn.props.get('--press-scale')).toBe('0.95');
    const host = btn.find(RIPPLE_HOST_CLASS);
    expect(host?.getAttribute('aria-hidden')).toBe('true');
    const ripple = host?.find(RIPPLE_CLASS);
    expect(ripple?.style.left).toMatch(/^-?\d+px$/);
    pointer('pointerup', label);
    // Stays pressed a moment so a quick click still shows the squish.
    expect(btn.classList.contains(PRESSING_CLASS)).toBe(true);
    vi.advanceTimersByTime(100);
    expect(btn.classList.contains(PRESSING_CLASS)).toBe(false);
  });

  it('removes the ripple and its host when the animation ends', () => {
    const { btn } = button();
    pointer('pointerdown', btn);
    const ripple = btn.find(RIPPLE_CLASS);
    ripple?.listeners.get('animationend')?.();
    expect(btn.find(RIPPLE_HOST_CLASS)).toBeUndefined();
  });

  it('removes ripples by timeout when animationend never comes', () => {
    const { btn } = button();
    pointer('pointerdown', btn);
    pointer('pointerup', btn);
    pointer('pointerdown', btn);
    expect(btn.find(RIPPLE_HOST_CLASS)?.children).toHaveLength(2);
    vi.advanceTimersByTime(800);
    expect(btn.children).toHaveLength(1); // only the label is left
  });

  it('ignores right clicks, secondary pointers and non-buttons', () => {
    const { btn } = button();
    pointer('pointerdown', btn, { button: 2 });
    pointer('pointerdown', btn, { isPrimary: false });
    pointer('pointerdown', new FakeElement('div'));
    expect(btn.classList.contains(PRESSING_CLASS)).toBe(false);
    expect(btn.find(RIPPLE_HOST_CLASS)).toBeUndefined();
  });

  it('does nothing under reduced motion', () => {
    reduce = true;
    const { btn } = button();
    pointer('pointerdown', btn);
    expect(btn.classList.contains(PRESSING_CLASS)).toBe(false);
    expect(btn.children).toHaveLength(1);
  });

  it('skips the ripple on an element forced to position: static', () => {
    win.getComputedStyle = () => ({ position: 'static' });
    const { btn } = button();
    pointer('pointerdown', btn);
    expect(btn.classList.contains(PRESSING_CLASS)).toBe(true);
    expect(btn.find(RIPPLE_HOST_CLASS)).toBeUndefined();
  });

  it('on touch, waits briefly and cancels when the finger moves (a scroll)', () => {
    const { btn } = button();
    pointer('pointerdown', btn, { pointerType: 'touch' });
    expect(btn.classList.contains(PRESSING_CLASS)).toBe(false);
    pointer('pointermove', btn, { pointerType: 'touch', clientY: 140 });
    vi.advanceTimersByTime(100);
    expect(btn.classList.contains(PRESSING_CLASS)).toBe(false);
    expect(btn.find(RIPPLE_HOST_CLASS)).toBeUndefined();
  });

  it('on touch, a held press shows after the delay', () => {
    const { btn } = button();
    pointer('pointerdown', btn, { pointerType: 'touch' });
    vi.advanceTimersByTime(60);
    expect(btn.classList.contains(PRESSING_CLASS)).toBe(true);
    pointer('pointercancel', btn, { pointerType: 'touch' });
    expect(btn.classList.contains(PRESSING_CLASS)).toBe(false);
  });

  it('on touch, a quick tap still shows the squish and ripple', () => {
    const { btn } = button();
    pointer('pointerdown', btn, { pointerType: 'touch' });
    vi.advanceTimersByTime(20);
    pointer('pointerup', btn, { pointerType: 'touch' });
    expect(btn.classList.contains(PRESSING_CLASS)).toBe(true);
    expect(btn.find(RIPPLE_CLASS)).toBeDefined();
    vi.advanceTimersByTime(100);
    expect(btn.classList.contains(PRESSING_CLASS)).toBe(false);
  });

  it('a quick second click keeps the squish while held (the old release timer is cancelled)', () => {
    const { btn } = button();
    pointer('pointerdown', btn);
    vi.advanceTimersByTime(20);
    pointer('pointerup', btn); // schedules the spring-back ~70 ms later
    vi.advanceTimersByTime(30);
    pointer('pointerdown', btn); // pressed again before that timer fires
    vi.advanceTimersByTime(200);
    expect(btn.classList.contains(PRESSING_CLASS)).toBe(true);
    pointer('pointerup', btn);
    vi.advanceTimersByTime(100);
    expect(btn.classList.contains(PRESSING_CLASS)).toBe(false);
  });

  it('a quick second tap keeps the squish while the finger is down', () => {
    const { btn } = button();
    pointer('pointerdown', btn, { pointerType: 'touch' });
    vi.advanceTimersByTime(20);
    pointer('pointerup', btn, { pointerType: 'touch' }); // shows now, springs back at +90 ms
    vi.advanceTimersByTime(20);
    pointer('pointerdown', btn, { pointerType: 'touch' });
    vi.advanceTimersByTime(200); // past both the touch delay and the old timer
    expect(btn.classList.contains(PRESSING_CLASS)).toBe(true);
    pointer('pointerup', btn, { pointerType: 'touch' });
    vi.advanceTimersByTime(100);
    expect(btn.classList.contains(PRESSING_CLASS)).toBe(false);
  });

  it('a held press on another button is not affected by the first one springing back', () => {
    const a = button().btn;
    const b = button().btn;
    pointer('pointerdown', a);
    pointer('pointerup', a);
    pointer('pointerdown', b);
    vi.advanceTimersByTime(200);
    expect(a.classList.contains(PRESSING_CLASS)).toBe(false);
    expect(b.classList.contains(PRESSING_CLASS)).toBe(true);
  });

  it('gives keyboard presses a centred ripple', () => {
    const { btn } = button();
    doc.fire('keydown', { key: 'Enter', repeat: false, target: btn });
    expect(btn.classList.contains(PRESSING_CLASS)).toBe(true);
    const r = btn.find(RIPPLE_CLASS);
    const g = rippleGeometry({ left: 0, top: 0, width: 100, height: 40 }, 50, 20);
    expect(r?.style.left).toBe(`${g.left}px`);
    doc.fire('keyup', { key: 'Enter', target: btn });
    vi.advanceTimersByTime(100);
    expect(btn.classList.contains(PRESSING_CLASS)).toBe(false);
    doc.fire('keydown', { key: 'a', repeat: false, target: btn });
    expect(btn.classList.contains(PRESSING_CLASS)).toBe(false);
  });

  it('installs once and removes every listener', () => {
    const before = doc.total();
    expect(installPressFeedback()).toBe(remove);
    expect(doc.total()).toBe(before);
    remove();
    expect(doc.total()).toBe(0);
    expect(win.total()).toBe(0);
    remove = installPressFeedback();
  });

  it('only listens passively, never blocking scroll or clicks', () => {
    // Every handler is registered through addEventListener with passive: true;
    // the events carry no preventDefault, so calling it would throw here.
    const { btn } = button();
    expect(() => {
      pointer('pointerdown', btn);
      pointer('pointerup', btn);
    }).not.toThrow();
  });
});

describe('replayClass', () => {
  it('restarts a one-shot class and removes it afterwards', () => {
    const el = new FakeElement('button');
    replayClass(el as unknown as Element, 'burst', 500);
    expect(el.classList.contains('burst')).toBe(true);
    vi.advanceTimersByTime(300);
    replayClass(el as unknown as Element, 'burst', 500);
    expect(el.offsetWidthReads).toBe(2); // forced a reflow each time
    vi.advanceTimersByTime(300);
    expect(el.classList.contains('burst')).toBe(true); // the first timer was replaced
    vi.advanceTimersByTime(300);
    expect(el.classList.contains('burst')).toBe(false);
    expect(() => replayClass(null, 'burst')).not.toThrow();
  });
});
