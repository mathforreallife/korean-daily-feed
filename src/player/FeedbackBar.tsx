import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';
import type { Exercise } from '../lib/lesson/types.ts';
import { correctAnswerParts, type ExerciseResult } from './contract.ts';

const FORMAL_PREFIX = 'Formal way:';

export interface FeedbackBarProps {
  exercise: Exercise;
  result: ExerciseResult;
  onContinue: () => void;
  /** The three flag buttons, shown above Continue. */
  flags?: ReactNode;
}

/** Shows a "Formal way: ..." tip with the prefix in bold. */
function FormalTip({ text }: { text: string }) {
  const rest = text.startsWith(FORMAL_PREFIX) ? text.slice(FORMAL_PREFIX.length).trim() : text;
  return (
    <p className="feedback-tip">
      <strong>{FORMAL_PREFIX}</strong>{' '}
      <span lang="ko" className="ko">
        {rest}
      </span>
    </p>
  );
}

/**
 * The bar shown after an answer: right/wrong, the correct answer, tips and
 * Continue. A new_word card has no right/wrong, so it only shows its tips.
 */
export function FeedbackBar({ exercise, result, onContinue, flags }: FeedbackBarProps) {
  const isNewWord = exercise.type === 'new_word';
  const state = isNewWord ? 'info' : result.correct ? 'correct' : 'wrong';
  const continueRef = useRef<HTMLButtonElement>(null);

  // Enter continues even when focus has moved off the Continue button (desktop).
  useEffect(() => {
    function onKey(e: globalThis.KeyboardEvent) {
      if (e.key !== 'Enter' || e.repeat || e.defaultPrevented || e.isComposing) return;
      const target = e.target instanceof Element ? e.target : null;
      if (target?.closest('button, a, input, textarea, select, [contenteditable="true"]')) return;
      e.preventDefault();
      continueRef.current?.click();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  function onKeyDown(e: KeyboardEvent<HTMLButtonElement>) {
    // A held-down Enter from the Check button must not skip straight past the feedback.
    if (e.key === 'Enter' && e.repeat) e.preventDefault();
  }

  return (
    <div className={`feedback-bar ${state}`} role="status" aria-live="polite">
      <div className="feedback-inner">
        {state !== 'info' && (
          <p className="feedback-title">
            <FeedbackIcon correct={state === 'correct'} />
            {state === 'correct' ? 'Correct!' : 'Not quite'}
          </p>
        )}
        {state === 'wrong' && (
          <p className="feedback-answer">
            <span className="feedback-label">Correct answer:</span>{' '}
            <span className="feedback-answer-text">
              {correctAnswerParts(exercise).map((part, i) =>
                part.lang === 'ko' ? (
                  <span key={i} lang="ko" className="ko">
                    {part.text}
                  </span>
                ) : (
                  <span key={i} lang="en">
                    {part.text}
                  </span>
                ),
              )}
            </span>
          </p>
        )}
        {result.note && <p className="feedback-note">{result.note}</p>}
        {!isNewWord && exercise.tip && <p className="feedback-tip">{exercise.tip}</p>}
        {exercise.formal_tip && <FormalTip text={exercise.formal_tip} />}
        {flags}
        <button
          type="button"
          ref={continueRef}
          className="button primary feedback-continue"
          autoFocus
          onClick={onContinue}
          onKeyDown={onKeyDown}
        >
          Continue
        </button>
      </div>
    </div>
  );
}

function FeedbackIcon({ correct }: { correct: boolean }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <circle cx="12" cy="12" r="11" fill="currentColor" />
      {correct ? (
        <path
          d="M7 12.5l3.2 3.2L17 9"
          fill="none"
          stroke="var(--bg)"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ) : (
        <path d="M8.5 8.5l7 7M15.5 8.5l-7 7" fill="none" stroke="var(--bg)" strokeWidth="2.4" strokeLinecap="round" />
      )}
    </svg>
  );
}
