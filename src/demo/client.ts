// Stand-in for the Supabase client while the demo is open. It answers reads from the sample data in
// this browser, refuses every write, and has no way to send a network request.
import { FUNCTIONS, TABLES, DEMO_USER, Row, sampleRemediation } from "./data";
import { DEMO_BLOCKED_MESSAGE, leaveDemo, showDemoBlocked } from "./mode";

type Result = { data: unknown; error: { message: string } | null; count?: number | null };

const blocked = (): Result => {
  showDemoBlocked();
  return { data: null, error: { message: DEMO_BLOCKED_MESSAGE } };
};
const missing = (what: string): Result => {
  console.warn(`[demo] no sample data for ${what}`);
  return { data: null, error: { message: "Not available in the demo." } };
};

/** The part of the Supabase query builder that the app uses. */
class DemoQuery implements PromiseLike<Result> {
  private filters: ((r: Row) => boolean)[] = [];
  private sorts: { column: string; ascending: boolean }[] = [];
  private window: [number, number] | null = null;
  private one = false;
  private head = false;
  private write = false;

  constructor(private table: string) {}

  select(_columns?: string, options?: { head?: boolean }) { this.head = !!options?.head; return this; }
  eq(column: string, value: unknown) { this.filters.push((r) => r[column] === value); return this; }
  neq(column: string, value: unknown) { this.filters.push((r) => r[column] !== value); return this; }
  in(column: string, values: unknown[]) { this.filters.push((r) => values.includes(r[column])); return this; }
  order(column: string, options?: { ascending?: boolean }) { this.sorts.push({ column, ascending: options?.ascending !== false }); return this; }
  range(from: number, to: number) { this.window = [from, to + 1]; return this; }
  limit(n: number) { this.window = [0, n]; return this; }
  maybeSingle() { this.one = true; return this; }
  single() { return this.maybeSingle(); }

  insert(_rows?: unknown) { this.write = true; return this; }
  update(_values?: unknown) { this.write = true; return this; }
  upsert(_rows?: unknown, _options?: unknown) { this.write = true; return this; }
  delete() { this.write = true; return this; }

  private run(): Result {
    if (this.write) return blocked();
    const source = TABLES[this.table];
    if (!source) return missing(`table ${this.table}`);
    let rows = source().filter((r) => this.filters.every((f) => f(r)));
    rows.sort((a, b) => {
      for (const { column, ascending } of this.sorts) {
        const [x, y] = [a[column], b[column]] as (string | number | null)[];
        if (x === y) continue;
        if (x == null) return 1;
        if (y == null) return -1;
        return (x < y ? -1 : 1) * (ascending ? 1 : -1);
      }
      return 0;
    });
    const count = rows.length;
    if (this.window) rows = rows.slice(...this.window);
    return { data: this.head ? null : this.one ? rows[0] ?? null : rows, error: null, count };
  }

  then<A = Result, B = never>(ok?: ((value: Result) => A | PromiseLike<A>) | null, fail?: ((reason: unknown) => B | PromiseLike<B>) | null) {
    return Promise.resolve().then(() => this.run()).then(ok, fail);
  }
}

const session = { access_token: "demo", refresh_token: "demo", token_type: "bearer", expires_in: 3600, user: DEMO_USER };
/** Database functions that change something: they show the sign-up message. Other unknown ones just fail quietly. */
const CHANGES = /^(admin|create|delete|request|retire|revoke|save|submit)_/;

export const createDemoClient = () => {
  const channel = { on: () => channel, subscribe: () => channel, unsubscribe: () => Promise.resolve("ok") };
  const write = async () => blocked();
  return {
    from: (table: string) => new DemoQuery(table),
    rpc: (name: string, args: Row = {}) => {
      const run = async (): Promise<Result> => {
        if (FUNCTIONS[name]) return { data: FUNCTIONS[name](args), error: null };
        return CHANGES.test(name) ? blocked() : missing(`function ${name}`);
      };
      const result = run();
      return Object.assign(result, {
        range: (from: number, to: number) =>
          result.then((r) => (Array.isArray(r.data) ? { ...r, data: r.data.slice(from, to + 1) } : r)),
      });
    },
    functions: {
      invoke: async (name: string, options?: { body?: Row }): Promise<Result> => {
        if (name === "ai-remediation") return { data: sampleRemediation(options?.body ?? {}), error: null };
        return name === "install-info" ? missing(name) : blocked();
      },
    },
    storage: {
      from: () => ({ createSignedUrl: async () => missing("downloads"), download: async () => missing("downloads"), upload: write, remove: write }),
    },
    channel: () => channel,
    removeChannel: async () => "ok",
    auth: {
      getSession: async () => ({ data: { session }, error: null }),
      getUser: async () => ({ data: { user: DEMO_USER }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
      signOut: async () => { leaveDemo(); return { error: null }; },
      updateUser: write, signUp: write, signInWithPassword: write, verifyOtp: write, resend: write, resetPasswordForEmail: write, setSession: write,
    },
  };
};
