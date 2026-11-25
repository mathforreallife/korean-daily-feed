// TypeScript shape of a lesson file. The format and its rules are defined in
// .claude/skills/lesson-format/SKILL.md; lesson.schema.json mirrors these types.

export type LessonKind = 'daily' | 'catch_up' | 'sample';
export type SectionKind = 'placement' | 'review' | 'new_words' | 'practice' | 'speaking';
export type Skill = 'reading' | 'listening' | 'writing' | 'speaking' | 'grammar';

/** A Korean text with its English meaning. */
export interface KoEn {
  ko: string;
  en: string;
}

/** Fields every exercise has. */
export interface ExerciseBase {
  /** e01, e02, ... unique in the lesson. */
  id: string;
  /** Items practised: word:w0000, grammar:g000, jamo:j00 or myword:<uuid>. */
  refs: string[];
  /** Realistic time, 10–120 seconds. */
  est_seconds: number;
  /** Day 1 placement check only. */
  placement?: boolean;
  instruction?: string;
  tip?: string;
  /** Starts with exactly "Formal way: ". */
  formal_tip?: string;
}

export interface NewWordExercise extends ExerciseBase {
  type: 'new_word';
  skill: 'reading' | 'listening';
  hands_free: false;
  /** id is a word-bank id (w0000) or myword:<uuid>, listed in new_word_ids. */
  word: { id: string; ko: string; en: string };
  sentence: KoEn;
}

export interface ListenChooseExercise extends ExerciseBase {
  type: 'listen_choose';
  skill: 'listening';
  hands_free: false;
  audio_ko: string;
  options: KoEn[];
  answer: number;
}

export interface TileBuildExercise extends ExerciseBase {
  type: 'tile_build';
  skill: 'reading' | 'grammar';
  hands_free: false;
  direction: 'en_to_ko' | 'ko_to_en';
  /** The sentence to translate (English for en_to_ko, Korean for ko_to_en). */
  prompt: string;
  /** In the correct order, no punctuation. */
  answer_tiles: string[];
  distractor_tiles: string[];
  /** Full sentence with punctuation, shown after answering. */
  answer_text: string;
}

export interface ChooseFormExercise extends ExerciseBase {
  type: 'choose_form';
  skill: 'grammar' | 'reading';
  hands_free: false;
  /** Korean sentence with exactly one ___ blank. */
  sentence_ko: string;
  sentence_en: string;
  options: string[];
  answer: number;
  explanation?: string;
}

export interface MatchPairsExercise extends ExerciseBase {
  type: 'match_pairs';
  skill: 'reading';
  hands_free: false;
  pairs: KoEn[];
}

export interface TranslateTypeExercise extends ExerciseBase {
  type: 'translate_type';
  skill: 'writing';
  hands_free: false;
  prompt_en: string;
  answer_ko: string;
  accepted_ko?: string[];
  hint?: string;
}

export interface SpeakRepeatExercise extends ExerciseBase {
  type: 'speak_repeat';
  skill: 'speaking';
  hands_free: true;
  ko: string;
  en: string;
}

export interface SpeakRespondExercise extends ExerciseBase {
  type: 'speak_respond';
  skill: 'speaking';
  hands_free: false;
  prompt_ko: string;
  prompt_en: string;
  expected_ko: string[];
  model_answer_ko: string;
}

export interface ListenRepeatChainExercise extends ExerciseBase {
  type: 'listen_repeat_chain';
  skill: 'speaking' | 'listening';
  hands_free: true;
  steps: KoEn[];
  pause_seconds?: number;
}

/** A line said by the other person in a dialogue. */
export interface DialogueTheirLine {
  speaker: 'them';
  ko: string;
  en: string;
}

/** The learner's turn: pick the right reply among look-alikes (exactly one correct), then say it. */
export interface DialogueYourLine {
  speaker: 'you';
  /** The correct reply (equals options[answer]). */
  ko: string;
  en: string;
  /** 2–4 Korean look-alike replies. */
  options: string[];
  answer: number;
  /** Items this turn practises, so a miss can be traced to them. */
  refs?: string[];
}

/** A short role-play in a real-life scenario. */
export interface DialogueExercise extends ExerciseBase {
  type: 'dialogue';
  skill: 'speaking' | 'reading';
  hands_free: false;
  /** One English sentence setting the scene, e.g. "You're ordering at a café." */
  scenario: string;
  /** 3–8 lines, at least one of them 'you'. */
  lines: (DialogueTheirLine | DialogueYourLine)[];
}

export type Exercise =
  | DialogueExercise
  | NewWordExercise
  | ListenChooseExercise
  | TileBuildExercise
  | ChooseFormExercise
  | MatchPairsExercise
  | TranslateTypeExercise
  | SpeakRepeatExercise
  | SpeakRespondExercise
  | ListenRepeatChainExercise;

export type ExerciseType = Exercise['type'];

export interface LessonSection {
  /** s1, s2, ... unique. */
  id: string;
  kind: SectionKind;
  title: string;
  /** Planned minutes; all sections add up to 8–12. */
  minutes: number;
  exercises: Exercise[];
}

export interface Lesson {
  schema_version: 1;
  /** "<for_date>-<kind>", optionally with "-2" etc. */
  id: string;
  /** YYYY-MM-DD (Europe/Madrid). */
  for_date: string;
  kind: LessonKind;
  unit_id: string;
  title: string;
  summary: string;
  /** The real-life scenario the lesson is built around (practice first, not vocab lists). */
  scenario?: { title: string; setting: string };
  /** 0–3 word-bank ids (w0000) or myword:<uuid>. */
  new_word_ids: string[];
  /**
   * Proper names used in the lesson, in Hangul (지수, 민준). Vocab control
   * (PLAN §17) accepts them, with particles, as known words.
   */
  names?: string[];
  review_refs: string[];
  grammar_ids: string[];
  sections: LessonSection[];
}

/** Which skills each exercise type may have (SKILL.md table). */
export const ALLOWED_SKILLS: { readonly [T in ExerciseType]: readonly Skill[] } = {
  dialogue: ['speaking', 'reading'],
  new_word: ['reading', 'listening'],
  listen_choose: ['listening'],
  tile_build: ['reading', 'grammar'],
  choose_form: ['grammar', 'reading'],
  match_pairs: ['reading'],
  translate_type: ['writing'],
  speak_repeat: ['speaking'],
  speak_respond: ['speaking'],
  listen_repeat_chain: ['speaking', 'listening'],
};

/** The required hands_free value per exercise type. */
export const HANDS_FREE: { readonly [T in ExerciseType]: boolean } = {
  dialogue: false,
  new_word: false,
  listen_choose: false,
  tile_build: false,
  choose_form: false,
  match_pairs: false,
  translate_type: false,
  speak_repeat: true,
  speak_respond: false,
  listen_repeat_chain: true,
};

export const EXERCISE_TYPES = Object.keys(ALLOWED_SKILLS) as ExerciseType[];
