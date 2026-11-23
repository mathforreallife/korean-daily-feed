// Today's lesson (server first, IndexedDB cache when offline) and lesson status.

import type { Lesson } from '../lesson/types.ts';
import { localDate } from '../review/index.ts';
import { getClient, hasSession } from './client.ts';
import { LESSONS, OUTBOX, req, withStores } from './idb.ts';
import { addToOutbox, readOutbox, triggerFlush, type LessonStatusUpdate } from './outbox.ts';

type ServerStatus = 'draft' | 'checked' | 'ready' | 'started' | 'completed' | 'replaced';

export interface CachedLesson {
  id: string;
  for_date: string;
  status: ServerStatus;
  lesson: Lesson;
  cached_at: string;
}

/** How far along a lesson is; status only ever moves up. */
function rank(status: ServerStatus): number {
  if (status === 'completed') return 2;
  if (status === 'started') return 1;
  return 0;
}

/** Cached lessons kept on the device. */
const KEEP = 14;

/**
 * Mark a lesson started or completed: locally at once, on the server via the
 * outbox. Never downgrades: 'started' after 'completed' is ignored here, and
 * the server update itself is filtered so it can't downgrade either.
 */
export async function setLessonStatus(lessonId: string, status: LessonStatusUpdate): Promise<void> {
  const at = new Date().toISOString();
  const queued = await withStores([LESSONS, OUTBOX], 'readwrite', async (tx) => {
    const store = tx.objectStore(LESSONS);
    const cached = (await req(store.get(lessonId))) as CachedLesson | undefined;
    let current = cached ? rank(cached.status) : 0;
    for (const op of await readOutbox(tx)) {
      if (op.kind === 'lesson_status' && op.lessonId === lessonId) current = Math.max(current, rank(op.status));
    }
    if (current >= rank(status)) return false;
    if (cached) store.put({ ...cached, status } satisfies CachedLesson);
    addToOutbox(tx, { kind: 'lesson_status', lessonId, status, at });
    return true;
  });
  if (queued) triggerFlush();
}

function isLesson(value: unknown): value is Lesson {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Partial<Lesson>;
  return typeof v.id === 'string' && Array.isArray(v.sections);
}

interface ServerLessonRow {
  id: string;
  for_date: string;
  status: ServerStatus;
  json: unknown;
}

/** Store server rows in the cache (keeping a more advanced local status) and prune old ones. */
async function cacheRows(rows: readonly ServerLessonRow[]): Promise<CachedLesson[]> {
  const cachedAt = new Date().toISOString();
  return withStores(LESSONS, 'readwrite', async (tx) => {
    const store = tx.objectStore(LESSONS);
    const out: CachedLesson[] = [];
    for (const r of rows) {
      if (!isLesson(r.json)) continue;
      const old = (await req(store.get(r.id))) as CachedLesson | undefined;
      const status = old && rank(old.status) > rank(r.status) ? old.status : r.status;
      const rec: CachedLesson = { id: r.id, for_date: r.for_date, status, lesson: r.json, cached_at: cachedAt };
      store.put(rec);
      out.push(rec);
    }
    const all = (await req(store.getAll())) as CachedLesson[];
    all.sort(newestFirst);
    for (const old of all.slice(KEEP)) store.delete(old.id);
    return out;
  });
}

function newestFirst(a: CachedLesson, b: CachedLesson): number {
  if (a.for_date !== b.for_date) return a.for_date < b.for_date ? 1 : -1;
  return a.cached_at < b.cached_at ? 1 : a.cached_at > b.cached_at ? -1 : 0;
}

async function fromCache(today: string): Promise<{ lesson: Lesson; source: 'cache' } | null> {
  const all = (await withStores(LESSONS, 'readonly', (tx) => req(tx.objectStore(LESSONS).getAll()))) as CachedLesson[];
  const usable = all.filter((l) => l.for_date <= today && l.status !== 'completed' && l.status !== 'replaced');
  usable.sort(newestFirst);
  const best = usable[0];
  return best ? { lesson: best.lesson, source: 'cache' } : null;
}

/**
 * Today's lesson: the newest 'ready' or 'started' lesson dated today or
 * earlier. From the server when it answers (and then cached); otherwise the
 * newest cached lesson that isn't completed. null when there is none.
 */
export async function loadTodaysLesson(): Promise<{ lesson: Lesson; source: 'server' | 'cache' } | null> {
  const today = localDate(new Date());
  const client = getClient();
  if (client && (await hasSession(client))) {
    let rows: ServerLessonRow[] | null = null;
    try {
      const { data, error } = await client
        .from('lessons')
        .select('id, for_date, status, json')
        .in('status', ['ready', 'started'])
        .lte('for_date', today)
        .order('for_date', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(3);
      if (!error) rows = (data ?? []) as unknown as ServerLessonRow[];
    } catch {
      rows = null;
    }
    if (rows) {
      const cached = await cacheRows(rows);
      // A lesson finished on this device whose 'completed' hasn't reached the server yet is done.
      const open = cached.find((l) => l.status !== 'completed');
      return open ? { lesson: open.lesson, source: 'server' } : null;
    }
  }
  return fromCache(today);
}
