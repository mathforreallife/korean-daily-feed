// The highlighter button next to Help (PLAN §17): turns word marking on/off.
import { playSfx } from '../../lib/audio/sfx.ts';
import { useHighlight } from './context.ts';

function MarkerIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path
        d="M14.5 4.5l5 5-8.5 8.5H6v-5l8.5-8.5z"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <path d="M12.5 6.5l5 5" fill="none" stroke="currentColor" strokeWidth="2" />
      <path d="M4 21h9" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

/** Shown only inside a lesson (needs the HighlightProvider). */
export function MarkWordsButton() {
  const hl = useHighlight();
  if (!hl) return null;
  const on = hl.marking;
  return (
    <button
      type="button"
      className={on ? 'mark-words-button on pop' : 'mark-words-button'}
      aria-pressed={on}
      aria-label="Mark words I don't know"
      title="Mark words I don't know"
      onClick={() => {
        playSfx(on ? 'tap' : 'select');
        hl.setMarking(!on);
      }}
    >
      <MarkerIcon />
    </button>
  );
}

/** The strip under the header while marking is on. */
export function MarkingHint({ tiles }: { tiles: boolean }) {
  const hl = useHighlight();
  if (!hl?.marking) return null;
  return (
    <p className="marking-hint" role="status">
      {tiles
        ? 'Tap a Korean word or tile you don’t know. Tiles won’t move until you turn the marker off.'
        : 'Tap a Korean word you don’t know.'}
    </p>
  );
}
