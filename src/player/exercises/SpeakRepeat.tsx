import { useEffect, useState } from 'react';
import type { SpeakRepeatExercise } from '../../lib/lesson/types.ts';
import { speak, stopSpeaking } from '../../lib/audio/speak.ts';
import { DEFAULT_INSTRUCTIONS, type ExerciseProps } from '../contract.ts';
import { KoText } from '../words/KoText.tsx';
import { SpeakControls } from './SpeakControls.tsx';
import './SpeakRepeat.css';

const NORMAL_RATE = 0.9;
const SLOW_RATE = 0.6;

function SpeakerIcon({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M4 9v6h4l5 4V5L8 9H4z" fill="currentColor" />
      <path
        d="M16 8.5a4.5 4.5 0 0 1 0 7M18.5 6a8 8 0 0 1 0 12"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}

/** Hear a Korean sentence, then say it. */
export function SpeakRepeat({ exercise, onAnswer, answered }: ExerciseProps<SpeakRepeatExercise>) {
  const { ko, en } = exercise;
  // Don't auto-play when the exercise is shown again after it was answered.
  const [answeredAtMount] = useState(answered);
  // While the mic is open or Gemini is checking, the play buttons are off (spec §3.6.4).
  const [busy, setBusy] = useState(false);

  // Audio is unlocked by the lesson's Start tap, so playing on mount is allowed.
  // The cleanup stops it when the learner moves on (and keeps StrictMode to one play).
  useEffect(() => {
    if (answeredAtMount) return;
    void speak(ko, { rate: NORMAL_RATE });
    return () => stopSpeaking();
  }, [ko, answeredAtMount]);

  return (
    <div className="exercise speak-repeat">
      <p className="exercise-instruction">{exercise.instruction ?? DEFAULT_INSTRUCTIONS.speak_repeat}</p>

      <div className="speak-repeat-card">
        <KoText as="p" text={ko} className="ko-big" />
        <p className="en-gloss">{en}</p>
      </div>

      <div className="speak-repeat-audio">
        <button
          type="button"
          disabled={busy}
          className="audio-button large speak-repeat-play"
          onClick={() => void speak(ko, { rate: NORMAL_RATE })}
          aria-label="Play again"
        >
          <SpeakerIcon size={30} />
        </button>
        <button
          type="button"
          disabled={busy}
          className="audio-button"
          onClick={() => void speak(ko, { rate: SLOW_RATE })}
          aria-label="Play slowly"
        >
          Slow
        </button>
      </div>

      <SpeakControls expected={[ko]} onResult={onAnswer} disabled={answered} onBusyChange={setBusy} />
    </div>
  );
}
