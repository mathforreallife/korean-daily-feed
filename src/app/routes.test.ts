import { describe, expect, it } from 'vitest';
import { href, parseHash } from './routes';

describe('parseHash', () => {
  it('treats an empty hash as home', () => {
    expect(parseHash('').id).toBe('home');
    expect(parseHash('#').id).toBe('home');
    expect(parseHash('#/').id).toBe('home');
  });

  it('finds known routes', () => {
    expect(parseHash('#/lesson').id).toBe('lesson');
    expect(parseHash('#/hangul').id).toBe('hangul');
    expect(parseHash('#settings').id).toBe('settings');
  });

  it('keeps extra segments as params', () => {
    const r = parseHash('#/lesson/2026-11-23');
    expect(r.id).toBe('lesson');
    expect(r.params).toEqual(['2026-11-23']);
  });

  it('decodes Korean params', () => {
    const r = parseHash(`#/words/${encodeURIComponent('사과')}`);
    expect(r.params).toEqual(['사과']);
  });

  it('reads the query string', () => {
    const r = parseHash('#/review?minutes=5');
    expect(r.id).toBe('review');
    expect(r.query.get('minutes')).toBe('5');
  });

  it('reports unknown routes as not-found', () => {
    expect(parseHash('#/nope').id).toBe('not-found');
  });

  it('tolerates malformed escapes', () => {
    expect(parseHash('#/lesson/%E0%A4%A').params).toEqual(['%E0%A4%A']);
  });
});

describe('href', () => {
  it('builds hashes that parse back to the same route', () => {
    expect(href('home')).toBe('#/');
    expect(href('lesson')).toBe('#/lesson');
    expect(href('lesson', '2026-11-23')).toBe('#/lesson/2026-11-23');
    const round = parseHash(href('words', '사과'));
    expect(round.id).toBe('words');
    expect(round.params).toEqual(['사과']);
  });
});
