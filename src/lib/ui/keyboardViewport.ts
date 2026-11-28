// Keeps typing UI above the iPhone's on-screen keyboard (PLAN §5).
//
// iOS doesn't shrink the layout viewport (or 100dvh) when the keyboard opens:
// only window.visualViewport gets shorter. So the page reads the keyboard's
// height from visualViewport, adds that much room at the bottom of the page
// (the --kb-inset CSS variable, see global.css) and scrolls the field and its
// button into the part of the screen that is still visible. On a PC the
// visual viewport is the whole window, so nothing happens.
import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';

export interface ViewportLike {
  height: number;
  offsetTop: number;
  scale?: number;
}

/** Below this the difference is browser chrome (toolbars), not a keyboard. */
export const MIN_KEYBOARD_HEIGHT = 100;

/** Space kept between the region and the keyboard (or the top of the screen). */
export const KEEP_MARGIN = 12;

/** The on-screen keyboard's height: how much of the layout viewport the visual viewport lost. 0 if none. */
export function keyboardInset(layoutHeight: number, vv: ViewportLike | null | undefined): number {
  if (!vv || !(layoutHeight > 0)) return 0;
  // Pinch-zoom also shrinks the visual viewport; that is not a keyboard.
  if (vv.scale !== undefined && Math.abs(vv.scale - 1) > 0.01) return 0;
  const inset = Math.round(layoutHeight - vv.height);
  return inset >= MIN_KEYBOARD_HEIGHT ? inset : 0;
}

/**
 * How far to scroll (positive = down) so the range top…bottom sits inside
 * viewTop…viewBottom. If it can't fit, `prefer` wins: by default the bottom
 * (above the iPhone keyboard, that is where the field and its button are).
 */
export function scrollDeltaToFit(
  top: number,
  bottom: number,
  viewTop: number,
  viewBottom: number,
  margin = KEEP_MARGIN,
  prefer: 'top' | 'bottom' = 'bottom',
): number {
  const lo = viewTop + margin;
  const hi = viewBottom - margin;
  if (bottom - top > hi - lo) return prefer === 'top' ? top - lo : bottom - hi;
  if (bottom > hi) return bottom - hi;
  if (top < lo) return top - lo;
  return 0;
}

/** The part of the layout viewport the learner can see while the keyboard is open. */
export interface KeyboardBox {
  /** Top of the visible part, in layout-viewport (getBoundingClientRect / position: fixed) pixels. */
  top: number;
  /** Height of the visible part. */
  height: number;
  /** Height of the keyboard. */
  inset: number;
}

/** The visible box while an on-screen keyboard is open, or null when there is none. */
export function readKeyboardBox(): KeyboardBox | null {
  if (typeof window === 'undefined') return null;
  const vv = window.visualViewport;
  const inset = keyboardInset(document.documentElement.clientHeight, vv);
  if (!vv || inset === 0) return null;
  return { top: Math.round(vv.offsetTop), height: Math.round(vv.height), inset };
}

function subscribe(onChange: () => void): () => void {
  const vv = typeof window !== 'undefined' ? window.visualViewport : null;
  if (!vv) return () => {};
  vv.addEventListener('resize', onChange);
  vv.addEventListener('scroll', onChange);
  return () => {
    vv.removeEventListener('resize', onChange);
    vv.removeEventListener('scroll', onChange);
  };
}

let cachedKey = '';
let cachedBox: KeyboardBox | null = null;

function snapshot(): KeyboardBox | null {
  const box = readKeyboardBox();
  const key = box ? `${box.top},${box.height},${box.inset}` : '';
  if (key !== cachedKey) {
    cachedKey = key;
    cachedBox = box;
  }
  return cachedBox;
}

/** React hook for readKeyboardBox(), updated as the keyboard opens, closes or the page pans. */
export function useKeyboardBox(): KeyboardBox | null {
  return useSyncExternalStore(subscribe, snapshot, () => null);
}

const INSET_VAR = '--kb-inset';

/** The field that set --kb-inset last; it removes it when the keyboard closes or it unmounts. */
let insetOwner: HTMLElement | null = null;

function setInset(px: number, owner: HTMLElement | null): void {
  insetOwner = px > 0 ? owner : null;
  setKeyboardInsetVar(px);
}

/** Sets the room the page keeps under its content for the keyboard (0 removes it). */
export function setKeyboardInsetVar(px: number): void {
  if (typeof document === 'undefined') return;
  const style = document.documentElement.style;
  if (px > 0) style.setProperty(INSET_VAR, `${px}px`);
  else style.removeProperty(INSET_VAR);
}

/** Scrolls the page so `el` sits in the visible part above the keyboard. Does nothing without a keyboard. */
export function keepAboveKeyboard(el: Element | null): void {
  const box = readKeyboardBox();
  if (!el || !box) return;
  const r = el.getBoundingClientRect();
  const dy = scrollDeltaToFit(r.top, r.bottom, box.top, box.top + box.height);
  if (dy !== 0) window.scrollBy({ top: dy, left: 0, behavior: 'instant' });
}

/**
 * Scrolls the page so `el` sits inside the window (no on-screen keyboard, e.g.
 * a PC). If it is taller than the window its top stays in view: on a PC the
 * region is the Almost box, the field, the on-screen keyboard and Check, and
 * Enter checks too.
 */
export function keepInWindow(el: Element | null): void {
  if (!el || typeof window === 'undefined') return;
  const r = el.getBoundingClientRect();
  const dy = scrollDeltaToFit(r.top, r.bottom, 0, document.documentElement.clientHeight, KEEP_MARGIN, 'top');
  if (dy !== 0) window.scrollBy({ top: dy, left: 0, behavior: 'instant' });
}

/**
 * While `field` is focused and the on-screen keyboard is open, keeps room for
 * the keyboard at the bottom of the page and scrolls `region()` (default: the
 * field) above it. Returns a function to run it again after the layout changes
 * (e.g. a message appears above the field); with no on-screen keyboard (a PC)
 * that function keeps the region inside the window instead.
 */
export function useKeepAboveKeyboard(
  field: HTMLElement | null,
  region?: () => Element | null,
  enabled = true,
): () => void {
  const regionRef = useRef(region);
  useEffect(() => {
    regionRef.current = region;
  });

  const ensure = useCallback(() => {
    if (!field || !enabled || document.activeElement !== field) return;
    const region = regionRef.current?.() ?? field;
    if (readKeyboardBox()) keepAboveKeyboard(region);
    else keepInWindow(region);
  }, [field, enabled]);

  useEffect(() => {
    if (!field || !enabled) return;
    const vv = window.visualViewport;
    // The room under the page follows the keyboard, not the focus: removing it
    // on blur would move the page under a finger that is tapping a button.
    const update = () => {
      const box = readKeyboardBox();
      if (!box) {
        if (insetOwner === field) setInset(0, null);
        return;
      }
      if (document.activeElement !== field) return;
      setInset(box.inset, field);
      ensure();
    };
    field.addEventListener('focus', update);
    vv?.addEventListener('resize', update);
    update();
    return () => {
      field.removeEventListener('focus', update);
      vv?.removeEventListener('resize', update);
      if (insetOwner === field) setInset(0, null);
    };
  }, [field, enabled, ensure]);

  return ensure;
}
