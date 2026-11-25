import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { applyRunContext, loadBanks, parseArgs, run } from './validate-lesson.ts';

const root = path.resolve(import.meta.dirname, '..');
// A small fixed lesson so these cases keep exact ids; the current example is checked in validate-lesson.example.test.ts.
const examplePath = path.join(root, 'src/lib/lesson/fixtures/basic-lesson.json');
const example = JSON.parse(readFileSync(examplePath, 'utf8'));
const UUID = '0b6c1f9e-3c1a-4d2e-9f00-123456789abc';

const tmp = mkdtempSync(path.join(tmpdir(), 'validate-lesson-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

function writeJson(name: string, value: unknown): string {
  const file = path.join(tmp, name);
  writeFileSync(file, JSON.stringify(value));
  return file;
}
function runCli(argv: string[], dataDir = path.join(tmp, 'no-data')) {
  const lines: string[] = [];
  const code = run(argv, { dataDir, log: (l) => lines.push(l) });
  return { code, out: lines.join('\n') };
}

describe('parseArgs', () => {
  it('reads the lesson path and --context', () => {
    expect(parseArgs(['a.json'])).toEqual({ lessonPath: 'a.json' });
    expect(parseArgs(['a.json', '--context', 'c.json'])).toEqual({ lessonPath: 'a.json', contextPath: 'c.json' });
    expect(parseArgs(['--context=c.json', 'a.json'])).toEqual({ lessonPath: 'a.json', contextPath: 'c.json' });
  });

  it('rejects bad input', () => {
    expect(parseArgs([])).toEqual({ error: 'no lesson file given' });
    expect(parseArgs(['a.json', '--context'])).toEqual({ error: '--context needs a file path' });
    expect(parseArgs(['a.json', 'b.json'])).toEqual({ error: 'unexpected argument b.json' });
    expect(parseArgs(['a.json', '--fix'])).toEqual({ error: 'unknown option --fix' });
  });
});

describe('loadBanks', () => {
  it('skips missing banks and reports them', () => {
    const { ctx, missing } = loadBanks(path.join(tmp, 'nothing-here'));
    expect(ctx).toEqual({});
    expect(missing).toEqual(['words.json', 'grammar.json', 'hangul.json', 'curriculum.json']);
  });

  it('builds word, grammar and jamo lookups', () => {
    const dir = mkdtempSync(path.join(tmp, 'data-'));
    writeFileSync(path.join(dir, 'words.json'), JSON.stringify({ version: 1, words: [{ id: 'w0050', hangul: '학생', english: 'student' }] }));
    writeFileSync(path.join(dir, 'grammar.json'), JSON.stringify({ version: 1, grammar: [{ id: 'g003' }] }));
    const { ctx, missing } = loadBanks(dir);
    expect(missing).toEqual(['hangul.json', 'curriculum.json']);
    expect(ctx.vocab).toBeUndefined();
    expect(ctx.words?.get('w0050')).toEqual({ hangul: '학생', english: 'student' });
    expect(ctx.grammarIds).toEqual(new Set(['g003']));
    expect(ctx.jamoIds).toBeUndefined();
  });

  it('reads the real data/hangul.json', () => {
    const { ctx } = loadBanks(path.join(root, 'data'));
    expect(ctx.jamoIds?.has('j01')).toBe(true);
  });
});

describe('applyRunContext', () => {
  it('takes new_word_target and every myword id the context mentions', () => {
    const ctx = applyRunContext({}, {
      new_word_target: 2,
      new_my_words: [{ id: UUID, hangul: '사과' }],
      due_items: [{ ref: 'myword:AAAAAAAA-3C1A-4D2E-9F00-123456789ABC' }, { ref: 'word:w0001' }],
    });
    expect(ctx.newWordTarget).toBe(2);
    expect(ctx.myWordIds).toEqual(new Set([UUID, 'aaaaaaaa-3c1a-4d2e-9f00-123456789abc']));
  });

  it('gives an empty myword list for an empty context', () => {
    expect(applyRunContext({}, {})).toEqual({ myWordIds: new Set() });
  });
});

describe('run', () => {
  it('passes the example lesson', () => {
    const { code, out } = runCli([examplePath]);
    expect(code).toBe(0);
    expect(out).toMatch(/0 error\(s\), 0 warning\(s\)\./);
    expect(out).toMatch(/note {5}data\/words\.json not found/);
  });

  it('fails a lesson that breaks a rule', () => {
    const bad = structuredClone(example);
    bad.sections[2].exercises[0].answer_text = '안녕하세요, 저는 학생이에요.';
    const { code, out } = runCli([writeJson('bad.json', bad)]);
    expect(code).toBe(1);
    expect(out).toMatch(/ERROR {4}e09 \(tile_build\): answer_tiles join to/);
    expect(out).toMatch(/1 error\(s\)/);
  });

  it('applies the context: new_word_target and My words', () => {
    const ctxFile = writeJson('context.json', { new_word_target: 1, new_my_words: [] });
    const { code, out } = runCli([examplePath, '--context', ctxFile]);
    expect(code).toBe(1);
    expect(out).toMatch(/context asks for exactly 1/);

    const withMyWord = structuredClone(example);
    withMyWord.sections[0].exercises[0].refs.push(`myword:${UUID}`);
    const lessonFile = writeJson('myword.json', withMyWord);
    expect(runCli([lessonFile, '--context', writeJson('c2.json', { new_word_target: 3 })]).out).toMatch(
      /is not listed in the context/,
    );
    expect(runCli([lessonFile, '--context', writeJson('c3.json', { new_word_target: 3, new_my_words: [{ id: UUID }] })]).code).toBe(0);
  });

  it('checks ids against the data banks when present', () => {
    const dir = mkdtempSync(path.join(tmp, 'bank-'));
    writeFileSync(path.join(dir, 'grammar.json'), JSON.stringify({ grammar: [{ id: 'g001' }] }));
    const { code, out } = runCli([examplePath], dir);
    expect(code).toBe(1);
    expect(out).toMatch(/grammar:g003 is not in data\/grammar\.json/);
  });

  it('reports unreadable files and bad arguments', () => {
    expect(runCli([path.join(tmp, 'missing.json')])).toMatchObject({ code: 1, out: expect.stringMatching(/cannot read/) });
    expect(runCli([])).toMatchObject({ code: 1, out: expect.stringMatching(/Usage: npm run validate:lesson/) });
    const broken = path.join(tmp, 'broken.json');
    writeFileSync(broken, '{ not json');
    expect(runCli([broken]).out).toMatch(/cannot read .*broken\.json/);
  });

  it('runs directly under Node (type stripping, JSON import attribute)', () => {
    const out = execFileSync(process.execPath, ['scripts/validate-lesson.ts', examplePath], {
      cwd: root,
      encoding: 'utf8',
    });
    expect(out).toMatch(/0 error\(s\)/);
  });
});
