// 🏋️ Full workout from the plan (1.45.0): the plan day's exercises that the camera can coach, set by set.

import { AiPlanDay } from '../aiTools';
import { BASE_PROFILES, ExerciseProfile, allProfiles } from './profiles';

export interface WorkoutStep {
  ex: string; // profile id
  name: string; // as written in the plan
  set: number; // 1-based
  sets: number;
  reps?: number; // goal reps (upper number of "8-12"); none for "30 שניות"
  sec?: number; // timed sets ("30 שניות") / holds
}

/**
 * The profile that coaches a plan exercise, by its Hebrew or English name (1.46.0: ~230 exercises).
 * The user's own exercises win; otherwise the most specific match wins (the longest matched text),
 * so "לחיצת חזה בשיפוע עליון" finds the incline press and not the flat one; a variation beats the
 * general exercise it comes from ("שכיבות סמיכה יהלום" → diamond, not push-ups).
 */
const VARIANT_BONUS = 40;
export function profileForName(name: string, en?: string): ExerciseProfile | null {
  let best: ExerciseProfile | null = null;
  let bestLen = 0;
  for (const p of allProfiles()) {
    for (const n of [name, en]) {
      if (!n || (p.exclude && p.exclude.test(n))) continue;
      const m = n.match(p.match);
      if (!m) continue;
      // 1.48.0: "TRX" in the name → the TRX version, not the gym one with the same movement
      const trx = /\btrx\b/i.test(n) ? (p.equipment === 'TRX' ? 30 : -30) : 0;
      const len = (p.custom ? 1000 : BASE_PROFILES.includes(p) ? 0 : VARIANT_BONUS) + m[0].length + trx;
      if (len > bestLen) {
        best = p;
        bestLen = len;
      }
    }
  }
  return best;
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
