import { useRef } from 'react';
import type { NewWordExercise } from '../../lib/lesson/types.ts';
import { speak } from '../../lib/audio/speak.ts';
import { DEFAULT_INSTRUCTIONS, type ExerciseProps } from '../contract.ts';
import { findWordSpan, splitBySpan } from './textParts.ts';
import './NewWord.css';

function SpeakerIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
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

/** Introduces one new word: word card, then the word inside an example sentence. */
export function NewWord({ exercise, onAnswer, answered }: ExerciseProps<NewWordExercise>) {
  const { word, sentence, tip } = exercise;
  const [before, match, after] = splitBySpan(sentence.ko, findWordSpan(sentence.ko, word.ko));
  // Each tap gets a token, so a second tap stops the first word-then-sentence run.
  const playToken = useRef(0);

  async function play() {
    const token = ++playToken.current;
    await speak(word.ko);
    if (token !== playToken.current) return;
    await speak(sentence.ko);
  }

  return (
    <div className="exercise new-word">
      <p className="exercise-instruction">{exercise.instruction ?? DEFAULT_INSTRUCTIONS.new_word}</p>

      <div className="new-word-card">
        <div className="new-word-text">
          <span className="ko-big" lang="ko">
            {word.ko}
          </span>
          <span className="new-word-en">{word.en}</span>
        </div>
        <button type="button" className="audio-button large" onClick={() => void play()} aria-label="Play the word and the sentence">
          <SpeakerIcon />
        </button>
      </div>

      <div className="new-word-sentence">
        <p className="ko-sentence" lang="ko">
          {before}
          {match && <mark className="new-word-highlight">{match}</mark>}
          {after}
        </p>
        <p className="en-gloss">{sentence.en}</p>
      </div>

      {tip && <p className="new-word-tip">{tip}</p>}

      {!answered && (
        <div className="action-bar">
          <button type="button" className="button primary" onClick={() => onAnswer({ correct: true, answer: '' })}>
            Got it
          </button>
        </div>
      )}
    </div>
  );
}
