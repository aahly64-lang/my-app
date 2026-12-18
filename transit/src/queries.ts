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
  direction?: string;
  current?: boolean;
  accuracy?: number;
}
export interface Route {
  id: string;
  line: string;
  name: string;
  agency: string;
  mode: number;
}
export interface Call extends Stop {
  arr: number;
  dep: number;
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
export type Mode = 'any' | 'rail' | 'light' | 'bus' | 'carmelit';
const modeWhere = {
  any: '1',
  rail: 'r.mode=2',
  light: 'r.mode IN (0,1)',
  bus: 'r.mode=3',
  carmelit: "r.agency='כרמלית'",
};
const served =
  ' FROM visits v JOIN patterns p ON p.id=v.pattern JOIN routes r ON r.id=p.route WHERE v.stop=s.id';
const stopFields =
  "s.id,s.name,s.city,s.code,s.lat,s.lon,(SELECT group_concat(DISTINCT CASE WHEN r.agency='כרמלית' THEN -1 ELSE r.mode END)" +
  served +
  ') modes';
const direction =
  '(SELECT group_concat(DISTINCT p.head)' +
  served +
  " AND v.board=0 AND (r.mode IN (0,1) OR r.agency='כרמלית')) direction";

function searchMode(input: string, mode: Mode) {
  let word = normalize(input.slice(0, 100));
  const forms: [Mode, RegExp][] = [
    ['light', /(^| )(רכבת קלה|הרכבת הקלה|רקל)(?= |$)/],
    ['rail', /(^| )(רכבת ישראל|תחנת רכבת|רכבת)(?= |$)/],
    ['carmelit', /(^| )כרמלית(?= |$)/],
    ['bus', /(^| )אוטובוס(?= |$)/],
  ];
  for (const [kind, re] of forms)
    if ((mode === 'any' || mode === kind) && re.test(word)) {
      mode = kind;
      word = word.replace(re, ' ').trim();
      break;
    }
  if (mode === 'rail') word = word.replace(/(^| )תא(?= |$)/g, '$1תל אביב');
  return { words: terms(word), mode };
}
export async function findStops(db: Reader, q: string, filter: Mode = 'any'): Promise<Stop[]> {
  const { words, mode } = searchMode(q, filter);
  if (!words.length && mode === 'any') return [];
  return db.getAllAsync<Stop>(
    'SELECT ' +
      stopFields +
      ',' +
      direction +
      ' FROM stops s WHERE ' +
      words.map(() => 'instr(s.search,?)>0 AND ').join('') +
      'EXISTS(SELECT 1' +
      served +
      ' AND ' +
      modeWhere[mode] +
      ') ' +
      'ORDER BY s.code=? DESC,s.city=? DESC,instr(s.search,?)=1 DESC,length(s.name),s.name,s.id LIMIT ' +
      (mode === 'rail' || mode === 'light' ? 200 : 40),
    ...words,
    q.trim(),
    q.trim(),
    words.join(' '),
  );
}
export async function findRoutes(db: Reader, q: string, filter: Mode = 'any'): Promise<Route[]> {
  const { words, mode } = searchMode(q, filter);
  if (!words.length && mode === 'any') return [];
  const exact = /^\d+[א-תa-z]?$/.test(words[0] ?? '');
  const rest = exact ? words.slice(1) : words;
  const railStops = mode === 'rail' || mode === 'light' || mode === 'carmelit';
  return db.getAllAsync<Route>(
    'SELECT r.id,r.line,r.name,r.agency,r.mode FROM routes r WHERE ' +
      modeWhere[mode] +
      ' AND ' +
      (exact ? 'lower(r.line)=? AND ' : '') +
      rest
        .map(() =>
          railStops
            ? '(instr(r.search,?)>0 OR EXISTS (SELECT 1 FROM patterns p JOIN visits v ON v.pattern=p.id JOIN stops s ON s.id=v.stop WHERE p.route=r.id AND instr(s.search,?)>0)) AND '
            : 'instr(r.search,?)>0 AND ',
        )
        .join('') +
      'EXISTS (SELECT 1 FROM patterns WHERE route=r.id) ORDER BY length(line),line,name,id LIMIT 40',
    ...(exact ? [words[0]] : []),
    ...rest.flatMap((v) => (railStops ? [v, v] : [v])),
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
  mode: Mode = 'any',
) {
  if (!(Math.abs(lat) < 89 && Math.abs(lon) <= 180)) throw RangeError('Invalid coordinates');
  const latDiff = radius / 110000,
    lonDiff = latDiff / Math.cos((lat * Math.PI) / 180);
  const rows = await db.getAllAsync<Stop>(
    'SELECT ' +
      stopFields +
      ',' +
      direction +
      ' FROM stops s WHERE lat BETWEEN ? AND ? AND lon BETWEEN ? AND ? ' +
      'AND EXISTS (SELECT 1' +
      served +
      ' AND ' +
      modeWhere[mode] +
      ' AND v.' +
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
// A one-time device fix is an endpoint, not a GTFS stop. Do not persist the fix
// or encode coordinates in a stop ID. React invalidates results on a new object.
export function locationPoint(lat: number, lon: number, accuracy?: number | null): Stop {
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) >= 89 || Math.abs(lon) > 180)
    throw RangeError('Invalid location');
  return {
    id: '@device',
    current: true,
    lat,
    lon,
    code: '',
    city: '',
    name: 'המיקום שלי',
    accuracy: accuracy != null && Number.isFinite(accuracy) && accuracy > 0 ? Math.ceil(accuracy) : undefined,
  };
}
export const locationRange = 1000;
async function candidates(
  db: Reader,
  endpoint: Stop,
  radius: number,
  role: 'board' | 'alight',
  limit: number,
) {
  if (!endpoint.current)
    return localStops(db, endpoint.lat, endpoint.lon, radius, role, limit, railMode(endpoint));
  // A station complex may have many platforms. Reserve room for rail as well.
  const all = await localStops(db, endpoint.lat, endpoint.lon, locationRange, role, 256);
  const closest = all.slice(0, Math.max(limit, 24));
  const seen = new Set(closest.map((s) => s.id));
  const trains = all.filter((s) => !seen.has(s.id) && railMode(s) !== 'any').slice(0, 12);
  return [...closest, ...trains];
}
export function nearby(db: Reader, lat: number, lon: number) {
  return localStops(db, lat, lon, 1500, 'board', 16);
}
export function getStops(db: Reader, ids: string[]) {
  return ids.length
    ? db.getAllAsync<Stop>(
        'SELECT ' +
          stopFields +
          ',' +
          direction +
          ' FROM stops s WHERE s.id IN (' +
          ids.map(() => '?').join(',') +
          ') AND EXISTS (SELECT 1 FROM visits WHERE stop=s.id)',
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
    'SELECT ' +
      stopFields +
      ',v.seq,v.board,v.alight,v.arr,v.dep FROM visits v ' +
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

export type Pace = 'normal' | 'slow' | 'none';
export type Walk = { meters: number; minutes: number; stairs: boolean; offset: boolean; plaza: boolean };
type Link = { a: string; b: string; meters: number; flags: number };
const pairId = (a: string, b: string) => (a < b ? a + '|' + b : b + '|' + a);
async function walkLookup(db: Reader, ids: string[], pace: Pace) {
  const pairs = new Map<string, Walk>();
  if (
    pace !== 'none' &&
    ids.length &&
    (await db.getAllAsync("SELECT 1 FROM sqlite_master WHERE type='table' AND name='walks'")).length
  ) {
    const unique = [...new Set(ids)];
    for (let k = 0; k < unique.length; k += 400) {
      const batch = unique.slice(k, k + 400);
      const slots = batch.map(() => '?').join(',');
      const rows = await db.getAllAsync<Link>(
        'SELECT a,b,meters,flags FROM walks WHERE a IN (' + slots + ') OR b IN (' + slots + ')',
        ...batch,
        ...batch,
      );
      for (const { a, b, meters, flags } of rows) {
        const stairs = !!(flags & 1),
          offset = !!(flags & 2),
          plaza = !!(flags & 4);
        const minutes = Math.ceil(meters / (pace === 'slow' ? 50 : 70)) + Number(stairs) + Number(offset);
        pairs.set(pairId(a, b), { minutes, meters, stairs, offset, plaza });
      }
    }
  }
  return (a: string, b: string) => pairs.get(pairId(a, b));
}
export function walkingUrl(a: { lat: number; lon: number }, b: { lat: number; lon: number }) {
  const point = (p: typeof a) => {
    if (!Number.isFinite(p.lat) || !Number.isFinite(p.lon) || Math.abs(p.lat) > 90 || Math.abs(p.lon) > 180)
      throw RangeError('Invalid stop');
    return encodeURIComponent(p.lat + ',' + p.lon);
  };
  return (
    'https://www.google.com/maps/dir/?api=1&origin=' +
    point(a) +
    '&destination=' +
    point(b) +
    '&travelmode=walking'
  );
}
function railMode(s: Stop): Mode {
  if (s.modes === '2') return 'rail';
  if (s.modes === '0' || s.modes === '1') return 'light';
  return s.modes === '-1' ? 'carmelit' : 'any';
}
function accessTime(dist: number, walk: Walk | undefined, pace: Pace, fromFix = false) {
  // Reserve extra time for the unknown approach from GPS without claiming a mapped path.
  if (fromFix) return 120 + Math.ceil((1.35 * dist) / (pace === 'slow' ? 50 : 70)) * 60;
  return 120 + (walk ? walk.minutes * 60 : Math.ceil(dist * (pace === 'slow' ? 1.5 : 1)));
}

export type Suggestion = {
  approach?: Walk;
  finish?: Walk;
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
  pace: Pace = 'normal',
): Promise<Suggestion[]> {
  if (pace === 'none') return [];
  const dates = span(meta, time, 6);
  if (!dates.values.length || from.id === to.id) return [];
  const radius = Math.min(300, Math.floor(metersBetween(from, to) / 3));
  if (radius < 1 && !from.current && !to.current) return [];
  const [starts, ends] = await Promise.all([
    candidates(db, from, radius, 'board', 64),
    candidates(db, to, radius, 'alight', 64),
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
  const walk = await walkLookup(db, [from.id, to.id], pace);
  const options: Suggestion[] = [];
  for (const ride of rows) {
    const start = starts.find((s) => s.id === ride.startId)!;
    const end = ends.find((s) => s.id === ride.endId)!;
    const approach = walk(from.id, start.id),
      finish = walk(end.id, to.id);
    if (
      start.id !== from.id &&
      ride.depart - time <
        accessTime(start.meters, approach, pace, from.current) + (ride.mode === 2 ? 600 : 0)
    )
      continue;
    if (!options.some((v) => v.start.id === start.id && v.end.id === end.id))
      options.push({ start, end, ride, approach, finish });
  }
  return options
    .sort(
      (a, b) =>
        a.start.meters + a.end.meters - b.start.meters - b.end.meters || a.ride.arrive - b.ride.arrive,
    )
    .slice(0, 3);
}

// Both platforms are explicit. A small straight-line gap does not prove a pedestrian connection.
type Platform = Pick<Stop, 'id' | 'name' | 'code' | 'lat' | 'lon'>;
export type Connection = Suggestion & {
  ride: Journey & { change: NonNullable<Journey['change']> };
  off: Platform;
  on: Platform;
  gap: number;
  transfer?: Walk;
};
type Service = Omit<Ride, 'depart'> & { endpoint: string; base: number; at: number; route: string };
type Event = { service: Service; at: number; seq: number };
type PlatformEvents = { stop: Platform; events: Event[] };

export async function nearbyChanges(
  db: Reader,
  meta: Schedule,
  from: Stop,
  to: Stop,
  time: number,
  pace: Pace = 'normal',
): Promise<Connection[]> {
  if (pace === 'none') return [];
  const dates = span(meta, time, 6);
  if (!dates.values.length || from.id === to.id) return [];
  const { starts, ends, exits, entries, accessWalk } = await endpoints(db, dates, from, to, time, pace, true);
  if (!exits.size || !entries.size) return [];
  // Cells are wider than 300 m across Israel. Only compare adjacent cells,
  // then test the actual distance and the two clocks at the interchange.
  const grid = new Map<number, PlatformEvents[]>();
  const cell = (s: Platform) => Math.floor(s.lat * 300) * 100000 + Math.floor(s.lon * 250);
  for (const entry of entries.values()) {
    const key = cell(entry.stop);
    entry.events.sort((a, b) => a.at - b.at);
    if (!grid.has(key)) grid.set(key, []);
    grid.get(key)!.push(entry);
  }
  const walking = await walkLookup(
    db,
    exits.size < entries.size ? [...exits.keys()] : [...entries.keys()],
    pace,
  );
  const best = new Map<string, { score: number; option: Connection }>();
  for (const { stop: off, events } of exits.values()) {
    const key = cell(off);
    events.sort((a, b) => a.at - b.at);
    for (const dx of [-100000, 0, 100000])
      for (const dy of [-1, 0, 1]) {
        for (const { stop: on, events: boardings } of grid.get(key + dx + dy) ?? []) {
          const gap = metersBetween(off, on);
          if (gap > 300) continue;
          const transfer = walking(on.id, off.id);
          const travel = Math.max(
            transfer ? transfer.minutes * 60 : 0,
            Math.ceil(gap * (pace === 'slow' ? 1.5 : 1)),
          );
          // Keep an extra five minutes for terminal interiors or national rail.
          const buffer = on.id === off.id ? 300 : (transfer?.plaza ? 900 : 600) + travel;
          let first = 0;
          for (const exit of events) {
            while (first < boardings.length && boardings[first].at < exit.at + buffer) first++;
            const a = exit.service;
            const start = starts.stops.get(a.endpoint)!;
            for (let j = first; j < boardings.length && boardings[j].at <= exit.at + 2700; j++) {
              const entry = boardings[j],
                b = entry.service;
              if (a.route === b.route || a.trip === b.trip || a.endpoint === on.id || b.endpoint === off.id)
                continue;
              if (a.at >= exit.at || entry.at >= b.at) continue;
              if (
                on.id !== off.id &&
                !transfer?.plaza &&
                (a.mode === 2 || b.mode === 2) &&
                entry.at - exit.at < buffer + 300
              )
                continue;
              const end = ends.stops.get(b.endpoint)!;
              // Prefer short gaps and later departures for the same onward trip.
              const score =
                (start.meters + end.meters + (transfer?.meters ?? gap)) * 3 +
                (b.at - a.at) +
                (on.id !== off.id && !transfer ? 240 : 0);
              const id = b.trip + '@' + b.base;
              if ((best.get(id)?.score ?? Infinity) <= score) continue;
              const next: Ride = { ...b, seq: entry.seq, depart: entry.at };
              const change = { name: off.name, code: off.code, at: exit.at, next };
              const ride = { ...a, depart: a.at, arrive: b.at, endSeq: b.seq, change };
              best.set(id, {
                score,
                option: {
                  start,
                  end,
                  off,
                  on,
                  gap,
                  ride,
                  transfer,
                  approach: accessWalk(from.id, start.id),
                  finish: accessWalk(end.id, to.id),
                },
              });
            }
          }
        }
      }
  }
  const ranked = [...best.values()]
    .sort((a, b) => a.option.ride.arrive - b.option.ride.arrive || a.score - b.score)
    .map((v) => v.option);
  // Keep an exact destination visible if several earlier trips stop nearby.
  const exact = ranked.find((v) => v.end.id === to.id);
  const shown = ranked.slice(0, 4);
  if (exact && !shown.includes(exact)) shown[shown.length - 1] = exact;
  return shown;
}

async function endpoints(
  db: Reader,
  dates: ReturnType<typeof span>,
  from: Stop,
  to: Stop,
  time: number,
  pace: Pace,
  expand: boolean,
) {
  const radius = Math.min(300, Math.floor(metersBetween(from, to) / 3));
  const latest = time + 21600;
  const accessWalk = await walkLookup(db, [from.id, to.id], pace);
  // Keep the explicitly selected platform even in dense stations. Fetch timings only
  // for trips active on the right service date and inside the six-hour horizon.
  async function side(endpoint: Stop, first: boolean) {
    const role = first ? 'board' : 'alight';
    const nearby = pace === 'none' ? [] : await candidates(db, endpoint, radius, role, 16);
    const stops = new Map(nearby.map((s) => [s.id, s]));
    if (!endpoint.current) stops.set(endpoint.id, { ...endpoint, meters: 0 });
    if (!expand || !stops.size) return { stops, active: new Map<number, Service[]>() };
    const ids = [...stops.keys()];
    const offset = first ? 'a.dep' : 'a.arr';
    const services = await db.getAllAsync<Service>(
      dates.sql +
        'SELECT a.stop endpoint,a.pattern,a.seq,u.trip,p.route,p.head,r.line,r.agency,r.mode,' +
        'd.base+u.start base,d.base+u.start+' +
        offset +
        ' at ' +
        boarding +
        'WHERE a.stop IN (' +
        ids.map(() => '?').join(',') +
        ') AND a.' +
        role +
        '=0 AND d.base+u.start+' +
        offset +
        ' BETWEEN ? AND ? ORDER BY at,u.trip,a.seq LIMIT 1800',
      ...dates.values,
      ...ids,
      time,
      latest,
    );
    const active = new Map<number, Service[]>();
    for (const run of services) {
      const access = stops.get(run.endpoint)!;
      if (
        first &&
        access.id !== from.id &&
        run.at - time <
          accessTime(access.meters, accessWalk(from.id, run.endpoint), pace, from.current) +
            (run.mode === 2 ? 600 : 0)
      )
        continue;
      if (!active.has(run.pattern)) active.set(run.pattern, []);
      active.get(run.pattern)!.push(run);
    }
    return { stops, active };
  }
  const [starts, ends] = await Promise.all([side(from, true), side(to, false)]);

  // Read each pattern once, even when several departures share it.
  type Visit = Platform & {
    pattern: number;
    seq: number;
    dep: number;
    arr: number;
    board: number;
    alight: number;
  };
  const patterns = [...new Set([...starts.active.keys(), ...ends.active.keys()])];
  const exits = new Map<string, PlatformEvents>(),
    entries = new Map<string, PlatformEvents>();
  if (!expand) return { starts, ends, accessWalk, exits, entries };
  function record(target: Map<string, PlatformEvents>, visit: Visit, service: Service, at: number) {
    if (at < time || at > latest) return;
    const { id, code, name, lat, lon, seq } = visit;
    if (!target.has(id)) target.set(id, { stop: { id, code, name, lat, lon }, events: [] });
    target.get(id)!.events.push({ service, at, seq });
  }
  for (let i = 0; i < patterns.length; i += 400) {
    const batch = patterns.slice(i, i + 400);
    const visits = await db.getAllAsync<Visit>(
      'SELECT v.pattern,v.seq,v.dep,v.arr,v.board,v.alight,s.id,s.code,s.name,s.lat,s.lon ' +
        'FROM visits v JOIN stops s ON s.id=v.stop WHERE v.pattern IN (' +
        batch.map(() => '?').join(',') +
        ') ORDER BY v.pattern,v.seq',
      ...batch,
    );
    for (const v of visits) {
      if (v.id === from.id || v.id === to.id) continue;
      if (v.alight === 0)
        for (const r of starts.active.get(v.pattern) ?? []) {
          if (v.seq > r.seq && v.id !== r.endpoint) record(exits, v, r, r.base + v.arr);
        }
      if (v.board === 0)
        for (const r of ends.active.get(v.pattern) ?? []) {
          if (v.seq < r.seq && v.id !== r.endpoint) record(entries, v, r, r.base + v.dep);
        }
    }
  }

  return { starts, ends, accessWalk, exits, entries };
}

// One scheduled rail trip in the middle, with an optional timed approach and
// onward service. Do not prune these options against faster bus-only journeys.
export type RailLeg = { ride: Ride; board: Platform; alight: Platform; arrive: number; before?: Walk };
export type RailOption = { legs: RailLeg[]; finish?: Walk; train: Ride; trainArrival: number };
export function isTrain(ride: { mode: number; agency: string }) {
  return [0, 1, 2].includes(ride.mode) || ride.agency === 'כרמלית';
}
type Hub = { stop: Platform; groups: { edge: PlatformEvents; gap: number; walk?: Walk }[] };
type TrainCall = Ride & {
  id: string;
  arrive: number;
  board: number;
  alight: number;
  base: number;
  route: string;
};

export type RailKind = 'all' | 'national' | 'urban';
export async function railPlans(
  db: Reader,
  meta: Schedule,
  from: Stop,
  to: Stop,
  time: number,
  direct = false,
  pace: Pace = 'normal',
  kind: RailKind = 'all',
): Promise<RailOption[]> {
  const dates = span(meta, time, 6);
  if (!dates.values.length || from.id === to.id) return [];
  const last = time + 21600;
  const [sides, stations] = await Promise.all([
    endpoints(db, dates, from, to, time, pace, !direct),
    db.getAllAsync<Platform>(
      "SELECT DISTINCT s.id,s.code,s.name,s.lat,s.lon FROM routes r JOIN patterns p ON p.route=r.id JOIN visits v ON v.pattern=p.id JOIN stops s ON s.id=v.stop WHERE r.mode IN(0,1,2) OR r.agency='כרמלית'",
    ),
  ]);
  const { starts, ends, exits, entries, accessWalk } = sides;
  const nearby = new Map(stations.map((s) => [s.id, s]));
  if (!nearby.size) return [];
  // Coarse cells only select candidates. The radius check uses spherical distance.
  const index = new Map<number, Platform[]>();
  const cell = (v: Platform) => Math.floor(v.lat * 300) * 100000 + Math.floor(v.lon * 250);
  for (const stop of stations) {
    const key = cell(stop);
    if (!index.has(key)) index.set(key, []);
    index.get(key)!.push(stop);
  }
  const links = direct || pace === 'none' ? accessWalk : await walkLookup(db, [...nearby.keys()], pace);
  function hubs(edges: Map<string, PlatformEvents>, pins: Map<string, Stop>) {
    const hubs = new Map<string, Hub>();
    for (const id of pins.keys()) if (nearby.has(id)) hubs.set(id, { stop: nearby.get(id)!, groups: [] });
    for (const edge of edges.values()) {
      edge.events.sort((a, b) => a.at - b.at);
      const key = cell(edge.stop);
      for (const dx of [-100000, 0, 100000])
        for (const dy of [-1, 0, 1])
          for (const station of index.get(key + dx + dy) ?? []) {
            if (pace === 'none' && station.id !== edge.stop.id) continue;
            const gap = metersBetween(station, edge.stop);
            if (gap > 300) continue;
            if (!hubs.has(station.id)) hubs.set(station.id, { stop: station, groups: [] });
            hubs.get(station.id)!.groups.push({ edge, gap, walk: links(station.id, edge.stop.id) });
          }
    }
    return hubs;
  }
  const left = hubs(exits, starts.stops),
    right = hubs(entries, ends.stops);
  if (!left.size || !right.size) return [];
  const ids = [...new Set([...left.keys(), ...right.keys()])];
  // Read individual calls, not the Cartesian product of possible boarding and exit pairs.
  const rows = await db.getAllAsync<TrainCall>(
    dates.sql +
      'SELECT ' +
      rideFields +
      ',a.stop id,r.id route,d.base+u.start base,d.base+u.start+a.arr arrive,a.board,a.alight ' +
      boarding +
      "WHERE (r.mode IN(0,1,2) OR r.agency='כרמלית') AND a.stop IN (" +
      ids.map(() => '?').join(',') +
      ') ' +
      'AND d.base+u.start+a.dep>=? AND d.base+u.start+a.arr<=? ORDER BY u.trip,base,a.seq',
    ...dates.values,
    ...ids,
    time,
    last,
  );
  type Match = { extra?: RailLeg; walk?: Walk; cost: number };
  function connect(train: TrainCall, hub: Hub, first: boolean): Match | undefined {
    const endpoint = first ? from : to;
    const stop = (first ? starts : ends).stops.get(train.id);
    if (stop) {
      const walk = accessWalk(stop.id, endpoint.id);
      if (
        first &&
        stop.id !== endpoint.id &&
        train.depart - time < accessTime(stop.meters, walk, pace, from.current) + (train.mode === 2 ? 600 : 0)
      )
        return;
      return { walk, cost: (walk?.meters ?? stop.meters) * 2 };
    }
    if (direct) return;
    let best: Match | undefined;
    for (const { edge, gap, walk } of hub.groups) {
      const stamp = first ? train.depart : train.arrive;
      const events = edge.events;
      const earliest = first ? stamp - 2700 : stamp;
      let lo = 0,
        hi = events.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (events[mid].at < earliest) lo = mid + 1;
        else hi = mid;
      }
      for (let i = lo; i < events.length && events[i].at <= (first ? stamp : stamp + 2700); i++) {
        const { service: r, at, seq } = events[i];
        if (r.trip === train.trip || r.route === train.route || r.endpoint === train.id) continue;
        const same = edge.stop.id === train.id;
        const seconds = Math.max((walk?.minutes ?? 0) * 60, Math.ceil(gap * (pace === 'slow' ? 1.5 : 1)));
        const minimum = same ? 300 : seconds + (walk?.plaza || train.mode === 2 || r.mode === 2 ? 900 : 600);
        if (Math.abs(stamp - at) < minimum || (first ? r.at >= at : at >= r.at)) continue;
        const anchor = (first ? starts : ends).stops.get(r.endpoint)!;
        const access = accessWalk(anchor.id, endpoint.id);
        const cost =
          Math.abs(stamp - r.at) +
          2 * ((walk?.meters ?? gap) + (access?.meters ?? anchor.meters)) +
          (!same && !walk ? 240 : 0);
        if (best && best.cost <= cost) continue;
        const extra: RailLeg = first
          ? { board: anchor, alight: edge.stop, ride: { ...r, depart: r.at }, arrive: at, before: access }
          : { board: edge.stop, alight: anchor, ride: { ...r, depart: at, seq }, arrive: r.at, before: walk };
        best = { extra, walk: first ? walk : access, cost };
      }
    }
    return best;
  }
  type Candidate = { option: RailOption; score: number; arrival: number; departure: number };
  const candidates: Candidate[] = [];
  let boardings: { call: TrainCall; match: Match }[] = [];
  let runKey = '';
  let best: Candidate | undefined;
  for (const call of rows) {
    if ((kind === 'national' && call.mode !== 2) || (kind === 'urban' && call.mode === 2)) continue;
    const key = call.trip + '@' + call.base;
    if (runKey !== key) {
      if (best) candidates.push(best);
      best = undefined;
      boardings = [];
      runKey = key;
    }
    const out = right.get(call.id);
    if (out && call.alight === 0 && call.arrive <= last && boardings.length) {
      const end = connect(call, out, false);
      if (end)
        for (const { call: start, match } of boardings) {
          if (start.id === call.id || start.depart >= call.arrive || start.seq >= call.seq) continue;
          const a = match.extra,
            b = end.extra;
          if (
            a &&
            b &&
            (a.ride.trip === b.ride.trip || a.alight.id === b.board.id || a.board.id === b.alight.id)
          )
            continue;
          if (a && (a.board.id === call.id || a.alight.id === call.id)) continue;
          if (b && (b.board.id === start.id || b.alight.id === start.id)) continue;
          const departure = a?.ride.depart ?? start.depart,
            arrival = b?.arrive ?? call.arrive;
          const changes = Number(!!a) + Number(!!b);
          const score = arrival + changes * 240 + 0.25 * (match.cost + end.cost);
          if (best && best.score <= score) continue;
          const middle: RailLeg = {
            board: left.get(start.id)!.stop,
            alight: out.stop,
            ride: start,
            arrive: call.arrive,
            before: match.walk,
          };
          const legs = [...(a ? [a] : []), middle, ...(b ? [b] : [])];
          best = {
            arrival,
            departure,
            score,
            option: { legs, train: start, trainArrival: call.arrive, finish: end.walk },
          };
        }
    }
    const into = left.get(call.id);
    if (into && call.board === 0 && call.depart >= time) {
      const match = connect(call, into, true);
      if (match) boardings.push({ call, match });
    }
  }
  if (best) candidates.push(best);
  const shown: RailOption[] = [];
  const seen = new Set<string>();
  for (const c of candidates.sort(
    (a, b) => a.arrival - b.arrival || a.score - b.score || b.departure - a.departure,
  )) {
    const legs = c.option.legs;
    const key = legs
      .map((x, i) =>
        legs.length === 3 && i === 1 ? x.ride.agency + '-' + x.ride.line : x.ride.trip + '@' + x.ride.depart,
      )
      .join('|');
    if (
      shown.some(
        (prev) =>
          prev.legs.length <= legs.length &&
          prev.legs[0].ride.trip === legs[0].ride.trip &&
          prev.legs[prev.legs.length - 1].arrive <= c.arrival &&
          prev.legs[prev.legs.length - 1].alight.id === legs[legs.length - 1].alight.id,
      )
    )
      continue;
    if (seen.has(key)) continue;
    seen.add(key);
    shown.push(c.option);
    if (shown.length === 6) break;
  }
  // Frequent light rail departures should not displace every national option.
  if (kind === 'all') {
    for (const national of [true, false]) {
      if (shown.some((o) => (o.train.mode === 2) === national)) continue;
      const match = candidates.find((c) => (c.option.train.mode === 2) === national);
      if (match) {
        if (shown.length === 6) shown.pop();
        shown.push(match.option);
      }
    }
    shown.sort((a, b) => a.legs[a.legs.length - 1].arrive - b.legs[b.legs.length - 1].arrive);
  }
  return shown;
}

// A route can have different active patterns on different service days.
// Fetch actual runs for the chosen local date, including previous-day overflow.
export async function dailyRuns(db: Reader, meta: Schedule, route: string, time: number) {
  const midnight = midnightUTC(localDay(time));
  const start = anchor(midnight),
    end = anchor(midnight + 86400);
  const dates = span(meta, start, 24);
  if (!dates.values.length) return [];
  return db.getAllAsync<Ride>(
    dates.sql +
      'SELECT ' +
      rideFields +
      boarding +
      'WHERE r.id=? AND a.seq=(SELECT min(v.seq) FROM visits v WHERE v.pattern=p.id AND v.board=0) ' +
      'AND d.base+u.start+a.dep>=? AND d.base+u.start+a.dep<? ORDER BY depart,u.trip LIMIT 500',
    ...dates.values,
    route,
    start,
    end,
  );
}
export function callTimes(calls: Call[], ride: Ride) {
  const anchor = calls.find((c) => c.seq === ride.seq);
  if (!anchor) throw RangeError('Trip stop missing');
  const start = ride.depart - anchor.dep;
  return calls.map((c) => ({ arrive: start + c.arr, depart: start + c.dep }));
}
// Probe overlapping six-hour windows only on user request. Keep the original
// date intact, including when a search crosses midnight or the feed expires.
export async function laterRail(
  db: Reader,
  meta: Schedule,
  from: Stop,
  to: Stop,
  time: number,
  direct = false,
  pace: Pace = 'normal',
  kind: RailKind = 'all',
  active: () => boolean = () => true,
) {
  const horizon = time + 36 * 3600;
  for (let hour = 3; hour <= 33; hour += 3) {
    const start = time + hour * 3600;
    if (!active() || !inRange(meta, start)) break;
    const plans = await railPlans(db, meta, from, to, start, direct, pace, kind);
    if (!active()) break;
    const available = plans.filter((p) => p.legs[0].ride.depart <= horizon);
    const first = available.find((p) => p.train.mode === 2) ?? available[0];
    if (first) return first;
  }
  return null;
}
