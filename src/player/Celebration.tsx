import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { confettiPieces, countUpValue, cheerFor, MAX_PIECES, motionAllowed, piecesForAccuracy } from './confetti.ts';
import { playSfx } from '../lib/audio/sfx.ts';
import './Celebration.css';

/** How long the confetti layer stays in the DOM (longest piece is ~1.7 s). */
const CONFETTI_LIFETIME_MS = 2200;

export interface CountUpProps {
  /** The final whole number. */
  value: number;
  /** Text after the number, for example "%". */
  suffix?: string;
  durationMs?: number;
}

/**
 * A number that counts up from 0 once when it mounts. Screen readers get only
 * the final value. Under reduced motion (and on the server) it shows the final
 * value straight away.
 */
export function CountUp({ value, suffix = '', durationMs = 900 }: CountUpProps) {
  const [shown, setShown] = useState(() => (motionAllowed() ? 0 : value));

  useEffect(() => {
    let raf = 0;
    if (!motionAllowed()) {
      raf = requestAnimationFrame(() => setShown(value));
      return () => cancelAnimationFrame(raf);
    }
    let start = -1;
    const tick = (now: number) => {
      if (start < 0) start = now;
      const t = durationMs <= 0 ? 1 : (now - start) / durationMs;
      setShown(countUpValue(t, value));
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, durationMs]);

  return (
    <>
      <span className="count-up" aria-hidden="true">
        {shown}
        {suffix}
      </span>
      <span className="celebration-sr">
        {value}
        {suffix}
      </span>
    </>
  );
}

export interface CelebrationProps {
  /**
   * First-try accuracy 0-100. When given, a score badge with a count-up and a
   * short cheer is shown as well as the confetti. Leave it out for confetti only.
   * null (nothing graded) shows confetti only.
   */
  accuracy?: number | null;
  /** Override the number of confetti pieces (max 40). */
  pieces?: number;
  /** Play the 'complete' sound effect when it appears (default true; respects Settings). */
  sound?: boolean;
}

/**
 * The end-of-lesson celebration: a one-off CSS confetti burst (aria-hidden,
 * pointer-events none, transform/opacity only, hidden under reduced motion)
 * and, with `accuracy`, a score badge that counts up.
 *
 * Mount it once as a direct child of the summary <section>; it renders a
 * fragment so the fixed confetti layer is never inside a transformed parent.
 */
export function Celebration({ accuracy, pieces, sound = true }: CelebrationProps) {
  const count = Math.min(MAX_PIECES, pieces ?? piecesForAccuracy(accuracy));
  const burst = useMemo(() => confettiPieces(count), [count]);
  const [confettiDone, setConfettiDone] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => setConfettiDone(true), CONFETTI_LIFETIME_MS);
    return () => window.clearTimeout(timer);
  }, []);

  // A short arpeggio, and the only place the lesson's 'complete' sound plays (the
  // player doesn't play it too). A no-op when sound effects are off or audio
  // isn't available; a second call within 50 ms (StrictMode's double effect) is
  // dropped by playSfx.
  useEffect(() => {
    if (sound) playSfx('complete');
  }, [sound]);

  const score = typeof accuracy === 'number' ? Math.max(0, Math.min(100, Math.round(accuracy))) : null;
  const cheer = score === null ? null : cheerFor(score);

  return (
    <>
      {!confettiDone && (
        <div className="celebration-confetti" aria-hidden="true">
          {burst.map((p, i) => (
            <span
              key={i}
              className={`celebration-piece shape-${p.shape} color-${p.color}`}
              style={
                {
                  '--dx': `${p.dx}px`,
                  '--dy': `${p.dy}px`,
                  '--fall': `${p.fall}px`,
                  '--rot': `${p.rot}deg`,
                  animationDelay: `${p.delay}ms`,
                  animationDuration: `${p.dur}ms`,
                } as CSSProperties
              }
            />
          ))}
        </div>
      )}

      {score !== null && cheer && (
        <div className="celebration-score">
          <div className="celebration-badge">
            <svg className="celebration-ring" viewBox="0 0 100 100" aria-hidden="true" focusable="false">
              <circle className="celebration-ring-track" cx="50" cy="50" r="44" pathLength={100} />
              <circle
                className="celebration-ring-value"
                cx="50"
                cy="50"
                r="44"
                pathLength={100}
                strokeDasharray={`${score} 100`}
              />
            </svg>
            <span className="celebration-number">
              <span className="celebration-sr">First-try accuracy: </span>
              <CountUp value={score} suffix="%" />
            </span>
          </div>
          <div className="celebration-cheer">
            <p className="celebration-cheer-ko ko" lang="ko">
              {cheer.ko}
            </p>
            <p className="celebration-cheer-en">{cheer.en}</p>
            <p className="celebration-label muted" aria-hidden="true">
              First-try accuracy
            </p>
          </div>
        </div>
      )}
    </>
  );
}
