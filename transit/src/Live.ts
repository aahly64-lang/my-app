// Estimated arrivals. The Public Knowledge Workshop publishes a file with the position of every
// active bus once a minute, without arrival times. The planned time at the bus's position gives its
// delay, and the delay is added to the planned time at the stop. Every failure leaves the printed
// timetable in place.
import * as q from './queries';

export interface Bus {
  route: string;
  origin: number; // Planned departure from the first stop. Identifies the trip with the route ID.
  seen: number;
  order: number;
  lat: number;
  lon: number;
}
export type Board = ReadonlyMap<string, Bus[]>;
export interface LiveCall {
  eta: number;
  scheduled: number;
  gone: boolean;
}
export class LiveError extends Error {
  constructor(public reason: string) {
    super(reason);
  }
}
export const liveWindow = 60 * 60;
export const maxLate = 90 * 60;
const maxEarly = 20 * 60,
  maxReport = 420,
  sameTrip = 120,
  paceLimit = 1.3;

// "taken;route,origin,seen,order,lat,lon;…" from the native reader.
export function parseBuses(raw: string): Board {
  const board = new Map<string, Bus[]>();
  for (const row of raw.split(';').slice(1)) {
    const [route, ...rest] = row.split(',');
    const [origin, seen, order, lat, lon] = rest.map(Number);
    if (rest.length !== 5 || ![origin, seen, order, lat, lon].every(Number.isFinite)) continue;
    const buses = board.get(route) ?? [];
    buses.push({ route, origin, seen, order, lat, lon });
    board.set(route, buses);
  }
  // A trip can be reported by two vehicles. The newest report comes first.
  board.forEach((buses) => buses.sort((a, b) => b.seen - a.seen));
  return board;
}

type Place = { index: number; planned: number; past: number };
// `order` is sometimes the stop just passed and sometimes the next one, so the coordinates decide
// between the neighbouring segments. Distances are straight lines and only their ratio is used.
function locate(calls: q.Call[], bus: Bus): Place | undefined {
  let at = calls.findIndex((c) => c.seq >= bus.order);
  if (at < 0) at = calls.length - 1;
  let best: Place | undefined,
    detour = Infinity;
  for (let i = Math.max(0, at - 2); i <= Math.min(calls.length - 2, at + 1); i++) {
    const a = calls[i],
      b = calls[i + 1];
    const past = q.metersBetween(a, bus),
      left = q.metersBetween(bus, b),
      length = q.metersBetween(a, b);
    const extra = past + left - length;
    if (extra >= detour || extra > Math.max(1000, length)) continue;
    detour = extra;
    best = { index: i, past, planned: a.dep + (past / (past + left || 1)) * (b.arr - a.dep) };
  }
  return best;
}
/** Undefined means that the report cannot answer, and the printed time stays. */
export function estimate(calls: q.Call[], seq: number, origin: number, bus: Bus, now: number): LiveCall | undefined {
  const target = calls.findIndex((c) => c.seq === seq);
  if (target < 0 || now - bus.seen > maxReport || bus.seen - now > 120) return;
  // Not on its way yet: nothing is known beyond the timetable.
  if (bus.order <= calls[0].seq && bus.seen < origin) return;
  const place = locate(calls, bus);
  if (!place) return;
  const scheduled = origin + calls[target].arr;
  const call = (eta: number, gone = false) => ({ eta: Math.max(eta, now), scheduled, gone });
  if (place.index >= target) return place.index === target && place.past < 80 ? call(now) : call(now, true);
  const delay = bus.seen - origin - place.planned;
  if (delay < -maxEarly || delay > maxLate) return;
  const left = calls[target].arr - place.planned;
  // A late bus is usually still slower than planned.
  const pace = delay > 0 && place.planned >= 300 ? Math.min(paceLimit, 1 + delay / place.planned) : 1;
  const eta = Math.round(bus.seen + left * pace);
  return eta < now - 90 ? undefined : call(eta);
}

type Profile = { route: string; mode: number; calls: q.Call[] };
const profiles = new WeakMap<q.Reader, Map<number, Promise<Profile>>>();
function profile(db: q.Reader, pattern: number) {
  let known = profiles.get(db);
  if (!known) profiles.set(db, (known = new Map()));
  let found = known.get(pattern);
  if (!found) {
    if (known.size > 400) known.clear();
    found = Promise.all([q.patternRoute(db, pattern), q.calls(db, pattern)]).then(([row, calls]) => ({
      ...row,
      calls,
    }));
    known.set(pattern, found);
    const kept = known;
    found.catch(() => kept.delete(pattern));
  }
  return found;
}
export const liveKey = (r: { trip: string; seq: number; depart: number }) => r.trip + '/' + r.seq + '/' + r.depart;
export async function rideRoutes(db: q.Reader, rides: q.Ride[]) {
  const found = await Promise.all([...new Set(rides.map((r) => r.pattern))].map((id) => profile(db, id)));
  return [...new Set(found.filter((p) => p.mode !== 2).map((p) => p.route))];
}
// Trip IDs in the timetable cover many dates, so they are not used here. A trip is the same only if
// the route ID agrees and the planned departure from the first stop is within two minutes.
export async function matchRides(db: q.Reader, board: Board, rides: q.Ride[], now: number) {
  const found = new Map<string, LiveCall>();
  const known = await Promise.all(rides.map((r) => profile(db, r.pattern)));
  // Israel Railways positions do not describe the platform times well enough.
  const pairs = rides.flatMap((ride, i) => {
    const { route, mode, calls } = known[i];
    const stop = calls.find((c) => c.seq === ride.seq);
    if (!stop || mode === 2) return [];
    const origin = ride.depart - stop.dep;
    return (board.get(route) ?? [])
      .map((bus) => ({ ride, calls, origin, bus, gap: Math.abs(bus.origin - origin) }))
      .filter((p) => p.gap <= sameTrip);
  });
  pairs.sort((a, b) => a.gap - b.gap || b.bus.seen - a.bus.seen);
  // One bus answers for one trip at each stop.
  const used = new Map<Bus, Set<number>>();
  for (const { ride, calls, origin, bus } of pairs) {
    const key = liveKey(ride),
      stops = used.get(bus) ?? new Set<number>();
    if (found.has(key) || stops.has(ride.seq)) continue;
    const call = estimate(calls, ride.seq, origin, bus, now);
    if (!call) continue;
    found.set(key, call);
    used.set(bus, stops.add(ride.seq));
  }
  return found;
}
export type StationRow = { ride: q.Ride & { atStop: number }; live?: LiveCall };
// Late buses are no longer among the upcoming timetable rows, so each active route is also read
// ninety minutes back.
export async function stationRows(
  db: q.Reader,
  meta: q.Schedule,
  stop: string,
  time: number,
  scheduled: (q.Ride & { atStop: number })[],
  board: Board,
  now: number,
): Promise<StationRow[]> {
  const start = q.inRange(meta, time - maxLate) ? time - maxLate : time;
  const active = (
    await Promise.all([...board.keys()].map((route) => q.departures(db, meta, stop, start, route)))
  ).flat();
  const rides = new Map([...active, ...scheduled].map((r) => [liveKey(r), r]));
  const calls = await matchRides(db, board, [...rides.values()], now);
  const planned = new Set(scheduled.map(liveKey));
  const at = (r: StationRow) => r.live?.eta ?? r.ride.atStop;
  return [...rides]
    .map(([key, ride]) => ({ ride, live: calls.get(key), planned: planned.has(key) }))
    .filter((r) => (r.live ? !r.live.gone : r.planned))
    .sort((a, b) => at(a) - at(b));
}
export type Departure = { at: number; live: boolean };
/** The next departures of a line from the boarding stop, live where a bus is on its way. */
export function nextDepartures(
  rides: q.Ride[],
  calls: ReadonlyMap<string, LiveCall> | undefined,
  planned: number,
  reachable: number,
  count = 3,
): Departure[] {
  const times = new Map<string, Departure>();
  for (const ride of rides) {
    const call = calls?.get(liveKey(ride));
    if (call ? call.gone || call.eta < reachable : ride.depart < planned) continue;
    const next = { at: call?.eta ?? ride.depart, live: !!call };
    const minute = q.clock(next.at);
    if (!times.get(minute)?.live) times.set(minute, next);
  }
  return [...times.values()].sort((a, b) => a.at - b.at).slice(0, count);
}
export function delayText(eta: number, scheduled: number) {
  const n = Math.floor(eta / 60) - Math.floor(scheduled / 60);
  return !n ? 'בזמן' : n > 0 ? 'איחור ' + n + ' דק׳' : 'מקדים ב־' + -n + ' דק׳';
}
export function failureText(reason: string) {
  const why: Record<string, string> = {
    offline: 'אין חיבור לשירות',
    timeout: 'השירות לא ענה',
    answer: 'תשובה לא תקינה',
    old: 'המידע בשירות ישן',
    memory: 'אין מספיק זיכרון',
    missing: 'לא זמין בגרסה הזו',
  };
  return 'אין זמן אמת כרגע · ' + (why[reason] ?? 'שגיאה ' + reason);
}
