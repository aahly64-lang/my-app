// Trips as plain text, for a message, a task or a note. No screen code, so it can be tested alone.
import * as q from './queries';

type Trip = q.PlannedTrip;
const lineName = (r: q.Ride) => (q.isTrain(r) ? 'רכבת ' : 'קו ') + r.line;
const place = (p: { name: string }) => p.name;
const dayNames = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
export const weekday = (at: number) => new Date(q.localDay(at) + 'T00:00:00Z').getUTCDay();
export const dayName = (day: number) => (day === 6 ? 'שבת' : 'יום ' + dayNames[day]);
const date = (at: number) => q.localDay(at).split('-').reverse().slice(0, 2).join('/');

export const tripLines = (trip: Trip) => trip.legs.map((l) => lineName(l.ride)).join(' ← ');
export const tripSubtitle = (trip: Trip) =>
  'יציאה ' + q.clock(trip.leave) + ' · הגעה ' + q.clock(trip.reach, trip.leave) + ' · ' + tripLines(trip);

/** Every step. `codes` adds the stop numbers, which only matter to whoever travels. */
export function tripText(trip: Trip, from: { name: string }, to: { name: string }, codes = false) {
  const at = (t: number) => q.clock(t, trip.leave);
  const stop = (p: q.Platform) => place(p) + (codes && p.code ? ' (תחנה ' + p.code + ')' : '');
  const walk = (i: number) => (trip.walkParts[i] ? ['🚶 הליכה של כ־' + trip.walkParts[i] + ' דק׳'] : []);
  return [
    '🚌 ' + place(from) + ' ← ' + place(to),
    dayName(weekday(trip.leave)) + ' ' + date(trip.leave),
    'לצאת ב־' + at(trip.leave) + ', הגעה ב־' + at(trip.reach),
    '',
    ...trip.legs.flatMap((l, i) => [
      ...walk(i),
      '• ' + at(l.ride.depart) + ' · ' + lineName(l.ride) + (l.ride.head ? ' לכיוון ' + l.ride.head : ''),
      '  עלייה: ' + stop(l.board),
      '  ירידה ב־' + at(l.arrive) + ': ' + stop(l.alight),
    ]),
    ...walk(trip.legs.length),
    '',
    'לפי לוח הנסיעות. כדאי לבדוק שוב לפני היציאה.',
  ].join('\n');
}
/** The arrival for whoever waits. `reach` with the live delay, when there is one. */
export function onMyWay(trip: Trip, to: { name: string }, reach: number, live: boolean) {
  return (
    '👋 אני בדרך ל' + place(to) + '\n' + tripLines(trip) + '\nאגיע בערך ב־' + q.clock(reach, trip.leave) +
    (live ? ' (לפי זמן אמת)' : ' (לפי הלוח)')
  );
}
/** One line for the morning summary, a task or a meeting. */
export const leaveText = (trip: Trip) => 'צא ב־' + q.clock(trip.leave) + ', ' + tripLines(trip);
