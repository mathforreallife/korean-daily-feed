// Instant press feedback for every button (PLAN §17 "Snappier buttons").
//
// installPressFeedback() adds ONE set of capturing listeners on the document.
// On a press of any <button>, [role=button], a.button, a.tab or .pressable it:
//   - adds .is-pressing (CSS squishes it with the `scale` property, and 3D
//     buttons sink with `translate`; see global.css), and sets --press-scale
//     so wide buttons squish by a few pixels, not by a whole 4 %;
//   - adds a ripple from the tap point (a span inside a clipping host span),
//     which removes itself when its animation ends.
// Releasing removes .is-pressing, and the CSS transition springs it back.
//
// Visual only: it never calls preventDefault, never stops propagation and
// never moves focus, so clicks, scrolling and focus work as before. On touch
// the press waits 50 ms (or until the finger lifts) and is cancelled when the
// finger moves, so scrolling a list of buttons doesn't flash them.
// Nothing happens under prefers-reduced-motion. Opt an element out with
// .no-press or [data-no-press].

export const PRESS_SELECTOR = 'button, [role="button"], a.button, a.tab, .pressable';
export const NO_PRESS_SELECTOR = '.no-press, [data-no-press]';
export const PRESSING_CLASS = 'is-pressing';
export const RIPPLE_HOST_CLASS = 'press-ripple-host';
export const RIPPLE_CLASS = 'press-ripple';

/** Touch presses wait this long, so a scroll that starts on a button doesn't flash it. */
const TOUCH_DELAY_MS = 50;
/** A press stays visible at least this long, so a quick tap still shows the squish. */
const MIN_PRESS_MS = 90;
/** Moving a finger this far cancels the press (it's a scroll). */
const MOVE_CANCEL_PX = 10;
/** Ripples are removed after this even if animationend never fires. */
const RIPPLE_LIFETIME_MS = 700;

/**
 * How much to squish an element of this width: 0.95 for small buttons, closer
 * to 1 for wide ones, so every button shrinks by roughly the same few pixels.
 */
export function pressScale(width: number): number {
  if (!Number.isFinite(width) || width <= 0) return 0.96;
  const s = 1 - 10 / width;
  return Math.round(Math.min(0.985, Math.max(0.95, s)) * 1000) / 1000;
}

export interface RippleGeometry {
  /** Diameter, px: big enough to cover the element from the tap point. */
  size: number;
  /** Left and top of the ripple circle, relative to the element, px. */
  left: number;
  top: number;
}

/** Where the ripple circle goes for a tap at client (x, y) on an element at `rect`. */
export function rippleGeometry(
  rect: { left: number; top: number; width: number; height: number },
  x: number,
  y: number,
): RippleGeometry {
  const px = Math.min(rect.width, Math.max(0, x - rect.left));
  const py = Math.min(rect.height, Math.max(0, y - rect.top));
  const dx = Math.max(px, rect.width - px);
  const dy = Math.max(py, rect.height - py);
  const radius = Math.sqrt(dx * dx + dy * dy);
  const size = Math.ceil(radius * 2);
  return { size, left: Math.round(px - size / 2), top: Math.round(py - size / 2) };
}

function isElement(t: unknown): t is HTMLElement {
  return typeof t === 'object' && t !== null && typeof (t as Element).closest === 'function';
}

/** The pressable element for an event target, or null (disabled and opted-out elements too). */
export function findPressTarget(target: EventTarget | null): HTMLElement | null {
  if (!isElement(target)) return null;
  const el = target.closest<HTMLElement>(PRESS_SELECTOR);
  if (!el) return null;
  if (el.closest(NO_PRESS_SELECTOR)) return null;
  if (el.matches(':disabled') || el.getAttribute('aria-disabled') === 'true') return null;
  return el;
}

function reducedMotion(): boolean {
  try {
    return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

const hosts = new WeakMap<HTMLElement, HTMLElement>();

function addRipple(el: HTMLElement, x: number | null, y: number | null): void {
  // The clipping host is absolutely positioned, so the element must be positioned.
  // global.css makes pressables position: relative; an explicit static opts out.
  try {
    if (window.getComputedStyle(el).position === 'static') return;
  } catch {
    return;
  }
  const rect = el.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return;
  const g = rippleGeometry(rect, x ?? rect.left + rect.width / 2, y ?? rect.top + rect.height / 2);

  let host = hosts.get(el);
  if (!host || host.parentNode !== el) {
    host = document.createElement('span');
    host.className = RIPPLE_HOST_CLASS;
    host.setAttribute('aria-hidden', 'true');
    el.appendChild(host);
    hosts.set(el, host);
  }
  const ripple = document.createElement('span');
  ripple.className = RIPPLE_CLASS;
  ripple.style.width = `${g.size}px`;
  ripple.style.height = `${g.size}px`;
  ripple.style.left = `${g.left}px`;
  ripple.style.top = `${g.top}px`;
  host.appendChild(ripple);

  const theHost = host;
  let done = false;
  const remove = () => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    ripple.remove();
    if (!theHost.firstChild) {
      theHost.remove();
      if (hosts.get(el) === theHost) hosts.delete(el);
    }
  };
  const timer = setTimeout(remove, RIPPLE_LIFETIME_MS);
  ripple.addEventListener('animationend', remove, { once: true });
}

interface Press {
  el: HTMLElement;
  pointerId: number | null;
  startX: number;
  startY: number;
  /** When the squish became visible (performance.now), or null while waiting (touch). */
  shownAt: number | null;
  timer: ReturnType<typeof setTimeout> | null;
}

let press: Press | null = null;
let removeListeners: (() => void) | null = null;

function now(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

// The delayed "spring back" of the last release, per element. A new press on
// the same element cancels it, or the old timer would un-squish a held press.
const releaseTimers = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>();

function clearReleaseTimer(el: HTMLElement): void {
  const t = releaseTimers.get(el);
  if (t === undefined) return;
  clearTimeout(t);
  releaseTimers.delete(el);
}

function show(p: Press, x: number | null, y: number | null): void {
  if (p.timer) clearTimeout(p.timer);
  p.timer = null;
  clearReleaseTimer(p.el);
  p.shownAt = now();
  const width = p.el.getBoundingClientRect().width;
  p.el.style.setProperty('--press-scale', String(pressScale(width)));
  p.el.classList.add(PRESSING_CLASS);
  addRipple(p.el, x, y);
}

function release(p: Press, delayed: boolean): void {
  if (p.timer) clearTimeout(p.timer);
  p.timer = null;
  if (press === p) press = null;
  const el = p.el;
  clearReleaseTimer(el);
  const off = () => el.classList.remove(PRESSING_CLASS);
  if (!delayed || p.shownAt === null) {
    off();
    return;
  }
  const left = MIN_PRESS_MS - (now() - p.shownAt);
  if (left > 0) {
    releaseTimers.set(
      el,
      setTimeout(() => {
        releaseTimers.delete(el);
        off();
      }, left),
    );
  } else off();
}

/** Cancel a press without showing it (a scroll, a cancelled pointer). */
function cancel(): void {
  if (!press) return;
  release(press, false);
}

function onPointerDown(e: PointerEvent): void {
  if (e.isPrimary === false) return;
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  const el = findPressTarget(e.target);
  if (!el || reducedMotion()) return;
  if (press) release(press, false);
  const p: Press = { el, pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, shownAt: null, timer: null };
  press = p;
  if (e.pointerType === 'touch') {
    p.timer = setTimeout(() => show(p, p.startX, p.startY), TOUCH_DELAY_MS);
  } else {
    show(p, e.clientX, e.clientY);
  }
}

function onPointerMove(e: PointerEvent): void {
  const p = press;
  if (!p || p.pointerId !== e.pointerId || e.pointerType !== 'touch') return;
  if (Math.abs(e.clientX - p.startX) > MOVE_CANCEL_PX || Math.abs(e.clientY - p.startY) > MOVE_CANCEL_PX) cancel();
}

function onPointerUp(e: PointerEvent): void {
  const p = press;
  if (!p || (p.pointerId !== null && p.pointerId !== e.pointerId)) return;
  // A quick tap that lifted before the touch delay still gets its squish and ripple.
  if (p.shownAt === null) show(p, p.startX, p.startY);
  release(p, true);
}

function onKeyDown(e: KeyboardEvent): void {
  if (e.repeat || (e.key !== 'Enter' && e.key !== ' ')) return;
  const el = findPressTarget(e.target);
  if (!el || reducedMotion()) return;
  if (press) release(press, false);
  const p: Press = { el, pointerId: null, startX: 0, startY: 0, shownAt: null, timer: null };
  press = p;
  show(p, null, null); // a ripple from the centre
}

function onKeyUp(): void {
  if (press && press.pointerId === null) release(press, true);
}

/**
 * Install the global press feedback (call once, from main.tsx). Safe to call
 * again; returns a function that removes it.
 */
export function installPressFeedback(): () => void {
  if (removeListeners) return removeListeners;
  if (typeof document === 'undefined' || typeof document.addEventListener !== 'function') return () => {};
  const opts: AddEventListenerOptions = { capture: true, passive: true };
  const pairs: [string, (e: never) => void][] = [
    ['pointerdown', onPointerDown],
    ['pointermove', onPointerMove],
    ['pointerup', onPointerUp],
    ['pointercancel', cancel],
    ['dragstart', cancel],
    ['contextmenu', cancel],
    ['keydown', onKeyDown],
    ['keyup', onKeyUp],
  ];
  for (const [type, fn] of pairs) document.addEventListener(type, fn as EventListener, opts);
  const onBlur = () => cancel();
  window.addEventListener('blur', onBlur);
  removeListeners = () => {
    for (const [type, fn] of pairs) document.removeEventListener(type, fn as EventListener, opts);
    window.removeEventListener('blur', onBlur);
    cancel();
    removeListeners = null;
  };
  return removeListeners;
}

const replayTimers = new WeakMap<Element, Map<string, ReturnType<typeof setTimeout>>>();

/**
 * Restart a one-shot animation class (for example .burst, .pop or
 * .anim-wrong) even when it is already on the element. The class is removed
 * again when the animation ends (or after `ms`).
 */
export function replayClass(el: Element | null | undefined, className: string, ms = 900): void {
  if (!el) return;
  el.classList.remove(className);
  // Reading layout flushes the removal, so adding the class starts the animation again.
  void (el as HTMLElement).offsetWidth;
  el.classList.add(className);
  const prev = replayTimers.get(el)?.get(className);
  if (prev) clearTimeout(prev);
  const t = setTimeout(() => {
    el.classList.remove(className);
    replayTimers.get(el)?.delete(className);
  }, ms);
  let m = replayTimers.get(el);
  if (!m) {
    m = new Map();
    replayTimers.set(el, m);
  }
  m.set(className, t);
}
