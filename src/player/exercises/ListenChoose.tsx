import { useEffect, useMemo, useState } from 'react';
import type { ListenChooseExercise } from '../../lib/lesson/types.ts';
import { speak, stopSpeaking } from '../../lib/audio/speak.ts';
import { playSfx } from '../../lib/audio/sfx.ts';
import { DEFAULT_INSTRUCTIONS, type ExerciseProps } from '../contract.ts';
import { KoText } from '../words/KoText.tsx';
import { ChoiceOption } from './ChoiceOption.tsx';
import { seededOrder } from './seededShuffle.ts';
import './ListenChoose.css';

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

/** Hear a Korean sentence, pick its English meaning. */
export function ListenChoose({ exercise, onAnswer, answered, result }: ExerciseProps<ListenChooseExercise>) {
  const { id, audio_ko, options, answer } = exercise;
  const order = useMemo(() => seededOrder(options.length, id), [options.length, id]);
  const [selected, setSelected] = useState<number | null>(null);
  // Don't auto-play when the exercise is shown again after it was answered.
  const [answeredAtMount] = useState(answered);

  // Audio is unlocked by the lesson's Start tap, so playing on mount is allowed.
  // The cleanup stops it when the learner moves on (and keeps StrictMode to one play).
  useEffect(() => {
    if (answeredAtMount) return;
    void speak(audio_ko, { rate: NORMAL_RATE });
    return () => stopSpeaking();
  }, [audio_ko, answeredAtMount]);

  // The chosen option: local state, or recovered from the reported result.
  const chosen =
    selected ?? (answered && result ? options.findIndex((o) => o.en === result.answer) : -1);

  function check() {
    if (answered || selected === null) return;
    const option = options[selected];
    if (!option) return;
    onAnswer({ correct: selected === answer, answer: option.en });
    const correctKo = options[answer]?.ko ?? audio_ko;
    void speak(correctKo, { rate: NORMAL_RATE });
  }

  return (
    <div className="exercise listen-choose">
      <p className="exercise-instruction">{exercise.instruction ?? DEFAULT_INSTRUCTIONS.listen_choose}</p>

      <div className="listen-choose-audio">
        <button
          type="button"
          className="audio-button large listen-choose-play"
          onClick={() => void speak(audio_ko, { rate: NORMAL_RATE })}
          aria-label="Play again"
        >
          <SpeakerIcon size={34} />
        </button>
        <button
          type="button"
          className="audio-button"
          onClick={() => void speak(audio_ko, { rate: SLOW_RATE })}
          aria-label="Play slowly"
        >
          Slow
        </button>
      </div>

      <div className="choices" role="radiogroup" aria-label="Meaning">
        {order.map((i) => {
          const option = options[i];
          if (!option) return null;
          let state = '';
          if (answered) {
            if (i === answer) state = ' correct';
            else if (i === chosen) state = ' wrong';
          } else if (i === selected) {
            state = ' selected';
          }
          return (
            <ChoiceOption
              key={i}
              checked={i === (answered ? chosen : selected)}
              className={`choice${state}`}
              disabled={answered}
              onSelect={() => {
                playSfx('select');
                setSelected(i);
              }}
            >
              <span className="listen-choose-option">
                <span>{option.en}</span>
                {answered && (i === answer || i === chosen) && (
                  <KoText text={option.ko} className="listen-choose-ko" />
                )}
              </span>
            </ChoiceOption>
          );
        })}
      </div>

      {/* The Korean is only shown once answered, so it never gives the answer away.
          Outside the option buttons, so its words can be marked (PLAN §17). */}
      {answered && (
        <p className="listen-choose-heard">
          <span className="listen-choose-heard-label">You heard: </span>
          <KoText text={audio_ko} className="ko-sentence" />
        </p>
      )}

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
