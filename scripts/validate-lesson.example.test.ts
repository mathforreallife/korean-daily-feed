// The example lesson in the lesson-format skill (and its copy, the demo lesson)
// against the real data banks: it must pass with 0 errors and 0 warnings and
// show the practice-first shape the generator copies (PLAN §16).
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { DialogueExercise, Exercise, Lesson } from '../src/lib/lesson/types.ts';
import { refForNewWord, validateLesson } from '../src/lib/lesson/validate.ts';
import { checkLessonVocab } from '../src/lib/vocab/control.ts';
import { createWordIndex, matchWord, tokenizeKorean } from '../src/lib/vocab/index.ts';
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

  it('uses no unknown words, and each new word in the Korean of at least 4 exercises (PLAN §17)', () => {
    const { ctx } = loadBanks(dataDir);
    const report = checkLessonVocab(example, ctx.vocab!);
    expect(report.errors).toEqual([]);
    for (const id of example.new_word_ids) expect(report.newWordUses[id]!.length, id).toBeGreaterThanOrEqual(4);
    expect(example.names?.length).toBeGreaterThan(0);
  });

  it('has the korean-checker fixes of the second demo (regression)', () => {
    const byId = new Map(exercises.map((e) => [e.id, e]));
    // e06: no past-tense option the learner can't parse.
    const e06 = byId.get('e06');
    if (e06?.type !== 'listen_choose') throw new Error('e06 is not listen_choose');
    expect(e06.options.map((o) => o.ko).join(' ')).not.toMatch(/였|었/);
    // e13: 그래요 (w0040) is used in the dialogue, so it is tracked.
    const e13 = byId.get('e13');
    expect(e13?.refs).toContain('word:w0040');
    expect(example.review_refs).toEqual(expect.arrayContaining(['word:w0040', 'word:w0017', 'word:w0032', 'word:w0003']));
    // e14: the spoken answers without 가 are accepted, like e12.
    const e14 = byId.get('e14');
    if (e14?.type !== 'speak_respond') throw new Error('e14 is not speak_respond');
    expect(e14.expected_ko).toEqual(expect.arrayContaining(['아니요, 의사 아니에요. 회사원이에요.', '아니요, 저는 의사 아니에요. 회사원이에요.']));
    // Every bank word of every dialogue line (them and you) is tracked: in the dialogue's refs or the lesson's review_refs.
    const { ctx } = loadBanks(dataDir);
    const index = createWordIndex(ctx.vocab!.words);
    const early = new Set(units.filter((u) => ['u01', 'u02', 'u03'].includes(u.id)).flatMap((u) => u.core_word_ids));
    for (const e of exercises) {
      if (e.type !== 'dialogue') continue;
      for (const line of e.lines) {
        for (const t of tokenizeKorean(line.ko).filter((x) => x.isWord)) {
          const hit = matchWord(index, t.text);
          // Only words of u01–u03 (아니에요 is grammar g008, not the late word 아니).
          if (!hit || !early.has(hit.entry.id) || (example.names ?? []).includes(t.text)) continue;
          expect([...e.refs, ...example.review_refs], `${e.id} ${t.text}`).toContain(`word:${hit.entry.id}`);
        }
      }
    }
  });

  it('keeps every exercise type the e2e suites rely on', () => {
    const types = new Set(exercises.map((e) => e.type));
    for (const t of ['match_pairs', 'choose_form', 'speak_repeat', 'new_word', 'listen_choose', 'tile_build', 'translate_type', 'dialogue', 'speak_respond', 'listen_repeat_chain']) {
      expect(types.has(t as Exercise['type']), t).toBe(true);
    }
  });

  it('practises speaking in several ways', () => {
    const types = new Set(exercises.filter((e) => e.skill === 'speaking').map((e) => e.type));
    expect(types.size).toBeGreaterThanOrEqual(3);
  });
});
