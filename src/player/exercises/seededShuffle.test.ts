import { describe, expect, it } from 'vitest';
import { hashSeed, seededOrder, seededShuffle } from './seededShuffle.ts';

describe('seededOrder', () => {
  it('is a permutation of 0..n-1', () => {
    for (const n of [0, 1, 2, 3, 4, 7]) {
      const order = seededOrder(n, `e0${n}`);
      expect([...order].sort((a, b) => a - b)).toEqual(Array.from({ length: n }, (_, i) => i));
    }
  });

  it('is the same for the same seed', () => {
    expect(seededOrder(4, 'e08')).toEqual(seededOrder(4, 'e08'));
    expect(seededOrder(4, '2026-11-22-daily:e08')).toEqual(seededOrder(4, '2026-11-22-daily:e08'));
  });

  it('differs across seeds (not always the identity)', () => {
    const orders = new Set<string>();
    for (let i = 0; i < 30; i++) orders.add(seededOrder(4, `e${i}`).join(','));
    expect(orders.size).toBeGreaterThan(5);
  });

  it('moves the first item away from position 0 for a fair share of seeds', () => {
    let moved = 0;
    for (let i = 0; i < 200; i++) if (seededOrder(3, `e${i}`)[0] !== 0) moved++;
    // Expected about 2/3 of 200.
    expect(moved).toBeGreaterThan(100);
    expect(moved).toBeLessThan(170);
  });

  it('handles negative n as empty', () => {
    expect(seededOrder(-1, 'x')).toEqual([]);
  });
});

describe('seededShuffle', () => {
  it('returns the same items without changing the input', () => {
    const input = ['가요', '가세요', '가서', '갔어요'] as const;
    const copy = [...input];
    const out = seededShuffle(input, 'e05');
    expect([...out].sort()).toEqual([...input].sort());
    expect([...input]).toEqual(copy);
  });

  it('matches seededOrder', () => {
    const items = ['a', 'b', 'c', 'd'];
    const order = seededOrder(items.length, 'e10');
    expect(seededShuffle(items, 'e10')).toEqual(order.map((i) => items[i]));
  });
});

describe('hashSeed', () => {
  it('is a stable unsigned 32-bit number', () => {
    const h = hashSeed('e01');
    expect(h).toBe(hashSeed('e01'));
    expect(Number.isInteger(h)).toBe(true);
    expect(h).toBeGreaterThanOrEqual(0);
    expect(h).toBeLessThan(2 ** 32);
    expect(hashSeed('e01')).not.toBe(hashSeed('e02'));
  });
});
