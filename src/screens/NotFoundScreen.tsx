import { href } from '../app/routes';

export function NotFoundScreen() {
  return (
    <section className="screen">
      <h1>Page not found</h1>
      <a className="button" href={href('home')}>
        Back to today
      </a>
    </section>
  );
}
