// translate_type: type the Korean (writing, PLAN §9).
// IME-safe (PLAN §5): the input is uncontrolled, nothing is graded while the
// Korean keyboard is composing, Enter only checks outside composition, and the
// value is read from the input at check time.
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { DEFAULT_INSTRUCTIONS, type ExerciseProps } from '../contract.ts';
import type { TranslateTypeExercise } from '../../lib/lesson/types.ts';
import { gradeTyped } from '../../lib/grading/index.ts';
import { PcKoreanKeyboard } from '../../components/KoreanKeyboard/index.ts';
import './TranslateType.css';

/** PCs with a mouse: focus the field at once. (On iPhone the keyboard only opens from a tap.) */
function isFinePointer(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(hover: hover) and (pointer: fine)').matches;
}

export function TranslateType({ exercise, onAnswer, answered }: ExerciseProps<TranslateTypeExercise>) {
  const inputRef = useRef<HTMLInputElement>(null);
  const composingRef = useRef(false);
  const [hasText, setHasText] = useState(false);
  const [showHint, setShowHint] = useState(false);

  useEffect(() => {
    if (isFinePointer()) inputRef.current?.focus();
  }, []);

  function check() {
    if (answered) return;
    const input = inputRef.current;
    const value = input?.value ?? '';
    if (value.trim() === '') return;
    const grade = gradeTyped(value, [exercise.answer_ko, ...(exercise.accepted_ko ?? [])]);
    // Close the iPhone keyboard so the feedback bar is visible.
    input?.blur();
    onAnswer({ correct: grade.correct, answer: value, note: grade.note });
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key !== 'Enter') return;
    // Enter that commits a Hangul syllable is part of composition, not a submit.
    if (e.nativeEvent.isComposing || e.keyCode === 229 || composingRef.current) return;
    e.preventDefault();
    check();
  }

  return (
    <div className="exercise translate-type">
      <p className="exercise-instruction">{exercise.instruction ?? DEFAULT_INSTRUCTIONS.translate_type}</p>

      <p className="translate-type-prompt" lang="en">
        {exercise.prompt_en}
      </p>

      <input
        ref={inputRef}
        className="answer-input"
        type="text"
        lang="ko"
        inputMode="text"
        autoComplete="off"
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        enterKeyHint="done"
        aria-label="Your answer in Korean"
        placeholder="Type in Korean"
        readOnly={answered}
        onCompositionStart={() => {
          composingRef.current = true;
        }}
        onCompositionEnd={(e) => {
          composingRef.current = false;
          setHasText(e.currentTarget.value.trim() !== '');
        }}
        onInput={(e) => setHasText(e.currentTarget.value.trim() !== '')}
        onKeyDown={onKeyDown}
      />
      {/* PCs with a mouse and no touch: on-screen 2-beolsik keyboard + physical key
          mapping (PLAN §6). Its Enter = Check; grading still reads the input. */}
      <PcKoreanKeyboard inputRef={inputRef} onEnter={check} disabled={answered} />

      {exercise.hint && !answered && (
        <div className="translate-type-hint">
          <button
            type="button"
            className="translate-type-hint-toggle"
            aria-expanded={showHint}
            onClick={() => setShowHint((v) => !v)}
          >
            {showHint ? 'Hide hint' : 'Show hint'}
          </button>
          {showHint && <p className="translate-type-hint-text">{exercise.hint}</p>}
        </div>
      )}

      {answered ? (
        <p className="translate-type-answer">
          <span className="translate-type-answer-label">Answer: </span>
          <span className="ko-sentence" lang="ko">
            {exercise.answer_ko}
          </span>
        </p>
      ) : (
        <div className="action-bar">
          <button
            type="button"
            className="button primary"
            disabled={!hasText}
            // The tap ends any composition first; check() then reads the input's value.
            onClick={check}
          >
            Check
          </button>
        </div>
      )}
    </div>
  );
}
