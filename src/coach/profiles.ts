// Exercise profiles (1.44.0): every exercise has its own measurements, rep thresholds and form rules.
// Only exercises listed in PROFILES are offered; a new one is added by writing one more profile
// (see docs in src/coach/README.md) and tests in coachTest.ts.

import { angle, fromVertical, mid, offLine, signedLean } from './geometry';
import { LM, Pt, Side, idx } from './types';

export type CoachExerciseId = 'pushup' | 'db_curl' | 'lateral_raise';

/** What one frame measures: the rep signal (an angle) + other values the rules need. */
export interface Measure {
  primary: number;
  aux: Record<string, number>;
}

export interface RepSample {
  t: number;
  primary: number;
  aux: Record<string, number>;
}

/** A finished repetition, as the rules see it. */
export interface RepData {
  n: number;
  full: boolean;
  start: number;
  peakT: number;
  end: number;
  outMs: number; // start position → turning point
  backMs: number; // turning point → start position
  holdMs: number; // time without movement inside the rep (isometric pauses)
  maxP: number; // furthest progress (1 = target reached)
  peak: number; // the primary angle at the turning point
  rom: number; // degrees moved by the primary angle
  conf: number; // mean visibility of the needed joints during the rep
  samples: RepSample[];
}

export interface FormRule {
  id: string;
  label: string; // in the summary ("מה זוהה")
  cue: string; // short spoken / on-screen hint
  joints: (side: Side) => number[]; // drawn in red while the problem is seen
  /** true = problem, false = fine, null = can't be judged for this rep */
  check: (r: RepData) => boolean | null;
}

export interface ExerciseProfile {
  id: CoachExerciseId;
  version: string;
  he: string;
  en: string;
  icon: string;
  focus: string; // "עומק · גוף ישר · אגן"
  muscles: string[];
  equipment: string;
  group: string; // muscle group in "התרגילים שלי"
  plane: string;
  view: 'side' | 'front';
  sides: 'best' | 'both'; // side view: the side that faces the camera; front: both arms
  placeHint: string;
  required: (side: Side) => number[];
  measure: (p: Pt[], side: Side) => Measure | null;
  /** null when the body is in the exercise position, else what to do */
  posture: (m: Measure) => string | null;
  rep: { start: number; target: number; minRepMs: number; outPhase: 'ecc' | 'con' };
  primaryJoint: (side: Side) => number;
  primaryName: string; // "זווית מרפק"
  /** problems seen right now (for red joints / a live label) */
  live?: (m: Measure, side: Side) => { bad: number[]; label?: { i: number; t: string; bad: boolean } };
  rules: FormRule[];
  cannot: string[]; // what this camera angle can't measure
  match: RegExp; // finds the exercise in "התרגילים שלי"
  exclude?: RegExp; // …but not a different variation (cable, hammer, machine)
  sources: string[];
}

const range = (xs: number[]) => (xs.length ? Math.max(...xs) - Math.min(...xs) : 0);
const auxOf = (r: RepData, k: string) => r.samples.map((s) => s.aux[k]).filter((x) => Number.isFinite(x));
const vis = (p: Pt) => p.v >= 0.5;
const minConf = 0.6;
const sureOr = (r: RepData, v: boolean): boolean | null => (r.conf < minConf ? null : v);

// ---------------------------------------------------------------- push-ups (side view)

const pushup: ExerciseProfile = {
  id: 'pushup',
  version: '1.0',
  he: 'שכיבות סמיכה',
  en: 'Push-up',
  icon: '🤸',
  focus: 'עומק · גוף ישר · אגן',
  muscles: ['חזה', 'יד אחורית', 'כתפיים'],
  equipment: 'משקל גוף',
  group: 'חזה',
  plane: 'סגיטלי',
  view: 'side',
  sides: 'best',
  placeHint: 'הנח את הטלפון על הרצפה, מהצד, במרחק 2–3 מטר. כל הגוף צריך להיכנס לתמונה.',
  required: (s) => [idx(s, 'Shoulder'), idx(s, 'Elbow'), idx(s, 'Wrist'), idx(s, 'Hip'), idx(s, 'Knee')],
  measure: (p, s) => {
    const sh = p[idx(s, 'Shoulder')];
    const el = p[idx(s, 'Elbow')];
    const wr = p[idx(s, 'Wrist')];
    const hip = p[idx(s, 'Hip')];
    const ank = p[idx(s, 'Ankle')];
    const knee = p[idx(s, 'Knee')];
    const foot = vis(ank) ? ank : knee; // knee push-ups / ankles out of frame
    return {
      primary: angle(sh, el, wr),
      aux: {
        hipOff: offLine(sh, foot, hip), // + = hips sag below the shoulder–foot line
        body: angle(sh, hip, foot),
        flat: fromVertical(foot, sh), // 90 = horizontal body
      },
    };
  },
  posture: (m) => (m.aux.flat < 45 ? 'קח תנוחת שכיבת סמיכה – הגוף כמעט אופקי' : null),
  rep: { start: 150, target: 95, minRepMs: 500, outPhase: 'ecc' },
  primaryJoint: (s) => idx(s, 'Elbow'),
  primaryName: 'זווית מרפק',
  live: (m, s) => {
    const sag = m.aux.hipOff > 0.1;
    const pike = m.aux.hipOff < -0.12;
    return {
      bad: sag || pike ? [idx(s, 'Hip')] : [],
      label: { i: idx(s, 'Hip'), t: sag ? 'אגן שוקע' : pike ? 'אגן גבוה' : 'גוף ישר ✓', bad: sag || pike },
    };
  },
  rules: [
    { id: 'shallow', label: 'עומק לא מלא', cue: 'רד עוד קצת, חזה לרצפה', joints: (s) => [idx(s, 'Elbow')], check: (r) => !r.full },
    {
      id: 'sag',
      label: 'האגן שקע',
      cue: 'הדק את הבטן, האגן שוקע',
      joints: (s) => [idx(s, 'Hip')],
      check: (r) => sureOr(r, Math.max(...auxOf(r, 'hipOff')) > 0.1),
    },
    {
      id: 'pike',
      label: 'האגן גבוה מדי',
      cue: 'הורד את האגן לקו אחד עם הגוף',
      joints: (s) => [idx(s, 'Hip')],
      check: (r) => sureOr(r, Math.min(...auxOf(r, 'hipOff')) < -0.12),
    },
    { id: 'fastDown', label: 'ירידה מהירה מדי', cue: 'רד לאט יותר', joints: () => [], check: (r) => r.outMs < 450 },
  ],
  cannot: ['רוחב הידיים', 'פתיחת המרפקים לצדדים'],
  match: /שכיב.*סמיכ|push.?up/i,
  sources: [
    'NSCA – Essentials of Strength Training and Conditioning (4th ed.), push-up technique',
    'ACE – push-up: rigid plank, chest toward the floor, elbows ≈90° at the bottom',
  ],
};

// ---------------------------------------------------------------- dumbbell curl (side view)

const curl: ExerciseProfile = {
  id: 'db_curl',
  version: '1.0',
  he: 'כפיפת מרפקים במשקולות',
  en: 'Dumbbell curl',
  icon: '💪',
  focus: 'טווח · תנופה · מרפק זז',
  muscles: ['יד קדמית'],
  equipment: 'משקולות יד',
  group: 'יד קדמית',
  plane: 'סגיטלי',
  view: 'side',
  sides: 'best',
  placeHint: 'הצב את הטלפון בגובה המותניים, מהצד, במרחק 2 מטר. היד הקרובה למצלמה נמדדת.',
  required: (s) => [idx(s, 'Shoulder'), idx(s, 'Elbow'), idx(s, 'Wrist'), idx(s, 'Hip')],
  measure: (p, s) => {
    const sh = p[idx(s, 'Shoulder')];
    const el = p[idx(s, 'Elbow')];
    const wr = p[idx(s, 'Wrist')];
    const hip = p[idx(s, 'Hip')];
    return {
      primary: angle(sh, el, wr),
      aux: {
        upper: angle(hip, sh, el), // upper arm vs torso: 0 = arm along the body
        lean: signedLean(hip, sh),
        upright: fromVertical(hip, sh),
      },
    };
  },
  posture: (m) => (m.aux.upright > 35 ? 'עמוד זקוף, עם הצד למצלמה' : null),
  rep: { start: 140, target: 65, minRepMs: 600, outPhase: 'con' },
  primaryJoint: (s) => idx(s, 'Elbow'),
  primaryName: 'זווית מרפק',
  live: (m, s) => {
    const drift = m.aux.upper > 30;
    return { bad: drift ? [idx(s, 'Elbow'), idx(s, 'Shoulder')] : [] };
  },
  rules: [
    { id: 'partial', label: 'טווח לא מלא', cue: 'עלה עד הסוף', joints: (s) => [idx(s, 'Elbow')], check: (r) => !r.full },
    {
      id: 'elbow',
      label: 'המרפק זז קדימה',
      cue: 'הצמד את המרפק לגוף',
      joints: (s) => [idx(s, 'Elbow'), idx(s, 'Shoulder')],
      check: (r) => sureOr(r, Math.max(...auxOf(r, 'upper')) > 30),
    },
    {
      id: 'swing',
      label: 'תנופה של הגוף',
      cue: 'נסה להפחית תנופה',
      joints: (s) => [idx(s, 'Hip'), idx(s, 'Shoulder')],
      check: (r) => sureOr(r, range(auxOf(r, 'lean')) > 10),
    },
    { id: 'fastDown', label: 'הורדה מהירה', cue: 'האט את הורדת המשקולת', joints: () => [], check: (r) => r.backMs < 700 },
  ],
  cannot: ['סימטריה בין הידיים (מהצד רואים יד אחת)'],
  match: /כפיפ.*מרפק|curl|ביספ/i,
  exclude: /hammer|פטיש|כבל|cable|מוט|bar|כומר|preacher|מכונה|machine/i,
  sources: [
    'NSCA – Exercise Technique Manual for Resistance Training, standing dumbbell curl',
    'ACE – biceps curl: elbows stay at the sides, no torso swing, controlled lowering',
  ],
};

// ---------------------------------------------------------------- lateral raise (front view)

const lateral: ExerciseProfile = {
  id: 'lateral_raise',
  version: '1.0',
  he: 'הרחקת כתפיים במשקולות',
  en: 'Dumbbell lateral raise',
  icon: '🙆',
  focus: 'גובה · סימטריה · תנופה',
  muscles: ['כתפיים'],
  equipment: 'משקולות יד',
  group: 'כתפיים',
  plane: 'פרונטלי',
  view: 'front',
  sides: 'both',
  placeHint: 'הצב את הטלפון בגובה החזה, מולך, במרחק 2–2.5 מטר. שתי הידיים והאגן צריכים להיראות.',
  required: () => [LM.lShoulder, LM.rShoulder, LM.lElbow, LM.rElbow, LM.lWrist, LM.rWrist, LM.lHip, LM.rHip],
  measure: (p) => {
    const abdL = angle(p[LM.lHip], p[LM.lShoulder], p[LM.lElbow]);
    const abdR = angle(p[LM.rHip], p[LM.rShoulder], p[LM.rElbow]);
    const hip = mid(p[LM.lHip], p[LM.rHip]);
    const sh = mid(p[LM.lShoulder], p[LM.rShoulder]);
    return {
      primary: (abdL + abdR) / 2,
      aux: {
        abdL,
        abdR,
        elbL: angle(p[LM.lShoulder], p[LM.lElbow], p[LM.lWrist]),
        elbR: angle(p[LM.rShoulder], p[LM.rElbow], p[LM.rWrist]),
        lean: signedLean(hip, sh),
        upright: fromVertical(hip, sh),
      },
    };
  },
  posture: (m) => (m.aux.upright > 30 ? 'עמוד זקוף מול המצלמה' : null),
  rep: { start: 25, target: 75, minRepMs: 700, outPhase: 'con' },
  primaryJoint: () => LM.rShoulder,
  primaryName: 'גובה הידיים',
  live: (m) => {
    const asym = Math.abs(m.aux.abdL - m.aux.abdR) > 15 && m.primary > 45;
    return {
      bad: asym ? [m.aux.abdL < m.aux.abdR ? LM.lElbow : LM.rElbow] : [],
      label: asym ? { i: LM.lShoulder, t: `הפרש ${Math.round(Math.abs(m.aux.abdL - m.aux.abdR))}°`, bad: true } : undefined,
    };
  },
  rules: [
    { id: 'partial', label: 'לא הגיע לגובה הכתפיים', cue: 'הרם עד גובה הכתפיים', joints: () => [LM.lElbow, LM.rElbow], check: (r) => !r.full },
    {
      id: 'asym',
      label: 'יד אחת גבוהה מהשנייה',
      cue: 'הרם את שתי הידיים באותו גובה',
      joints: () => [LM.lElbow, LM.rElbow],
      check: (r) => {
        const top = r.samples.reduce((b, s) => (s.primary > b.primary ? s : b), r.samples[0]);
        return top ? sureOr(r, Math.abs(top.aux.abdL - top.aux.abdR) > 15) : null;
      },
    },
    {
      id: 'swing',
      label: 'תנופה של הגוף',
      cue: 'נסה לא להיעזר בתנופה',
      joints: () => [LM.lHip, LM.rHip],
      check: (r) => sureOr(r, range(auxOf(r, 'lean')) > 8),
    },
    {
      id: 'elbowBend',
      label: 'זווית המרפק משתנה',
      cue: 'שמור על זווית מרפק קבועה',
      joints: () => [LM.lElbow, LM.rElbow],
      check: (r) => sureOr(r, Math.max(range(auxOf(r, 'elbL')), range(auxOf(r, 'elbR'))) > 30),
    },
    { id: 'fastDown', label: 'הורדה מהירה', cue: 'האט בהורדה', joints: () => [], check: (r) => r.backMs < 600 },
  ],
  cannot: ['תנועת הידיים קדימה/אחורה (צריך צילום מהצד)'],
  match: /הרחק.*(כתפ|צד|משקול)|lateral.?raise|הרמה לצדדים/i,
  exclude: /כבל|cable|מכונה|machine|קדמית|front/i,
  sources: [
    'NSCA – Exercise Technique Manual for Resistance Training, lateral shoulder raise',
    'ACE – lateral raise: raise to about shoulder height, slight fixed elbow bend, no momentum',
  ],
};

export const PROFILES: ExerciseProfile[] = [pushup, curl, lateral];

export function profileOf(id: string): ExerciseProfile {
  return PROFILES.find((p) => p.id === id) ?? PROFILES[0];
}
