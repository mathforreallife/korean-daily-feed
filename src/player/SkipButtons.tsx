// "Can't speak now" / "Can't listen now" under speaking and listening
// exercises (PLAN §17). The player skips the exercise with no penalty and
// pauses that kind for an hour on this device.
import type { PauseKind } from '../lib/settings/index.ts';
import { cantLabel } from './skips.ts';

export interface SkipButtonsProps {
  kinds: readonly PauseKind[];
  onSkip: (kind: PauseKind) => void;
}

export function SkipButtons({ kinds, onSkip }: SkipButtonsProps) {
  if (kinds.length === 0) return null;
  return (
    <div className="skip-buttons">
      {kinds.map((kind) => (
        <button key={kind} type="button" className="skip-button" onClick={() => onSkip(kind)}>
          {cantLabel(kind)}
        </button>
      ))}
    </div>
  );
}
