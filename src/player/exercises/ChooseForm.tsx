import { useState } from 'react';
import type { ChooseFormExercise } from '../../lib/lesson/types.ts';
import { playSfx } from '../../lib/audio/sfx.ts';
import { DEFAULT_INSTRUCTIONS, type ExerciseProps } from '../contract.ts';
import { KoText } from '../words/KoText.tsx';
import { splitAtBlank } from './textParts.ts';
import './ChooseForm.css';

/** Pick the right ending or particle for the blank. Options keep their given order. */
export function ChooseForm({ exercise, onAnswer, answered, result }: ExerciseProps<ChooseFormExercise>) {
  const { sentence_ko, sentence_en, options, answer, explanation } = exercise;
  const { before, after } = splitAtBlank(sentence_ko);
  const [selected, setSelected] = useState<number | null>(null);

  // The chosen option: local state, or recovered from the reported result.
  const chosen = selected ?? (answered && result ? options.indexOf(result.answer) : -1);
  const chosenText = chosen >= 0 ? (options[chosen] ?? '') : '';
  const isRight = chosen === answer;

  let blankClass = 'choose-form-blank';
  if (answered) blankClass += chosenText ? (isRight ? ' correct' : ' wrong') : '';
  else if (chosenText) blankClass += ' filled';

  function check() {
    if (answered || selected === null) return;
    const option = options[selected];
    if (option === undefined) return;
    onAnswer({ correct: selected === answer, answer: option });
  }

  return (
    <div className="exercise choose-form">
      <p className="exercise-instruction">{exercise.instruction ?? DEFAULT_INSTRUCTIONS.choose_form}</p>

      <div className="choose-form-sentence">
        <p className="ko-sentence" lang="ko">
          {before && <KoText text={before} bare />}
          <span key={chosenText} className={blankClass} aria-label={chosenText ? undefined : 'blank'}>
            {chosenText || <>&nbsp;</>}
          </span>
          {after && <KoText text={after} bare />}
        </p>
        <p className="en-gloss">{sentence_en}</p>
      </div>

      <div className="choices choose-form-options" role="radiogroup" aria-label="Forms">
        {options.map((option, i) => {
          let state = '';
          if (answered) {
            if (i === answer) state = ' correct';
            else if (i === chosen) state = ' wrong';
          } else if (i === selected) {
            state = ' selected';
          }
          return (
            <button
              key={i}
              type="button"
              role="radio"
              aria-checked={i === chosen}
              className={`choice${state}`}
              lang="ko"
              disabled={answered}
              onClick={() => {
                playSfx('select');
                setSelected(i);
              }}
            >
              {option}
            </button>
          );
        })}
      </div>

      {answered && explanation && <p className="choose-form-explanation">{explanation}</p>}

      {!answered && (
        <div className="action-bar">
          <button type="button" className="button primary" disabled={selected === null} onClick={check}>
            Check
          </button>
        </div>
      )}
    </div>
  );
}
