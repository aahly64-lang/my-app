// What the transit tab keeps on the phone, for backup and restore, and its reminders.
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';

const KEYS = { places: 'transit.places.v1', stops: 'transit.favoriteStops.v1', trips: 'transit.trips.v1' } as const;
type Name = keyof typeof KEYS;
export type TransitData = Partial<Record<Name, unknown>>;

export async function loadTransit(): Promise<TransitData | undefined> {
  const out: TransitData = {};
  for (const name of Object.keys(KEYS) as Name[]) {
    try {
      const raw = await AsyncStorage.getItem(KEYS[name]);
      if (raw) out[name] = JSON.parse(raw);
    } catch {
      // a damaged entry must not stop the whole backup
    }
  }
  return Object.keys(out).length ? out : undefined;
}

let reload: (() => void) | undefined;
/** The open transit tab reads its data again after a restore. */
export function onTransitRestored(fn: () => void) {
  reload = fn;
  return () => {
    if (reload === fn) reload = undefined;
  };
}

export async function restoreTransit(data: TransitData) {
  for (const name of Object.keys(KEYS) as Name[]) {
    const value = data[name];
    const right = name === 'places' ? !!value && typeof value === 'object' && !Array.isArray(value) : Array.isArray(value);
    if (right) await AsyncStorage.setItem(KEYS[name], JSON.stringify(value));
  }
  reload?.();
}

/** Restoring a backup replaces the app's own reminders. Trips that were already set stay. */
export async function cancelAllButTrips() {
  for (const { identifier } of await Notifications.getAllScheduledNotificationsAsync()) {
    if (!identifier.startsWith('board-travel-'))
      await Notifications.cancelScheduledNotificationAsync(identifier).catch(() => {});
  }
}
