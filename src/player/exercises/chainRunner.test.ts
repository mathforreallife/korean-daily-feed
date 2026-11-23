// The hands-free listen-and-repeat run: order of speech, the repeat pause,
// pause/resume, stop, and that it finishes exactly once.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createChainRunner, STEP_GAP_MS, type ChainPosition } from './chainRunner.ts';

const steps = [
  { ko: '학생', en: 'student' },
  { ko: '저는 학생이에요.', en: 'I am a student.' },
];

/** A fake voice: each say() takes SAY_MS and logs what was said. */
const SAY_MS = 1000;

function setup(pauseMs = 3000) {
  const said: string[] = [];
  const positions: ChainPosition[] = [];
  let pending: { id: ReturnType<typeof setTimeout>; resolve: () => void } | null = null;
  const onDone = vi.fn();
  const runner = createChainRunner({
    steps,
    pauseMs,
    say: (text, lang) =>
      new Promise<void>((resolve) => {
        said.push(`${lang}:${text}`);
        const id = setTimeout(() => {
          pending = null;
          resolve();
        }, SAY_MS);
        pending = { id, resolve };
      }),
    silence: () => {
      // Like speechSynthesis.cancel(): the current utterance ends at once.
      if (!pending) return;
      clearTimeout(pending.id);
      const { resolve } = pending;
      pending = null;
      resolve();
    },
    onPosition: (p) => positions.push({ ...p }),
    onDone,
  });
  return { runner, said, positions, onDone };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('createChainRunner', () => {
  it('says English, then Korean, waits, then Korean again, for every step', async () => {
    const { runner, said, onDone } = setup();
    runner.start();
    await vi.runAllTimersAsync();
    expect(said).toEqual([
      'en-US:student',
      'ko-KR:학생',
      'ko-KR:학생',
      'en-US:I am a student.',
      'ko-KR:저는 학생이에요.',
      'ko-KR:저는 학생이에요.',
    ]);
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(runner.position.step).toBe(steps.length);
  });

  it('waits pauseMs for the learner to repeat before the Korean again', async () => {
    const { runner, said, positions } = setup(3000);
    runner.start();
    await vi.advanceTimersByTimeAsync(2 * SAY_MS); // en + ko
    expect(positions.at(-1)).toEqual({ step: 0, phase: 'repeat' });
    await vi.advanceTimersByTimeAsync(2999);
    expect(said).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(said).toHaveLength(3);
    expect(positions.at(-1)).toEqual({ step: 0, phase: 'again' });
  });

  it('leaves a short gap before each later step', async () => {
    const { runner, said } = setup(3000);
    runner.start();
    await vi.advanceTimersByTimeAsync(3 * SAY_MS + 3000); // whole first step
    expect(said).toHaveLength(3);
    await vi.advanceTimersByTimeAsync(STEP_GAP_MS - 1);
    expect(said).toHaveLength(3);
    await vi.advanceTimersByTimeAsync(1);
    expect(said.at(-1)).toBe('en-US:I am a student.');
  });

  it('pause stops the run and resume repeats the paused phase', async () => {
    const { runner, said, onDone } = setup(3000);
    runner.start();
    await vi.advanceTimersByTimeAsync(SAY_MS + 500); // halfway through 학생
    runner.pause();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(said).toEqual(['en-US:student', 'ko-KR:학생']);
    expect(runner.position).toEqual({ step: 0, phase: 'ko' });
    runner.resume();
    await vi.runAllTimersAsync();
    expect(said.slice(0, 4)).toEqual(['en-US:student', 'ko-KR:학생', 'ko-KR:학생', 'ko-KR:학생']);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('pausing during the repeat wait cancels the timer', async () => {
    const { runner, said, onDone } = setup(3000);
    runner.start();
    await vi.advanceTimersByTimeAsync(2 * SAY_MS + 1000);
    expect(runner.position.phase).toBe('repeat');
    runner.pause();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(said).toHaveLength(2);
    expect(onDone).not.toHaveBeenCalled();
  });

  it('stop ends the run without finishing and goes back to the start', async () => {
    const { runner, said, onDone } = setup();
    runner.start();
    await vi.advanceTimersByTimeAsync(SAY_MS / 2);
    runner.stop();
    await vi.runAllTimersAsync();
    expect(said).toEqual(['en-US:student']);
    expect(onDone).not.toHaveBeenCalled();
    expect(runner.position).toEqual({ step: 0, phase: 'en' });
  });

  it('start during a run restarts from the first step and finishes once', async () => {
    const { runner, said, onDone } = setup();
    runner.start();
    await vi.advanceTimersByTimeAsync(SAY_MS * 2);
    runner.start();
    await vi.runAllTimersAsync();
    expect(said.slice(2, 4)).toEqual(['en-US:student', 'ko-KR:학생']);
    expect(onDone).toHaveBeenCalledTimes(1);
  });
});
