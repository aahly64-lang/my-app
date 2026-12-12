// Technique score 0..100 for a set (1.45.0) – simple and explainable:
//  reps: every rep starts at 100; a partial rep −30, every other problem −12; the set is the average,
//        −5 when the tempo was very uneven.
//  holds: the share of the time in good form.
// null when there is too little to judge.

import type { CoachSetResult } from './analyzer';

const RANGE_IDS = new Set(['partial', 'shallow']);

export function setScore(r: CoachSetResult): number | null {
  if (r.hold) return r.hold.ms >= 3000 ? Math.round((100 * r.hold.goodMs) / r.hold.ms) : null;
  if (!r.reps.length) return null;
  const per = r.reps.map((x) => {
    let v = 100;
    if (!x.full) v -= 30;
    v -= 12 * x.issues.filter((i) => !RANGE_IDS.has(i)).length;
    return Math.max(0, v);
  });
  let score = per.reduce((a, b) => a + b, 0) / per.length;
  if (r.reps.length >= 4) {
    const d = r.reps.map((x) => x.outMs + x.backMs);
    const mean = d.reduce((a, b) => a + b, 0) / d.length;
    const sd = Math.sqrt(d.reduce((a, b) => a + (b - mean) ** 2, 0) / d.length);
    if (mean > 0 && sd / mean > 0.35) score -= 5;
  }
  return Math.max(0, Math.min(100, Math.round(score)));
}

export const scoreWord = (s: number) => (s >= 90 ? 'מצוין' : s >= 75 ? 'טוב' : s >= 55 ? 'בינוני' : 'צריך שיפור');

/** "12 חזרות" / "45 שנ'" */
export function amountText(r: CoachSetResult): string {
  if (r.hold) return `${Math.round(r.hold.ms / 1000)} שנ'`;
  return `${r.reps.length} חזרות`;
}

/** The best set of an exercise: highest score, then most reps / longest hold. */
export function bestSet(sets: CoachSetResult[], ex: string, except?: string): CoachSetResult | null {
  let best: CoachSetResult | null = null;
  const amount = (r: CoachSetResult) => (r.hold ? r.hold.goodMs : r.full * 1000 + r.reps.length);
  for (const s of sets) {
    if (s.ex !== ex || s.id === except || s.score == null) continue;
    if (!best || s.score! > best.score! || (s.score === best.score && amount(s) > amount(best))) best = s;
  }
  return best;
}
