import { describe, expect, it } from 'vitest';
import { addDays, daysBetween, isIsoDate, localDate } from './dates';

describe('isIsoDate', () => {
  it('accepts real dates', () => {
    expect(isIsoDate('2026-11-22')).toBe(true);
    expect(isIsoDate('2028-02-29')).toBe(true);
  });
  it('rejects impossible or badly written dates', () => {
    expect(isIsoDate('2026-02-29')).toBe(false);
    expect(isIsoDate('2026-13-01')).toBe(false);
    expect(isIsoDate('2026-1-01')).toBe(false);
    expect(isIsoDate('2026-11-22T10:00')).toBe(false);
    expect(isIsoDate('')).toBe(false);
  });
});

describe('addDays', () => {
  it('adds and subtracts days', () => {
    expect(addDays('2026-11-22', 0)).toBe('2026-11-22');
    expect(addDays('2026-11-22', 1)).toBe('2026-11-23');
    expect(addDays('2026-11-22', -22)).toBe('2026-10-31');
  });
  it('crosses month and year ends', () => {
    expect(addDays('2026-01-31', 1)).toBe('2026-02-01');
    expect(addDays('2026-02-28', 1)).toBe('2026-03-01');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2027-01-01', -1)).toBe('2026-12-31');
    expect(addDays('2026-12-20', 30)).toBe('2027-01-19');
  });
  it('is not affected by daylight-saving changes in Madrid', () => {
    expect(addDays('2026-03-28', 1)).toBe('2026-03-29');
    expect(addDays('2026-03-29', 1)).toBe('2026-03-30');
    expect(addDays('2026-10-24', 1)).toBe('2026-10-25');
    expect(addDays('2026-10-25', 1)).toBe('2026-10-26');
  });
  it('throws on bad input', () => {
    expect(() => addDays('2026-02-30', 1)).toThrow(RangeError);
    expect(() => addDays('2026-02-01', 1.5)).toThrow(RangeError);
  });
});

describe('daysBetween', () => {
  it('counts whole days, signed', () => {
    expect(daysBetween('2026-11-22', '2026-11-22')).toBe(0);
    expect(daysBetween('2026-11-22', '2026-11-25')).toBe(3);
    expect(daysBetween('2026-11-25', '2026-11-22')).toBe(-3);
  });
  it('crosses month and year ends and leap days', () => {
    expect(daysBetween('2026-12-31', '2027-01-01')).toBe(1);
    expect(daysBetween('2026-01-01', '2027-01-01')).toBe(365);
    expect(daysBetween('2028-01-01', '2029-01-01')).toBe(366);
    expect(daysBetween('2028-02-28', '2028-03-01')).toBe(2);
  });
  it('gives whole days across DST changes', () => {
    expect(daysBetween('2026-03-01', '2026-04-01')).toBe(31);
    expect(daysBetween('2026-10-01', '2026-11-01')).toBe(31);
  });
  it('inverts addDays', () => {
    for (const n of [-400, -31, -1, 0, 1, 7, 30, 365]) {
      expect(daysBetween('2026-11-22', addDays('2026-11-22', n))).toBe(n);
    }
  });
});

describe('localDate', () => {
  const at = (iso: string) => new Date(iso);

  it('uses Europe/Madrid by default', () => {
    // 23:30 UTC in winter is 00:30 the next day in Madrid (UTC+1).
    expect(localDate(at('2026-11-22T23:30:00Z'))).toBe('2026-11-23');
    expect(localDate(at('2026-11-22T22:59:00Z'))).toBe('2026-11-22');
  });
  it('crosses the year end at Madrid midnight', () => {
    expect(localDate(at('2026-12-31T22:59:59Z'))).toBe('2026-12-31');
    expect(localDate(at('2026-12-31T23:00:00Z'))).toBe('2027-01-01');
  });
  it('crosses a month end in summer time (UTC+2)', () => {
    expect(localDate(at('2026-06-30T21:59:59Z'))).toBe('2026-06-30');
    expect(localDate(at('2026-06-30T22:00:00Z'))).toBe('2026-07-01');
  });
  it('handles the spring-forward night (29 March 2026)', () => {
    expect(localDate(at('2026-03-28T22:59:59Z'))).toBe('2026-03-28'); // 23:59:59 CET
    expect(localDate(at('2026-03-28T23:00:00Z'))).toBe('2026-03-29'); // 00:00 CET
    expect(localDate(at('2026-03-29T01:00:00Z'))).toBe('2026-03-29'); // 03:00 CEST
    expect(localDate(at('2026-03-29T21:59:59Z'))).toBe('2026-03-29'); // 23:59:59 CEST
    expect(localDate(at('2026-03-29T22:00:00Z'))).toBe('2026-03-30');
  });
  it('handles the fall-back night (25 October 2026)', () => {
    expect(localDate(at('2026-10-24T21:59:59Z'))).toBe('2026-10-24'); // 23:59:59 CEST
    expect(localDate(at('2026-10-24T22:00:00Z'))).toBe('2026-10-25'); // 00:00 CEST
    expect(localDate(at('2026-10-25T00:30:00Z'))).toBe('2026-10-25'); // 02:30 CEST
    expect(localDate(at('2026-10-25T01:30:00Z'))).toBe('2026-10-25'); // 02:30 CET (again)
    expect(localDate(at('2026-10-25T22:59:59Z'))).toBe('2026-10-25'); // 23:59:59 CET
    expect(localDate(at('2026-10-25T23:00:00Z'))).toBe('2026-10-26');
  });
  it('accepts other time zones', () => {
    expect(localDate(at('2026-11-22T16:00:00Z'), 'Asia/Seoul')).toBe('2026-11-23');
    expect(localDate(at('2026-11-22T16:00:00Z'), 'UTC')).toBe('2026-11-22');
    expect(localDate(at('2026-11-22T03:00:00Z'), 'America/Los_Angeles')).toBe('2026-11-21');
  });
  it('rejects an invalid Date', () => {
    expect(() => localDate(new Date('nope'))).toThrow(RangeError);
  });
});
