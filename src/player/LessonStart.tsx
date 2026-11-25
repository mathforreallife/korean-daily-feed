import type { Lesson } from '../lib/lesson/types.ts';
import { unlockAudio } from '../lib/audio/speak.ts';
import { playSfx, unlockSfx } from '../lib/audio/sfx.ts';
import { setLessonStatus } from '../lib/sync/index.ts';
import { href } from '../app/routes.ts';
import { PauseSwitches } from './PauseSwitches.tsx';
import { ScenarioCard } from './ScenarioCard.tsx';
import './LessonPlayer.css';

export interface LessonStartProps {
  lesson: Lesson;
  /** null for the demo lesson (status is not saved). */
  lessonId: string | null;
  /** Where the lesson came from; 'cache' shows an offline note. */
  source?: 'server' | 'cache' | 'demo';
  onStart: () => void;
}

/** The lesson cover: title, summary, minutes and the Start button. */
export function LessonStart({ lesson, lessonId, source, onStart }: LessonStartProps) {
  const minutes = lesson.sections.reduce((sum, s) => sum + s.minutes, 0);
  const exercises = lesson.sections.reduce((sum, s) => sum + s.exercises.length, 0);

  function start() {
    // Must run inside the tap so iOS lets the lesson play audio (and sound effects) later.
    unlockAudio();
    unlockSfx();
    playSfx('select');
    if (lessonId) {
      void Promise.resolve()
        .then(() => setLessonStatus(lessonId, 'started'))
        .catch(() => {});
    }
    onStart();
  }

  return (
    <section className="screen lesson-start">
      <p className="lesson-start-kicker muted">{source === 'demo' ? 'Demo lesson' : 'Today’s lesson'}</p>
      <h1>{lesson.title}</h1>
      <p>{lesson.summary}</p>
      {lesson.scenario && <ScenarioCard scenario={lesson.scenario} />}

      <dl className="lesson-start-facts">
        <div>
          <dt>Time</dt>
          <dd>{minutes} min</dd>
        </div>
        <div>
          <dt>Exercises</dt>
          <dd>{exercises}</dd>
        </div>
      </dl>

      <ul className="lesson-start-sections">
        {lesson.sections.map((s) => (
          <li key={s.id}>
            <span>{s.title}</span>
            <span className="muted">{s.minutes} min</span>
          </li>
        ))}
      </ul>

      <PauseSwitches />

      {source === 'cache' && (
        <p className="muted lesson-start-note">Offline copy. Your answers sync when you’re back online.</p>
      )}
      {source === 'demo' && (
        <p className="muted lesson-start-note">Answers are saved, but this lesson isn’t marked as done.</p>
      )}

      <button type="button" className="button primary lesson-start-button" onClick={start}>
        Start
      </button>
      <a className="button" href={href('home')}>
        Back
      </a>
    </section>
  );
}
