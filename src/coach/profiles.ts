// Exercise profiles: types + base profiles live in base.ts; the full catalogue (1.46.0) in catalog.ts.
// This file is the registry everyone imports: built-in catalogue + the user's own exercises.

import { ExerciseProfile } from './base';
import { CATALOG } from './catalog';

export * from './base';

export const PROFILES: ExerciseProfile[] = CATALOG;
const byId = new Map(CATALOG.map((p) => [p.id, p] as const));

/** Custom exercises (registered by custom.ts) */
const extra = new Map<string, ExerciseProfile>();
export function registerProfiles(list: ExerciseProfile[]) {
  for (const k of Array.from(extra.keys())) if (!list.some((p) => p.id === k)) extra.delete(k);
  for (const p of list) extra.set(p.id, p);
}
export function allProfiles(): ExerciseProfile[] {
  return [...PROFILES, ...extra.values()];
}
export function customProfiles(): ExerciseProfile[] {
  return [...extra.values()];
}

/** metronome words for a profile: first phase, second phase */
export function phaseWords(p: ExerciseProfile): [string, string] {
  return p.words ?? (p.rep.outPhase === 'ecc' ? ['למטה', 'למעלה'] : ['למעלה', 'למטה']);
}

/** Personal calibration (1.45.0): the user's own start and target angles. */
export function withCalib(p: ExerciseProfile, c?: { start: number; target: number } | null): ExerciseProfile {
  if (!c || p.kind === 'hold') return p;
  return { ...p, rep: { ...p.rep, start: c.start, target: c.target } };
}

export function profileOf(id: string): ExerciseProfile {
  return byId.get(id) ?? extra.get(id) ?? PROFILES[0];
}
