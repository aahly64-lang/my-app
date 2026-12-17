// Exercise catalogue (1.46.0): ~230 exercises built from a small set of movement engines.
// Each engine measures one movement (an elbow angle from the side, the arms' height from the front, a timed
// hold …); an exercise = an engine + its own name, camera angle, range, posture and hints.
// The 11 hand-written profiles of base.ts come first and keep their ids (old sets and calibrations stay valid).
// basic: true = counting, range and tempo only (no exercise-specific technique hints) – said honestly in the UI.

import {
  BASE_PROFILES,
  ExerciseProfile,
  FormRule,
  HoldCheck,
  Measure,
  RepData,
  auxOf,
  crunch,
  curl,
  dips,
  frontRaise,
  lateral,
  lunge,
  plank,
  press,
  pullup,
  pushup,
  range,
  row,
  sureOr,
  topSample,
  vis,
} from './base';
import { angle, dist, fromVertical, mid, offLine, signedLean } from './geometry';
import { LM, Pt, Side, idx } from './types';

/** muscle groups, in the order of the list */
export const COACH_GROUPS = ['חזה', 'גב', 'כתפיים', 'יד קדמית', 'יד אחורית', 'רגליים', 'ישבן', 'בטן', 'כל הגוף', 'גמישות', 'שיקום'] as const;
export const MY_GROUP = '⭐ משלי';
const GROUP_ICON: Record<string, string> = {
  חזה: '🤸',
  גב: '🚣',
  כתפיים: '🏋️',
  'יד קדמית': '💪',
  'יד אחורית': '💪',
  רגליים: '🦵',
  ישבן: '🍑',
  בטן: '🧘',
  'כל הגוף': '🔥',
  גמישות: '🤸',
  שיקום: '🩹',
};

/** the journal ("התרגילים שלי") has fewer groups */
export function journalGroup(g: string): string {
  if (g === 'יד קדמית' || g === 'יד אחורית') return 'ידיים';
  if (g === 'ישבן') return 'רגליים';
  if (g === 'כל הגוף') return 'אירובי';
  return g;
}

type Pose = 'stand' | 'sit' | 'lie' | 'prone' | 'bent' | 'hang' | 'plank' | 'fours' | 'any';
type Joint = 'Shoulder' | 'Elbow' | 'Wrist' | 'Hip' | 'Knee' | 'Ankle' | 'Foot' | 'Index';
const jx = (s: Side, j: Joint): number =>
  j === 'Foot' ? (s === 'L' ? LM.lFoot : LM.rFoot) : j === 'Index' ? (s === 'L' ? LM.lIndex : LM.rIndex) : idx(s, j);

const TRIPLES = {
  elbow: ['Shoulder', 'Elbow', 'Wrist'],
  knee: ['Hip', 'Knee', 'Ankle'],
  hip: ['Shoulder', 'Hip', 'Knee'],
  hipLeg: ['Shoulder', 'Hip', 'Ankle'],
  shoulder: ['Hip', 'Shoulder', 'Elbow'],
  ankle: ['Knee', 'Ankle', 'Foot'],
  wrist: ['Elbow', 'Wrist', 'Index'],
} as const;
type SideJoint = keyof typeof TRIPLES | 'torso' | 'thigh';
const JOINT_NAME: Record<SideJoint, string> = {
  elbow: 'זווית מרפק',
  knee: 'זווית ברך',
  hip: 'זווית ירך',
  hipLeg: 'זווית ירך',
  shoulder: 'זווית כתף',
  ankle: 'זווית קרסול',
  wrist: 'זווית שורש כף היד',
  torso: 'שיפוע הגוף',
  thigh: 'זווית הירך',
};

const POSE_MSG: Record<Pose, string> = {
  stand: 'עמוד זקוף, עם הצד למצלמה',
  sit: 'שב זקוף',
  lie: 'שכב על הגב',
  prone: 'שכב על הבטן',
  bent: 'התכופף קדימה – הגב כמעט מקביל לרצפה',
  hang: 'תפוס את המוט – הידיים מעל הראש',
  plank: 'קח תנוחת שכיבת סמיכה – הגוף כמעט אופקי',
  fours: 'עמוד על ארבע – ידיים וברכיים על הרצפה',
  any: '',
};
function postureOf(pose: Pose, front: boolean): (m: Measure) => string | null {
  const msg = front && (pose === 'stand' || pose === 'sit') ? (pose === 'sit' ? 'שב זקוף מול המצלמה' : 'עמוד זקוף מול המצלמה') : POSE_MSG[pose];
  switch (pose) {
    case 'stand':
    case 'sit':
      return (m) => (m.aux.torso > 35 ? msg : null);
    case 'lie':
    case 'prone':
    case 'fours':
      return (m) => (m.aux.torso < 50 ? msg : null);
    case 'plank':
      return (m) => (m.aux.torso < 45 ? msg : null);
    case 'bent':
      return (m) => (m.aux.torso < 30 ? msg : null);
    case 'hang':
      return (m) => (m.aux.up < 1 ? msg : null);
    default:
      return () => null;
  }
}

function hintFor(view: 'side' | 'front', pose: Pose): string {
  if (view === 'front') {
    if (pose === 'hang') return 'הצב את הטלפון מולך, נמוך ונוטה למעלה, במרחק 2.5–3 מטר. המוט והידיים צריכים להיכנס לתמונה.';
    if (pose === 'lie' || pose === 'prone' || pose === 'plank' || pose === 'fours') return 'הנח את הטלפון על הרצפה מולך, במרחק 2–3 מטר. שתי הידיים והרגליים צריכות להיראות.';
    if (pose === 'sit') return 'הצב את הטלפון מולך, בגובה החזה, במרחק 2 מטר.';
    return 'הצב את הטלפון בגובה החזה, מולך, במרחק 2–2.5 מטר. כל הגוף צריך להיראות.';
  }
  if (pose === 'lie' || pose === 'prone' || pose === 'plank' || pose === 'fours') return 'הנח את הטלפון על הרצפה, מהצד, במרחק 2–3 מטר. כל הגוף צריך להיכנס לתמונה.';
  if (pose === 'hang') return 'הצב את הטלפון מהצד, נמוך ונוטה למעלה, במרחק 2.5–3 מטר. המוט וכל הגוף בתמונה.';
  if (pose === 'sit') return 'הצב את הטלפון מהצד, בגובה המותניים, במרחק 2 מטר.';
  return 'הצב את הטלפון מהצד, בגובה המותניים, במרחק 2–2.5 מטר. הצד הקרוב למצלמה נמדד.';
}

const BASIC_NOTE = 'הערות טכניקה מפורטות – בתרגיל הזה יש ספירה, טווח וקצב';

interface O {
  m: RegExp; // finds it in the plan / videos
  x?: RegExp | null; // …but not these names
  icon?: string;
  eq?: string;
  mus?: string[];
  pose?: Pose;
  hint?: string;
  basic?: boolean;
  start?: number;
  target?: number;
  out?: 'ecc' | 'con';
  min?: number;
  extra?: string[];
  focus?: string;
  cannot?: string[];
  words?: [string, string];
  cue?: string; // "range not full" cue
  fast?: false; // no tempo rule (cardio)
}

// ---------------------------------------------------------------- rules shared by the engines

const SIDE_RULES: Record<string, { word: string; rule: FormRule }> = {
  swing: {
    word: 'תנופה',
    rule: { id: 'swing', label: 'תנופה של הגוף', cue: 'בלי תנופה', joints: (s) => [idx(s, 'Hip'), idx(s, 'Shoulder')], check: (r) => sureOr(r, range(auxOf(r, 'lean')) > 10) },
  },
  elbowDrift: {
    word: 'מרפק צמוד',
    rule: { id: 'elbow', label: 'המרפק זז', cue: 'הצמד את המרפק לגוף', joints: (s) => [idx(s, 'Elbow'), idx(s, 'Shoulder')], check: (r) => sureOr(r, range(auxOf(r, 'upper')) > 25) },
  },
  upperMove: {
    word: 'זרוע יציבה',
    rule: { id: 'upperMove', label: 'הזרוע העליונה זזה', cue: 'השאר את הזרוע העליונה במקום', joints: (s) => [idx(s, 'Elbow'), idx(s, 'Shoulder')], check: (r) => sureOr(r, range(auxOf(r, 'upperV')) > 22) },
  },
  torsoMove: {
    word: 'גוף יציב',
    rule: { id: 'torso', label: 'הגוף זז בזמן התנועה', cue: 'שמור על הגוף יציב', joints: (s) => [idx(s, 'Hip'), idx(s, 'Shoulder')], check: (r) => sureOr(r, range(auxOf(r, 'torso')) > 14) },
  },
  hipLine: {
    word: 'אגן',
    rule: { id: 'sag', label: 'האגן שקע', cue: 'הדק את הבטן, האגן שוקע', joints: (s) => [idx(s, 'Hip')], check: (r) => sureOr(r, Math.max(...auxOf(r, 'hipOff')) > 0.1) },
  },
  kneeLock: {
    word: 'ברכיים',
    rule: { id: 'knees', label: 'הברכיים התכופפו מדי', cue: 'השאר ברכיים כמעט ישרות', joints: (s) => [idx(s, 'Knee')], check: (r) => sureOr(r, Math.min(...auxOf(r, 'knee')) < 135) },
  },
  leanFwd: {
    word: 'גב זקוף',
    rule: { id: 'lean', label: 'הגוף נוטה קדימה', cue: 'שמור על גב זקוף', joints: (s) => [idx(s, 'Hip'), idx(s, 'Shoulder')], check: (r) => sureOr(r, Math.max(...auxOf(r, 'torso')) > 25) },
  },
  elbowBend: {
    word: 'יד ישרה',
    rule: { id: 'elbowBend', label: 'המרפק מתכופף', cue: 'שמור על יד כמעט ישרה', joints: (s) => [idx(s, 'Elbow')], check: (r) => sureOr(r, range(auxOf(r, 'elb')) > 30) },
  },
  kip: {
    word: 'בלי תנופה',
    rule: { id: 'kip', label: 'תנופה של הגוף', cue: 'בלי תנופה, בשליטה', joints: (s) => [idx(s, 'Hip')], check: (r) => sureOr(r, range(auxOf(r, 'lean')) > 18) },
  },
};

const FRONT_RULES: Record<string, { word: string; rule: FormRule }> = {
  asym: {
    word: 'סימטריה',
    rule: {
      id: 'asym',
      label: 'צד אחד מאחר',
      cue: 'שני הצדדים יחד',
      joints: () => [LM.lElbow, LM.rElbow],
      check: (r) => {
        const t = topSample(r);
        return t && Number.isFinite(t.aux.L) ? sureOr(r, Math.abs(t.aux.L - t.aux.R) > 18) : null;
      },
    },
  },
  swing: {
    word: 'תנופה',
    rule: { id: 'swing', label: 'תנופה של הגוף', cue: 'בלי תנופה', joints: () => [LM.lHip, LM.rHip], check: (r) => sureOr(r, range(auxOf(r, 'lean')) > 8) },
  },
};

function baseRules(o: O, pj: (s: Side) => number): FormRule[] {
  const ecc = (o.out ?? 'con') === 'ecc';
  const rules: FormRule[] = [
    {
      id: ecc ? 'shallow' : 'partial',
      label: ecc ? 'עומק לא מלא' : 'טווח לא מלא',
      cue: o.cue ?? (ecc ? 'רד עמוק יותר' : 'טווח מלא, עד הסוף'),
      joints: (s) => [pj(s)],
      check: (r: RepData) => !r.full,
    },
  ];
  if (o.fast !== false)
    rules.push(
      ecc
        ? { id: 'fastDown', label: 'ירידה מהירה מדי', cue: 'רד לאט יותר', joints: () => [], check: (r) => r.outMs < 450 }
        : { id: 'fastDown', label: 'חזרה מהירה מדי', cue: 'חזור לאט, בשליטה', joints: () => [], check: (r) => r.backMs < 500 },
    );
  return rules;
}

function focusOf(o: O, lib: Record<string, { word: string }>): string {
  if (o.focus) return o.focus;
  if (o.basic) return 'ספירה · טווח · קצב';
  return ['טווח', ...(o.extra ?? []).map((k) => lib[k]?.word).filter(Boolean), 'קצב'].join(' · ');
}

function common(id: string, he: string, en: string, g: string, o: O, view: 'side' | 'front') {
  const pose = o.pose ?? 'stand';
  return {
    id,
    he,
    en,
    group: g,
    icon: o.icon ?? GROUP_ICON[g] ?? '🎯',
    version: '1.0',
    basic: o.basic || undefined,
    muscles: o.mus ?? [g],
    equipment: o.eq ?? '',
    plane: view === 'side' ? 'סגיטלי' : 'פרונטלי',
    view,
    placeHint: o.hint ?? hintFor(view, pose),
    posture: postureOf(pose, view === 'front'),
    words: o.words,
    cannot: o.basic ? [BASIC_NOTE, ...(o.cannot ?? [])] : o.cannot ?? [],
    match: o.m,
    exclude: o.x ?? undefined,
    sources: o.basic ? [] : ['NSCA – Exercise Technique Manual for Resistance Training', 'ACE Exercise Library'],
  };
}

// ---------------------------------------------------------------- engine 1: one angle, side view

function sideAux(p: Pt[], s: Side): Record<string, number> {
  const sh = p[idx(s, 'Shoulder')];
  const el = p[idx(s, 'Elbow')];
  const wr = p[idx(s, 'Wrist')];
  const hip = p[idx(s, 'Hip')];
  const knee = p[idx(s, 'Knee')];
  const ank = p[idx(s, 'Ankle')];
  const foot = vis(ank) ? ank : knee;
  return {
    torso: fromVertical(hip, sh),
    lean: signedLean(hip, sh),
    upper: angle(hip, sh, el),
    upperV: fromVertical(sh, el),
    hipOff: offLine(sh, foot, hip),
    up: wr.y < sh.y ? 1 : 0,
    knee: angle(hip, knee, ank),
    elb: angle(sh, el, wr),
  };
}

function sidePrimary(joint: SideJoint, p: Pt[], s: Side): number {
  if (joint === 'torso') return fromVertical(p[idx(s, 'Hip')], p[idx(s, 'Shoulder')]);
  if (joint === 'thigh') return fromVertical(p[idx(s, 'Hip')], p[idx(s, 'Knee')]);
  const [a, b, c] = TRIPLES[joint];
  return angle(p[jx(s, a as Joint)], p[jx(s, b as Joint)], p[jx(s, c as Joint)]);
}
const sidePoints = (joint: SideJoint, s: Side): number[] => {
  const own = joint === 'torso' ? ['Shoulder', 'Hip'] : joint === 'thigh' ? ['Hip', 'Knee'] : [...TRIPLES[joint]];
  return Array.from(new Set([...own, 'Shoulder', 'Hip'].map((j) => jx(s, j as Joint))));
};

function S(id: string, he: string, en: string, g: string, joint: SideJoint, o: O): ExerciseProfile {
  const center: Joint = joint === 'torso' || joint === 'thigh' ? 'Hip' : (TRIPLES[joint][1] as Joint);
  const pj = (s: Side) => jx(s, center);
  const pts = (s: Side): number[] => {
    const own = joint === 'torso' ? ['Shoulder', 'Hip'] : joint === 'thigh' ? ['Hip', 'Knee'] : [...TRIPLES[joint]];
    return Array.from(new Set([...own, 'Shoulder', 'Hip'].map((j) => jx(s, j as Joint))));
  };
  const primary = (p: Pt[], s: Side) => sidePrimary(joint, p, s);
  const extra = o.basic ? [] : (o.extra ?? []).map((k) => SIDE_RULES[k].rule);
  return {
    ...common(id, he, en, g, o, 'side'),
    focus: focusOf(o, SIDE_RULES),
    sides: 'best',
    required: pts,
    measure: (p, s) => {
      const v = primary(p, s);
      return Number.isFinite(v) ? { primary: v, aux: sideAux(p, s) } : null;
    },
    rep: { start: o.start ?? 160, target: o.target ?? 90, minRepMs: o.min ?? 600, outPhase: o.out ?? 'con' },
    primaryJoint: pj,
    primaryName: JOINT_NAME[joint],
    rules: [...baseRules(o, pj), ...extra],
  };
}

// ---------------------------------------------------------------- engine 2: both sides, front view

type FrontKind = 'elbows' | 'abduct' | 'abductMax' | 'knees' | 'legSpread' | 'kneeSpread' | 'wrists' | 'shrug' | 'lean' | 'twist' | 'extRot';
const FRONT_NAME: Record<FrontKind, string> = {
  elbows: 'זווית מרפקים',
  abduct: 'גובה הידיים',
  abductMax: 'גובה היד',
  knees: 'זווית ברך',
  legSpread: 'פתיחת רגליים',
  kneeSpread: 'פתיחת ברכיים',
  wrists: 'מרחק בין הידיים',
  shrug: 'גובה הכתפיים',
  lean: 'הטיית הגוף לצד',
  twist: 'סיבוב הידיים',
  extRot: 'פתיחת האמה',
};
const ARMS = [LM.lShoulder, LM.rShoulder, LM.lElbow, LM.rElbow, LM.lWrist, LM.rWrist, LM.lHip, LM.rHip];
const LEGS = [LM.lShoulder, LM.rShoulder, LM.lHip, LM.rHip, LM.lKnee, LM.rKnee, LM.lAnkle, LM.rAnkle];
const FRONT_REQ: Record<FrontKind, number[]> = {
  elbows: ARMS,
  abduct: ARMS,
  abductMax: ARMS,
  wrists: ARMS,
  knees: LEGS,
  legSpread: LEGS,
  kneeSpread: [LM.lShoulder, LM.rShoulder, LM.lHip, LM.rHip, LM.lKnee, LM.rKnee],
  shrug: [LM.lShoulder, LM.rShoulder, LM.lEar, LM.rEar, LM.lHip, LM.rHip],
  lean: [LM.lShoulder, LM.rShoulder, LM.lHip, LM.rHip],
  twist: ARMS,
  extRot: ARMS,
};
const FRONT_PJ: Record<FrontKind, number> = {
  elbows: LM.rElbow,
  abduct: LM.rShoulder,
  abductMax: LM.rShoulder,
  wrists: LM.rWrist,
  knees: LM.rKnee,
  legSpread: LM.rHip,
  kneeSpread: LM.rHip,
  shrug: LM.rShoulder,
  lean: LM.rShoulder,
  twist: LM.rWrist,
  extRot: LM.rWrist,
};

function frontMeasure(kind: FrontKind, p: Pt[]): Measure | null {
  const hip = mid(p[LM.lHip], p[LM.rHip]);
  const sh = mid(p[LM.lShoulder], p[LM.rShoulder]);
  const shW = Math.max(1, Math.abs(p[LM.lShoulder].x - p[LM.rShoulder].x));
  const aux: Record<string, number> = {
    lean: signedLean(hip, sh),
    torso: fromVertical(hip, sh),
    up: (p[LM.lWrist].y < p[LM.lShoulder].y ? 0.5 : 0) + (p[LM.rWrist].y < p[LM.rShoulder].y ? 0.5 : 0),
  };
  let v: number;
  switch (kind) {
    case 'elbows':
    case 'abduct':
    case 'abductMax': {
      const L = kind === 'elbows' ? angle(p[LM.lShoulder], p[LM.lElbow], p[LM.lWrist]) : angle(p[LM.lHip], p[LM.lShoulder], p[LM.lElbow]);
      const R = kind === 'elbows' ? angle(p[LM.rShoulder], p[LM.rElbow], p[LM.rWrist]) : angle(p[LM.rHip], p[LM.rShoulder], p[LM.rElbow]);
      aux.L = L;
      aux.R = R;
      v = kind === 'abductMax' ? Math.max(L, R) : (L + R) / 2;
      break;
    }
    case 'knees':
      v = Math.min(angle(p[LM.lHip], p[LM.lKnee], p[LM.lAnkle]), angle(p[LM.rHip], p[LM.rKnee], p[LM.rAnkle]));
      break;
    case 'legSpread':
      v = angle(p[LM.lAnkle], hip, p[LM.rAnkle]);
      break;
    case 'kneeSpread':
      v = angle(p[LM.lKnee], hip, p[LM.rKnee]);
      break;
    case 'wrists':
      v = (dist(p[LM.lWrist], p[LM.rWrist]) / shW) * 100;
      break;
    case 'shrug':
      v = ((sh.y - (p[LM.lEar].y + p[LM.rEar].y) / 2) / shW) * 100;
      break;
    case 'lean': // side bend (1.48.0): how far the body tilts to either side
      v = Math.abs(aux.lean);
      break;
    case 'twist': // russian twist: the hands' distance from the middle of the body
      v = (Math.abs((p[LM.lWrist].x + p[LM.rWrist].x) / 2 - hip.x) / shW) * 100;
      break;
    case 'extRot': // band rotation: the hand's sideways distance from the elbow
      v = (Math.max(Math.abs(p[LM.lWrist].x - p[LM.lElbow].x), Math.abs(p[LM.rWrist].x - p[LM.rElbow].x)) / shW) * 100;
      break;
  }
  return Number.isFinite(v) ? { primary: v, aux } : null;
}

function F(id: string, he: string, en: string, g: string, kind: FrontKind, o: O): ExerciseProfile {
  const pj = () => FRONT_PJ[kind];
  const extra = o.basic ? [] : (o.extra ?? []).map((k) => FRONT_RULES[k].rule);
  return {
    ...common(id, he, en, g, o, 'front'),
    focus: focusOf(o, FRONT_RULES),
    sides: 'both',
    required: () => FRONT_REQ[kind],
    measure: (p) => frontMeasure(kind, p),
    rep: { start: o.start ?? 30, target: o.target ?? 80, minRepMs: o.min ?? 600, outPhase: o.out ?? 'con' },
    primaryJoint: pj,
    primaryName: FRONT_NAME[kind],
    rules: [...baseRules(o, pj), ...extra],
  };
}

// ---------------------------------------------------------------- engine 3: timed holds

type HoldKind = 'line' | 'kneeLine' | 'wallSit' | 'hollow' | 'boat' | 'lsit' | 'hang' | 'armHang' | 'bridge' | 'superman';

function holdMeasure(kind: HoldKind, p: Pt[], s: Side): Measure | null {
  const sh = p[idx(s, 'Shoulder')];
  const hip = p[idx(s, 'Hip')];
  const knee = p[idx(s, 'Knee')];
  const ank = p[idx(s, 'Ankle')];
  const foot = kind === 'kneeLine' || !vis(ank) ? knee : ank;
  const len = Math.max(1, dist(sh, hip));
  const aux: Record<string, number> = {
    hipOff: offLine(sh, foot, hip),
    flat: fromVertical(foot, sh),
    torso: fromVertical(hip, sh),
    knee: angle(hip, knee, ank),
    hipA: angle(sh, hip, knee),
    legA: angle(sh, hip, ank),
    lift: (hip.y - ank.y) / len,
    up: (p[LM.lWrist].y < p[LM.lShoulder].y ? 0.5 : 0) + (p[LM.rWrist].y < p[LM.rShoulder].y ? 0.5 : 0),
    elbows: (angle(p[LM.lShoulder], p[LM.lElbow], p[LM.lWrist]) + angle(p[LM.rShoulder], p[LM.rElbow], p[LM.rWrist])) / 2,
  };
  const primary = kind === 'wallSit' ? aux.knee : kind === 'armHang' ? aux.elbows : kind === 'line' || kind === 'kneeLine' ? angle(sh, hip, foot) : aux.hipA;
  return Number.isFinite(primary) ? { primary, aux } : null;
}

const LINE_CHECKS: HoldCheck[] = [
  { id: 'sag', label: 'האגן שקע', cue: 'הרם קצת את האגן, הדק בטן', joints: (s) => [idx(s, 'Hip')], bad: (m) => m.aux.hipOff > 0.08 },
  { id: 'pike', label: 'האגן גבוה מדי', cue: 'הורד את האגן לקו אחד', joints: (s) => [idx(s, 'Hip')], bad: (m) => m.aux.hipOff < -0.1 },
];

const HOLD: Record<HoldKind, { posture: (m: Measure) => string | null; checks: HoldCheck[]; req: (s: Side) => number[]; name: string }> = {
  line: { posture: (m) => (m.aux.flat < 55 ? 'קח את התנוחה – הגוף אופקי' : null), checks: LINE_CHECKS, req: (s) => [idx(s, 'Shoulder'), idx(s, 'Hip'), idx(s, 'Knee')], name: 'קו הגוף' },
  kneeLine: { posture: (m) => (m.aux.flat < 45 ? 'קח את התנוחה – ברכיים על הרצפה, גוף ישר' : null), checks: LINE_CHECKS, req: (s) => [idx(s, 'Shoulder'), idx(s, 'Hip'), idx(s, 'Knee')], name: 'קו הגוף' },
  wallSit: {
    posture: (m) => (m.aux.torso > 30 ? 'גב צמוד לקיר, זקוף' : m.aux.knee > 140 ? 'רד לישיבה – ברכיים כפופות' : null),
    checks: [{ id: 'high', label: 'ישיבה גבוהה', cue: 'רד נמוך יותר – ירכיים מקבילות לרצפה', joints: (s) => [idx(s, 'Knee')], bad: (m) => m.aux.knee > 112 }],
    req: (s) => [idx(s, 'Shoulder'), idx(s, 'Hip'), idx(s, 'Knee'), idx(s, 'Ankle')],
    name: 'זווית ברך',
  },
  hollow: {
    posture: (m) => (m.aux.torso < 50 ? 'שכב על הגב' : null),
    checks: [{ id: 'legsDown', label: 'הרגליים על הרצפה', cue: 'הרם את הרגליים מעט מהרצפה', joints: (s) => [idx(s, 'Ankle')], bad: (m) => m.aux.lift < 0.08 }],
    req: (s) => [idx(s, 'Shoulder'), idx(s, 'Hip'), idx(s, 'Ankle')],
    name: 'זווית ירך',
  },
  boat: {
    posture: (m) => (m.aux.hipA > 125 || m.aux.hipA < 40 ? 'שב על הישבן – גוף ורגליים באוויר, בצורת V' : null),
    checks: [{ id: 'legsDown', label: 'הרגליים ירדו', cue: 'הרם את הרגליים', joints: (s) => [idx(s, 'Ankle')], bad: (m) => m.aux.lift < 0.05 }],
    req: (s) => [idx(s, 'Shoulder'), idx(s, 'Hip'), idx(s, 'Knee'), idx(s, 'Ankle')],
    name: 'זווית ירך',
  },
  lsit: {
    posture: (m) => (m.aux.hipA > 135 || m.aux.hipA < 55 ? 'שב באוויר על הידיים – רגליים קדימה' : null),
    checks: [{ id: 'legsDown', label: 'הרגליים ירדו', cue: 'הרם את הרגליים', joints: (s) => [idx(s, 'Ankle')], bad: (m) => m.aux.lift < -0.15 }],
    req: (s) => [idx(s, 'Shoulder'), idx(s, 'Hip'), idx(s, 'Knee'), idx(s, 'Ankle'), idx(s, 'Wrist')],
    name: 'זווית ירך',
  },
  hang: {
    posture: (m) => (m.aux.up < 1 ? 'תפוס את המוט – הידיים מעל הראש' : null),
    checks: [],
    req: () => [LM.lShoulder, LM.rShoulder, LM.lElbow, LM.rElbow, LM.lWrist, LM.rWrist, LM.lHip, LM.rHip],
    name: 'זווית ירך',
  },
  armHang: {
    posture: (m) => (m.aux.up < 1 ? 'תפוס את המוט – הידיים מעל הראש' : m.aux.elbows > 120 ? 'משוך את עצמך למעלה ותחזיק' : null),
    checks: [{ id: 'low', label: 'ירדת מהמוט', cue: 'סנטר מעל המוט', joints: () => [LM.lElbow, LM.rElbow], bad: (m) => m.aux.elbows > 95 }],
    req: () => [LM.lShoulder, LM.rShoulder, LM.lElbow, LM.rElbow, LM.lWrist, LM.rWrist, LM.lHip, LM.rHip],
    name: 'זווית מרפקים',
  },
  bridge: {
    posture: (m) => (m.aux.torso < 40 ? 'שכב על הגב, ברכיים כפופות' : null),
    checks: [{ id: 'drop', label: 'האגן ירד', cue: 'דחוף את האגן למעלה', joints: (s) => [idx(s, 'Hip')], bad: (m) => m.aux.hipA < 150 }],
    req: (s) => [idx(s, 'Shoulder'), idx(s, 'Hip'), idx(s, 'Knee')],
    name: 'זווית ירך',
  },
  superman: {
    posture: (m) => (m.aux.torso < 55 ? 'שכב על הבטן' : null),
    checks: [{ id: 'legsDown', label: 'הרגליים ירדו', cue: 'הרם ידיים ורגליים מהרצפה', joints: (s) => [idx(s, 'Ankle')], bad: (m) => m.aux.lift < 0.04 }],
    req: (s) => [idx(s, 'Shoulder'), idx(s, 'Hip'), idx(s, 'Ankle')],
    name: 'זווית ירך',
  },
};

function H(id: string, he: string, en: string, g: string, kind: HoldKind, o: O & { view?: 'side' | 'front' }): ExerciseProfile {
  const view = o.view ?? (kind === 'hang' || kind === 'armHang' ? 'front' : 'side');
  const h = HOLD[kind];
  const checks = o.basic ? [] : h.checks;
  return {
    ...common(id, he, en, g, { ...o, pose: o.pose ?? 'any' }, view),
    kind: 'hold',
    icon: o.icon ?? '⏱',
    focus: o.focus ?? (checks.length ? `${checks.map((c) => c.label.replace(/^ה/, '')).join(' · ')} · זמן` : 'זמן בתנוחה'),
    sides: view === 'front' && (kind === 'hang' || kind === 'armHang') ? 'both' : 'best',
    placeHint: o.hint ?? hintFor(view, kind === 'hang' || kind === 'armHang' ? 'hang' : kind === 'wallSit' || kind === 'boat' || kind === 'lsit' ? 'sit' : 'lie'),
    required: h.req,
    measure: (p, s) => holdMeasure(kind, p, s),
    posture: h.posture,
    rep: { start: 180, target: 90, minRepMs: 1000, outPhase: 'ecc' },
    primaryJoint: (s) => (view === 'front' ? LM.rShoulder : idx(s, kind === 'wallSit' ? 'Knee' : 'Hip')),
    primaryName: h.name,
    holdChecks: checks,
    live: (m, s) => {
      const bad = checks.find((c) => c.bad(m));
      return { bad: bad ? bad.joints(s) : [] };
    },
    rules: [],
  };
}

// ---------------------------------------------------------------- engine 4: a variation of a hand-written profile

type LikeOpts = Partial<ExerciseProfile> & { m: RegExp; x?: RegExp | null; basic?: boolean; g?: string; hint?: string; note?: string };
function L(base: ExerciseProfile, id: string, he: string, en: string, o: LikeOpts): ExerciseProfile {
  const { m, x, basic, g, hint, note, ...rest } = o;
  const keep = new Set(['partial', 'shallow', 'fastDown']);
  return {
    ...base,
    ...rest,
    id,
    he,
    en,
    group: g ?? base.group,
    basic: basic || undefined,
    placeHint: hint ?? rest.placeHint ?? base.placeHint,
    focus: basic ? 'ספירה · טווח · קצב' : rest.focus ?? base.focus,
    rules: basic ? (rest.rules ?? base.rules).filter((r) => keep.has(r.id)) : rest.rules ?? base.rules,
    live: basic ? undefined : rest.live ?? base.live,
    cannot: basic ? [BASIC_NOTE, ...(note ? [note] : [])] : [...(rest.cannot ?? base.cannot), ...(note ? [note] : [])],
    match: m,
    exclude: x ?? undefined,
  };
}

// knee push-ups / knee plank: the body line ends at the knees
const kneeLine = (p: Pt[], s: Side): Measure => {
  const sh = p[idx(s, 'Shoulder')];
  const el = p[idx(s, 'Elbow')];
  const wr = p[idx(s, 'Wrist')];
  const hip = p[idx(s, 'Hip')];
  const knee = p[idx(s, 'Knee')];
  return { primary: angle(sh, el, wr), aux: { hipOff: offLine(sh, knee, hip), body: angle(sh, hip, knee), flat: fromVertical(knee, sh) } };
};

const ALT = 'סופר את היד/הרגל הקרובה למצלמה';

// ================================================================= the catalogue

const D = 'משקולות יד';
const BB = 'מוט';
const CB = 'כבל';
const BD = 'גומייה';
const MC = 'מכונה';
const BW = 'משקל גוף';

const CHEST: ExerciseProfile[] = [
  L(pushup, 'pushup_wide', 'שכיבות סמיכה רחבות', 'Wide push-up', { m: /שכיב.*סמיכ.*רחב|wide.*push.?up/i }),
  L(pushup, 'pushup_knee', 'שכיבות סמיכה על הברכיים', 'Knee push-up', {
    m: /שכיב.*סמיכ.*ברכי|knee.*push.?up|push.?up.*knee/i,
    measure: kneeLine,
    required: (s) => [idx(s, 'Shoulder'), idx(s, 'Elbow'), idx(s, 'Wrist'), idx(s, 'Hip'), idx(s, 'Knee')],
  }),
  L(pushup, 'pushup_incline', 'שכיבות סמיכה – ידיים על ספסל', 'Incline push-up', {
    m: /שכיב.*סמיכ.*(שיפוע חיובי|ידיים על|ספסל)|incline.*push.?up/i,
    x: /רגליים על|שלילי|decline/i,
    posture: (m) => (m.aux.flat < 25 ? 'ידיים על ספסל, הגוף ישר ונוטה' : null),
  }),
  L(pushup, 'pushup_decline', 'שכיבות סמיכה – רגליים מוגבהות', 'Decline push-up', { m: /שכיב.*סמיכ.*(שיפוע שלילי|רגליים על|רגליים מוגבהות)|decline.*push.?up/i }),
  L(pushup, 'pushup_wall', 'שכיבות סמיכה על הקיר', 'Wall push-up', {
    m: /שכיב.*סמיכ.*קיר|wall.*push.?up/i,
    posture: () => null,
    hint: 'עמוד מול קיר, ידיים על הקיר. הטלפון מהצד, בגובה החזה, במרחק 2 מטר.',
  }),
  L(pushup, 'pushup_pause', 'שכיבות סמיכה עם עצירה למטה', 'Pause push-up', { m: /שכיב.*סמיכ.*(עציר|השהי)|pause.*push.?up/i }),
  L(pushup, 'pushup_tempo', 'שכיבות סמיכה איטיות', 'Tempo push-up', { m: /שכיב.*סמיכ.*(איטי|טמפו)|(slow|tempo).*push.?up/i }),
  L(pushup, 'pushup_stagger', 'שכיבות סמיכה ידיים מדורגות', 'Staggered push-up', { m: /שכיב.*סמיכ.*מדורג|staggered.*push.?up/i }),
  L(pushup, 'pushup_fist', 'שכיבות סמיכה על אגרופים', 'Knuckle push-up', { m: /שכיב.*סמיכ.*אגרו|(knuckle|fist).*push.?up/i }),
  L(pushup, 'pushup_handles', 'שכיבות סמיכה על ידיות', 'Push-up on handles', { m: /שכיב.*סמיכ.*ידיות|push.?up.*(handles|bars)|parallette/i }),
  L(pushup, 'pushup_archer', 'שכיבות סמיכה ארצ׳ר', 'Archer push-up', { m: /ארצ.ר|archer/i, basic: true }),
  L(pushup, 'pushup_clap', 'שכיבות סמיכה עם מחיאת כף', 'Clap push-up', { m: /שכיב.*סמיכ.*(מחיא|פליו|נפיצ)|(clap|plyo).*push.?up/i, basic: true, rep: { ...pushup.rep, minRepMs: 300 } }),
  L(pushup, 'pushup_spider', 'שכיבות סמיכה ספיידרמן', 'Spiderman push-up', { m: /ספיידרמן|spider.?man/i, basic: true }),
  L(pushup, 'pushup_one', 'שכיבות סמיכה ביד אחת', 'One-arm push-up', { m: /שכיב.*סמיכ.*יד אחת|one.?arm.*push.?up/i, basic: true }),
  L(pushup, 'pushup_ball', 'שכיבות סמיכה על כדור', 'Stability ball push-up', { m: /שכיב.*סמיכ.*כדור|ball.*push.?up/i, basic: true }),
  S('pushup_hindu', 'שכיבות סמיכה הינדיות', 'Hindu push-up', 'חזה', 'elbow', { m: /הינדי|hindu.*push|dive.?bomb/i, basic: true, pose: 'any', start: 160, target: 100, out: 'ecc', min: 800 }),
  S('bench_db', 'לחיצת חזה במשקולות', 'Dumbbell bench press', 'חזה', 'elbow', {
    m: /לחיצ.*חזה.*משקול|(dumbbell|db).*(bench|chest).?press/i,
    x: /שיפוע|incline|decline|כדור|ball/i,
    eq: `${D} + ספסל`,
    pose: 'lie',
    start: 155,
    target: 85,
    out: 'ecc',
    mus: ['חזה', 'יד אחורית', 'כתפיים'],
  }),
  S('bench_bb', 'לחיצת חזה במוט', 'Barbell bench press', 'חזה', 'elbow', {
    m: /לחיצ.*חזה|bench.?press/i,
    x: /שיפוע|incline|decline|משקול|dumbbell|\bdb\b|צר|close|מכונ|machine|סמית|smith|גומי|band|כדור|ball/i,
    eq: `${BB} + ספסל`,
    pose: 'lie',
    start: 155,
    target: 85,
    out: 'ecc',
    mus: ['חזה', 'יד אחורית', 'כתפיים'],
  }),
  S('bench_smith', 'לחיצת חזה בסמית', 'Smith machine bench press', 'חזה', 'elbow', { m: /לחיצ.*חזה.*סמית|smith.*bench/i, pose: 'lie', start: 155, target: 85, out: 'ecc', eq: 'סמית' }),
  S('incline_db', 'לחיצת חזה בשיפוע עליון במשקולות', 'Incline dumbbell press', 'חזה', 'elbow', {
    m: /(לחיצ.*)?שיפוע.*(עליון|חיובי)|incline.*(bench|chest|press)/i,
    x: /מוט|barbell|פרפר|fly|מכונ|machine|שכיב|push/i,
    pose: 'any',
    start: 155,
    target: 85,
    out: 'ecc',
    eq: `${D} + ספסל משופע`,
  }),
  S('incline_bb', 'לחיצת חזה בשיפוע עליון במוט', 'Incline barbell press', 'חזה', 'elbow', { m: /(לחיצ.*שיפוע.*(עליון|חיובי).*מוט)|incline.*barbell/i, pose: 'any', start: 155, target: 85, out: 'ecc', eq: `${BB} + ספסל משופע` }),
  S('incline_machine', 'לחיצת חזה בשיפוע במכונה', 'Incline machine press', 'חזה', 'elbow', { m: /(שיפוע.*מכונ|incline.*machine)/i, pose: 'any', start: 90, target: 155, eq: MC }),
  S('decline_press', 'לחיצת חזה בשיפוע תחתון', 'Decline bench press', 'חזה', 'elbow', { m: /(לחיצ.*)?שיפוע.*(תחתון|שלילי)|decline.*(bench|press)/i, x: /שכיב|push/i, pose: 'any', start: 155, target: 85, out: 'ecc' }),
  S('floor_press', 'לחיצת חזה מהרצפה', 'Floor press', 'חזה', 'elbow', { m: /לחיצ.*רצפה|floor.?press/i, pose: 'lie', start: 155, target: 95, out: 'ecc' }),
  S('squeeze_press', 'לחיצה צמודה במשקולות', 'Squeeze press', 'חזה', 'elbow', { m: /לחיצ.*צמוד.*משקול|squeeze.?press/i, pose: 'lie', start: 155, target: 85, out: 'ecc', basic: true }),
  S('machine_chest', 'לחיצת חזה במכונה', 'Machine chest press', 'חזה', 'elbow', { m: /לחיצ.*חזה.*מכונ|chest.?press.*machine|machine.*chest.?press/i, x: /שיפוע|incline/i, pose: 'sit', start: 90, target: 155, eq: MC }),
  S('band_chest', 'לחיצת חזה בגומייה', 'Band chest press', 'חזה', 'elbow', { m: /לחיצ.*(חזה.*)?גומי|band.*chest.?press/i, x: /כתפ|shoulder/i, start: 80, target: 160, eq: BD, basic: true }),
  S('landmine_press', 'לחיצת לנדמיין', 'Landmine press', 'חזה', 'elbow', { m: /לנדמיין|landmine/i, start: 80, target: 155, basic: true }),
  S('svend', 'לחיצת סוונד', 'Svend press', 'חזה', 'elbow', { m: /סוונד|svend/i, start: 70, target: 160, basic: true }),
  F('db_fly', 'פרפר במשקולות', 'Dumbbell fly', 'חזה', 'wrists', {
    m: /פרפר|(dumbbell|db)?.?\bfly/i,
    x: /כבל|cable|מכונ|machine|הפוך|reverse|אחור|rear|שיפוע|incline|פק|pec/i,
    pose: 'any',
    start: 70,
    target: 230,
    out: 'ecc',
    hint: 'שכב על הספסל. הנח את הטלפון ליד הרגליים, נוטה אליך, כך ששתי הידיים נראות.',
    basic: true,
  }),
  F('incline_fly', 'פרפר בשיפוע עליון', 'Incline dumbbell fly', 'חזה', 'wrists', {
    m: /פרפר.*שיפוע|incline.*fly/i,
    pose: 'any',
    start: 70,
    target: 230,
    out: 'ecc',
    hint: 'הנח את הטלפון ליד הרגליים, נוטה אליך, כך ששתי הידיים נראות.',
    basic: true,
  }),
  F('cable_fly', 'קרוס אובר בכבלים', 'Cable crossover', 'חזה', 'wrists', { m: /קרוס|crossover|פרפר.*כבל|cable.*fly/i, x: /מלמטה|מלמעלה|נמוך|גבוה|low.?to|high.?to|אחור|הפוך|reverse|rear/i, start: 250, target: 70, eq: CB, extra: ['swing'] }),
  F('cable_fly_low', 'פרפר בכבל מלמטה למעלה', 'Low-to-high cable fly', 'חזה', 'wrists', { m: /(פרפר|קרוס).*(מלמטה|נמוך)|low.?to.?high.*fly/i, start: 250, target: 70, eq: CB, basic: true }),
  F('cable_fly_high', 'פרפר בכבל מלמעלה למטה', 'High-to-low cable fly', 'חזה', 'wrists', { m: /(פרפר|קרוס).*(מלמעלה|גבוה)|high.?to.?low.*fly/i, start: 250, target: 70, eq: CB, basic: true }),
  F('pec_deck', 'פרפר במכונה (פק דק)', 'Pec deck', 'חזה', 'wrists', { m: /פק.?דק|pec.?deck|פרפר.*מכונ|machine.*fly|butterfly/i, x: /הפוך|reverse|אחור|rear/i, pose: 'sit', start: 230, target: 70, eq: MC }),
  L(dips, 'dips_chest', 'מקבילים לחזה', 'Chest dips', { m: /מקביל.*חזה|chest.?dip/i, g: 'חזה' }),
];

const BACK: ExerciseProfile[] = [
  L(pullup, 'chinup', 'מתח באחיזה הפוכה (צ׳ין אפ)', 'Chin-up', { m: /צ.ין.?אפ|chin.?up|מתח.*(הפוכ|תחתונ)/i }),
  L(pullup, 'pullup_wide', 'מתח אחיזה רחבה', 'Wide-grip pull-up', { m: /מתח.*רחב|wide.*pull.?up/i }),
  L(pullup, 'pullup_close', 'מתח אחיזה צרה / ניטרלית', 'Close / neutral-grip pull-up', { m: /מתח.*(צר|ניטרל)|(neutral|close).*pull.?up/i }),
  L(pullup, 'pullup_mixed', 'מתח אחיזה מעורבת', 'Mixed-grip pull-up', { m: /מתח.*מעורב|mixed.*pull.?up/i }),
  L(pullup, 'pullup_band', 'מתח בעזרת גומייה', 'Band-assisted pull-up', { m: /מתח.*(גומי|עזר)|(band|assisted).*pull.?up/i }),
  L(pullup, 'pullup_weighted', 'מתח עם משקל', 'Weighted pull-up', { m: /מתח.*(משקל|חגור)|weighted.*pull.?up/i }),
  L(pullup, 'pullup_towel', 'מתח במגבת', 'Towel pull-up', { m: /מתח.*מגבת|towel.*pull/i, basic: true }),
  L(pullup, 'pullup_neg', 'מתח שלילי (ירידה איטית)', 'Negative pull-up', {
    m: /מתח.*(שלילי|ירידה)|negative.*pull/i,
    basic: true,
    rep: { start: 80, target: 150, minRepMs: 1500, outPhase: 'ecc' },
  }),
  F('pulldown', 'פולי עליון', 'Lat pulldown', 'גב', 'elbows', {
    m: /פולי.*עליון|pull.?down|משיכ.*(עליון|לחזה)/i,
    x: /ישר|straight|צר|close|ניטרל|הפוכ|reverse|underhand|יד אחת|single|גומי|band|v.?bar|משולש|פשיט/i,
    pose: 'hang',
    start: 160,
    target: 80,
    eq: MC,
    extra: ['asym', 'swing'],
    words: ['משוך', 'שחרר'],
    mus: ['גב רחב', 'יד קדמית'],
  }),
  F('pulldown_close', 'פולי עליון אחיזה צרה', 'Close-grip pulldown', 'גב', 'elbows', { m: /(פולי.*עליון|pull.?down).*(צר|ניטרל|משולש|v.?bar)|close.*pull.?down|v.?bar.*pull/i, pose: 'hang', start: 160, target: 80, eq: MC, extra: ['asym'] }),
  F('pulldown_rev', 'פולי עליון אחיזה הפוכה', 'Reverse-grip pulldown', 'גב', 'elbows', { m: /(פולי.*עליון|pull.?down).*הפוכ|(reverse|underhand).*pull.?down/i, pose: 'hang', start: 160, target: 80, eq: MC, extra: ['asym'] }),
  F('pulldown_band', 'פולי עליון בגומייה', 'Band pulldown', 'גב', 'elbows', { m: /(פולי|pull.?down).*גומי|band.*pull.?down/i, pose: 'hang', start: 160, target: 80, eq: BD, basic: true }),
  S('pulldown_single', 'פולי עליון ביד אחת', 'Single-arm pulldown', 'גב', 'elbow', { m: /(פולי|pull.?down).*(יד אחת|single)|single.?arm.*pull.?down/i, pose: 'sit', start: 160, target: 80, basic: true }),
  S('straight_pulldown', 'פולי עליון בידיים ישרות', 'Straight-arm pulldown', 'גב', 'shoulder', {
    m: /(פולי|pull.?down|משיכ).*(ידיים ישרות|יד ישרה)|straight.?arm.*(pull.?down|pull)/i,
    pose: 'any',
    start: 110,
    target: 30,
    eq: CB,
    extra: ['elbowBend', 'torsoMove'],
  }),
  L(row, 'row_bb', 'חתירה במוט', 'Barbell row', { m: /חתיר.*מוט|(barbell|bent.?over).*row/i, x: /T|תי.?בר|פנדליי|pendlay|יאטס|yates|סמית|smith/i, equipment: BB }),
  L(row, 'row_pendlay', 'חתירת פנדליי', 'Pendlay row', { m: /פנדליי|pendlay/i, equipment: BB }),
  L(row, 'row_yates', 'חתירת יאטס', 'Yates row', { m: /יאטס|yates/i, posture: () => null, basic: true }),
  L(row, 'row_tbar', 'חתירת T', 'T-bar row', { m: /t.?bar|טי.?בר|חתיר.*T/i, equipment: 'מוט T' }),
  L(row, 'row_smith', 'חתירה בסמית', 'Smith machine row', { m: /חתיר.*סמית|smith.*row/i, equipment: 'סמית' }),
  L(row, 'row_db2', 'חתירה בשתי משקולות', 'Two-dumbbell row', { m: /חתיר.*(שתי|2).*משקול|(two|double).*dumbbell.*row|bent.?over.*dumbbell.*row/i }),
  L(row, 'row_kroc', 'חתירת קרוק', 'Kroc row', { m: /קרוק|kroc/i, basic: true }),
  S('row_cable', 'חתירה בכבל בישיבה', 'Seated cable row', 'גב', 'elbow', {
    m: /חתיר.*(כבל|ישיב|פולי תחתון)|(seated|cable).*row/i,
    x: /יד אחת|single|מכונ|machine|גומי|band|face|פייס|אנכ|upright/i,
    pose: 'any',
    start: 160,
    target: 85,
    eq: CB,
    extra: ['torsoMove'],
    words: ['משוך', 'שחרר'],
  }),
  S('row_cable_single', 'חתירה בכבל ביד אחת', 'Single-arm cable row', 'גב', 'elbow', { m: /חתיר.*כבל.*יד אחת|single.?arm.*cable.*row/i, pose: 'any', start: 160, target: 85, eq: CB, extra: ['torsoMove'] }),
  S('row_machine', 'חתירה במכונה', 'Machine row', 'גב', 'elbow', { m: /חתיר.*מכונ|machine.*row/i, pose: 'any', start: 160, target: 85, eq: MC }),
  S('row_chest', 'חתירה עם תמיכת חזה', 'Chest-supported row', 'גב', 'elbow', { m: /חתיר.*(תמיכ|שיפוע|ספסל)|chest.?supported.*row|seal.*row|incline.*row/i, pose: 'any', start: 160, target: 85, eq: D }),
  S('row_inverted', 'חתירה אוסטרלית', 'Inverted row', 'גב', 'elbow', { m: /אוסטרל|inverted.*row|australian/i, pose: 'any', start: 160, target: 85, eq: BW, extra: ['hipLine'] }),
  S('row_band', 'חתירה בגומייה', 'Band row', 'גב', 'elbow', { m: /חתיר.*גומי|band.*row/i, pose: 'any', start: 160, target: 85, eq: BD, basic: true }),
  S('row_renegade', 'חתירת רנגייד', 'Renegade row', 'גב', 'elbow', { m: /רנגייד|renegade/i, pose: 'plank', start: 160, target: 85, basic: true }),
  S('row_meadows', 'חתירת מדוס', 'Meadows row', 'גב', 'elbow', { m: /מדוס|meadows/i, pose: 'any', start: 160, target: 85, basic: true }),
  S('deadlift', 'דדליפט', 'Deadlift', 'גב', 'hip', {
    m: /דדליפט|dead.?lift|הרמ.*מתה/i,
    x: /רומני|romanian|rdl|רגל אחת|single|סומו|sumo|ישרות|stiff|ראק|rack|טראפ|trap|hex|משקול|dumbbell/i,
    pose: 'any',
    start: 165,
    target: 95,
    out: 'ecc',
    min: 900,
    eq: BB,
    mus: ['גב תחתון', 'ישבן', 'ירך אחורית'],
    cannot: ['גב מעוגל (צריך צילום מקרוב)', 'מסלול המוט'],
  }),
  S('deadlift_trap', 'דדליפט טראפ בר', 'Trap bar deadlift', 'גב', 'hip', { m: /(דדליפט|dead.?lift).*(טראפ|trap|hex)|(trap|hex).?bar/i, pose: 'any', start: 165, target: 95, out: 'ecc', min: 900, eq: 'מוט טראפ' }),
  S('deadlift_db', 'דדליפט במשקולות', 'Dumbbell deadlift', 'גב', 'hip', { m: /(דדליפט|dead.?lift).*(משקול|dumbbell)|dumbbell.*dead.?lift/i, x: /רומני|romanian|rdl/i, pose: 'any', start: 165, target: 95, out: 'ecc', min: 900, eq: D }),
  S('rack_pull', 'ראק פול', 'Rack pull', 'גב', 'hip', { m: /ראק|rack.?pull/i, pose: 'any', start: 170, target: 130, out: 'ecc', basic: true }),
  S('good_morning', 'גוד מורנינג', 'Good morning', 'גב', 'hip', { m: /גוד.?מורנינג|good.?morning/i, x: /גומי|band/i, pose: 'any', start: 170, target: 110, out: 'ecc', min: 900, eq: BB, extra: ['kneeLock'] }),
  S('good_morning_band', 'גוד מורנינג בגומייה', 'Band good morning', 'גב', 'hip', { m: /(גוד.?מורנינג|good.?morning).*(גומי|band)|band.*good.?morning/i, pose: 'any', start: 170, target: 110, out: 'ecc', eq: BD, basic: true }),
  S('back_ext', 'פשיטת גב (היפר אקסטנשן)', 'Back extension', 'גב', 'hip', { m: /פשיטת גב|היפר|hyper.?extension|back.?extension/i, x: /הפוכ|reverse/i, pose: 'any', start: 170, target: 105, out: 'ecc', min: 900, basic: true }),
  S('pullover', 'פולאובר במשקולת', 'Dumbbell pullover', 'גב', 'shoulder', { m: /פולאובר|pull.?over/i, pose: 'lie', start: 95, target: 160, out: 'ecc', eq: D, extra: ['elbowBend'] }),
  H('superman', 'סופרמן (החזקה)', 'Superman hold', 'גב', 'superman', { m: /סופרמן|superman/i }),
  H('dead_hang', 'תלייה על מוט', 'Dead hang', 'גב', 'hang', { m: /תלי.*(מוט|חופשי)|dead.?hang|^תלייה/i, x: /רגל|ברך|leg|knee/i }),
  H('arm_hang', 'מתח סטטי (החזקה למעלה)', 'Flexed-arm hang', 'גב', 'armHang', { m: /מתח.*(סטטי|החזק)|flexed.?arm.?hang/i }),
];

const SHOULDERS: ExerciseProfile[] = [
  L(press, 'press_bb', 'לחיצת כתפיים במוט', 'Barbell overhead press', { m: /לחיצ.*(כתפ|מעל).*מוט|(barbell|military|overhead).*press|\bohp\b/i, x: /משקול|dumbbell|מכונ|machine|סמית|smith|bench|חזה/i, equipment: BB }),
  L(press, 'press_seated', 'לחיצת כתפיים בישיבה', 'Seated dumbbell shoulder press', { m: /לחיצ.*כתפ.*ישיב|seated.*(shoulder|overhead).?press/i, x: /מוט|barbell|מכונ|machine/i }),
  L(press, 'press_machine', 'לחיצת כתפיים במכונה', 'Machine shoulder press', { m: /לחיצ.*כתפ.*מכונ|machine.*shoulder.?press|shoulder.?press.*machine/i, x: /smith|סמית/i, equipment: MC }),
  L(press, 'press_smith', 'לחיצת כתפיים בסמית', 'Smith machine shoulder press', { m: /לחיצ.*כתפ.*סמית|smith.*(shoulder|overhead)/i, equipment: 'סמית' }),
  L(press, 'press_band', 'לחיצת כתפיים בגומייה', 'Band shoulder press', { m: /לחיצ.*כתפ.*גומי|band.*(shoulder|overhead).?press/i, equipment: BD }),
  L(press, 'press_kb', 'לחיצת כתפיים בקטלבל', 'Kettlebell press', { m: /לחיצ.*קטלבל|kettlebell.*press/i, x: /קלין|clean/i, equipment: 'קטלבל', basic: true }),
  L(press, 'press_arnold', 'לחיצת ארנולד', 'Arnold press', { m: /ארנולד|arnold/i, basic: true, note: 'סיבוב כפות הידיים' }),
  L(press, 'press_push', 'פוש פרס', 'Push press', { m: /פוש.?פרס|push.?press/i, basic: true, rep: { ...press.rep, minRepMs: 400 } }),
  S('press_single', 'לחיצת כתפיים ביד אחת', 'Single-arm overhead press', 'כתפיים', 'elbow', {
    m: /לחיצ.*כתפ.*יד אחת|(single|one).?arm.*(shoulder|overhead).?press/i,
    start: 85,
    target: 160,
    eq: D,
    extra: ['swing'],
    hint: 'הצב את הטלפון מהצד, בגובה החזה, במרחק 2 מטר. היד שלוחצת – בצד הקרוב למצלמה.',
  }),
  S('pike_pushup', 'שכיבות סמיכה פייק', 'Pike push-up', 'כתפיים', 'elbow', { m: /פייק|pike.*push/i, pose: 'any', start: 160, target: 95, out: 'ecc', eq: BW }),
  S('hspu', 'שכיבות סמיכה בעמידת ידיים', 'Handstand push-up', 'כתפיים', 'elbow', { m: /עמידת ידיים|handstand.*push/i, pose: 'any', start: 160, target: 95, out: 'ecc', basic: true }),
  L(lateral, 'lateral_cable', 'הרחקת כתפיים בכבל', 'Cable lateral raise', { m: /הרחק.*כבל|cable.*lateral/i, x: /יד אחת|single|ירך|רגל|hip|leg/i, equipment: CB }),
  L(lateral, 'lateral_band', 'הרחקת כתפיים בגומייה', 'Band lateral raise', { m: /הרחק.*גומי|band.*lateral/i, x: /ירך|רגל|hip|leg/i, equipment: BD }),
  L(lateral, 'lateral_seated', 'הרחקת כתפיים בישיבה', 'Seated lateral raise', { m: /הרחק.*ישיב|seated.*lateral/i }),
  L(lateral, 'lateral_machine', 'הרחקת כתפיים במכונה', 'Machine lateral raise', { m: /הרחק.*מכונ|machine.*lateral/i, equipment: MC }),
  F('lateral_single', 'הרחקת כתף ביד אחת', 'Single-arm lateral raise', 'כתפיים', 'abductMax', { m: /הרחק.*יד אחת|(single|one).?arm.*lateral|lean.?away/i, start: 25, target: 75, eq: CB, extra: ['swing'] }),
  F('upright_row', 'חתירה אנכית', 'Upright row', 'כתפיים', 'abduct', { m: /חתיר.*(אנכ|לסנטר)|upright.?row/i, start: 20, target: 80, eq: BB, extra: ['asym', 'swing'] }),
  F('y_raise', 'הרמת Y', 'Y-raise', 'כתפיים', 'abduct', { m: /\by.?raise|הרמ.*\bY\b/i, start: 30, target: 130, eq: D, basic: true }),
  F('wall_slide', 'החלקות על הקיר', 'Wall slides', 'כתפיים', 'abduct', { m: /החלק.*קיר|wall.?slide/i, start: 70, target: 150, basic: true, hint: 'עמוד עם הגב לקיר, מול הטלפון, במרחק 2 מטר.' }),
  L(frontRaise, 'front_plate', 'הרמה קדמית בפלטה', 'Plate front raise', { m: /(הרמה.*קדמ|front.?raise).*(פלטה|plate)|plate.*front.?raise/i, equipment: 'פלטה' }),
  L(frontRaise, 'front_cable', 'הרמה קדמית בכבל', 'Cable front raise', { m: /(הרמה.*קדמ|front.?raise).*(כבל|cable)|cable.*front.?raise/i, equipment: CB }),
  L(frontRaise, 'front_bb', 'הרמה קדמית במוט', 'Barbell front raise', { m: /(הרמה.*קדמ|front.?raise).*(מוט|barbell)|barbell.*front.?raise/i, equipment: BB }),
  L(frontRaise, 'front_band', 'הרמה קדמית בגומייה', 'Band front raise', { m: /(הרמה.*קדמ|front.?raise).*(גומי|band)|band.*front.?raise/i, equipment: BD }),
  L(frontRaise, 'front_alt', 'הרמה קדמית לסירוגין', 'Alternating front raise', { m: /(הרמה.*קדמ|front.?raise).*(לסירוגין|alternat)|alternat.*front.?raise/i, note: ALT }),
  F('rear_fly', 'פרפר אחורי במשקולות', 'Reverse dumbbell fly', 'כתפיים', 'wrists', {
    m: /פרפר.*(אחור|הפוך)|rear.?delt.*(fly|raise)|reverse.*fly|rear.*fly/i,
    x: /כבל|cable|מכונ|machine|פק|pec/i,
    pose: 'any',
    start: 70,
    target: 220,
    eq: D,
    hint: 'התכופף קדימה מול הטלפון. הטלפון בגובה המותניים, במרחק 2 מטר.',
  }),
  F('rear_cable', 'פרפר אחורי בכבל', 'Cable reverse fly', 'כתפיים', 'wrists', { m: /(פרפר.*(אחור|הפוך)|reverse.?fly|rear.?delt).*(כבל|cable)|cable.*(reverse.?fly|rear.?delt)/i, start: 70, target: 230, eq: CB }),
  F('rear_pec', 'פרפר אחורי במכונה', 'Reverse pec deck', 'כתפיים', 'wrists', { m: /(פק.?דק|מכונ).*(הפוך|אחור)|פרפר.*(אחור|הפוך).*מכונ|reverse.*pec|rear.?delt.*machine/i, pose: 'sit', start: 70, target: 230, eq: MC }),
  F('band_pull_apart', 'פתיחת גומייה (פול אפרט)', 'Band pull-apart', 'כתפיים', 'wrists', { m: /פתיח.*גומי|pull.?apart|פול.?אפרט/i, start: 110, target: 240, eq: BD, basic: true }),
  S('face_pull', 'פייס פול', 'Face pull', 'כתפיים', 'elbow', { m: /פייס.?פול|face.?pull/i, pose: 'any', start: 160, target: 75, eq: CB, extra: ['torsoMove'], words: ['משוך', 'שחרר'] }),
  F('shrug_db', 'משיכת כתפיים במשקולות (שראג)', 'Dumbbell shrug', 'כתפיים', 'shrug', {
    m: /שראג|shrug|משיכ.*כתפ|הרמ.*כתפיים/i,
    x: /מוט|barbell|כבל|cable|סמית|smith/i,
    start: 45,
    target: 33,
    eq: D,
    mus: ['טרפז'],
    focus: 'גובה · קצב (מומלץ כיול אישי)',
    hint: 'עמוד מול הטלפון, בגובה החזה, במרחק 1.5–2 מטר. הראש והכתפיים צריכים להיראות.',
  }),
  F('shrug_bb', 'שראג במוט', 'Barbell shrug', 'כתפיים', 'shrug', { m: /(שראג|shrug).*(מוט|barbell|סמית|smith)|barbell.*shrug/i, start: 45, target: 33, eq: BB, focus: 'גובה · קצב (מומלץ כיול אישי)' }),
  F('shrug_cable', 'שראג בכבל', 'Cable shrug', 'כתפיים', 'shrug', { m: /(שראג|shrug).*(כבל|cable)|cable.*shrug/i, start: 45, target: 33, eq: CB, basic: true }),
];

const BICEPS: ExerciseProfile[] = [
  L(curl, 'curl_hammer', 'כפיפת מרפקים פטישים', 'Hammer curl', { m: /פטיש|hammer/i, x: /כבל|cable|חבל|rope|על הגוף|cross/i }),
  L(curl, 'curl_alt', 'כפיפת מרפקים לסירוגין', 'Alternating curl', { m: /כפיפ.*מרפק.*(לסירוגין|חליפ)|alternat.*curl/i, note: ALT }),
  L(curl, 'curl_seated', 'כפיפת מרפקים בישיבה', 'Seated dumbbell curl', { m: /כפיפ.*מרפק.*ישיב|seated.*curl/i, x: /שיפוע|incline|ברך|leg/i }),
  L(curl, 'curl_bb', 'כפיפת מרפקים במוט', 'Barbell curl', { m: /כפיפ.*מרפק.*מוט|barbell.*curl|curl.*barbell/i, x: /EZ|איזי|הפוכ|reverse|כומר|preacher|דראג|drag/i, equipment: BB }),
  L(curl, 'curl_ez', 'כפיפת מרפקים במוט EZ', 'EZ-bar curl', { m: /(ez|איזי).*(curl|כפיפ)|כפיפ.*(ez|איזי)/i, x: /כומר|preacher|הפוכ|reverse/i, equipment: 'מוט EZ' }),
  L(curl, 'curl_cable', 'כפיפת מרפקים בכבל', 'Cable curl', { m: /כפיפ.*(מרפק.*)?כבל|cable.*curl/i, x: /פטיש|hammer|חבל|rope|ברך|ברכ|leg|יד אחת|single|בטן|crunch|bayesian|מאחורי/i, equipment: CB }),
  L(curl, 'curl_cable_single', 'כפיפת מרפק בכבל ביד אחת', 'Single-arm cable curl', { m: /כפיפ.*כבל.*יד אחת|single.?arm.*cable.*curl/i, equipment: CB }),
  L(curl, 'curl_rope', 'פטישים בכבל עם חבל', 'Rope hammer curl', { m: /(פטיש|hammer).*(כבל|חבל|cable|rope)|rope.*hammer/i, equipment: CB }),
  L(curl, 'curl_band', 'כפיפת מרפקים בגומייה', 'Band curl', { m: /כפיפ.*(מרפק.*)?גומי|band.*curl/i, x: /ברך|ברכ|leg/i, equipment: BD }),
  L(curl, 'curl_kb', 'כפיפת מרפקים בקטלבל', 'Kettlebell curl', { m: /כפיפ.*קטלבל|kettlebell.*curl/i, equipment: 'קטלבל' }),
  L(curl, 'curl_reverse', 'כפיפת מרפקים באחיזה עליונה', 'Reverse curl', { m: /כפיפ.*מרפק.*(הפוכ|אחיזה עליונה)|reverse.*curl/i, x: /שורש|wrist/i }),
  L(curl, 'curl_zottman', 'כפיפת זוטמן', 'Zottman curl', { m: /זוטמן|zottman/i }),
  L(curl, 'curl_21', 'כפיפת מרפקים 21', '21s curl', { m: /\b21s?\b|עשרים ואחת/i, basic: true }),
  L(curl, 'curl_drag', 'כפיפת דראג', 'Drag curl', { m: /דראג|drag.?curl/i, basic: true }),
  L(curl, 'curl_cross', 'פטישים על הגוף', 'Cross-body hammer curl', { m: /(פטיש|hammer).*(על הגוף|cross)|cross.?body/i, basic: true, note: ALT }),
  S('curl_preacher', 'כפיפת מרפקים על ספסל כומר', 'Preacher curl', 'יד קדמית', 'elbow', { m: /כומר|preacher|סקוט|scott/i, pose: 'any', start: 150, target: 60, eq: `${D} / ${BB}` }),
  S('curl_conc', 'כפיפת ריכוז', 'Concentration curl', 'יד קדמית', 'elbow', { m: /ריכוז|concentration/i, pose: 'any', start: 150, target: 60, eq: D }),
  S('curl_incline', 'כפיפת מרפקים על ספסל משופע', 'Incline dumbbell curl', 'יד קדמית', 'elbow', { m: /כפיפ.*מרפק.*(שיפוע|משופע)|incline.*curl/i, pose: 'any', start: 150, target: 65, eq: D, extra: ['elbowDrift'] }),
  S('curl_spider', 'כפיפת ספיידר', 'Spider curl', 'יד קדמית', 'elbow', { m: /ספיידר|spider.?curl/i, pose: 'any', start: 150, target: 60, basic: true }),
  S('curl_machine', 'כפיפת מרפקים במכונה', 'Machine curl', 'יד קדמית', 'elbow', { m: /כפיפ.*מרפק.*מכונ|machine.?curl|curl.*machine|machine.*bicep/i, pose: 'any', start: 150, target: 60, eq: MC, basic: true }),
  S('curl_bayesian', 'כפיפה בכבל מאחורי הגוף', 'Bayesian cable curl', 'יד קדמית', 'elbow', { m: /בייסיאן|bayesian|מאחורי הגוף/i, pose: 'any', start: 160, target: 70, eq: CB, basic: true }),
  S('wrist_curl', 'כפיפת שורש כף יד', 'Wrist curl', 'יד קדמית', 'wrist', { m: /כפיפ.*שורש|wrist.?curl/i, x: /הפוכ|reverse/i, pose: 'any', start: 160, target: 125, min: 400, basic: true, mus: ['אמה'] }),
  S('wrist_rev', 'כפיפת שורש כף יד הפוכה', 'Reverse wrist curl', 'יד קדמית', 'wrist', { m: /(כפיפ|פשיט).*שורש.*הפוכ|reverse.?wrist|wrist.?extension/i, pose: 'any', start: 160, target: 130, min: 400, basic: true, mus: ['אמה'] }),
];

const TRICEPS: ExerciseProfile[] = [
  L(dips, 'dips_bench', 'מקבילים על ספסל', 'Bench dips', { m: /(מקביל|דיפ).*ספסל|bench.?dip|tricep.?dip/i, equipment: 'ספסל' }),
  L(dips, 'dips_weighted', 'מקבילים עם משקל', 'Weighted dips', { m: /(מקביל|דיפ).*משקל|weighted.?dip/i }),
  L(dips, 'dips_assisted', 'מקבילים במכונה (עם עזרה)', 'Assisted dip machine', { m: /(מקביל|דיפ).*(מכונ|עזר)|assisted.?dip|dip.*machine/i, x: null }),
  L(pushup, 'pushup_diamond', 'שכיבות סמיכה יהלום', 'Diamond push-up', { m: /יהלום|diamond|שכיב.*סמיכ.*צר|close.?grip.*push.?up|tricep.*push.?up/i, g: 'יד אחורית' }),
  S('close_bench', 'לחיצת חזה אחיזה צרה', 'Close-grip bench press', 'יד אחורית', 'elbow', { m: /לחיצ.*(אחיזה )?צר|close.?grip.*(bench|press)/i, pose: 'lie', start: 155, target: 85, out: 'ecc', eq: BB }),
  S('oh_ext', 'פשיטת מרפקים מעל הראש', 'Overhead triceps extension', 'יד אחורית', 'elbow', {
    m: /פשיט.*(מרפק.*)?(מעל|ראש)|overhead.*(tricep|extension)/i,
    x: /כבל|cable|גומי|band|יד אחת|single/i,
    start: 60,
    target: 150,
    eq: D,
    extra: ['upperMove'],
  }),
  S('oh_ext_single', 'פשיטת מרפק מעל הראש ביד אחת', 'Single-arm overhead extension', 'יד אחורית', 'elbow', { m: /פשיט.*(מעל|ראש).*יד אחת|פשיט.*יד אחת.*(מעל|ראש)|(single|one).?arm.*overhead.*(extension|tricep)/i, start: 60, target: 150, eq: D, extra: ['upperMove'] }),
  S('oh_ext_cable', 'פשיטה מעל הראש בכבל', 'Overhead cable extension', 'יד אחורית', 'elbow', { m: /(פשיט|extension).*(מעל|overhead).*(כבל|cable)|(כבל|cable).*(מעל|overhead).*(פשיט|extension)|overhead.*cable/i, pose: 'any', start: 60, target: 150, eq: CB, extra: ['upperMove'] }),
  S('oh_ext_band', 'פשיטה מעל הראש בגומייה', 'Band overhead extension', 'יד אחורית', 'elbow', { m: /(פשיט|extension).*(מעל|overhead).*(גומי|band)|band.*overhead/i, start: 60, target: 150, eq: BD, basic: true }),
  S('skull', 'פרנץ׳ פרס (שכיבה)', 'Skull crusher', 'יד אחורית', 'elbow', {
    m: /פרנץ|french|skull|גולגולת|(פשיט.*מרפק.*שכיב)|lying.*tricep/i,
    pose: 'lie',
    start: 155,
    target: 70,
    out: 'ecc',
    eq: `${BB} / ${D}`,
    extra: ['upperMove'],
  }),
  S('jm_press', 'לחיצת JM', 'JM press', 'יד אחורית', 'elbow', { m: /\bjm\b|ג.יי.?אם/i, pose: 'lie', start: 155, target: 75, out: 'ecc', basic: true }),
  S('tate_press', 'לחיצת טייט', 'Tate press', 'יד אחורית', 'elbow', { m: /טייט|tate/i, pose: 'lie', start: 155, target: 75, out: 'ecc', basic: true }),
  S('kickback', 'קיקבק במשקולת', 'Triceps kickback', 'יד אחורית', 'elbow', {
    m: /קיקבק|kick.?back/i,
    x: /ישבן|glute|רגל|leg|חמור|donkey|כבל|cable/i,
    pose: 'bent',
    start: 90,
    target: 160,
    eq: D,
    extra: ['upperMove'],
  }),
  S('kickback_cable', 'קיקבק בכבל', 'Cable triceps kickback', 'יד אחורית', 'elbow', { m: /(קיקבק|kick.?back).*(כבל|cable)|cable.*(tricep.*)?kick.?back/i, x: /ישבן|glute|רגל|leg/i, pose: 'any', start: 90, target: 160, eq: CB, extra: ['upperMove'] }),
  S('pushdown', 'פשיטת מרפקים בפולי (פושדאון)', 'Triceps pushdown', 'יד אחורית', 'elbow', {
    m: /פשיט.*מרפק.*(פולי|כבל)|פשיט.*מרפק|push.?down|פושדאון|tricep.*(extension|pressdown)/i,
    x: /חבל|rope|גומי|band|מעל|overhead|ראש|שכיב|lying|יד אחת|single|הפוכ|reverse/i,
    start: 85,
    target: 160,
    eq: CB,
    extra: ['elbowDrift', 'swing'],
  }),
  S('pushdown_rope', 'פושדאון עם חבל', 'Rope pushdown', 'יד אחורית', 'elbow', { m: /(push.?down|פושדאון|פשיט).*(חבל|rope)|rope.*push.?down/i, start: 85, target: 160, eq: CB, extra: ['elbowDrift', 'swing'] }),
  S('pushdown_single', 'פושדאון ביד אחת', 'Single-arm pushdown', 'יד אחורית', 'elbow', { m: /(push.?down|פושדאון).*(יד אחת|single)|single.?arm.*push.?down/i, start: 85, target: 160, eq: CB, extra: ['elbowDrift'] }),
  S('pushdown_rev', 'פושדאון באחיזה הפוכה', 'Reverse-grip pushdown', 'יד אחורית', 'elbow', { m: /(push.?down|פושדאון).*הפוכ|reverse.?grip.*push.?down/i, start: 85, target: 160, eq: CB, extra: ['elbowDrift'] }),
  S('pushdown_band', 'פושדאון בגומייה', 'Band pushdown', 'יד אחורית', 'elbow', { m: /(push.?down|פושדאון|פשיט.*מרפק).*גומי|band.*push.?down/i, start: 85, target: 160, eq: BD, basic: true }),
];

const LEG_EX: ExerciseProfile[] = [
  L(lunge, 'lunge_reverse', 'מכרע אחורי', 'Reverse lunge', { m: /(מכרע|לאנג).*(אחור|הפוכ)|reverse.*lunge/i, x: /דפיציט|deficit|קפיצ|jump/i }),
  L(lunge, 'lunge_walking', 'מכרעים בהליכה', 'Walking lunge', {
    m: /(מכרע|לאנג).*הליכ|walking.*lunge/i,
    hint: 'לך לאורך המצלמה, מהצד, במרחק 4 מטר. הטלפון בגובה הברכיים.',
    note: 'אם יוצאים מהתמונה – הספירה נעצרת',
  }),
  L(lunge, 'lunge_static', 'מכרע סטטי (ספליט סקוואט)', 'Split squat', { m: /ספליט|split.?squat|(מכרע|לאנג).*(סטטי|במקום)|static.*lunge/i, x: /בולגרי|bulgarian/i }),
  L(lunge, 'lunge_bulgarian', 'מכרע בולגרי', 'Bulgarian split squat', { m: /בולגרי|bulgarian/i, posture: (m) => (m.aux.torso > 50 ? 'עמוד זקוף, רגל אחורית על ספסל' : null) }),
  L(lunge, 'lunge_db', 'מכרעים במשקולות', 'Dumbbell lunge', { m: /(מכרע|לאנג).*משקול|dumbbell.*lunge/i, x: /אחור|reverse|הליכ|walking|בולגרי|bulgarian/i, equipment: D }),
  L(lunge, 'lunge_bb', 'מכרעים עם מוט', 'Barbell lunge', { m: /(מכרע|לאנג).*מוט|barbell.*lunge/i, equipment: BB }),
  L(lunge, 'lunge_smith', 'מכרע בסמית', 'Smith machine lunge', { m: /(מכרע|לאנג|ספליט).*סמית|smith.*(lunge|split)/i, equipment: 'סמית' }),
  L(lunge, 'lunge_deficit', 'מכרע אחורי מדפיציט', 'Deficit reverse lunge', { m: /דפיציט|deficit.*lunge/i }),
  L(lunge, 'lunge_curtsy', 'מכרע קרטסי', 'Curtsy lunge', { m: /קרטסי|curtsy/i, basic: true, g: 'ישבן' }),
  L(lunge, 'lunge_jump', 'מכרעים בקפיצה', 'Jumping lunge', { m: /(מכרע|לאנג).*קפיצ|jump.*lunge/i, basic: true, rep: { ...lunge.rep, minRepMs: 350 } }),
  F('lunge_lateral', 'מכרע צידי', 'Lateral lunge', 'רגליים', 'knees', { m: /(מכרע|לאנג).*(צד|רוחב)|(lateral|side).*lunge|(מכרע|לאנג).*צידי|קוזאק|cossack/i, start: 170, target: 110, out: 'ecc', mus: ['ארבע ראשי', 'מקרבים', 'ישבן'] }),
  S('step_up', 'עלייה על ספסל', 'Step-up', 'רגליים', 'knee', {
    m: /עלי.*(ספסל|קופסה|מדרגה|תיבה)|step.?up/i,
    x: /צד|ציד|lateral/i,
    pose: 'any',
    start: 100,
    target: 165,
    eq: 'ספסל / קופסה',
    hint: 'הטלפון מהצד, בגובה הברכיים, במרחק 2.5 מטר. הרגל שעולה – בצד הקרוב למצלמה.',
    basic: true,
  }),
  F('step_up_lateral', 'עלייה צידית על ספסל', 'Lateral step-up', 'רגליים', 'knees', { m: /עלי.*(צד|ציד|רוחב).*(ספסל|קופסה)|lateral.?step.?up/i, start: 110, target: 165, basic: true }),
  S('leg_press', 'לחיצת רגליים', 'Leg press', 'רגליים', 'knee', { m: /לחיצ.*רגל|leg.?press/i, x: /עקב|calf|רגל אחת|single/i, pose: 'any', start: 160, target: 90, out: 'ecc', eq: MC, mus: ['ארבע ראשי', 'ישבן'] }),
  S('leg_press_single', 'לחיצת רגליים ברגל אחת', 'Single-leg press', 'רגליים', 'knee', { m: /לחיצ.*רגל.*(רגל אחת|יחיד)|single.?leg.*press/i, pose: 'any', start: 160, target: 90, out: 'ecc', eq: MC }),
  S('leg_ext', 'פשיטת ברכיים', 'Leg extension', 'רגליים', 'knee', { m: /פשיט.*ברכ|leg.?extension|פשיטת רגליים/i, x: /רגל אחת|single/i, pose: 'sit', start: 90, target: 165, eq: MC, mus: ['ארבע ראשי'], extra: ['swing'] }),
  S('leg_ext_single', 'פשיטת ברך ברגל אחת', 'Single-leg extension', 'רגליים', 'knee', { m: /פשיט.*ברך.*(רגל אחת)|single.?leg.*extension/i, pose: 'sit', start: 90, target: 165, eq: MC }),
  S('leg_curl', 'כפיפת ברכיים בשכיבה', 'Lying leg curl', 'רגליים', 'knee', {
    m: /כפיפ.*ברכ|leg.?curl|hamstring.?curl/i,
    x: /ישיב|seated|עמיד|standing|נורדי|nordic|כדור|ball|גומי|band/i,
    pose: 'prone',
    start: 165,
    target: 75,
    eq: MC,
    mus: ['ירך אחורית'],
  }),
  S('leg_curl_seated', 'כפיפת ברכיים בישיבה', 'Seated leg curl', 'רגליים', 'knee', { m: /כפיפ.*ברכ.*ישיב|seated.*leg.?curl/i, pose: 'sit', start: 160, target: 80, eq: MC, mus: ['ירך אחורית'] }),
  S('leg_curl_standing', 'כפיפת ברך בעמידה', 'Standing leg curl', 'רגליים', 'knee', { m: /כפיפ.*ברך.*עמיד|standing.*leg.?curl/i, start: 165, target: 80, eq: MC, basic: true }),
  S('leg_curl_ball', 'כפיפת ברכיים על כדור', 'Stability ball leg curl', 'רגליים', 'knee', { m: /כפיפ.*ברכ.*כדור|ball.*(leg|hamstring).?curl/i, pose: 'any', start: 165, target: 85, basic: true }),
  S('leg_curl_band', 'כפיפת ברכיים בגומייה', 'Band leg curl', 'רגליים', 'knee', { m: /כפיפ.*ברכ.*גומי|band.*leg.?curl/i, pose: 'any', start: 165, target: 80, basic: true }),
  S('nordic', 'נורדיק (ירידה איטית)', 'Nordic curl', 'רגליים', 'knee', {
    m: /נורדי|nordic/i,
    pose: 'any',
    start: 95,
    target: 150,
    out: 'ecc',
    min: 1200,
    basic: true,
    hint: 'כרע על הברכיים, הטלפון מהצד בגובה הברכיים, במרחק 2.5 מטר.',
  }),
  S('rdl', 'דדליפט רומני', 'Romanian deadlift', 'רגליים', 'hip', {
    m: /רומני|romanian|\brdl\b/i,
    x: /רגל אחת|single|משקול|dumbbell/i,
    pose: 'any',
    start: 170,
    target: 105,
    out: 'ecc',
    min: 900,
    eq: BB,
    mus: ['ירך אחורית', 'ישבן'],
    extra: ['kneeLock'],
  }),
  S('rdl_db', 'דדליפט רומני במשקולות', 'Dumbbell Romanian deadlift', 'רגליים', 'hip', { m: /(רומני|romanian|\brdl\b).*(משקול|dumbbell)|(dumbbell|db).*(rdl|romanian)/i, pose: 'any', start: 170, target: 105, out: 'ecc', min: 900, eq: D, extra: ['kneeLock'] }),
  S('stiff_leg', 'דדליפט ברגליים ישרות', 'Stiff-leg deadlift', 'רגליים', 'hip', { m: /(דדליפט|dead.?lift).*(ישרות|נוקשות)|stiff.?leg/i, pose: 'any', start: 170, target: 100, out: 'ecc', min: 900, extra: ['kneeLock'] }),
  S('rdl_single', 'דדליפט רומני על רגל אחת', 'Single-leg RDL', 'רגליים', 'hip', { m: /(דדליפט|dead.?lift|רומני|rdl).*(רגל אחת|single)|single.?leg.*(rdl|dead.?lift)/i, pose: 'any', start: 170, target: 105, out: 'ecc', min: 1000, basic: true }),
  S('calf', 'הרמות עקבים בעמידה', 'Standing calf raise', 'רגליים', 'ankle', {
    m: /(הרמ|הרמות).*עקב|calf.?raise|תאומ/i,
    x: /ישיב|seated|רגל אחת|single|חמור|donkey|לחיצ|press|סמית|smith|מדרגה|step/i,
    start: 100,
    target: 125,
    min: 450,
    eq: BW,
    mus: ['תאומים'],
    hint: 'הצב את הטלפון על הרצפה או נמוך, מהצד, במרחק 1.5–2 מטר. כפות הרגליים צריכות להיראות טוב.',
    focus: 'גובה · קצב',
    cannot: ['הזיהוי של כף הרגל פחות מדויק – כדאי לעשות כיול אישי'],
  }),
  S('calf_step', 'הרמות עקבים על מדרגה', 'Calf raise on a step', 'רגליים', 'ankle', { m: /(עקב|calf).*(מדרגה|step)/i, x: /הורד|drop/i, start: 85, target: 125, min: 450, mus: ['תאומים'], cannot: ['כדאי לעשות כיול אישי'] }),
  S('calf_seated', 'הרמות עקבים בישיבה', 'Seated calf raise', 'רגליים', 'ankle', { m: /(עקב|calf).*(ישיב|seated)|seated.*calf/i, pose: 'sit', start: 100, target: 125, min: 450, eq: MC, mus: ['תאומים'], basic: true }),
  S('calf_single', 'הרמות עקבים ברגל אחת', 'Single-leg calf raise', 'רגליים', 'ankle', { m: /(עקב|calf).*(רגל אחת|single)|single.?leg.*calf/i, start: 100, target: 125, min: 450, mus: ['תאומים'] }),
  S('calf_smith', 'הרמות עקבים בסמית', 'Smith machine calf raise', 'רגליים', 'ankle', { m: /(עקב|calf).*סמית|smith.*calf/i, start: 100, target: 125, min: 450, eq: 'סמית', basic: true }),
  S('calf_press', 'הרמות עקבים במכונת לחיצת רגליים', 'Leg-press calf raise', 'רגליים', 'ankle', { m: /(עקב|calf).*(לחיצ|press)|leg.?press.*calf/i, pose: 'any', start: 100, target: 125, min: 450, eq: MC, basic: true }),
  S('calf_donkey', 'הרמות עקבים חמור', 'Donkey calf raise', 'רגליים', 'ankle', { m: /(עקב|calf).*חמור|חמור.*(עקב|calf)|donkey.*calf/i, pose: 'any', start: 100, target: 125, min: 450, basic: true }),
  S('tib_raise', 'הרמת אצבעות רגליים (טיביאליס)', 'Tibialis raise', 'רגליים', 'ankle', { m: /טיביאל|tibialis|הרמת אצבעות|toe.?raise/i, start: 100, target: 80, min: 400, basic: true }),
  F('adductor', 'מקרבים במכונה', 'Hip adduction machine', 'רגליים', 'kneeSpread', { m: /מקרב|adduct/i, pose: 'sit', start: 70, target: 20, eq: MC, basic: true, hint: 'שב במכונה, הטלפון מולך במרחק 2 מטר, בגובה הברכיים.' }),
  H('wall_sit', 'ישיבה על הקיר', 'Wall sit', 'רגליים', 'wallSit', { m: /ישיב.*קיר|wall.?sit|כיסא.*קיר/i, hint: 'גב לקיר, הטלפון מהצד בגובה הברכיים, במרחק 2 מטר.' }),
];

const GLUTES: ExerciseProfile[] = [
  S('hip_thrust', 'היפ תראסט', 'Hip thrust', 'ישבן', 'hip', {
    m: /היפ.?ת?ראסט|hip.?thrust/i,
    x: /רגל אחת|single|מכונ|machine|גומי|band/i,
    pose: 'any',
    start: 115,
    target: 170,
    eq: `${BB} + ספסל`,
    cue: 'דחוף את האגן עד קו ישר עם הגוף',
    mus: ['ישבן', 'ירך אחורית'],
    words: ['למעלה', 'למטה'],
  }),
  S('hip_thrust_single', 'היפ תראסט ברגל אחת', 'Single-leg hip thrust', 'ישבן', 'hip', { m: /(היפ.?ת?ראסט|hip.?thrust).*(רגל אחת|single)|single.?leg.*hip.?thrust/i, pose: 'any', start: 115, target: 168, cue: 'דחוף את האגן עד קו ישר', words: ['למעלה', 'למטה'] }),
  S('hip_thrust_machine', 'היפ תראסט במכונה', 'Machine hip thrust', 'ישבן', 'hip', { m: /(היפ.?ת?ראסט|hip.?thrust).*(מכונ|machine)|machine.*hip.?thrust/i, pose: 'any', start: 115, target: 170, eq: MC, words: ['למעלה', 'למטה'] }),
  S('hip_thrust_band', 'היפ תראסט בגומייה', 'Band hip thrust', 'ישבן', 'hip', { m: /(היפ.?ת?ראסט|hip.?thrust).*(גומי|band)|band.*hip.?thrust/i, pose: 'any', start: 115, target: 170, eq: BD, basic: true }),
  S('bridge', 'גשר ישבן', 'Glute bridge', 'ישבן', 'hip', {
    m: /גשר|bridge/i,
    x: /רגל אחת|single|צעד|צעיד|march|החזק|hold|סטטי|משקל|weighted/i,
    pose: 'any',
    start: 125,
    target: 168,
    eq: BW,
    cue: 'דחוף את האגן עד קו ישר',
    words: ['למעלה', 'למטה'],
  }),
  S('bridge_weighted', 'גשר ישבן עם משקל', 'Weighted glute bridge', 'ישבן', 'hip', { m: /(גשר|bridge).*(משקל|מוט|weighted|barbell)|weighted.*bridge/i, pose: 'any', start: 125, target: 168, words: ['למעלה', 'למטה'] }),
  S('bridge_single', 'גשר ישבן ברגל אחת', 'Single-leg glute bridge', 'ישבן', 'hip', { m: /(גשר|bridge).*(רגל אחת|single)|single.?leg.*bridge/i, pose: 'any', start: 125, target: 166, words: ['למעלה', 'למטה'] }),
  S('bridge_march', 'גשר עם צעידה', 'Glute bridge march', 'ישבן', 'hip', { m: /(גשר|bridge).*(צעד|צעיד|march)/i, pose: 'any', start: 170, target: 120, basic: true, cannot: [ALT] }),
  S('frog_pump', 'פרוג פאמפ', 'Frog pump', 'ישבן', 'hip', { m: /צפרד|פרוג|frog.?pump/i, pose: 'any', start: 125, target: 165, min: 400, basic: true }),
  H('bridge_hold', 'גשר ישבן (החזקה)', 'Glute bridge hold', 'ישבן', 'bridge', { m: /(גשר|bridge).*(החזק|hold|סטטי)/i }),
  S('kb_swing', 'קטלבל סווינג', 'Kettlebell swing', 'ישבן', 'hip', {
    m: /סווינג|(kettlebell|kb|russian).?swing|^swings?$/i,
    x: /יד אחת|single|אמריקא|american|לחיצ|press|כפיפ|curl/i,
    pose: 'any',
    start: 170,
    target: 100,
    out: 'ecc',
    min: 400,
    fast: false,
    eq: 'קטלבל',
    mus: ['ישבן', 'ירך אחורית', 'גב תחתון'],
  }),
  S('kb_swing_single', 'סווינג ביד אחת', 'Single-arm kettlebell swing', 'ישבן', 'hip', { m: /סווינג.*יד אחת|single.?arm.*swing/i, pose: 'any', start: 170, target: 100, out: 'ecc', min: 400, fast: false, basic: true }),
  S('kb_swing_us', 'סווינג אמריקאי', 'American kettlebell swing', 'ישבן', 'hip', { m: /סווינג.*אמריקא|american.*swing/i, pose: 'any', start: 170, target: 100, out: 'ecc', min: 450, fast: false, basic: true }),
  S('pull_through', 'פול ת׳רו בכבל', 'Cable pull-through', 'ישבן', 'hip', { m: /פול.?ת.?.?רו|pull.?through/i, pose: 'any', start: 170, target: 100, out: 'ecc', eq: CB, extra: ['kneeLock'] }),
  S('sumo_dl', 'דדליפט סומו', 'Sumo deadlift', 'ישבן', 'hip', { m: /סומו|sumo/i, pose: 'any', start: 165, target: 100, out: 'ecc', min: 900, eq: BB, basic: true }),
  S('donkey_kick', 'בעיטת חמור', 'Donkey kick', 'ישבן', 'hip', { m: /בעיט.*(אחור|חמור)|donkey.?kick|(ישבן|glute).*(kick.?back|קיקבק)/i, x: /כבל|cable|מכונ|machine|גומי|band/i, pose: 'fours', start: 90, target: 160, cannot: [ALT] }),
  S('kickback_glute_cable', 'קיקבק ישבן בכבל', 'Cable glute kickback', 'ישבן', 'thigh', { m: /(קיקבק|kick.?back|בעיט).*(ישבן|glute|רגל).*(כבל|cable)|(כבל|cable).*(ישבן|glute).*(kick.?back|קיקבק)|glute.?kick.?back.*cable/i, start: 8, target: 32, eq: CB, cannot: [ALT] }),
  S('kickback_glute_band', 'קיקבק ישבן בגומייה', 'Band glute kickback', 'ישבן', 'thigh', { m: /(קיקבק|kick.?back|בעיט).*(ישבן|glute|רגל)?.*(גומי|band)|band.*(glute|kick.?back)/i, x: /tricep|מרפק/i, pose: 'any', start: 8, target: 32, eq: BD, basic: true }),
  S('kickback_glute_machine', 'קיקבק ישבן במכונה', 'Glute kickback machine', 'ישבן', 'thigh', { m: /(קיקבק|kick.?back).*(ישבן|glute).*(מכונ|machine)|glute.*machine/i, pose: 'any', start: 8, target: 35, eq: MC, basic: true }),
  F('fire_hydrant', 'פייר הידרנט', 'Fire hydrant', 'ישבן', 'kneeSpread', { m: /הידרנט|fire.?hydrant/i, pose: 'any', start: 10, target: 45, basic: true, hint: 'עמוד על ארבע, הטלפון מולך (או מאחוריך) על הרצפה, במרחק 2 מטר.' }),
  F('clamshell', 'צדפה (קלאמשל)', 'Clamshell', 'ישבן', 'kneeSpread', { m: /צדפ|clam.?shell/i, pose: 'any', start: 10, target: 45, basic: true, hint: 'שכב על הצד, פנים לטלפון, הטלפון על הרצפה במרחק 1.5–2 מטר.' }),
  F('side_leg_raise', 'הרמת רגל לצד בשכיבה', 'Side-lying leg raise', 'ישבן', 'legSpread', {
    m: /הרמ.*רגל.*(צד|הצידה)|side.*(lying )?leg.?raise|הרחקת ירך/i,
    x: /מכונ|machine|עמיד|standing|כבל|cable|גומי|band/i,
    pose: 'any',
    start: 5,
    target: 35,
    hint: 'שכב על הצד, פנים לטלפון, הטלפון על הרצפה במרחק 2 מטר.',
  }),
  F('hip_abd_standing', 'הרחקת רגל בעמידה', 'Standing hip abduction', 'ישבן', 'legSpread', { m: /(הרחק|הרמ).*רגל.*עמיד|standing.*(hip )?abduction/i, x: /כבל|cable|גומי|band/i, start: 5, target: 30, extra: ['swing'] }),
  F('hip_abd_cable', 'הרחקת ירך בכבל', 'Cable hip abduction', 'ישבן', 'legSpread', { m: /(הרחק|abduction).*(ירך|רגל|hip)?.*(כבל|cable)|cable.*abduction/i, start: 5, target: 30, eq: CB, extra: ['swing'] }),
  F('hip_abd_band', 'הרחקת ירך בגומייה', 'Band hip abduction', 'ישבן', 'legSpread', { m: /(הרחק|abduction).*(ירך|רגל|hip)?.*(גומי|band)|band.*abduction/i, start: 5, target: 28, eq: BD, basic: true }),
  F('abductor', 'מרחיקים במכונה', 'Hip abduction machine', 'ישבן', 'kneeSpread', { m: /מרחיק|abduct.*machine|machine.*abduct/i, pose: 'sit', start: 20, target: 60, eq: MC, basic: true, hint: 'שב במכונה, הטלפון מולך במרחק 2 מטר, בגובה הברכיים.' }),
];

const ABS: ExerciseProfile[] = [
  L(crunch, 'crunch_weighted', 'כפיפות בטן עם משקל', 'Weighted crunch', { m: /(כפיפ.*בטן|crunch).*(משקל|פלטה|weighted)|weighted.*crunch/i }),
  L(crunch, 'crunch_legs', 'כפיפות בטן רגליים מורמות', 'Crunch with raised legs', { m: /(כפיפ.*בטן|crunch).*(רגליים (מורמות|באוויר|על ספסל))|legs?.?raised.*crunch|crunch.*raised/i, basic: true }),
  L(crunch, 'crunch_ball', 'כפיפות בטן על כדור', 'Stability ball crunch', { m: /(כפיפ.*בטן|crunch).*(כדור|ball)|(swiss|ball).*crunch/i, posture: () => null, basic: true }),
  S('situp', 'סיט אפ (כפיפות בטן מלאות)', 'Sit-up', 'בטן', 'hip', { m: /סיט.?אפ|sit.?up|כפיפ.*בטן.*מלא/i, x: /שיפוע|ספסל|decline/i, pose: 'any', start: 130, target: 65, min: 600 }),
  S('situp_decline', 'כפיפות בטן על ספסל משופע', 'Decline sit-up', 'בטן', 'hip', { m: /(sit.?up|סיט.?אפ|כפיפ.*בטן).*(שיפוע|ספסל)|decline.*(sit.?up|crunch)/i, pose: 'any', start: 130, target: 70 }),
  S('crunch_reverse', 'כפיפות בטן הפוכות', 'Reverse crunch', 'בטן', 'hip', { m: /כפיפ.*בטן.*הפוכ|reverse.?crunch/i, pose: 'lie', start: 100, target: 55 }),
  S('crunch_cable', 'כפיפות בטן בכבל', 'Cable crunch', 'בטן', 'hip', { m: /(כפיפ.*בטן|crunch).*(כבל|cable)|cable.?crunch|kneeling.*crunch/i, pose: 'any', start: 120, target: 65, eq: CB, basic: true }),
  S('crunch_machine', 'כפיפות בטן במכונה', 'Ab crunch machine', 'בטן', 'hip', { m: /(כפיפ.*בטן|crunch).*(מכונ|machine)/i, pose: 'any', start: 120, target: 70, eq: MC, basic: true }),
  S('bicycle', 'כפיפות אופניים', 'Bicycle crunch', 'בטן', 'hip', { m: /אופני|bicycle/i, pose: 'lie', start: 130, target: 70, min: 300, fast: false, basic: true, cannot: [ALT, 'סיבוב הגו'] }),
  S('toe_touch', 'נגיעות באצבעות הרגליים', 'Toe touches', 'בטן', 'hip', { m: /נגיע.*(אצבעות|כפות)|toe.?touch/i, pose: 'lie', start: 95, target: 60, basic: true }),
  S('leg_raise', 'הרמות רגליים בשכיבה', 'Lying leg raise', 'בטן', 'hipLeg', {
    m: /הרמ.*רגל|leg.?raise/i,
    x: /תלי|hanging|מתח|צד|side|כיסא|captain|מקביל|עקב|calf|ספסל|bench|אצבע|טיביאל|tibialis/i,
    pose: 'lie',
    start: 170,
    target: 95,
    eq: BW,
    words: ['למעלה', 'למטה'],
  }),
  S('leg_raise_bench', 'הרמות רגליים על ספסל', 'Bench leg raise', 'בטן', 'hipLeg', { m: /הרמ.*רגל.*ספסל|bench.*leg.?raise|leg.?raise.*bench/i, pose: 'any', start: 170, target: 95, words: ['למעלה', 'למטה'] }),
  S('knee_raise_lying', 'הרמת ברכיים בשכיבה', 'Lying knee raise', 'בטן', 'hip', { m: /הרמ.*ברכ.*שכיב|lying.*knee.?raise/i, pose: 'lie', start: 165, target: 75 }),
  S('hanging_leg', 'הרמת רגליים בתלייה', 'Hanging leg raise', 'בטן', 'hipLeg', {
    m: /הרמ.*רגל.*(תלי|מתח|מוט)|hanging.*leg.?raise/i,
    pose: 'hang',
    start: 170,
    target: 95,
    extra: ['kip'],
    words: ['למעלה', 'למטה'],
  }),
  S('hanging_knee', 'הרמת ברכיים בתלייה', 'Hanging knee raise', 'בטן', 'hip', { m: /הרמ.*ברכ.*(תלי|מתח|מוט)|hanging.*knee|knee.?raise/i, x: /כיסא|captain|עמיד|standing|שכיב|lying|מקביל/i, pose: 'hang', start: 170, target: 85, extra: ['kip'] }),
  S('captain', 'הרמת ברכיים במקבילים (כיסא קפטן)', "Captain's chair knee raise", 'בטן', 'hip', { m: /כיסא|captain|רומאי|roman.?chair|הרמ.*(ברכ|רגל).*מקביל/i, pose: 'any', start: 170, target: 85 }),
  S('toes_to_bar', 'אצבעות למוט', 'Toes to bar', 'בטן', 'hipLeg', { m: /אצבעות.*מוט|toes.?to.?bar|\bt2b\b/i, pose: 'hang', start: 170, target: 50, basic: true }),
  S('v_up', 'וי אפ', 'V-up', 'בטן', 'hipLeg', { m: /\bv.?up|וי.?אפ|סכין|jack.?knife/i, x: /כדור|ball/i, pose: 'any', start: 170, target: 70, min: 500 }),
  S('ball_pike', 'סכין על כדור', 'Stability ball pike / knee tuck', 'בטן', 'hip', { m: /(סכין|פייק|ברכיים).*כדור|ball.*(pike|tuck|jack.?knife)/i, pose: 'any', start: 170, target: 80, basic: true }),
  S('tuck_up', 'טאק אפ', 'Tuck-up', 'בטן', 'hip', { m: /טאק.?אפ|tuck.?up/i, pose: 'any', start: 150, target: 60, basic: true }),
  S('ab_wheel', 'גלגל בטן', 'Ab wheel rollout', 'בטן', 'hip', { m: /גלגל|ab.?wheel|roll.?out/i, x: /עמיד|standing|כדור|ball/i, pose: 'any', start: 95, target: 160, out: 'ecc', min: 900, extra: ['hipLine'] }),
  S('ab_wheel_standing', 'גלגל בטן מעמידה', 'Standing ab wheel rollout', 'בטן', 'hip', { m: /(גלגל|ab.?wheel|roll.?out).*(עמיד|standing)|standing.*(ab.?wheel|roll.?out)/i, pose: 'any', start: 95, target: 165, out: 'ecc', min: 1000, basic: true }),
  S('ball_rollout', 'רול אאוט על כדור', 'Stability ball rollout', 'בטן', 'hip', { m: /roll.?out.*ball|ball.*roll.?out|רול.?אאוט.*כדור/i, pose: 'any', start: 100, target: 160, out: 'ecc', min: 900, basic: true }),
  S('dead_bug', 'חרק מת (דד באג)', 'Dead bug', 'בטן', 'knee', { m: /חרק מת|dead.?bug|דד.?באג/i, pose: 'lie', start: 95, target: 165, basic: true, cannot: [ALT] }),
  S('bird_dog', 'ציפור–כלב', 'Bird dog', 'בטן', 'hip', { m: /ציפור.?כלב|bird.?dog/i, pose: 'fours', start: 95, target: 165, basic: true, cannot: [ALT] }),
  S('plank_updown', 'פלאנק עולה-יורד', 'Plank up-down', 'בטן', 'elbow', { m: /פלאנק.*(עולה|יורד|אפ.?דאון)|plank.*up.?down|up.?down.*plank/i, pose: 'plank', start: 90, target: 165, basic: true }),
  F('plank_jacks', 'פלאנק ג׳קס', 'Plank jacks', 'בטן', 'legSpread', { m: /פלאנק.*(פיסוק|ג.קס)|plank.?jack/i, pose: 'any', start: 8, target: 32, min: 300, fast: false, basic: true }),
  F('pallof', 'פאלוף פרס', 'Pallof press', 'בטן', 'elbows', { m: /פאלוף|pallof/i, start: 80, target: 160, eq: CB, basic: true, cannot: ['התנגדות לסיבוב – רק הספירה נמדדת'] }),
  L(plank, 'plank_high', 'פלאנק על כפות הידיים', 'High plank', { m: /פלאנק.*(ידיים|גבוה|ישרות)|high.?plank|straight.?arm.?plank/i }),
  L(plank, 'plank_leg', 'פלאנק עם הרמת רגל', 'Plank with leg lift', { m: /פלאנק.*(הרמ.*רגל)|plank.*leg.?lift/i }),
  L(plank, 'plank_arm', 'פלאנק עם הרמת יד', 'Plank with arm reach', { m: /פלאנק.*(הרמ.*יד|יד קדימה)|plank.*(arm|reach)/i }),
  L(plank, 'plank_ball', 'פלאנק על כדור', 'Stability ball plank', { m: /פלאנק.*כדור|ball.*plank/i }),
  H('plank_knee', 'פלאנק על הברכיים', 'Knee plank', 'בטן', 'kneeLine', { m: /פלאנק.*ברכ|knee.?plank|modified.?plank/i, x: /צד|side/i }),
  H('side_plank', 'פלאנק צידי', 'Side plank', 'בטן', 'line', {
    m: /פלאנק.*(צד|צידי)|side.?plank/i,
    x: /ברכ|knee/i,
    view: 'front',
    hint: 'שכב על הצד עם הפנים לטלפון. הטלפון על הרצפה, במרחק 2–3 מטר. כל הגוף בתמונה.',
  }),
  H('side_plank_knee', 'פלאנק צידי על הברך', 'Side plank on knee', 'בטן', 'kneeLine', { m: /(פלאנק.*(צד|צידי)|side.?plank).*(ברך|ברכ|knee)/i, view: 'front', hint: 'שכב על הצד עם הפנים לטלפון, במרחק 2 מטר.' }),
  H('reverse_plank', 'פלאנק הפוך', 'Reverse plank', 'בטן', 'line', { m: /פלאנק.*הפוך|reverse.?plank/i }),
  H('hollow', 'החזקת בננה (הולו)', 'Hollow hold', 'בטן', 'hollow', { m: /בננה|הולו|hollow/i }),
  H('boat', 'החזקת סירה', 'Boat hold (V-sit)', 'בטן', 'boat', { m: /סירה|boat|v.?sit/i }),
  H('l_sit', 'ישיבת L', 'L-sit', 'בטן', 'lsit', { m: /\bl.?sit|ישיב.*\bL\b|אל.?סיט/i }),
];

const CARDIO: ExerciseProfile[] = [
  S('burpee', 'ברפי', 'Burpee', 'כל הגוף', 'torso', {
    m: /ברפי|burpee/i,
    x: /חצי|half/i,
    pose: 'any',
    start: 15,
    target: 70,
    out: 'ecc',
    min: 700,
    fast: false,
    focus: 'ספירה · קצב',
    hint: 'הטלפון מהצד, על הרצפה או נמוך, במרחק 3 מטר. כל הגוף בתמונה – גם בעמידה וגם בשכיבה.',
    words: ['למטה', 'קפוץ'],
  }),
  S('burpee_half', 'חצי ברפי (בלי קפיצה)', 'Half burpee', 'כל הגוף', 'torso', { m: /(ברפי|burpee).*(חצי|half|בלי קפיצ)|half.?burpee/i, pose: 'any', start: 15, target: 70, out: 'ecc', min: 700, fast: false, basic: true }),
  S('sprawl', 'ספרול', 'Sprawl', 'כל הגוף', 'torso', { m: /ספרול|sprawl/i, pose: 'any', start: 15, target: 70, out: 'ecc', min: 600, fast: false, basic: true }),
  S('inchworm', 'תולעת (אינצ׳וורם)', 'Inchworm', 'כל הגוף', 'torso', { m: /תולע|inch.?worm/i, pose: 'any', start: 15, target: 75, out: 'ecc', min: 1500, basic: true }),
  F('jumping_jacks', 'קפיצות פיסוק', 'Jumping jacks', 'כל הגוף', 'abduct', {
    m: /פיסוק|jumping.?jack|ג.אמפינג/i,
    x: /פלאנק|plank|כוכב|star|סיל|seal|צעד|step/i,
    start: 30,
    target: 140,
    min: 300,
    fast: false,
    eq: BW,
    focus: 'ספירה · ידיים למעלה · קצב',
    cue: 'ידיים עד למעלה',
  }),
  F('step_jacks', 'פיסוק בצעד (בלי קפיצה)', 'Step jacks', 'כל הגוף', 'abduct', { m: /(פיסוק|jack).*(צעד|בלי קפיצ|step)|step.?jack/i, start: 30, target: 140, min: 400, fast: false, basic: true }),
  F('star_jump', 'קפיצות כוכב', 'Star jumps', 'כל הגוף', 'abduct', { m: /כוכב|star.?jump/i, start: 30, target: 130, min: 400, fast: false, basic: true }),
  F('seal_jacks', 'פיסוק כלב ים', 'Seal jacks', 'כל הגוף', 'wrists', { m: /כלב ים|סיל|seal.?jack/i, start: 60, target: 250, min: 300, fast: false, basic: true }),
  S('high_knees', 'ברכיים גבוהות', 'High knees', 'כל הגוף', 'hip', {
    m: /ברכיים גבוהות|high.?knee|ריצה במקום/i,
    start: 170,
    target: 110,
    min: 200,
    fast: false,
    eq: BW,
    focus: 'ספירה · גובה ברך',
    cue: 'ברך עד גובה המותן',
    cannot: [ALT],
  }),
  S('butt_kicks', 'בעיטות לישבן', 'Butt kicks', 'כל הגוף', 'knee', { m: /בעיטות לישבן|butt.?kick|עקבים לישבן/i, start: 165, target: 70, min: 200, fast: false, basic: true, cannot: [ALT] }),
  S('march', 'צעידה במקום', 'Marching in place', 'כל הגוף', 'hip', { m: /צעידה במקום|marching/i, x: /גשר|bridge/i, start: 170, target: 120, min: 300, fast: false, basic: true, cannot: [ALT] }),
  S('mountain', 'מטפסי הרים', 'Mountain climbers', 'כל הגוף', 'hip', {
    m: /מטפס|mountain.?climb/i,
    pose: 'plank',
    start: 160,
    target: 90,
    min: 200,
    fast: false,
    focus: 'ספירה · קצב',
    cannot: [ALT],
  }),
  S('box_jump', 'קפיצה לקופסה', 'Box jump', 'כל הגוף', 'knee', { m: /קפיצ.*(קופסה|ארגז|תיבה)|box.?jump/i, pose: 'any', start: 170, target: 110, out: 'ecc', min: 600, fast: false, basic: true }),
  S('tuck_jump', 'קפיצות ברכיים לחזה', 'Tuck jumps', 'כל הגוף', 'hip', { m: /קפיצ.*(ברכיים לחזה|מקופל)|tuck.?jump/i, pose: 'any', start: 170, target: 100, min: 400, fast: false, basic: true }),
  S('kb_snatch', 'קטלבל סנאץ׳', 'Kettlebell snatch', 'כל הגוף', 'shoulder', { m: /סנא[צץ]|snatch/i, pose: 'any', start: 30, target: 160, min: 600, fast: false, basic: true }),
  S('kb_clean', 'קטלבל קלין', 'Kettlebell clean', 'כל הגוף', 'elbow', { m: /קלין|(kettlebell|kb).?clean/i, x: /press|לחיצ/i, pose: 'any', start: 165, target: 60, min: 500, fast: false, basic: true }),
  S('battle_ropes', 'חבלים (באטל רופס)', 'Battle ropes', 'כל הגוף', 'shoulder', { m: /חבלים|battle.?rope/i, pose: 'any', start: 20, target: 60, min: 250, fast: false, basic: true }),
  S('wall_ball', 'זריקת כדור לקיר', 'Wall ball', 'כל הגוף', 'elbow', { m: /כדור.*קיר|wall.?ball/i, pose: 'any', start: 70, target: 160, min: 700, fast: false, basic: true }),
  S('punches', 'אגרופים באוויר', 'Air punches', 'כל הגוף', 'elbow', { m: /אגרופ.*אוויר|(air|shadow).*(punch|box)|אגרופים/i, x: /שכיב|push/i, start: 70, target: 160, min: 200, fast: false, basic: true, cannot: [ALT] }),
];

// ================================================================= 1.48.0: squats, TRX, kettlebell, flexibility, rehab

// ---------------------------------------------------------------- engine 5: holds measured by an angle (stretches, yoga)

interface HO extends O {
  gate?: [number, number]; // the clock runs only inside this range
  gateMsg?: string;
  good?: [number, number]; // …and counts as "good" inside this one
  goodCue?: string;
  goodLabel?: string;
  any?: boolean; // any camera angle (default true)
}
const HOLD_NOTE = 'המצלמה מודדת את הזמן בתנוחה – לא כמה עמוקה המתיחה מרגישה';

function holdOf(
  id: string,
  he: string,
  en: string,
  g: string,
  o: HO,
  view: 'side' | 'front',
  req: (s: Side) => number[],
  measure: (p: Pt[], s: Side) => Measure | null,
  pj: (s: Side) => number,
  pname: string
): ExerciseProfile {
  const good = o.good;
  const gate = o.gate;
  const checks: HoldCheck[] = good
    ? [{ id: 'range', label: o.goodLabel ?? 'התנוחה לא מלאה', cue: o.goodCue ?? 'עוד קצת – רק עד שנוח', joints: (s) => [pj(s)], bad: (m) => m.primary < good[0] || m.primary > good[1] }]
    : [];
  const pose = o.pose ?? 'any';
  return {
    ...common(id, he, en, g, { ...o, basic: false, pose, cannot: [...(o.cannot ?? []), HOLD_NOTE] }, view),
    kind: 'hold',
    icon: o.icon ?? (g === 'גמישות' ? '🧘' : '⏱'),
    anyView: o.any ?? true,
    focus: o.focus ?? (checks.length ? `${checks[0].label.replace(/^ה/, '')} · זמן` : 'זמן בתנוחה'),
    sides: view === 'front' ? 'both' : 'best',
    required: req,
    measure,
    posture: (m) => (gate && (m.primary < gate[0] || m.primary > gate[1]) ? o.gateMsg ?? 'קח את התנוחה' : null),
    rep: { start: 180, target: 90, minRepMs: 1000, outPhase: 'ecc' },
    primaryJoint: pj,
    primaryName: pname,
    holdChecks: checks,
    live: (m, s) => {
      const bad = checks.find((c) => c.bad(m));
      return { bad: bad ? bad.joints(s) : [] };
    },
    sources: ['ACSM – Guidelines for Exercise Testing and Prescription (flexibility)', 'ACE Exercise Library'],
    rules: [],
  };
}
/** a hold measured by one angle from the side */
function HS(id: string, he: string, en: string, g: string, joint: SideJoint, o: HO): ExerciseProfile {
  const center: Joint = joint === 'torso' || joint === 'thigh' ? 'Hip' : (TRIPLES[joint][1] as Joint);
  return holdOf(
    id, he, en, g, o, 'side',
    (s) => sidePoints(joint, s),
    (p, s) => {
      const v = sidePrimary(joint, p, s);
      return Number.isFinite(v) ? { primary: v, aux: sideAux(p, s) } : null;
    },
    (s) => jx(s, center),
    JOINT_NAME[joint]
  );
}
/** a hold measured from the front (both sides) */
function HF(id: string, he: string, en: string, g: string, kind: FrontKind, o: HO): ExerciseProfile {
  return holdOf(id, he, en, g, o, 'front', () => FRONT_REQ[kind], (p) => frontMeasure(kind, p), () => FRONT_PJ[kind], FRONT_NAME[kind]);
}
/** a timed hold: the clock runs while the body is seen (balance, passive stretches) */
function HT(id: string, he: string, en: string, g: string, o: HO & { view?: 'side' | 'front' }): ExerciseProfile {
  const view = o.view ?? 'side';
  return holdOf(
    id, he, en, g, { ...o, focus: o.focus ?? 'זמן בתנוחה' }, view,
    (s) => [idx(s, 'Shoulder'), idx(s, 'Hip')],
    (p, s) => {
      const v = fromVertical(p[idx(s, 'Hip')], p[idx(s, 'Shoulder')]);
      return Number.isFinite(v) ? { primary: v, aux: { torso: v } } : null;
    },
    (s) => idx(s, 'Hip'),
    'שיפוע הגוף'
  );
}

const KB = 'קטלבל';
const TRX = 'TRX';
const SQ_START = 165;
const SQ_DEPTH = 95;
const SQ_SPECIFIC =
  /ספרדי|spanish|ספליט|split|בולגרי|bulgarian|מוט|barbell|back|פרונט|front|גובלט|goblet|סומו|sumo|קופס|box|קפיצ|jump|עציר|pause|סמית|smith|האק|hack|משקול|dumbbell|מעל הראש|overhead|זרכר|zercher|פיסטול|pistol|רגל אחת|single|קוזאק|cossack|גומי|band|סיסי|sissy|קטלבל|kettlebell|החזק|hold|ת.?ראסטר|thruster|trx|עקב|heel|צמוד|narrow|מאלאסנה|garland|עמוק|deep/i;

const SQUATS: ExerciseProfile[] = [
  S('squat', 'סקוואט', 'Squat', 'רגליים', 'knee', {
    m: /סקוואט|squat|כריעה/i,
    x: SQ_SPECIFIC,
    start: SQ_START,
    target: SQ_DEPTH,
    out: 'ecc',
    min: 800,
    eq: BW,
    mus: ['ארבע ראשי', 'ישבן', 'ירך אחורית'],
    cue: 'רד עמוק יותר – ירכיים מקבילות לרצפה',
    words: ['למטה', 'למעלה'],
  }),
  S('squat_bb', 'סקוואט עם מוט (בק סקוואט)', 'Barbell back squat', 'רגליים', 'knee', { m: /(סקוואט|squat).*(מוט|barbell|back)|(back|barbell).*squat|בק.?סקוואט/i, x: /סמית|smith|פרונט|front|זרכר|zercher|מעל הראש|overhead|עציר|pause|קופס|box/i, start: SQ_START, target: SQ_DEPTH, out: 'ecc', min: 900, eq: BB, mus: ['ארבע ראשי', 'ישבן'], cue: 'רד עמוק יותר – ירכיים מקבילות לרצפה' }),
  S('squat_front', 'פרונט סקוואט', 'Front squat', 'רגליים', 'knee', { m: /פרונט.?סקוואט|front.?squat|סקוואט.*(קדמי|פרונט)/i, x: /קטלבל|kettlebell/i, start: SQ_START, target: SQ_DEPTH, out: 'ecc', min: 900, eq: BB, extra: ['leanFwd'] }),
  S('squat_goblet', 'גובלט סקוואט', 'Goblet squat', 'רגליים', 'knee', { m: /גובלט|goblet/i, start: SQ_START, target: SQ_DEPTH, out: 'ecc', min: 800, eq: `${D} / ${KB}` }),
  S('squat_db', 'סקוואט במשקולות', 'Dumbbell squat', 'רגליים', 'knee', { m: /(סקוואט|squat).*(משקול|dumbbell)|dumbbell.*squat/i, start: SQ_START, target: SQ_DEPTH, out: 'ecc', min: 800, eq: D }),
  F('squat_sumo', 'סומו סקוואט', 'Sumo squat', 'רגליים', 'knees', { m: /סומו.?סקוואט|sumo.?squat|סקוואט.*סומו|plie.?squat|פליאה/i, start: SQ_START, target: 100, out: 'ecc', min: 800, mus: ['מקרבים', 'ישבן', 'ארבע ראשי'], hint: 'עמוד מול הטלפון, רגליים רחבות, במרחק 2.5 מטר. כל הגוף בתמונה.' }),
  S('squat_box', 'סקוואט לקופסה', 'Box squat', 'רגליים', 'knee', { m: /(סקוואט|squat).*(קופס|ארגז|ספסל|box|bench)|box.?squat/i, start: SQ_START, target: 100, out: 'ecc', min: 900 }),
  S('squat_pause', 'סקוואט עם עצירה', 'Pause squat', 'רגליים', 'knee', { m: /(סקוואט|squat).*(עציר|pause)|pause.?squat/i, start: SQ_START, target: SQ_DEPTH, out: 'ecc', min: 1500 }),
  S('squat_jump', 'סקוואט קפיצה', 'Jump squat', 'רגליים', 'knee', { m: /(סקוואט|squat).*(קפיצ|jump)|jump.?squat|squat.?jump/i, start: SQ_START, target: 105, out: 'ecc', min: 500, fast: false, basic: true }),
  S('squat_smith', 'סקוואט בסמית', 'Smith machine squat', 'רגליים', 'knee', { m: /(סקוואט|squat).*סמית|smith.*squat/i, start: SQ_START, target: SQ_DEPTH, out: 'ecc', min: 900, eq: 'סמית' }),
  S('squat_hack', 'האק סקוואט', 'Hack squat', 'רגליים', 'knee', { m: /האק|hack.?squat/i, pose: 'any', start: SQ_START, target: SQ_DEPTH, out: 'ecc', min: 900, eq: MC }),
  S('squat_overhead', 'סקוואט עם מוט מעל הראש', 'Overhead squat', 'רגליים', 'knee', { m: /(סקוואט|squat).*(מעל הראש|overhead)|overhead.?squat/i, start: SQ_START, target: SQ_DEPTH, out: 'ecc', min: 1000, eq: BB, basic: true }),
  S('squat_zercher', 'זרכר סקוואט', 'Zercher squat', 'רגליים', 'knee', { m: /זרכר|zercher/i, start: SQ_START, target: SQ_DEPTH, out: 'ecc', min: 900, eq: BB, basic: true }),
  S('squat_pistol', 'פיסטול סקוואט (רגל אחת)', 'Pistol squat', 'רגליים', 'knee', { m: /פיסטול|pistol|(סקוואט|squat).*(רגל אחת|single)|single.?leg.?squat/i, pose: 'any', start: SQ_START, target: 70, out: 'ecc', min: 1000, basic: true }),
  S('squat_band', 'סקוואט עם גומייה', 'Banded squat', 'רגליים', 'knee', { m: /(סקוואט|squat).*(גומי|band)|band(ed)?.?squat/i, start: SQ_START, target: SQ_DEPTH, out: 'ecc', min: 800, eq: BD }),
  S('squat_sissy', 'סיסי סקוואט', 'Sissy squat', 'רגליים', 'knee', { m: /סיסי|sissy/i, pose: 'any', start: 165, target: 85, out: 'ecc', min: 900, basic: true }),
  S('squat_heels', 'סקוואט עם עקבים מוגבהים', 'Heels-elevated squat', 'רגליים', 'knee', { m: /(סקוואט|squat).*(עקב|heel)|heels?.?elevated.*squat/i, start: SQ_START, target: 90, out: 'ecc', min: 800 }),
  S('squat_narrow', 'סקוואט ברגליים צמודות', 'Narrow-stance squat', 'רגליים', 'knee', { m: /(סקוואט|squat).*(צמוד|צר|narrow|close)|narrow.*squat/i, start: SQ_START, target: 100, out: 'ecc', min: 800, basic: true }),
  S('squat_kb', 'סקוואט עם שני קטלבלים', 'Double kettlebell front squat', 'רגליים', 'knee', { m: /(סקוואט|squat).*(קטלבל|kettlebell)|kettlebell.*squat|kb.?squat/i, x: /גובלט|goblet|ת.?ראסטר|thruster/i, start: SQ_START, target: SQ_DEPTH, out: 'ecc', min: 900, eq: KB }),
  HS('squat_hold', 'החזקת סקוואט', 'Squat hold', 'רגליים', 'knee', { m: /(סקוואט|squat).*(החזק|hold|סטטי)|החזק.*(סקוואט|squat)|squat.?hold/i, x: /ספרדי|spanish|עמוק|deep|מאלאסנה|garland/i, pose: 'stand', any: false, gate: [50, 140], gateMsg: 'רד לסקוואט ותחזיק', good: [0, 110], goodCue: 'רד נמוך יותר – ירכיים מקבילות', goodLabel: 'ישיבה גבוהה' }),
  S('thruster', 'ת׳ראסטר', 'Thruster', 'כל הגוף', 'knee', { m: /ת.?ראסטר|thruster/i, x: /קטלבל|kettlebell/i, start: SQ_START, target: 100, out: 'ecc', min: 900, fast: false, eq: `${BB} / ${D}`, basic: true }),
];

const TRX_EX: ExerciseProfile[] = [
  S('trx_row', 'חתירה ב-TRX', 'TRX row', 'גב', 'elbow', { m: /(חתיר|row).*trx|trx.*(row|חתיר)/i, pose: 'any', start: 165, target: 75, eq: TRX, mus: ['גב רחב', 'גב אמצעי', 'יד קדמית'], extra: ['hipLine'], words: ['משוך', 'שחרר'] }),
  S('trx_pushup', 'שכיבות סמיכה ב-TRX', 'TRX push-up', 'חזה', 'elbow', { m: /(שכיבות סמיכה|push.?up).*trx|trx.*(push.?up|שכיבות)/i, pose: 'plank', start: 160, target: 90, out: 'ecc', eq: TRX, extra: ['hipLine'] }),
  S('trx_chest', 'לחיצת חזה ב-TRX', 'TRX chest press', 'חזה', 'elbow', { m: /(לחיצ.*חזה|chest.?press).*trx|trx.*(chest|חזה)/i, pose: 'any', start: 165, target: 85, out: 'ecc', eq: TRX, extra: ['hipLine'] }),
  F('trx_fly', 'פרפר ב-TRX', 'TRX chest fly', 'חזה', 'wrists', { m: /(פרפר|fly).*trx|trx.*(fly|פרפר)/i, x: /אחורי|reverse|rear|\by\b/i, start: 250, target: 60, out: 'ecc', eq: TRX, basic: true }),
  F('trx_y', 'הרמת Y ב-TRX', 'TRX Y-fly', 'כתפיים', 'abduct', { m: /(\by\b|וואי|הרמת y).*trx|trx.*(\by\b|y.?fly|y.?raise)/i, start: 70, target: 150, eq: TRX, basic: true }),
  F('trx_rear_fly', 'פרפר אחורי ב-TRX', 'TRX reverse fly', 'כתפיים', 'abduct', { m: /(פרפר אחורי|rear.?fly|reverse.?fly|\bt\b).*trx|trx.*(reverse|rear|\bt\b).*fly|trx.*\bt\b/i, start: 20, target: 85, eq: TRX, basic: true }),
  S('trx_face_pull', 'פייס פול ב-TRX', 'TRX face pull', 'כתפיים', 'elbow', { m: /(פייס.?פול|face.?pull).*trx|trx.*face.?pull/i, pose: 'any', start: 165, target: 70, eq: TRX, basic: true }),
  S('trx_curl', 'כפיפת מרפקים ב-TRX', 'TRX biceps curl', 'יד קדמית', 'elbow', { m: /(כפיפ.*מרפק|curl).*trx|trx.*(curl|כפיפ)/i, x: /ברכ|hamstring|leg/i, pose: 'any', start: 160, target: 60, eq: TRX, extra: ['hipLine'] }),
  S('trx_triceps', 'פשיטת מרפקים ב-TRX', 'TRX triceps extension', 'יד אחורית', 'elbow', { m: /(פשיט.*מרפק|tricep).*trx|trx.*(tricep|פשיט)/i, pose: 'any', start: 70, target: 165, eq: TRX, extra: ['hipLine'] }),
  S('trx_squat', 'סקוואט ב-TRX', 'TRX squat', 'רגליים', 'knee', { m: /(סקוואט|squat).*trx|trx.*(squat|סקוואט)/i, x: /פיסטול|pistol|קפיצ|jump/i, start: SQ_START, target: 90, out: 'ecc', eq: TRX }),
  S('trx_lunge', 'מכרע ב-TRX', 'TRX suspended lunge', 'רגליים', 'knee', { m: /(מכרע|לאנג|lunge).*trx|trx.*(lunge|מכרע)/i, start: 165, target: 95, out: 'ecc', eq: TRX, basic: true }),
  S('trx_ham_curl', 'כפיפת ברכיים ב-TRX', 'TRX hamstring curl', 'רגליים', 'knee', { m: /(כפיפ.*ברכ|hamstring|leg.?curl).*trx|trx.*(hamstring|leg.?curl|ברכיים)/i, pose: 'any', start: 165, target: 80, eq: TRX, basic: true }),
  S('trx_pike', 'פייק ב-TRX', 'TRX pike', 'בטן', 'hip', { m: /(פייק|pike).*trx|trx.*pike/i, pose: 'any', start: 170, target: 75, eq: TRX, basic: true }),
  S('trx_tuck', 'משיכת ברכיים ב-TRX', 'TRX knee tuck', 'בטן', 'hip', { m: /(ברכיים|knee.?tuck|tuck).*trx|trx.*(knee|tuck|ברכיים)/i, pose: 'any', start: 165, target: 80, eq: TRX, basic: true }),
  L(plank, 'trx_plank', 'פלאנק ב-TRX', 'TRX plank', { m: /(פלאנק|plank).*trx|trx.*(plank|פלאנק)/i, equipment: TRX }),
];

const KB_EX: ExerciseProfile[] = [
  S('kb_deadlift', 'דדליפט קטלבל', 'Kettlebell deadlift', 'ישבן', 'hip', { m: /(דדליפט|dead.?lift).*(קטלבל|kettlebell|kb)|(kettlebell|kb).*dead.?lift/i, pose: 'any', start: 170, target: 100, out: 'ecc', min: 900, eq: KB, mus: ['ישבן', 'ירך אחורית'] }),
  L(row, 'kb_row', 'חתירה בקטלבל', 'Kettlebell row', { m: /(חתיר|row).*(קטלבל|kettlebell)|(kettlebell|kb).*row/i, equipment: KB }),
  L(lunge, 'kb_lunge', 'מכרע עם קטלבל', 'Kettlebell lunge', { m: /(מכרע|לאנג|lunge).*(קטלבל|kettlebell)|(kettlebell|kb).*lunge/i, equipment: KB }),
  S('kb_high_pull', 'משיכה גבוהה בקטלבל', 'Kettlebell high pull', 'כתפיים', 'elbow', { m: /(משיכה גבוהה|high.?pull)/i, pose: 'any', start: 165, target: 60, min: 500, fast: false, eq: KB, basic: true }),
  S('kb_clean_press', 'קלין ולחיצה בקטלבל', 'Kettlebell clean and press', 'כל הגוף', 'elbow', { m: /(קלין|clean).*(לחיצ|press|ו.?פרס).*|clean.?(and|&).?press/i, pose: 'any', start: 165, target: 60, min: 900, fast: false, eq: KB, basic: true }),
  S('kb_thruster', 'ת׳ראסטר בקטלבל', 'Kettlebell thruster', 'כל הגוף', 'knee', { m: /(ת.?ראסטר|thruster).*(קטלבל|kettlebell)|(kettlebell|kb).*thruster/i, start: SQ_START, target: 100, out: 'ecc', min: 900, fast: false, eq: KB, basic: true }),
  S('kb_tgu', 'טורקיש גט אפ', 'Turkish get-up', 'כל הגוף', 'torso', { m: /טורקיש|turkish.?get.?up|\btgu\b|קימה טורקית/i, pose: 'any', start: 75, target: 12, min: 4000, fast: false, eq: KB, basic: true, focus: 'ספירה · קצב', hint: 'הטלפון מהצד, על הרצפה או נמוך, במרחק 3 מטר. כל הגוף בתמונה – בשכיבה ובעמידה.' }),
  F('kb_windmill', 'טחנת רוח בקטלבל', 'Kettlebell windmill', 'בטן', 'lean', { m: /טחנ.*רוח|windmill/i, start: 5, target: 40, min: 1200, eq: KB, basic: true }),
  F('russian_twist', 'רוסיאן טוויסט', 'Russian twist', 'בטן', 'twist', { m: /רוסי.*טוויסט|russian.?twist|טוויסט רוסי/i, start: 10, target: 60, min: 300, fast: false, basic: true, hint: 'שב מול הטלפון, הוא על הרצפה במרחק 2 מטר. הידיים והאגן בתמונה.', cannot: ['כל צד נספר כחזרה'] }),
  HT('farmer_carry', 'הליכת חקלאי', "Farmer's carry", 'כל הגוף', { m: /חקלאי|farmer/i, eq: `${KB} / ${D}`, pose: 'stand', hint: 'הטלפון מהצד במרחק 3–4 מטר, כך שתוכל ללכת הלוך וחזור בתוך התמונה.' }),
];

const FLEX: ExerciseProfile[] = [
  HS('fold_stand', 'כפיפה קדימה בעמידה', 'Standing forward fold', 'גמישות', 'hip', { m: /כפיפה קדימה.*עמיד|standing.*forward.?fold|forward.?fold|נגיעה ברצפה/i, x: /ישיב|seated/i, pose: 'stand', any: false, gate: [15, 130], gateMsg: 'התכופף קדימה מהמותניים', good: [0, 80], goodCue: 'עוד קצת למטה – רק עד שנוח', goodLabel: 'כפיפה חלקית', mus: ['ירך אחורית', 'גב תחתון'] }),
  HS('fold_seated', 'כפיפה קדימה בישיבה', 'Seated forward fold', 'גמישות', 'hip', { m: /כפיפה קדימה.*ישיב|seated.*forward.?fold|seated.*hamstring|מתיחת ירך אחורית/i, pose: 'sit', any: false, gate: [15, 125], gateMsg: 'שב עם רגליים ישרות קדימה והתכופף', good: [0, 75], goodCue: 'עוד קצת קדימה, גב ארוך', goodLabel: 'כפיפה חלקית', mus: ['ירך אחורית'] }),
  HS('stretch_quad', 'מתיחת ארבע ראשי בעמידה', 'Standing quad stretch', 'גמישות', 'knee', { m: /מתיח.*(ארבע ראשי|ירך קדמית)|quad.?stretch/i, pose: 'stand', any: false, gate: [0, 90], gateMsg: 'תפוס את כף הרגל מאחור, עקב לישבן', good: [0, 55], goodCue: 'קרב את העקב לישבן', goodLabel: 'מתיחה חלקית', mus: ['ארבע ראשי'], cannot: [ALT] }),
  HT('stretch_hip_flexor', 'מתיחת מכופפי ירך בכריעה', 'Kneeling hip flexor stretch', 'גמישות', { m: /מכופפי ירך|hip.?flexor|כריעה.*מתיח|מתיח.*כריעה/i, pose: 'stand', cannot: [ALT] }),
  HT('stretch_calf', 'מתיחת תאומים על הקיר', 'Wall calf stretch', 'גמישות', { m: /מתיח.*(תאומ|שוק)|calf.?stretch/i, pose: 'stand' }),
  HF('stretch_butterfly', 'מתיחת פרפר בישיבה', 'Butterfly stretch', 'גמישות', 'kneeSpread', { m: /מתיחת פרפר|פרפר.*ישיב|butterfly.?stretch|bound.?angle/i, pose: 'sit', gate: [35, 180], gateMsg: 'שב, כפות רגליים צמודות, ברכיים לצדדים', good: [75, 180], goodCue: 'תן לברכיים לרדת לאט לצדדים', goodLabel: 'ברכיים גבוהות', mus: ['מקרבים'] }),
  HF('straddle', 'פיסוק בישיבה (סטרדל)', 'Seated straddle', 'גמישות', 'legSpread', { m: /סטרדל|straddle|פיסוק.*ישיב/i, pose: 'sit', gate: [40, 180], gateMsg: 'שב ופתח את הרגליים לצדדים', good: [80, 180], goodCue: 'פתח עוד קצת, בלי כאב', goodLabel: 'פיסוק צר', mus: ['מקרבים', 'ירך אחורית'] }),
  HF('split_side', 'שפגט צידי', 'Side splits', 'גמישות', 'legSpread', { m: /שפגט.*(צד|ציד)|side.?split|middle.?split/i, gate: [70, 180], gateMsg: 'פתח את הרגליים לצדדים', good: [140, 180], goodCue: 'עוד קצת, לאט', goodLabel: 'פתיחה חלקית' }),
  HS('split_front', 'שפגט קדמי', 'Front splits', 'גמישות', 'hipLeg', { m: /שפגט|front.?split|\bsplits?\b/i, x: /צד|ציד|side|middle|ספליט סקוואט|split.?squat/i, hint: 'הטלפון מהצד, על הרצפה, במרחק 2 מטר.', cannot: ['כמה עמוק השפגט – רק בערך'] }),
  HT('pigeon', 'יונה (מתיחת ישבן)', 'Pigeon pose', 'גמישות', { m: /יונה.*|pigeon.*/i, pose: 'prone', mus: ['ישבן', 'מכופפי ירך'] }),
  HT('figure4', 'מתיחת ארבע לישבן בשכיבה', 'Figure-4 stretch', 'גמישות', { m: /מתיחת ארבע|figure.?(4|four)|ישבן.*שכיב.*מתיח|מתיח.*ישבן/i, pose: 'lie' }),
  HT('child_pose', 'תנוחת הילד', "Child's pose", 'גמישות', { m: /תנוחת הילד|child.?s?.?pose|balasana/i, pose: 'fours' }),
  HT('cobra', 'קוברה', 'Cobra pose', 'גמישות', { m: /קוברה|cobra/i, pose: 'prone' }),
  HT('up_dog', 'כלב מביט מעלה', 'Upward dog', 'גמישות', { m: /כלב.*מעלה|up(ward)?.?(facing.?)?dog/i, pose: 'prone' }),
  HS('down_dog', 'כלב מביט מטה', 'Downward dog', 'גמישות', 'hip', { m: /כלב.*מטה|down(ward)?.?(facing.?)?dog/i, pose: 'plank', gate: [35, 125], gateMsg: 'הרם את האגן – גוף בצורת V הפוכה', good: [0, 100], goodCue: 'דחוף את האגן למעלה ואחורה', goodLabel: 'אגן נמוך' }),
  HS('warrior1', 'לוחם 1', 'Warrior I', 'גמישות', 'knee', { m: /לוחם.*(1|א|אחד)\b|warrior.?(1|i|one)\b/i, pose: 'stand', any: false, gate: [70, 150], gateMsg: 'צעד גדול קדימה, כופף את הברך הקדמית', good: [0, 125], goodCue: 'כופף עוד את הברך הקדמית', goodLabel: 'ברך קדמית ישרה מדי' }),
  HF('warrior2', 'לוחם 2', 'Warrior II', 'גמישות', 'abduct', { m: /לוחם.*(2|ב|שתיים)\b|warrior.?(2|ii|two)\b/i, gate: [55, 130], gateMsg: 'ידיים לצדדים בגובה הכתפיים', good: [75, 110], goodCue: 'ידיים בגובה הכתפיים', goodLabel: 'ידיים לא בגובה' }),
  HT('warrior3', 'לוחם 3', 'Warrior III', 'גמישות', { m: /לוחם.*(3|ג|שלוש)\b|warrior.?(3|iii|three)\b/i, pose: 'stand' }),
  HT('tree', 'תנוחת העץ', 'Tree pose', 'גמישות', { m: /תנוחת העץ|\bעץ\b|tree.?pose|vrikshasana/i, view: 'front', pose: 'stand' }),
  HF('triangle', 'משולש', 'Triangle pose', 'גמישות', 'lean', { m: /משולש|triangle.?pose|trikonasana/i, gate: [20, 120], gateMsg: 'רגליים רחבות, הטה את הגוף לצד', good: [40, 120], goodCue: 'הטה עוד קצת לצד', goodLabel: 'הטיה קטנה' }),
  HS('chair_pose', 'תנוחת הכיסא', 'Chair pose', 'גמישות', 'knee', { m: /תנוחת הכיסא|chair.?pose|utkatasana/i, pose: 'stand', any: false, gate: [70, 160], gateMsg: 'כופף ברכיים כאילו אתה מתיישב', good: [0, 140], goodCue: 'רד עוד קצת', goodLabel: 'ישיבה גבוהה' }),
  HF('side_bend', 'מתיחת צד בעמידה', 'Standing side bend', 'גמישות', 'lean', { m: /מתיחת צד|side.?bend|כפיפה לצד/i, gate: [8, 90], gateMsg: 'יד מעל הראש, הטה את הגוף לצד', good: [18, 90], goodCue: 'עוד קצת לצד', goodLabel: 'הטיה קטנה', mus: ['בטן אלכסונית', 'גב רחב'] }),
  HT('twist_seated', 'פיתול בישיבה', 'Seated spinal twist', 'גמישות', { m: /פיתול.*ישיב|seated.*twist|spinal.?twist/i, x: /רוסי|russian/i, pose: 'sit', view: 'front' }),
  HT('twist_lying', 'פיתול בשכיבה', 'Supine twist', 'גמישות', { m: /פיתול.*שכיב|supine.?twist|lying.*twist/i, pose: 'lie' }),
  HT('stretch_shoulder', 'מתיחת כתף (יד על החזה)', 'Cross-body shoulder stretch', 'גמישות', { m: /מתיח.*כתף.*|cross.?body.*stretch|shoulder.?stretch/i, x: /ישן|sleeper/i, pose: 'stand', view: 'front' }),
  HT('stretch_triceps', 'מתיחת יד אחורית מעל הראש', 'Overhead triceps stretch', 'גמישות', { m: /מתיח.*(יד אחורית|טרייספס).*|(overhead.?)?triceps?.?stretch/i, pose: 'stand', view: 'front' }),
  HT('stretch_chest', 'מתיחת חזה בפתח דלת', 'Doorway chest stretch', 'גמישות', { m: /מתיח.*חזה|chest.?stretch|doorway/i, x: /כתף|shoulder/i, pose: 'stand' }),
  HT('stretch_neck', 'מתיחת צוואר', 'Neck stretch', 'גמישות', { m: /מתיח.*צוואר|neck.?stretch/i, pose: 'stand', view: 'front' }),
  HT('knees_chest', 'ברכיים לחזה בשכיבה', 'Knees-to-chest stretch', 'גמישות', { m: /ברכיים לחזה|knees?.?to.?chest/i, x: /קפיצ|jump/i, pose: 'lie' }),
  HT('frog_stretch', 'מתיחת צפרדע', 'Frog stretch', 'גמישות', { m: /מתיחת צפרדע|frog.?stretch/i, pose: 'fours', view: 'front' }),
  HT('happy_baby', 'תינוק שמח', 'Happy baby', 'גמישות', { m: /תינוק שמח|happy.?baby/i, pose: 'lie' }),
  HS('garland', 'מאלאסנה (ישיבה עמוקה)', 'Garland pose (deep squat hold)', 'גמישות', 'knee', { m: /מאלאסנה|garland|ישיבה עמוקה|deep.?squat.?hold/i, gate: [0, 85], gateMsg: 'רד לישיבה עמוקה, עקבים על הרצפה', good: [0, 60], goodCue: 'רד עוד קצת', goodLabel: 'לא עמוק' }),
  HT('cat_cow', 'חתול–פרה', 'Cat-cow', 'גמישות', { m: /חתול.?פרה|cat.?cow/i, pose: 'fours', cannot: ['תנועת הגב לא נמדדת – רק הזמן'] }),
  HT('lizard', 'לטאה (מתיחת מפשעה)', 'Lizard pose', 'גמישות', { m: /לטאה|lizard/i, pose: 'plank' }),
];

const REHAB: ExerciseProfile[] = [
  F('ext_rot_band', 'סיבוב חיצוני של הכתף בגומייה', 'Band external rotation', 'שיקום', 'extRot', { m: /סיבוב חיצוני|external.?rotation/i, start: 15, target: 70, min: 700, eq: BD, mus: ['שרוול מסובב'], basic: true, hint: 'עמוד מול הטלפון במרחק 2 מטר, מרפק צמוד לגוף בזווית ישרה.' }),
  F('int_rot_band', 'סיבוב פנימי של הכתף בגומייה', 'Band internal rotation', 'שיקום', 'extRot', { m: /סיבוב פנימי|internal.?rotation/i, start: 60, target: 10, min: 700, eq: BD, mus: ['שרוול מסובב'], basic: true, hint: 'עמוד מול הטלפון במרחק 2 מטר, מרפק צמוד לגוף בזווית ישרה.' }),
  HT('pendulum', 'מטוטלת לכתף', 'Pendulum (Codman)', 'שיקום', { m: /מטוטלת|pendulum|codman/i, pose: 'bent' }),
  S('wall_walk', 'טיפוס אצבעות על הקיר', 'Wall finger walk', 'שיקום', 'shoulder', { m: /טיפוס.*(אצבע|קיר)|finger.?(walk|ladder)|wall.?walk/i, start: 30, target: 150, min: 2000, basic: true }),
  S('flexion_supine', 'הרמת ידיים מעל הראש בשכיבה (מקל)', 'Supine shoulder flexion', 'שיקום', 'shoulder', { m: /(הרמ.*ידיים|מקל).*שכיב|supine.*(shoulder )?flexion|wand/i, pose: 'lie', start: 25, target: 160, min: 1200, basic: true }),
  F('ytw', 'Y-T-W על הבטן', 'Prone Y-T-W', 'שיקום', 'abduct', { m: /y.?t.?w|ytw/i, pose: 'any', start: 30, target: 100, min: 900, basic: true, hint: 'שכב על הבטן, הטלפון על הרצפה מולך במרחק 2 מטר.' }),
  HT('quad_set', 'כיווץ ארבע ראשי (שיקום ברך)', 'Quad set', 'שיקום', { m: /כיווץ ארבע ראשי|quad.?set/i, pose: 'sit' }),
  S('straight_leg_raise', 'הרמת רגל ישרה בשכיבה', 'Straight leg raise', 'שיקום', 'hipLeg', { m: /הרמ.*רגל ישרה|straight.?leg.?raise|\bslr\b/i, pose: 'lie', start: 175, target: 135, min: 1200, basic: true, cannot: [ALT] }),
  S('heel_slide', 'החלקת עקב', 'Heel slide', 'שיקום', 'knee', { m: /החלקת עקב|heel.?slide/i, pose: 'lie', start: 170, target: 90, min: 1200, basic: true, cannot: [ALT] }),
  S('tke', 'יישור ברך בגומייה (TKE)', 'Terminal knee extension', 'שיקום', 'knee', { m: /\btke\b|terminal.?knee|יישור ברך.*גומי/i, start: 140, target: 175, min: 800, eq: BD, basic: true }),
  S('short_arc', 'יישור ברך על גליל', 'Short arc quad', 'שיקום', 'knee', { m: /יישור ברך.*גליל|short.?arc/i, pose: 'lie', start: 140, target: 175, min: 1200, basic: true }),
  S('ankle_pumps', 'משאבות קרסול', 'Ankle pumps', 'שיקום', 'ankle', { m: /משאב.*קרסול|ankle.?pump/i, pose: 'any', start: 95, target: 130, min: 400, basic: true }),
  S('sit_stand', 'קימה מכיסא', 'Sit-to-stand', 'שיקום', 'knee', { m: /קימה מכיסא|sit.?to.?stand|chair.?stand/i, start: 95, target: 165, min: 900, words: ['קום', 'שב'] }),
  HT('balance_single', 'עמידה על רגל אחת', 'Single-leg balance', 'שיקום', { m: /עמידה על רגל אחת|single.?leg.?(balance|stand)|שיווי משקל/i, view: 'front', pose: 'stand' }),
  HT('chin_tuck', 'הכנסת סנטר (צוואר)', 'Chin tuck', 'שיקום', { m: /סנטר|chin.?tuck/i, pose: 'stand' }),
  HT('pelvic_tilt', 'הטיית אגן בשכיבה', 'Pelvic tilt', 'שיקום', { m: /הטיית אגן|pelvic.?tilt/i, pose: 'lie' }),
  HT('sleeper', 'מתיחת ישן (כתף)', 'Sleeper stretch', 'שיקום', { m: /מתיחת ישן|sleeper/i, pose: 'lie' }),
  HT('wall_lean_iso', 'לחיצה איזומטרית של הכתף בקיר', 'Isometric shoulder press (wall)', 'שיקום', { m: /איזומטר|isometric/i, pose: 'stand' }),
  // 1.50.0: more rehab exercises (also used by the injury plans in rehab.ts)
  S('shoulder_flex_rom', 'טווח תנועה של הכתף קדימה', 'Shoulder flexion ROM', 'שיקום', 'shoulder', { m: /טווח.*כתף.*קדימה|shoulder.?flexion.?rom/i, start: 25, target: 150, min: 1500, basic: true, mus: ['כתף'] }),
  F('shoulder_abd_rom', 'טווח תנועה של הכתף לצד', 'Shoulder abduction ROM', 'שיקום', 'abductMax', { m: /טווח.*כתף.*לצד|shoulder.?abduction.?rom/i, start: 25, target: 150, min: 1500, basic: true, mus: ['כתף'] }),
  S('prone_press_up', 'שכיבה על הבטן ויישור ידיים (מקנזי)', 'Prone press-up (McKenzie)', 'שיקום', 'elbow', { m: /מקנזי|mckenzie|prone.?press.?up/i, pose: 'any', start: 90, target: 155, min: 1500, basic: true, mus: ['גב תחתון'], hint: 'שכב על הבטן. הטלפון על הרצפה מהצד, במרחק 2 מטר.' }),
  HT('piriformis_stretch', 'מתיחת פיריפורמיס בשכיבה (ספרה 4)', 'Supine piriformis stretch (figure 4)', 'שיקום', { m: /פיריפורמיס|piriformis|figure.?(4|four)/i, pose: 'lie', mus: ['ישבן עמוק'] }),
  HT('hamstring_strap', 'מתיחת המסטרינג בשכיבה עם מגבת', 'Supine hamstring stretch with strap', 'שיקום', { m: /המסטרינג.*שכיב|supine.?hamstring|hamstring.?stretch.*(strap|towel)/i, pose: 'lie', mus: ['ירך אחורית'] }),
  S('sciatic_glide', 'החלקת עצב סיאטי בישיבה', 'Seated sciatic nerve glide', 'שיקום', 'knee', { m: /סיאטי|sciatic/i, pose: 'sit', start: 100, target: 160, min: 1500, basic: true, mus: ['עצב סיאטי'] }),
  HS('spanish_squat', 'סקוואט ספרדי (החזקה עם רצועה)', 'Spanish squat (isometric)', 'שיקום', 'knee', { m: /ספרדי|spanish.?squat/i, pose: 'stand', any: false, gate: [60, 150], gateMsg: 'רד לישיבה – הרצועה מאחורי הברכיים', good: [70, 125], goodCue: 'רד לזווית ישרה בערך', goodLabel: 'זווית לא מתאימה', eq: 'רצועה / גומייה עבה', mus: ['ארבע ראשי', 'גיד הפיקה'] }),
  S('step_down', 'ירידה איטית ממדרגה', 'Eccentric step-down', 'שיקום', 'knee', { m: /ירידה.*ממדרגה|step.?down/i, pose: 'stand', start: 170, target: 135, out: 'ecc', min: 1500, eq: 'מדרגה', basic: true, mus: ['ארבע ראשי', 'ישבן'] }),
  S('heel_drop', 'הורדת עקב איטית ממדרגה (אכילס)', 'Eccentric heel drop', 'שיקום', 'ankle', { m: /הורד.*עקב|heel.?drop|alfredson/i, start: 125, target: 95, out: 'ecc', min: 1500, eq: 'מדרגה', basic: true, mus: ['תאומים', 'גיד אכילס'], hint: 'הצב את הטלפון נמוך, מהצד, במרחק 1.5–2 מטר. כפות הרגליים צריכות להיראות טוב.' }),
  S('knee_ext_seated', 'יישור ברך בישיבה', 'Seated knee extension', 'שיקום', 'knee', { m: /יישור ברך בישיבה|seated.?knee.?extension/i, pose: 'sit', start: 95, target: 165, min: 1200, basic: true, mus: ['ארבע ראשי'] }),
];

export const CATALOG: ExerciseProfile[] = [
  ...BASE_PROFILES, ...CHEST, ...BACK, ...SHOULDERS, ...BICEPS, ...TRICEPS, ...LEG_EX, ...GLUTES, ...ABS, ...CARDIO,
  ...SQUATS, ...TRX_EX, ...KB_EX, ...FLEX, ...REHAB,
];

const norm = (t: string) => t.toLowerCase().replace(/[׳'"״`.,()\-–]/g, ' ').replace(/\s+/g, ' ').trim();

/** 🔍 in the exercise list: every word must appear in the name (Hebrew / English), equipment, group or muscles */
export function searchProfiles(list: ExerciseProfile[], q: string): ExerciseProfile[] {
  const words = norm(q).split(' ').filter(Boolean);
  if (!words.length) return [];
  const hits: { p: ExerciseProfile; score: number }[] = [];
  for (const p of list) {
    const name = norm(`${p.he} ${p.en}`);
    const hay = `${name} ${norm(`${p.equipment} ${p.group} ${p.muscles.join(' ')}`)}`;
    let ok = words.every((w) => hay.includes(w));
    if (!ok && q.trim().length >= 3) ok = p.match.test(q) && !(p.exclude && p.exclude.test(q));
    if (!ok) continue;
    const score = (norm(p.he).startsWith(words[0]) ? 0 : 2) + (words.every((w) => name.includes(w)) ? 0 : 1) + (p.basic ? 0.5 : 0);
    hits.push({ p, score });
  }
  return hits.sort((a, b) => a.score - b.score).map((h) => h.p);
}
