// Adversarial edge cases for the validate:lesson CLI: BOMs, argument order,
// context quirks, data banks present but incomplete, and the real exit code.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { applyRunContext, loadBanks, parseArgs, run } from './validate-lesson.ts';

const root = path.resolve(import.meta.dirname, '..');
// A small fixed lesson so these cases keep exact ids; the current example is checked in validate-lesson.example.test.ts.
const examplePath = path.join(root, 'src/lib/lesson/fixtures/basic-lesson.json');
const exampleText = readFileSync(examplePath, 'utf8');
const example = JSON.parse(exampleText);
const UUID = '0b6c1f9e-3c1a-4d2e-9f00-123456789abc';
const BOM = '﻿';

const tmp = mkdtempSync(path.join(tmpdir(), 'validate-lesson-edge-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
const noData = path.join(tmp, 'no-data');

let n = 0;
function write(text: string, name = `f${++n}.json`): string {
  const file = path.join(tmp, name);
  writeFileSync(file, text);
  return file;
}
const writeJson = (value: unknown, name?: string) => write(JSON.stringify(value, null, 2), name);
function runCli(argv: string[], dataDir = noData) {
  const lines: string[] = [];
  const code = run(argv, { dataDir, log: (l) => lines.push(l) });
  return { code, out: lines.join('\n') };
}
function bankDir(files: Record<string, unknown>): string {
  const dir = mkdtempSync(path.join(tmp, 'bank-'));
  for (const [name, value] of Object.entries(files)) {
    writeFileSync(path.join(dir, name), typeof value === 'string' ? value : JSON.stringify(value));
  }
  return dir;
}
const exampleWords = [
  { id: 'w0001', hangul: '네', english: 'yes' },
  { id: 'w0002', hangul: '아니요', english: 'no' },
  { id: 'w0005', hangul: '감사합니다', english: 'thank you' },
  { id: 'w0008', hangul: '안녕하세요', english: 'hello' },
  { id: 'w0010', hangul: '안녕히 계세요', english: 'goodbye' },
  { id: 'w0050', hangul: '학생', english: 'student' },
  { id: 'w0013', hangul: '선생님', english: 'teacher' },
  { id: 'w0014', hangul: '회사원', english: 'office worker' },
];

/** The example with its third new word replaced by a "My words" word. */
function withMyWord(uuidInLesson: string) {
  const l = structuredClone(example);
  const id = `myword:${uuidInLesson}`;
  l.new_word_ids[2] = id;
  for (const s of l.sections) for (const e of s.exercises) e.refs = e.refs.map((r: string) => (r === 'word:w0014' ? id : r));
  l.sections[1].exercises[2].word.id = id;
  return l;
}

describe('parseArgs edge cases', () => {
  it('accepts --context before the lesson path', () => {
    expect(parseArgs(['--context', 'c.json', 'a.json'])).toEqual({ lessonPath: 'a.json', contextPath: 'c.json' });
  });

  it('rejects an empty --context= value and a second --context value used as the lesson', () => {
    expect(parseArgs(['a.json', '--context='])).toEqual({ error: '--context needs a file path' });
    expect(parseArgs(['--context'])).toEqual({ error: '--context needs a file path' });
  });

  it('takes paths with spaces and Hangul as they are', () => {
    expect(parseArgs(['my lessons/수업 1.json'])).toEqual({ lessonPath: 'my lessons/수업 1.json' });
  });
});

describe('files', () => {
  it('reads a lesson saved with a UTF-8 BOM and CRLF line endings', () => {
    const file = write(BOM + exampleText.replace(/\n/g, '\r\n'));
    expect(runCli([file])).toMatchObject({ code: 0, out: expect.stringMatching(/0 error\(s\), 0 warning\(s\)/) });
  });

  it('reads a context saved with a BOM', () => {
    const ctx = write(BOM + JSON.stringify({ new_word_target: 3 }));
    expect(runCli([examplePath, '--context', ctx]).code).toBe(0);
  });

  it('fails cleanly on a lesson that is JSON but not an object', () => {
    for (const text of ['null', '[]', '"lesson"', '42']) {
      const { code, out } = runCli([write(text)]);
      expect(code).toBe(1);
      expect(out).toMatch(/ERROR {4}lesson: must be object/);
    }
  });

  it('fails cleanly on an empty lesson file', () => {
    const { code, out } = runCli([write('')]);
    expect(code).toBe(1);
    expect(out).toMatch(/ERROR {4}cannot read/);
  });

  it('fails on a missing or broken context file', () => {
    expect(runCli([examplePath, '--context', path.join(tmp, 'nope.json')])).toMatchObject({ code: 1, out: expect.stringMatching(/cannot read .*nope\.json/) });
    expect(runCli([examplePath, '--context', write('{ broken')])).toMatchObject({ code: 1, out: expect.stringMatching(/cannot read/) });
  });
});

describe('context', () => {
  it('new_word_target 0 is a real target (not "no target")', () => {
    expect(applyRunContext({}, { new_word_target: 0 }).newWordTarget).toBe(0);
    const { code, out } = runCli([examplePath, '--context', writeJson({ new_word_target: 0 })]);
    expect(code).toBe(1);
    expect(out).toMatch(/context asks for exactly 0/);
  });

  it('ignores a non-numeric new_word_target', () => {
    expect(applyRunContext({}, { new_word_target: '3' }).newWordTarget).toBeUndefined();
  });

  it('a null or array context gives an empty My words list instead of crashing', () => {
    expect(applyRunContext({}, null)).toEqual({ myWordIds: new Set() });
    expect(applyRunContext({}, [])).toEqual({ myWordIds: new Set() });
  });

  it('ignores junk entries in new_my_words', () => {
    const ctx = applyRunContext({}, { new_my_words: [null, 3, 'x', { id: 42 }, { id: 'not-a-uuid' }, { id: UUID }] });
    expect(ctx.myWordIds).toEqual(new Set([UUID]));
  });

  it('accepts a My words new word whatever the uuid case in lesson and context', () => {
    const ctxFile = writeJson({ new_word_target: 3, new_my_words: [{ id: `myword:${UUID.toUpperCase()}` }] });
    expect(runCli([writeJson(withMyWord(UUID)), '--context', ctxFile])).toMatchObject({ code: 0 });
    expect(runCli([writeJson(withMyWord(UUID.toUpperCase())), '--context', ctxFile])).toMatchObject({ code: 0 });
  });

  it('rejects a My words new word the context does not list', () => {
    const ctxFile = writeJson({ new_word_target: 3, new_my_words: [] });
    const { code, out } = runCli([writeJson(withMyWord(UUID)), '--context', ctxFile]);
    expect(code).toBe(1);
    expect(out).toMatch(/new_word_ids\[2\]: myword:0b6c1f9e.* is not listed in the context/);
  });

  it('without --context, My words ids are not checked', () => {
    expect(runCli([writeJson(withMyWord(UUID))]).code).toBe(0);
  });
});

describe('data banks', () => {
  it('passes the example against a bank that has its words', () => {
    const dir = bankDir({ 'words.json': { version: 1, words: exampleWords }, 'grammar.json': { version: 1, grammar: [{ id: 'g003' }] } });
    expect(runCli([examplePath], dir)).toMatchObject({ code: 0, out: expect.stringMatching(/0 error\(s\)/) });
  });

  it('accepts a bank written as a bare array', () => {
    const dir = bankDir({ 'words.json': exampleWords, 'grammar.json': [{ id: 'g003' }] });
    expect(runCli([examplePath], dir).code).toBe(0);
  });

  it('once a word bank exists, the placeholder ids are checked', () => {
    const dir = bankDir({ 'words.json': { words: exampleWords.filter((w) => w.id !== 'w0014') } });
    const { code, out } = runCli([examplePath], dir);
    expect(code).toBe(1);
    expect(out).toMatch(/new_word_ids\[2\]: word:w0014 is not in the word bank/);
    expect(out).toMatch(/e06 \(new_word\) refs\[0\]: word:w0014 is not in the word bank/);
  });

  it('reports a new word whose Hangul differs from the bank', () => {
    const words = exampleWords.map((w) => (w.id === 'w0050' ? { ...w, hangul: '대학생' } : w));
    const { code, out } = runCli([examplePath], bankDir({ 'words.json': { words } }));
    expect(code).toBe(1);
    expect(out).toMatch(/e04 \(new_word\): word\.ko "학생" does not match the word bank's "대학생"/);
  });

  it('reports a broken bank file instead of silently skipping it', () => {
    const { code, out } = runCli([examplePath], bankDir({ 'grammar.json': '{ nope' }));
    expect(code).toBe(1);
    expect(out).toMatch(/ERROR {4}cannot read .*grammar\.json/);
  });

  it('a bank with BOM is read', () => {
    const dir = bankDir({ 'grammar.json': BOM + JSON.stringify({ grammar: [{ id: 'g003' }] }) });
    expect(runCli([examplePath], dir).code).toBe(0);
  });

  it('jamo refs are checked against data/hangul.json when present', () => {
    const l = structuredClone(example);
    l.sections[0].exercises[0].refs.push('jamo:j99');
    const dir = bankDir({ 'hangul.json': { letters: [{ id: 'j01' }] } });
    expect(runCli([writeJson(l)], dir)).toMatchObject({ code: 1, out: expect.stringMatching(/jamo:j99 is not in data\/hangul\.json/) });
  });
});

describe('as a real process', () => {
  const node = (args: string[]) => spawnSync(process.execPath, ['scripts/validate-lesson.ts', ...args], { cwd: root, encoding: 'utf8' });

  it('exits 0 on the example and 1 on a broken lesson', () => {
    expect(node([examplePath]).status).toBe(0);
    const bad = structuredClone(example);
    bad.sections[2].exercises[3].est_seconds = 120; // writing over 20%
    const r = node([writeJson(bad)]);
    expect(r.status).toBe(1);
    expect(r.stdout).toMatch(/ERROR {4}writing takes 120s/);
  });

  it('exits 1 with usage on no arguments', () => {
    const r = node([]);
    expect(r.status).toBe(1);
    expect(r.stdout).toMatch(/Usage: npm run validate:lesson -- <lesson\.json>/);
  });

  it('works when started from another directory (data/ is found next to the script)', () => {
    const elsewhere = path.join(tmp, 'cwd');
    mkdirSync(elsewhere, { recursive: true });
    const r = spawnSync(process.execPath, [path.join(root, 'scripts/validate-lesson.ts'), examplePath], { cwd: elsewhere, encoding: 'utf8' });
    expect(r.status).toBe(0);
    expect(loadBanks(path.join(root, 'data')).missing).not.toContain('hangul.json');
  });
});
