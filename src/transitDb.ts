// 🚌 The timetable outside the transit tab (1.66.0): for the morning lines and for keeping it up to date.
// Until the tab was opened once there is no timetable on the phone, and nothing here does anything.
import * as FileSystem from 'expo-file-system';
import { openDatabaseAsync, type SQLiteDatabase } from 'expo-sqlite';
import { updater } from '../transit/src/ScheduleControl';
import { addressName, scheduleName } from './transitData';

async function open(name: string): Promise<SQLiteDatabase | undefined> {
  const file = await FileSystem.getInfoAsync(`${FileSystem.documentDirectory}SQLite/${name}`);
  if (!file.exists || !file.size) return;
  // Its own connection, so closing it never touches the one of the open tab.
  const db = await openDatabaseAsync(name, { useNewConnection: true });
  await db.execAsync('PRAGMA query_only=ON');
  return db;
}
let selected: Promise<string> | undefined;
/** Asked once: the phone checks the whole file, and a newer timetable is used only from the next opening. */
export function selectedTimetable() {
  selected ??= (updater ? updater.selected(scheduleName) : Promise.resolve(scheduleName)).then(
    (name) => name || scheduleName,
    () => scheduleName
  );
  return selected;
}
/** Runs `work` with the timetable (and the address list, when it is there), then closes both. */
export async function withTimetable<T>(
  work: (db: SQLiteDatabase, addresses: SQLiteDatabase | undefined) => Promise<T>
): Promise<T | undefined> {
  const db = await open(await selectedTimetable());
  if (!db) return;
  let addresses: SQLiteDatabase | undefined;
  try {
    addresses = await open(addressName).catch(() => undefined);
    return await work(db, addresses);
  } finally {
    await db.closeAsync().catch(() => {});
    await addresses?.closeAsync().catch(() => {});
  }
}
