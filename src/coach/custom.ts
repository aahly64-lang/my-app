// "תרגיל משלי" (1.45.0): the user shows 3 good reps; we find the joint angle that moves the most,
// its start and end, and check that the rep counter counts the recording. Only counting, range and tempo –
// no form hints (we don't know what is right for an unknown exercise).

import { angle } from './geometry';
import { ExerciseProfile, Measure } from './profiles';
import { RepCounter } from './reps';
import { PoseFrame, Pt, Side, idx, upright } from './types';

export type CustomJoint = 'elbow' | 'knee' | 'hip' | 'shoulder';

export interface CustomEx {
  id: string; // 'custom_…'
  name: string;
  view: 'side' | 'front';
  joint: CustomJoint;
  side: Side | 'both'; // which side is measured ('both' = average of both, front view)
  start: number;
  target: number;
  minRepMs: number;
  at: number;
}

const JOINT_HE: Record<CustomJoint, string> = { elbow: 'מרפק', knee: 'ברך', hip: 'ירך', shoulder: 'כתף' };

/** the three points of the angle, on one side */
function triple(j: CustomJoint, s: Side): [number, number, number] {
  switch (j) {
    case 'elbow':
      return [idx(s, 'Shoulder'), idx(s, 'Elbow'), idx(s, 'Wrist')];
    case 'knee':
      return [idx(s, 'Hip'), idx(s, 'Knee'), idx(s, 'Ankle')];
    case 'hip':
      return [idx(s, 'Shoulder'), idx(s, 'Hip'), idx(s, 'Knee')];
    case 'shoulder':
      return [idx(s, 'Hip'), idx(s, 'Shoulder'), idx(s, 'Elbow')];
  }
}

function angleOn(p: Pt[], j: CustomJoint, s: Side): number {
  const [a, b, c] = triple(j, s);
  if (p[a].v < 0.5 || p[b].v < 0.5 || p[c].v < 0.5) return NaN;
  return angle(p[a], p[b], p[c]);
}

function value(p: Pt[], j: CustomJoint, side: Side | 'both'): number {
  if (side !== 'both') return angleOn(p, j, side);
  const l = angleOn(p, j, 'L');
  const r = angleOn(p, j, 'R');
  return Number.isFinite(l) && Number.isFinite(r) ? (l + r) / 2 : NaN;
}

const pct = (xs: number[], q: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.round(q * (s.length - 1))))];
};
const median = (xs: number[]) => pct(xs, 0.5);

export interface LearnResult {
  ok: boolean;
  msg: string;
  ex?: CustomEx;
  reps?: number;
}

/** Learns a custom exercise from the frames of the teaching set. */
export function learnCustom(frames: PoseFrame[], name: string, view: 'side' | 'front', id: string): LearnResult {
  const usable = frames.filter((f) => f.pts);
  if (usable.length < 30) return { ok: false, msg: 'לא ראיתי אותך מספיק זמן. נסה שוב – כל הגוף בתמונה.' };
  const pts = usable.map((f) => ({ t: f.t, p: upright(f.pts!, f.rot) }));
  const sides: (Side | 'both')[] = view === 'front' ? ['both', 'L', 'R'] : ['L', 'R'];
  let best: { joint: CustomJoint; side: Side | 'both'; vals: { t: number; a: number }[]; range: number } | null = null;
  for (const joint of ['elbow', 'knee', 'hip', 'shoulder'] as CustomJoint[]) {
    for (const side of sides) {
      const vals = pts.map((x) => ({ t: x.t, a: value(x.p, joint, side) })).filter((x) => Number.isFinite(x.a));
      if (vals.length < usable.length * 0.7) continue;
      // light smoothing (median of 5)
      const sm = vals.map((v, i) => ({ t: v.t, a: median(vals.slice(Math.max(0, i - 2), i + 3).map((x) => x.a)) }));
      const range = pct(sm.map((x) => x.a), 0.95) - pct(sm.map((x) => x.a), 0.05);
      // 'both' is preferred in front view when it moves nearly as much (both arms/legs together)
      const score = side === 'both' ? range * 1.1 : range;
      if (!best || score > (best.side === 'both' ? best.range * 1.1 : best.range)) best = { joint, side, vals: sm, range };
    }
  }
  if (!best || best.range < 25) return { ok: false, msg: 'לא זיהיתי תנועה ברורה של מפרק. נסה שוב עם תנועה מלאה וברורה.' };
  const a = best.vals.map((v) => v.a);
  const rest = median(a.slice(0, Math.max(5, Math.round(a.length * 0.08))));
  const lo = pct(a, 0.05);
  const hi = pct(a, 0.95);
  const ext = Math.abs(lo - rest) > Math.abs(hi - rest) ? lo : hi;
  if (Math.abs(ext - rest) < 20) return { ok: false, msg: 'התחל ממצב המוצא ועמוד בו שנייה לפני החזרה הראשונה.' };
  const start = Math.round(rest);
  const target = Math.round(rest + 0.8 * (ext - rest));
  // check: does the counter count this recording?
  const rc = new RepCounter({ start, target, minRepMs: 400 });
  const durs: number[] = [];
  for (const v of best.vals) {
    const r = rc.push(v.t, v.a, {}, 1);
    if (r) durs.push(r.end - r.start);
  }
  if (rc.count < 2) return { ok: false, msg: `ספרתי רק ${rc.count} חזרות בהקלטה. נסה שוב: 3 חזרות מלאות, עם עצירה קצרה במצב המוצא.` };
  const avg = durs.reduce((x, y) => x + y, 0) / durs.length;
  const ex: CustomEx = {
    id,
    name: name.trim() || 'תרגיל משלי',
    view,
    joint: best.joint,
    side: best.side,
    start,
    target,
    minRepMs: Math.max(400, Math.round(avg * 0.35)),
    at: Date.now(),
  };
  return { ok: true, msg: `למדתי! ספרתי ${rc.count} חזרות – לפי זווית ה${JOINT_HE[best.joint]} (${start}° → ${target}°).`, ex, reps: rc.count };
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The profile of a custom exercise: counting, range and tempo only. */
export function customProfile(c: CustomEx): ExerciseProfile {
  const fixed = c.side !== 'both' ? (c.side as Side) : null;
  const sideOf = (s: Side) => fixed ?? s;
  return {
    id: c.id,
    custom: true,
    version: '1.0',
    he: c.name,
    en: c.name,
    icon: '⭐',
    focus: `ספירה · טווח · קצב (זווית ${JOINT_HE[c.joint]})`,
    muscles: [],
    equipment: '',
    group: 'אחר',
    plane: '',
    view: c.view,
    sides: c.side === 'both' ? 'both' : 'best',
    placeHint: 'הצב את הטלפון כמו בזמן הלימוד – אותה זווית ואותו מרחק.',
    required: (s) => (c.side === 'both' ? [...triple(c.joint, 'L'), ...triple(c.joint, 'R')] : [...triple(c.joint, sideOf(s))]),
    measure: (p, s): Measure | null => {
      const v = value(p, c.joint, c.side === 'both' ? 'both' : sideOf(s));
      return Number.isFinite(v) ? { primary: v, aux: {} } : null;
    },
    posture: () => null,
    rep: { start: c.start, target: c.target, minRepMs: c.minRepMs, outPhase: 'con' },
    primaryJoint: (s) => triple(c.joint, c.side === 'both' ? 'R' : sideOf(s))[1],
    primaryName: `זווית ${JOINT_HE[c.joint]}`,
    words: ['הלוך', 'חזור'],
    rules: [
      { id: 'partial', label: 'טווח לא מלא', cue: 'טווח מלא', joints: (s) => [triple(c.joint, c.side === 'both' ? 'R' : sideOf(s))[1]], check: (r) => !r.full },
      { id: 'fastDown', label: 'חזרה מהירה מדי', cue: 'לאט יותר', joints: () => [], check: (r) => r.backMs < 400 },
    ],
    cannot: ['הערות טכניקה – בתרגיל משלי יש רק ספירה, טווח וקצב'],
    match: new RegExp(`^${esc(c.name.trim())}$`, 'i'),
    sources: [],
  };
}
