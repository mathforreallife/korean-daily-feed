// The example lesson in the lesson-format skill (and its copy, the demo lesson)
// against the real data banks: it must pass with 0 errors and 0 warnings and
// show the practice-first shape the generator copies (PLAN §16).
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { DialogueExercise, Exercise, Lesson } from '../src/lib/lesson/types.ts';
import { refForNewWord, validateLesson } from '../src/lib/lesson/validate.ts';
import { loadBanks, run } from './validate-lesson.ts';

const root = path.resolve(import.meta.dirname, '..');
const dataDir = path.join(root, 'data');
const examplePath = path.join(root, '.claude/skills/lesson-format/example-lesson.json');
const demoPath = path.join(root, 'src/data/demo-lesson.json');
const readJson = (file: string): unknown => JSON.parse(readFileSync(file, 'utf8'));
const example = readJson(examplePath) as Lesson;
const exercises: Exercise[] = example.sections.flatMap((s) => s.exercises);
const seconds = (list: Exercise[]) => list.reduce((n, e) => n + e.est_seconds, 0);
const total = seconds(exercises);

interface Unit {
  id: string;
  core_word_ids: string[];
  grammar_ids: string[];
}
const units = (readJson(path.join(dataDir, 'curriculum.json')) as { units: Unit[] }).units;

describe('example lesson', () => {
  it('passes validate:lesson with the real data: 0 errors, 0 warnings', () => {
    const lines: string[] = [];
    expect(run([examplePath], { dataDir, log: (l) => lines.push(l) })).toBe(0);
    expect(lines.join('\n')).toMatch(/: 0 error\(s\), 0 warning\(s\)\.$/);
  });

  it('passes the rules with a context asking for its number of new words', () => {
    const { ctx } = loadBanks(dataDir);
    ctx.newWordTarget = example.new_word_ids.length;
    expect(validateLesson(example, ctx)).toEqual({ errors: [], warnings: [] });
  });

  it('is copied unchanged to the demo lesson', () => {
    expect(readJson(demoPath)).toEqual(example);
  });

  it('is built around a scenario with a 5–7 line dialogue of 2–3 look-alike turns', () => {
    expect(example.scenario?.title).toBeTruthy();
    expect(example.scenario?.setting).toBeTruthy();
    const dialogues = exercises.filter((e): e is DialogueExercise => e.type === 'dialogue');
    expect(dialogues.length).toBeGreaterThanOrEqual(1);
    expect(
      dialogues.some((d) => {
        const turns = d.lines.filter((l) => l.speaker === 'you').length;
        return d.lines.length >= 5 && d.lines.length <= 7 && turns >= 2 && turns <= 3;
      }),
    ).toBe(true);
  });

  it('takes 9–11 minutes, with writing ≤ 20% and new_word ≤ 25%', () => {
    expect(total).toBeGreaterThanOrEqual(540);
    expect(total).toBeLessThanOrEqual(660);
    expect(seconds(exercises.filter((e) => e.skill === 'writing')) / total).toBeLessThanOrEqual(0.2);
    expect(seconds(exercises.filter((e) => e.type === 'new_word')) / total).toBeLessThanOrEqual(0.25);
  });

  it('teaches 2–3 new words from u02/u03 and stays within units u01–u03', () => {
    const early = units.filter((u) => ['u01', 'u02', 'u03'].includes(u.id));
    const newPool = new Set(early.filter((u) => u.id !== 'u01').flatMap((u) => u.core_word_ids));
    const wordPool = new Set(early.flatMap((u) => u.core_word_ids));
    const grammarPool = new Set(early.flatMap((u) => u.grammar_ids));
    expect(example.new_word_ids.length).toBeGreaterThanOrEqual(2);
    expect(example.new_word_ids.length).toBeLessThanOrEqual(3);
    for (const id of example.new_word_ids) expect(newPool.has(id), id).toBe(true);

    const refs = new Set([...example.review_refs, ...exercises.flatMap((e) => e.refs), ...example.new_word_ids.map(refForNewWord)]);
    for (const ref of refs) {
      const [kind, id] = ref.split(':') as [string, string];
      if (kind === 'word') expect(wordPool.has(id), ref).toBe(true);
      if (kind === 'grammar') expect(grammarPool.has(id), ref).toBe(true);
    }
    for (const g of example.grammar_ids) expect(grammarPool.has(g), g).toBe(true);
  });

  it('practises speaking in several ways', () => {
    const types = new Set(exercises.filter((e) => e.skill === 'speaking').map((e) => e.type));
    expect(types.size).toBeGreaterThanOrEqual(3);
  });
});
