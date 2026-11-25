// Mark a word you don't know (PLAN §17).
export { HighlightProvider } from './HighlightProvider.tsx';
export { useHighlight, type HighlightApi } from './context.ts';
export { KoText, type KoTextProps } from './KoText.tsx';
export { MarkWordsButton, MarkingHint } from './MarkWordsButton.tsx';
export { WordPopover } from './WordPopover.tsx';
export { popoverPosition, type PopoverAnchor } from './position.ts';
export {
  addSaved,
  isSavedText,
  removeSaved,
  resolveWord,
  shortMeaning,
  textSegments,
  type ResolvedWord,
  type SavedWord,
} from './resolve.ts';
export { SAVED_REVIEW_LABEL, savedWordReviews } from './review.ts';
