// The contract between the lesson player and the exercise components.
// Every exercise component has the same props and reports one result.
import type { Exercise, ExerciseType } from '../lib/lesson/types.ts';

/** What an exercise reports when the learner has answered. */
export interface ExerciseResult {
  correct: boolean;
  /** What the learner gave (typed text, chosen option, built tiles joined by spaces, transcript). '' if none. */
  answer: string;
  /** True when the learner graded themself ("Skip, I said it", "I got it"). */
  selfGraded?: boolean;
  /** A short note to show in the feedback bar (e.g. the spacing note from gradeTyped). */
  note?: string | null;
}

export interface ExerciseProps<E extends Exercise = Exercise> {
  exercise: E;
  /**
   * Call exactly once, when the learner submits. The player then shows the
   * feedback bar (right/wrong, correct answer, tips, flag buttons, Continue).
   */
  onAnswer: (result: ExerciseResult) => void;
  /**
   * True once onAnswer has been called. The component must then be read-only
   * and show its own answered state (e.g. green/red options).
   */
  answered: boolean;
  /** The result that was reported, once answered. */
  result: ExerciseResult | null;
}

/** Each exercise component module exports one of these per type it handles. */
export type ExerciseComponent<E extends Exercise = Exercise> = (props: ExerciseProps<E>) => React.JSX.Element;

/** Map from exercise type to its component, filled in by src/player/exercises/index.ts. */
export type ExerciseRegistry = { [T in ExerciseType]: ExerciseComponent<Extract<Exercise, { type: T }>> };

/** One run of the correct answer, so Korean and English can be marked with their own `lang`. */
export interface AnswerPart {
  text: string;
  /** 'ko' for Korean text, 'en' for English glosses and separators. */
  lang: 'ko' | 'en';
}

const ko = (text: string): AnswerPart => ({ text, lang: 'ko' });
const en = (text: string): AnswerPart => ({ text, lang: 'en' });

/**
 * The correct answer split into Korean and English runs, for the feedback bar
 * after a wrong answer. Joining the texts gives correctAnswerText().
 */
export function correctAnswerParts(e: Exercise): AnswerPart[] {
  switch (e.type) {
    case 'new_word':
      return [ko(e.word.ko), en(`: ${e.word.en}`)];
    case 'listen_choose': {
      const option = e.options[e.answer];
      const parts: AnswerPart[] = [];
      if (option?.ko) parts.push(ko(option.ko));
      if (option?.en) parts.push(en(parts.length > 0 ? ` ${option.en}` : option.en));
      return parts;
    }
    case 'tile_build':
      // ko_to_en builds an English sentence from English tiles.
      return [e.direction === 'ko_to_en' ? en(e.answer_text) : ko(e.answer_text)];
    case 'choose_form':
      return [ko(e.sentence_ko.replace('___', e.options[e.answer] ?? '___'))];
    case 'match_pairs':
      return e.pairs.flatMap((p, i) => [...(i > 0 ? [en(', ')] : []), ko(p.ko), en(` = ${p.en}`)]);
    case 'translate_type':
      return [ko(e.answer_ko)];
    case 'speak_repeat':
      return [ko(e.ko)];
    case 'speak_respond':
      return [ko(e.model_answer_ko)];
    case 'listen_repeat_chain':
      return [ko(e.steps.map((s) => s.ko).join(' / '))];
  }
}

/**
 * The correct answer as plain text, for the feedback bar after a wrong answer.
 * Lives here so the player and tests agree.
 */
export function correctAnswerText(e: Exercise): string {
  return correctAnswerParts(e)
    .map((p) => p.text)
    .join('');
}

/** Default English instruction per type, used when the exercise has none. */
export const DEFAULT_INSTRUCTIONS: { readonly [T in ExerciseType]: string } = {
  new_word: 'New word',
  listen_choose: 'What do you hear?',
  tile_build: 'Build the sentence',
  choose_form: 'Choose the right form',
  match_pairs: 'Match the pairs',
  translate_type: 'Type this in Korean',
  speak_repeat: 'Listen, then say it',
  speak_respond: 'Answer out loud',
  listen_repeat_chain: 'Listen and repeat',
};
