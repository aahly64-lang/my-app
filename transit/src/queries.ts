// Public times are Unix seconds. A GTFS clock is relative to local noon minus 12h.
export interface Reader {
  getAllAsync<T>(sql: string, ...values: (number | string)[]): Promise<T[]>;
}
export interface Schedule {
  firstDay: string;
  lastDay: string;
  maxSeconds: number;
  maxLeg?: number;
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
  address?: boolean;
  corrected?: boolean;
  landmark?: string;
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
  change?: { name: string; code: string; stop?: Platform; at: number; next: Ride };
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
// Match the displayed timetable minutes. A stop at 08:42:13 is shown as 08:42.
export function scheduledWait(atStop: number, now: number) {
  if (atStop < now) return '';
  const minutes = Math.floor(atStop / 60) - Math.floor(now / 60);
  if (!minutes) return 'בדקה זו';
  if (atStop - now < 60) return 'בעוד פחות מדקה';
  return minutes === 1 ? 'בעוד דקה' : 'בעוד ' + minutes + ' דק׳';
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
/** Four in the morning: night lines still belong to the evening before. */
const dayBreak = 4 * 3600;
export function serviceDay(t: number) {
  const date = midnightUTC(localDay(t - dayBreak));
  return { weekday: new Date(date * 1000).getUTCDay(), end: anchor(date + 86400) + dayBreak };
}
export function inRange(meta: Schedule, t: number) {
  const key = localDay(t);
  return key >= meta.firstDay && key <= meta.lastDay;
}
export async function metadata(db: Reader): Promise<Schedule> {
  const [row] = await db.getAllAsync<Schedule>(
    'SELECT firstDay,lastDay,maxSeconds,(SELECT max(max(arr,dep)) FROM visits) maxLeg FROM meta',
  );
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
    date <= Math.min(today + Math.ceil(hours / 24) * 86400, midnightUTC(meta.lastDay));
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
// Bound only the FIRST boarding to [time, time + 6h). Derive enough calendar
// coverage for subsequent legs from actual pattern offsets and transfer limits.
export const departureWindow = 6 * 3600;
function horizon(meta: Schedule, time: number, legs: number) {
  const lastBoard = time + departureWindow - 1;
  const leg = meta.maxLeg ?? meta.maxSeconds;
  const finish = lastBoard + legs * leg + (legs - 1) * 2700;
  return { lastBoard, finish, dates: span(meta, time, (finish - time) / 3600) };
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
export function addressPoint(name: string, lat: number, lon: number): Stop {
  const point = locationPoint(lat, lon);
  return {
    ...point,
    name: name.trim(),
    id: '@place/' + lat.toFixed(5) + '/' + lon.toFixed(5),
    address: true,
  };
}
export const locationRange = 2000;
// A wider search helps in towns with dispersed stops, without flooding urban calls with distant pins.
export async function endpointStops(db: Reader, point: Stop, role: 'board' | 'alight') {
  const close = await localStops(db, point.lat, point.lon, 1000, role, 256);
  if (close.length >= 16) return close;
  return localStops(db, point.lat, point.lon, locationRange, role, 256);
}
export function footMinutes(meters: number, pace: Pace) {
  return Math.max(1, Math.ceil((meters * 1.35) / (pace === 'slow' ? 50 : 70)));
}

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
  const all = await endpointStops(db, endpoint, role);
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
export async function patternRoute(db: Reader, pattern: number) {
  const [row] = await db.getAllAsync<{ route: string; mode: number }>(
    'SELECT p.route,r.mode FROM patterns p JOIN routes r ON r.id=p.route WHERE p.id=?',
    pattern,
  );
  if (!row) throw Error('Unknown pattern');
  return row;
}
export async function stopRoutes(db: Reader, stop: string) {
  const rows = await db.getAllAsync<{ route: string }>(
    'SELECT DISTINCT p.route FROM visits v JOIN patterns p ON p.id=v.pattern JOIN routes r ON r.id=p.route ' +
      'WHERE v.stop=? AND v.board=0 AND r.mode<>2',
    stop,
  );
  return rows.map((r) => r.route);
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
/** Departures of the line of one leg, from its boarding stop to its final stop. */
export function lineDepartures(db: Reader, meta: Schedule, leg: RailLeg, time: number) {
  const dates = span(meta, time, 6);
  if (!dates.values.length) return Promise.resolve([]);
  return db.getAllAsync<Ride>(
    dates.sql +
      'SELECT ' +
      rideFields +
      boarding +
      'WHERE a.stop=? AND a.board=0 AND r.line=? AND r.agency=? AND r.mode=? ' +
      'AND d.base+u.start+a.dep BETWEEN ? AND ? ' +
      'AND EXISTS (SELECT 1 FROM visits z WHERE z.pattern=a.pattern AND z.seq>a.seq AND z.stop=? AND z.alight=0) ' +
      'ORDER BY depart,u.trip LIMIT 40',
    ...dates.values,
    leg.board.id,
    leg.ride.line,
    leg.ride.agency,
    leg.ride.mode,
    time,
    time + departureWindow - 1,
    leg.alight.id,
  );
}
export async function departures(db: Reader, meta: Schedule, stop: string, time: number, route?: string) {
  const dates = span(meta, time, 6);
  if (!dates.values.length) return [];
  return db.getAllAsync<Ride & { atStop: number }>(
    dates.sql +
      'SELECT d.base+u.start+a.arr atStop,' +
      rideFields +
      boarding +
      'WHERE a.stop=? AND a.board=0 AND d.base+u.start+a.dep BETWEEN ? AND ? ' +
      (route ? 'AND r.id=? ' : '') +
      'ORDER BY depart,line,u.trip LIMIT 30',
    ...dates.values,
    stop,
    time,
    time + departureWindow - 1,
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
  const { dates, lastBoard, finish } = horizon(meta, time, 2);
  if (!dates.values.length) return [];
  const direct = await db.getAllAsync<Journey>(
    dates.sql +
      'SELECT ' +
      rideFields +
      ',b.seq endSeq,d.base+u.start+b.arr arrive ' +
      boarding +
      'JOIN visits b ON b.pattern=a.pattern AND b.seq>a.seq WHERE a.stop=? AND b.stop=? ' +
      'AND a.board=0 AND b.alight=0 AND d.base+u.start+a.dep BETWEEN ? AND ? ' +
      'ORDER BY depart,arrive,u.trip',
    ...dates.values,
    from,
    to,
    time,
    lastBoard,
  );
  if (!transfers) return direct;
  type Change = Journey & {
    stopId: string;
    lat: number;
    lon: number;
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
SELECT r.line,r.agency,r.mode,p.head,p.id pattern,a.trip,a.seq,a.depart,s.name,s.code,s.id stopId,s.lat,s.lon,
       a.base+x.arr AS at, b.endSeq,b.nextSeq,p2.id nextPattern,p2.head nextHead,
       r2.line nextLine,r2.agency nextAgency,r2.mode nextMode,b.trip nextTrip,b.nextDepart,b.arrive
FROM starts a JOIN visits x ON x.pattern=a.pattern AND x.seq>a.seq
JOIN onward b ON b.stop=x.stop AND b.nextDepart BETWEEN a.base+x.arr+300 AND a.base+x.arr+2700
JOIN patterns p ON p.id=a.pattern JOIN routes r ON r.id=p.route
JOIN patterns p2 ON p2.id=b.pattern JOIN routes r2 ON r2.id=p2.route
JOIN stops s ON s.id=x.stop
WHERE x.alight=0 AND x.stop<>? AND p.route<>p2.route
ORDER BY a.depart,b.arrive,b.nextDepart,a.trip,b.trip,x.seq LIMIT 1200`,
    ...dates.values,
    from,
    time,
    lastBoard,
    to,
    to,
    time,
    finish,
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
        stop: { id: v.stopId, name: v.name, code: v.code, lat: v.lat, lon: v.lon },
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
  return results.sort((a, b) => a.depart - b.depart || a.arrive - b.arrive);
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
  if (fromFix) return 120 + footMinutes(dist, pace) * 60;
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
      'AND d.base+u.start+a.dep BETWEEN ? AND ? ' +
      'ORDER BY depart,arrive,u.trip LIMIT 4000',
    ...dates.values,
    ...starts.map((s) => s.id),
    ...ends.map((s) => s.id),
    from.id,
    to.id,
    time,
    time + departureWindow - 1,
  );
  const walk = await walkLookup(db, [from.id, to.id], pace);
  const options = new Map<string, Suggestion>();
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
    // Multiple platforms can serve the same trip. Keep its shortest approach,
    // but never throw away the next service merely because it uses the same stops.
    const prev = options.get(ride.trip);
    if (!prev || start.meters + end.meters < prev.start.meters + prev.end.meters)
      options.set(ride.trip, { start, end, ride, approach, finish });
  }
  return [...options.values()].sort((a, b) => a.ride.depart - b.ride.depart || a.ride.arrive - b.ride.arrive);
}

// Both platforms are explicit. A small straight-line gap does not prove a pedestrian connection.
export type Platform = Pick<Stop, 'id' | 'name' | 'code' | 'lat' | 'lon'>;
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
  const { dates, finish } = horizon(meta, time, 2);
  if (!dates.values.length || from.id === to.id) return [];
  const { starts, ends, exits, entries, accessWalk } = await endpoints(
    db,
    dates,
    from,
    to,
    time,
    pace,
    'change',
    finish,
  );
  if (!exits.size || !entries.size) return [];
  // Only compare adjacent cells, then test the actual distance and the two clocks at the interchange.
  const grid = new Map<number, PlatformEvents[]>();
  // Every onward trip gets a number. Comparing by a text key took most of the time in a dense city.
  const numbers = new Map<string, number>();
  const onward = new Map<Service, number>();
  for (const entry of entries.values()) {
    entry.events.sort((a, b) => a.at - b.at);
    for (const { service } of entry.events) {
      if (onward.has(service)) continue;
      const trip = service.trip + '@' + service.base;
      if (!numbers.has(trip)) numbers.set(trip, numbers.size);
      onward.set(service, numbers.get(trip)! * 2);
    }
  }
  for (const entry of entries.values()) {
    const key = cellOf(entry.stop);
    if (!grid.has(key)) grid.set(key, []);
    grid.get(key)!.push(entry);
  }
  const walking = await walkLookup(
    db,
    exits.size < entries.size ? [...exits.keys()] : [...entries.keys()],
    pace,
  );
  const best = new Map<number, Connection>();
  const scores = new Float64Array(numbers.size * 2).fill(Infinity);
  for (const { stop: off, events } of exits.values()) {
    const key = cellOf(off);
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
              const shorterWalk = (from.current && start.meters <= 400) || (to.current && end.meters <= 400);
              const id = onward.get(b)! + (shorterWalk ? 1 : 0);
              if (scores[id] <= score) continue;
              scores[id] = score;
              const next: Ride = { ...b, seq: entry.seq, depart: entry.at };
              const change = { name: off.name, code: off.code, at: exit.at, next };
              const ride = { ...a, depart: a.at, arrive: b.at, endSeq: b.seq, change };
              best.set(id, {
                start,
                end,
                off,
                on,
                gap,
                ride,
                transfer,
                approach: accessWalk(from.id, start.id),
                finish: accessWalk(end.id, to.id),
              });
            }
          }
        }
      }
  }
  return [...best.values()].sort((a, b) => a.ride.depart - b.ride.depart || a.ride.arrive - b.ride.arrive);
}

// Cells are wider than 300 m across Israel, so only adjacent cells have to be compared.
const cellOf = (s: { lat: number; lon: number }) => Math.floor(s.lat * 300) * 100000 + Math.floor(s.lon * 250);
const around = [-100000, 0, 100000].flatMap((dx) => [-1, 0, 1].map((dy) => dx + dy));
type Visit = Platform & {
  pattern: number;
  seq: number;
  dep: number;
  arr: number;
  board: number;
  alight: number;
};
type Side = {
  stops: Map<string, Stop & { meters: number }>;
  /** Where each pattern stops at this end. */
  anchors: Map<number, { stop: string; seq: number }[]>;
};
async function endpoints(
  db: Reader,
  dates: ReturnType<typeof span>,
  from: Stop,
  to: Stop,
  time: number,
  pace: Pace,
  /** What the middle of the trip is: nothing, a change of vehicle, or a ride from one of these stops to another. */
  middle: 'none' | 'change' | 'bridge' | Platform[],
  latest: number,
) {
  const distance = metersBetween(from, to);
  const radius = Math.min(300, Math.floor(distance / 3));
  const accessWalk = await walkLookup(db, [from.id, to.id], pace);
  // Keep the explicitly selected platform even in dense stations.
  async function side(endpoint: Stop, first: boolean): Promise<Side> {
    const role = first ? 'board' : 'alight';
    const nearby = pace === 'none' ? [] : await candidates(db, endpoint, radius, role, 16);
    const stops = new Map(nearby.map((s) => [s.id, s]));
    if (!endpoint.current) stops.set(endpoint.id, { ...endpoint, meters: 0 });
    const anchors: Side['anchors'] = new Map();
    if (middle === 'none' || !stops.size) return { stops, anchors };
    const rows = await db.getAllAsync<{ pattern: number; stop: string; seq: number }>(
      'SELECT pattern,stop,seq FROM visits WHERE stop IN (' +
        [...stops].map(() => '?').join(',') +
        ') AND ' +
        role +
        '=0',
      ...stops.keys(),
    );
    for (const { pattern, stop, seq } of rows) {
      if (!anchors.has(pattern)) anchors.set(pattern, []);
      anchors.get(pattern)!.push({ stop, seq });
    }
    return { stops, anchors };
  }
  const [starts, ends] = await Promise.all([side(from, true), side(to, false)]);
  const exits = new Map<string, PlatformEvents>(),
    entries = new Map<string, PlatformEvents>();
  if (middle === 'none' || !starts.anchors.size || !ends.anchors.size)
    return { starts, ends, accessWalk, exits, entries };

  // A busy destination has thousands of arrivals before a long trip gets there, so a limit on their
  // number hides the trip. First find by the order of stops alone which lines can take part, and at
  // which stops. Timings are read only for those.
  const patterns = [...new Set([...starts.anchors.keys(), ...ends.anchors.keys()])];
  const outs: Visit[] = [],
    ins: Visit[] = [];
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
      if (v.alight === 0 && starts.anchors.get(v.pattern)?.some((a) => a.seq < v.seq && a.stop !== v.id)) outs.push(v);
      if (v.board === 0 && ends.anchors.get(v.pattern)?.some((a) => a.seq > v.seq && a.stop !== v.id)) ins.push(v);
    }
  }
  /** Stops of `rows` within walking distance of one of `others`. */
  function close(rows: Visit[], others: Platform[]) {
    const grid = new Map<number, Platform[]>();
    for (const o of new Map(others.map((x) => [x.id, x])).values()) {
      const key = cellOf(o);
      if (!grid.has(key)) grid.set(key, []);
      grid.get(key)!.push(o);
    }
    const known = new Map<string, boolean>();
    return rows.filter((v) => {
      let ok = known.get(v.id);
      if (ok === undefined) {
        const key = cellOf(v);
        ok = around.some((d) => grid.get(key + d)?.some((o) => o.id === v.id || metersBetween(o, v) <= 300));
        known.set(v.id, ok);
      }
      return ok;
    });
  }
  function nearest(rows: Visit[], point: Stop) {
    const all = [...new Map(rows.map((v) => [v.id, v])).values()].map((v) => ({
      id: v.id,
      meters: metersBetween(v, point),
    }));
    const kept = new Set(
      all
        .sort((a, b) => a.meters - b.meters)
        .slice(0, 240)
        .map((v) => v.id),
    );
    return rows.filter((v) => kept.has(v.id));
  }
  const useful =
    middle === 'bridge'
      ? [nearest(outs, to), nearest(ins, from)]
      : middle === 'change'
        ? [close(outs, ins), close(ins, outs)]
        : [close(outs, middle), close(ins, middle)];
  const [usefulOuts, usefulIns] = useful;

  async function runs(end: Side, visits: Visit[], first: boolean) {
    const active = new Map<number, Service[]>();
    if (!visits.length) return active;
    const offset = first ? 'a.dep' : 'a.arr';
    const services = await db.getAllAsync<Service>(
      dates.sql +
        'SELECT a.stop endpoint,a.pattern,a.seq,u.trip,p.route,p.head,r.line,r.agency,r.mode,' +
        'd.base+u.start base,d.base+u.start+' +
        offset +
        ' at ' +
        boarding +
        'WHERE a.pattern IN (SELECT value FROM json_each(?)) AND a.stop IN (' +
        [...end.stops].map(() => '?').join(',') +
        ') AND a.' +
        (first ? 'board' : 'alight') +
        '=0 AND d.base+u.start+' +
        offset +
        ' BETWEEN ? AND ? ORDER BY at,u.trip,a.seq LIMIT ' +
        // Between two close and busy places there is something every minute. More of it only takes time.
        (distance < 20000 ? 3000 : 8000),
      ...dates.values,
      JSON.stringify([...new Set(visits.map((v) => v.pattern))]),
      ...end.stops.keys(),
      // Nothing arrives sooner than a straight line at 125 km/h.
      first ? time : time + Math.floor(distance / 35),
      first ? time + departureWindow - 1 : latest,
    );
    for (const run of services) {
      const access = end.stops.get(run.endpoint)!;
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
    return active;
  }
  // Nobody spends hours on a short distance: two hours, and an hour for every 15 km.
  latest = Math.min(latest, time + departureWindow + 7200 + Math.ceil(distance / 4.17));
  const [leaving, reaching] = await Promise.all([runs(starts, usefulOuts, true), runs(ends, usefulIns, false)]);
  function record(target: Map<string, PlatformEvents>, visit: Visit, service: Service, at: number) {
    if (at < time || at > latest) return;
    const { id, code, name, lat, lon, seq } = visit;
    if (!target.has(id)) target.set(id, { stop: { id, code, name, lat, lon }, events: [] });
    target.get(id)!.events.push({ service, at, seq });
  }
  for (const v of usefulOuts)
    for (const r of leaving.get(v.pattern) ?? [])
      if (v.seq > r.seq && v.id !== r.endpoint) record(exits, v, r, r.base + v.arr);
  for (const v of usefulIns)
    for (const r of reaching.get(v.pattern) ?? [])
      if (v.seq < r.seq && v.id !== r.endpoint) record(entries, v, r, r.base + v.dep);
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
  bridge = false,
): Promise<RailOption[]> {
  const { dates, finish, lastBoard } = horizon(meta, time, direct ? 1 : 3);
  if (!dates.values.length || from.id === to.id) return [];
  const last = direct ? finish : finish - (meta.maxLeg ?? meta.maxSeconds) - 2700;
  const stations = bridge
    ? []
    : await db.getAllAsync<Platform>(
        "SELECT DISTINCT s.id,s.code,s.name,s.lat,s.lon FROM routes r JOIN patterns p ON p.route=r.id JOIN visits v ON v.pattern=p.id JOIN stops s ON s.id=v.stop WHERE r.mode IN(0,1,2) OR r.agency='כרמלית'",
      );
  const { starts, ends, exits, entries, accessWalk } = await endpoints(
    db,
    dates,
    from,
    to,
    time,
    pace,
    direct ? 'none' : bridge ? 'bridge' : stations,
    finish,
  );
  // For two bus transfers, intersect reachable platforms before reading runs.
  // Include physically mapped links only, and keep the SQL argument count bounded.
  if (bridge) {
    if (direct || !entries.size || !exits.size) return [];
    const nearest = (items: Map<string, PlatformEvents>, dest: Stop) =>
      [...items.values()]
        .sort((a, b) => metersBetween(a.stop, dest) - metersBetween(b.stop, dest))
        .slice(0, 240)
        .map((x) => x.stop.id);
    const sides = [nearest(exits, to), nearest(entries, from)];
    const mapped =
      pace !== 'none' &&
      (await db.getAllAsync("SELECT 1 FROM sqlite_master WHERE type='table' AND name='walks'")).length;
    const side = (name: string) =>
      name +
      '0(id) AS (SELECT value FROM json_each(?)), ' +
      name +
      '(id) AS MATERIALIZED (SELECT id FROM ' +
      name +
      '0' +
      (mapped
        ? ' UNION SELECT b FROM walks JOIN ' +
          name +
          '0 ON a=id WHERE meters<=300 UNION SELECT a FROM walks JOIN ' +
          name +
          '0 ON b=id WHERE meters<=300'
        : '') +
      ')';
    const points = await db.getAllAsync<Platform>(
      'WITH ' +
        side('src') +
        ', ' +
        side('dst') +
        ', paths AS MATERIALIZED (SELECT v.pattern,min(v.seq) first FROM src JOIN visits v ON v.stop=src.id WHERE v.board=0 GROUP BY v.pattern), ' +
        'useful AS MATERIALIZED (SELECT DISTINCT p.pattern FROM dst JOIN visits w ON w.stop=dst.id JOIN paths p ON p.pattern=w.pattern AND p.first<w.seq WHERE w.alight=0) ' +
        'SELECT DISTINCT s.id,s.code,s.name,s.lat,s.lon FROM useful u JOIN visits v ON v.pattern=u.pattern JOIN stops s ON s.id=v.stop WHERE v.stop IN (SELECT id FROM src UNION SELECT id FROM dst) LIMIT 800',
      ...sides.map((v) => JSON.stringify(v)),
    );
    stations.push(...points);
  }
  const nearby = new Map(stations.map((s) => [s.id, s]));
  if (!nearby.size) return [];
  // Coarse cells only select candidates. The radius check uses spherical distance.
  const index = new Map<number, Platform[]>();
  for (const stop of stations) {
    const key = cellOf(stop);
    if (!index.has(key)) index.set(key, []);
    index.get(key)!.push(stop);
  }
  const links = direct || pace === 'none' ? accessWalk : await walkLookup(db, [...nearby.keys()], pace);
  function hubs(edges: Map<string, PlatformEvents>, pins: Map<string, Stop>) {
    const hubs = new Map<string, Hub>();
    for (const id of pins.keys())
      if (!bridge && nearby.has(id)) hubs.set(id, { stop: nearby.get(id)!, groups: [] });
    for (const edge of edges.values()) {
      edge.events.sort((a, b) => a.at - b.at);
      const key = cellOf(edge.stop);
      for (const dx of [-100000, 0, 100000])
        for (const dy of [-1, 0, 1])
          for (const station of index.get(key + dx + dy) ?? []) {
            if (pace === 'none' && station.id !== edge.stop.id) continue;
            const gap = metersBetween(station, edge.stop);
            if (gap > 300) continue;
            if (bridge && station.id !== edge.stop.id && !links(station.id, edge.stop.id)) continue;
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
  const bridgePatterns = bridge
    ? 'AND a.pattern IN (SELECT x.pattern FROM visits x WHERE x.stop IN (SELECT value FROM json_each(?)) AND x.board=0 GROUP BY x.pattern INTERSECT SELECT y.pattern FROM visits y WHERE y.stop IN (SELECT value FROM json_each(?)) AND y.alight=0) '
    : '';
  const rows = await db.getAllAsync<TrainCall>(
    dates.sql +
      'SELECT ' +
      rideFields +
      ',a.stop id,r.id route,d.base+u.start base,d.base+u.start+a.arr arrive,a.board,a.alight ' +
      boarding +
      (bridge
        ? 'WHERE r.mode=3 AND a.stop IN ('
        : "WHERE (r.mode IN(0,1,2) OR r.agency='כרמלית') AND a.stop IN (") +
      ids.map(() => '?').join(',') +
      ') ' +
      bridgePatterns +
      'AND d.base+u.start+a.dep>=? AND d.base+u.start+a.arr<=? ORDER BY u.trip,base,a.seq' +
      (bridge ? ' LIMIT 18000' : ''),
    ...dates.values,
    ...ids,
    ...(bridge ? [JSON.stringify([...left.keys()]), JSON.stringify([...right.keys()])] : []),
    time,
    bridge ? Math.min(last, lastBoard + 14400) : last,
  );
  type Match = { extra?: RailLeg; walk?: Walk; cost: number };
  function connect(train: TrainCall, hub: Hub, first: boolean): Match | undefined {
    const endpoint = first ? from : to;
    const stop = (first ? starts : ends).stops.get(train.id);
    if (stop && !bridge) {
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
        if (bridge && r.mode !== 3) continue;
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
          if (departure > lastBoard) continue;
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
  const seen = new Set<string>();
  const shown: RailOption[] = [];
  for (const { option } of candidates.sort(
    (a, b) => a.departure - b.departure || a.arrival - b.arrival || a.score - b.score,
  )) {
    const key = option.legs.map((l) => l.ride.trip + '@' + l.ride.depart).join('|');
    if (!seen.has(key)) {
      seen.add(key);
      shown.push(option);
    }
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
// Probe subsequent six-hour windows only on user request. Keep the original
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
  for (let hour = 6; hour <= 30; hour += 6) {
    const start = time + hour * 3600;
    if (!active() || !inRange(meta, start)) break;
    const plans = await railPlans(db, meta, from, to, start, direct, pace, kind);
    if (!active()) break;
    const available = plans.filter((p) => p.legs[0].ride.depart <= horizon);
    const first = available[0];
    if (first) return first;
  }
  return null;
}

// Normalize every source before deduplication or sorting. A change of vehicle,
// not a walking segment, increments the change count.
export type TripOrder = 'depart' | 'arrive' | 'duration' | 'changes' | 'walking';
export const orders: Record<TripOrder, string> = {
  depart: 'שעת יציאה',
  arrive: 'הגעה מוקדמת',
  duration: 'משך הנסיעה',
  changes: 'פחות החלפות',
  walking: 'פחות הליכה',
};
export type Itinerary = {
  key: string;
  legs: RailLeg[];
  finish?: Walk;
  depart: number;
  arrive: number;
  duration: number;
  changes: number;
  walking: number;
  walkCount: number;
  walkMinutes?: number;
};
export function itinerary(from: Stop, to: Stop, legs: RailLeg[], finish?: Walk): Itinerary {
  const first = legs[0],
    last = legs[legs.length - 1];
  const depart = first.ride.depart,
    arrive = last.arrive;
  let walking = 0,
    walkCount = 0,
    minutes = 0,
    complete = true;
  function segment(a: Platform, b: Platform, w?: Walk) {
    if (a.id === b.id) return;
    walkCount++;
    walking += w?.meters ?? metersBetween(a, b);
    if (w) minutes += w.minutes;
    else complete = false;
  }
  legs.forEach((leg, i) => segment(i ? legs[i - 1].alight : from, leg.board, leg.before));
  segment(last.alight, to, finish);
  return {
    key: legs.map((l) => l.ride.trip + '@' + l.ride.depart + ':' + l.board.id + '-' + l.alight.id).join('|'),
    legs,
    depart,
    arrive,
    finish,
    duration: arrive - depart,
    changes: legs.length - 1,
    walking,
    walkCount,
    walkMinutes: complete ? minutes : undefined,
  };
}
export function sortTrips(rows: Itinerary[], order: TripOrder) {
  return [...rows].sort(
    (a, b) =>
      a[order] - b[order] ||
      a.depart - b.depart ||
      a.arrive - b.arrive ||
      a.changes - b.changes ||
      a.walking - b.walking ||
      a.legs.reduce((n, l, i) => n || l.ride.depart - b.legs[i].ride.depart, 0) ||
      a.key.localeCompare(b.key),
  );
}
export function asItinerary(from: Stop, to: Stop, ride: Journey, near?: Suggestion, connection?: Connection) {
  const board = near?.start ?? from,
    alight = near?.end ?? to;
  if (!ride.change)
    return itinerary(
      from,
      to,
      [{ board, alight, ride, arrive: ride.arrive, before: near?.approach }],
      near?.finish,
    );
  const off = connection?.off ?? ride.change.stop;
  if (!off) throw Error('Missing transfer platform');
  return itinerary(
    from,
    to,
    [
      { ride, board, alight: off, arrive: ride.change.at, before: near?.approach },
      {
        ride: ride.change.next,
        board: connection?.on ?? off,
        alight,
        arrive: ride.arrive,
        before: connection?.transfer,
      },
    ],
    near?.finish,
  );
}
export function mergeTrips(regular: Itinerary[], rail: Itinerary[], time: number) {
  const unique = new Map<string, Itinerary>();
  for (const trip of [...regular, ...rail]) {
    if (trip.depart < time || trip.depart >= time + departureWindow || trip.arrive < trip.depart) continue;
    const prev = unique.get(trip.key);
    if (!prev || prev.walking > trip.walking) unique.set(trip.key, trip);
  }
  // If the first vehicle itself reaches the same destination sooner, do
  // not add a detour that gets off it, changes and doubles back.
  const direct = new Map<string, number>();
  const sameStart = (v: Itinerary) =>
    v.legs[0].ride.trip + '@' + v.depart + '/' + v.legs[v.legs.length - 1].alight.id;
  for (const v of unique.values()) if (!v.changes) direct.set(sameStart(v), v.arrive);
  return sortTrips(
    [...unique.values()].filter((v) => !v.changes || (direct.get(sameStart(v)) ?? Infinity) > v.arrive),
    'depart',
  );
}
export async function itineraries(
  db: Reader,
  meta: Schedule,
  from: Stop,
  to: Stop,
  time: number,
  direct = false,
  pace: Pace = 'normal',
  railOnly = false,
  kind: RailKind = 'all',
) {
  const regular = async () => {
    if (railOnly) return [];
    const exact = from.current || to.current ? [] : await plan(db, meta, from.id, to.id, time, !direct);
    const base = exact.map((r) => asItinerary(from, to, r));
    const nearby = await nearbyDirect(db, meta, from, to, time, pace);
    const alternatives = nearby.map((s) => asItinerary(from, to, s.ride, s));
    const fast = [
      ...base,
      ...alternatives.filter((t) => !base.some((b) => b.legs[0].ride.trip === t.legs[0].ride.trip)),
    ];
    if (direct || pace === 'none') return fast;
    const connections = await nearbyChanges(db, meta, from, to, time, pace);
    return [
      ...fast,
      ...connections
        .map((c) => asItinerary(from, to, c.ride, c, c))
        .filter(
          (t) =>
            !fast.some(
              (b) =>
                (b.depart >= t.depart &&
                  b.arrive <= t.arrive &&
                  b.walking <= t.walking &&
                  (!(from.current || to.current) ||
                    (metersBetween(from, b.legs[0].board) <= metersBetween(from, t.legs[0].board) &&
                      metersBetween(to, b.legs[b.legs.length - 1].alight) <=
                        metersBetween(to, t.legs[t.legs.length - 1].alight)))) ||
                (b.legs[0].ride.trip === t.legs[0].ride.trip &&
                  b.legs[b.legs.length - 1]?.ride.trip === t.legs[1].ride.trip),
            ),
        ),
    ];
  };
  const [standard, rail] = await Promise.allSettled([
    regular(),
    railPlans(db, meta, from, to, time, direct, pace, railOnly ? kind : 'all'),
  ]);
  if (rail.status === 'rejected' && (railOnly || standard.status === 'rejected')) throw rail.reason;
  const rows = mergeTrips(
    standard.status === 'fulfilled' ? standard.value : [],
    rail.status === 'fulfilled' ? rail.value.map((o) => itinerary(from, to, o.legs, o.finish)) : [],
    time,
  );
  return {
    rows,
    hasRail: rows.some((row) => row.legs.some((l) => isTrain(l.ride))),
    warning:
      rail.status === 'rejected'
        ? 'חיפוש הרכבות נכשל. אפשר לנסות שוב.'
        : standard.status === 'rejected'
          ? 'חלק מהנסיעות לא נטענו. אפשר לנסות שוב.'
          : '',
  };
}

// An endpoint may be a stop, address, or one-time GPS fix. Keep scheduled
// board/alight times intact; add the approach, transfer and egress separately.
export type Choices = {
  arriveBy?: boolean;
  direct?: boolean;
  pace?: Pace;
  railOnly?: boolean;
  kind?: RailKind;
  minBuffer?: number;
  maxWalk?: number;
  extended?: boolean;
  avoidStairs?: boolean;
};
export type PlannedTrip = Itinerary & {
  leave: number;
  reach: number;
  buffer?: number;
  estimated: boolean;
  walkingTime: number;
  beforeMinutes: number;
  afterMinutes: number;
  walkParts: number[];
};
export function completeTrip(row: Itinerary, from: Stop, to: Stop, pace: Pace): PlannedTrip {
  const walkParts: number[] = [];
  let estimated = false,
    walkingTime = 0,
    beforeMinutes = 0,
    buffer: number | undefined;
  const walk = (a: Platform, b: Platform, w?: Walk) => {
    if (a.id === b.id) return 0;
    if (!w) estimated = true;
    const minutes = w?.minutes ?? footMinutes(metersBetween(a, b), pace);
    walkingTime += minutes;
    return minutes;
  };
  row.legs.forEach((leg, i) => {
    const prev = row.legs[i - 1];
    const minutes = walk(prev?.alight ?? from, leg.board, leg.before);
    walkParts.push(minutes);
    if (!prev) beforeMinutes = minutes ? minutes + 2 + (leg.ride.mode === 2 ? 10 : 0) : 0;
    else {
      const transfer = Math.floor((leg.ride.depart - prev.arrive) / 60) - minutes;
      buffer = Math.min(buffer ?? Infinity, transfer);
    }
  });
  const last = row.legs[row.legs.length - 1];
  const afterMinutes = walk(last.alight, to, row.finish);
  return {
    ...row,
    leave: row.depart - 60 * beforeMinutes,
    reach: row.arrive + 60 * afterMinutes,
    buffer,
    beforeMinutes,
    afterMinutes,
    walkParts: [...walkParts, afterMinutes],
    walkingTime,
    estimated,
  };
}
export type PlanOrder = 'best' | TripOrder | 'slack' | 'latest';
export const planOrders: Record<PlanOrder, string> = {
  best: 'המומלץ ביותר',
  ...orders,
  latest: 'יציאה מאוחרת',
  slack: 'מרווח להחלפה',
};
// Minutes, counted from the wanted end of the trip. A change costs six minutes and walking costs half
// as much again, so a slightly later but simpler trip can come first.
const effort = (p: PlannedTrip, arriveBy: boolean) =>
  (arriveBy ? -p.leave : p.reach) / 60 +
  (0.3 * (p.reach - p.leave)) / 60 +
  6 * p.changes +
  0.5 * p.walkingTime;
/** Trips that no other trip beats: none leaves as late, arrives as early and is as simple. */
export function worthwhile(rows: PlannedTrip[]) {
  return rows.filter(
    (p) =>
      !rows.some(
        (o) =>
          o.leave >= p.leave &&
          o.reach <= p.reach &&
          (o.leave > p.leave || o.reach < p.reach) &&
          o.changes <= p.changes &&
          o.walkingTime <= p.walkingTime + 5,
      ),
  );
}
export function rankPlans(rows: PlannedTrip[], order: PlanOrder, arriveBy = false) {
  const value = (p: PlannedTrip) =>
    order === 'best'
      ? effort(p, arriveBy)
      : order === 'slack'
      ? -(p.buffer ?? Infinity)
      : order === 'latest'
        ? -p.leave
        : order === 'duration'
          ? p.reach - p.leave
          : order === 'arrive'
            ? p.reach
            : order === 'depart'
              ? p.leave
              : order === 'walking'
                ? p.walkingTime
                : p[order];
  return [...rows].sort(
    (a, b) =>
      value(a) - value(b) ||
      a.reach - b.reach ||
      a.changes - b.changes ||
      a.walking - b.walking ||
      b.leave - a.leave,
  );
}
// A card represents one route: the same lines and the same stops. Keep concrete, valid trips
// inside it: never construct a connection by mixing legs from different runs.
export type PlanGroup = { key: string; trip: PlannedTrip; options: PlannedTrip[] };
export function groupPlans(
  rows: PlannedTrip[],
  order: PlanOrder,
  selections?: ReadonlyMap<string, string>,
  arriveBy = false,
): PlanGroup[] {
  const groups = new Map<string, Map<string, PlannedTrip>>();
  for (const p of rows) {
    const key = JSON.stringify([
      p.legs.map(({ ride: r, board, alight }) => [r.mode, r.agency, r.line, board.id, alight.id]),
      p.walkParts,
      p.estimated,
    ]);
    let times = groups.get(key);
    if (!times) {
      times = new Map();
      groups.set(key, times);
    }
    // Importers can supply several IDs for the same scheduled service.
    const schedule = JSON.stringify(p.legs.map((l) => [l.ride.depart, l.arrive]));
    if (!times.has(schedule)) times.set(schedule, p);
  }
  const cards = new Map<PlannedTrip, PlanGroup>();
  for (const [key, times] of groups) {
    const options = [...times.values()].sort((a, b) =>
      a.legs.reduce(
        (diff, l, i) => diff || l.ride.depart - b.legs[i].ride.depart || l.arrive - b.legs[i].arrive,
        0,
      ),
    );
    const selected = selections?.get(key);
    const trip = options.find((p) => p.key === selected) ?? rankPlans(options, order, arriveBy)[0];
    cards.set(trip, { key, trip, options });
  }
  return rankPlans([...cards.keys()], order, arriveBy).map((p) => cards.get(p)!);
}

export function searchStart(meta: Schedule, at: number, arriveBy = false) {
  if (!inRange(meta, at)) throw RangeError('Out of schedule range');
  if (!arriveBy) return at;
  const boundary = anchor(midnightUTC(meta.firstDay));
  return Math.max(boundary, at - departureWindow);
}
export async function searchTrips(
  db: Reader,
  meta: Schedule,
  from: Stop,
  to: Stop,
  at: number,
  choices: Choices = {},
) {
  const { pace = 'normal', direct = false, railOnly = false, kind = 'all', arriveBy = false } = choices;
  const start = searchStart(meta, at, arriveBy);
  const base = await itineraries(db, meta, from, to, start, direct, pace, railOnly, kind);
  const allowed = (p: PlannedTrip) =>
    p.leave >= start &&
    (!arriveBy || p.reach <= at) &&
    (p.buffer ?? Infinity) >= (choices.minBuffer ?? 0) &&
    (!choices.maxWalk || p.walkingTime <= choices.maxWalk) &&
    (!choices.avoidStairs || (!p.finish?.stairs && !p.legs.some((l) => l.before?.stairs)));
  const ready = (rows: Itinerary[]) => rows.map((r) => completeTrip(r, from, to, pace)).filter(allowed);
  const rows = ready(base.rows);
  let warning = base.warning;
  if (!rows.length && !railOnly && pace !== 'none' && (from.current || to.current)) {
    const mixed = (p: Stop) => (!p.current && railMode(p) !== 'any' ? { ...p, modes: undefined } : p);
    const a = mixed(from),
      b = mixed(to);
    if (a !== from || b !== to) {
      const fallback = await itineraries(db, meta, a, b, start, direct, pace, false, kind);
      rows.push(...ready(fallback.rows));
      warning ||= fallback.warning;
    }
  }
  const door = !!(from.current || to.current);
  // Also try a local feeder on either end when no short walk was found.
  const lookForFeeder =
    door &&
    pace !== 'none' &&
    rows.length > 0 &&
    rows.every((p) => p.walkingTime > 12) &&
    !rows.some((p) => p.changes >= 2);
  if (!direct && !railOnly && (!rows.length || choices.extended || lookForFeeder)) {
    try {
      const more = await railPlans(db, meta, from, to, start, false, pace, 'all', true);
      const best = new Map<string, PlannedTrip>();
      for (const p of ready(more.map((o) => itinerary(from, to, o.legs, o.finish)))) {
        if (p.legs.length !== 3 || p.depart >= start + departureWindow) continue;
        if (
          rows.some(
            (r) =>
              r.key === p.key ||
              (r.leave >= p.leave &&
                r.reach <= p.reach &&
                r.walking <= p.walking + 150 &&
                r.changes <= p.changes),
          )
        )
          continue;
        const id = p.legs[0].ride.trip + '@' + p.depart;
        const prev = best.get(id);
        if (!prev || prev.reach > p.reach || (prev.reach === p.reach && prev.walking > p.walking))
          best.set(id, p);
      }
      rows.push(...best.values());
    } catch {
      warning = 'חיפוש ההחלפה הנוספת נכשל. אפשר לנסות שוב.';
    }
  }
  // Repeated board/alight choices on the exact same vehicles can crowd out later departures.
  // Keep an alternative if it improves a door time, walking or connection buffer.
  const serviceGroups = new Map<string, PlannedTrip[]>();
  if (door)
    for (const p of rows) {
      const id = p.legs.map((l) => l.ride.trip + '@' + localDay(l.ride.depart)).join('|');
      const group = serviceGroups.get(id) ?? [];
      const beats = (a: PlannedTrip, b: PlannedTrip) =>
        a.leave >= b.leave &&
        a.reach <= b.reach &&
        a.walkingTime <= b.walkingTime &&
        (a.buffer ?? Infinity) >= (b.buffer ?? Infinity);
      if (!group.some((other) => beats(other, p)))
        serviceGroups.set(id, [...group.filter((other) => !beats(p, other)), p]);
    }
  const kept = door ? [...serviceGroups.values()].flat() : rows;
  return { rows: rankPlans(kept, arriveBy ? 'latest' : 'depart'), warning, start };
}

// Parse local Hebrew commands deterministically. No coordinates or calendar
// entries are transmitted. The user must choose the actual stop on each side.
export function readRequest(raw: string, reference: number) {
  const text = raw
    .replace(/[,.?!]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const match = text
    .replace(/(?:^| )(?:מחרתיים|מחר|היום)(?= |$)/g, ' ')
    .trim()
    .match(
      /(?:^|\s)מ(?:־|-)?\s*(.+?)\s+(?:ל[־-]?\s*)(.+?)(?=\s+(?:היום|מחר|מחרתיים|עד |בשעה |ב[־-]?\d|עם רכבת|ישיר|בלי |ללא |כולל |\d{1,2}:)|$)/,
    );
  if (!match) return;
  const hour = text.match(/(?:^|\s)(?:ב[־-]?)?(\d{1,2}):(\d\d)(?=\s|$)/);
  if (!hour || Number(hour[1]) > 23 || Number(hour[2]) > 59) return;
  const day =
    midnightUTC(localDay(reference)) + (text.includes('מחרתיים') ? 2 : text.includes('מחר') ? 1 : 0) * 86400;
  const at = anchor(day) + Number(hour[1]) * 3600 + Number(hour[2]) * 60;
  if (clock(at) !== hour[1].padStart(2, '0') + ':' + hour[2]) return;
  return {
    origin: match[1].trim(),
    destination: match[2].trim(),
    at,
    arriveBy: /(^| )עד |הגעה|להגיע/.test(text),
    railOnly: /עם רכבת|כולל רכבת/.test(text),
    direct: /ישיר|ללא החלפ|בלי החלפ/.test(text),
    noWalk: /בלי הליכה|ללא הליכה/.test(text),
  };
}
export function alertTimes(trip: PlannedTrip, nowAt: number) {
  return [
    {
      at: trip.leave - 600,
      title: 'בעוד 10 דקות יוצאים',
      body: 'יציאה מתוכננת ב־' + clock(trip.leave) + ' · ' + trip.legs[0].board.name,
    },
    ...trip.legs.map((l, i) => ({
      at: Math.max(l.ride.depart, l.arrive - 180),
      title: 'לקראת ירידה · ' + l.alight.name,
      body:
        'לפי הלוח, ירידה ב־' +
        clock(l.arrive) +
        (trip.legs[i + 1] ? ' · המשך לקו ' + trip.legs[i + 1].ride.line : '') +
        ' · בדקו את התחנה בפועל',
    })),
  ].filter((x) => x.at > nowAt + 5);
}
export function mappedLeg(stops: Call[], leg: RailLeg) {
  const index = stops.findIndex((s) => s.id === leg.board.id && s.seq === leg.ride.seq);
  if (index < 0) return [];
  const start = leg.ride.depart - stops[index].dep;
  const end = stops.findIndex((s, i) => i > index && s.id === leg.alight.id && s.arr + start === leg.arrive);
  return end > index ? stops.slice(index, end + 1).map((s) => ({ ...s, at: start + s.arr })) : [];
}

// Export only scheduled public stops, never the device fix or typed address.
export function calendarEntry(p: PlannedTrip, created: number) {
  const stamp = (t: number) =>
    new Date(t * 1000)
      .toISOString()
      .replace(/[-:]/g, '')
      .replace(/\.\d+Z$/, 'Z');
  const esc = (s: string) =>
    s
      .replace(/\\/g, '\\\\')
      .replace(/\r?\n|\r/g, '\\n')
      .replace(/[,;]/g, (v) => '\\' + v);
  const fold = (s: string) => {
    let bytes = 0,
      out = '';
    for (const c of s) {
      const n = c.codePointAt(0)!;
      const size = n < 128 ? 1 : n < 2048 ? 2 : n < 65536 ? 3 : 4;
      if (bytes + size > 75) {
        out += '\r\n ';
        bytes = 1;
      }
      out += c;
      bytes += size;
    }
    return out;
  };
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Personal Board//Transit preview//HE',
    'BEGIN:VEVENT',
    'UID:' +
      p.depart +
      '-' +
      p.legs.map((l) => encodeURIComponent(l.ride.trip)).join('-') +
      '@personalboard.invalid',
    'DTSTAMP:' + stamp(created),
    'DTSTART:' + stamp(p.leave),
    'DTEND:' + stamp(p.reach),
    'SUMMARY:' +
      esc(
        'נסיעה אל ' +
          p.legs[p.legs.length - 1].alight.name +
          ' · ' +
          p.legs.map((l) => l.ride.line).join(' / '),
      ),
    'LOCATION:' + esc(p.legs[0].board.name),
    'DESCRIPTION:' +
      esc(
        'לוח מתוכנן בלבד. יש לבדוק שינויים לפני היציאה.\n' +
          p.legs
            .map(
              (l) =>
                clock(l.ride.depart) +
                ' · ' +
                l.ride.line +
                ' · ' +
                l.board.name +
                ' עד ' +
                l.alight.name +
                ' ' +
                clock(l.arrive),
            )
            .join('\n'),
      ),
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return lines.map(fold).join('\r\n') + '\r\n';
}

// Search backwards through local calendar-day windows. A return may arrive after
// midnight. Only the first vehicle is constrained to the selected evening.
export async function eveningReturns(
  db: Reader,
  meta: Schedule,
  origin: Stop,
  destination: Stop,
  after: number,
  prefs: Choices,
  active = () => true,
) {
  if (!inRange(meta, after)) throw RangeError('Date outside schedule');
  const day = localDay(after);
  let left = after,
    right = after + 27 * 3600;
  while (left + 1 < right) {
    const mid = Math.floor((left + right) / 2);
    if (localDay(mid) === day) left = mid;
    else right = mid;
  }
  const end = right;
  const found: PlannedTrip[] = [];
  let incomplete = false;
  for (let until = end; until > after && active(); until -= departureWindow) {
    // Overlap one hour for approaches at window boundaries.
    const start = Math.max(after, until - departureWindow);
    const { rows, warning } = await searchTrips(db, meta, destination, origin, start, {
      ...prefs,
      arriveBy: false,
      extended: true,
    });
    incomplete = incomplete || !!warning;
    for (const row of rows) {
      if (row.leave >= after && row.depart < end && !found.some((p) => p.key === row.key)) found.push(row);
    }
    if (new Set(found.map((r) => r.legs[0].ride.trip)).size >= 2 || start === after) break;
    until += 3600;
  }
  const sorted = rankPlans(found, 'latest');
  const latest = sorted[0];
  const backup =
    latest && sorted.find((p) => p.leave < latest.leave && p.legs[0].ride.trip !== latest.legs[0].ride.trip);
  return { latest, backup, incomplete };
}
