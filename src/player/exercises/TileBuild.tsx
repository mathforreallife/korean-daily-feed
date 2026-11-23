// tile_build: build the sentence from word tiles (PLAN §9).
// Bank tiles keep their slot (shown as an invisible .tile.used placeholder once
// placed), so the layout never jumps. Correct iff the placed tiles equal
// answer_tiles in order.
import { useState } from 'react';
import { DEFAULT_INSTRUCTIONS, type ExerciseProps } from '../contract.ts';
import type { TileBuildExercise } from '../../lib/lesson/types.ts';
import { speak } from '../../lib/audio/speak.ts';
import { checkTiles, initTiles, placeTile, returnTile, type TileState } from './tiles.ts';
import './TileBuild.css';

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

export function TileBuild({ exercise, onAnswer, answered, result }: ExerciseProps<TileBuildExercise>) {
  const [tiles, setTiles] = useState<TileState>(() =>
    initTiles(exercise.answer_tiles, exercise.distractor_tiles, exercise.id),
  );

  const koToEn = exercise.direction === 'ko_to_en';
  // Tiles are Korean when building Korean (en_to_ko), English otherwise.
  const tileLang = koToEn ? 'en' : 'ko';

  function place(bankIndex: number) {
    if (answered) return;
    setTiles((s) => placeTile(s, bankIndex));
  }

  function unplace(position: number) {
    if (answered) return;
    setTiles((s) => returnTile(s, position));
  }

  function check() {
    if (answered || tiles.placed.length === 0) return;
    onAnswer(checkTiles(tiles, exercise.answer_tiles));
  }

  const answerState = answered ? (result?.correct ? ' correct' : ' wrong') : '';

  return (
    <div className={`exercise tile-build${answered ? ' is-answered' : ''}`}>
      <p className="exercise-instruction">{exercise.instruction ?? DEFAULT_INSTRUCTIONS.tile_build}</p>

      <div className="tile-build-prompt">
        {koToEn ? (
          <>
            <button
              type="button"
              className="audio-button"
              aria-label="Play the Korean"
              onClick={() => void speak(exercise.prompt)}
            >
              <SpeakerIcon />
            </button>
            <button
              type="button"
              className="audio-button tile-build-slow"
              aria-label="Play the Korean slowly"
              onClick={() => void speak(exercise.prompt, { rate: 0.6 })}
            >
              Slow
            </button>
            <p className="ko-sentence tile-build-prompt-text" lang="ko">
              {exercise.prompt}
            </p>
          </>
        ) : (
          <p className="tile-build-prompt-text tile-build-prompt-en" lang="en">
            {exercise.prompt}
          </p>
        )}
      </div>

      <div className={`tile-row answer-area${answerState}`} role="group" aria-label="Your answer">
        {tiles.placed.map((bankIndex, position) => (
          <button
            key={bankIndex}
            type="button"
            className="tile"
            lang={tileLang}
            disabled={answered}
            onClick={() => unplace(position)}
          >
            {tiles.bank[bankIndex]}
          </button>
        ))}
      </div>

      <div className="tile-row tile-bank" role="group" aria-label="Word tiles">
        {tiles.bank.map((text, bankIndex) => {
          const used = tiles.placed.includes(bankIndex);
          return (
            <button
              key={bankIndex}
              type="button"
              className={`tile${used ? ' used' : ''}`}
              lang={tileLang}
              disabled={answered || used}
              aria-hidden={used || undefined}
              tabIndex={used ? -1 : undefined}
              onClick={() => place(bankIndex)}
            >
              {text}
            </button>
          );
        })}
      </div>

      {answered ? (
        <p className="tile-build-answer">
          <span className="tile-build-answer-label">Answer: </span>
          <span className={koToEn ? undefined : 'ko-sentence'} lang={koToEn ? 'en' : 'ko'}>
            {exercise.answer_text}
          </span>
        </p>
      ) : (
        <div className="action-bar">
          <button type="button" className="button primary" disabled={tiles.placed.length === 0} onClick={check}>
            Check
          </button>
        </div>
      )}
    </div>
  );
}
