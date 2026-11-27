import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';
import type { Exercise } from '../lib/lesson/types.ts';
import { correctAnswerParts, type ExerciseResult } from './contract.ts';
import { LangText } from './LangText.tsx';
import { KoText } from './words/KoText.tsx';

const FORMAL_PREFIX = 'Formal way:';

export interface FeedbackBarProps {
  exercise: Exercise;
  result: ExerciseResult;
  onContinue: () => void;
  /** The four flag buttons, shown above Continue. */
  flags?: ReactNode;
  /** Opens the More sheet. The More button is hidden when absent. */
  onMore?: () => void;
}

/** The title after an answer, taking Help into account. */
function titleFor(result: ExerciseResult, exercise?: Exercise): string {
  const level = result.detail?.help_level;
  const spoken = exercise?.type === 'speak_repeat' || exercise?.type === 'speak_respond';
  if (result.helped && level === 2) return 'Answered with help';
  // "Skip, I said it" / "I said it" (PLAN §18): not checked, counts like helped.
  if (spoken && result.correct && result.selfGraded) return 'Marked as said';
  if (result.correct && result.partial) return spoken ? 'Right, on another try' : 'Right, after a small fix';
  if (result.correct) return result.helped ? 'Correct, with a hint' : 'Correct!';
  return 'Not quite';
}

/** Shows a "Formal way: ..." tip with the prefix in bold. */
function FormalTip({ text }: { text: string }) {
  const rest = text.startsWith(FORMAL_PREFIX) ? text.slice(FORMAL_PREFIX.length).trim() : text;
  return (
    <p className="feedback-tip">
      <strong>{FORMAL_PREFIX}</strong> <KoText text={rest} className="ko" />
    </p>
  );
}

/**
 * The bar shown after an answer: right/wrong, the correct answer, tips and
 * Continue. A new_word card has no right/wrong, so it only shows its tips.
 */
export function FeedbackBar({ exercise, result, onContinue, flags, onMore }: FeedbackBarProps) {
  const isNewWord = exercise.type === 'new_word';
  const state = isNewWord ? 'info' : result.correct ? 'correct' : 'wrong';
  const continueRef = useRef<HTMLButtonElement>(null);

  // Enter continues even when focus has moved off the Continue button (desktop).
  useEffect(() => {
    function onKey(e: globalThis.KeyboardEvent) {
      if (e.key !== 'Enter' || e.repeat || e.defaultPrevented || e.isComposing) return;
      const target = e.target instanceof Element ? e.target : null;
      if (target?.closest('button, a, input, textarea, select, [contenteditable="true"], [role="dialog"]')) return;
      // A sheet (More) is open over the bar.
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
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
          <p className={`feedback-title ${state === 'correct' ? 'anim-correct' : 'anim-wrong'}`}>
            <span className={state === 'correct' ? 'feedback-icon burst' : 'feedback-icon'}>
              <FeedbackIcon correct={state === 'correct'} />
            </span>
            {titleFor(result, exercise)}
          </p>
        )}
        {state === 'wrong' && (
          <p className="feedback-answer">
            <span className="feedback-label">Correct answer:</span>{' '}
            <span className="feedback-answer-text">
              <LangText parts={correctAnswerParts(exercise)} markable />
            </span>
          </p>
        )}
        {result.note && <p className="feedback-note">{result.note}</p>}
        {!isNewWord && exercise.tip && <p className="feedback-tip">{exercise.tip}</p>}
        {exercise.formal_tip && <FormalTip text={exercise.formal_tip} />}
      </div>
      {/* Outside the scrolling text, so a long answer or tip never pushes the
          buttons out of reach. */}
      <div className="feedback-actions">
        {flags}
        {onMore && (
          <button
            type="button"
            className="button feedback-more"
            aria-haspopup="dialog"
            onClick={(e) => {
              // Safari does not focus a tapped button. Focus it so the sheet can give focus back on close.
              e.currentTarget.focus();
              onMore();
            }}
          >
            <MoreIcon />
            More
          </button>
        )}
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

function MoreIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <circle cx="5" cy="12" r="2" fill="currentColor" />
      <circle cx="12" cy="12" r="2" fill="currentColor" />
      <circle cx="19" cy="12" r="2" fill="currentColor" />
    </svg>
  );
}
