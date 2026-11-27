import { useEffect, useState } from 'react';
import type { SpeakRespondExercise } from '../../lib/lesson/types.ts';
import { speak, stopSpeaking } from '../../lib/audio/speak.ts';
import { DEFAULT_INSTRUCTIONS, type ExerciseProps } from '../contract.ts';
import { KoText } from '../words/KoText.tsx';
import { SpeakControls } from './SpeakControls.tsx';
import './SpeakRespond.css';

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

/** Hear a question or prompt, answer it out loud. */
export function SpeakRespond({ exercise, onAnswer, answered }: ExerciseProps<SpeakRespondExercise>) {
  const { prompt_ko, prompt_en, expected_ko, model_answer_ko } = exercise;
  const [showExample, setShowExample] = useState(false);
  // Don't auto-play when the exercise is shown again after it was answered.
  const [answeredAtMount] = useState(answered);
  // While the mic is open or Gemini is checking, the play buttons are off (spec §3.6.4).
  const [busy, setBusy] = useState(false);

  // Audio is unlocked by the lesson's Start tap, so playing on mount is allowed.
  useEffect(() => {
    if (answeredAtMount) return;
    void speak(prompt_ko, { rate: NORMAL_RATE });
    return () => stopSpeaking();
  }, [prompt_ko, answeredAtMount]);

  function toggleExample() {
    const next = !showExample;
    setShowExample(next);
    if (next && !busy) void speak(model_answer_ko, { rate: NORMAL_RATE });
    else stopSpeaking();
  }

  return (
    <div className="exercise speak-respond">
      <p className="exercise-instruction">{exercise.instruction ?? DEFAULT_INSTRUCTIONS.speak_respond}</p>

      <div className="speak-respond-prompt">
        <div className="speak-respond-text">
          <KoText as="p" text={prompt_ko} className="ko-big" />
          <p className="en-gloss">{prompt_en}</p>
        </div>
        <div className="speak-respond-audio">
          <button
            type="button"
            disabled={busy}
            className="audio-button large"
            onClick={() => void speak(prompt_ko, { rate: NORMAL_RATE })}
            aria-label="Play the question again"
          >
            <SpeakerIcon size={26} />
          </button>
          <button
            type="button"
            disabled={busy}
            className="audio-button"
            onClick={() => void speak(prompt_ko, { rate: SLOW_RATE })}
            aria-label="Play the question slowly"
          >
            Slow
          </button>
        </div>
      </div>

      <div className="speak-respond-example">
        <button
          type="button"
          className="button speak-respond-toggle"
          aria-expanded={showExample}
          aria-controls={`${exercise.id}-example`}
          onClick={toggleExample}
        >
          {showExample ? 'Hide the example answer' : 'Show an example answer'}
        </button>
        {showExample && (
          <div className="speak-respond-model" id={`${exercise.id}-example`}>
            <KoText as="p" text={model_answer_ko} className="ko-sentence" />
            <button
              type="button"
              disabled={busy}
              className="audio-button"
              onClick={() => void speak(model_answer_ko, { rate: NORMAL_RATE })}
              aria-label="Play the example answer"
            >
              <SpeakerIcon size={20} />
            </button>
          </div>
        )}
      </div>

      <SpeakControls expected={expected_ko} onResult={onAnswer} disabled={answered} onBusyChange={setBusy} />
    </div>
  );
}
