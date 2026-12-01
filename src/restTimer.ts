// Rest between sets (1.29.0): settings, the workout session, and helpers.
// The countdown itself (sounds, voice, lock-screen notification) runs in the native side (RestTimer.kt).
import { GeoAlarm, RestNativeState, RestOpts, RestSeg } from '../modules/geo-alarm';
import { readJson, writeJson, localDateString } from './storage';
import { parseDuration } from './duration';

export type RestGoal = 'strength' | 'hypertrophy' | 'endurance' | 'none';

export interface RestSettings {
  opts: RestOpts;
  goal: RestGoal; // the default rest when an exercise has no time of its own
  transitionExtra: number; // seconds added after the last set of an exercise
  autoStart: boolean; // "✓" on a set starts the rest
  adaptive: boolean; // "how was it?" changes the rest
  keepAwake: boolean; // the screen stays on in full screen
  breathing: boolean; // breathing guide in full screen
  aiTip: boolean; // ✨ tip button in full screen
  waterEvery: number; // sets; 0 = off
  barKg: number;
}

export const DEFAULT_REST_SETTINGS: RestSettings = {
  opts: { sound: 'both', voice: true, voiceHp: false, warn: true, count: true, notif: true, volume: 70 },
  goal: 'hypertrophy',
  transitionExtra: 30,
  autoStart: true,
  adaptive: true,
  keepAwake: true,
  breathing: true,
  aiTip: true,
  waterEvery: 0,
  barKg: 20,
};

export const REST_SETTINGS_KEY = '@avi_rest_settings_v1';
export async function loadRestSettings(): Promise<RestSettings> {
  const x = (await readJson<Partial<RestSettings>>(REST_SETTINGS_KEY)) ?? {};
  return { ...DEFAULT_REST_SETTINGS, ...x, opts: { ...DEFAULT_REST_SETTINGS.opts, ...(x.opts ?? {}) } };
}
export const saveRestSettings = (s: RestSettings) => writeJson(REST_SETTINGS_KEY, s);

export const GOAL_LABEL: Record<RestGoal, string> = { strength: '💪 כוח', hypertrophy: '🏋️ מסה', endurance: '🏃 סיבולת', none: 'בלי' };
export const GOAL_REST: Record<RestGoal, number> = { strength: 180, hypertrophy: 90, endurance: 45, none: 90 };
export const GOAL_HINT: Record<RestGoal, string> = {
  strength: 'כוח: 2–5 דקות בין סטים',
  hypertrophy: 'מסה: 60–120 שניות',
  endurance: 'סיבולת: 30–60 שניות',
  none: '',
};

/** "1:30" / "45 שנ׳" / "2 דק׳" */
export const restLabel = (s: number) =>
  s % 60 === 0 ? `${s / 60} דק׳` : s > 60 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : `${s} שנ׳`;
export const mmss = (sec: number) => {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
export const hmmss = (sec: number) => {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  return h ? `${h}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}` : mmss(s);
};

// ---------------------------------------------------------------- what a rest knows about the workout

/** Kept with the running rest (in the native state), so it survives closing the app. */
export interface RestMeta {
  exerciseId?: string;
  entryId?: string;
  date?: string;
  setIdx?: number;
  next?: string; // "סט 3 מתוך 4 · 60 ק״ג × 8"
  nextWeight?: number; // for the plates calculator
  nextExerciseId?: string; // superset: open this one now
  water?: boolean;
  pr?: string;
  feelAsked?: boolean; // the set can still be rated
  feel?: number;
  intervals?: boolean;
  total?: number; // planned seconds (before + / -)
}

// ---------------------------------------------------------------- native wrappers + change listeners

const listeners = new Set<() => void>();
export function onRestChange(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
export const restChanged = () => listeners.forEach((f) => f());

export function restState(): RestNativeState | null {
  return GeoAlarm.restState();
}
export const restMeta = (st: RestNativeState | null): RestMeta => (st?.meta as RestMeta) ?? {};

/** Is a rest (or intervals) running or paused now? */
export function restRunning(st: RestNativeState | null): boolean {
  return !!st && !!st.segs?.length && !st.endedAt;
}

export async function startRest(p: { sec: number; title?: string; sub?: string; sayStart?: string; sayEnd?: string; meta?: RestMeta }) {
  const s = await loadRestSettings();
  const sec = Math.max(5, Math.min(3600, Math.round(p.sec)));
  GeoAlarm.restStart({
    segs: [{ ms: sec * 1000, label: '', say: '' }],
    title: p.title ?? '⏱ מנוחה',
    sub: p.sub ?? '',
    sayStart: p.sayStart ?? '',
    sayEnd: p.sayEnd ?? 'קדימה, לסט הבא',
    opts: s.opts,
    meta: { total: sec, ...(p.meta ?? {}) },
  });
  restChanged();
}

export async function startIntervals(name: string, segs: RestSeg[], sayStart: string) {
  const s = await loadRestSettings();
  GeoAlarm.restStart({
    segs,
    title: name,
    sub: name,
    sayStart,
    sayEnd: 'כל הכבוד, סיימת!',
    opts: s.opts,
    meta: { intervals: true },
  });
  restChanged();
}

export const restAdjust = (deltaSec: number) => {
  GeoAlarm.restAdjust(deltaSec * 1000);
  restChanged();
};
export const restPause = () => {
  GeoAlarm.restPause();
  restChanged();
};
export const restResume = () => {
  GeoAlarm.restResume();
  restChanged();
};
export const restSkip = () => {
  GeoAlarm.restSkip();
  restChanged();
};
export const restStop = () => {
  GeoAlarm.restStop();
  restChanged();
};

/** Seconds left in the current part (and its length), from the native state. */
export function restLeft(st: RestNativeState | null, now = Date.now()) {
  if (!st || !st.segs?.length) return { left: 0, seg: 0, idx: 0 };
  const idx = st.idx ?? 0;
  const seg = (st.segs[idx]?.ms ?? 0) / 1000;
  const left = st.pausedLeft ? st.pausedLeft / 1000 : Math.max(0, ((st.segEnd ?? now) - now) / 1000);
  return { left, seg, idx };
}

// ---------------------------------------------------------------- intervals

export function tabataSegs(work = 20, rest = 10, rounds = 8): RestSeg[] {
  return intervalSegs(work, rest, rounds, 'טבטה');
}
export function intervalSegs(work: number, rest: number, rounds: number, name: string): RestSeg[] {
  const out: RestSeg[] = [{ ms: 10_000, label: `🔁 ${name} · מתכוננים`, say: '' }];
  for (let r = 1; r <= rounds; r++) {
    out.push({ ms: work * 1000, label: `💪 עבודה · סבב ${r}/${rounds}`, say: r === rounds ? 'סבב אחרון, עבודה!' : 'עבודה!' });
    if (r < rounds && rest > 0) out.push({ ms: rest * 1000, label: `😮‍💨 מנוחה · סבב ${r}/${rounds}`, say: 'מנוחה' });
  }
  return out;
}
export function emomSegs(minutes: number): RestSeg[] {
  const out: RestSeg[] = [{ ms: 10_000, label: '🔁 EMOM · מתכוננים', say: '' }];
  for (let m = 1; m <= minutes; m++) out.push({ ms: 60_000, label: `⏱ דקה ${m}/${minutes}`, say: m === 1 ? 'דקה ראשונה, קדימה!' : m === minutes ? 'דקה אחרונה!' : `דקה ${m}` });
  return out;
}

// ---------------------------------------------------------------- the workout session (today)

export interface WorkoutSession {
  date: string;
  startAt: number;
  lastAt: number; // last "✓"
  sets: number;
  restSec: number; // total rest measured
  rests: number;
  prs: string[];
  /** the rest that's running: which set it follows, to record how long it really was */
  pending?: { entryId: string; doneAt: number; startAt: number };
}
export const SESSION_KEY = '@avi_workout_session_v1';
export async function loadSession(): Promise<WorkoutSession | null> {
  const s = await readJson<WorkoutSession>(SESSION_KEY);
  if (!s) return null;
  // a session belongs to one day, and ends by itself 3 hours after the last set
  if (s.date !== localDateString() || Date.now() - s.lastAt > 3 * 3600_000) return null;
  return s;
}
export const saveSession = (s: WorkoutSession | null) => writeJson(SESSION_KEY, s);

// ---------------------------------------------------------------- smart rest

/** "how was it?" → new rest length (seconds) from the planned one. */
export function adaptRest(total: number, feel: 1 | 2 | 3): number {
  if (feel === 1) return Math.max(20, Math.round(total - Math.max(15, total * 0.15)));
  if (feel === 3) return Math.round(total + Math.max(20, total * 0.25));
  return total;
}

// ---------------------------------------------------------------- plates

export const PLATES = [25, 20, 15, 10, 5, 2.5, 1.25];
/** Plates on each side for a barbell weight. */
export function platesFor(total: number, bar: number): { side: number[]; rest: number } | null {
  if (!total || total <= bar) return null;
  let left = Math.round(((total - bar) / 2) * 100) / 100;
  const side: number[] = [];
  for (const p of PLATES) {
    while (left >= p - 1e-6) {
      side.push(p);
      left = Math.round((left - p) * 100) / 100;
    }
  }
  return { side, rest: left };
}

/** Warm-up sets before a working weight: 50%×10, 70%×5, 85%×3 (rounded to 2.5). */
export function warmupSets(work: number, bar: number): { reps: number; weight: number }[] {
  const r = (x: number) => Math.max(bar, Math.round(x / 2.5) * 2.5);
  const out = [
    { reps: 10, weight: r(work * 0.5) },
    { reps: 5, weight: r(work * 0.7) },
    { reps: 3, weight: r(work * 0.85) },
  ];
  return out.filter((x, i) => x.weight < work && (i === 0 || x.weight > out[i - 1].weight));
}

// ---------------------------------------------------------------- voice commands

export type VoiceCmd =
  | { kind: 'skip' }
  | { kind: 'pause' }
  | { kind: 'resume' }
  | { kind: 'add'; sec: number }
  | { kind: 'start'; sec: number }
  | null;

const NUMBER_WORDS: Record<string, number> = {
  עשר: 10, עשרה: 10, חמש: 5, חמישה: 5, עשרים: 20, שלושים: 30, ארבעים: 40, חמישים: 50, שישים: 60, תשעים: 90,
};
/** "עוד שלושים" (seconds unless minutes are said), "דלג", "עצור", "המשך", "דקה וחצי" (a new rest). */
export function parseVoiceCmd(said: string): VoiceCmd {
  const t = said.trim();
  if (!t) return null;
  if (/דלג|סיימתי|מוכן|הבא|יאללה/.test(t)) return { kind: 'skip' };
  if (/המשך|תמשיך/.test(t)) return { kind: 'resume' };
  if (/עצור|השהה|הפסק|רגע/.test(t)) return { kind: 'pause' };
  const more = /^(עוד|הוסף|תוסיף|פלוס)\s*(.*)$/.exec(t);
  const less = /^(פחות|תוריד|הורד|מינוס)\s*(.*)$/.exec(t);
  const m = more ?? less;
  if (m) {
    const rest = m[2].trim();
    let sec: number | null = null;
    if (!rest) sec = 15;
    else if (/דק|שעה|שני/.test(rest)) sec = parseDuration(rest);
    else {
      const n = Number(rest.replace(/[^\d]/g, ''));
      sec = n > 0 ? n : NUMBER_WORDS[rest.replace(/^ו/, '')] ?? null;
    }
    if (!sec) return null;
    return { kind: 'add', sec: less ? -sec : sec };
  }
  const d = parseDuration(t);
  return d ? { kind: 'start', sec: d } : null;
}
