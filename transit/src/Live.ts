// Live arrivals from curlbus.app, a volunteer relay of the Ministry of Transport SIRI feed.
// The service has no uptime promise. Every failure leaves the printed timetable in place.
import * as q from './queries';

export interface Visit {
  route: string;
  line: string;
  head: string;
  agency: string;
  origin?: number; // Planned departure from the first stop. Identifies the trip with the route ID.
  eta: number;
  cancelled: boolean;
  seen?: number;
}
export type Board = ReadonlyMap<string, Visit[]>;
export interface LiveCall {
  eta: number;
  scheduled: number;
  cancelled: boolean;
}
export class LiveError extends Error {
  constructor(public reason: string) {
    super(reason);
  }
}
const base = 'https://curlbus.app/';
export const liveWindow = 60 * 60;
export const maxStops = 12;
const fresh = 45, // seconds. The service itself caches answers for 30.
  staleReport = 300,
  burst = 4, // The service blocks the sixth request within ten seconds.
  burstSeconds = 10;

const text = (v: unknown): string => {
  if (typeof v === 'string') return v === 'None' ? '' : v;
  const names = v as Record<string, unknown> | null | undefined;
  return typeof names?.HE === 'string' ? names.HE : '';
};
// "2026-08-30 22:06:00+03:00". Without an offset the time is ambiguous, so it is dropped.
export function readTime(v: unknown) {
  if (typeof v !== 'string' || !/^\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d(\.\d+)?([+-]\d\d:\d\d|Z)$/.test(v)) return;
  const ms = Date.parse(v.replace(' ', 'T').replace(/\.\d+/, ''));
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : undefined;
}
export function parseVisits(raw: unknown, now: number): Visit[] {
  if (!Array.isArray(raw)) return [];
  const rows: Visit[] = [];
  for (const v of raw) {
    const eta = readTime(v?.eta),
      seen = readTime(v?.timestamp),
      route = String(v?.line_id ?? '');
    if (!eta || !route || eta < now - 60 || eta > now + 3 * 3600) continue;
    if (seen && seen < now - staleReport) continue;
    const info = v.static_info?.route;
    const next: Visit = {
      route,
      line: text(v.line_name),
      head: text(info?.destination?.name),
      agency: text(info?.agency?.name),
      origin: readTime(v.departed),
      eta,
      seen,
      cancelled: /^cancell?ed$/i.test(text(v.status)),
    };
    // One trip can be reported twice when its vehicle is replaced. Keep the newest report.
    const twin = rows.findIndex(
      (r) => r.route === route && !!r.origin && r.origin === next.origin && Math.abs(r.eta - eta) < 120,
    );
    if (twin < 0) rows.push(next);
    else if ((seen ?? 0) > (rows[twin].seen ?? 0)) rows[twin] = next;
  }
  return rows.sort((a, b) => a.eta - b.eta);
}

type Entry = { at: number; visits: Visit[] };
type Fetch = (url: string, init: object) => Promise<{
  status: number;
  headers: { get(name: string): string | null };
  json(): Promise<unknown>;
}>;
// One client is shared by every screen, so that the request limits hold for the whole app.
export function createClient(send: Fetch, clock = q.now) {
  const cache = new Map<string, Entry>(),
    unknown = new Set<string>(),
    pending = new Map<string, Promise<void>>();
  let sent: number[] = [],
    blocked = 0,
    failures = 0,
    last = 'offline';
  async function request(codes: string[]): Promise<void> {
    const at = clock();
    sent = sent.filter((t) => t > at - burstSeconds && t <= at);
    if (blocked > at + 600) blocked = 0; // The phone's clock was moved back.
    if (at < blocked) throw new LiveError(last);
    if (sent.length >= burst) throw new LiveError('busy');
    sent.push(at);
    const fail = (reason: string, wait?: number) => {
      failures++;
      last = reason;
      blocked = clock() + (wait ?? Math.min(600, 30 * 2 ** (failures - 1)));
      return new LiveError(reason);
    };
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), 10000);
    let body: any;
    try {
      const answer = await send(base + codes.join('+'), {
        headers: { Accept: 'application/json', 'User-Agent': 'PersonalBoardTransit/0.18 (Android)' },
        signal: stop.signal,
      });
      if (answer.status === 429)
        throw fail('429', Math.min(60, Math.max(10, Number(answer.headers.get('Retry-After')) || 10)));
      if (answer.status !== 200) throw fail(String(answer.status));
      body = await answer.json();
    } catch (e) {
      throw e instanceof LiveError ? e : fail(stop.signal.aborted ? 'timeout' : 'offline');
    } finally {
      clearTimeout(timer);
    }
    const errors: string[] = Array.isArray(body?.errors) ? body.errors.map(String) : [];
    const invalid = codes.filter((code) =>
      errors.some((e) => e.trim() === 'Invalid stop code ' + code),
    );
    if (invalid.length) {
      invalid.forEach((code) => unknown.add(code));
      const rest = codes.filter((code) => !unknown.has(code));
      if (rest.length) await request(rest);
      return;
    }
    if (errors.length || !body?.visits || typeof body.visits !== 'object') throw fail('answer');
    failures = 0;
    const received = clock();
    for (const code of codes) cache.set(code, { at: received, visits: parseVisits(body.visits[code], received) });
  }
  return async function read(wanted: string[]): Promise<Board> {
    const codes = [...new Set(wanted)].filter((c) => /^\d{1,6}$/.test(c)).slice(0, maxStops);
    const due = codes.filter(
      (c) => !unknown.has(c) && !pending.has(c) && !(Math.abs(clock() - (cache.get(c)?.at ?? 0)) < fresh),
    );
    if (due.length) {
      const job = request(due).finally(() => due.forEach((c) => pending.delete(c)));
      due.forEach((c) => pending.set(c, job));
    }
    await Promise.all(new Set(codes.flatMap((c) => pending.get(c) ?? [])));
    const known = codes.filter((c) => !unknown.has(c));
    if (codes.length && !known.length) throw new LiveError('stop');
    return new Map(known.map((c) => [c, cache.get(c)?.visits ?? []]));
  };
}

export const liveKey = (r: { trip: string; seq: number; depart: number }) => r.trip + '/' + r.seq + '/' + r.depart;
// Trip IDs in the timetable cover many dates, so they are not used here. A trip is the same
// only if the route ID agrees and the planned departure from the first stop is within two minutes.
function pickVisit(visits: Visit[], route: string, origin: number) {
  let best: Visit | undefined;
  for (const v of visits)
    if (
      v.route === route &&
      v.origin &&
      Math.abs(v.origin - origin) <= 120 &&
      (!best || Math.abs(v.origin - origin) < Math.abs(best.origin! - origin))
    )
      best = v;
  return best;
}
async function boardingInfo(db: q.Reader, ride: q.Ride) {
  const [row] = await db.getAllAsync<{ route: string; dep: number; arr: number }>(
    'SELECT p.route,v.dep,v.arr FROM patterns p JOIN visits v ON v.pattern=p.id WHERE p.id=? AND v.seq=?',
    ride.pattern,
    ride.seq,
  );
  return row;
}
export async function matchLegs(db: q.Reader, board: Board, legs: q.RailLeg[]) {
  const found = new Map<string, LiveCall>();
  await Promise.all(
    legs.map(async ({ ride, board: stop }) => {
      const visits = board.get(stop.code);
      if (!visits?.length) return;
      const row = await boardingInfo(db, ride);
      const v = row && pickVisit(visits, row.route, ride.depart - row.dep);
      if (v)
        found.set(liveKey(ride), {
          eta: v.eta,
          scheduled: ride.depart - row.dep + row.arr,
          cancelled: v.cancelled,
        });
    }),
  );
  return found;
}
export type StationRow = { ride?: q.Ride & { atStop: number }; live?: Visit };
// Late vehicles are no longer among the upcoming timetable rows, so look 90 minutes back per route.
export async function stationRows(
  db: q.Reader,
  meta: q.Schedule,
  stop: string,
  time: number,
  scheduled: (q.Ride & { atStop: number })[],
  visits: Visit[],
): Promise<StationRow[]> {
  const used = new Set<string>();
  const live: StationRow[] = [];
  const routes = [...new Set(visits.map((v) => v.route))];
  const start = q.inRange(meta, time - 5400) ? time - 5400 : time;
  await Promise.all(
    routes.map(async (route) => {
      const rides = await q.departures(db, meta, stop, start, route);
      const origins = await Promise.all(
        rides.map(async (r) => r.depart - ((await boardingInfo(db, r))?.dep ?? 0)),
      );
      for (const v of visits.filter((x) => x.route === route)) {
        let best = -1;
        origins.forEach((o, i) => {
          if (
            v.origin &&
            !used.has(liveKey(rides[i])) &&
            Math.abs(o - v.origin) <= 120 &&
            (best < 0 || Math.abs(o - v.origin) < Math.abs(origins[best] - v.origin))
          )
            best = i;
        });
        if (best >= 0) used.add(liveKey(rides[best]));
        live.push({ live: v, ride: rides[best] });
      }
    }),
  );
  const at = (r: StationRow) => r.live?.eta ?? r.ride!.atStop;
  return [...live, ...scheduled.filter((r) => !used.has(liveKey(r))).map((ride) => ({ ride }))].sort(
    (a, b) => at(a) - at(b),
  );
}
export function delayText(eta: number, scheduled: number) {
  const n = Math.floor(eta / 60) - Math.floor(scheduled / 60);
  return !n ? 'בזמן' : n > 0 ? 'איחור ' + n + ' דק׳' : 'מקדים ב־' + -n + ' דק׳';
}
export function failureText(reason: string) {
  if (reason === 'stop') return 'אין זמן אמת לתחנה הזו';
  const why: Record<string, string> = {
    offline: 'אין חיבור לשירות',
    timeout: 'השירות לא ענה',
    busy: 'יותר מדי בקשות',
    '429': 'יותר מדי בקשות',
    answer: 'תשובה לא תקינה',
  };
  return 'אין זמן אמת כרגע · ' + (why[reason] ?? 'שגיאה ' + reason);
}
