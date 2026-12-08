/** In-memory stand-in for the subset of the Supabase query builder these routes use. */

export type Row = Record<string, unknown>;

type Filter = { op: 'eq' | 'ilike' | 'in'; col: string; val: unknown };

export type DbCall = { table: string; op: 'select' | 'update'; filters: Filter[] };

export type MemoryDb = {
  from: (table: string) => unknown;
  tables: Record<string, Row[]>;
  calls: DbCall[];
};

export function createMemoryDb(seed: Record<string, Row[]>): MemoryDb {
  const tables: Record<string, Row[]> = {};
  for (const [name, rows] of Object.entries(seed)) {
    tables[name] = rows.map(row => ({ ...row }));
  }
  const calls: DbCall[] = [];

  function from(table: string) {
    const filters: Filter[] = [];
    let patch: Row | null = null;

    function matches(row: Row): boolean {
      return filters.every(filter => {
        if (filter.op === 'eq') return row[filter.col] === filter.val;
        if (filter.op === 'in') {
          return Array.isArray(filter.val) && (filter.val as unknown[]).includes(row[filter.col]);
        }
        return String(row[filter.col] ?? '').toLowerCase() === String(filter.val ?? '').toLowerCase();
      });
    }

    function run(mode: 'one' | 'maybe' | 'many') {
      const rows = (tables[table] ?? []).filter(matches);
      if (patch) {
        for (const row of rows) Object.assign(row, patch);
        calls.push({ table, op: 'update', filters: filters.map(filter => ({ ...filter })) });
      } else {
        calls.push({ table, op: 'select', filters: filters.map(filter => ({ ...filter })) });
      }
      if (mode === 'many') return { data: rows.map(row => ({ ...row })), error: null };
      if (mode === 'maybe') return { data: rows[0] ? { ...rows[0] } : null, error: null };
      if (rows.length !== 1) {
        return {
          data: null,
          error: { message: 'JSON object requested, multiple (or no) rows returned', code: 'PGRST116' },
        };
      }
      return { data: { ...rows[0] }, error: null };
    }

    const chain = {
      select() { return chain; },
      update(next: Row) { patch = { ...next }; return chain; },
      eq(col: string, val: unknown) { filters.push({ op: 'eq', col, val }); return chain; },
      ilike(col: string, val: unknown) { filters.push({ op: 'ilike', col, val }); return chain; },
      in(col: string, val: unknown) { filters.push({ op: 'in', col, val }); return chain; },
      single() { return Promise.resolve(run('one')); },
      maybeSingle() { return Promise.resolve(run('maybe')); },
      then(resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) {
        return Promise.resolve(run('many')).then(resolve, reject);
      },
    };
    return chain;
  }

  return { from, tables, calls };
}

export const SHOP_A = '11111111-1111-4111-8111-111111111111';
export const SHOP_B = '22222222-2222-4222-8222-222222222222';
export const USER_A = 'user-shop-a';
export const TOKEN_A = 'token-shop-a';

export const authCalls: string[] = [];

/** Service-role client used only to verify the token and read shop_users. */
export function adminAuthClient(memberships: Array<{ shop_id: string; role: string }>) {
  return {
    auth: {
      getUser: async (token: string) => {
        authCalls.push(token);
        if (token !== TOKEN_A) return { data: { user: null }, error: { message: 'invalid JWT' } };
        return { data: { user: { id: USER_A } }, error: null };
      },
    },
    from: (table: string) => {
      const filters: Record<string, unknown> = {};
      const chain = {
        select: () => chain,
        eq: (col: string, val: unknown) => { filters[col] = val; return chain; },
        maybeSingle: async () => {
          if (table !== 'shop_users') return { data: null, error: null };
          const row = memberships.find(m => m.shop_id === filters.shop_id && filters.user_id === USER_A);
          return { data: row ? { role: row.role } : null, error: null };
        },
      };
      return chain;
    },
  };
}
