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
  if (!r.ok || !r.body) throw new Error(`${name}: ${r.status}`);
  const body = name.endsWith('.gz') ? r.body.pipeThrough(new DecompressionStream('gzip')) : r.body;
  return new Uint8Array(await new Response(body).arrayBuffer());
}
type Files = { db: Reader; addresses: Reader; at: number };
async function open(): Promise<Files> {
  const [wasm, timetable, streets] = await Promise.all([file('sql-wasm.wasm'), file('israel.db.gz'), file('addresses.db.gz')]);
  const SQL = await initSqlJs({ wasmBinary: wasm.buffer as ArrayBuffer });
  const reader = (bytes: Uint8Array): Reader => {
    const db = new SQL.Database(bytes);
    return {
      getAllAsync: async <T>(sql: string, ...values: (number | string)[]) => {
        const st = db.prepare(sql);
        try {
          st.bind(values);
          const rows: T[] = [];
          while (st.step()) rows.push(st.getAsObject() as T);
          return rows;
        } finally {
          st.free();
        }
      },
    };
  };
  return { db: reader(timetable), addresses: reader(streets), at: Date.now() };
}
let files: Promise<Files> | undefined;
async function opened(): Promise<Files> {
  const kept = await files?.catch(() => undefined);
  if (kept && Date.now() - kept.at < KEEP) return kept;
  files = open();
  return files;
}

Deno.serve(async (req) => {
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
  if (req.headers.get('x-trips-key') !== Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')) return json({ error: 'unauthorized' }, 401);
  try {
    const ask = (await req.json()) as Ask;
    const { db, addresses } = await opened();
    return json(await planTrip(db, addresses, ask));
  } catch (e) {
    return json({ error: 'search failed: ' + String((e as Error)?.message ?? e) }, 500);
  }
});
