// Korean vocabulary helpers shared by the player and the lesson validator:
// word lookup (with particles, endings and irregular stems), tokenizing a text
// into Korean words, and the vocab-control check (PLAN §17).
export {
  CONTRACTED_FORMS,
  NATIVE_SHORT_NUMBERS,
  SHORT_NUMBER_FORMS,
  PARTICLES,
  VERB_ENDINGS,
  breakdownSentence,
  cleanWord,
  createWordIndex,
  irregularForms,
  lookupWord,
  matchPhrase,
  matchWord,
  phraseWordMatches,
  plainStem,
  splitNumber,
  stemForms,
  type BreakdownRow,
  type WordEntry,
  type WordIndex,
  type WordMatch,
} from './lookup.ts';
export { koreanWords, tokenizeKorean, type KoreanToken } from './tokenize.ts';
export { BASIC_PARTICLE_GRAMMAR, endingNeeds, splitParticles, type EndingNeed } from './endings.ts';
export {
  checkLessonVocab,
  grammarPatternEntries,
  lessonVocabFields,
  type GrammarPattern,
  type MyWord,
  type VocabContext,
  type VocabField,
  type VocabIssue,
  type VocabOptions,
  type VocabReport,
  type VocabUnit,
  type VocabWord,
} from './control.ts';
