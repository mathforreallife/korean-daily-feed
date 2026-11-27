// validate:lesson and vocab control (PLAN §17): --known, My words from the
// context, and the data banks the check needs.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { applyRunContext, loadBanks, parseArgs, parseKnown, run } from './validate-lesson.ts';

const root = path.resolve(import.meta.dirname, '..');
const dataDir = path.join(root, 'data');
const fixturePath = path.join(root, 'src/lib/lesson/fixtures/basic-lesson.json');
const fixture = JSON.parse(readFileSync(fixturePath, 'utf8'));
const UUID = '0b6c1f9e-3c1a-4d2e-9f00-123456789abc';

const tmp = mkdtempSync(path.join(tmpdir(), 'validate-lesson-vocab-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
let n = 0;
function writeJson(value: unknown): string {
  const file = path.join(tmp, `f${++n}.json`);
  writeFileSync(file, JSON.stringify(value));
  return file;
}
function runCli(argv: string[], dir = dataDir) {
  const lines: string[] = [];
  const code = run(argv, { dataDir: dir, log: (l) => lines.push(l) });
  return { code, out: lines.join('\n') };
}
/** The fixture with one sentence changed. */
function withSentence(ko: string) {
  const l = structuredClone(fixture);
  const e13 = l.sections.flatMap((s: { exercises: { id: string }[] }) => s.exercises).find((e: { id: string }) => e.id === 'e13');
  e13.ko = ko;
  return writeJson(l);
}

describe('parseArgs and parseKnown', () => {
  it('reads --known in both spellings, with --context', () => {
    expect(parseArgs(['a.json', '--known', 'k.json'])).toEqual({ lessonPath: 'a.json', knownPath: 'k.json' });
    expect(parseArgs(['--known=k.json', 'a.json', '--context', 'c.json'])).toEqual({ lessonPath: 'a.json', contextPath: 'c.json', knownPath: 'k.json' });
    expect(parseArgs(['a.json', '--known'])).toEqual({ error: '--known needs a file path' });
    expect(parseArgs(['a.json', '--known='])).toEqual({ error: '--known needs a file path' });
  });

  it('accepts an array of ids and Hangul, objects, and a { known } wrapper', () => {
    expect(parseKnown(['w0001', 'word:w0002', '학교', 'g008'])).toEqual(['w0001', 'word:w0002', '학교', 'g008']);
    expect(parseKnown([{ id: 'w0003' }, { ref: 'word:w0004', hangul: '물' }, 5])).toEqual(['w0003', 'word:w0004', '물']);
    expect(parseKnown({ known: ['w0001'] })).toEqual(['w0001']);
    expect(parseKnown({ words: ['w0001'] })).toEqual(['w0001']);
    expect(parseKnown({ nope: [] })).toEqual({ error: 'the --known file must be a JSON array of word ids and/or Hangul words' });
    expect(parseKnown('w0001')).toHaveProperty('error');
  });
});

describe('loadBanks builds the vocab context', () => {
  it('from the real data/', () => {
    const { ctx, missing } = loadBanks(dataDir);
    expect(missing).toEqual([]);
    expect(ctx.vocab?.words.length).toBeGreaterThan(100);
    expect(ctx.vocab?.units[0]).toMatchObject({ id: 'u01', review_of_duolingo: true });
    expect(ctx.vocab?.grammar?.length).toBeGreaterThan(10);
  });
});

describe('run with vocab control', () => {
  it('passes the fixture with the real data', () => {
    expect(runCli([fixturePath])).toMatchObject({ code: 0, out: expect.stringMatching(/0 error\(s\), 0 warning\(s\)\.$/) });
  });

  it('fails on a word the learner has not met, naming it', () => {
    const r = runCli([withSentence('저는 컴퓨터 학생이에요.')]);
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/ERROR {4}e13 \(speak_repeat\) ko: unknown word "컴퓨터"/);
  });

  it('--known adds the listed words (and only those, plus the Duolingo start point)', () => {
    const lesson = withSentence('저는 컴퓨터 학생이에요.');
    const computer = (JSON.parse(readFileSync(path.join(dataDir, 'words.json'), 'utf8')) as { words: { id: string; hangul: string }[] }).words.find(
      (w) => w.hangul === '컴퓨터',
    )!;
    // The fixture uses u01 words (the Duolingo start point), its new words and these u02
    // items: 아니요 (w0031), 안녕히 가세요/계세요 (w0041, w0042) and their grammar g006 (a
    // lone 안녕히 tile). The known list must name the grammar too.
    const u02 = ['w0031', 'w0041', 'w0042'];
    expect(runCli([lesson, '--known', writeJson([...u02, computer.id, 'g006'])]).code).toBe(0);
    expect(runCli([lesson, '--known', writeJson(['아니요', '안녕히 가세요', '안녕히 계세요', '컴퓨터', 'grammar:g006'])]).code).toBe(0);
    const noGrammar = runCli([lesson, '--known', writeJson([...u02, computer.id])]);
    expect(noGrammar.code).toBe(1);
    expect(noGrammar.out).toMatch(/unknown word "안녕히" belongs to grammar g006 .*not in the learner's known list \(--known\) or this lesson's grammar_ids/);
    const without = runCli([fixturePath, '--known', writeJson([])]);
    expect(without.code).toBe(1);
    expect(without.out).toMatch(/unknown word "아니요" is 아니요 \(w0031, .*\), which is not in the learner's known words \(--known\)/);
  });

  it('My words from the context count as known', () => {
    const lesson = withSentence('저는 김밥 학생이에요.');
    expect(runCli([lesson]).code).toBe(1);
    const context = writeJson({ new_my_words: [{ id: UUID, hangul: '김밥', english: 'gimbap' }] });
    expect(runCli([lesson, '--context', context]).code).toBe(0);
  });

  it('reports a bad --known file', () => {
    expect(runCli([fixturePath, '--known', writeJson({ nope: 1 })]).out).toMatch(/ERROR {4}.*the --known file must be a JSON array/);
    expect(runCli([fixturePath, '--known', path.join(tmp, 'missing.json')]).out).toMatch(/ERROR {4}cannot read .*missing\.json/);
  });

  it('ignores --known with a note when the banks are missing', () => {
    const r = runCli([fixturePath, '--known', writeJson([])], path.join(tmp, 'no-data'));
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/note {5}data\/curriculum\.json not found; vocab control is off/);
    expect(r.out).toMatch(/note {5}--known is ignored/);
  });
});

describe('applyRunContext', () => {
  it('adds My words with their Hangul to the vocab context', () => {
    const { ctx } = loadBanks(dataDir);
    applyRunContext(ctx, { new_my_words: [{ id: UUID, hangul: '김밥' }, { id: 'x', hangul: '' }], my_words: [{ hangul: '떡볶이', english: 'tteokbokki' }] });
    expect(ctx.vocab?.myWords).toEqual([{ id: UUID, hangul: '김밥' }, { hangul: '떡볶이', english: 'tteokbokki' }]);
  });
});
