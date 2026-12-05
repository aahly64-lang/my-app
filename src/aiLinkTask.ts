// ✨ Claude / ChatGPT link in the background (1.31.0): a push from the server ("ai-sync") or the
// phone's periodic background run (~15 min) takes the AI's waiting changes even when the app is closed.
// Imported from index.js: tasks must be defined before the app is registered.
import * as TaskManager from 'expo-task-manager';
import * as BackgroundFetch from 'expo-background-fetch';
import * as Notifications from 'expo-notifications';
import { AppState, DeviceEventEmitter } from 'react-native';
import { loadAiLink, syncAiLink, updateAiLink } from './aiLink';

export const AI_PUSH_TASK = 'ai-link-push';
export const AI_FETCH_TASK = 'ai-link-fetch';
/** The app listens to this while it is open (its screens hold the data, so it applies the changes itself). */
export const AI_POKE = 'aiLinkPoke';

async function run() {
  if (AppState.currentState === 'active') {
    DeviceEventEmitter.emit(AI_POKE);
    return false;
  }
  const ch = await syncAiLink({ background: true });
  return !!(ch.tasks || ch.notes || ch.alarms);
}

TaskManager.defineTask(AI_PUSH_TASK, async () => {
  try {
    await run();
  } catch {}
});

TaskManager.defineTask(AI_FETCH_TASK, async () => {
  try {
    return (await run()) ? BackgroundFetch.BackgroundFetchResult.NewData : BackgroundFetch.BackgroundFetchResult.NoData;
  } catch {
    return BackgroundFetch.BackgroundFetchResult.Failed;
  }
});

/** Turns the background parts on or off to match the settings. Safe to call often. */
export async function setupAiLinkBackground() {
  const cfg = await loadAiLink();
  const on = !!(cfg.enabled && cfg.key);
  try {
    const has = await TaskManager.isTaskRegisteredAsync(AI_FETCH_TASK);
    if (on && !has) await BackgroundFetch.registerTaskAsync(AI_FETCH_TASK, { minimumInterval: 15 * 60, stopOnTerminate: false, startOnBoot: true });
    if (!on && has) await BackgroundFetch.unregisterTaskAsync(AI_FETCH_TASK);
  } catch {}
  if (!on) return;
  // Push: works only when the app was built with Firebase (google-services.json); otherwise quietly skipped.
  try {
    await Notifications.registerTaskAsync(AI_PUSH_TASK);
    const t = await Notifications.getDevicePushTokenAsync();
    if (t?.data && t.data !== cfg.pushToken) {
      await updateAiLink({ pushToken: String(t.data) });
      syncAiLink().catch(() => {});
    }
  } catch {}
}
