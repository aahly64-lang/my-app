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
import { CoachSetResult, SetTrace } from './analyzer';
import type { CustomEx } from './custom';
import { CoachLevel, VoiceMode } from './feedback';
import { journalGroup } from './catalog';
import { profileOf } from './profiles';

export const COACH_PREFS_KEY = '@avi_coach_prefs_v1';
export const COACH_SETS_KEY = '@avi_coach_sets_v1';
const MAX_SETS = 300;

export type CoachGoal = 'free' | 'reps' | 'time';
export interface CoachCalib {
  start: number;
  target: number;
  at: number;
}

export interface CoachPrefs {
  ex: string;
  voice: VoiceMode;
  front: boolean; // front camera (see the screen while exercising)
  volume: number; // 10..100
  // 1.45.0
  level: CoachLevel;
  goal: CoachGoal; // the set ends by itself at a number of reps / after a time
  goalReps: number;
  goalSec: number;
  tempo: string; // metronome 'off' or "first-second" seconds, e.g. '2-2'
  autoRest: boolean; // rest timer starts after every set
  rate: number; // speech speed
  pitch: number;
  voiceName: string; // '' = the phone's default voice
  calib: Record<string, CoachCalib>; // personal start/target angles per exercise
  custom: CustomEx[]; // exercises the user taught
  // 1.48.0
  saveVideo: boolean; // 🎥 record every set (the 10 newest are kept, on the phone only)
}
export const DEFAULT_COACH_PREFS: CoachPrefs = {
  ex: 'pushup',
  voice: 'rep',
  front: true,
  volume: 90,
  level: 'normal',
  goal: 'free',
  goalReps: 10,
  goalSec: 40,
  tempo: 'off',
  autoRest: false,
  rate: 1,
  pitch: 1,
  voiceName: '',
  calib: {},
  custom: [],
  saveVideo: false,
};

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
  const tr = await loadTraces();
  if (tr[id]) {
    delete tr[id];
    await writeJson(COACH_TRACES_KEY, tr);
  }
}

// ---------------------------------------------------------------- replay skeletons (1.45.0)
// Numbers only (13 points per frame), for the last few sets – not part of the backup.
export const COACH_TRACES_KEY = '@avi_coach_traces_v1';
const MAX_TRACES = 8;
export const loadTraces = async () => (await readJson<Record<string, SetTrace & { at: number }>>(COACH_TRACES_KEY)) ?? {};
export async function saveTrace(id: string, tr: SetTrace) {
  if (!tr.t.length) return;
  const all = await loadTraces();
  all[id] = { ...tr, at: Date.now() };
  const keep = Object.entries(all)
    .sort((a, b) => b[1].at - a[1].at)
    .slice(0, MAX_TRACES);
  await writeJson(COACH_TRACES_KEY, Object.fromEntries(keep));
}
export async function loadTrace(id: string): Promise<SetTrace | null> {
  return (await loadTraces())[id] ?? null;
}

// ---------------------------------------------------------------- "🎯" from other screens (1.45.0)
// The plan / the video cards ask the coach tab to open with an exercise.
const coachListeners = new Set<(ex: string) => void>();
export function onCoachRequest(fn: (ex: string) => void) {
  coachListeners.add(fn);
  return () => {
    coachListeners.delete(fn);
  };
}
let pendingCoach: string | null = null;
export const requestCoach = (ex: string) => {
  pendingCoach = ex;
  coachListeners.forEach((f) => f(ex));
};
/** the exercise asked for before the coach tab was built */
export function takePendingCoach(): string | null {
  const x = pendingCoach;
  pendingCoach = null;
  return x;
}

/**
 * Adds the set to today's entry of the matching exercise in "התרגילים שלי" (created when missing).
 * Nothing else in the log or the plans is changed.
 */
export async function saveToJournal(s: CoachSetResult, weight?: number): Promise<{ entryId: string; exName: string; created: boolean }> {
  const prof = profileOf(s.ex);
  const ex = await loadExercises();
  const fits = (name?: string) => !!name && prof.match.test(name) && !(prof.exclude && prof.exclude.test(name));
  const own = (s.name || prof.he).trim();
  let e: Exercise | undefined = ex.find((x) => x.name.trim() === own) ?? ex.find((x) => fits(x.name)) ?? ex.find((x) => fits(x.en));
  let created = false;
  if (!e) {
    e = { id: newId(), name: s.name || prof.he, group: journalGroup(prof.group), en: prof.en, createdAt: Date.now() };
    await saveExercises([...ex, e]);
    created = true;
  }
  const log = await loadWorkoutLog();
  const date = localDateString(new Date(s.at));
  const hold = s.hold ? Math.round(s.hold.ms / 1000) : 0;
  const set = { reps: s.hold ? hold : s.reps.length, ...(weight ? { weight } : {}), doneAt: s.at };
  const score = s.score != null ? ` · ציון ${s.score}` : '';
  const line = s.hold
    ? `🎯 מאמן: ${hold} שניות (${Math.round(s.hold.goodMs / 1000)} בתנוחה טובה)${score}`
    : `🎯 מאמן: ${s.full} מלאות${s.partial ? `, ${s.partial} חלקיות` : ''}${score}`;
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
