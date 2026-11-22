// Calendar-day helpers for the review scheduler.
//
// A "date" here is always a 'YYYY-MM-DD' string for the learner's LOCAL day
// (Europe/Madrid by default). Arithmetic is done on whole UTC days, so it is
// never affected by daylight-saving changes or the machine's own time zone.

export const DEFAULT_TIME_ZONE = 'Europe/Madrid';

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;

/** True when `value` is a real calendar date written as 'YYYY-MM-DD'. */
export function isIsoDate(value: string): boolean {
  return toDayNumber(value, false) !== null;
}

function toDayNumber(date: string, strict: true): number;
function toDayNumber(date: string, strict: false): number | null;
function toDayNumber(date: string, strict: boolean): number | null {
  const m = ISO_DATE.exec(date);
  if (m) {
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    const ms = Date.UTC(y, mo - 1, d);
    const back = new Date(ms);
    if (back.getUTCFullYear() === y && back.getUTCMonth() === mo - 1 && back.getUTCDate() === d) {
      return ms / MS_PER_DAY;
    }
  }
  if (strict) throw new RangeError(`Not a valid 'YYYY-MM-DD' date: ${JSON.stringify(date)}`);
  return null;
}

function fromDayNumber(day: number): string {
  return new Date(day * MS_PER_DAY).toISOString().slice(0, 10);
}

/** The date `n` whole days after `date` (negative `n` goes back). */
export function addDays(date: string, n: number): string {
  if (!Number.isInteger(n)) throw new RangeError(`addDays needs a whole number of days, got ${n}`);
  return fromDayNumber(toDayNumber(date, true) + n);
}

/** Whole days from `a` to `b`: positive when `b` is later, 0 for the same day. */
export function daysBetween(a: string, b: string): number {
  return toDayNumber(b, true) - toDayNumber(a, true);
}

const formatters = new Map<string, Intl.DateTimeFormat>();

/** The local calendar date of `instant` in `timeZone`, as 'YYYY-MM-DD'. */
export function localDate(instant: Date, timeZone: string = DEFAULT_TIME_ZONE): string {
  if (Number.isNaN(instant.getTime())) throw new RangeError('localDate needs a valid Date');
  let fmt = formatters.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    formatters.set(timeZone, fmt);
  }
  let year = '';
  let month = '';
  let day = '';
  for (const part of fmt.formatToParts(instant)) {
    if (part.type === 'year') year = part.value;
    else if (part.type === 'month') month = part.value;
    else if (part.type === 'day') day = part.value;
  }
  return `${year.padStart(4, '0')}-${month}-${day}`;
}
