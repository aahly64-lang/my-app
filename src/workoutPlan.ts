import AsyncStorage from '@react-native-async-storage/async-storage';
import type { AiPlanDay } from './aiTools';

/**
 * The workout plan (built by ✨ or by Claude/ChatGPT) and its place in the fitness calendar (1.33.0).
 * Use these helpers rather than the keys directly.
 */
export const WORKOUT_PLAN_KEY = '@avi_ai_workout_plan_v1';
export const PLAN_SCHEDULE_KEY = '@avi_workout_plan_schedule_v1';

export interface PlanSchedule {
  /** One per plan day (same index as the plan): 0 = Sunday … 6 = Saturday, null = not in the calendar. */
  weekdays: (number | null)[];
  from: string; // YYYY-MM-DD
  until?: string; // YYYY-MM-DD, inclusive; absent = no end
}

export async function loadWorkoutPlan(): Promise<AiPlanDay[] | null> {
  try {
    const x = await AsyncStorage.getItem(WORKOUT_PLAN_KEY);
    const p = x ? JSON.parse(x) : null;
    return Array.isArray(p) && p.length ? p : null;
  } catch {
    return null;
  }
}

/** Saving a new plan (or null = delete) always takes the old one out of the calendar. */
export async function saveWorkoutPlan(p: AiPlanDay[] | null) {
  try {
    if (p) await AsyncStorage.setItem(WORKOUT_PLAN_KEY, JSON.stringify(p));
    else await AsyncStorage.removeItem(WORKOUT_PLAN_KEY);
    await AsyncStorage.removeItem(PLAN_SCHEDULE_KEY);
  } catch {}
}

export async function loadPlanSchedule(): Promise<PlanSchedule | null> {
  try {
    const x = await AsyncStorage.getItem(PLAN_SCHEDULE_KEY);
    const s = x ? JSON.parse(x) : null;
    return s && Array.isArray(s.weekdays) && typeof s.from === 'string' ? s : null;
  } catch {
    return null;
  }
}

export async function savePlanSchedule(s: PlanSchedule | null) {
  try {
    if (s) await AsyncStorage.setItem(PLAN_SCHEDULE_KEY, JSON.stringify(s));
    else await AsyncStorage.removeItem(PLAN_SCHEDULE_KEY);
  } catch {}
}

const weekdayOf = (ymd: string) => {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(y, m - 1, d, 12).getDay();
};

/** The plan days scheduled on that date (usually 0 or 1). */
export function plannedFor(ymd: string, plan: AiPlanDay[] | null, sched: PlanSchedule | null): AiPlanDay[] {
  if (!plan || !sched) return [];
  if (ymd < sched.from || (sched.until && ymd > sched.until)) return [];
  const wd = weekdayOf(ymd);
  return plan.filter((_, i) => sched.weekdays[i] === wd);
}

/** A first suggestion: spread the plan days over the week, starting Sunday (3 days → Sun/Tue/Thu). */
export function suggestWeekdays(n: number): (number | null)[] {
  const presets: Record<number, number[]> = {
    1: [0],
    2: [0, 3],
    3: [0, 2, 4],
    4: [0, 1, 3, 4],
    5: [0, 1, 2, 3, 4],
    6: [0, 1, 2, 3, 4, 5],
    7: [0, 1, 2, 3, 4, 5, 6],
  };
  const p = presets[Math.min(7, Math.max(1, n))] ?? [];
  return Array.from({ length: n }, (_, i) => (i < p.length ? p[i] : null));
}
