// State for the player's toast (Toast.tsx).
import { useCallback, useEffect, useState } from 'react';

export interface ToastMessage {
  /** Changes for every new message, so the pop animation and timer restart. */
  id: number;
  text: string;
  action?: { label: string; run: () => void };
}

const SHOW_MS = 2600;
const SHOW_WITH_ACTION_MS = 6000;

let nextId = 1;

/** The current toast, plus show/clear. It hides itself after a few seconds. */
export function useToast(): {
  toast: ToastMessage | null;
  show: (text: string, action?: ToastMessage['action']) => void;
  clear: () => void;
} {
  const [toast, setToast] = useState<ToastMessage | null>(null);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), toast.action ? SHOW_WITH_ACTION_MS : SHOW_MS);
    return () => window.clearTimeout(t);
  }, [toast]);

  const show = useCallback((text: string, action?: ToastMessage['action']) => {
    setToast({ id: nextId++, text, ...(action ? { action } : {}) });
  }, []);
  const clear = useCallback(() => setToast(null), []);
  return { toast, show, clear };
}
