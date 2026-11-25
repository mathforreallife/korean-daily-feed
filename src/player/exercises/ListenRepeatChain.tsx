import { useEffect, useRef, useState } from 'react';
import type { ListenRepeatChainExercise } from '../../lib/lesson/types.ts';
import { speak, stopSpeaking, unlockAudio } from '../../lib/audio/speak.ts';
import { DEFAULT_INSTRUCTIONS, type ExerciseProps } from '../contract.ts';
import { KoText } from '../words/KoText.tsx';
import { createChainRunner, DEFAULT_PAUSE_SECONDS, type ChainPhase, type ChainPosition, type ChainRunner } from './chainRunner.ts';
import './ListenRepeatChain.css';

type Status = 'idle' | 'running' | 'paused' | 'done';

const PHASE_LABEL: { readonly [P in ChainPhase]: string } = {
  en: 'Listen',
  ko: 'Listen',
  repeat: 'Your turn: say it',
  again: 'Listen again',
};

function CheckIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path
        d="M5 12.5l4.5 4.5L19 7.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * Hands-free listen and repeat: for each step it says the English, then the
 * Korean, waits for the learner to repeat, then says the Korean again.
 */
export function ListenRepeatChain({ exercise, onAnswer, answered }: ExerciseProps<ListenRepeatChainExercise>) {
  const { steps } = exercise;
  const pauseSeconds = exercise.pause_seconds ?? DEFAULT_PAUSE_SECONDS;
  const [status, setStatus] = useState<Status>(answered ? 'done' : 'idle');
  const [position, setPosition] = useState<ChainPosition | null>(null);

  // The finished run reports through the latest props, not the ones it started with.
  const finish = useRef<() => void>(() => {});
  useEffect(() => {
    finish.current = () => {
      if (!answered) onAnswer({ correct: true, answer: '', selfGraded: true });
    };
  }, [answered, onAnswer]);

  // One runner per exercise. It lives in a ref because it is only used from
  // tap handlers; the cleanup stops the run and any speech when moving on.
  const runner = useRef<ChainRunner | null>(null);
  useEffect(() => {
    const r = createChainRunner({
      steps,
      pauseMs: pauseSeconds * 1000,
      say: (text, lang) => speak(text, lang === 'en-US' ? { lang, rate: 1 } : { lang }),
      silence: stopSpeaking,
      onPosition: (p) => setPosition({ ...p }),
      onDone: () => {
        setStatus('done');
        finish.current();
      },
    });
    runner.current = r;
    return () => {
      r.stop();
      if (runner.current === r) runner.current = null;
    };
  }, [steps, pauseSeconds]);

  function start() {
    unlockAudio();
    setStatus('running');
    runner.current?.start();
  }

  function pause() {
    runner.current?.pause();
    setStatus('paused');
  }

  function resume() {
    unlockAudio();
    setStatus('running');
    runner.current?.resume();
  }

  function stop() {
    runner.current?.stop();
    setPosition(null);
    setStatus(answered ? 'done' : 'idle');
  }

  const active = status === 'running' || status === 'paused';
  const current = active && position && position.step < steps.length ? position : null;
  const shownStep = current ? current.step + 1 : status === 'done' ? steps.length : 0;

  return (
    <div className="exercise listen-repeat-chain">
      <p className="exercise-instruction">{exercise.instruction ?? DEFAULT_INSTRUCTIONS.listen_repeat_chain}</p>

      <div className="lrc-status" aria-live="polite">
        <span className="lrc-progress">
          {shownStep}/{steps.length}
        </span>
        <span className="lrc-phase">
          {status === 'done' ? (
            <span className="lrc-done">
              <CheckIcon /> Done
            </span>
          ) : status === 'paused' ? (
            'Paused'
          ) : current ? (
            PHASE_LABEL[current.phase]
          ) : (
            'Tap Start, then repeat each sentence out loud.'
          )}
        </span>
      </div>

      <ol className="lrc-steps">
        {steps.map((step, i) => {
          const isCurrent = current?.step === i;
          const isPast = (current ? i < current.step : false) || status === 'done';
          const cls = `lrc-step${isCurrent ? ' current' : ''}${isPast ? ' past' : ''}`;
          return (
            <li key={i} className={cls} aria-current={isCurrent ? 'step' : undefined}>
              <KoText text={step.ko} className="ko-sentence" />
              <span className="en-gloss">{step.en}</span>
              {isCurrent && current.phase === 'repeat' && status === 'running' && (
                <span
                  key={`${i}-${position?.phase}`}
                  className="lrc-timer"
                  style={{ animationDuration: `${pauseSeconds}s` }}
                  aria-hidden="true"
                />
              )}
            </li>
          );
        })}
      </ol>

      <div className="action-bar">
        {status === 'idle' && (
          <button type="button" className="button primary" onClick={start}>
            Start
          </button>
        )}
        {status === 'running' && (
          <>
            <button type="button" className="button" onClick={stop}>
              Stop
            </button>
            <button type="button" className="button primary" onClick={pause}>
              Pause
            </button>
          </>
        )}
        {status === 'paused' && (
          <>
            <button type="button" className="button" onClick={stop}>
              Stop
            </button>
            <button type="button" className="button primary" onClick={resume}>
              Resume
            </button>
          </>
        )}
        {status === 'done' && (
          <button type="button" className="button" onClick={start}>
            Play again
          </button>
        )}
      </div>
    </div>
  );
}
