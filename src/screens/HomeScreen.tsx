import { href } from '../app/routes';

/** Placeholder home screen. The real one (today's lesson, due count, streak) comes in step 8. */
export function HomeScreen() {
  return (
    <section className="screen">
      <h1>
        <span lang="ko">오늘의 한국어</span>
      </h1>
      <p className="muted">Your daily 10-minute Korean lesson.</p>

      <a className="button primary" href={href('lesson')}>
        Start today’s lesson
      </a>

      <div className="button-row">
        <a className="button" href={href('review')}>
          Vocab review
        </a>
        <a className="button" href={href('flashcards')}>
          Flashcards
        </a>
      </div>

      <ul className="link-list">
        <li>
          <a href={href('hangul')}>Hangul chart</a>
        </li>
        <li>
          <a href={href('words')}>My words</a>
        </li>
        <li>
          <a href={href('progress')}>Progress</a>
        </li>
      </ul>
    </section>
  );
}
