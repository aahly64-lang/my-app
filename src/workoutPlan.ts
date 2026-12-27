import AsyncStorage from '@react-native-async-storage/async-storage';
import type { AiPlanDay } from './aiTools';
import { reportSaveFailure } from './storageAlert';

/**
 * Workout plans (built by ✨ or by Claude/ChatGPT), each shown as a tab, each with its own place in the
 * fitness calendar. Several plans from 1.38.0; before that one plan + one schedule (the v1 keys, read once
 * to make the first tab and then left as they are). Use these helpers rather than the keys directly.
 */
export const WORKOUT_PLAN_KEY = '@avi_ai_workout_plan_v1'; // old (≤1.37): one plan
export const PLAN_SCHEDULE_KEY = '@avi_workout_plan_schedule_v1'; // old (≤1.37): its schedule
export const WORKOUT_PLANS_KEY = '@avi_workout_plans_v2';
const ACTIVE_PLAN_KEY = '@avi_workout_plan_active_v1';

export interface PlanSchedule {
  /** One per plan day (same index as the plan): 0 = Sunday … 6 = Saturday, null = not in the calendar. */
  weekdays: (number | null)[];
  from: string; // YYYY-MM-DD
  until?: string; // YYYY-MM-DD, inclusive; absent = no end
}

export interface WorkoutPlan {
  id: string;
  name: string; // the tab
  days: AiPlanDay[];
  schedule?: PlanSchedule | null;
}

const okSched = (s: any): PlanSchedule | null => (s && Array.isArray(s.weekdays) && typeof s.from === 'string' ? s : null);
const okPlan = (p: any): p is WorkoutPlan => !!p && typeof p.id === 'string' && Array.isArray(p.days) && p.days.length > 0;

export async function loadPlans(): Promise<WorkoutPlan[]> {
  try {
    const x = await AsyncStorage.getItem(WORKOUT_PLANS_KEY);
    if (x !== null) {
      const l = JSON.parse(x);
      return Array.isArray(l) ? l.filter(okPlan).map((p) => ({ ...p, name: String(p.name || 'התוכנית שלי'), schedule: okSched(p.schedule) })) : [];
    }
    // first run of 1.38: the one old plan becomes the first tab
    const old = await AsyncStorage.getItem(WORKOUT_PLAN_KEY);
    const days = old ? JSON.parse(old) : null;
    const list: WorkoutPlan[] = [];
    if (Array.isArray(days) && days.length) {
      const s = await AsyncStorage.getItem(PLAN_SCHEDULE_KEY);
      list.push({ id: 'plan', name: 'התוכנית שלי', days, schedule: okSched(s ? JSON.parse(s) : null) });
    }
    await AsyncStorage.setItem(WORKOUT_PLANS_KEY, JSON.stringify(list));
    return list;
  } catch {
    return [];
  }
}

export async function savePlans(list: WorkoutPlan[]) {
  try {
    await AsyncStorage.setItem(WORKOUT_PLANS_KEY, JSON.stringify(list.filter(okPlan)));
  } catch (e) {
    reportSaveFailure(e);
  }
}

/** The tab that was open last (or that Claude/ChatGPT just saved). */
export async function loadActivePlanId(): Promise<string | null> {
  try {
    return await AsyncStorage.getItem(ACTIVE_PLAN_KEY);
  } catch {
    return null;
  }
}
export async function saveActivePlanId(id: string | null) {
  try {
    if (id) await AsyncStorage.setItem(ACTIVE_PLAN_KEY, id);
    else await AsyncStorage.removeItem(ACTIVE_PLAN_KEY);
  } catch {}
}

const weekdayOf = (ymd: string) => {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(y, m - 1, d, 12).getDay();
};

/** The plan days scheduled on that date (usually 0 or 1). */
export function plannedFor(ymd: string, plan: AiPlanDay[] | null, sched: PlanSchedule | null | undefined): AiPlanDay[] {
  if (!plan || !sched) return [];
  if (ymd < sched.from || (sched.until && ymd > sched.until)) return [];
  const wd = weekdayOf(ymd);
  return plan.filter((_, i) => sched.weekdays[i] === wd);
}

/** Across all the plans: what is scheduled on that date, with the plan it comes from. */
export function plannedInAll(ymd: string, plans: WorkoutPlan[]): { plan: WorkoutPlan; day: AiPlanDay }[] {
  return plans.flatMap((p) => plannedFor(ymd, p.days, p.schedule).map((day) => ({ plan: p, day })));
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
