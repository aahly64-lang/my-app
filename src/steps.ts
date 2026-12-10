import { useEffect, useRef, useState } from 'react';
import { AppState, PermissionsAndroid, Platform } from 'react-native';
import { GeoAlarm, StepsNativeState } from '../modules/geo-alarm';
import { localDateString, readJson, writeJson } from './storage';

/**
 * Step counter (1.39.0). The counting itself is native (modules/geo-alarm StepCounter.kt): the
 * phone's step chip, read every ~15 minutes and stored per hour. Here: settings, numbers for the
 * screen (distance, calories), and a hook that refreshes while the card / screen is visible.
 */

export interface StepsSettings {
  goal: number; // steps a day
  heightCm: number; // 0 = unknown
  strideCm: number; // 0 = from height (or 70)
  weightKg: number; // 0 = unknown (calories from 70 kg)
}

export const STEPS_SETTINGS_KEY = '@avi_steps_settings_v1';
export const DEFAULT_STEPS_SETTINGS: StepsSettings = { goal: 8000, heightCm: 0, strideCm: 0, weightKg: 0 };

export const loadStepsSettings = async (): Promise<StepsSettings> => ({
  ...DEFAULT_STEPS_SETTINGS,
  ...((await readJson<Partial<StepsSettings>>(STEPS_SETTINGS_KEY)) ?? {}),
});
export const saveStepsSettings = (s: StepsSettings) => writeJson(STEPS_SETTINGS_KEY, s);

/** Stride (cm): set by hand, or ~41.5% of height (a common walking estimate), or 70. */
export function strideCm(s: StepsSettings): number {
  if (s.strideCm > 0) return s.strideCm;
  if (s.heightCm > 0) return Math.round(s.heightCm * 0.415);
  return 70;
}

export const stepsKm = (steps: number, s: StepsSettings) => (steps * strideCm(s)) / 100000;

/** Walking calories ≈ 0.57 kcal per kg per km (rough, walking pace). */
export const stepsKcal = (steps: number, s: StepsSettings) => Math.round(stepsKm(steps, s) * 0.57 * (s.weightKg || 70));

/** Minutes of walking, estimated from an average pace of ~100 steps a minute. */
export const stepsMinutes = (steps: number) => Math.round(steps / 100);

export const daySum = (hours?: number[]) => (hours ?? []).reduce((a, b) => a + (b || 0), 0);

export function addDays(ymd: string, n: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  return localDateString(new Date(y, m - 1, d + n));
}

/** Days in a row (ending yesterday, plus today if already reached) that met the goal. */
export function goalStreak(days: Record<string, number[]>, goal: number): number {
  const today = localDateString();
  let n = daySum(days[today]) >= goal ? 1 : 0;
  let d = addDays(today, -1);
  while (daySum(days[d]) >= goal) {
    n++;
    d = addDays(d, -1);
  }
  return n;
}

export const fmtSteps = (n: number) => Math.round(n).toLocaleString('en-US');

/** Asks for the "physical activity" permission (Android 10+). true when granted. */
export async function askStepsPermission(): Promise<boolean> {
  if (Platform.OS !== 'android' || Platform.Version < 29) return true;
  try {
    const r = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.ACTIVITY_RECOGNITION);
    return r === PermissionsAndroid.RESULTS.GRANTED;
  } catch {
    return false;
  }
}

/** Steps history for the backup (per hour, per day). */
export const stepsBackup = (): Record<string, number[]> | undefined => GeoAlarm.stepsState()?.days;

/** Restore: merged with what the phone already has (per hour, the bigger number). */
export const stepsRestore = (days: Record<string, number[]>) => GeoAlarm.stepsMerge(days);

let scheduled = false;

/**
 * Current steps state. Reads the chip when shown and then every few seconds while `active`
 * (the card/screen is on screen and the app is in front); otherwise does nothing.
 */
export function useSteps(active: boolean, everyMs = 5000) {
  const [state, setState] = useState<StepsNativeState | null>(() => GeoAlarm.stepsState());
  const busy = useRef(false);
  const [front, setFront] = useState(AppState.currentState === 'active');
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => setFront(s === 'active'));
    return () => sub.remove();
  }, []);
  const refresh = async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      const s = await GeoAlarm.stepsSample();
      if (s) setState(s);
      if (s?.permission && s.sensor && !scheduled) {
        scheduled = true;
        GeoAlarm.stepsSchedule();
      }
    } finally {
      busy.current = false;
    }
  };
  useEffect(() => {
    if (!active || !front) return;
    refresh();
    const t = setInterval(refresh, everyMs);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, front, everyMs]);
  return { state, refresh };
}
