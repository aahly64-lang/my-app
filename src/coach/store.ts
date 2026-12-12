// AI coach storage: settings, analysed sets (no video, no pictures – numbers only) and the link to the workout log.

import {
  Exercise,
  WorkoutEntry,
  loadExercises,
  loadWorkoutLog,
  localDateString,
  newId,
  readJson,
  saveExercises,
  saveWorkoutLog,
  writeJson,
} from '../storage';
import { CoachSetResult } from './analyzer';
import { VoiceMode } from './feedback';
import { profileOf } from './profiles';

export const COACH_PREFS_KEY = '@avi_coach_prefs_v1';
export const COACH_SETS_KEY = '@avi_coach_sets_v1';
const MAX_SETS = 300;

export interface CoachPrefs {
  ex: string;
  voice: VoiceMode;
  front: boolean; // front camera (see the screen while exercising)
  volume: number; // 10..100
}
export const DEFAULT_COACH_PREFS: CoachPrefs = { ex: 'pushup', voice: 'rep', front: true, volume: 90 };

export const loadCoachPrefs = async (): Promise<CoachPrefs> => ({ ...DEFAULT_COACH_PREFS, ...((await readJson<CoachPrefs>(COACH_PREFS_KEY)) ?? {}) });
export const saveCoachPrefs = (p: CoachPrefs) => writeJson(COACH_PREFS_KEY, p);
export const loadCoachSets = async () => (await readJson<CoachSetResult[]>(COACH_SETS_KEY)) ?? [];
export const saveCoachSets = (l: CoachSetResult[]) => writeJson(COACH_SETS_KEY, l.slice(0, MAX_SETS));

export async function addCoachSet(s: CoachSetResult) {
  const l = await loadCoachSets();
  await saveCoachSets([s, ...l.filter((x) => x.id !== s.id)]);
}
export async function updateCoachSet(s: CoachSetResult) {
  const l = await loadCoachSets();
  await saveCoachSets(l.map((x) => (x.id === s.id ? s : x)));
}
export async function deleteCoachSet(id: string) {
  const l = await loadCoachSets();
  await saveCoachSets(l.filter((x) => x.id !== id));
}

/**
 * Adds the set to today's entry of the matching exercise in "התרגילים שלי" (created when missing).
 * Nothing else in the log or the plans is changed.
 */
export async function saveToJournal(s: CoachSetResult, weight?: number): Promise<{ entryId: string; exName: string; created: boolean }> {
  const prof = profileOf(s.ex);
  const ex = await loadExercises();
  const fits = (name?: string) => !!name && prof.match.test(name) && !(prof.exclude && prof.exclude.test(name));
  let e: Exercise | undefined = ex.find((x) => x.name.trim() === prof.he) ?? ex.find((x) => fits(x.name)) ?? ex.find((x) => fits(x.en));
  let created = false;
  if (!e) {
    e = { id: newId(), name: prof.he, group: prof.group, en: prof.en, createdAt: Date.now() };
    await saveExercises([...ex, e]);
    created = true;
  }
  const log = await loadWorkoutLog();
  const date = localDateString(new Date(s.at));
  const set = { reps: s.reps.length, ...(weight ? { weight } : {}), doneAt: s.at };
  const line = `🎯 מאמן: ${s.full} מלאות${s.partial ? `, ${s.partial} חלקיות` : ''}`;
  const today = log.find((x) => x.exerciseId === e!.id && x.date === date);
  let entryId: string;
  if (today) {
    entryId = today.id;
    const note = today.note ? `${today.note}\n${line}` : line;
    await saveWorkoutLog(log.map((x) => (x.id === today.id ? { ...x, sets: [...x.sets, set], note } : x)));
  } else {
    const entry: WorkoutEntry = { id: newId(), date, exerciseId: e.id, sets: [set], note: line, at: Date.now() };
    entryId = entry.id;
    await saveWorkoutLog([...log, entry]);
  }
  return { entryId, exName: e.name, created };
}
