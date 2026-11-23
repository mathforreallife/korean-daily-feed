// The hands-free listen-and-repeat run used by ListenRepeatChain (lesson-format:
// "says the English, then the Korean, pauses for the learner to repeat, then
// says the Korean again"). Plain TypeScript so it can be tested with fake timers.
//
// Pause/resume works by phase: pausing cancels the current utterance or wait,
// and resuming starts that phase again from its beginning.
import type { KoEn } from '../../lib/lesson/types.ts';

export type ChainPhase = 'en' | 'ko' | 'repeat' | 'again';

const PHASES: readonly ChainPhase[] = ['en', 'ko', 'repeat', 'again'];

export interface ChainPosition {
  /** 0-based step index; equals steps.length once the run has finished. */
  step: number;
  phase: ChainPhase;
}

export const DEFAULT_PAUSE_SECONDS = 3;
/** A short breath before each step's English, after the first step. */
export const STEP_GAP_MS = 700;

export interface ChainRunnerOptions {
  steps: readonly KoEn[];
  /** How long the learner gets to repeat, in milliseconds. */
  pauseMs: number;
  /** Speaks text and resolves when it ends (or is cancelled). */
  say: (text: string, lang: 'ko-KR' | 'en-US') => Promise<void>;
  /** Stops any speech in progress (its say() promise must then resolve). */
  silence: () => void;
  /** Called whenever the run moves to a new step or phase. */
  onPosition: (position: ChainPosition) => void;
  /** Called once when the last step's final Korean has been spoken. */
  onDone: () => void;
}

export interface ChainRunner {
  /** Runs from the first step (also restarts a finished or paused run). */
  start(): void;
  /** Stops the run but keeps its place, for resume(). */
  pause(): void;
  /** Continues from the start of the phase that was paused. */
  resume(): void;
  /** Stops the run and goes back to the first step. */
  stop(): void;
  readonly position: ChainPosition;
}

function nextPosition({ step, phase }: ChainPosition): ChainPosition {
  const i = PHASES.indexOf(phase);
  const next = PHASES[i + 1];
  return next ? { step, phase: next } : { step: step + 1, phase: 'en' };
}

export function createChainRunner(opts: ChainRunnerOptions): ChainRunner {
  const { steps, pauseMs, say, silence, onPosition, onDone } = opts;
  // Each run gets a token; halting bumps it so an older run stops at its next await.
  let token = 0;
  let position: ChainPosition = { step: 0, phase: 'en' };
  let timer: { id: ReturnType<typeof setTimeout>; resolve: () => void } | null = null;

  function wait(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const id = setTimeout(() => {
        timer = null;
        resolve();
      }, ms);
      timer = { id, resolve };
    });
  }

  function cancelTimer() {
    if (!timer) return;
    clearTimeout(timer.id);
    const { resolve } = timer;
    timer = null;
    resolve();
  }

  function halt() {
    token++;
    cancelTimer();
    silence();
  }

  async function run(mine: number) {
    while (position.step < steps.length) {
      const step = steps[position.step];
      if (!step) break;
      onPosition(position);
      switch (position.phase) {
        case 'en':
          if (position.step > 0) {
            await wait(STEP_GAP_MS);
            if (mine !== token) return;
          }
          await say(step.en, 'en-US');
          break;
        case 'ko':
        case 'again':
          await say(step.ko, 'ko-KR');
          break;
        case 'repeat':
          await wait(pauseMs);
          break;
      }
      if (mine !== token) return;
      position = nextPosition(position);
    }
    position = { step: steps.length, phase: 'en' };
    onPosition(position);
    onDone();
  }

  return {
    start() {
      halt();
      position = { step: 0, phase: 'en' };
      void run(token);
    },
    pause() {
      halt();
    },
    resume() {
      halt();
      if (position.step >= steps.length) position = { step: 0, phase: 'en' };
      void run(token);
    },
    stop() {
      halt();
      position = { step: 0, phase: 'en' };
    },
    get position() {
      return position;
    },
  };
}
