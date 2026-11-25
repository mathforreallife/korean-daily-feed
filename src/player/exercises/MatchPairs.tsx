// match_pairs: tap a Korean item and its English meaning (PLAN §9).
// A right pair turns green and is disabled; a wrong pair flashes red and
// counts a mistake. When all are matched the exercise reports
// { correct: mistakes === 0, answer: 'mistakes:N' }, plus the mismatched
// pairs (missedRefs, detail) and one small listen_choose per mismatched pair
// for the end-of-lesson review (focusedRetry).
import { useEffect, useState } from 'react';
import { DEFAULT_INSTRUCTIONS, type ExerciseProps } from '../contract.ts';
import type { MatchPairsExercise } from '../../lib/lesson/types.ts';
import { speak } from '../../lib/audio/speak.ts';
import { playSfx } from '../../lib/audio/sfx.ts';
import { useHighlight } from '../words/context.ts';
import { initPairs, isComplete, pairsReducer, pairsReview, type PairsAction, type PairsState } from './pairs.ts';
import './MatchPairs.css';

const WRONG_FLASH_MS = 700;

export function MatchPairs({ exercise, onAnswer, answered }: ExerciseProps<MatchPairsExercise>) {
  const [state, setState] = useState<PairsState>(() => initPairs(exercise.pairs, exercise.id));
  const hl = useHighlight();
  /** Word marking (PLAN §17): a Korean item opens the word card instead of being picked. */
  const marking = !!hl?.marking;

  // Clear the red flash after a moment.
  useEffect(() => {
    if (!state.wrong) return;
    const t = window.setTimeout(() => setState((s) => pairsReducer(s, { type: 'clearWrong' })), WRONG_FLASH_MS);
    return () => window.clearTimeout(t);
  }, [state.wrong]);

  function tap(action: PairsAction) {
    if (answered) return;
    const next = pairsReducer(state, action);
    if (next.matchedKo.length > state.matchedKo.length) playSfx('pop');
    else if (next.mistakes > state.mistakes) playSfx('wrong');
    else if (next !== state) playSfx('select');
    setState(next);
    if (next !== state && isComplete(next)) {
      const correct = next.mistakes === 0;
      if (correct) {
        onAnswer({ correct, answer: 'mistakes:0' });
        return;
      }
      const review = pairsReview(exercise, next);
      onAnswer({
        correct,
        answer: `mistakes:${next.mistakes}`,
        ...(review.missedRefs ? { missedRefs: review.missedRefs } : {}),
        detail: review.detail,
        ...(review.focusedRetry.length > 0 ? { focusedRetry: review.focusedRetry } : {}),
      });
    }
  }

  function tapKo(index: number, el: HTMLElement) {
    const pair = exercise.pairs[index];
    if (marking) {
      if (pair) hl?.openWord(pair.ko, el);
      return;
    }
    if (pair && !state.matchedKo.includes(index)) void speak(pair.ko);
    tap({ type: 'ko', index });
  }

  function itemClass(selected: boolean, matched: boolean, wrong: boolean): string {
    let c = 'tile match-item';
    if (matched) c += ' matched';
    else if (wrong) c += ' wrong';
    else if (selected) c += ' selected';
    return c;
  }

  return (
    <div className="exercise match-pairs">
      <p className="exercise-instruction">{exercise.instruction ?? DEFAULT_INSTRUCTIONS.match_pairs}</p>

      <div className="match-columns">
        <div className="match-column" role="group" aria-label="Korean">
          {state.koOrder.map((i) => {
            const matched = state.matchedKo.includes(i);
            const selected = state.selectedKo === i;
            return (
              <button
                key={i}
                type="button"
                lang="ko"
                className={
                  marking
                    ? `${itemClass(selected, matched, state.wrong?.ko === i)} marking${hl?.isSaved(exercise.pairs[i]?.ko ?? '') ? ' saved' : ''}`
                    : itemClass(selected, matched, state.wrong?.ko === i)
                }
                aria-pressed={selected}
                aria-haspopup={marking ? 'dialog' : undefined}
                disabled={!marking && (matched || answered)}
                onClick={(e) => tapKo(i, e.currentTarget)}
              >
                {exercise.pairs[i]?.ko}
              </button>
            );
          })}
        </div>
        <div className="match-column" role="group" aria-label="English">
          {state.enOrder.map((i) => {
            const matched = state.matchedEn.includes(i);
            const selected = state.selectedEn === i;
            return (
              <button
                key={i}
                type="button"
                lang="en"
                className={itemClass(selected, matched, state.wrong?.en === i)}
                aria-pressed={selected}
                disabled={matched || answered}
                onClick={() => tap({ type: 'en', index: i })}
              >
                {exercise.pairs[i]?.en}
              </button>
            );
          })}
        </div>
      </div>

      <p className="match-status muted" aria-live="polite">
        {state.mistakes === 0 ? '' : state.mistakes === 1 ? '1 mistake' : `${state.mistakes} mistakes`}
      </p>
    </div>
  );
}
