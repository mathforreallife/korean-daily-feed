// dialogue: a short role-play in a real-life scenario (PLAN §16).
// Lines appear one by one like a chat. The other person's lines are spoken
// automatically (audio was unlocked by the lesson's Start tap) and can be
// replayed. On the learner's turn they pick a reply among look-alikes (given
// order), then Check: the turn shows right/wrong, the correct reply is spoken
// and the next lines appear. Correct only if every turn was right first time.
import { useEffect, useRef, useState } from 'react';
import type { DialogueExercise, DialogueYourLine } from '../../lib/lesson/types.ts';
import { speak, stopSpeaking } from '../../lib/audio/speak.ts';
import { DEFAULT_INSTRUCTIONS, type ExerciseProps } from '../contract.ts';
import { dialogueResult, yourTurns } from './dialogue.ts';
import './Dialogue.css';

const LINE_GAP_MS = 600;

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

/** Speaks a line, but never waits forever (iOS sometimes drops the end event). */
function say(text: string): Promise<void> {
  const cap = Math.min(8000, 1500 + text.length * 220);
  return Promise.race([speak(text), wait(cap)]);
}

/**
 * Shows lines from `from` one at a time, speaking each 'them' line, and stops
 * after showing the next 'you' line. `lead` is spoken first (the correct reply
 * of the turn just answered). Stops early when `alive()` turns false.
 */
async function revealFrom(
  lines: DialogueExercise['lines'],
  from: number,
  lead: string | null,
  alive: () => boolean,
  setShown: (n: number) => void,
): Promise<void> {
  if (lead) {
    await say(lead);
    if (!alive()) return;
  }
  for (let i = from; i < lines.length; i++) {
    const line = lines[i];
    if (!line) return;
    setShown(i + 1);
    if (line.speaker === 'you') return;
    await Promise.all([say(line.ko), wait(LINE_GAP_MS)]);
    if (!alive()) return;
  }
}

function SpeakerIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M4 9v6h4l5 4V5L8 9H4z" fill="currentColor" />
      <path d="M16 8.5a4.5 4.5 0 0 1 0 7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
}

export function Dialogue({ exercise, onAnswer, answered }: ExerciseProps<DialogueExercise>) {
  const { lines, scenario } = exercise;
  // Shown again after it was answered (shouldn't happen): show everything, play nothing.
  const [answeredAtMount] = useState(answered);
  const [shown, setShown] = useState(answeredAtMount ? lines.length : 0);
  /** 'you' line index → chosen option. */
  const [choices, setChoices] = useState<Record<number, number>>({});
  /** The option selected on the current turn, before Check. */
  const [selected, setSelected] = useState<number | null>(null);
  /** Bumped to cancel a running reveal (unmount, StrictMode). */
  const generation = useRef(0);
  const reported = useRef(false);
  const endRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (answeredAtMount) return;
    const counter = generation;
    const mine = ++counter.current;
    void revealFrom(lines, 0, null, () => counter.current === mine, setShown);
    return () => {
      counter.current++;
      stopSpeaking();
    };
  }, [lines, answeredAtMount]);

  // Keep the newest line in view, like a chat. While the player gives the chat a
  // fixed height, scroll inside it, never the page, so nothing around it moves.
  useEffect(() => {
    if (shown === 0) return;
    const behavior: ScrollBehavior = prefersReducedMotion() ? 'auto' : 'smooth';
    const box = scrollRef.current;
    const boxScrolls = box !== null && getComputedStyle(box).overflowY === 'auto';
    if (boxScrolls) {
      box.scrollTo?.({ top: box.scrollHeight, behavior });
      return;
    }
    endRef.current?.scrollIntoView?.({ block: 'nearest', behavior });
  }, [shown, answered]);

  const turns = yourTurns(exercise);
  /** The 'you' line waiting for an answer, if it is shown. */
  const current = turns.find((i) => i < shown && choices[i] === undefined) ?? null;

  function check() {
    if (answered || current === null || selected === null) return;
    const line = lines[current];
    if (!line || line.speaker !== 'you') return;
    const next = { ...choices, [current]: selected };
    setChoices(next);
    setSelected(null);
    const mine = ++generation.current;
    void revealFrom(lines, current + 1, line.ko, () => generation.current === mine, setShown);
    if (!reported.current && turns.every((i) => next[i] !== undefined)) {
      reported.current = true;
      onAnswer(dialogueResult(exercise, next));
    }
  }

  return (
    <div className="exercise dialogue">
      <p className="exercise-instruction">{exercise.instruction ?? DEFAULT_INSTRUCTIONS.dialogue}</p>

      <div className="dialogue-scroll" ref={scrollRef}>
        <p className="dialogue-scenario">{scenario}</p>

        <ol className="dialogue-lines" aria-live="polite">
          {lines.slice(0, shown).map((line, i) =>
            line.speaker === 'them' ? (
              <li key={i} className="dialogue-line them">
                <div className="dialogue-bubble">
                  <p className="dialogue-ko" lang="ko">
                    {line.ko}
                  </p>
                  <button
                    type="button"
                    className="dialogue-play"
                    aria-label="Play this line"
                    onClick={() => void speak(line.ko)}
                  >
                    <SpeakerIcon />
                  </button>
                </div>
                <p className="dialogue-en">{line.en}</p>
              </li>
            ) : (
              <YourTurn
                key={i}
                line={line}
                chosen={choices[i] ?? null}
                revealAll={answeredAtMount}
                active={i === current && !answered}
                selected={i === current ? selected : null}
                onSelect={setSelected}
                onCheck={check}
              />
            ),
          )}
        </ol>
        <div ref={endRef} />
      </div>
    </div>
  );
}

interface YourTurnProps {
  line: DialogueYourLine;
  /** The option chosen on this turn, or null while unanswered. */
  chosen: number | null;
  /** Show the correct reply even without a choice (remounted after answering). */
  revealAll: boolean;
  active: boolean;
  selected: number | null;
  onSelect: (i: number) => void;
  onCheck: () => void;
}

function YourTurn({ line, chosen, revealAll, active, selected, onSelect, onCheck }: YourTurnProps) {
  if (chosen === null && !revealAll) {
    return (
      <li className="dialogue-line you pending">
        <p className="dialogue-turn-label">Your reply</p>
        <div className="choices dialogue-options" role="radiogroup" aria-label="Your reply">
          {line.options.map((option, i) => (
            <button
              key={i}
              type="button"
              role="radio"
              aria-checked={i === selected}
              className={i === selected ? 'choice selected' : 'choice'}
              lang="ko"
              disabled={!active}
              onClick={() => onSelect(i)}
            >
              {option}
            </button>
          ))}
        </div>
        {active && (
          <div className="action-bar">
            <button type="button" className="button primary" disabled={selected === null} onClick={onCheck}>
              Check
            </button>
          </div>
        )}
      </li>
    );
  }

  const right = chosen === line.answer;
  const state = chosen === null ? '' : right ? ' correct' : ' wrong';
  const wrongText = chosen !== null && !right ? line.options[chosen] : undefined;
  return (
    <li className={`dialogue-line you answered${state}`}>
      {wrongText !== undefined && (
        <p className="dialogue-wrong-choice">
          <span className="dialogue-sr">You chose: </span>
          <s lang="ko">{wrongText}</s>
        </p>
      )}
      <div className="dialogue-bubble">
        <p className="dialogue-ko" lang="ko">
          {line.ko}
        </p>
        <button
          type="button"
          className="dialogue-play"
          aria-label="Play this reply"
          onClick={() => void speak(line.ko)}
        >
          <SpeakerIcon />
        </button>
      </div>
      <p className="dialogue-en">{line.en}</p>
      <p className="dialogue-say">Say it out loud.</p>
    </li>
  );
}
