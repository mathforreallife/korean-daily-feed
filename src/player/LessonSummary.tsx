import { Celebration } from './Celebration.tsx';
import type { QueueStats } from './queue.ts';

export interface LessonSummaryProps {
  title: string;
  stats: QueueStats;
  newWords: { ko: string; en: string }[];
  /** Words marked "Save to practise" in this lesson (PLAN §17); en is null when not in the word bank. */
  savedWords?: { ko: string; en: string | null }[];
  /** Milliseconds from Start to the last Continue. */
  timeMs: number;
  onDone: () => void;
}

function formatDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  if (m === 0) return `${s} s`;
  return s === 0 ? `${m} min` : `${m} min ${s} s`;
}

/** The end-of-lesson screen. */
export function LessonSummary({ title, stats, newWords, savedWords = [], timeMs, onDone }: LessonSummaryProps) {
  return (
    <section className="screen lesson-summary" aria-labelledby="lesson-summary-title">
      <h1 id="lesson-summary-title" tabIndex={-1}>
        Lesson done
      </h1>
      <p className="muted">{title}</p>
      {/* A direct child of the section (see Celebration.tsx): the badge shows the first-try accuracy. */}
      <Celebration accuracy={stats.accuracy} />

      <dl className="lesson-summary-stats">
        <div>
          <dt>Right first time</dt>
          <dd>{stats.firstTries > 0 ? `${stats.firstTryCorrect} of ${stats.firstTries}` : '–'}</dd>
        </div>
        <div>
          <dt>Time</dt>
          <dd>{formatDuration(timeMs)}</dd>
        </div>
      </dl>

      {stats.retried > 0 && (
        <p className="muted">{stats.retried === 1 ? '1 exercise' : `${stats.retried} exercises`} practised again.</p>
      )}

      {newWords.length > 0 && (
        <>
          <h2 className="lesson-summary-heading">New words</h2>
          <ul className="lesson-summary-words">
            {newWords.map((w) => (
              <li key={w.ko}>
                <span lang="ko" className="ko lesson-summary-ko">
                  {w.ko}
                </span>
                <span className="muted">{w.en}</span>
              </li>
            ))}
          </ul>
        </>
      )}

      {savedWords.length > 0 && (
        <>
          <h2 className="lesson-summary-heading">Words you saved</h2>
          <p className="muted lesson-summary-saved-note">They’re in My words and come back in your next lessons.</p>
          <ul className="lesson-summary-words lesson-summary-saved">
            {savedWords.map((w) => (
              <li key={w.ko}>
                <span lang="ko" className="ko lesson-summary-ko">
                  {w.ko}
                </span>
                <span className="muted">{w.en ?? 'Not in the word bank yet'}</span>
              </li>
            ))}
          </ul>
        </>
      )}

      <button type="button" className="button primary" autoFocus onClick={onDone}>
        Done
      </button>
    </section>
  );
}
