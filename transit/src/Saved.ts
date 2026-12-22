import AsyncStorage from '@react-native-async-storage/async-storage';
import * as q from './queries';

/** `fixed`: the days (0 is Sunday) and the time of leaving of a trip that is taken every week. */
export type SavedTrip = { id: string; from: q.Stop; to: q.Stop; fixed?: { days: number[]; time: string } };
const key = 'transit.trips.v2';
/** Pairs of stop IDs and codes, up to 1.65.0. */
const oldKey = 'transit.trips.v1';
export const maxSaved = 30;
export const samePlaces = (t: SavedTrip, from: q.Stop, to: q.Stop) => t.from.id === from.id && t.to.id === to.id;
const usable = (p?: q.Stop) => !!p && Number.isFinite(p.lat) && Number.isFinite(p.lon) && typeof p.name === 'string';

/** A stop is read again, because its details change with the timetable. One that is gone stays as a place. */
async function refreshStops(db: q.Reader, trips: SavedTrip[]) {
  const ids = trips.flatMap((t) => [t.from, t.to]).filter((p) => !p.current).map((p) => p.id);
  const stops = ids.length ? await q.getStops(db, [...new Set(ids)]) : [];
  const place = (p: q.Stop) =>
    p.current ? p : (stops.find((s) => s.id === p.id && s.code === p.code) ?? q.addressPoint(p.name, p.lat, p.lon));
  return trips.map((t) => ({ ...t, from: place(t.from), to: place(t.to) }));
}
export async function loadSaved(db: q.Reader): Promise<SavedTrip[]> {
  const raw = await AsyncStorage.getItem(key);
  if (raw) {
    const list: SavedTrip[] = JSON.parse(raw);
    return refreshStops(db, list.filter((t) => t?.id && usable(t.from) && usable(t.to)));
  }
  const old: [string, string, string, string][] = JSON.parse((await AsyncStorage.getItem(oldKey)) || '[]');
  if (!old.length) return [];
  const stops = await q.getStops(db, old.flatMap((k) => k.slice(0, 2)));
  return old.flatMap(([a, b, ca, cb], i) => {
    const from = stops.find((s) => s.id === a && s.code === ca),
      to = stops.find((s) => s.id === b && s.code === cb);
    return from && to ? [{ id: 'old' + i, from, to }] : [];
  });
}
let changed: (() => void) | undefined;
/** The list on the search form shows what was saved from an open card. */
export function onSaved(fn: () => void) {
  changed = fn;
  return () => {
    if (changed === fn) changed = undefined;
  };
}
export async function storeSaved(trips: SavedTrip[]) {
  await AsyncStorage.setItem(key, JSON.stringify(trips));
  changed?.();
}
export const newSaved = (from: q.Stop, to: q.Stop): SavedTrip => ({ id: Date.now().toString(36), from, to });
