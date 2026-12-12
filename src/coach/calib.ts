// 📐 Personal calibration (1.45.0) – kept apart from the screens so it can be tested.

import type { CoachSetResult } from './analyzer';
import { profileOf } from './profiles';
import type { CoachCalib } from './store';

const median = (xs: number[]) => {
  const a = [...xs].sort((x, y) => x - y);
  return a[Math.floor(a.length / 2)];
};

/** 🎯 personal calibration from a set: the user's own start position and depth (never easier than 70% of the default range) */
export function calibFrom(set: CoachSetResult): CoachCalib | null {
  const prof = profileOf(set.ex);
  const reps = set.reps.filter((r) => r.restA != null && r.maxP >= 0.6);
  if (reps.length < 3 || prof.kind === 'hold' || prof.custom) return null;
  const start = median(reps.map((r) => r.restA!));
  const peak = median(reps.map((r) => r.peak));
  const def = prof.rep.target - prof.rep.start;
  let target = start + 0.92 * (peak - start);
  if (Math.sign(target - start) !== Math.sign(def)) return null;
  if (Math.abs(target - start) < Math.abs(def) * 0.7) target = start + def * 0.7;
  return { start: Math.round(start), target: Math.round(target), at: Date.now() };
}
