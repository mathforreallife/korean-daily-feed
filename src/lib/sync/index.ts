// Offline-first sync: IndexedDB first, Supabase when online and signed in.
// Without Supabase (not configured) everything stays on the device.
export { recordAttempt, recordFlag, undoFlag, pullProgress, getProgress, getAllProgress } from './progress.ts';
export type { AttemptInput, FlagUndo } from './progress.ts';
export { recordNote, MAX_NOTE_LENGTH } from './notes.ts';
export type { NoteInput, NoteKind } from './notes.ts';
export { saveWord, unsaveWord } from './words.ts';
export type { SaveWordInput, SavedWordUndo } from './words.ts';
export { setLessonStatus, loadTodaysLesson } from './lessons.ts';
export { flushOutbox, pendingCount, startSync } from './outbox.ts';
