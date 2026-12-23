// Two questions about a trip that the search itself does not answer: what happens when a change is
// missed, and when is the last trip of the day.
import * as q from './queries';
import { sun } from './Shade';

/** Search from a stop with every kind of transport around it, also when it is a train platform. */
async function anyMode(db: q.Reader, id: string): Promise<q.Stop | undefined> {
  const [stop] = await q.getStops(db, [id]);
  return stop && { ...stop, modes: undefined };
}
/** `leave`: when to be at the stop of the change at the latest. */
export type Backup = { trip: q.PlannedTrip; next: q.RailLeg; leave: number; late: number };
/**
 * The trip that remains when the vehicle after leg `index` leaves without the traveller: the legs up
 * to the change, and the best way on from there. Null when nothing leaves in the next six hours.
 * `live` moves the clock when the first vehicle is late or the next one is.
 */
export async function backupTrip(...args: Parameters<typeof waysOn>): Promise<Backup | null> {
  return (await waysOn(...args))[0] ?? null;
}
/**
 * The same, and after it the best way for whoever comes later than that, up to `most`. The follower in
 * the background cannot search, and does not know in advance how late the first vehicle will be.
 */
export async function waysOn(
  db: q.Reader,
  meta: q.Schedule,
  trip: q.PlannedTrip,
  index: number,
  from: q.Stop,
  to: q.Stop,
  choices: Pick<q.Choices, 'pace' | 'avoidStairs'> = {},
  live: { arrive?: number; leave?: number } = {},
  most = 1,
): Promise<Backup[]> {
  const off = trip.legs[index],
    missed = trip.legs[index + 1];
  const here = await anyMode(db, off.alight.id);
  if (!here) throw Error('Unknown stop');
  const gone = live.leave ?? missed.ride.depart;
  const start = Math.max(live.arrive ?? off.arrive, gone + 60 - trip.walkParts[index + 1] * 60);
  const { rows, warning } = await q.searchTrips(db, meta, here, to, start, choices);
  // Whatever left before the missed vehicle has gone too.
  const left = rows.filter((p) => p.depart > gone && p.legs[0].ride.trip !== missed.ride.trip);
  const ways: Backup[] = [];
  for (let after = -Infinity; ways.length < most; ) {
    const [best] = q.rankPlans(left.filter((p) => p.leave > after), 'best');
    if (!best) break;
    after = best.leave;
    const whole = q.completeTrip(
      q.itinerary(from, to, [...trip.legs.slice(0, index + 1), ...best.legs], best.finish),
      from,
      to,
      choices.pace ?? 'normal',
    );
    ways.push({
      trip: whole,
      next: best.legs[0],
      leave: best.leave,
      late: Math.floor(whole.reach / 60) - Math.floor(trip.reach / 60),
    });
  }
  if (!ways.length && warning) throw Error('Incomplete search');
  return ways;
}
const vehicle = (r: q.Ride) =>
  r.mode === 2 ? 'רכבת' : r.mode === 0 ? 'רכבת קלה ' + r.line : r.line ? 'קו ' + r.line : 'נסיעה אחרת';
/** "קו 18 ב־10:12, הגעה 10:40 (12 דק׳ מאוחר יותר)" */
export const backupText = ({ trip, next, late }: Backup, time: number) =>
  vehicle(next.ride) +
  ' ב־' +
  q.clock(next.ride.depart, time) +
  ', הגעה ' +
  q.clock(trip.reach, time) +
  (late > 0 ? ' (' + lateText(late) + ' מאוחר יותר)' : '');
function lateText(minutes: number) {
  if (minutes === 1) return 'דקה';
  if (minutes < 60) return minutes + ' דק׳';
  return Math.floor(minutes / 60) + ' ש׳' + (minutes % 60 ? ' ' + (minutes % 60) + ' דק׳' : '');
}
/** The change that costs the most when it is missed. */
export const worstBackup = (all: (Backup | null)[]) =>
  all.some((b) => !b) ? null : (all as Backup[]).reduce((a, b) => (b.late > a.late ? b : a));

export type LastTrip = { trip?: q.PlannedTrip; shabbat: boolean; end: number };
/**
 * The last reasonable trip that leaves from `after` until four in the morning. Searched from the
 * end backwards, so an ordinary evening takes one search. Undefined when that cannot be said.
 */
export async function lastTrip(
  db: q.Reader,
  meta: q.Schedule,
  from: q.Stop,
  to: q.Stop,
  after: number,
  choices: q.Choices = {},
  active = () => true,
): Promise<LastTrip | undefined> {
  const { weekday, end } = q.serviceDay(after);
  let shortest = Infinity;
  for (let until = end; until > after; until -= q.departureWindow) {
    const start = Math.max(after, until - q.departureWindow);
    // The first hours after the last day of the timetable still belong to that day.
    if (!q.inRange(meta, start)) return;
    const { rows, warning } = await q.searchTrips(db, meta, from, to, start, { ...choices, arriveBy: false });
    if (!active() || warning) return;
    const open = rows.filter((p) => p.leave >= after && p.depart < end);
    for (const p of open) shortest = Math.min(shortest, p.reach - p.leave);
    // A night-long detour is not what anybody means by the last bus.
    const [trip] = q.rankPlans(
      open.filter((p) => p.reach - p.leave <= shortest * 2 + 1200),
      'latest',
    );
    if (trip) return { trip, end, shabbat: weekday === 5 && sun(trip.leave, from.lat, from.lon).height > 0 };
  }
  return { end, shabbat: weekday === 5 };
}
const soon = 3 * 3600,
  evening = 9 * 3600; // Counted back from four in the morning, so 19:00.
/** Said when it is close, or when service ends earlier than people expect. */
export function lastMatters(last: LastTrip, time: number) {
  if (!last.trip) return true;
  const { leave } = last.trip;
  return leave - time <= soon || leave < q.serviceDay(time).end - evening;
}
export const lastWhen = (last: LastTrip) => 
  last.shabbat ? 'לפני שבת' : last.end === q.serviceDay(q.now()).end ? 'להיום' : 'באותו יום';
export const isLast = 'זו הנסיעה האחרונה ';
export const lastLine = (last: LastTrip & { trip: q.PlannedTrip }, time: number) =>
  'הנסיעה האחרונה ' +
  lastWhen(last) +
  ': יציאה ב־' +
  q.clock(last.trip.leave, time) +
  ', ' +
  last.trip.legs.map((l) => vehicle(l.ride)).join(' ואז ');
