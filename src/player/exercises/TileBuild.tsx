// tile_build: build the sentence from word tiles (PLAN §9).
// Bank tiles keep their slot (shown as an invisible .tile.used placeholder once
// placed), so the layout never jumps. Correct iff the placed tiles equal
// answer_tiles in order.
// Word marking (PLAN §17): while it is on, tapping a Korean tile opens the
// word card instead of moving the tile.
// Every tap on a Korean tile (into the answer or back) reads it aloud.
// English tiles (ko_to_en) stay silent.
import { useState } from 'react';
import { DEFAULT_INSTRUCTIONS, type ExerciseProps } from '../contract.ts';
import type { TileBuildExercise } from '../../lib/lesson/types.ts';
import { speak } from '../../lib/audio/speak.ts';
import { playSfx } from '../../lib/audio/sfx.ts';
import { isPaused } from '../../lib/settings/index.ts';
import { useHighlight } from '../words/context.ts';
import { KoText } from '../words/KoText.tsx';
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

  const hl = useHighlight();
  const koToEn = exercise.direction === 'ko_to_en';
  // Tiles are Korean when building Korean (en_to_ko), English otherwise.
  const tileLang = koToEn ? 'en' : 'ko';
  /** Korean tiles open the word card instead of moving. */
  const marking = !!hl?.marking && !koToEn;

  /** Reads a Korean tile aloud on every tap; a new tap cuts off the last one. Silent while "Can't listen now" is on. */
  function sayTile(text: string | undefined) {
    if (koToEn || !text || isPaused('listening')) return;
    void speak(text);
  }

  function place(bankIndex: number, el: HTMLElement) {
    if (marking) {
      hl?.openWord(tiles.bank[bankIndex] ?? '', el);
      return;
    }
    if (answered) return;
    playSfx('tap');
    sayTile(tiles.bank[bankIndex]);
    setTiles((s) => placeTile(s, bankIndex));
  }

  function unplace(position: number, el: HTMLElement) {
    const bankIndex = tiles.placed[position];
    if (marking) {
      if (bankIndex !== undefined) hl?.openWord(tiles.bank[bankIndex] ?? '', el);
      return;
    }
    if (answered) return;
    playSfx('tap');
    if (bankIndex !== undefined) sayTile(tiles.bank[bankIndex]);
    setTiles((s) => returnTile(s, position));
  }

  function tileClass(text: string, extra = ''): string {
    if (!marking) return `tile${extra}`;
    return `tile marking${hl?.isSaved(text) ? ' saved' : ''}${extra}`;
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
            <KoText as="p" text={exercise.prompt} className="ko-sentence tile-build-prompt-text" />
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
            className={tileClass(tiles.bank[bankIndex] ?? '')}
            lang={tileLang}
            disabled={answered && !marking}
            aria-haspopup={marking ? 'dialog' : undefined}
            onClick={(e) => unplace(position, e.currentTarget)}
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
              className={tileClass(text, used ? ' used' : '')}
              lang={tileLang}
              disabled={used || (answered && !marking)}
              aria-hidden={used || undefined}
              aria-haspopup={marking && !used ? 'dialog' : undefined}
              tabIndex={used ? -1 : undefined}
              onClick={(e) => place(bankIndex, e.currentTarget)}
            >
              {text}
            </button>
          );
        })}
      </div>

      {answered ? (
        <p className="tile-build-answer">
          <span className="tile-build-answer-label">Answer: </span>
          {koToEn ? (
            <span lang="en">{exercise.answer_text}</span>
          ) : (
            <KoText text={exercise.answer_text} className="ko-sentence" />
          )}
        </p>
      ) : (
        <div className="action-bar">
          <button
            type="button"
            className="button primary"
            disabled={tiles.placed.length === 0 || marking}
            onClick={check}
          >
            Check
          </button>
        </div>
      )}
    </div>
  );
}
