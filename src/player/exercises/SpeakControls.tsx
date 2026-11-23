// "Answer by voice" controls shared by the speaking exercises.
// Today the learner grades themself. Step 6 replaces the inside of this
// component with speech recognition (Safari ko-KR, then Gemini), keeping the
// same props: it compares the transcript with `expected` and reports the result.
import { useState } from 'react';
import type { ExerciseResult } from '../contract.ts';
import './SpeakControls.css';

export interface SpeakControlsProps {
  /** Every accepted answer in Korean (the best match is used once recognition exists). */
  expected: string[];
  /** Called once, when the learner has answered. */
  onResult: (r: ExerciseResult) => void;
  /** True once the exercise is answered: the buttons go read-only. */
  disabled: boolean;
}

export function SpeakControls({ onResult, disabled }: SpeakControlsProps) {
  // Guards against a double tap before the player marks the exercise answered.
  const [reported, setReported] = useState(false);
  const locked = disabled || reported;

  function report(correct: boolean) {
    if (locked) return;
    setReported(true);
    onResult({ correct, answer: '', selfGraded: true });
  }

  return (
    <div className="speak-controls">
      <div className="action-bar">
        <button type="button" className="button" disabled={locked} onClick={() => report(false)}>
          I couldn't
        </button>
        <button type="button" className="button primary" disabled={locked} onClick={() => report(true)}>
          I said it
        </button>
      </div>
      <p className="speak-controls-note">Speech checking comes soon.</p>
    </div>
  );
}
