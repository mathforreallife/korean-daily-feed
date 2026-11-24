// Adversarial edge cases for the review scheduler (PLAN §8), written against
// the exact wording of the module requirements.
import { describe, expect, it } from 'vitest';
import { addDays, daysBetween, isIsoDate, localDate } from './dates';
import * as reviewIndex from './index';
import {
  INTERVALS,
  MAX_BOX,
  applyAttempt,
  applyFlag,
  applyPlacement,
  dueQueue,
  isMastered,
  lessonAccuracy,
  newProgress,
  newWordTarget,
  type Flag,
  type NewWordTargetInput,
  type Progress,
  type Skill,
} from './scheduler';

const D1 = '2026-11-22';
const ts = (date: string, time = '10:00:00') => `${date}T${time}.000Z`;

function prog(over: Partial<Progress> = {}): Progress {
  return { ...newProgress(D1, ts(D1, '09:00:00')), ...over };
}
function ok(p: Progress, today: string, skill: Skill = 'reading', time?: string): Progress {
  return applyAttempt(p, { correct: true, skill, today, nowIso: ts(today, time) });
}
function bad(p: Progress, today: string, skill: Skill = 'reading', time?: string): Progress {
  return applyAttempt(p, { correct: false, skill, today, nowIso: ts(today, time) });
}
/** mastered_at must agree with isMastered() after every scheduler step. */
function consistent(p: Progress): boolean {
  return isMastered(p) === (p.mastered_at !== null);
}

describe('index re-exports', () => {
  it('exposes the whole public API', () => {
    for (const name of [
      'INTERVALS',
      'MAX_BOX',
      'applyAttempt',
      'applyFlag',
      'applyPlacement',
      'dueQueue',
      'isMastered',
      'lessonAccuracy',
      'newProgress',
      'newWordTarget',
      'addDays',
      'daysBetween',
      'localDate',
      'isIsoDate',
      'DEFAULT_TIME_ZONE',
    ]) {
      expect(reviewIndex, name).toHaveProperty(name);
    }
    expect(reviewIndex.DEFAULT_TIME_ZONE).toBe('Europe/Madrid');
  });
  it('MAX_BOX is the last box and INTERVALS has 7 entries', () => {
    expect(MAX_BOX).toBe(6);
    expect(INTERVALS).toHaveLength(7);
  });
});

describe('newProgress edge cases', () => {
  it('is not mastered and is due today (box 0, interval 0)', () => {
    const p = newProgress('2026-12-31', ts('2026-12-31', '23:59:59'));
    expect(isMastered(p)).toBe(false);
    expect(p.due_date).toBe('2026-12-31');
    expect(p.introduced_at).toBe(ts('2026-12-31', '23:59:59'));
  });
  it('returns independent arrays each call', () => {
    const a = newProgress(D1, ts(D1));
    const b = newProgress(D1, ts(D1));
    a.days_correct.push(D1);
    expect(b.days_correct).toEqual([]);
  });
});

describe('isMastered boundaries', () => {
  it('box 5 alone is not mastered', () => {
    expect(isMastered(prog({ box: 5 }))).toBe(false);
  });
  it('more days and skills than needed still counts', () => {
    expect(
      isMastered(
        prog({
          box: 1,
          days_correct: ['2026-11-01', '2026-11-02', '2026-11-03', '2026-11-04'],
          skills_correct: ['reading', 'speaking', 'grammar'],
        }),
      ),
    ).toBe(true);
  });
  it('distinct days are counted even when not consecutive', () => {
    expect(
      isMastered(prog({ box: 2, days_correct: ['2026-01-01', '2026-06-01', '2026-11-01'], skills_correct: ['listening', 'writing'] })),
    ).toBe(true);
  });
});

describe('applyAttempt: same-day behaviour', () => {
  it('ten correct answers in one lesson raise the box exactly once', () => {
    let p = prog({ box: 2, days_correct: ['2026-11-20'], skills_correct: ['reading'] });
    const skills: Skill[] = ['reading', 'listening', 'writing', 'speaking', 'grammar'];
    for (let i = 0; i < 10; i++) p = ok(p, D1, skills[i % 5], `10:${String(i).padStart(2, '0')}:00`);
    expect(p.box).toBe(3);
    expect(p.correct_count).toBe(10);
    expect(p.days_correct).toEqual(['2026-11-20', D1]);
    expect(p.skills_correct).toEqual(['reading', 'listening', 'writing', 'speaking', 'grammar']);
  });

  it('a second correct answer on the same day uses the recomputed due date', () => {
    // 3 distinct days but one skill → not mastered, due tomorrow.
    let p = prog({ box: 2, days_correct: ['2026-11-20', '2026-11-21'], skills_correct: ['reading'] });
    p = ok(p, D1, 'reading', '10:00:00');
    expect(p.box).toBe(3);
    expect(p.due_date).toBe('2026-11-23');
    // Second skill later the same day → mastered now, wait INTERVALS[3] = 4 days.
    p = ok(p, D1, 'speaking', '10:10:00');
    expect(p.box).toBe(3);
    expect(p.mastered_at).toBe(ts(D1, '10:10:00'));
    expect(p.due_date).toBe('2026-11-26');
  });

  it('several mistakes in a row keep box 1 and count each one', () => {
    let p = prog({ box: 5 });
    p = bad(p, D1);
    p = bad(p, D1);
    p = bad(p, addDays(D1, 1));
    expect(p.box).toBe(1);
    expect(p.wrong_count).toBe(3);
    expect(p.due_date).toBe(addDays(D1, 2));
  });

  it('a wrong answer on box 0 still goes to box 1 (not stays 0)', () => {
    const p = bad(prog(), D1);
    expect(p.box).toBe(1);
    expect(p.due_date).toBe(addDays(D1, 1));
  });

  it('a wrong answer does not change correct_count or introduced_at', () => {
    const p = bad(prog({ correct_count: 7 }), D1);
    expect(p.correct_count).toBe(7);
    expect(p.introduced_at).toBe(ts(D1, '09:00:00'));
  });

  it('a correct answer does not change wrong_count or introduced_at', () => {
    const p = ok(prog({ wrong_count: 4 }), D1);
    expect(p.wrong_count).toBe(4);
    expect(p.introduced_at).toBe(ts(D1, '09:00:00'));
  });
});

describe('applyAttempt: mastery and due dates', () => {
  it('a new word stays due every day until mastered (daily review)', () => {
    let p = newProgress(D1, ts(D1));
    let day = D1;
    for (let i = 0; i < 5; i++) {
      p = ok(p, day, 'reading'); // a single skill can never master below box 6
      expect(p.due_date).toBe(addDays(day, 1));
      expect(p.mastered_at).toBeNull();
      day = addDays(day, 1);
    }
    expect(p.box).toBe(5);
    p = ok(p, day, 'reading');
    expect(p.box).toBe(6);
    expect(p.mastered_at).toBe(ts(day));
    expect(p.due_date).toBe(addDays(day, 30));
  });

  it('fresh word mastered in 3 days with 2 skills: box 3, then +4 days', () => {
    let p = newProgress(D1, ts(D1));
    p = ok(p, D1, 'reading');
    p = ok(p, D1, 'speaking');
    p = ok(p, addDays(D1, 1), 'reading');
    expect(isMastered(p)).toBe(false);
    p = ok(p, addDays(D1, 2), 'listening');
    expect(p.box).toBe(3);
    expect(isMastered(p)).toBe(true);
    expect(p.due_date).toBe(addDays(D1, 2 + 4));
  });

  it('mastered items then follow INTERVALS[box] on each later correct day', () => {
    let p = prog({
      box: 3,
      days_correct: ['2026-11-01', '2026-11-02', '2026-11-03'],
      skills_correct: ['reading', 'speaking'],
      mastered_at: ts('2026-11-03'),
    });
    p = ok(p, D1);
    expect(p.box).toBe(4);
    expect(p.due_date).toBe(addDays(D1, 7));
    p = ok(p, addDays(D1, 7));
    expect(p.box).toBe(5);
    expect(p.due_date).toBe(addDays(D1, 7 + 14));
    p = ok(p, addDays(D1, 21));
    expect(p.box).toBe(6);
    expect(p.due_date).toBe(addDays(D1, 21 + 30));
    expect(p.mastered_at).toBe(ts('2026-11-03'));
  });

  it('wrong after mastered, then re-mastered: mastered_at is the new time', () => {
    let p = prog({ box: 6, mastered_at: ts('2026-01-01') });
    p = bad(p, D1);
    expect(p.mastered_at).toBeNull();
    expect(isMastered(p)).toBe(false);
    p = ok(p, addDays(D1, 1), 'reading'); // box 2
    p = ok(p, addDays(D1, 2), 'speaking'); // box 3
    expect(isMastered(p)).toBe(false);
    p = ok(p, addDays(D1, 3), 'reading'); // box 4, 3 days, 2 skills
    expect(p.box).toBe(4);
    expect(p.mastered_at).toBe(ts(addDays(D1, 3)));
    expect(p.due_date).toBe(addDays(D1, 3 + 7));
  });

  it('a mistake erases the streak, so old days and skills do not count toward mastery', () => {
    let p = ok(prog(), '2026-11-18', 'reading');
    p = ok(p, '2026-11-19', 'speaking');
    p = bad(p, '2026-11-20');
    p = ok(p, '2026-11-21', 'reading');
    expect(isMastered(p)).toBe(false);
    expect(p.days_correct).toEqual(['2026-11-21']);
    expect(p.skills_correct).toEqual(['reading']);
  });

  it('crosses month and year ends when scheduling', () => {
    expect(bad(prog(), '2026-12-31').due_date).toBe('2027-01-01');
    expect(ok(prog(), '2026-11-30').due_date).toBe('2026-12-01');
    const m = ok(prog({ box: 5, mastered_at: ts('2026-11-01') }), '2026-12-15');
    expect(m.due_date).toBe('2027-01-14');
    expect(ok(prog(), '2028-02-28').due_date).toBe('2028-02-29');
  });

  it('crosses the Madrid DST changes without losing or gaining a day', () => {
    expect(ok(prog(), '2026-03-28').due_date).toBe('2026-03-29');
    expect(ok(prog(), '2026-10-24').due_date).toBe('2026-10-25');
    const m = ok(prog({ box: 5, mastered_at: ts('2026-01-01') }), '2026-03-20');
    expect(m.due_date).toBe('2026-04-19');
  });

  it('every attempt sequence keeps mastered_at consistent with isMastered()', () => {
    const skills: Skill[] = ['reading', 'speaking', 'listening'];
    let p = newProgress(D1, ts(D1));
    let seed = 7;
    const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    let day = D1;
    for (let i = 0; i < 300; i++) {
      if (rand() < 0.4) day = addDays(day, 1);
      const r = rand();
      if (r < 0.75) p = ok(p, day, skills[i % 3]);
      else if (r < 0.9) p = bad(p, day);
      else {
        const flags: Flag[] = ['too_easy', 'practise_more', 'challenging', 'not_needed'];
        p = applyFlag(p, flags[i % 4] ?? 'too_easy', day, ts(day));
      }
      expect(consistent(p), `step ${i}`).toBe(true);
      expect(p.box).toBeGreaterThanOrEqual(0);
      expect(p.box).toBeLessThanOrEqual(6);
      expect(daysBetween(day, p.due_date)).toBeGreaterThanOrEqual(0);
      expect(new Set(p.days_correct).size).toBe(p.days_correct.length);
      expect(new Set(p.skills_correct).size).toBe(p.skills_correct.length);
    }
  });
});

describe('applyFlag edge cases', () => {
  it('known on a fresh word makes it mastered with an empty history', () => {
    const p = applyFlag(newProgress(D1, ts(D1)), 'known', D1, ts(D1, '10:01:00'));
    expect(p.box).toBe(6);
    expect(isMastered(p)).toBe(true);
    expect(p.mastered_at).toBe(ts(D1, '10:01:00'));
    expect(p.due_date).toBe('2026-12-22');
  });
  it('known crosses the year end (+30)', () => {
    expect(applyFlag(prog(), 'known', '2026-12-15', ts('2026-12-15')).due_date).toBe('2027-01-14');
  });
  it('too_easy from box 0 → box 2, not mastered, due tomorrow', () => {
    const p = applyFlag(prog(), 'too_easy', D1, ts(D1));
    expect(p.box).toBe(2);
    expect(p.due_date).toBe(addDays(D1, 1));
    expect(p.mastered_at).toBeNull();
  });
  it('too_easy from box 4 reaches 6 → mastered, +30', () => {
    const p = applyFlag(prog({ box: 4 }), 'too_easy', D1, ts(D1));
    expect(p.box).toBe(6);
    expect(p.due_date).toBe(addDays(D1, 30));
    expect(p.mastered_at).toBe(ts(D1));
  });
  it('too_easy on box 6 stays 6', () => {
    expect(applyFlag(prog({ box: 6, mastered_at: ts(D1) }), 'too_easy', D1, ts(D1)).box).toBe(6);
  });
  it('too_easy on a not-yet-mastered item that becomes mastered via days/skills uses the new box', () => {
    const p = applyFlag(
      prog({ box: 1, days_correct: ['2026-11-01', '2026-11-02', '2026-11-03'], skills_correct: ['reading', 'speaking'] }),
      'too_easy',
      D1,
      ts(D1),
    );
    expect(p.box).toBe(3);
    expect(p.due_date).toBe(addDays(D1, 4));
    expect(p.mastered_at).toBe(ts(D1));
  });
  it('flags do not count as attempts', () => {
    for (const f of ['known', 'too_easy', 'practise_more', 'challenging', 'not_needed'] as const) {
      const p = applyFlag(prog({ correct_count: 2, wrong_count: 1 }), f, D1, ts(D1));
      expect(p.correct_count).toBe(2);
      expect(p.wrong_count).toBe(1);
      expect(p.flag).toBe(f);
      expect(p.flag_at).toBe(ts(D1));
    }
  });
  it('practise_more on a fresh box-0 item moves it UP to box 1 and keeps it due today', () => {
    const p = applyFlag(prog(), 'practise_more', D1, ts(D1));
    expect(p.box).toBe(1);
    expect(p.due_date).toBe(D1);
  });
  it('practise_more pulls a far-future due date back to today', () => {
    const p = applyFlag(prog({ box: 6, due_date: '2027-03-01', mastered_at: ts(D1) }), 'practise_more', D1, ts(D1));
    expect(p.due_date).toBe(D1);
    expect(dueQueue([{ key: 'x', p }], D1, 5)).toHaveLength(1);
  });
  it('known after practise_more replaces the flag and masters it again', () => {
    let p = applyFlag(prog({ box: 3 }), 'practise_more', D1, ts(D1, '10:00:00'));
    p = applyFlag(p, 'known', D1, ts(D1, '10:01:00'));
    expect(p.flag).toBe('known');
    expect(p.box).toBe(6);
    expect(p.mastered_at).toBe(ts(D1, '10:01:00'));
  });
  it('does not mutate its input for any flag', () => {
    const p = prog({ box: 3, days_correct: ['2026-11-01'], skills_correct: ['reading'] });
    const copy = structuredClone(p);
    for (const f of ['known', 'too_easy', 'practise_more', 'challenging', 'not_needed'] as const) applyFlag(p, f, D1, ts(D1));
    applyPlacement(p, true, D1, ts(D1));
    applyPlacement(p, false, D1, ts(D1));
    expect(p).toEqual(copy);
  });
});

describe('flags survive attempts (except practise_more clearing)', () => {
  it('known stays after a correct and a wrong answer', () => {
    let p = applyFlag(prog(), 'known', D1, ts(D1));
    p = ok(p, addDays(D1, 1));
    p = bad(p, addDays(D1, 2));
    expect(p.flag).toBe('known');
    expect(p.flag_at).toBe(ts(D1));
  });
  it('too_easy stays after many correct days', () => {
    let p = applyFlag(prog(), 'too_easy', D1, ts(D1));
    for (let i = 1; i <= 5; i++) p = ok(p, addDays(D1, i), i % 2 ? 'reading' : 'speaking');
    expect(p.flag).toBe('too_easy');
  });
  it('practise_more is not cleared by wrong answers, however many days', () => {
    let p = applyFlag(prog(), 'practise_more', D1, ts(D1));
    for (let i = 0; i < 4; i++) p = bad(p, addDays(D1, i));
    expect(p.flag).toBe('practise_more');
  });
  it('practise_more is cleared exactly on the second distinct correct day', () => {
    let p = applyFlag(prog({ box: 4 }), 'practise_more', D1, ts(D1, '09:00:00'));
    p = ok(p, D1, 'reading', '09:05:00'); // same day as the flag, after it
    expect(p.flag).toBe('practise_more');
    p = ok(p, addDays(D1, 3), 'reading'); // need not be consecutive
    expect(p.flag).toBeNull();
    expect(p.flag_at).toBe(ts(D1, '09:00:00'));
    // A cleared item behaves normally afterwards.
    p = ok(p, addDays(D1, 4), 'reading');
    expect(p.flag).toBeNull();
  });
  it('a correct answer earlier on the flag day (before the flag) does not count', () => {
    let p = ok(prog(), D1, 'reading', '08:00:00');
    p = applyFlag(p, 'practise_more', D1, ts(D1, '09:00:00'));
    p = ok(p, addDays(D1, 1));
    expect(p.flag).toBe('practise_more');
    p = ok(p, addDays(D1, 2));
    expect(p.flag).toBeNull();
  });
  it('re-flagging practise_more restarts the count', () => {
    let p = applyFlag(prog(), 'practise_more', D1, ts(D1));
    p = ok(p, D1);
    p = applyFlag(p, 'practise_more', addDays(D1, 1), ts(addDays(D1, 1)));
    p = ok(p, addDays(D1, 1));
    expect(p.flag).toBe('practise_more');
  });
});

describe('applyPlacement edge cases', () => {
  it('correct placement on a box-6 / mastered item does not leave mastered_at stale', () => {
    const p = applyPlacement(prog({ box: 6, mastered_at: ts('2026-01-01') }), true, D1, ts(D1));
    expect(p.box).toBe(4);
    expect(consistent(p)).toBe(true);
  });
  it('wrong placement un-masters and counts the mistake', () => {
    const p = applyPlacement(prog({ box: 6, mastered_at: ts('2026-01-01'), correct_count: 3 }), false, D1, ts(D1));
    expect(p.box).toBe(1);
    expect(p.mastered_at).toBeNull();
    expect(p.correct_count).toBe(3);
    expect(p.wrong_count).toBe(1);
    expect(p.last_seen).toBe(ts(D1));
  });
  it('correct placement then later correct days can reach mastery', () => {
    let p = applyPlacement(newProgress(D1, ts(D1)), true, D1, ts(D1));
    expect(p.box).toBe(4);
    p = ok(p, addDays(D1, 7), 'reading'); // box 5, 2 days
    expect(p.box).toBe(5);
    expect(p.due_date).toBe(addDays(D1, 8));
    p = ok(p, addDays(D1, 8), 'speaking'); // box 6
    expect(p.box).toBe(6);
    expect(p.due_date).toBe(addDays(D1, 8 + 30));
    expect(consistent(p)).toBe(true);
  });
  it('correct placement keeps an existing flag', () => {
    const p = applyPlacement(prog({ flag: 'too_easy', flag_at: ts(D1) }), true, D1, ts(D1));
    expect(p.flag).toBe('too_easy');
  });
  it('dates cross the leap day', () => {
    expect(applyPlacement(prog(), true, '2028-02-25', ts('2028-02-25')).due_date).toBe('2028-03-03');
    expect(applyPlacement(prog(), false, '2028-02-28', ts('2028-02-28')).due_date).toBe('2028-02-29');
  });
});

describe('dueQueue edge cases', () => {
  const item = (key: string, over: Partial<Progress>) => ({ key, p: prog(over) });

  it('is empty for no items', () => {
    expect(dueQueue([], D1, 10)).toEqual([]);
  });
  it('includes an item due exactly today and excludes one due tomorrow', () => {
    const r = dueQueue([item('a', { due_date: D1 }), item('b', { due_date: addDays(D1, 1) })], D1, 10);
    expect(r.map((i) => i.key)).toEqual(['a']);
  });
  it('drops known items even if they are badly overdue and in box 1', () => {
    const r = dueQueue([item('k', { due_date: '2025-01-01', box: 1, flag: 'known', flag_at: ts('2025-01-01') })], D1, 10);
    expect(r).toEqual([]);
  });
  it('does not include practise_more items that are not yet due', () => {
    const r = dueQueue([item('pm', { due_date: addDays(D1, 1), flag: 'practise_more', flag_at: ts(D1) })], D1, 10);
    expect(r).toEqual([]);
  });
  it('practise_more beats an item that is far more overdue and in a lower box', () => {
    const r = dueQueue(
      [
        item('old', { due_date: '2025-01-01', box: 0 }),
        item('pm', { due_date: D1, box: 1, flag: 'practise_more', flag_at: ts('2026-01-01') }),
      ],
      D1,
      1,
    );
    expect(r.map((i) => i.key)).toEqual(['pm']);
  });
  it('practise_more items with the same flag time fall back to overdue then box', () => {
    const at = ts('2026-11-20');
    const r = dueQueue(
      [
        item('pm-today-b0', { due_date: D1, box: 0, flag: 'practise_more', flag_at: at }),
        item('pm-old-b2', { due_date: '2026-11-19', box: 2, flag: 'practise_more', flag_at: at }),
        item('pm-old-b1', { due_date: '2026-11-19', box: 1, flag: 'practise_more', flag_at: at }),
      ],
      D1,
      10,
    );
    expect(r.map((i) => i.key)).toEqual(['pm-old-b1', 'pm-old-b2', 'pm-today-b0']);
  });
  it('a practise_more item with no flag_at goes after those with one', () => {
    const r = dueQueue(
      [
        item('pm-null', { due_date: D1, flag: 'practise_more', flag_at: null }),
        item('pm-set', { due_date: D1, flag: 'practise_more', flag_at: ts(D1) }),
      ],
      D1,
      10,
    );
    expect(r.map((i) => i.key)).toEqual(['pm-set', 'pm-null']);
  });
  it('orders practise_more by the actual instant, whatever the timestamp format', () => {
    // Supabase returns timestamptz as e.g. "2026-11-22 10:30:00+01" or "+00:00";
    // the app writes toISOString() ("...Z"). 10:30+01:00 is 09:30Z, i.e. OLDER.
    const r = dueQueue(
      [
        item('older-offset', { due_date: D1, flag: 'practise_more', flag_at: '2026-11-22T10:30:00+01:00' }),
        item('newer-z', { due_date: D1, flag: 'practise_more', flag_at: '2026-11-22T10:00:00.000Z' }),
        item('newest-pg', { due_date: D1, flag: 'practise_more', flag_at: '2026-11-22 10:00:01+00' }),
      ],
      D1,
      10,
    );
    expect(r.map((i) => i.key)).toEqual(['newest-pg', 'newer-z', 'older-offset']);
  });
  it('handles microseconds, "+0100" offsets and unreadable flag_at values', () => {
    const r = dueQueue(
      [
        item('junk', { due_date: D1, flag: 'practise_more', flag_at: 'not a time' }),
        item('micro', { due_date: D1, flag: 'practise_more', flag_at: '2026-11-22T10:00:00.123456+00:00' }),
        item('plus0100', { due_date: D1, flag: 'practise_more', flag_at: '2026-11-22T11:00:00.2+0100' }), // 10:00:00.2Z
      ],
      D1,
      10,
    );
    expect(r.map((i) => i.key)).toEqual(['plus0100', 'micro', 'junk']);
  });
  it('fractional seconds compare by time, not by text', () => {
    const r = dueQueue(
      [
        item('a', { due_date: D1, flag: 'practise_more', flag_at: '2026-11-22T10:00:00Z' }),
        item('b', { due_date: D1, flag: 'practise_more', flag_at: '2026-11-22T10:00:00.5Z' }),
      ],
      D1,
      10,
    );
    expect(r.map((i) => i.key)).toEqual(['b', 'a']);
  });
  it('flags other than practise_more get no priority', () => {
    const r = dueQueue(
      [
        item('easy', { due_date: D1, box: 3, flag: 'too_easy', flag_at: ts(D1) }),
        item('plain', { due_date: D1, box: 2 }),
      ],
      D1,
      10,
    );
    expect(r.map((i) => i.key)).toEqual(['plain', 'easy']);
  });
  it('limit: negative, fractional, larger than the list', () => {
    const items = [item('a', { due_date: D1 }), item('b', { due_date: D1 }), item('c', { due_date: D1 })];
    expect(dueQueue(items, D1, -3)).toEqual([]);
    expect(dueQueue(items, D1, 1.9).map((i) => i.key)).toEqual(['a']);
    expect(dueQueue(items, D1, 100)).toHaveLength(3);
    expect(dueQueue(items, D1, Number.POSITIVE_INFINITY)).toHaveLength(3);
  });
  it('keeps extra fields of the caller’s item type', () => {
    const items = [{ key: 'w1', p: prog({ due_date: D1 }), word: '사과' }];
    const r = dueQueue(items, D1, 5);
    expect(r[0]?.word).toBe('사과');
    expect(r[0]).toBe(items[0]);
  });
  it('is deterministic whatever the input order', () => {
    const items = [
      item('d', { due_date: '2026-11-20', box: 2 }),
      item('a', { due_date: D1, box: 1 }),
      item('c', { due_date: '2026-11-20', box: 2 }),
      item('b', { due_date: D1, box: 0, flag: 'practise_more', flag_at: ts(D1) }),
    ];
    const expected = ['b', 'c', 'd', 'a'];
    expect(dueQueue(items, D1, 10).map((i) => i.key)).toEqual(expected);
    expect(dueQueue([...items].reverse(), D1, 10).map((i) => i.key)).toEqual(expected);
  });
});

describe('newWordTarget boundaries', () => {
  const base: NewWordTargetInput = { lastLessonDone: true, lastAccuracy: 0.8, dueCount: 25, override: null };
  const cases: [string, Partial<NewWordTargetInput>, number][] = [
    ['0% accuracy, small queue → 1', { lastAccuracy: 0, dueCount: 0 }, 1],
    ['0% accuracy, 41 due → 0', { lastAccuracy: 0, dueCount: 41 }, 0],
    ['69.99% and 41 due → 0', { lastAccuracy: 0.6999, dueCount: 41 }, 0],
    ['70% and 41 due → 1 (only the queue is a problem)', { lastAccuracy: 0.7, dueCount: 41 }, 1],
    ['69% and exactly 40 due → 1', { lastAccuracy: 0.69, dueCount: 40 }, 1],
    ['100% and 0 due → 3', { lastAccuracy: 1, dueCount: 0 }, 3],
    ['90.01% and 19 due → 3', { lastAccuracy: 0.9001, dueCount: 19 }, 3],
    ['100% and 30 due → 2', { lastAccuracy: 1, dueCount: 30 }, 2],
    ['100% and 40 due → 2', { lastAccuracy: 1, dueCount: 40 }, 2],
    ['100% and 1000 due → 1', { lastAccuracy: 1, dueCount: 1000 }, 1],
    ['unknown accuracy, 41 due → 1', { lastAccuracy: null, dueCount: 41 }, 1],
    ['unknown accuracy, 0 due → 2 (never 3 without evidence)', { lastAccuracy: null, dueCount: 0 }, 2],
    ['7/10 from lessonAccuracy is exactly 70% → 2', { lastAccuracy: 7 / 10, dueCount: 10 }, 2],
    ['9/10 from lessonAccuracy is exactly 90% → 2', { lastAccuracy: 9 / 10, dueCount: 10 }, 2],
    ['first day with low accuracy data still → 3', { lastLessonDone: null, lastAccuracy: 0.1, dueCount: 100 }, 3],
    ['catch-up even with perfect accuracy → 0', { lastLessonDone: false, lastAccuracy: 1, dueCount: 0 }, 0],
    ['override 0 replaces a 3', { lastAccuracy: 1, dueCount: 0, override: 0 }, 0],
    ['override 5 on a struggling day', { lastAccuracy: 0.1, dueCount: 100, override: 5 }, 5],
    ['override 2.4 rounds to 2', { override: 2.4 }, 2],
    ['override 2.5 rounds to 3', { override: 2.5 }, 3],
    ['override -0.4 → 0', { override: -0.4 }, 0],
    ['override NaN is ignored', { override: Number.NaN }, 2],
    ['catch-up ignores override 5', { lastLessonDone: false, override: 5 }, 0],
  ];
  it.each(cases)('%s', (_name, over, expected) => {
    expect(newWordTarget({ ...base, ...over })).toBe(expected);
  });
  it('always returns a whole number between 0 and 5', () => {
    for (const lastLessonDone of [null, true, false]) {
      for (const lastAccuracy of [null, 0, 0.5, 0.7, 0.8, 0.9, 0.95, 1]) {
        for (const dueCount of [0, 19, 20, 40, 41, 500]) {
          for (const override of [null, -1, 0, 1, 3, 5, 6]) {
            const n = newWordTarget({ lastLessonDone, lastAccuracy, dueCount, override });
            expect(Number.isInteger(n)).toBe(true);
            expect(n).toBeGreaterThanOrEqual(0);
            expect(n).toBeLessThanOrEqual(5);
            expect(Object.is(n, -0)).toBe(false);
            if (override === null && lastLessonDone !== null) expect(n).toBeLessThanOrEqual(3);
            if (lastLessonDone === false) expect(n).toBe(0);
          }
        }
      }
    }
  });
});

describe('lessonAccuracy edge cases', () => {
  it('feeds newWordTarget exactly at the thresholds', () => {
    const attempts = (right: number, total: number) =>
      Array.from({ length: total }, (_, i) => ({ correct: i < right }));
    expect(lessonAccuracy(attempts(7, 10))).toBe(0.7);
    expect(lessonAccuracy(attempts(21, 30))).toBe(0.7);
    expect(lessonAccuracy(attempts(9, 10))).toBe(0.9);
    expect(lessonAccuracy(attempts(27, 30))).toBe(0.9);
  });
  it('ignores extra fields on attempts', () => {
    expect(lessonAccuracy([{ correct: true, skill: 'reading' } as { correct: boolean }, { correct: false }])).toBe(0.5);
  });
});

describe('dates edge cases', () => {
  it('rejects non-ISO and impossible forms', () => {
    for (const s of ['2026-11-22 ', ' 2026-11-22', '2026-11-22\n', '2026/11/22', '20261122', '2026-11-31', '2026-00-10', '2026-11-00', '2100-02-29', '２０２６-11-22']) {
      expect(isIsoDate(s), JSON.stringify(s)).toBe(false);
    }
    expect(isIsoDate('2000-02-29')).toBe(true);
  });
  it('daysBetween and addDays throw on bad dates', () => {
    expect(() => daysBetween('2026-11-22', 'tomorrow')).toThrow(RangeError);
    expect(() => addDays('', 1)).toThrow(RangeError);
    expect(() => addDays(D1, Number.NaN)).toThrow(RangeError);
    expect(() => addDays(D1, Number.POSITIVE_INFINITY)).toThrow(RangeError);
  });
  it('addDays across every 2026 day round-trips through daysBetween', () => {
    let d = '2026-01-01';
    for (let i = 0; i < 366; i++) {
      const next = addDays(d, 1);
      expect(daysBetween(d, next)).toBe(1);
      expect(isIsoDate(next)).toBe(true);
      d = next;
    }
    expect(d).toBe('2027-01-02');
  });
  it('-0 days is the same date', () => {
    expect(addDays(D1, -0)).toBe(D1);
  });
  it('localDate does not depend on the machine time zone', () => {
    // The same instant always gives the Madrid day, in summer and winter.
    expect(localDate(new Date(Date.UTC(2026, 6, 15, 22, 30)))).toBe('2026-07-16');
    expect(localDate(new Date(Date.UTC(2026, 0, 15, 22, 30)))).toBe('2026-01-15');
  });
  it('localDate gives zero-padded parts', () => {
    expect(localDate(new Date('2026-01-05T12:00:00Z'))).toBe('2026-01-05');
    expect(isIsoDate(localDate(new Date('2026-01-05T12:00:00Z')))).toBe(true);
  });
  it('localDate throws on an unknown time zone', () => {
    expect(() => localDate(new Date(), 'Mars/Olympus')).toThrow(RangeError);
  });
});
