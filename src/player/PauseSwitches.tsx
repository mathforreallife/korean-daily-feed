// The two switches on the lesson start screen (PLAN §17): speaking and
// listening on or off. Off pauses that kind for an hour on this device.
import { formatPauseTime, usePauses, type PauseKind } from '../lib/settings/index.ts';
import { playSfx } from '../lib/audio/sfx.ts';

const LABELS: Record<PauseKind, string> = { speaking: 'Speaking', listening: 'Listening' };

export function PauseSwitches() {
  const pauses = usePauses();
  return (
    <div className="pause-switches" role="group" aria-label="Exercise types">
      {(['speaking', 'listening'] as const).map((kind) => {
        const until = pauses[kind];
        const on = until === null;
        return (
          <button
            key={kind}
            type="button"
            role="switch"
            aria-checked={on}
            className={on ? 'pause-switch on' : 'pause-switch'}
            onClick={() => {
              playSfx('tap');
              if (on) pauses.pause(kind);
              else pauses.resume(kind);
            }}
          >
            <span className="pause-switch-label">
              {LABELS[kind]} {on ? 'on' : 'off'}
              {until && <span className="pause-switch-until muted">Off until {formatPauseTime(until)}</span>}
            </span>
            <span className="pause-switch-track" aria-hidden="true">
              <span className="pause-switch-thumb" />
            </span>
          </button>
        );
      })}
    </div>
  );
}
