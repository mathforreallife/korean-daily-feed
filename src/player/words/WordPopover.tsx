// The card shown when a word is tapped in marking mode (PLAN §17): the word,
// its meaning, a play button and "Save to practise". Placed under the word
// (or above it near the bottom of the screen). Esc or a tap outside closes it.
import { useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { speak } from '../../lib/audio/speak.ts';
import { popoverPosition, type PopoverAnchor, type PopoverViewport } from './position.ts';
import type { ResolvedWord } from './resolve.ts';

export interface WordPopoverProps {
  word: ResolvedWord;
  /** The word bank is still loading. */
  loading: boolean;
  saved: boolean;
  anchor: PopoverAnchor;
  onToggleSave: () => void;
  onClose: () => void;
}

function SpeakerIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M4 9v6h4l5 4V5L8 9H4z" fill="currentColor" />
      <path d="M16 8.5a4.5 4.5 0 0 1 0 7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

/** The screen, with the iPhone's safe areas (read from a probe, as CSS env() is not visible to JS). */
function viewport(): PopoverViewport {
  const vp: PopoverViewport = { width: window.innerWidth, height: window.innerHeight };
  const probe = document.createElement('div');
  probe.style.cssText =
    'position:fixed;visibility:hidden;pointer-events:none;padding-top:env(safe-area-inset-top);padding-bottom:env(safe-area-inset-bottom)';
  document.body.appendChild(probe);
  const cs = getComputedStyle(probe);
  vp.insetTop = parseFloat(cs.paddingTop) || 0;
  vp.insetBottom = parseFloat(cs.paddingBottom) || 0;
  probe.remove();
  return vp;
}

export function WordPopover({ word, loading, saved, anchor, onToggleSave, onClose }: WordPopoverProps) {
  const saveRef = useRef<HTMLButtonElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    saveRef.current?.focus({ preventScroll: true });
    function onKey(e: KeyboardEvent) {
      if (e.key !== 'Escape' || e.isComposing) return;
      e.preventDefault();
      e.stopPropagation();
      closeRef.current();
    }
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, []);

  const pos = popoverPosition(anchor, { width: window.innerWidth, height: window.innerHeight });

  // Place the card again with its real height (a base form or a long meaning
  // makes it taller than the estimate), before it is painted. offsetHeight
  // ignores the pop-in scale animation.
  useLayoutEffect(() => {
    const el = cardRef.current;
    if (!el) return;
    const p = popoverPosition(anchor, viewport(), el.offsetHeight);
    el.style.left = `${p.left}px`;
    el.style.width = `${p.width}px`;
    el.style.top = p.top === undefined ? '' : `${p.top}px`;
    el.style.bottom = p.bottom === undefined ? '' : `${p.bottom}px`;
  });
  const base = word.hangul !== word.shown ? word.hangul : null;

  return createPortal(
    <div className="word-pop-layer">
      <div className="word-pop-backdrop" aria-hidden="true" onClick={onClose} />
      <div
        ref={cardRef}
        className="word-pop pop"
        role="dialog"
        aria-label={`Word: ${word.shown}`}
        style={{ left: pos.left, width: pos.width, top: pos.top, bottom: pos.bottom }}
      >
        <div className="word-pop-head">
          <div className="word-pop-text">
            <span className="word-pop-ko" lang="ko">
              {word.shown}
            </span>
            {base && (
              <span className="word-pop-base" lang="ko">
                {base}
              </span>
            )}
          </div>
          <button
            type="button"
            className="audio-button word-pop-play"
            aria-label="Play the word"
            onClick={() => void speak(word.shown)}
          >
            <SpeakerIcon />
          </button>
        </div>
        <p className="word-pop-meaning">
          {loading ? (
            <span className="muted">Loading…</span>
          ) : word.english ? (
            <span lang="en">{word.english}</span>
          ) : (
            <span className="muted">Not in the word bank yet</span>
          )}
        </p>
        <button
          ref={saveRef}
          type="button"
          className={saved ? 'button word-pop-save saved pop' : 'button primary word-pop-save'}
          aria-pressed={saved}
          disabled={loading}
          onClick={onToggleSave}
        >
          {saved ? 'Saved — tap to remove' : 'Save to practise'}
        </button>
        <button type="button" className="word-pop-close" onClick={onClose}>
          Close
        </button>
      </div>
    </div>,
    document.body,
  );
}
