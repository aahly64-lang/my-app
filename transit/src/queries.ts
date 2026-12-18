// Public times are Unix seconds. A GTFS clock is relative to local noon minus 12h.
export interface Reader {
  getAllAsync<T>(sql: string, ...values: (number | string)[]): Promise<T[]>;
}
export interface Schedule {
  firstDay: string;
  lastDay: string;
  maxSeconds: number;
}
export interface Stop {
  id: string;
  name: string;
  code: string;
  city: string;
  lat: number;
  lon: number;
  modes?: string;
}
export interface Route {
  id: string;
  line: string;
  name: string;
  agency: string;
  mode: number;
}
export interface Call extends Stop {
  seq: number;
  board: number;
  alight: number;
}
export interface Ride {
  pattern: number;
  trip: string;
  head: string;
  line: string;
  agency: string;
  mode: number;
  depart: number;
  seq: number;
}
export interface Journey extends Ride {
  arrive: number;
  endSeq: number;
  change?: { name: string; code: string; at: number; next: Ride };
}
export const now = () => Math.floor(Date.now() / 1000);
export const normalize = (s: string) =>
  s
    .toLowerCase()
    .replace(/['"׳״‘’“”\u0591-\u05bd\u05bf\u05c1\u05c2]/g, '')
    .replace(/[^a-z0-9א-ת]+/g, ' ')
    .trim();
const calendar = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Jerusalem',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});
function parts(t: number) {
  const p: Record<string, string> = {};
  for (const v of calendar.formatToParts(new Date(t * 1000))) p[v.type] = v.value;
  return p;
}
export function localDay(t: number) {
  const p = parts(t);
  return p.year + '-' + p.month + '-' + p.day;
}
export function clock(t: number, relativeTo = t) {
  const p = parts(t);
  return (
    p.hour + ':' + p.minute + (localDay(t) === localDay(relativeTo) ? '' : ' · ' + p.day + '/' + p.month)
  );
}
const midnightUTC = (d: string) => Date.parse(d + 'T00:00:00Z') / 1000;
function anchor(dayUTC: number) {
  const p = parts(dayUTC + 12 * 3600);
  return dayUTC - (Number(p.hour) - 12) * 3600 - Number(p.minute) * 60;
}
export function inRange(meta: Schedule, t: number) {
  const key = localDay(t);
  return key >= meta.firstDay && key <= meta.lastDay;
}
export async function metadata(db: Reader): Promise<Schedule> {
  const [row] = await db.getAllAsync<Schedule>('SELECT firstDay,lastDay,maxSeconds FROM meta');
  if (
    !row ||
    !Number.isFinite(midnightUTC(row.firstDay)) ||
    !Number.isFinite(midnightUTC(row.lastDay)) ||
    row.firstDay > row.lastDay ||
    !(row.maxSeconds >= 0 && row.maxSeconds < 172800)
  )
    throw Error('Invalid schedule');
  return row;
}
function span(meta: Schedule, t: number, hours: number) {
  if (!inRange(meta, t)) throw RangeError('Out of schedule range');
  const first = midnightUTC(meta.firstDay);
  const today = midnightUTC(localDay(t));
  const values: number[] = [];
  for (
    let date = Math.max(first, today - 86400);
    date <= Math.min(today + 86400, midnightUTC(meta.lastDay));
    date += 86400
  ) {
    const start = anchor(date);
    if (start <= t + hours * 3600 && start + meta.maxSeconds >= t) values.push((date - first) / 86400, start);
  }
  return {
    sql:
      'WITH dates(bit,base) AS (VALUES ' +
      Array(values.length / 2)
        .fill('(?,?)')
        .join(',') +
      ') ',
    values,
  };
}
function terms(q: string) {
  const word = normalize(q.slice(0, 100));
  return word ? [...new Set(word.split(' '))].slice(0, 8) : [];
}
export async function findStops(db: Reader, q: string): Promise<Stop[]> {
  const words = terms(q);
  if (!words.length) return [];
  return db.getAllAsync<Stop>(
    'SELECT id,name,city,code,lat,lon, ' +
      '(SELECT group_concat(DISTINCT r.mode) FROM visits v JOIN patterns p ON p.id=v.pattern JOIN routes r ON r.id=p.route WHERE v.stop=s.id) modes FROM stops s WHERE ' +
      words.map(() => 'instr(search,?)>0').join(' AND ') +
      ' AND EXISTS (SELECT 1 FROM visits WHERE stop=s.id)' +
      ' ORDER BY code=? DESC, city=? DESC, instr(search,?)=1 DESC, length(name), name, id LIMIT 32',
    ...words,
    q.trim(),
    q.trim(),
    words.join(' '),
  );
}
export async function findRoutes(db: Reader, q: string): Promise<Route[]> {
  const words = terms(q);
  if (!words.length) return [];
  const exact = /^\d+[א-תa-z]?$/.test(words[0]);
  const rest = exact ? words.slice(1) : words;
  return db.getAllAsync<Route>(
    'SELECT id,line,name,agency,mode FROM routes r WHERE ' +
      (exact ? 'lower(line)=? AND ' : '') +
      rest.map(() => 'instr(search,?)>0 AND ').join('') +
      'EXISTS (SELECT 1 FROM patterns WHERE route=r.id) ORDER BY length(line),line,name,id LIMIT 40',
    ...words,
  );
}
export function metersBetween(a: { lat: number; lon: number }, b: { lat: number; lon: number }) {
  const rad = Math.PI / 180;
  const n =
    Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lon - a.lon) * rad) / 2) ** 2;
  return Math.round(12742000 * Math.asin(Math.sqrt(Math.min(1, n))));
}

async function localStops(
  db: Reader,
  lat: number,
  lon: number,
  radius: number,
  role: 'board' | 'alight',
  limit: number,
) {
  if (!(Math.abs(lat) < 89 && Math.abs(lon) <= 180)) throw RangeError('Invalid coordinates');
  const latDiff = radius / 110000,
    lonDiff = latDiff / Math.cos((lat * Math.PI) / 180);
  const rows = await db.getAllAsync<Stop>(
    'SELECT id,name,city,code,lat,lon FROM stops s WHERE lat BETWEEN ? AND ? AND lon BETWEEN ? AND ? ' +
      'AND EXISTS (SELECT 1 FROM visits WHERE stop=s.id AND ' +
      role +
      '=0)',
    lat - latDiff,
    lat + latDiff,
    lon - lonDiff,
    lon + lonDiff,
  );
  return rows
    .map((s) => ({ ...s, meters: metersBetween({ lat, lon }, s) }))
    .filter((s) => s.meters <= radius)
    .sort((a, b) => a.meters - b.meters)
    .slice(0, limit);
}
export function nearby(db: Reader, lat: number, lon: number) {
  return localStops(db, lat, lon, 1500, 'board', 16);
}
export function getStops(db: Reader, ids: string[]) {
  return ids.length
    ? db.getAllAsync<Stop>(
        'SELECT id,name,city,code,lat,lon FROM stops WHERE id IN (' +
          ids.map(() => '?').join(',') +
          ') AND EXISTS (SELECT 1 FROM visits WHERE stop=stops.id)',
        ...ids,
      )
    : Promise.resolve([]);
}
export async function patterns(db: Reader, route: string) {
  return db.getAllAsync<{ id: number; head: string; total: number }>(
    'SELECT p.id,p.head,count(*) total FROM patterns p JOIN visits v ON v.pattern=p.id WHERE p.route=? GROUP BY p.id ORDER BY p.id',
    route,
  );
}
export function calls(db: Reader, pattern: number) {
  return db.getAllAsync<Call>(
    'SELECT s.id,s.code,s.name,s.city,s.lat,s.lon,v.seq,v.board,v.alight FROM visits v ' +
      'JOIN stops s ON s.id=v.stop WHERE v.pattern=? ORDER BY v.seq',
    pattern,
  );
}
const rideFields = 'r.line,r.agency,r.mode,p.head,p.id pattern,u.trip,a.seq,d.base+u.start+a.dep depart ';
const boarding =
  'FROM visits a JOIN runs u ON u.pattern=a.pattern JOIN dates d ON (u.days & (1 << d.bit))<>0 ' +
  'JOIN patterns p ON p.id=a.pattern JOIN routes r ON r.id=p.route ';
export async function departures(db: Reader, meta: Schedule, stop: string, time: number, route?: string) {
  const dates = span(meta, time, 6);
  if (!dates.values.length) return [];
  return db.getAllAsync<Ride>(
    dates.sql +
      'SELECT ' +
      rideFields +
      boarding +
      'WHERE a.stop=? AND a.board=0 AND d.base+u.start+a.dep BETWEEN ? AND ? ' +
      (route ? 'AND r.id=? ' : '') +
      'ORDER BY depart,line,u.trip LIMIT 30',
    ...dates.values,
    stop,
    time,
    time + 21600,
    ...(route ? [route] : []),
  );
}

// Bounded station-to-station planner. All joins are on stops, never on stop names.
// Overtaking runs have different patterns, so sort by actual scheduled arrival.
export async function plan(
  db: Reader,
  meta: Schedule,
  from: string,
  to: string,
  time: number,
  transfers = true,
) {
  if (from === to) throw RangeError('Choose two different stops');
  const dates = span(meta, time, 6);
  if (!dates.values.length) return [];
  const latest = time + 21600;
  const direct = await db.getAllAsync<Journey>(
    dates.sql +
      'SELECT ' +
      rideFields +
      ',b.seq endSeq,d.base+u.start+b.arr arrive ' +
      boarding +
      'JOIN visits b ON b.pattern=a.pattern AND b.seq>a.seq WHERE a.stop=? AND b.stop=? ' +
      'AND a.board=0 AND b.alight=0 AND d.base+u.start+a.dep BETWEEN ? AND ? ' +
      'AND d.base+u.start+b.arr<=? ORDER BY arrive,depart DESC LIMIT 12',
    ...dates.values,
    from,
    to,
    time,
    latest,
    latest,
  );
  if (!transfers) return direct;
  type Change = Journey & {
    name: string;
    code: string;
    at: number;
    nextPattern: number;
    nextSeq: number;
    nextTrip: string;
    nextHead: string;
    nextLine: string;
    nextAgency: string;
    nextMode: number;
    nextDepart: number;
  };
  // Bound both ends by date and time *before* expanding through interchange
  // stations. SQLite 3.35+ supports MATERIALIZED (our Expo build ships 3.45).
  const via = await db.getAllAsync<Change>(
    dates.sql +
      `, starts AS MATERIALIZED (
  SELECT u.pattern, u.trip, a.seq, d.base + u.start AS base, d.base + u.start + a.dep AS depart
  FROM visits a JOIN runs u ON u.pattern=a.pattern
  JOIN dates d ON (u.days & (1 << d.bit))<>0
  WHERE a.stop=? AND a.board=0 AND d.base+u.start+a.dep BETWEEN ? AND ?
    AND NOT EXISTS (SELECT 1 FROM visits v WHERE v.pattern=a.pattern
       AND v.seq>a.seq AND v.stop=? AND v.alight=0)
), ends AS MATERIALIZED (
  SELECT w.pattern, w.trip, b.seq, e.base + w.start AS base, e.base + w.start + b.arr AS arrive
  FROM visits b JOIN runs w ON w.pattern=b.pattern
  JOIN dates e ON (w.days & (1 << e.bit))<>0
  WHERE b.stop=? AND b.alight=0 AND e.base+w.start+b.arr BETWEEN ? AND ?
), onward AS MATERIALIZED (
  SELECT y.stop, b.pattern, b.trip, b.arrive, b.seq endSeq, y.seq nextSeq, b.base+y.dep nextDepart
  FROM ends b JOIN visits y ON b.pattern=y.pattern AND b.seq>y.seq
  WHERE y.board=0 AND y.stop<>?
)
SELECT r.line,r.agency,r.mode,p.head,p.id pattern,a.trip,a.seq,a.depart,s.name,s.code,
       a.base+x.arr AS at, b.endSeq,b.nextSeq,p2.id nextPattern,p2.head nextHead,
       r2.line nextLine,r2.agency nextAgency,r2.mode nextMode,b.trip nextTrip,b.nextDepart,b.arrive
FROM starts a JOIN visits x ON x.pattern=a.pattern AND x.seq>a.seq
JOIN onward b ON b.stop=x.stop AND b.nextDepart BETWEEN a.base+x.arr+300 AND a.base+x.arr+2700
JOIN patterns p ON p.id=a.pattern JOIN routes r ON r.id=p.route
JOIN patterns p2 ON p2.id=b.pattern JOIN routes r2 ON r2.id=p2.route
JOIN stops s ON s.id=x.stop
WHERE x.alight=0 AND x.stop<>? AND p.route<>p2.route
ORDER BY b.arrive,a.depart DESC,b.nextDepart,a.trip,b.trip,x.seq LIMIT 100`,
    ...dates.values,
    from,
    time,
    latest,
    to,
    to,
    time,
    latest,
    to,
    from,
  );
  const results = [...direct],
    seen = new Set<string>();
  for (const v of via) {
    const key = JSON.stringify([v.trip, v.depart, v.nextTrip, v.arrive]);
    if (seen.has(key) || direct.some((r) => r.depart >= v.depart && r.arrive <= v.arrive)) continue;
    seen.add(key);
    results.push({
      ...v,
      change: {
        name: v.name,
        code: v.code,
        at: v.at,
        next: {
          trip: v.nextTrip,
          seq: v.nextSeq,
          head: v.nextHead,
          line: v.nextLine,
          agency: v.nextAgency,
          mode: v.nextMode,
          pattern: v.nextPattern,
          depart: v.nextDepart,
        },
      },
    });
  }
  return results
    .sort((a, b) => a.arrive - b.arrive || Number(!!a.change) - Number(!!b.change) || b.depart - a.depart)
    .slice(0, 12);
}

export type Suggestion = {
  start: Stop & { meters: number };
  end: Stop & { meters: number };
  ride: Journey;
};

// Look for an actual direct ride near the selected platforms. Do not infer a walk or
// silently replace the user's original stops. Drop-off-only platforms are valid ends.
export async function nearbyDirect(
  db: Reader,
  meta: Schedule,
  from: Stop,
  to: Stop,
  time: number,
): Promise<Suggestion[]> {
  const dates = span(meta, time, 6);
  if (!dates.values.length || from.id === to.id) return [];
  const radius = Math.min(300, Math.floor(metersBetween(from, to) / 3));
  if (radius < 1) return [];
  const [starts, ends] = await Promise.all([
    localStops(db, from.lat, from.lon, radius, 'board', 64),
    localStops(db, to.lat, to.lon, radius, 'alight', 64),
  ]);
  if (!starts.length || !ends.length) return [];
  const slots = (stops: Stop[]) => stops.map(() => '?').join(',');
  const rows = await db.getAllAsync<Journey & { startId: string; endId: string }>(
    dates.sql +
      'SELECT ' +
      rideFields +
      ',a.stop startId,b.stop endId,b.seq endSeq,d.base+u.start+b.arr arrive ' +
      boarding +
      'JOIN visits b ON b.pattern=a.pattern AND b.seq>a.seq ' +
      'WHERE a.stop IN (' +
      slots(starts) +
      ') AND b.stop IN (' +
      slots(ends) +
      ') ' +
      'AND (a.stop<>? OR b.stop<>?) AND a.board=0 AND b.alight=0 ' +
      'AND d.base+u.start+a.dep BETWEEN ? AND ? AND d.base+u.start+b.arr<=? ' +
      'ORDER BY arrive,depart DESC,u.trip LIMIT 200',
    ...dates.values,
    ...starts.map((s) => s.id),
    ...ends.map((s) => s.id),
    from.id,
    to.id,
    time,
    time + 21600,
    time + 21600,
  );
  const options: Suggestion[] = [];
  for (const ride of rows) {
    const start = starts.find((s) => s.id === ride.startId)!;
    const end = ends.find((s) => s.id === ride.endId)!;
    if (!options.some((v) => v.start.id === start.id && v.end.id === end.id))
      options.push({ start, end, ride });
  }
  return options
    .sort(
      (a, b) =>
        a.start.meters + a.end.meters - b.start.meters - b.end.meters || a.ride.arrive - b.ride.arrive,
    )
    .slice(0, 3);
}
