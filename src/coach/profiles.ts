// Exercise profiles (1.44.0): every exercise has its own measurements, rep thresholds and form rules.
// Only exercises listed in PROFILES are offered; a new one is added by writing one more profile
// (see docs in src/coach/README.md) and tests in coachTest.ts.

import { angle, fromVertical, mid, offLine, signedLean } from './geometry';
import { LM, Pt, Side, idx } from './types';

/** built-in ids ('pushup', 'db_curl', …) or 'custom_…' for an exercise the user taught (1.45.0) */
export type CoachExerciseId = string;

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
  restA: number; // the main angle at the start position just before the rep (1.45.0 – personal calibration)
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

/** A hold exercise (plank): what is wrong right now (null = good form). */
export interface HoldCheck {
  id: string;
  label: string;
  cue: string;
  joints: (side: Side) => number[];
  bad: (m: Measure) => boolean;
}

export interface ExerciseProfile {
  id: CoachExerciseId;
  /** 'hold' = a timed hold (plank): no reps, seconds in good form (1.45.0) */
  kind?: 'reps' | 'hold';
  holdChecks?: HoldCheck[];
  /** metronome words: [first phase, second phase] */
  words?: [string, string];
  custom?: boolean;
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

// ---------------------------------------------------------------- 1.45.0: more exercises (no squat – Avi doesn't do them)

const topSample = (r: RepData) => r.samples.reduce((b, s) => (Math.abs(s.primary - r.restA) > Math.abs(b.primary - r.restA) ? s : b), r.samples[0]);

// lunge (side view): the knee of the leg that faces the camera
const lunge: ExerciseProfile = {
  id: 'lunge',
  version: '1.0',
  he: 'מכרעים (לאנג׳ים)',
  en: 'Lunge',
  icon: '🦵',
  focus: 'עומק · גוף זקוף · קצב',
  muscles: ['ארבע ראשי', 'ישבן'],
  equipment: 'משקל גוף / משקולות',
  group: 'רגליים',
  plane: 'סגיטלי',
  view: 'side',
  sides: 'best',
  placeHint: 'הצב את הטלפון בגובה הברכיים, מהצד, במרחק 2.5–3 מטר. כל הגוף, כולל כפות הרגליים, בתמונה.',
  required: (s) => [idx(s, 'Shoulder'), idx(s, 'Hip'), idx(s, 'Knee'), idx(s, 'Ankle')],
  measure: (p, s) => {
    const sh = p[idx(s, 'Shoulder')];
    const hip = p[idx(s, 'Hip')];
    const knee = p[idx(s, 'Knee')];
    const ank = p[idx(s, 'Ankle')];
    return { primary: angle(hip, knee, ank), aux: { torso: fromVertical(hip, sh), lean: signedLean(hip, sh) } };
  },
  posture: (m) => (m.aux.torso > 45 ? 'עמוד זקוף, עם הצד למצלמה' : null),
  rep: { start: 165, target: 100, minRepMs: 700, outPhase: 'ecc' },
  primaryJoint: (s) => idx(s, 'Knee'),
  primaryName: 'זווית ברך',
  live: (m, s) => ({ bad: m.aux.torso > 25 ? [idx(s, 'Hip'), idx(s, 'Shoulder')] : [] }),
  rules: [
    { id: 'shallow', label: 'עומק לא מלא', cue: 'רד עמוק יותר', joints: (s) => [idx(s, 'Knee')], check: (r) => !r.full },
    {
      id: 'lean',
      label: 'הגוף נוטה קדימה',
      cue: 'שמור על גב זקוף',
      joints: (s) => [idx(s, 'Hip'), idx(s, 'Shoulder')],
      check: (r) => sureOr(r, Math.max(...auxOf(r, 'torso')) > 25),
    },
    { id: 'fastDown', label: 'ירידה מהירה', cue: 'רד לאט יותר', joints: () => [], check: (r) => r.outMs < 500 },
  ],
  cannot: ['ברך שנכנסת פנימה (צריך צילום מלפנים)', 'איזו רגל מקדימה'],
  match: /מכרע|לאנג|lunge/i,
  exclude: /סמית|smith|מכונה|machine/i,
  sources: ['NSCA – Exercise Technique Manual, forward lunge', 'ACE – lunge: upright torso, back knee toward the floor, controlled descent'],
};

// dumbbell shoulder press (front view)
const press: ExerciseProfile = {
  id: 'shoulder_press',
  version: '1.0',
  he: 'לחיצת כתפיים במשקולות',
  en: 'Dumbbell shoulder press',
  icon: '🏋️',
  focus: 'טווח · סימטריה · גב',
  muscles: ['כתפיים', 'יד אחורית'],
  equipment: 'משקולות יד',
  group: 'כתפיים',
  plane: 'פרונטלי',
  view: 'front',
  sides: 'both',
  placeHint: 'הצב את הטלפון בגובה החזה, מולך, במרחק 2–2.5 מטר. הידיים למעלה צריכות להיכנס לתמונה.',
  required: () => [LM.lShoulder, LM.rShoulder, LM.lElbow, LM.rElbow, LM.lWrist, LM.rWrist, LM.lHip, LM.rHip],
  measure: (p) => {
    const elbL = angle(p[LM.lShoulder], p[LM.lElbow], p[LM.lWrist]);
    const elbR = angle(p[LM.rShoulder], p[LM.rElbow], p[LM.rWrist]);
    const hip = mid(p[LM.lHip], p[LM.rHip]);
    const sh = mid(p[LM.lShoulder], p[LM.rShoulder]);
    const up = (p[LM.lWrist].y < p[LM.lElbow].y ? 0.5 : 0) + (p[LM.rWrist].y < p[LM.rElbow].y ? 0.5 : 0);
    return { primary: (elbL + elbR) / 2, aux: { elbL, elbR, up, lean: signedLean(hip, sh), upright: fromVertical(hip, sh) } };
  },
  posture: (m) => (m.aux.upright > 30 ? 'עמוד או שב זקוף מול המצלמה' : m.aux.up < 1 ? 'הרם את המשקולות לגובה הכתפיים' : null),
  rep: { start: 95, target: 155, minRepMs: 700, outPhase: 'con' },
  primaryJoint: () => LM.rElbow,
  primaryName: 'זווית מרפק',
  rules: [
    { id: 'partial', label: 'לא יישרת ידיים למעלה', cue: 'דחוף עד יישור הידיים', joints: () => [LM.lElbow, LM.rElbow], check: (r) => !r.full },
    {
      id: 'asym',
      label: 'יד אחת מאחרת',
      cue: 'דחוף את שתי הידיים יחד',
      joints: () => [LM.lElbow, LM.rElbow],
      check: (r) => {
        const t = topSample(r);
        return t ? sureOr(r, Math.abs(t.aux.elbL - t.aux.elbR) > 20) : null;
      },
    },
    {
      id: 'arch',
      label: 'הגוף זז / גב מתקשת',
      cue: 'הדק בטן, בלי לקשת את הגב',
      joints: () => [LM.lHip, LM.rHip],
      check: (r) => sureOr(r, range(auxOf(r, 'lean')) > 8),
    },
    { id: 'fastDown', label: 'הורדה מהירה', cue: 'הורד לאט', joints: () => [], check: (r) => r.backMs < 600 },
  ],
  cannot: ['קשת בגב התחתון מהצד', 'מסלול המשקולות קדימה/אחורה'],
  match: /לחיצ.*כתפ|shoulder.?press|overhead.?press|military/i,
  exclude: /מכונה|machine|מוט|barbell|סמית|smith|ארנולד|arnold/i,
  sources: ['NSCA – Exercise Technique Manual, seated/standing dumbbell shoulder press'],
};

// one-arm / bent-over dumbbell row (side view)
const row: ExerciseProfile = {
  id: 'db_row',
  version: '1.0',
  he: 'חתירה במשקולת',
  en: 'Dumbbell row',
  icon: '🚣',
  focus: 'טווח · גב יציב · בלי תנופה',
  muscles: ['גב רחב', 'יד קדמית'],
  equipment: 'משקולת יד',
  group: 'גב',
  plane: 'סגיטלי',
  view: 'side',
  sides: 'best',
  placeHint: 'הצב את הטלפון בגובה המותניים, מהצד, במרחק 2 מטר. היד שחותרת – בצד הקרוב למצלמה.',
  words: ['משוך', 'שחרר'],
  required: (s) => [idx(s, 'Shoulder'), idx(s, 'Elbow'), idx(s, 'Wrist'), idx(s, 'Hip')],
  measure: (p, s) => {
    const sh = p[idx(s, 'Shoulder')];
    const el = p[idx(s, 'Elbow')];
    const wr = p[idx(s, 'Wrist')];
    const hip = p[idx(s, 'Hip')];
    return { primary: angle(sh, el, wr), aux: { torso: fromVertical(hip, sh), upper: angle(hip, sh, el) } };
  },
  posture: (m) => (m.aux.torso < 30 ? 'התכופף קדימה – הגב כמעט מקביל לרצפה' : null),
  rep: { start: 155, target: 95, minRepMs: 600, outPhase: 'con' },
  primaryJoint: (s) => idx(s, 'Elbow'),
  primaryName: 'זווית מרפק',
  rules: [
    { id: 'partial', label: 'משיכה קצרה', cue: 'משוך את המרפק עד הגוף', joints: (s) => [idx(s, 'Elbow')], check: (r) => !r.full },
    {
      id: 'torso',
      label: 'הגוף מתרומם בזמן המשיכה',
      cue: 'שמור על הגב יציב',
      joints: (s) => [idx(s, 'Hip'), idx(s, 'Shoulder')],
      check: (r) => sureOr(r, range(auxOf(r, 'torso')) > 12),
    },
    { id: 'fastDown', label: 'שחרור מהיר', cue: 'הורד את המשקולת לאט', joints: () => [], check: (r) => r.backMs < 600 },
  ],
  cannot: ['סיבוב הגו', 'כיווץ השכמות'],
  match: /חתיר|row/i,
  exclude: /כבל|cable|מכונה|machine|מוט|barbell|t.?bar|ישיב|seated/i,
  sources: ['NSCA – Exercise Technique Manual, one-arm dumbbell row'],
};

// pull-up / chin-up (front view)
const pullup: ExerciseProfile = {
  id: 'pullup',
  version: '1.0',
  he: 'מתח',
  en: 'Pull-up',
  icon: '🧗',
  focus: 'סנטר מעל המוט · בלי תנופה',
  muscles: ['גב רחב', 'יד קדמית'],
  equipment: 'מוט מתח',
  group: 'גב',
  plane: 'פרונטלי',
  view: 'front',
  sides: 'both',
  placeHint: 'הצב את הטלפון מולך, נמוך ונוטה למעלה, במרחק 2.5–3 מטר. המוט והידיים צריכים להיכנס לתמונה.',
  required: () => [LM.nose, LM.lShoulder, LM.rShoulder, LM.lElbow, LM.rElbow, LM.lWrist, LM.rWrist, LM.lHip, LM.rHip],
  measure: (p) => {
    const elbL = angle(p[LM.lShoulder], p[LM.lElbow], p[LM.lWrist]);
    const elbR = angle(p[LM.rShoulder], p[LM.rElbow], p[LM.rWrist]);
    const wy = (p[LM.lWrist].y + p[LM.rWrist].y) / 2;
    const shW = Math.max(1, Math.abs(p[LM.lShoulder].x - p[LM.rShoulder].x));
    const hip = mid(p[LM.lHip], p[LM.rHip]);
    const sh = mid(p[LM.lShoulder], p[LM.rShoulder]);
    return {
      primary: (elbL + elbR) / 2,
      aux: { chin: p[LM.nose].y < wy ? 1 : 0, hang: wy < sh.y ? 1 : 0, hipX: (hip.x - sh.x) / shW },
    };
  },
  posture: (m) => (m.aux.hang < 1 ? 'תפוס את המוט – הידיים מעל הראש' : null),
  rep: { start: 155, target: 80, minRepMs: 800, outPhase: 'con' },
  primaryJoint: () => LM.rElbow,
  primaryName: 'זווית מרפק',
  rules: [
    { id: 'partial', label: 'חזרה חלקית', cue: 'עלה עד הסוף', joints: () => [LM.lElbow, LM.rElbow], check: (r) => !r.full },
    {
      id: 'chin',
      label: 'הסנטר לא עבר את המוט',
      cue: 'סנטר מעל המוט',
      joints: () => [LM.nose],
      check: (r) => sureOr(r, Math.max(...auxOf(r, 'chin')) < 1),
    },
    {
      id: 'kip',
      label: 'תנופה של הרגליים',
      cue: 'בלי תנופה, עלה בשליטה',
      joints: () => [LM.lHip, LM.rHip],
      check: (r) => sureOr(r, range(auxOf(r, 'hipX')) > 0.35),
    },
    { id: 'fastDown', label: 'נפילה מהירה למטה', cue: 'רד לאט', joints: () => [], check: (r) => r.backMs < 500 },
  ],
  cannot: ['שכמות (כיווץ לאחור)', 'גובה החזה מול המוט'],
  match: /מתח|pull.?up|chin.?up/i,
  exclude: /פולי|pulldown|מכונה|machine|גומי|band|אוסטרלי|australian/i,
  sources: ['NSCA – Exercise Technique Manual, pull-up / chin-up'],
};

// dips (side view)
const dips: ExerciseProfile = {
  id: 'dips',
  version: '1.0',
  he: 'מקבילים (דיפס)',
  en: 'Dips',
  icon: '🤸‍♂️',
  focus: 'עומק · שליטה',
  muscles: ['יד אחורית', 'חזה', 'כתפיים'],
  equipment: 'מקבילים / ספסל',
  group: 'יד אחורית',
  plane: 'סגיטלי',
  view: 'side',
  sides: 'best',
  placeHint: 'הצב את הטלפון מהצד, בגובה החזה, במרחק 2.5 מטר. כל פלג הגוף העליון והידיים בתמונה.',
  required: (s) => [idx(s, 'Shoulder'), idx(s, 'Elbow'), idx(s, 'Wrist'), idx(s, 'Hip')],
  measure: (p, s) => {
    const sh = p[idx(s, 'Shoulder')];
    const el = p[idx(s, 'Elbow')];
    const wr = p[idx(s, 'Wrist')];
    const hip = p[idx(s, 'Hip')];
    return { primary: angle(sh, el, wr), aux: { support: wr.y > sh.y ? 1 : 0, torso: fromVertical(hip, sh) } };
  },
  posture: (m) => (m.aux.support < 1 ? 'תמוך את הגוף על הידיים' : null),
  rep: { start: 160, target: 95, minRepMs: 600, outPhase: 'ecc' },
  primaryJoint: (s) => idx(s, 'Elbow'),
  primaryName: 'זווית מרפק',
  rules: [
    { id: 'shallow', label: 'ירידה חלקית', cue: 'רד עד זווית ישרה במרפק', joints: (s) => [idx(s, 'Elbow')], check: (r) => !r.full },
    { id: 'fastDown', label: 'ירידה מהירה', cue: 'רד לאט יותר', joints: () => [], check: (r) => r.outMs < 500 },
    {
      id: 'tooDeep',
      label: 'ירידה עמוקה מדי (עומס על הכתף)',
      cue: 'אל תרד יותר מדי',
      joints: (s) => [idx(s, 'Shoulder')],
      check: (r) => sureOr(r, r.peak < 70),
    },
  ],
  cannot: ['רוחב המרפקים', 'כתפיים שעולות לאוזניים'],
  match: /מקביל|דיפ|dip/i,
  exclude: /מכונה|machine/i,
  sources: ['NSCA – Exercise Technique Manual, parallel bar dip', 'ACE – dips: lower to about 90° elbow flexion'],
};

// front raise (side view)
const frontRaise: ExerciseProfile = {
  id: 'front_raise',
  version: '1.0',
  he: 'הרמה קדמית במשקולות',
  en: 'Dumbbell front raise',
  icon: '🙋',
  focus: 'גובה · תנופה · מרפק',
  muscles: ['כתף קדמית'],
  equipment: 'משקולות יד',
  group: 'כתפיים',
  plane: 'סגיטלי',
  view: 'side',
  sides: 'best',
  placeHint: 'הצב את הטלפון בגובה החזה, מהצד, במרחק 2 מטר.',
  required: (s) => [idx(s, 'Shoulder'), idx(s, 'Elbow'), idx(s, 'Wrist'), idx(s, 'Hip')],
  measure: (p, s) => {
    const sh = p[idx(s, 'Shoulder')];
    const el = p[idx(s, 'Elbow')];
    const wr = p[idx(s, 'Wrist')];
    const hip = p[idx(s, 'Hip')];
    return {
      primary: angle(hip, sh, el),
      aux: { elb: angle(sh, el, wr), lean: signedLean(hip, sh), upright: fromVertical(hip, sh) },
    };
  },
  posture: (m) => (m.aux.upright > 30 ? 'עמוד זקוף, עם הצד למצלמה' : null),
  rep: { start: 25, target: 80, minRepMs: 700, outPhase: 'con' },
  primaryJoint: (s) => idx(s, 'Shoulder'),
  primaryName: 'גובה היד',
  rules: [
    { id: 'partial', label: 'לא הגיע לגובה הכתפיים', cue: 'הרם עד גובה הכתפיים', joints: (s) => [idx(s, 'Elbow')], check: (r) => !r.full },
    { id: 'tooHigh', label: 'הרמה גבוהה מדי', cue: 'עצור בגובה הכתפיים', joints: (s) => [idx(s, 'Shoulder')], check: (r) => sureOr(r, r.peak > 115) },
    { id: 'swing', label: 'תנופה של הגוף', cue: 'בלי תנופה', joints: (s) => [idx(s, 'Hip')], check: (r) => sureOr(r, range(auxOf(r, 'lean')) > 10) },
    { id: 'elbowBend', label: 'המרפק מתכופף', cue: 'שמור על יד כמעט ישרה', joints: (s) => [idx(s, 'Elbow')], check: (r) => sureOr(r, range(auxOf(r, 'elb')) > 30) },
    { id: 'fastDown', label: 'הורדה מהירה', cue: 'האט בהורדה', joints: () => [], check: (r) => r.backMs < 600 },
  ],
  cannot: ['סימטריה בין הידיים (מהצד רואים יד אחת)'],
  match: /הרמה.*קדמ|front.?raise/i,
  exclude: /כבל|cable|מוט|barbell|פלטה|plate/i,
  sources: ['NSCA – Exercise Technique Manual, front shoulder raise'],
};

// crunch (side view, lying)
const crunch: ExerciseProfile = {
  id: 'crunch',
  version: '1.0',
  he: 'כפיפות בטן',
  en: 'Crunch',
  icon: '🧘',
  focus: 'טווח · קצב · בלי משיכה',
  muscles: ['בטן'],
  equipment: 'משקל גוף',
  group: 'בטן',
  plane: 'סגיטלי',
  view: 'side',
  sides: 'best',
  placeHint: 'שכב על הגב עם ברכיים כפופות. הטלפון על הרצפה, מהצד, במרחק 2 מטר.',
  required: (s) => [idx(s, 'Shoulder'), idx(s, 'Hip'), idx(s, 'Knee')],
  measure: (p, s) => {
    const sh = p[idx(s, 'Shoulder')];
    const hip = p[idx(s, 'Hip')];
    const knee = p[idx(s, 'Knee')];
    return { primary: angle(sh, hip, knee), aux: { lying: fromVertical(hip, sh) } };
  },
  posture: (m) => (m.aux.lying < 40 ? 'שכב על הגב, ברכיים כפופות' : null),
  rep: { start: 130, target: 108, minRepMs: 500, outPhase: 'con' },
  primaryJoint: (s) => idx(s, 'Hip'),
  primaryName: 'זווית ירך–גו',
  rules: [
    { id: 'partial', label: 'הרמה קטנה מדי', cue: 'הרם את הכתפיים מהרצפה', joints: (s) => [idx(s, 'Shoulder')], check: (r) => !r.full },
    { id: 'fastDown', label: 'נפילה מהירה לרצפה', cue: 'רד לאט', joints: () => [], check: (r) => r.backMs < 450 },
  ],
  cannot: ['משיכה של הצוואר בידיים', 'נשימה'],
  match: /כפיפ.*בטן|בטן.*כפיפ|crunch|sit.?up/i,
  exclude: /מכונה|machine|כבל|cable|תלי|hanging/i,
  sources: ['ACE – crunch: lift the shoulder blades, slow return'],
};

// plank (side view, timed hold)
const plank: ExerciseProfile = {
  id: 'plank',
  kind: 'hold',
  version: '1.0',
  he: 'פלאנק',
  en: 'Plank',
  icon: '⏱',
  focus: 'גוף ישר · אגן · זמן',
  muscles: ['בטן', 'גב תחתון'],
  equipment: 'משקל גוף',
  group: 'בטן',
  plane: 'סגיטלי',
  view: 'side',
  sides: 'best',
  placeHint: 'הנח את הטלפון על הרצפה, מהצד, במרחק 2–3 מטר. כל הגוף בתמונה. השעון רץ רק כשאתה בתנוחה.',
  required: (s) => [idx(s, 'Shoulder'), idx(s, 'Elbow'), idx(s, 'Hip'), idx(s, 'Knee')],
  measure: (p, s) => {
    const sh = p[idx(s, 'Shoulder')];
    const hip = p[idx(s, 'Hip')];
    const ank = p[idx(s, 'Ankle')];
    const knee = p[idx(s, 'Knee')];
    const foot = vis(ank) ? ank : knee;
    return { primary: angle(sh, hip, foot), aux: { hipOff: offLine(sh, foot, hip), flat: fromVertical(foot, sh) } };
  },
  posture: (m) => (m.aux.flat < 55 ? 'קח תנוחת פלאנק – הגוף אופקי' : null),
  rep: { start: 180, target: 90, minRepMs: 1000, outPhase: 'ecc' },
  primaryJoint: (s) => idx(s, 'Hip'),
  primaryName: 'קו הגוף',
  holdChecks: [
    { id: 'sag', label: 'האגן שקע', cue: 'הרם קצת את האגן, הדק בטן', joints: (s) => [idx(s, 'Hip')], bad: (m) => m.aux.hipOff > 0.08 },
    { id: 'pike', label: 'האגן גבוה מדי', cue: 'הורד את האגן לקו אחד', joints: (s) => [idx(s, 'Hip')], bad: (m) => m.aux.hipOff < -0.1 },
  ],
  live: (m, s) => {
    const sag = m.aux.hipOff > 0.08;
    const pike = m.aux.hipOff < -0.1;
    return {
      bad: sag || pike ? [idx(s, 'Hip')] : [],
      label: { i: idx(s, 'Hip'), t: sag ? 'אגן שוקע' : pike ? 'אגן גבוה' : 'גוף ישר ✓', bad: sag || pike },
    };
  },
  rules: [],
  cannot: ['מיקום המרפקים מתחת לכתפיים', 'נשימה'],
  match: /פלאנק|plank/i,
  exclude: /צד|side/i,
  sources: ['ACE – plank: straight line from head to heels, braced core'],
};

export const PROFILES: ExerciseProfile[] = [pushup, curl, lateral, lunge, press, row, pullup, dips, frontRaise, crunch, plank];

/** Built-in profile, or a custom one (registered by custom.ts) – falls back to push-ups. */
const extra = new Map<string, ExerciseProfile>();
export function registerProfiles(list: ExerciseProfile[]) {
  for (const k of Array.from(extra.keys())) if (!list.some((p) => p.id === k)) extra.delete(k);
  for (const p of list) extra.set(p.id, p);
}
export function allProfiles(): ExerciseProfile[] {
  return [...PROFILES, ...extra.values()];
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
  return PROFILES.find((p) => p.id === id) ?? extra.get(id) ?? PROFILES[0];
}
