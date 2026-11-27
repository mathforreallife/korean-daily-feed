// Celebration: the confetti helpers and a server render (no browser, so no motion).
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { Celebration, CountUp } from './Celebration.tsx';
import { cheerFor, confettiPieces, countUpValue, MAX_PIECES, motionAllowed, piecesForAccuracy } from './confetti.ts';

describe('confettiPieces', () => {
  it('is deterministic for a seed', () => {
    expect(confettiPieces(20, 3)).toEqual(confettiPieces(20, 3));
  });

  it('never makes more than the maximum, or fewer than zero', () => {
    expect(confettiPieces(500)).toHaveLength(MAX_PIECES);
    expect(confettiPieces(-4)).toHaveLength(0);
    expect(MAX_PIECES).toBeLessThanOrEqual(40);
  });

  it('keeps the burst inside a phone-width screen and moving up first', () => {
    for (const p of confettiPieces(MAX_PIECES)) {
      expect(Math.abs(p.dx * 1.3)).toBeLessThanOrEqual(195 + 30);
      expect(p.dy).toBeLessThan(0);
      expect(p.fall).toBeGreaterThan(0);
      expect(p.dur).toBeGreaterThanOrEqual(1100);
      expect(p.dur + p.delay).toBeLessThanOrEqual(1800);
      expect([0, 1, 2, 3]).toContain(p.color);
    }
  });
});

describe('countUpValue', () => {
  it('starts at 0 and ends exactly on the target', () => {
    expect(countUpValue(0, 87)).toBe(0);
    expect(countUpValue(1, 87)).toBe(87);
    expect(countUpValue(2, 87)).toBe(87);
  });

  it('only goes up', () => {
    let last = -1;
    for (let t = 0; t <= 1.0001; t += 0.05) {
      const v = countUpValue(t, 100);
      expect(v).toBeGreaterThanOrEqual(last);
      expect(v).toBeLessThanOrEqual(100);
      last = v;
    }
  });

  it('handles 0 and bad input', () => {
    expect(countUpValue(0.5, 0)).toBe(0);
    expect(countUpValue(0.5, Number.NaN)).toBe(0);
  });
});

describe('piecesForAccuracy and cheerFor', () => {
  it('scales the burst with accuracy but always celebrates', () => {
    expect(piecesForAccuracy(95)).toBeGreaterThan(piecesForAccuracy(30));
    expect(piecesForAccuracy(0)).toBeGreaterThan(0);
    expect(piecesForAccuracy(null)).toBeGreaterThan(0);
  });

  it('cheers in Hangul only', () => {
    for (const a of [0, 50, 80, 100]) {
      expect(cheerFor(a).ko).toMatch(/^[가-힣 !]+$/);
    }
  });
});

describe('Celebration render', () => {
  it('has no motion outside a browser', () => {
    expect(motionAllowed()).toBe(false);
  });

  it('renders an aria-hidden confetti layer with at most 40 pieces', () => {
    const html = renderToStaticMarkup(<Celebration accuracy={92} />);
    expect(html).toContain('class="celebration-confetti" aria-hidden="true"');
    const pieces = html.match(/celebration-piece/g) ?? [];
    expect(pieces.length).toBeGreaterThan(0);
    expect(pieces.length).toBeLessThanOrEqual(40);
  });

  it('shows the final accuracy (no count-up on the server) and the cheer', () => {
    const html = renderToStaticMarkup(<Celebration accuracy={92} />);
    expect(html).toContain('92%');
    expect(html).toContain('잘했어요!');
    expect(html).toContain('stroke-dasharray="92 100"');
  });

  it('shows confetti only without an accuracy, or with null', () => {
    for (const html of [renderToStaticMarkup(<Celebration />), renderToStaticMarkup(<Celebration accuracy={null} />)]) {
      expect(html).toContain('celebration-confetti');
      expect(html).not.toContain('celebration-score');
    }
  });

  it('clamps the accuracy to 0-100', () => {
    expect(renderToStaticMarkup(<Celebration accuracy={140} />)).toContain('100%');
  });

  it('CountUp renders the final value for screen readers', () => {
    const html = renderToStaticMarkup(<CountUp value={7} suffix="%" />);
    expect(html).toContain('<span class="count-up" aria-hidden="true">7%</span>');
    expect(html).toContain('<span class="celebration-sr">7%</span>');
  });
});

// Review settings-ui-motion #0: the 'complete' sound was started twice (by the
// player's finish() and by Celebration). Celebration is now the only caller.
describe("the 'complete' sound", () => {
  it('is played only by Celebration', () => {
    const sources = import.meta.glob<string>(['./**/*.{ts,tsx}', '!./**/*.test.{ts,tsx}'], {
      query: '?raw',
      import: 'default',
      eager: true,
    });
    const callers = Object.entries(sources)
      .filter(([, text]) => /playSfx\(\s*'complete'/.test(text))
      .map(([path]) => path);
    expect(callers).toEqual(['./Celebration.tsx']);
  });
});
