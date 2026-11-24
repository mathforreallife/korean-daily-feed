// Lazily loads the word bank and grammar notes for Help and "What does this
// mean?". The dynamic imports keep data/*.json out of the main bundle.
import type { GrammarEntry, WordEntry, WordIndex } from './breakdown.ts';
import { createWordIndex } from './breakdown.ts';

export interface Bank {
  words: WordEntry[];
  grammar: GrammarEntry[];
  index: WordIndex;
}

let pending: Promise<Bank> | null = null;

/** Loads data/words.json and data/grammar.json once (a separate chunk). */
export function loadBank(): Promise<Bank> {
  pending ??= Promise.all([import('../../data/words.json'), import('../../data/grammar.json')]).then(
    ([w, g]) => {
      const words = (w.default as { words: WordEntry[] }).words;
      const grammar = (g.default as { grammar: GrammarEntry[] }).grammar;
      return { words, grammar, index: createWordIndex(words) };
    },
  );
  pending.catch(() => {
    pending = null;
  });
  return pending;
}
