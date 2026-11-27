// One mic at a time, and nothing plays into an open mic (spec §3.6.3, §3.6.4).
// A speaking session claims the mic with an abort callback; a new session, or
// any speech from lib/audio/speak.ts, aborts the holder first. No browser
// access here: it is plain module state, reset on page load.

let activeAbort: (() => void) | null = null;

/**
 * Claims the mic for a new session: aborts the session that held it (another
 * practice mic, say) synchronously, before returning. Call it before the new
 * recogniser or recorder starts. Returns a release function for when this
 * session ends.
 */
export function claimMic(abort: () => void): () => void {
  const previous = activeAbort;
  activeAbort = abort;
  if (previous && previous !== abort) previous();
  return () => {
    if (activeAbort === abort) activeAbort = null;
  };
}

/** Aborts the session holding the mic, if any (before the app plays anything). */
export function abortActiveMic(): void {
  const holder = activeAbort;
  activeAbort = null;
  holder?.();
}

/** True while some session holds the mic. */
export function micClaimed(): boolean {
  return activeAbort !== null;
}
