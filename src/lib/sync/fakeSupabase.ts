// Tests only: a tiny in-memory stand-in for the supabase-js calls sync makes.
// Not imported by the app.

type Row = Record<string, unknown>;
type Op = 'upsert' | 'update' | 'select' | 'delete';
type Filter = { kind: 'eq' | 'neq' | 'lte'; col: string; value: unknown } | { kind: 'in'; col: string; values: unknown[] };

export interface FakeCall {
  table: string;
  op: Op;
  rows: Row[];
  values: Row | null;
  options: Record<string, unknown>;
  filters: Filter[];
}

export interface FakeFailure {
  table?: string;
  op?: Op;
  /** Only fail calls this returns true for. */
  match?: (call: FakeCall) => boolean;
  /** HTTP status; 0 = the network request itself failed. */
  status: number;
  code?: string;
  /** Apply the write first, then report the failure (a lost response). */
  afterApply?: boolean;
  /** How many calls to fail (default 1). */
  times?: number;
}

export interface FakeResult {
  data: Row[] | null;
  error: { message: string; code: string } | null;
  status: number;
}

const ok = (data: Row[] | null, status = 200): FakeResult => ({ data, error: null, status });

function matches(row: Row, filters: readonly Filter[]): boolean {
  return filters.every((f) => {
    const v = row[f.col];
    switch (f.kind) {
      case 'eq':
        return v === f.value;
      case 'neq':
        return v !== f.value;
      case 'lte':
        return String(v) <= String(f.value);
      case 'in':
        return f.values.includes(v);
    }
  });
}

export class FakeSupabase {
  online = true;
  session: { user: { id: string } } | null = { user: { id: 'user-1' } };
  /**
   * Reject attempts / feedback notes / my_words whose lesson_id isn't in
   * `lessons`, and my_words whose matched_word_id isn't in `words` (when that
   * table exists), with 409 / 23503.
   */
  enforceFk = false;
  tables: Record<string, Row[]> = { attempts: [], item_progress: [], lessons: [], feedback_notes: [], my_words: [] };
  calls: FakeCall[] = [];
  failures: FakeFailure[] = [];
  /** Hold a call open until the returned promise settles (a slow network), or undefined to run it at once. */
  hold: ((call: FakeCall) => Promise<void> | undefined) | null = null;

  auth = {
    getSession: async () => ({ data: { session: this.session }, error: null }),
  };

  from(table: string): FakeQuery {
    return new FakeQuery(this, table);
  }

  /** Calls that reached the "server" (not network failures). */
  callsTo(table: string, op?: Op): FakeCall[] {
    return this.calls.filter((c) => c.table === table && (op === undefined || c.op === op));
  }

  execute(call: FakeCall, order: { col: string; asc: boolean }[], range: [number, number] | null): FakeResult {
    if (!this.online) return { data: null, error: { message: 'TypeError: Failed to fetch', code: '' }, status: 0 };
    this.calls.push(call);
    const i = this.failures.findIndex(
      (f) => (!f.table || f.table === call.table) && (!f.op || f.op === call.op) && (!f.match || f.match(call)),
    );
    const failure = i >= 0 ? this.failures[i] : undefined;
    if (failure) {
      const left = (failure.times ?? 1) - 1;
      if (left <= 0) this.failures.splice(i, 1);
      else failure.times = left;
    }
    const fail = (): FakeResult => ({
      data: null,
      error: { message: `fake failure ${failure?.status}`, code: failure?.code ?? '' },
      status: failure?.status ?? 500,
    });
    if (failure && !failure.afterApply) return fail();
    const result = this.apply(call, order, range);
    return failure ? fail() : result;
  }

  private apply(call: FakeCall, order: { col: string; asc: boolean }[], range: [number, number] | null): FakeResult {
    const table = (this.tables[call.table] ??= []);
    if (call.op === 'select') {
      let rows = table.filter((r) => matches(r, call.filters)).map((r) => ({ ...r }));
      rows.sort((a, b) => {
        for (const o of order) {
          const av = String(a[o.col] ?? '');
          const bv = String(b[o.col] ?? '');
          if (av !== bv) return (av < bv ? -1 : 1) * (o.asc ? 1 : -1);
        }
        return 0;
      });
      if (range) rows = rows.slice(range[0], range[1] + 1);
      return ok(rows);
    }
    if (call.op === 'update') {
      for (const r of table) if (matches(r, call.filters)) Object.assign(r, call.values);
      return ok(null, 204);
    }
    if (call.op === 'delete') {
      this.tables[call.table] = table.filter((r) => !matches(r, call.filters));
      return ok(null, 204);
    }
    // upsert
    const conflict = String(call.options.onConflict ?? 'id')
      .split(',')
      .filter((c) => c !== 'user_id');
    const keyOf = (r: Row) => conflict.map((c) => String(r[c])).join('|');
    const keys = call.rows.map(keyOf);
    if (!call.options.ignoreDuplicates && new Set(keys).size !== keys.length) {
      return { data: null, error: { message: 'ON CONFLICT DO UPDATE command cannot affect row a second time', code: '21000' }, status: 500 };
    }
    if (this.enforceFk && ['attempts', 'feedback_notes', 'my_words'].includes(call.table)) {
      const fkError = { data: null, error: { message: 'violates foreign key constraint', code: '23503' }, status: 409 };
      const ids = new Set(this.tables.lessons?.map((l) => l.id));
      if (call.rows.some((r) => r.lesson_id != null && !ids.has(r.lesson_id))) return fkError;
      const words = this.tables.words;
      if (call.table === 'my_words' && words) {
        const wordIds = new Set(words.map((w) => w.id));
        if (call.rows.some((r) => r.matched_word_id != null && !wordIds.has(r.matched_word_id))) return fkError;
      }
    }
    for (const row of call.rows) {
      const at = table.findIndex((r) => keyOf(r) === keyOf(row));
      if (at < 0) table.push({ user_id: 'user-1', ...row });
      else if (!call.options.ignoreDuplicates) table[at] = { ...table[at], ...row };
    }
    return ok(null, 201);
  }
}

class FakeQuery implements PromiseLike<FakeResult> {
  private call: FakeCall;
  private order_: { col: string; asc: boolean }[] = [];
  private range_: [number, number] | null = null;
  private fake: FakeSupabase;

  constructor(fake: FakeSupabase, table: string) {
    this.fake = fake;
    this.call = { table, op: 'select', rows: [], values: null, options: {}, filters: [] };
  }

  upsert(rows: Row | Row[], options: Record<string, unknown> = {}): this {
    this.call.op = 'upsert';
    this.call.rows = structuredClone(Array.isArray(rows) ? rows : [rows]);
    this.call.options = options;
    return this;
  }
  delete(): this {
    this.call.op = 'delete';
    return this;
  }
  update(values: Row): this {
    this.call.op = 'update';
    this.call.values = { ...values };
    return this;
  }
  select(_columns?: string): this {
    return this;
  }
  eq(col: string, value: unknown): this {
    this.call.filters.push({ kind: 'eq', col, value });
    return this;
  }
  neq(col: string, value: unknown): this {
    this.call.filters.push({ kind: 'neq', col, value });
    return this;
  }
  lte(col: string, value: unknown): this {
    this.call.filters.push({ kind: 'lte', col, value });
    return this;
  }
  in(col: string, values: unknown[]): this {
    this.call.filters.push({ kind: 'in', col, values });
    return this;
  }
  order(col: string, opts: { ascending?: boolean } = {}): this {
    this.order_.push({ col, asc: opts.ascending ?? true });
    return this;
  }
  limit(n: number): this {
    this.range_ = [0, n - 1];
    return this;
  }
  range(from: number, to: number): this {
    this.range_ = [from, to];
    return this;
  }
  then<A = FakeResult, B = never>(
    onfulfilled?: ((value: FakeResult) => A | PromiseLike<A>) | null,
    onrejected?: ((reason: unknown) => B | PromiseLike<B>) | null,
  ): PromiseLike<A | B> {
    return Promise.resolve()
      .then(() => this.fake.hold?.(this.call))
      .then(() => this.fake.execute(this.call, this.order_, this.range_))
      .then(onfulfilled, onrejected);
  }
}
