// translate_type: type the Korean (writing, PLAN §9).
// IME-safe (PLAN §5): the input is uncontrolled, nothing is graded while the
// Korean keyboard is composing, Enter only checks outside composition, and the
// value is read from the input at check time.
// Half right (PLAN §17): an answer wrong only by small slips shows the answer
// with the wrong syllables marked; the learner's text stays in the field to
// fix and check again. Right after a fix is reported with partial: true; after
// 3 tries the answer is shown and it counts as wrong. The hint is Help's first
// step (no "Show hint" here any more).
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { DEFAULT_INSTRUCTIONS, type ExerciseProps, type ExerciseResult } from '../contract.ts';
import type { TranslateTypeExercise } from '../../lib/lesson/types.ts';
import { ALMOST_NOTE, gradeTyped } from '../../lib/grading/index.ts';
import { playSfx } from '../../lib/audio/sfx.ts';
import { PcKoreanKeyboard } from '../../components/KoreanKeyboard/index.ts';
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

/** PCs with a mouse: focus the field at once. (On iPhone the keyboard only opens from a tap.) */
function isFinePointer(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(hover: hover) and (pointer: fine)').matches;
}

/** Restarts a CSS animation class on an element. */
function replay(el: HTMLElement | null, cls: string) {
  if (!el) return;
  el.classList.remove(cls);
  void el.offsetWidth;
  el.classList.add(cls);
}

export function TranslateType({ exercise, onAnswer, answered }: ExerciseProps<TranslateTypeExercise>) {
  const inputRef = useRef<HTMLInputElement>(null);
  const composingRef = useRef(false);
  const bankRef = useRef<Bank | null>(null);
  const [hasText, setHasText] = useState(false);
  const [typing, setTyping] = useState<TypingState>(INITIAL_TYPING);

  useEffect(() => {
    if (isFinePointer()) inputRef.current?.focus();
  }, []);

  function check() {
    if (answered) return;
    const input = inputRef.current;
    const value = input?.value ?? '';
    if (value.trim() === '') return;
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

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key !== 'Enter') return;
    // Enter that commits a Hangul syllable is part of composition, not a submit.
    if (e.nativeEvent.isComposing || e.keyCode === 229 || composingRef.current) return;
    e.preventDefault();
    check();
  }

  const almost = !answered ? typing.almost : null;

  return (
    <div className="exercise translate-type">
      <p className="exercise-instruction">{exercise.instruction ?? DEFAULT_INSTRUCTIONS.translate_type}</p>

      <p className="translate-type-prompt" lang="en">
        {exercise.prompt_en}
      </p>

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
            // The tap ends any composition first; check() then reads the input's value.
            onClick={check}
          >
            {almost ? 'Check again' : 'Check'}
          </button>
        </div>
      )}
    </div>
  );
}
