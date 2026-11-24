// Pure logic for the dialogue exercise (PLAN §16): which lines to show, and
// the result with the missed turns for the end-of-lesson review.
import type { DialogueExercise } from '../../lib/lesson/types.ts';
import type { ExerciseResult } from '../contract.ts';

/** Index of the first 'you' line at or after `from`, or lines.length when there is none. */
export function nextYourTurn(e: Pick<DialogueExercise, 'lines'>, from: number): number {
  for (let i = Math.max(0, from); i < e.lines.length; i++) {
    if (e.lines[i]?.speaker === 'you') return i;
  }
  return e.lines.length;
}

/** Line indexes of the learner's turns. */
export function yourTurns(e: Pick<DialogueExercise, 'lines'>): number[] {
  return e.lines.flatMap((l, i) => (l.speaker === 'you' ? [i] : []));
}

/**
 * The result once every turn is answered. `choices` maps a 'you' line index
 * to the option chosen (one try per turn).
 * - correct only when every turn was right
 * - answer: the chosen replies joined by ' / '
 * - missedRefs: refs of the turns answered wrong (when those turns have refs)
 * - focusedRetry: per missed turn, a tiny dialogue of the line before it
 *   ('them') and that turn
 */
export function dialogueResult(e: DialogueExercise, choices: Readonly<Record<number, number>>): ExerciseResult {
  const turns = yourTurns(e);
  const chosenTexts: string[] = [];
  const missed: number[] = [];
  const detailTurns: { line: number; chosen: string; correct: boolean }[] = [];
  for (const i of turns) {
    const line = e.lines[i];
    if (!line || line.speaker !== 'you') continue;
    const chosen = choices[i];
    const text = chosen === undefined ? '' : (line.options[chosen] ?? '');
    const right = chosen === line.answer;
    chosenTexts.push(text);
    detailTurns.push({ line: i, chosen: text, correct: right });
    if (!right) missed.push(i);
  }
  const correct = missed.length === 0;
  const result: ExerciseResult = {
    correct,
    answer: chosenTexts.join(' / '),
    detail: { turns: detailTurns },
  };
  if (correct) return result;

  const missedRefs = [
    ...new Set(
      missed.flatMap((i) => {
        const l = e.lines[i];
        return l?.speaker === 'you' ? (l.refs ?? []) : [];
      }),
    ),
  ];
  if (missedRefs.length > 0) result.missedRefs = missedRefs;

  result.focusedRetry = missed.flatMap((i, n) => {
    const you = e.lines[i];
    if (!you || you.speaker !== 'you') return [];
    const before = e.lines[i - 1];
    const lines = before && before.speaker === 'them' ? [before, you] : [you];
    const retry: DialogueExercise = {
      id: `${e.id}-r${n + 1}`,
      type: 'dialogue',
      skill: e.skill,
      hands_free: false,
      refs: you.refs && you.refs.length > 0 ? you.refs.slice() : e.refs.slice(),
      est_seconds: 20,
      scenario: e.scenario,
      lines,
      ...(e.instruction ? { instruction: e.instruction } : {}),
    };
    return [retry];
  });
  return result;
}
