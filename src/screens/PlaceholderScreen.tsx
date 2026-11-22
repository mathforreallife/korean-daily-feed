import { href } from '../app/routes';

/** Stand-in for screens that later build steps fill in. */
export function PlaceholderScreen({ title }: { title: string }) {
  return (
    <section className="screen">
      <h1>{title}</h1>
      <p className="muted">Coming in a later build step.</p>
      <a className="button" href={href('home')}>
        Back to today
      </a>
    </section>
  );
}
