// Usage: npm run validate:data   → checks data/*.json, exits 1 on errors.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { validateCourseData, type CourseData } from './lib/validate-data.ts';

const dir = path.resolve(import.meta.dirname, '..', 'data');
const read = (f: string) => JSON.parse(readFileSync(path.join(dir, f), 'utf8'));

const data: CourseData = {
  curriculum: read('curriculum.json'),
  grammar: read('grammar.json'),
  words: read('words.json'),
  hangul: read('hangul.json'),
};
const { errors, warnings } = validateCourseData(data);
for (const w of warnings) console.log(`warning  ${w}`);
for (const e of errors) console.log(`ERROR    ${e}`);
console.log(
  `\n${data.curriculum.units.length} units, ${data.grammar.grammar.length} grammar points, ` +
    `${data.words.words.length} words, ${data.hangul.letters.length} letters: ` +
    `${errors.length} error(s), ${warnings.length} warning(s).`,
);
process.exit(errors.length ? 1 : 0);
