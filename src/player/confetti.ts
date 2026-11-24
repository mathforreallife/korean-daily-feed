// Pure helpers for the end-of-lesson celebration (Celebration.tsx).
// Kept apart from the component so they are easy to test and the component
// file only exports components (react-refresh).

/** The most confetti pieces ever rendered (keeps the burst light). */
export const MAX_PIECES = 40;

export type ConfettiShape = 'rect' | 'strip' | 'dot';

export interface ConfettiPiece {
  /** Horizontal travel at the top of the burst, px. */
  dx: number;
  /** Vertical travel at the top of the burst, px (negative = up). */
  dy: number;
  /** Extra fall after the top of the burst, px. */
  fall: number;
  /** Total spin, degrees. */
  rot: number;
  /** Start delay, ms. */
  delay: number;
  /** Duration, ms. */
  dur: number;
  /** Index into the confetti colour list (0-3). */
  color: number;
  shape: ConfettiShape;
}

/** A small seeded PRNG (mulberry32), so the burst renders the same every time. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SHAPES: readonly ConfettiShape[] = ['rect', 'strip', 'dot'];

/**
 * Builds the confetti pieces for one burst. Deterministic for a given seed.
 * The spread fits an iPhone-width screen (about ±170 px sideways).
 */
export function confettiPieces(count: number, seed = 7): ConfettiPiece[] {
  const n = Math.max(0, Math.min(MAX_PIECES, Math.floor(count)));
  const rand = mulberry32(seed);
  const pieces: ConfettiPiece[] = [];
  for (let i = 0; i < n; i++) {
    // Spread the pieces evenly around a fan, with a little jitter.
    const side = (i / Math.max(1, n - 1)) * 2 - 1; // -1 .. 1
    const jitter = (rand() - 0.5) * 0.3;
    const spread = Math.max(-1, Math.min(1, side + jitter));
    pieces.push({
      dx: Math.round(spread * 170),
      dy: Math.round(-(70 + rand() * 150) * (1 - Math.abs(spread) * 0.35)),
      fall: Math.round(260 + rand() * 180),
      rot: Math.round((rand() - 0.5) * 2 * 540),
      delay: Math.round(rand() * 120),
      dur: Math.round(1100 + rand() * 500),
      color: i % 4,
      shape: SHAPES[Math.floor(rand() * SHAPES.length)] ?? 'rect',
    });
  }
  return pieces;
}

/** Ease-out cubic. */
function easeOut(t: number): number {
  return 1 - (1 - t) ** 3;
}

/**
 * The number to show at progress t (0..1) while counting up to target.
 * Whole numbers only; reaches target exactly at t = 1.
 */
export function countUpValue(t: number, target: number): number {
  if (!Number.isFinite(target) || target <= 0) return Math.max(0, Math.round(target || 0));
  const clamped = Math.max(0, Math.min(1, t));
  if (clamped >= 1) return Math.round(target);
  return Math.min(Math.round(target), Math.floor(easeOut(clamped) * target));
}

/** How many pieces to burst for an accuracy (fewer for a hard lesson, still a reward). */
export function piecesForAccuracy(accuracy: number | null | undefined): number {
  if (accuracy === null || accuracy === undefined) return 32;
  if (accuracy >= 80) return 36;
  if (accuracy >= 50) return 28;
  return 18;
}

/** A short Korean cheer for the accuracy, with its English meaning. */
export function cheerFor(accuracy: number): { ko: string; en: string } {
  if (accuracy >= 100) return { ko: '완벽해요!', en: 'Perfect!' };
  if (accuracy >= 80) return { ko: '잘했어요!', en: 'Well done!' };
  return { ko: '수고했어요!', en: 'Good work!' };
}

/** True when the user has not asked for reduced motion (false outside a browser). */
export function motionAllowed(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-reduced-motion: no-preference)').matches;
}
