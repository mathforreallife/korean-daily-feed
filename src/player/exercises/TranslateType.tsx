// translate_type: type the Korean (writing, PLAN §9).
// IME-safe (PLAN §5, KoreanTextInput): the input is uncontrolled, Enter only
// checks outside composition, and Check first ends any composition (iOS doesn't
// on a button tap), then reads the value in NFC. The field, the Almost box and
// Check stay above the iPhone keyboard.
// Half right (PLAN §17): an answer wrong only by small slips shows the answer
// with the wrong syllables marked; the learner's text stays in the field to
// fix and check again. Right after a fix is reported with partial: true; after
// 3 tries the answer is shown and it counts as wrong. The hint is Help's first
// step (no "Show hint" here any more).
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { DEFAULT_INSTRUCTIONS, type ExerciseProps, type ExerciseResult } from '../contract.ts';
import type { TranslateTypeExercise } from '../../lib/lesson/types.ts';
import { ALMOST_NOTE, gradeTyped } from '../../lib/grading/index.ts';
import { playSfx } from '../../lib/audio/sfx.ts';
import { KoreanTextInput, isPcKeyboardDevice, type KoreanFieldHandle } from '../../components/KoreanKeyboard/index.ts';
import { loadBank, type Bank } from '../bank.ts';
import { KoText } from '../words/KoText.tsx';
import {
  INITIAL_TYPING,
  MAX_TYPING_TRIES,
  missedWordRefs,
  misspelledWords,
  typingStep,
  type TypingState,
} from './typing.ts';
import './TranslateType.css';

/** Restarts a CSS animation class on an element. */
function replay(el: HTMLElement | null, cls: string) {
  if (!el) return;
  el.classList.remove(cls);
  void el.offsetWidth;
  el.classList.add(cls);
}

export function TranslateType({ exercise, onAnswer, answered }: ExerciseProps<TranslateTypeExercise>) {
  const fieldRef = useRef<KoreanFieldHandle>(null);
  const workRef = useRef<HTMLDivElement>(null);
  const bankRef = useRef<Bank | null>(null);
  const [hasText, setHasText] = useState(false);
  const [typing, setTyping] = useState<TypingState>(INITIAL_TYPING);

  // PCs with a mouse: focus the field at once. (On iPhone the keyboard only opens from a tap.)
  useEffect(() => {
    if (isPcKeyboardDevice()) fieldRef.current?.focus();
  }, []);

  // A retry puts the Almost box above the field: scroll it all back above the iPhone keyboard
  // (on a PC: back inside the window, so Check again isn't pushed off the bottom).
  useLayoutEffect(() => {
    if (typing.tries > 0) fieldRef.current?.keepInView();
  }, [typing.tries]);

  function check() {
    if (answered) return;
    const field = fieldRef.current;
    const input = field?.element ?? null;
    // Ends any composition first (the last syllable is in), then reads the value in NFC.
    const value = (field?.commit() ?? '').trim();
    if (value === '') return;
    const grade = gradeTyped(value, [exercise.answer_ko, ...(exercise.accepted_ko ?? [])]);
    const step = typingStep(typing, value, grade);
    setTyping(step.state);

    if (step.kind === 'retry') {
      // Keep the text and the keyboard: the learner fixes the slip and checks again.
      playSfx('almost');
      replay(input, 'anim-almost');
      input?.focus();
      // The word bank names the misspelled word if it ends up wrong.
      if (!bankRef.current) {
        loadBank().then(
          (b) => {
            bankRef.current = b;
          },
          () => {},
        );
      }
      return;
    }

    let result: ExerciseResult = step.result;
    if (!result.correct && step.state.almost) {
      const refs = missedWordRefs(misspelledWords(step.state.almost.diff), exercise.refs, bankRef.current?.index ?? null);
      if (refs.length > 0) result = { ...result, missedRefs: refs };
    }
    // Close the iPhone keyboard so the feedback bar is visible.
    input?.blur();
    onAnswer(result);
  }

  const almost = !answered ? typing.almost : null;

  return (
    <div className="exercise translate-type">
      <p className="exercise-instruction">{exercise.instruction ?? DEFAULT_INSTRUCTIONS.translate_type}</p>

      <p className="translate-type-prompt" lang="en">
        {exercise.prompt_en}
      </p>

      {/* Kept together above the iPhone keyboard: the Almost box, the field, the PC keyboard and Check. */}
      <div ref={workRef} className="translate-type-work">
        {almost && (
          <div key={typing.tries} className="translate-type-almost anim-almost" role="status">
            <p className="translate-type-almost-title">
              {typing.lastWrong ? 'Not quite. Look at the answer and try again.' : ALMOST_NOTE}
            </p>
            <p className="translate-type-almost-answer ko-sentence" lang="ko">
              {almost.diff.length > 0
                ? almost.diff.map((run, i) =>
                    run.wrong ? (
                      <mark key={i} className="typing-slip">
                        {run.text}
                      </mark>
                    ) : (
                      <span key={i}>{run.text}</span>
                    ),
                  )
                : almost.closest}
            </p>
            <p className="translate-type-tries muted">
              Try {Math.min(typing.tries + 1, MAX_TYPING_TRIES)} of {MAX_TYPING_TRIES}
            </p>
          </div>
        )}

        <KoreanTextInput
          ref={fieldRef}
          className="answer-input"
          aria-label="Your answer in Korean"
          placeholder="Type in Korean"
          readOnly={answered}
          mappingKey="answer"
          keepInView={() => workRef.current}
          onSubmit={() => check()}
          onCompositionEnd={(e) => setHasText(e.currentTarget.value.trim() !== '')}
          onInput={(e) => setHasText(e.currentTarget.value.trim() !== '')}
        />
        {answered ? (
          <p className="translate-type-answer">
            <span className="translate-type-answer-label">Answer: </span>
            <KoText text={exercise.answer_ko} className="ko-sentence" />
          </p>
        ) : (
          <div className="action-bar">
            <button
              type="button"
              className="button primary"
              disabled={!hasText}
              // check() ends any composition itself (an iPhone tap on a button doesn't).
              onClick={check}
            >
              {almost ? 'Check again' : 'Check'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
