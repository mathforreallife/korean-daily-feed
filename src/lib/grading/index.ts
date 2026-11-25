export { normalizeAnswer, stripSpaces } from './normalize.ts';
export { ALMOST_NOTE, gradeTyped } from './typed.ts';
export type { DiffRun, TypedGrade } from './typed.ts';
export { analyzeSlips, charSlip, isConsonantFamily, isLookalikeVowel } from './slips.ts';
export type { SlipAnalysis } from './slips.ts';
export { SPEECH_PASS, gradeSpeech, jamoSimilarity, levenshtein, toJamoSequence } from './similarity.ts';
export type { SpeechGrade, SyllableDiff } from './similarity.ts';
