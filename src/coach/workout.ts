// 🏋️ Full workout from the plan (1.45.0): the plan day's exercises that the camera can coach, set by set.

import { AiPlanDay } from '../aiTools';
import { ExerciseProfile, allProfiles } from './profiles';

export interface WorkoutStep {
  ex: string; // profile id
  name: string; // as written in the plan
  set: number; // 1-based
  sets: number;
  reps?: number; // goal reps (upper number of "8-12"); none for "30 שניות"
  sec?: number; // timed sets ("30 שניות") / holds
}

/** The profile that coaches a plan exercise, by its Hebrew or English name. */
export function profileForName(name: string, en?: string): ExerciseProfile | null {
  for (const p of allProfiles()) {
    const fits = (n?: string) => !!n && p.match.test(n) && !(p.exclude && p.exclude.test(n));
    if (fits(name) || fits(en)) return p;
  }
  return null;
}

function parseReps(r: string): { reps?: number; sec?: number } {
  const nums = (r.match(/\d+/g) ?? []).map(Number).filter((n) => n > 0);
  if (!nums.length) return {};
  const n = Math.max(...nums);
  if (/שני|sec|ש'|דק/i.test(r)) return { sec: /דק/.test(r) ? n * 60 : n };
  return { reps: Math.min(n, 50) };
}

export function workoutSteps(day: AiPlanDay): { steps: WorkoutStep[]; skipped: string[] } {
  const steps: WorkoutStep[] = [];
  const skipped: string[] = [];
  for (const e of day.exercises) {
    const p = profileForName(e.name, e.en);
    if (!p) {
      skipped.push(e.name);
      continue;
    }
    const sets = Math.max(1, Math.min(10, Number(e.sets) || 3));
    const r = parseReps(String(e.reps ?? ''));
    for (let k = 1; k <= sets; k++) steps.push({ ex: p.id, name: e.name, set: k, sets, ...r });
  }
  return { steps, skipped };
}

export const stepLabel = (s: WorkoutStep) => `${s.name} · סט ${s.set} מתוך ${s.sets}`;
