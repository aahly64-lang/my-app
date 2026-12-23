// 🚌 "מתי לצאת כדי להגיע לחיפה ב-09:00?" for Claude / ChatGPT (1.67.0): the same route search as in the app
// (transit/src/queries.ts), on a copy of the public timetable. Pure logic: index.ts opens the files.
// Tested by scripts/test-trips.mjs.
import * as q from '../../../transit/src/queries.ts';
import { suggestAddresses } from '../../../transit/src/Addresses.ts';
import { tripLines, tripText } from '../../../transit/src/TripText.ts';

/** What the phone shares when "🚌 גם נסיעות" is on. */
export type Known = { name: string; label: string; lat: number; lon: number };
export type Ask = { from?: string; to?: string; arrive_by?: string; depart_at?: string; places?: Known[]; count?: number };
type Option = { place: string; name: string };
type Found = { point: q.Stop; note?: string } | { options: Option[] } | { error: string };

const token = (p: { name: string; lat: number; lon: number }) => `@${p.lat.toFixed(5)},${p.lon.toFixed(5)}|${p.name}`;
const option = (p: q.Stop, name = p.name): Option => ({ place: token({ ...p, name }), name });
const stopName = (s: q.Stop) => s.name + (s.city && !s.name.includes(s.city) ? ', ' + s.city : '');
const HOME = new Set(['בית', 'הבית', 'הביתה', 'מהבית', 'home']);
const WORK = new Set(['עבודה', 'העבודה', 'לעבודה', 'מהעבודה', 'work']);

/** A town alone: its central station when that is a busy one, else its busiest stop. */
async function town(db: q.Reader, text: string): Promise<q.Stop | undefined> {
  const name = q.normalize(text);
  const towns = await db.getAllAsync<{ city: string; n: number }>("SELECT city,count(*) n FROM stops WHERE city<>'' GROUP BY city ORDER BY n DESC");
  const same = towns.find((t) => q.normalize(t.city) === name) ?? towns.find((t) => q.normalize(t.city).startsWith(name + ' '));
  if (!same) return;
  const busy = await db.getAllAsync<q.Stop & { n: number }>(
    'SELECT s.id,s.name,s.code,s.city,s.lat,s.lon,count(*) n FROM stops s JOIN visits v ON v.stop=s.id WHERE s.city=? GROUP BY s.id ORDER BY n DESC',
    same.city,
  );
  if (!busy.length) return;
  const central = busy.find((s) => s.name.includes('מרכזית') && s.n >= busy[0].n * 0.4) ?? busy[0];
  return q.addressPoint(stopName(central), central.lat, central.lon);
}

export async function resolve(db: q.Reader, addresses: q.Reader, raw: string, places: Known[] = []): Promise<Found> {
  const text = raw.trim().slice(0, 120);
  const exact = text.match(/^@(-?\d+\.\d+),(-?\d+\.\d+)\|(.+)$/);
  if (exact) return { point: q.addressPoint(exact[3], Number(exact[1]), Number(exact[2])) };
  const word = q.normalize(text);
  if (!word) return { error: 'empty place' };
  const kind = HOME.has(word) ? 'home' : WORK.has(word) ? 'work' : '';
  const mine = places.find((p) => (kind ? p.name === kind : q.normalize(p.label) === word));
  if (mine) return { point: q.addressPoint(mine.label, mine.lat, mine.lon) };
  if (kind)
    return {
      error: `The user's ${kind} is not known here. Ask for the address, or the user can set it in the app (🧰 כלים → 🚌 תחבורה → בית) and turn on "🚌 גם נסיעות" in ⚙️ → "✨ חיבור ל-Claude ו-ChatGPT".`,
    };
  const station = /(^| )(תחנה|תחנת|ת|רכבת|מרכזית|קניון|נמל|בית חולים)( |$)/.test(word) || /^\d{4,6}$/.test(word);
  // "חוף הכרמל" is a railway station in Haifa and also a regional council.
  const train = station ? undefined : (await q.findStops(db, text, 'rail')).find((s) => q.normalize(s.name) === word && q.normalize(s.city) !== word);
  if (train) return { point: q.addressPoint('תחנת רכבת ' + stopName(train), train.lat, train.lon) };
  const city = station ? undefined : await town(db, text);
  if (city) return { point: city, note: `Only a town was given, so its main stop was used (${city.name}). An exact address gives a better answer.` };
  // The words for "station" are not part of the names.
  const stops = await q.findStops(db, text.replace(/(^|\s)(תחנת|תחנה)(?=\s)(?!\s*(ה)?מרכזית)(?!\s*רכבת)/g, ' '));
  const found = station && stops.length ? [] : await suggestAddresses(addresses, text);
  if (found.length) {
    const areas = new Set(found.map((f) => f.point.name.split(', ').pop()));
    // A street that happens to have the name of a hospital in another town is not a clear answer.
    const [area] = areas;
    const clear = !found[0].streetOnly || found[0].missingHouse || word.includes(q.normalize(area ?? '')) || stops.every((s) => q.normalize(s.city).startsWith(q.normalize(area ?? '')));
    if (areas.size === 1 && clear)
      return {
        point: found[0].point,
        note: found[0].missingHouse ? 'The house number was not found, so a point on the street was used.' : found[0].streetOnly ? 'A point on the street was used.' : undefined,
      };
    return { options: [...found.map((f) => option(f.point)), ...stops.slice(0, 3).map((s) => option(s, stopName(s)))] };
  }
  if (!stops.length)
    return { error: `"${text}" was not found. Try "street number, town", a town, or the name or number of a stop, in Hebrew.` };
  const names = new Map<string, q.Stop>();
  for (const s of stops) if (!names.has(stopName(s))) names.set(stopName(s), s);
  const cities = new Set(stops.map((s) => s.city));
  const [first] = stops;
  if (cities.size > 1 && first.code !== word)
    return { options: [...names].slice(0, 8).map(([name, s]) => option(s, name)) };
  return { point: q.addressPoint(stopName(first), first.lat, first.lon) };
}

/** "2026-12-24 09:00" in Israel → Unix seconds. */
export function israelTime(text: string): number | undefined {
  const m = text.trim().match(/^(\d{4})-(\d\d)-(\d\d)[ T](\d\d?):(\d\d)$/);
  if (!m || Number(m[4]) > 23 || Number(m[5]) > 59) return;
  const day = `${m[1]}-${m[2]}-${m[3]}`;
  const clock = m[4].padStart(2, '0') + ':' + m[5];
  const utc = Date.parse(`${day}T${clock}:00Z`) / 1000;
  for (const offset of [2, 3]) {
    const at = utc - offset * 3600;
    if (q.localDay(at) === day && q.clock(at) === clock) return at;
  }
}

export async function planTrip(db: q.Reader, addresses: q.Reader, ask: Ask, now = q.now()) {
  if (!ask.to) return { error: 'to is required' };
  if (ask.arrive_by && ask.depart_at) return { error: 'Give arrive_by or depart_at, not both.' };
  const arriveBy = !!ask.arrive_by;
  const time = ask.arrive_by ?? ask.depart_at;
  const at = time ? israelTime(time) : now;
  if (at === undefined) return { error: 'Times are "YYYY-MM-DD HH:MM" in Israel.' };
  if (at < now - 300) return { error: 'This time has already passed.' };
  const meta = await q.metadata(db);
  if (!q.inRange(meta, at)) return { error: `The timetable here covers ${meta.firstDay} to ${meta.lastDay} only. The app on the phone may have a newer one.` };
  const [from, to] = [await resolve(db, addresses, ask.from || 'בית', ask.places), await resolve(db, addresses, ask.to, ask.places)];
  for (const [side, place] of [['from', from], ['to', to]] as const) {
    if ('error' in place) return { error: `${side}: ${place.error}` };
    if ('options' in place)
      return { needs_choice: side, options: place.options, hint: `Several places match. Choose or ask the user, then call again with ${side} = the "place" value.` };
  }
  if (!('point' in from) || !('point' in to)) return { error: 'place' };
  if (q.metersBetween(from.point, to.point) < 500) return { error: 'The two places are within a short walk of each other.', from: from.point.name, to: to.point.name };
  const { rows, warning } = await q.searchTrips(db, meta, from.point, to.point, at, { arriveBy });
  // Nothing that has already left.
  const open = q.worthwhile(rows.filter((p) => p.leave >= now - 60));
  const cards = q.groupPlans(open, 'best', undefined, arriveBy);
  const trips = cards.slice(0, Math.max(1, Math.min(6, ask.count ?? 4))).map((c) => c.trip);
  return {
    from: from.point.name,
    to: to.point.name,
    notes: [from.note && 'from: ' + from.note, to.note && 'to: ' + to.note, warning].filter(Boolean),
    ...(trips.length
      ? {
          best_first: trips.map((p, i) => ({
            leave: q.localDay(p.leave) + ' ' + q.clock(p.leave),
            arrive: q.localDay(p.reach) + ' ' + q.clock(p.reach),
            minutes: Math.round((p.reach - p.leave) / 60),
            changes: p.changes,
            walking_minutes: p.walkingTime,
            lines: tripLines(p),
            ...(i === 0 ? { steps: tripText(p, from.point, to.point, true) } : {}),
          })),
        }
      : { best_first: [], message: 'No trip was found in the six hours of the search (up to three vehicles).' }),
    source: `Planned timetable of the Ministry of Transport (${meta.firstDay} to ${meta.lastDay}), without live delays. Live times are in the app.`,
  };
}
