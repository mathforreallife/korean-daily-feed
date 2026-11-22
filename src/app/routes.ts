// Hash routing: #/lesson, #/review, ... The static host only ever serves
// index.html, so no server rewrites are needed.

export const ROUTES = [
  { id: 'home', path: '/', title: 'Today' },
  { id: 'lesson', path: '/lesson', title: 'Lesson' },
  { id: 'review', path: '/review', title: 'Vocab review', tab: 'Review' },
  { id: 'flashcards', path: '/flashcards', title: 'Flashcards' },
  { id: 'hangul', path: '/hangul', title: 'Hangul chart', tab: 'Hangul' },
  { id: 'words', path: '/words', title: 'My words' },
  { id: 'progress', path: '/progress', title: 'Progress' },
  { id: 'settings', path: '/settings', title: 'Settings' },
] as const;

export type RouteId = (typeof ROUTES)[number]['id'];

export interface Route {
  id: RouteId | 'not-found';
  path: string;
  /** Extra path segments after the route, e.g. #/lesson/2026-11-23 → ['2026-11-23']. */
  params: string[];
  query: URLSearchParams;
}

/** Turns a location hash ("#/lesson/abc?x=1") into a route. */
export function parseHash(hash: string): Route {
  let raw = hash.startsWith('#') ? hash.slice(1) : hash;
  if (raw === '') raw = '/';
  if (!raw.startsWith('/')) raw = `/${raw}`;

  const qIndex = raw.indexOf('?');
  const pathPart = qIndex === -1 ? raw : raw.slice(0, qIndex);
  const query = new URLSearchParams(qIndex === -1 ? '' : raw.slice(qIndex + 1));

  const segments = pathPart
    .split('/')
    .filter(Boolean)
    .map((s) => {
      try {
        return decodeURIComponent(s);
      } catch {
        return s;
      }
    });
  const first = segments[0];

  if (first === undefined) {
    return { id: 'home', path: '/', params: [], query };
  }
  const match = ROUTES.find((r) => r.path === `/${first}`);
  if (!match) {
    return { id: 'not-found', path: pathPart, params: segments, query };
  }
  return { id: match.id, path: match.path, params: segments.slice(1), query };
}

/** Builds a hash for a route, e.g. href('lesson', '2026-11-23') → "#/lesson/2026-11-23". */
export function href(id: RouteId, ...params: string[]): string {
  const route = ROUTES.find((r) => r.id === id);
  const base = route ? route.path : '/';
  const extra = params.map(encodeURIComponent).join('/');
  if (!extra) return `#${base}`;
  return base === '/' ? `#/${extra}` : `#${base}/${extra}`;
}
