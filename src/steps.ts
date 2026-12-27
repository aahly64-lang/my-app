import { useEffect, useRef, useState } from 'react';
import { AppState, PermissionsAndroid, Platform } from 'react-native';
import { GeoAlarm, StepsNativeState, WalkKind, WalkLive, WalkRecord } from '../modules/geo-alarm';
import { loadExercises, loadWorkoutLog, localDateString, readJson, writeJson } from './storage';
import { WorkoutPlan, loadPlans, plannedInAll } from './workoutPlan';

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
  vehicle?: boolean; // 🚗 mark steps during rides as "not sure" (1.40.0, default on)
  healthConnect?: boolean; // show Health Connect's number for comparison (1.40.0, default off)
  // 1.41.0
  goalTraining?: number; // goal on training days (0/undefined = the daily goal)
  goalRest?: number; // goal on rest days (0/undefined = the daily goal)
  weeklyTarget?: number; // weekly challenge (0/undefined = the sum of the days' goals)
  factor?: number; // 📏 correction from the 100-step calibration (1 = none)
  goalNotify?: boolean; // 🎉 notification when the goal is reached (default off)
  moveOn?: boolean; // 🚶 "time to move" reminder (default off)
  moveMin?: number; // after this many still minutes (60)
  moveFrom?: number; // only between these hours (9–20)
  moveTo?: number;
  walkGps?: boolean; // 📍 route on the map in walk mode (default off)
  runVoice?: boolean; // 🔊 spoken split every km in run mode (default on)
  // 1.43.0
  walkTargetMin?: number; // 🎯 walk-mode goal in minutes (0 = none)
  walkTargetM?: number; // 🎯 or in meters
  walkInterval?: number; // ⏱ fast / slow intervals, seconds each (0 = none)
  saver?: boolean; // 🔋 battery saver at low battery (default on)
  weather?: boolean; // 🌤 weather comparison (default off: sends a rough location to Open-Meteo)
  routes?: import('./StepsPro').SavedRoute[]; // 🛣 saved routes
  walkRoute?: Record<string, string>; // walk start → route id (named by hand)
  // 1.51.0
  ghostRoute?: string; // 🏁 race against the best time of this saved route ('' = off)
  walkPace?: number; // 🎧 pace coach, seconds per km (0 = off)
  eveningOn?: boolean; // ⏰ evening nudge when far from the goal (default off)
  eveningAt?: number; // hour (19)
  autoGoal?: boolean; // 🎯 goal adjusts itself every week (default off)
  autoGoalWeek?: string; // the Sunday it was last adjusted
  autoGoalNote?: string; // what changed last time
  journeyFrom?: string; // 🇮🇱 virtual journey start day
  shoes?: { id: string; name: string; from: string; to?: string; km0?: number }[]; // 👟
  hourGoal?: number; // 🕐 active hours a day (10)
}

export const STEPS_SETTINGS_KEY = '@avi_steps_settings_v1';
export const DEFAULT_STEPS_SETTINGS: StepsSettings = { goal: 8000, heightCm: 0, strideCm: 0, weightKg: 0 };

export const loadStepsSettings = async (): Promise<StepsSettings> => ({
  ...DEFAULT_STEPS_SETTINGS,
  ...((await readJson<Partial<StepsSettings>>(STEPS_SETTINGS_KEY)) ?? {}),
});
export const saveStepsSettings = (s: StepsSettings) => writeJson(STEPS_SETTINGS_KEY, s);

/** Training day: something logged in the workout journal that day, or a plan scheduled for it. */
export function isTrainingDay(day: string, logDates: Set<string>, plans: WorkoutPlan[]): boolean {
  return logDates.has(day) || plannedInAll(day, plans).length > 0;
}

/** The goal of a day: training / rest goal when set, else the daily goal. */
export function goalFor(s: StepsSettings, training: boolean): number {
  const g = training ? s.goalTraining : s.goalRest;
  return g && g >= 100 ? g : s.goal;
}

/** Training days (journal + plans), loaded once for the screen. */
export function useTrainingDays(version = 0) {
  const [info, setInfo] = useState<{ dates: Set<string>; plans: WorkoutPlan[]; names: Map<string, string[]> }>({
    dates: new Set(),
    plans: [],
    names: new Map(),
  });
  useEffect(() => {
    (async () => {
      const [log, plans, ex] = await Promise.all([loadWorkoutLog(), loadPlans(), loadExercises()]);
      const exName = new Map(ex.map((e) => [e.id, e.name]));
      const names = new Map<string, string[]>();
      for (const w of log) names.set(w.date, [...(names.get(w.date) ?? []), exName.get(w.exerciseId) ?? '?']);
      setInfo({ dates: new Set(log.map((w) => w.date)), plans, names });
    })().catch(() => {});
  }, [version]);
  return {
    ...info,
    isTraining: (day: string) => isTrainingDay(day, info.dates, info.plans),
  };
}

/** Passes what the native side needs (today's goal, calibration, opt-in notifications, widget color). */
export function pushStepsConfig(s: StepsSettings, todayGoal: number, accent: string) {
  GeoAlarm.stepsConfig({
    goal: todayGoal,
    factor: s.factor && s.factor >= 0.7 && s.factor <= 1.3 ? s.factor : 1,
    goalNotify: !!s.goalNotify,
    moveOn: !!s.moveOn,
    moveMin: s.moveMin ?? 60,
    moveFrom: s.moveFrom ?? 9,
    moveTo: s.moveTo ?? 20,
    accent: /^#[0-9a-fA-F]{6}$/.test(accent) ? accent : '#F2B705',
    saver: s.saver !== false,
    eveningOn: !!s.eveningOn,
    eveningAt: s.eveningAt ?? 19,
  });
}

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

/** Brisk minutes per hour, estimated from steps: what is above ~500 "house" steps, at ~110 steps a minute. */
const hourActive = (steps: number) => Math.min(60, Math.max(0, steps - 500) / 110);

/** Active minutes of a day: the bigger of the hourly estimate and walk mode's measured brisk time (never added). */
export function activeMinutes(hours: number[] | undefined, dayWalks: WalkRecord[]): number {
  const est = (hours ?? []).reduce((a, v) => a + hourActive(v || 0), 0);
  const brisk = dayWalks.reduce((a, w) => a + (w.briskMs ?? 0), 0) / 60000;
  return Math.round(Math.max(est, brisk));
}

export const walksOf = (walks: WalkRecord[], day: string) => walks.filter((w) => localDateString(new Date(w.start)) === day);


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

/**
 * The days without the steps counted during a ride (1.68.0): a bumpy road is counted by the phone's chip as
 * steps, so everything that is about the goal goes by these. Nothing is deleted; with the 🚗 switch off
 * (rides aren't marked) every step counts.
 */
export function sureDays(st: Pick<StepsNativeState, 'days' | 'unsure'> | null | undefined, s: Pick<StepsSettings, 'vehicle'>): Record<string, number[]> {
  const days = st?.days ?? {};
  const ride = st?.unsure;
  if (!ride || s.vehicle === false) return days;
  const out = { ...days };
  for (const d of Object.keys(ride)) if (days[d]) out[d] = days[d].map((v, h) => Math.max(0, (v || 0) - (ride[d][h] || 0)));
  return out;
}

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

/** Steps history for the backup (per hour, per day) and the walk-mode walks. */
export const stepsBackup = (): Record<string, number[]> | undefined => GeoAlarm.stepsState()?.days;
export const walksBackup = (): WalkRecord[] | undefined => {
  const w = GeoAlarm.walkHistory();
  return w.length ? w : undefined;
};

/** Restore: merged with what the phone already has (per hour, the bigger number; walks by start time). */
export const stepsRestore = (days: Record<string, number[]>) => GeoAlarm.stepsMerge(days);
export const walksRestore = (walks: WalkRecord[]) => GeoAlarm.walkMerge(walks);

export const KIND_LABEL: Record<WalkKind, string> = {
  '': '',
  walk_slow: 'הליכה איטית',
  walk: 'הליכה',
  walk_fast: 'הליכה מהירה',
  run: 'ריצה קלה',
  run_fast: 'ריצה מהירה',
};

/** "12:34" minutes:seconds per km, from walking time and distance. */
export function paceText(ms: number, meters: number): string {
  if (meters < 50 || ms < 30000) return '';
  const secPerKm = ms / 1000 / (meters / 1000);
  if (secPerKm > 60 * 40) return '';
  return `${Math.floor(secPerKm / 60)}:${String(Math.round(secPerKm % 60)).padStart(2, '0')}`;
}

export function durText(ms: number): string {
  const m = Math.round(ms / 60000);
  return m < 60 ? `${m} דק'` : `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')} ש'`;
}

/** Live walk-mode state, refreshed every second while shown. */
export function useWalk(active: boolean) {
  const [live, setLive] = useState<WalkLive>(() => GeoAlarm.walkState());
  const [history, setHistory] = useState<WalkRecord[]>(() => GeoAlarm.walkHistory());
  const wasRunning = useRef(live.running);
  useEffect(() => {
    if (!active) return;
    const tick = () => {
      const s = GeoAlarm.walkState();
      setLive(s);
      if (wasRunning.current && !s.running) setHistory(GeoAlarm.walkHistory()); // just ended
      wasRunning.current = s.running;
    };
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [active]);
  return {
    live,
    history,
    reloadHistory: () => setHistory(GeoAlarm.walkHistory()),
  };
}

/** Health Connect's steps per day (only when turned on and allowed); {} otherwise. */
export function useHealthSteps(on: boolean, from: string, to: string) {
  const [data, setData] = useState<Record<string, number>>({});
  useEffect(() => {
    if (!on) {
      setData({});
      return;
    }
    let alive = true;
    GeoAlarm.hcSteps(from, to).then((d) => alive && setData(d));
    const t = setInterval(() => GeoAlarm.hcSteps(from, to).then((d) => alive && setData(d)), 60000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [on, from, to]);
  return data;
}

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
