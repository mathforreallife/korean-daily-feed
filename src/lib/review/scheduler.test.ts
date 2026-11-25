import { describe, expect, it } from 'vitest';
import { addDays } from './dates';
import {
  INTERVALS,
  applyAttempt,
  applyFlag,
  applyPlacement,
  dueQueue,
  isMastered,
  lessonAccuracy,
  newProgress,
  newWordTarget,
  restoreProgress,
  type NewWordTargetInput,
  type Progress,
  type Skill,
} from './scheduler';

const D1 = '2026-11-22';
const ts = (date: string, time = '10:00:00') => `${date}T${time}.000Z`;

function prog(over: Partial<Progress> = {}): Progress {
  return { ...newProgress(D1, ts(D1, '09:00:00')), ...over };
}

function correct(p: Progress, today: string, skill: Skill = 'reading', time?: string): Progress {
  return applyAttempt(p, { correct: true, skill, today, nowIso: ts(today, time) });
}

function wrong(p: Progress, today: string, skill: Skill = 'reading'): Progress {
  return applyAttempt(p, { correct: false, skill, today, nowIso: ts(today) });
}

describe('INTERVALS', () => {
  it('has one interval per box 0..6', () => {
    expect(INTERVALS).toEqual([0, 1, 2, 4, 7, 14, 30]);
  });
});

describe('newProgress', () => {
  it('starts in box 0, due today, introduced now', () => {
    const p = newProgress(D1, ts(D1));
    expect(p).toEqual({
      box: 0,
      due_date: D1,
      correct_count: 0,
      wrong_count: 0,
      days_correct: [],
      skills_correct: [],
      introduced_at: ts(D1),
      mastered_at: null,
      last_seen: null,
      flag: null,
      flag_at: null,
    });
  });
});

describe('isMastered', () => {
  it('is true in box 6 regardless of history', () => {
    expect(isMastered(prog({ box: 6 }))).toBe(true);
  });
  it('is true with 3 distinct days and 2 distinct skills', () => {
    expect(
      isMastered(prog({ box: 3, days_correct: [D1, addDays(D1, 1), addDays(D1, 2)], skills_correct: ['reading', 'speaking'] })),
    ).toBe(true);
  });
  it('needs both conditions', () => {
    expect(isMastered(prog({ box: 3, days_correct: [D1, addDays(D1, 1)], skills_correct: ['reading', 'speaking'] }))).toBe(false);
    expect(
      isMastered(prog({ box: 3, days_correct: [D1, addDays(D1, 1), addDays(D1, 2)], skills_correct: ['reading'] })),
    ).toBe(false);
  });
  it('counts distinct values only', () => {
    expect(isMastered(prog({ box: 3, days_correct: [D1, D1, D1], skills_correct: ['reading', 'speaking'] }))).toBe(false);
    expect(
      isMastered(prog({ box: 3, days_correct: [D1, addDays(D1, 1), addDays(D1, 2)], skills_correct: ['reading', 'reading'] })),
    ).toBe(false);
  });
});

describe('applyAttempt: wrong', () => {
  it('sends the item to box 1, due tomorrow, and clears the streak', () => {
    const p = prog({ box: 4, correct_count: 5, days_correct: [D1], skills_correct: ['reading'] });
    const next = wrong(p, '2026-11-30');
    expect(next.box).toBe(1);
    expect(next.wrong_count).toBe(1);
    expect(next.correct_count).toBe(5);
    expect(next.due_date).toBe('2026-12-01');
    expect(next.days_correct).toEqual([]);
    expect(next.skills_correct).toEqual([]);
    expect(next.mastered_at).toBeNull();
    expect(next.last_seen).toBe(ts('2026-11-30'));
  });
  it('un-masters a mastered item, which then needs a fresh streak', () => {
    let p = prog({ box: 6, mastered_at: ts(D1) });
    p = wrong(p, '2026-12-31');
    expect(p.box).toBe(1);
    expect(p.due_date).toBe('2027-01-01');
    expect(p.mastered_at).toBeNull();
    expect(isMastered(p)).toBe(false);

    p = correct(p, '2027-01-01', 'reading');
    expect(p.box).toBe(2);
    expect(p.due_date).toBe('2027-01-02'); // still daily: not mastered
    expect(p.mastered_at).toBeNull();
  });
  it('does not mutate its input', () => {
    const p = prog({ days_correct: [D1], skills_correct: ['reading'] });
    const copy = structuredClone(p);
    wrong(p, D1);
    correct(p, addDays(D1, 1), 'speaking');
    expect(p).toEqual(copy);
  });
});

describe('applyAttempt: correct', () => {
  it('counts the answer, records day and skill, raises the box, keeps it daily', () => {
    const next = correct(prog(), D1, 'listening');
    expect(next.correct_count).toBe(1);
    expect(next.box).toBe(1);
    expect(next.days_correct).toEqual([D1]);
    expect(next.skills_correct).toEqual(['listening']);
    expect(next.due_date).toBe(addDays(D1, 1));
    expect(next.last_seen).toBe(ts(D1));
    expect(next.mastered_at).toBeNull();
  });

  it('raises the box only once per day, however many correct answers', () => {
    let p = prog();
    p = correct(p, D1, 'reading', '10:00:00');
    p = correct(p, D1, 'listening', '10:02:00');
    p = correct(p, D1, 'speaking', '10:05:00');
    expect(p.box).toBe(1);
    expect(p.correct_count).toBe(3);
    expect(p.days_correct).toEqual([D1]);
    expect(p.skills_correct).toEqual(['reading', 'listening', 'speaking']);
    expect(p.due_date).toBe(addDays(D1, 1));
    expect(p.last_seen).toBe(ts(D1, '10:05:00'));
  });

  it('keeps skills distinct', () => {
    let p = correct(prog(), D1, 'reading');
    p = correct(p, addDays(D1, 1), 'reading');
    expect(p.skills_correct).toEqual(['reading']);
  });

  it('caps the box at 6', () => {
    const p = correct(prog({ box: 6, mastered_at: ts(D1) }), D1);
    expect(p.box).toBe(6);
    expect(p.due_date).toBe(addDays(D1, 30));
  });

  it('a mistake then a correct answer on the same day still raises the box once', () => {
    let p = correct(prog(), D1); // box 1
    p = wrong(p, D1); // box 1, streak cleared
    p = correct(p, D1); // first correct since the mistake
    expect(p.box).toBe(2);
    p = correct(p, D1);
    expect(p.box).toBe(2);
  });

  it('masters via 3 days in 2 skills, then waits INTERVALS[box]', () => {
    const d2 = addDays(D1, 1);
    const d3 = addDays(D1, 2);
    let p = correct(prog(), D1, 'reading'); // box 1
    p = correct(p, d2, 'reading'); // box 2
    expect(isMastered(p)).toBe(false);
    expect(p.due_date).toBe(addDays(d2, 1));
    p = correct(p, d3, 'reading'); // 3 days but 1 skill
    expect(p.box).toBe(3);
    expect(isMastered(p)).toBe(false);
    expect(p.due_date).toBe(addDays(d3, 1));
    p = correct(p, d3, 'speaking', '10:30:00'); // second skill, same day: box stays 3
    expect(p.box).toBe(3);
    expect(isMastered(p)).toBe(true);
    expect(p.mastered_at).toBe(ts(d3, '10:30:00'));
    expect(p.due_date).toBe(addDays(d3, INTERVALS[3] ?? 0)); // +4 days
  });

  it('keeps the first mastered_at timestamp', () => {
    const first = ts(D1, '08:00:00');
    const p = correct(prog({ box: 5, mastered_at: first, days_correct: ['2026-11-01', '2026-11-05', '2026-11-10'], skills_correct: ['reading', 'speaking'] }), D1);
    expect(p.box).toBe(6);
    expect(p.mastered_at).toBe(first);
    expect(p.due_date).toBe(addDays(D1, 30));
  });

  it('masters via box 6 even with a single skill', () => {
    let p = prog({ box: 5, days_correct: ['2026-11-20'], skills_correct: ['reading'] });
    p = correct(p, D1, 'reading');
    expect(p.box).toBe(6);
    expect(isMastered(p)).toBe(true);
    expect(p.mastered_at).toBe(ts(D1));
    expect(p.due_date).toBe(addDays(D1, 30));
  });

  it('does not clear known or too_easy flags', () => {
    const k = wrong(prog({ box: 6, flag: 'known', flag_at: ts(D1) }), D1);
    expect(k.flag).toBe('known');
    const e = correct(prog({ flag: 'too_easy', flag_at: ts(D1) }), D1);
    expect(e.flag).toBe('too_easy');
    expect(e.flag_at).toBe(ts(D1));
  });
});

describe('applyFlag', () => {
  it('known: box 6, mastered, due in 30 days', () => {
    const p = applyFlag(prog({ box: 2 }), 'known', D1, ts(D1));
    expect(p.box).toBe(6);
    expect(p.mastered_at).toBe(ts(D1));
    expect(p.due_date).toBe('2026-12-22');
    expect(p.flag).toBe('known');
    expect(p.flag_at).toBe(ts(D1));
    expect(isMastered(p)).toBe(true);
  });
  it('known keeps an existing mastered_at', () => {
    const p = applyFlag(prog({ box: 6, mastered_at: '2026-01-01T00:00:00.000Z' }), 'known', D1, ts(D1));
    expect(p.mastered_at).toBe('2026-01-01T00:00:00.000Z');
  });

  it('too_easy: up 2 boxes, still daily if not mastered', () => {
    const p = applyFlag(prog({ box: 1 }), 'too_easy', D1, ts(D1));
    expect(p.box).toBe(3);
    expect(p.due_date).toBe(addDays(D1, 1));
    expect(p.mastered_at).toBeNull();
    expect(p.flag).toBe('too_easy');
  });
  it('too_easy: caps at box 6 and then waits 30 days', () => {
    const p = applyFlag(prog({ box: 5 }), 'too_easy', D1, ts(D1));
    expect(p.box).toBe(6);
    expect(p.mastered_at).toBe(ts(D1));
    expect(p.due_date).toBe(addDays(D1, 30));
  });
  it('too_easy on a mastered item uses the new box interval', () => {
    const p = applyFlag(
      prog({ box: 2, days_correct: ['2026-11-01', '2026-11-02', '2026-11-03'], skills_correct: ['reading', 'speaking'], mastered_at: ts('2026-11-03') }),
      'too_easy',
      D1,
      ts(D1),
    );
    expect(p.box).toBe(4);
    expect(p.due_date).toBe(addDays(D1, 7));
    expect(p.mastered_at).toBe(ts('2026-11-03'));
  });

  it('practise_more: box 1, due today, not mastered', () => {
    const p = applyFlag(
      prog({ box: 6, mastered_at: ts('2026-11-01'), days_correct: ['2026-11-01', '2026-11-02', '2026-11-03'], skills_correct: ['reading', 'speaking'] }),
      'practise_more',
      D1,
      ts(D1),
    );
    expect(p.box).toBe(1);
    expect(p.due_date).toBe(D1);
    expect(p.mastered_at).toBeNull();
    expect(isMastered(p)).toBe(false);
    expect(p.days_correct).toEqual([]);
    expect(p.flag).toBe('practise_more');
    expect(p.flag_at).toBe(ts(D1));
  });

  it('a newer flag replaces the older one', () => {
    let p = applyFlag(prog(), 'too_easy', D1, ts(D1, '10:00:00'));
    p = applyFlag(p, 'practise_more', D1, ts(D1, '10:01:00'));
    expect(p.flag).toBe('practise_more');
    expect(p.flag_at).toBe(ts(D1, '10:01:00'));
  });
});

describe('practise_more clearing', () => {
  const flagged = () => applyFlag(prog({ box: 3 }), 'practise_more', D1, ts(D1, '09:30:00'));

  it('clears after correct answers on 2 different days after the flag', () => {
    let p = correct(flagged(), D1, 'reading', '10:00:00');
    p = correct(p, D1, 'speaking', '10:05:00');
    expect(p.flag).toBe('practise_more'); // two answers, one day
    p = correct(p, addDays(D1, 1), 'reading');
    expect(p.flag).toBeNull();
    expect(p.flag_at).toBe(ts(D1, '09:30:00')); // flag_at kept for the generator
  });

  it('stays while answers are wrong, and a mistake restarts the count', () => {
    let p = correct(flagged(), D1);
    p = wrong(p, addDays(D1, 1));
    expect(p.flag).toBe('practise_more');
    p = correct(p, addDays(D1, 2));
    expect(p.flag).toBe('practise_more');
    p = correct(p, addDays(D1, 3));
    expect(p.flag).toBeNull();
  });

  it('days with correct answers before the flag do not count', () => {
    let p = correct(prog(), '2026-11-20');
    p = correct(p, '2026-11-21');
    p = applyFlag(p, 'practise_more', D1, ts(D1));
    p = correct(p, D1);
    expect(p.flag).toBe('practise_more');
  });
});

describe('applyPlacement', () => {
  it('correct: box 4, one correct day, due in 7 days', () => {
    const p = applyPlacement(prog(), true, D1, ts(D1));
    expect(p.box).toBe(4);
    expect(p.days_correct).toEqual([D1]);
    expect(p.due_date).toBe('2026-11-29');
    expect(p.correct_count).toBe(1);
    expect(p.last_seen).toBe(ts(D1));
    expect(isMastered(p)).toBe(false);
    expect(p.mastered_at).toBeNull();
  });
  it('wrong: box 1, due tomorrow', () => {
    const p = applyPlacement(prog(), false, D1, ts(D1));
    expect(p.box).toBe(1);
    expect(p.due_date).toBe('2026-11-23');
    expect(p.wrong_count).toBe(1);
    expect(p.days_correct).toEqual([]);
  });
  it('crosses a year end', () => {
    expect(applyPlacement(prog(), true, '2026-12-28', ts('2026-12-28')).due_date).toBe('2027-01-04');
  });
});

describe('dueQueue', () => {
  const item = (key: string, over: Partial<Progress>) => ({ key, p: prog(over) });

  it('keeps only items due today or earlier and drops "known" items', () => {
    const items = [
      item('today', { due_date: D1 }),
      item('past', { due_date: '2026-11-20' }),
      item('future', { due_date: '2026-11-23' }),
      item('known', { due_date: '2026-11-01', flag: 'known', flag_at: ts('2026-10-01') }),
    ];
    expect(dueQueue(items, D1, 10).map((i) => i.key)).toEqual(['past', 'today']);
  });

  it('orders practise_more (newest flag first), then most overdue, then lower box', () => {
    const items = [
      item('box3-old', { due_date: '2026-11-10', box: 3 }),
      item('box1-today', { due_date: D1, box: 1 }),
      item('pm-older', { due_date: D1, box: 1, flag: 'practise_more', flag_at: ts('2026-11-20') }),
      item('box2-old', { due_date: '2026-11-10', box: 2 }),
      item('pm-newer', { due_date: D1, box: 1, flag: 'practise_more', flag_at: ts('2026-11-21') }),
      item('easy-mid', { due_date: '2026-11-15', box: 5, flag: 'too_easy', flag_at: ts('2026-11-01') }),
      item('box0-today', { due_date: D1, box: 0 }),
    ];
    expect(dueQueue(items, D1, 99).map((i) => i.key)).toEqual([
      'pm-newer',
      'pm-older',
      'box2-old',
      'box3-old',
      'easy-mid',
      'box0-today',
      'box1-today',
    ]);
  });

  it('compares due dates across month and year ends', () => {
    const items = [item('dec', { due_date: '2026-12-31' }), item('nov', { due_date: '2026-11-30' })];
    expect(dueQueue(items, '2027-01-01', 5).map((i) => i.key)).toEqual(['nov', 'dec']);
  });

  it('applies the limit after ordering and breaks ties by key', () => {
    const items = [item('c', { due_date: D1 }), item('a', { due_date: D1 }), item('b', { due_date: D1 })];
    expect(dueQueue(items, D1, 2).map((i) => i.key)).toEqual(['a', 'b']);
    expect(dueQueue(items, D1, 0)).toEqual([]);
  });

  it('does not reorder the input array', () => {
    const items = [item('b', { due_date: D1 }), item('a', { due_date: D1 })];
    dueQueue(items, D1, 5);
    expect(items.map((i) => i.key)).toEqual(['b', 'a']);
  });
});

describe('newWordTarget', () => {
  const base: NewWordTargetInput = { lastLessonDone: true, lastAccuracy: 0.8, dueCount: 25, override: null };
  const cases: [string, Partial<NewWordTargetInput>, number][] = [
    ['first day', { lastLessonDone: null, lastAccuracy: null, dueCount: 0 }, 3],
    ['first day ignores queue size', { lastLessonDone: null, lastAccuracy: null, dueCount: 99 }, 3],
    ['missed lesson → catch-up', { lastLessonDone: false, lastAccuracy: 1, dueCount: 0 }, 0],
    ['low accuracy and big queue', { lastAccuracy: 0.5, dueCount: 41 }, 0],
    ['low accuracy only', { lastAccuracy: 0.69, dueCount: 10 }, 1],
    ['big queue only', { lastAccuracy: 0.95, dueCount: 41 }, 1],
    ['exactly 70% is not low', { lastAccuracy: 0.7, dueCount: 25 }, 2],
    ['exactly 40 due is not big', { lastAccuracy: 0.8, dueCount: 40 }, 2],
    ['high accuracy and small queue', { lastAccuracy: 0.95, dueCount: 19 }, 3],
    ['high accuracy, 20 due → middle', { lastAccuracy: 0.95, dueCount: 20 }, 2],
    ['exactly 90% is not high', { lastAccuracy: 0.9, dueCount: 5 }, 2],
    ['middle case', { lastAccuracy: 0.8, dueCount: 25 }, 2],
    ['done but accuracy unknown → middle', { lastAccuracy: null, dueCount: 5 }, 2],
    ['override replaces result', { lastAccuracy: 0.5, dueCount: 50, override: 4 }, 4],
    ['override can lower', { lastAccuracy: 0.95, dueCount: 5, override: 1 }, 1],
    ['override on first day', { lastLessonDone: null, override: 5 }, 5],
    ['override is clamped to 5', { override: 9 }, 5],
    ['override is clamped to 0', { override: -2 }, 0],
    ['override cannot add words on a catch-up day', { lastLessonDone: false, override: 3 }, 0],
    ['override 0 on a catch-up day', { lastLessonDone: false, override: 0 }, 0],
  ];
  it.each(cases)('%s', (_name, over, expected) => {
    expect(newWordTarget({ ...base, ...over })).toBe(expected);
  });
});

describe('lessonAccuracy', () => {
  it('is null with no attempts', () => {
    expect(lessonAccuracy([])).toBeNull();
  });
  it('is the share of correct attempts', () => {
    expect(lessonAccuracy([{ correct: true }, { correct: false }, { correct: true }, { correct: true }])).toBe(0.75);
    expect(lessonAccuracy([{ correct: false }])).toBe(0);
    expect(lessonAccuracy([{ correct: true }])).toBe(1);
  });
});

describe('PLAN §16: challenging, not_needed and Help', () => {
  const helpedOk = (p: Progress, today: string, skill: Skill = 'reading') =>
    applyAttempt(p, { correct: true, skill, today, nowIso: ts(today), helped: true });
  const helpedBad = (p: Progress, today: string) =>
    applyAttempt(p, { correct: false, skill: 'reading', today, nowIso: ts(today), helped: true });

  it('challenging: box 1, due tomorrow (not today), not mastered, streak restarted', () => {
    const p = applyFlag(
      prog({ box: 6, due_date: '2027-02-01', mastered_at: ts(D1), days_correct: ['2026-11-01'], skills_correct: ['reading'] }),
      'challenging',
      D1,
      ts(D1),
    );
    expect(p).toMatchObject({
      box: 1,
      due_date: addDays(D1, 1),
      mastered_at: null,
      days_correct: [],
      skills_correct: [],
      flag: 'challenging',
      flag_at: ts(D1),
    });
    expect(dueQueue([{ key: 'x', p }], D1, 5)).toEqual([]);
    expect(dueQueue([{ key: 'x', p }], addDays(D1, 1), 5)).toHaveLength(1);
  });

  it('challenging is cleared after 2 distinct correct days without help, like practise_more', () => {
    let p = applyFlag(prog({ box: 3 }), 'challenging', D1, ts(D1));
    p = correct(p, addDays(D1, 1));
    expect(p.flag).toBe('challenging');
    p = helpedOk(p, addDays(D1, 2));
    expect(p.flag).toBe('challenging'); // a helped answer is not a correct day
    p = correct(p, addDays(D1, 3));
    expect(p.flag).toBeNull();
  });

  it('not_needed: box kept, due in a year, and never in the due queue', () => {
    const p = applyFlag(prog({ box: 3, due_date: D1 }), 'not_needed', D1, ts(D1));
    expect(p).toMatchObject({ box: 3, due_date: addDays(D1, 365), flag: 'not_needed', flag_at: ts(D1) });
    expect(dueQueue([{ key: 'x', p }], addDays(D1, 400), 5)).toEqual([]);
  });

  it('not_needed keeps mastered_at consistent', () => {
    const m = applyFlag(prog({ box: 6, mastered_at: ts(D1) }), 'not_needed', D1, ts(D1));
    expect(m.mastered_at).toBe(ts(D1));
    const n = applyFlag(prog({ box: 2 }), 'not_needed', D1, ts(D1));
    expect(n.mastered_at).toBeNull();
  });

  it('correct with help: correct_count +1, but no box rise, no correct day or skill, due tomorrow', () => {
    const before = prog({ box: 3, due_date: D1, days_correct: ['2026-11-20'], skills_correct: ['reading'] });
    const p = helpedOk(before, D1, 'speaking');
    expect(p).toMatchObject({
      box: 3,
      correct_count: 1,
      wrong_count: 0,
      days_correct: ['2026-11-20'],
      skills_correct: ['reading'],
      due_date: addDays(D1, 1),
      last_seen: ts(D1),
    });
  });

  it('correct with help on a mastered item still brings it back tomorrow', () => {
    const p = helpedOk(prog({ box: 6, mastered_at: ts(D1), due_date: D1 }), D1);
    expect(p.box).toBe(6);
    expect(p.due_date).toBe(addDays(D1, 1));
  });

  it('a later unhelped correct answer the same day still raises the box', () => {
    let p = helpedOk(prog({ box: 2 }), D1);
    p = correct(p, D1);
    expect(p.box).toBe(3);
    expect(p.days_correct).toEqual([D1]);
  });

  it('wrong with help is the same as wrong', () => {
    const start = prog({ box: 4, days_correct: ['2026-11-20'], skills_correct: ['reading'], mastered_at: null });
    expect(helpedBad(start, D1)).toEqual(wrong(start, D1));
  });

  it('dueQueue: practise_more, then challenging (newest flag first), then overdue', () => {
    const item = (key: string, over: Partial<Progress>) => ({ key, p: prog(over) });
    const items = [
      item('overdue', { due_date: '2026-11-01', box: 0 }),
      item('ch-old', { due_date: D1, flag: 'challenging', flag_at: ts('2026-11-19') }),
      item('pm', { due_date: D1, flag: 'practise_more', flag_at: ts('2026-11-01') }),
      item('ch-new', { due_date: D1, flag: 'challenging', flag_at: ts('2026-11-21') }),
      item('nn', { due_date: '2026-10-01', flag: 'not_needed', flag_at: ts('2026-10-01') }),
    ];
    expect(dueQueue(items, D1, 10).map((i) => i.key)).toEqual(['pm', 'ch-new', 'ch-old', 'overdue']);
  });
});

describe('PLAN §17: half-right answers and undoing a flag', () => {
  const partialOk = (p: Progress, today: string, skill: Skill = 'writing') =>
    applyAttempt(p, { correct: true, skill, today, nowIso: ts(today), partial: true });
  const helpedOk = (p: Progress, today: string, skill: Skill = 'writing') =>
    applyAttempt(p, { correct: true, skill, today, nowIso: ts(today), helped: true });

  it('a correct partial answer works exactly like a helped one', () => {
    const starts = [
      prog({ box: 3, due_date: D1, days_correct: ['2026-11-20'], skills_correct: ['reading'] }),
      prog({ box: 6, mastered_at: ts(D1), due_date: D1 }),
      applyFlag(prog({ box: 2 }), 'practise_more', D1, ts(D1)),
      prog(),
    ];
    for (const start of starts) {
      expect(partialOk(start, D1)).toEqual(helpedOk(start, D1));
    }
  });

  it('partial: the box stays, it is not a correct day, and it is due tomorrow', () => {
    const p = partialOk(prog({ box: 2, due_date: D1 }), D1);
    expect(p).toMatchObject({ box: 2, correct_count: 1, days_correct: [], skills_correct: [], due_date: addDays(D1, 1) });
  });

  it('partial never clears a practise_more flag', () => {
    let p = applyFlag(prog({ box: 3 }), 'practise_more', D1, ts(D1));
    p = partialOk(p, addDays(D1, 1));
    p = partialOk(p, addDays(D1, 2));
    expect(p.flag).toBe('practise_more');
  });

  it('wrong and partial is the same as wrong', () => {
    const start = prog({ box: 4, days_correct: ['2026-11-20'], skills_correct: ['reading'] });
    expect(applyAttempt(start, { correct: false, skill: 'writing', today: D1, nowIso: ts(D1), partial: true })).toEqual(
      wrong(start, D1, 'writing'),
    );
  });

  it('partial and helped together are still just "not yet known"', () => {
    const start = prog({ box: 3 });
    expect(applyAttempt(start, { correct: true, skill: 'writing', today: D1, nowIso: ts(D1), partial: true, helped: true })).toEqual(
      helpedOk(start, D1),
    );
  });

  it('restoreProgress gives back the snapshot exactly, without sharing arrays', () => {
    const before = prog({ box: 4, days_correct: ['2026-11-20'], skills_correct: ['reading'], flag: 'too_easy', flag_at: ts('2026-11-20') });
    const flagged = applyFlag(before, 'known', D1, ts(D1));
    expect(flagged).not.toEqual(before);
    const restored = restoreProgress(before);
    expect(restored).toEqual(before);
    expect(restored.days_correct).not.toBe(before.days_correct);
    restored.days_correct.push(D1);
    expect(before.days_correct).toEqual(['2026-11-20']);
  });
});
