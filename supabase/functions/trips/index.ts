// The route search as its own function, so that its memory and time never slow the board down.
// Only the board function calls it (with the project's service key).
import initSqlJs from 'npm:sql.js@1.17.0';
import type { Reader } from '../../../transit/src/queries.ts';
import { planTrip, type Ask } from './trips.ts';

// Built by .github/workflows/transit-server-data.yml
const DATA = 'https://github.com/aahly64-lang/my-app/releases/download/transit-data/';
const KEEP = 12 * 3600000; // a warm function looks for a newer timetable twice a day

async function file(name: string): Promise<Uint8Array> {
  const r = await fetch(DATA + name);
  if (!r.ok) throw new Error(`${name}: ${r.status}`);
  return new Uint8Array(await r.arrayBuffer());
}
type Files = { db: Reader; addresses: Reader; at: number };
async function open(): Promise<Files> {
  const SQL = await initSqlJs({ wasmBinary: (await file('sql-wasm.wasm')).buffer as ArrayBuffer });
  const reader = (bytes: Uint8Array): Reader => {
    const db = new SQL.Database(bytes);
    return {
      getAllAsync: async <T>(sql: string, ...values: (number | string)[]) => {
        const st = db.prepare(sql);
        try {
          st.bind(values);
          const rows: T[] = [];
          // getAsObject() reads the names of the columns again for every row.
          let names: string[] | undefined;
          while (st.step()) {
            const columns: string[] = (names ??= st.getColumnNames());
            const row = st.get();
            rows.push(Object.fromEntries(columns.map((n, i) => [n, row[i]])) as T);
          }
          return rows;
        } finally {
          st.free();
        }
      },
    };
  };
  // One after the other: together they would be in the memory twice.
  const db = reader(await file('israel.db'));
  return { db, addresses: reader(await file('addresses.db')), at: Date.now() };
}
let files: Files | undefined;
let queue: Promise<unknown> = Promise.resolve();
/** One search at a time, and the files are opened once. The memory is enough for one copy. */
function inTurn<T>(work: (f: Files) => Promise<T>): Promise<T> {
  const next = queue.then(async () => {
    if (files && Date.now() - files.at > KEEP) files = undefined;
    files ??= await open();
    return work(files);
  });
  queue = next.catch(() => {});
  return next;
}

Deno.serve(async (req) => {
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
  if (req.headers.get('x-trips-key') !== Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')) return json({ error: 'unauthorized' }, 401);
  try {
    const ask = (await req.json()) as Ask;
    return json(await inTurn(({ db, addresses }) => planTrip(db, addresses, ask)));
  } catch (e) {
    return json({ error: 'search failed: ' + String((e as Error)?.message ?? e) }, 500);
  }
});
