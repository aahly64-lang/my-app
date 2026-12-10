// 👣 Steps in the morning summary (1.40.0). The summary is prepared ahead of time, so a morning
// only gets "yesterday's steps" once yesterday is over: a light background run (every few hours,
// it does nothing more than once a day) rebuilds the summary after midnight.
// Imported from index.js: tasks must be defined before the app is registered.
import * as TaskManager from 'expo-task-manager';
import * as BackgroundFetch from 'expo-background-fetch';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { GeoAlarm } from '../modules/geo-alarm';
import { loadMorning, localDateString } from './storage';
import { refreshMorning } from './morning';

export const STEPS_TASK = 'steps-morning';
const DONE_KEY = '@avi_steps_morning_day_v1';

TaskManager.defineTask(STEPS_TASK, async () => {
  try {
    const today = localDateString();
    if ((await AsyncStorage.getItem(DONE_KEY)) === today) return BackgroundFetch.BackgroundFetchResult.NoData;
    await GeoAlarm.stepsSample(); // yesterday's last steps
    await refreshMorning();
    await AsyncStorage.setItem(DONE_KEY, today);
    return BackgroundFetch.BackgroundFetchResult.NewData;
  } catch {
    return BackgroundFetch.BackgroundFetchResult.Failed;
  }
});

/** On when the morning summary is on and steps are counted; off otherwise. Safe to call often. */
export async function setupStepsBackground() {
  try {
    const st = GeoAlarm.stepsState();
    const on = !!(st?.permission && st.sensor && (await loadMorning()).enabled);
    const has = await TaskManager.isTaskRegisteredAsync(STEPS_TASK);
    if (on && !has) await BackgroundFetch.registerTaskAsync(STEPS_TASK, { minimumInterval: 3 * 3600, stopOnTerminate: false, startOnBoot: true });
    if (!on && has) await BackgroundFetch.unregisterTaskAsync(STEPS_TASK);
  } catch {}
}
