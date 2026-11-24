// Which devices get the on-screen Korean keyboard and the physical key mapping
// (PLAN §6): a mouse that can hover and no touch at all. Never on iPhone/iPad.
import { useSyncExternalStore } from 'react';

export const FINE_POINTER_QUERY = '(pointer: fine) and (hover: hover)';
export const ANY_COARSE_QUERY = '(any-pointer: coarse)';

type MatchMedia = (query: string) => Pick<MediaQueryList, 'matches'>;

/** True on a PC with a mouse and no touchscreen. False when matchMedia is missing. */
export function isPcKeyboardDevice(matchMedia?: MatchMedia): boolean {
  const mm = matchMedia ?? (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia.bind(window) : null);
  if (!mm) return false;
  try {
    return mm(FINE_POINTER_QUERY).matches && !mm(ANY_COARSE_QUERY).matches;
  } catch {
    return false;
  }
}

function subscribe(onChange: () => void): () => void {
  if (typeof window === 'undefined' || !window.matchMedia) return () => {};
  const lists = [window.matchMedia(FINE_POINTER_QUERY), window.matchMedia(ANY_COARSE_QUERY)];
  for (const l of lists) l.addEventListener?.('change', onChange);
  return () => {
    for (const l of lists) l.removeEventListener?.('change', onChange);
  };
}

const serverSnapshot = () => false;

/** React hook for isPcKeyboardDevice(), updated if a mouse or touchscreen comes or goes. */
export function usePcKeyboardDevice(): boolean {
  return useSyncExternalStore(subscribe, () => isPcKeyboardDevice(), serverSnapshot);
}
