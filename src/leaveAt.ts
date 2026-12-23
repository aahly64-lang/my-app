// 🚌 "צא ב-08:10, קו 18" (1.66.0) for this week's fixed trips, tasks with a place and an hour, and calendar
// meetings with an address. Worked out in the background from the phone's own timetable and kept, because the
// morning summary is rebuilt with every change of a task and must not wait for a search.
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as q from '../transit/src/queries';
import { suggestAddresses } from '../transit/src/Addresses';
import { loadPlaces } from '../transit/src/Home';
import { loadSaved } from '../transit/src/Saved';
import { leaveText } from '../transit/src/TripText';
import type { CalendarEvent } from '../modules/geo-alarm';
import { loadAreas, loadTasks, type Task } from './storage';
import { eventYmd, loadMeetings } from './calendarSync';
import { selectedTimetable, withTimetable } from './transitDb';

const KEY = 'transit.leaveAt.v1';
const DAYS = 7;
const MOST = 14; // searches in one run
/** Minutes to spare before the hour of the task or the meeting. */
const SPARE = 5 * 60;
const NEAR = 700; // meters: closer than this one walks

type Line = { about: string; day: string; text: string };
type Kept = { sign: string; lines: Record<string, Line | null> };
type Wanted = { id: string; about: string; day: string; at: number; arriveBy: boolean; from: q.Stop; to: q.Stop; title?: string };

export const taskKey = (t: Pick<Task, 'id'>) => `task:${t.id}`;
export const meetingKey = (e: Pick<CalendarEvent, 'eventId' | 'start'>) => `event:${e.eventId}:${e.start}`;

async function kept(): Promise<Kept> {
  try {
    const v = JSON.parse((await AsyncStorage.getItem(KEY)) ?? 'null');
    if (v?.lines) return v;
  } catch {}
  return { sign: '', lines: {} };
}
/** The lines that are ready, by what they are about. */
export async function leaveLines(): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const line of Object.values((await kept()).lines)) if (line) out.set(line.about, line.text);
  return out;
}
/** Fixed trips of one day, for the morning summary. */
export async function fixedLines(): Promise<{ day: string; text: string }[]> {
  return Object.values((await kept()).lines).filter((l): l is Line => !!l && l.about.startsWith('fixed:'));
}

/** Everything that is ready, for Claude / ChatGPT. */
export async function weekLines(): Promise<{ day: string; about: string; text: string }[]> {
  return Object.values((await kept()).lines)
    .filter((l): l is Line => !!l)
    .map((l) => ({ day: l.day, about: l.about, text: l.text }));
}

const unix = (ymd: string, time: string) => {
  const [y, m, d] = ymd.split('-').map(Number);
  const [h, min] = time.split(':').map(Number);
  return Math.floor(new Date(y, m - 1, d, h, min).getTime() / 1000);
};
/** Only an address that can be meant in one way: the wrong town is worse than no line. */
async function find(addresses: q.Reader, text: string) {
  const parts = text.split(',').map((p) => p.trim()).filter((p) => p && !/^(ישראל|israel|\d{5,7})$/i.test(p));
  for (let n = parts.length; n > 0; n--) {
    const found = await suggestAddresses(addresses, parts.slice(0, n).join(', '));
    if (!found.length) continue;
    const areas = new Set(found.map((f) => f.point.name.split(', ').pop()));
    return areas.size === 1 ? found[0].point : undefined;
  }
}

async function wanted(db: q.Reader, addresses: q.Reader | undefined): Promise<Wanted[]> {
  const now = q.now();
  const today = new Date();
  const list: Wanted[] = [];
  const days = Array.from({ length: DAYS }, (_, i) =>
    q.localDay(Math.floor(new Date(today.getFullYear(), today.getMonth(), today.getDate() + i, 12).getTime() / 1000))
  );
  for (const trip of await loadSaved(db).catch(() => [])) {
    if (!trip.fixed) continue;
    for (const day of days) {
      const at = unix(day, trip.fixed.time);
      if (!trip.fixed.days.includes(new Date(at * 1000).getDay()) || at < now) continue;
      const title = `${trip.from.name} ← ${trip.to.name}`;
      list.push({ id: trip.id, about: `fixed:${trip.id}:${day}`, day, at, arriveBy: false, from: trip.from, to: trip.to, title });
    }
  }
  const { home } = await loadPlaces(db).catch(() => ({ home: undefined }));
  if (!home) return list;
  const areas = await loadAreas();
  for (const t of await loadTasks()) {
    if (t.done || !t.areaId || !t.due || !t.reminderTime || !t.reminder || !days.includes(t.due)) continue;
    const area = areas.find((a) => a.id === t.areaId);
    const at = unix(t.due, t.reminderTime) - SPARE;
    if (!area || at < now) continue;
    list.push({ id: t.id, about: taskKey(t), day: t.due, at, arriveBy: true, from: home, to: q.addressPoint(area.label, area.latitude, area.longitude) });
  }
  if (addresses) {
    const from = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
    const to = new Date(today.getFullYear(), today.getMonth(), today.getDate() + DAYS).getTime();
    for (const e of await loadMeetings(from, to).catch(() => [])) {
      const at = Math.floor(e.start / 1000) - SPARE;
      if (e.allDay || !e.location || at < now) continue;
      const place = await find(addresses, e.location).catch(() => undefined);
      if (place) list.push({ id: e.eventId, about: meetingKey(e), day: eventYmd(e), at, arriveBy: true, from: home, to: place });
    }
  }
  return list.filter((w) => w.from.id !== w.to.id && q.metersBetween(w.from, w.to) > NEAR).sort((a, b) => a.at - b.at);
}

/** Works out what is missing. Returns true when a line changed and the morning summary should be rebuilt. */
export async function refreshLeaveLines(): Promise<boolean> {
  const sign = await selectedTimetable();
  const old = await kept();
  const next = await withTimetable(async (db, addresses) => {
    let meta: q.Schedule | undefined;
    const lines: Kept['lines'] = {};
    let searches = 0;
    for (const w of await wanted(db, addresses)) {
      const key = [w.about, w.at, w.from.id, w.to.id].join('|');
      if (old.sign === sign && key in old.lines) {
        lines[key] = old.lines[key];
        continue;
      }
      if (++searches > MOST) continue;
      meta ??= await q.metadata(db);
      if (!q.inRange(meta, w.at)) continue;
      try {
        const { rows } = await q.searchTrips(db, meta, w.from, w.to, w.at, { arriveBy: w.arriveBy });
        const [trip] = q.rankPlans(q.worthwhile(rows), 'best', w.arriveBy);
        lines[key] = trip ? { about: w.about, day: w.day, text: (w.title ? w.title + ': ' : '') + leaveText(trip) } : null;
      } catch {
        // tried again next time
      }
    }
    return { sign, lines };
  });
  if (!next || JSON.stringify(next) === JSON.stringify(old)) return false;
  await AsyncStorage.setItem(KEY, JSON.stringify(next));
  return true;
}
