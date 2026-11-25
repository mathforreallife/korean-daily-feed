// The highlight context (PLAN §17 "Mark a word you don't know"). The provider
// is HighlightProvider.tsx; components read it with useHighlight().
import { createContext, useContext } from 'react';
import type { Bank } from '../bank.ts';
import type { SavedWord } from './resolve.ts';

export interface HighlightApi {
  /** True while word marking is on. */
  marking: boolean;
  setMarking(on: boolean): void;
  /** The word bank, once loaded. */
  bank: Bank | null;
  /** Words saved in this lesson, in order. */
  saved: readonly SavedWord[];
  /** True when the text (a word as shown) is a saved word. */
  isSaved(text: string): boolean;
  /** Opens the word card for a tapped word. */
  openWord(text: string, anchor: HTMLElement | null): void;
  /** The exercise saves are made from (sent with saveWord). */
  setExercise(id: string | null): void;
}

export const HighlightContext = createContext<HighlightApi | null>(null);

/** The lesson's highlight state, or null outside a lesson (KoText then renders plain text). */
export function useHighlight(): HighlightApi | null {
  return useContext(HighlightContext);
}
