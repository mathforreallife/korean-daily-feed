export { normalizeAnswer, stripSpaces } from './normalize.ts';
export { ALMOST_NOTE, gradeTyped } from './typed.ts';
export type { DiffRun, TypedGrade } from './typed.ts';
export { analyzeSlips, charSlip, isConsonantFamily, isLookalikeVowel } from './slips.ts';
export type { SlipAnalysis } from './slips.ts';
export { SPEECH_PASS, gradeSpeech, jamoSimilarity, levenshtein, syllableDiff, toJamoSequence } from './similarity.ts';
export type { SpeechGrade, SyllableDiff } from './similarity.ts';
export { MAX_NUMBER_VARIANTS, nativeKorean, numberVariants, sinoKorean } from './numbers.ts';
export {
  SPOKEN_CLOSE,
  SPOKEN_CORRECT,
  SPOKEN_MAX_CHARS,
  gradeSpoken,
  normalizeSpoken,
  spokenBand,
  spokenVariantFor,
} from './spoken.ts';
export type { SpokenBand, SpokenGrade } from './spoken.ts';
