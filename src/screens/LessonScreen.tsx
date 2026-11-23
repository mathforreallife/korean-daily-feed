import { useEffect, useState } from 'react';
import type { Lesson } from '../lib/lesson/types.ts';
import { loadTodaysLesson } from '../lib/sync/index.ts';
import { href } from '../app/routes.ts';
import { LessonStart } from '../player/LessonStart.tsx';
import { LessonPlayer } from '../player/LessonPlayer.tsx';
import demoLessonJson from '../data/demo-lesson.json';

const DEMO_LESSON = demoLessonJson as unknown as Lesson;

type LoadState =
  | { status: 'loading' }
  | { status: 'none' }
  | { status: 'error' }
  | { status: 'ready'; lesson: Lesson; source: 'server' | 'cache' };

export interface LessonScreenProps {
  /** Route params: [] for today's lesson, ['demo'] for the demo lesson. */
  params: string[];
  /** Called with true while the player runs (the app hides the tab bar), false when it stops. */
  onFullScreenChange?: (fullScreen: boolean) => void;
}

/** #/lesson (today's lesson) and #/lesson/demo. */
export function LessonScreen({ params, onFullScreenChange }: LessonScreenProps) {
  const isDemo = params[0] === 'demo';
  const [load, setLoad] = useState<LoadState>({ status: 'loading' });
  const [reload, setReload] = useState(0);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    if (isDemo) return;
    let cancelled = false;
    loadTodaysLesson().then(
      (r) => {
        if (cancelled) return;
        setLoad(r ? { status: 'ready', lesson: r.lesson, source: r.source } : { status: 'none' });
      },
      () => {
        if (!cancelled) setLoad({ status: 'error' });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [isDemo, reload]);

  // Leaving the screen always brings the tab bar back.
  useEffect(() => () => onFullScreenChange?.(false), [onFullScreenChange]);

  function start() {
    setPlaying(true);
    onFullScreenChange?.(true);
  }

  if (isDemo) {
    return playing ? (
      <LessonPlayer lesson={DEMO_LESSON} lessonId={null} />
    ) : (
      <LessonStart lesson={DEMO_LESSON} lessonId={null} source="demo" onStart={start} />
    );
  }

  if (load.status === 'loading') {
    return (
      <section className="screen lesson-screen-state" aria-busy="true">
        <h1>Today’s lesson</h1>
        <p className="muted" role="status">
          Loading…
        </p>
      </section>
    );
  }

  if (load.status === 'none' || load.status === 'error') {
    return (
      <section className="screen lesson-screen-state">
        <h1>{load.status === 'none' ? 'No lesson yet for today' : 'Couldn’t load the lesson'}</h1>
        <p className="muted">
          {load.status === 'none'
            ? 'Today’s lesson hasn’t been made yet. You can try the demo lesson meanwhile.'
            : 'Check your connection and try again, or try the demo lesson.'}
        </p>
        {load.status === 'error' && (
          <button
            type="button"
            className="button primary"
            onClick={() => {
              setLoad({ status: 'loading' });
              setReload((n) => n + 1);
            }}
          >
            Try again
          </button>
        )}
        <a className={load.status === 'none' ? 'button primary' : 'button'} href={href('lesson', 'demo')}>
          Try the demo lesson
        </a>
        <a className="button" href={href('home')}>
          Back to today
        </a>
      </section>
    );
  }

  return playing ? (
    <LessonPlayer lesson={load.lesson} lessonId={load.lesson.id} />
  ) : (
    <LessonStart lesson={load.lesson} lessonId={load.lesson.id} source={load.source} onStart={start} />
  );
}
