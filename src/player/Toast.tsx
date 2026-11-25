// A small message that pops up for a few seconds ("Undone", "Speaking
// exercises are off for 1 hour."), optionally with one action (Undo).
import type { ToastMessage } from './useToast.ts';

export function Toast({ toast, onDone }: { toast: ToastMessage | null; onDone: () => void }) {
  return (
    <div className="player-toast-slot" role="status" aria-live="polite">
      {toast && (
        <div key={toast.id} className="player-toast pop">
          <span>{toast.text}</span>
          {toast.action && (
            <button
              type="button"
              className="player-toast-action"
              onClick={() => {
                toast.action?.run();
                onDone();
              }}
            >
              {toast.action.label}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
