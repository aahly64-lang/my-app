// 🚌 A newer timetable without opening the transit tab (1.66.0). The shipped one ends on 17/01/2027, and until
// 1.65.0 a new one was fetched only while the tab was open on Wi-Fi. Now any opening of the app and a light
// background run check it: only on Wi-Fi, only when it is a week old or about to end, at most once a day.
// Imported from index.js: tasks must be defined before the app is registered.
import * as TaskManager from 'expo-task-manager';
import * as BackgroundFetch from 'expo-background-fetch';
import { autoUpdate } from '../transit/src/ScheduleControl';
import * as q from '../transit/src/queries';
import { refreshMorning } from './morning';
import { selectedTimetable, withTimetable } from './transitDb';
import { refreshLeaveLines } from './leaveAt';

const TASK = 'transit-timetable';
let running: Promise<void> | undefined;

/** Keeps the timetable and the "צא ב-" lines up to date. Safe to call often. */
export function refreshTransit(): Promise<void> {
  running ??= (async () => {
    try {
      const days = await withTimetable((db) =>
        db.getFirstAsync<{ firstDay: string; lastDay: string }>('SELECT firstDay,lastDay FROM meta')
      );
      if (!days) return;
      if (await refreshLeaveLines()) await refreshMorning();
      await autoUpdate(await selectedTimetable(), days, q.localDay(q.now()));
    } catch {
      // the next opening tries again
    } finally {
      running = undefined;
    }
  })();
  return running;
}

TaskManager.defineTask(TASK, async () => {
  await refreshTransit();
  return BackgroundFetch.BackgroundFetchResult.NewData;
});

export async function setupTransitBackground() {
  try {
    if (!(await TaskManager.isTaskRegisteredAsync(TASK)))
      await BackgroundFetch.registerTaskAsync(TASK, { minimumInterval: 6 * 3600, stopOnTerminate: false, startOnBoot: true });
  } catch {}
}
