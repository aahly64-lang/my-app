// 🏆 Bodybuilding posing (1.48.0): the stage poses as "hold" profiles of the coach engine.
// The camera sees the skeleton only, so it checks what a skeleton can show: arm heights and angles,
// left–right symmetry, hands' place, stance and lean. It can't judge muscle size, contraction, lat
// width, vacuum, conditioning, tan or lighting – said in every pose. Back poses are less accurate
// (the model is less sure about a body seen from behind).
//
// Sides: the pose speaks about the user's own left / right. With the front camera the picture is a
// mirror (the user's left hand is on the left of the screen); seen from the back it flips once more.

import { ExerciseProfile, HoldCheck, Measure } from './base';
import { angle, dist, mid, signedLean } from './geometry';
import { LM, Pt, idx } from './types';

export type PoseView = 'front' | 'back' | 'side';

export interface PoseDef {
  id: string;
  he: string;
  en: string;
  view: PoseView;
  how: string; // how to stand (shown + said once)
  /** the pose is "taken" (the clock runs) – null = yes, else what to do */
  gate: (m: Measure) => string | null;
  checks: HoldCheck[];
  /** measures compared with "my best pose" */
  keys: string[];
  mandatory?: boolean; // one of the 8 IFBB men's bodybuilding mandatory poses
  custom?: boolean;
}

const SEEN = 0.5;
const ok = (p: Pt) => p.v >= SEEN;

/**
 * Measures of one frame. A, B = the arm on the left / right of the picture; they become the user's
 * L / R by `userLeftIsA`. Lengths are in torso lengths (shoulder middle → hip middle).
 */
export function poseMeasure(p: Pt[], mirrored: boolean, view: PoseView): Measure | null {
  const shM = mid(p[LM.lShoulder], p[LM.rShoulder]);
  const hipM = mid(p[LM.lHip], p[LM.rHip]);
  const T = dist(shM, hipM);
  if (!(T > 5)) return null;
  const leftOnScreen = p[LM.lShoulder].x < p[LM.rShoulder].x;
  // indices of the arm on the left of the picture (A) and on the right (B)
  const A = leftOnScreen ? { sh: LM.lShoulder, el: LM.lElbow, wr: LM.lWrist, hip: LM.lHip, an: LM.lAnkle } : { sh: LM.rShoulder, el: LM.rElbow, wr: LM.rWrist, hip: LM.rHip, an: LM.rAnkle };
  const B = leftOnScreen ? { sh: LM.rShoulder, el: LM.rElbow, wr: LM.rWrist, hip: LM.rHip, an: LM.rAnkle } : { sh: LM.lShoulder, el: LM.lElbow, wr: LM.lWrist, hip: LM.lHip, an: LM.lAnkle };
  // mirror picture of a body facing the camera: the user's left is on the left of the picture
  const userLeftIsA = view === 'back' ? !mirrored : mirrored;
  const L = userLeftIsA ? A : B;
  const R = userLeftIsA ? B : A;
  const arm = (s: typeof A) => {
    const sh = p[s.sh];
    const el = p[s.el];
    const wr = p[s.wr];
    const hip = p[s.hip];
    return {
      abd: angle(hip, sh, el), // arm away from the body
      elb: angle(sh, el, wr), // elbow bend
      up: (sh.y - wr.y) / T, // + = the hand is above the shoulder
      elbUp: (sh.y - el.y) / T, // + = the elbow is above the shoulder
      hand: dist(wr, hip) / T, // hand on the hip / waist when small
      seen: ok(sh) && ok(el) && ok(wr) ? 1 : 0,
    };
  };
  const l = arm(L);
  const r = arm(R);
  const wrM = mid(p[LM.lWrist], p[LM.rWrist]);
  const head = ok(p[LM.lEar]) && ok(p[LM.rEar]) ? mid(p[LM.lEar], p[LM.rEar]) : p[LM.nose];
  const shW = dist(p[LM.lShoulder], p[LM.rShoulder]);
  const aux: Record<string, number> = {
    abdL: l.abd,
    abdR: r.abd,
    elbL: l.elb,
    elbR: r.elb,
    upL: l.up,
    upR: r.up,
    elbUpL: l.elbUp,
    elbUpR: r.elbUp,
    handL: l.hand,
    handR: r.hand,
    armsSeen: l.seen + r.seen,
    wristsGap: dist(p[LM.lWrist], p[LM.rWrist]) / T,
    wristsY: (wrM.y - shM.y) / T, // + = the hands are below the shoulders
    headHands: dist(wrM, head) / T,
    stance: ok(p[LM.lAnkle]) && ok(p[LM.rAnkle]) ? Math.abs(p[LM.lAnkle].x - p[LM.rAnkle].x) / T : NaN,
    lean: Math.abs(signedLean(hipM, shM)),
    width: shW / T, // front / back ≈ 0.6–0.9, from the side < 0.45
  };
  return { primary: (l.abd + r.abd) / 2, aux };
}

// ---------------------------------------------------------------- checks

const J = {
  elbL: [LM.lElbow],
  elbR: [LM.rElbow],
  both: [LM.lElbow, LM.rElbow],
  hands: [LM.lWrist, LM.rWrist],
  feet: [LM.lAnkle, LM.rAnkle],
  hips: [LM.lHip, LM.rHip, LM.lShoulder, LM.rShoulder],
};
const chk = (id: string, label: string, cue: string, joints: number[], bad: (a: Record<string, number>) => boolean): HoldCheck => ({
  id,
  label,
  cue,
  joints: () => joints,
  bad: (m) => bad(m.aux),
});
const lean = chk('lean', 'הגוף נוטה', 'עמוד ישר', J.hips, (a) => a.lean > 9);
const stanceOpen = chk('stance', 'רגליים צמודות', 'פתח מעט את הרגליים', J.feet, (a) => a.stance < 0.3);

/** double biceps (front / back): elbows at shoulder height, fists up, both sides the same */
const doubleBi: HoldCheck[] = [
  chk('elbLowL', 'מרפק שמאל נמוך', 'הרם את המרפק השמאלי לגובה הכתף', J.elbL, (a) => a.elbUpL < -0.14),
  chk('elbLowR', 'מרפק ימין נמוך', 'הרם את המרפק הימני לגובה הכתף', J.elbR, (a) => a.elbUpR < -0.14),
  chk('asymL', 'מרפק שמאל נמוך מהימני', 'מרפק שמאל נמוך מהימני', J.both, (a) => a.elbUpR - a.elbUpL > 0.12),
  chk('asymR', 'מרפק ימין נמוך מהשמאלי', 'מרפק ימין נמוך מהשמאלי', J.both, (a) => a.elbUpL - a.elbUpR > 0.12),
  chk('open', 'הזרועות לא מכופפות מספיק', 'כופף יותר את הזרועות, אגרופים לכיוון הראש', J.both, (a) => Math.max(a.elbL, a.elbR) > 115),
  stanceOpen,
  lean,
];
const doubleBiGate = (m: Measure) => (m.aux.upL > 0 && m.aux.upR > 0 && m.aux.elbL < 140 && m.aux.elbR < 140 ? null : 'הרם את שתי הזרועות לצדדים וכופף – אגרופים למעלה');

/** lat spread: hands at the waist, elbows forward and out */
const latSpread: HoldCheck[] = [
  chk('narrowL', 'מרפק שמאל צמוד לגוף', 'פתח את המרפק השמאלי החוצה', J.elbL, (a) => a.abdL < 38),
  chk('narrowR', 'מרפק ימין צמוד לגוף', 'פתח את המרפק הימני החוצה', J.elbR, (a) => a.abdR < 38),
  chk('asym', 'הצדדים לא שווים', 'פתח את שני המרפקים באותה מידה', J.both, (a) => Math.abs(a.abdL - a.abdR) > 14),
  stanceOpen,
  lean,
];
const latGate = (m: Measure) => (m.aux.handL < 0.6 && m.aux.handR < 0.6 && m.aux.upL < -0.3 && m.aux.upR < -0.3 ? null : 'שים את הידיים על המותניים, אגודלים מאחור');

/** relaxed stance of the quarter turns: arms a little away from the body, standing tall */
const relaxed: HoldCheck[] = [
  chk('armsIn', 'הידיים צמודות לגוף', 'הרחק מעט את הידיים מהגוף', J.both, (a) => Math.max(a.abdL, a.abdR) < 8),
  chk('armsOut', 'הידיים רחוקות מדי', 'הורד מעט את הידיים', J.both, (a) => Math.max(a.abdL, a.abdR) > 45),
  lean,
];
const relaxedGate = (m: Measure) => (m.aux.upL < -0.4 && m.aux.upR < -0.4 ? null : 'עמוד רפוי – ידיים למטה, מעט רחוק מהגוף');

const handsBehindHead = (m: Measure) => (m.aux.upL > 0.1 && m.aux.upR > 0.1 && m.aux.headHands < 0.7 ? null : 'ידיים מאחורי הראש');
const behindHead: HoldCheck[] = [
  chk('elbDownL', 'מרפק שמאל יורד', 'מרפק שמאל למעלה', J.elbL, (a) => a.elbUpL < -0.12),
  chk('elbDownR', 'מרפק ימין יורד', 'מרפק ימין למעלה', J.elbR, (a) => a.elbUpR < -0.12),
  lean,
];

/** side chest: hands together at the waist, front arm bent ~90° */
const sideChest: HoldCheck[] = [
  chk('apart', 'הידיים לא נפגשות', 'חבר את הידיים – יד אחת אוחזת בשנייה', J.hands, (a) => a.wristsGap > 0.45),
  chk('bend', 'הזרוע לא מכופפת', 'כופף את הזרוע הקדמית לכ-90 מעלות', J.both, (a) => Math.min(a.elbL, a.elbR) > 125),
];
const sideChestGate = (m: Measure) => (m.aux.wristsGap < 0.7 && m.aux.wristsY > 0.2 && m.aux.wristsY < 1.3 ? null : 'עמוד בצד למצלמה, ידיים מחוברות מול הבטן');

/** side triceps: hands clasped behind the back, the arm near the camera straight */
const sideTri: HoldCheck[] = [
  chk('apart', 'הידיים לא נפגשות', 'חבר את הידיים מאחורי הגב', J.hands, (a) => a.wristsGap > 0.45),
  chk('bent', 'הזרוע הקדמית מכופפת', 'יישר את הזרוע הקרובה למצלמה', J.both, (a) => Math.max(a.elbL, a.elbR) < 150),
];
const sideTriGate = (m: Measure) => (m.aux.wristsGap < 0.7 && m.aux.wristsY > 0.5 ? null : 'עמוד בצד למצלמה, ידיים מחוברות מאחורי הגב');

const mmGate = (m: Measure) => (m.aux.wristsGap < 0.55 && m.aux.wristsY > 0.3 && m.aux.wristsY < 1.3 ? null : 'ידיים מחוברות מול המותניים, כתפיים קדימה');
const mostMuscular: HoldCheck[] = [
  chk('apart', 'הידיים לא נפגשות', 'חבר את האגרופים מול הבטן', J.hands, (a) => a.wristsGap > 0.4),
  chk('elbIn', 'המרפקים צמודים', 'פתח את המרפקים לצדדים', J.both, (a) => Math.min(a.abdL, a.abdR) < 25),
];

const mmHipsGate = (m: Measure) => (m.aux.handL < 0.65 && m.aux.handR < 0.65 ? null : 'ידיים על המותניים, כתפיים קדימה');

const SIDE_FRONT = 'הטלפון בגובה החזה, במרחק 3 מטר. כל הגוף בתמונה.';

export const POSES: PoseDef[] = [
  { id: 'front_double_bi', he: 'דאבל בייספס מקדימה', en: 'Front double biceps', view: 'front', mandatory: true, how: 'פנים למצלמה, זרועות לצדדים בגובה הכתפיים, כופפים ומכווצים. רגליים מעט פתוחות.', gate: doubleBiGate, checks: doubleBi, keys: ['elbUpL', 'elbUpR', 'elbL', 'elbR', 'abdL', 'abdR', 'stance'] },
  { id: 'front_lat', he: 'פריסת גב רחב מקדימה', en: 'Front lat spread', view: 'front', mandatory: true, how: 'פנים למצלמה, ידיים על המותניים, מרפקים קדימה והחוצה – "פותחים כנפיים".', gate: latGate, checks: latSpread, keys: ['abdL', 'abdR', 'handL', 'handR', 'stance'] },
  { id: 'side_chest_L', he: 'חזה צידי – צד שמאל', en: 'Side chest (left)', view: 'side', mandatory: true, how: 'הצד השמאלי למצלמה, ידיים מחוברות מול הבטן, הזרוע הקדמית מכופפת, ברך קדמית כפופה.', gate: sideChestGate, checks: sideChest, keys: ['elbL', 'elbR', 'wristsY', 'wristsGap'] },
  { id: 'side_chest_R', he: 'חזה צידי – צד ימין', en: 'Side chest (right)', view: 'side', mandatory: true, how: 'הצד הימני למצלמה, ידיים מחוברות מול הבטן, הזרוע הקדמית מכופפת, ברך קדמית כפופה.', gate: sideChestGate, checks: sideChest, keys: ['elbL', 'elbR', 'wristsY', 'wristsGap'] },
  { id: 'back_double_bi', he: 'דאבל בייספס מאחור', en: 'Back double biceps', view: 'back', mandatory: true, how: 'גב למצלמה, זרועות לצדדים בגובה הכתפיים, כופפים. רגל אחת מעט אחורה על הבהונות.', gate: doubleBiGate, checks: doubleBi, keys: ['elbUpL', 'elbUpR', 'elbL', 'elbR', 'abdL', 'abdR'] },
  { id: 'back_lat', he: 'פריסת גב רחב מאחור', en: 'Back lat spread', view: 'back', mandatory: true, how: 'גב למצלמה, ידיים על המותניים, מרפקים החוצה ופותחים את הגב.', gate: latGate, checks: latSpread, keys: ['abdL', 'abdR', 'handL', 'handR'] },
  { id: 'side_tri_L', he: 'יד אחורית צידית – צד שמאל', en: 'Side triceps (left)', view: 'side', mandatory: true, how: 'הצד השמאלי למצלמה, ידיים מחוברות מאחורי הגב, הזרוע הקרובה ישרה ונעולה.', gate: sideTriGate, checks: sideTri, keys: ['elbL', 'elbR', 'wristsY', 'wristsGap'] },
  { id: 'side_tri_R', he: 'יד אחורית צידית – צד ימין', en: 'Side triceps (right)', view: 'side', mandatory: true, how: 'הצד הימני למצלמה, ידיים מחוברות מאחורי הגב, הזרוע הקרובה ישרה ונעולה.', gate: sideTriGate, checks: sideTri, keys: ['elbL', 'elbR', 'wristsY', 'wristsGap'] },
  { id: 'abs_thighs', he: 'בטן וירכיים', en: 'Abdominals and thighs', view: 'front', mandatory: true, how: 'פנים למצלמה, ידיים מאחורי הראש, רגל אחת קדימה, מכווצים בטן וירך.', gate: handsBehindHead, checks: behindHead, keys: ['elbUpL', 'elbUpR', 'headHands', 'stance'] },
  { id: 'most_muscular', he: 'מוסט מסקולר (קראב)', en: 'Most muscular (crab)', view: 'front', mandatory: true, how: 'פנים למצלמה, נוטים מעט קדימה, אגרופים מחוברים מול הבטן, מרפקים החוצה, מכווצים הכול.', gate: mmGate, checks: mostMuscular, keys: ['abdL', 'abdR', 'wristsY', 'wristsGap'] },
  { id: 'mm_hips', he: 'מוסט מסקולר – ידיים על המותניים', en: 'Most muscular (hands on hips)', view: 'front', how: 'פנים למצלמה, ידיים על המותניים, כתפיים ומרפקים קדימה, מכווצים טרפזים וחזה.', gate: mmHipsGate, checks: [lean], keys: ['abdL', 'abdR', 'handL', 'handR'] },
  { id: 'relaxed_front', he: 'רבע סיבוב – מקדימה', en: 'Quarter turn – front', view: 'front', how: 'פנים למצלמה, עקבים קרובים, ידיים מעט רחוק מהגוף, גוף זקוף ומכווץ קלות.', gate: relaxedGate, checks: relaxed, keys: ['abdL', 'abdR', 'stance'] },
  { id: 'relaxed_right', he: 'רבע סיבוב – צד ימין', en: 'Quarter turn – right side', view: 'side', how: 'הצד הימני למצלמה, ידיים מעט רחוק מהגוף, הראש ישר קדימה.', gate: relaxedGate, checks: [lean], keys: ['abdL', 'abdR'] },
  { id: 'relaxed_back', he: 'רבע סיבוב – מאחור', en: 'Quarter turn – back', view: 'back', how: 'גב למצלמה, ידיים מעט רחוק מהגוף, גב פתוח.', gate: relaxedGate, checks: relaxed, keys: ['abdL', 'abdR', 'stance'] },
  { id: 'relaxed_left', he: 'רבע סיבוב – צד שמאל', en: 'Quarter turn – left side', view: 'side', how: 'הצד השמאלי למצלמה, ידיים מעט רחוק מהגוף, הראש ישר קדימה.', gate: relaxedGate, checks: [lean], keys: ['abdL', 'abdR'] },
  { id: 'vacuum', he: 'וואקום', en: 'Vacuum pose', view: 'front', how: 'פנים למצלמה, ידיים מאחורי הראש, נושפים הכול ושואבים את הבטן פנימה.', gate: handsBehindHead, checks: behindHead, keys: ['elbUpL', 'elbUpR', 'headHands'] },
  { id: 'classic', he: 'פוזה קלאסית', en: 'Classic pose', view: 'front', how: 'גוף מסובב מעט, יד אחת מעוגלת מעל הראש והשנייה מכופפת מול הבטן, רגל קדמית על הבהונות.', gate: (m) => (Math.max(m.aux.upL, m.aux.upR) > 0.45 && Math.min(m.aux.upL, m.aux.upR) < 0.1 ? null : 'יד אחת מעל הראש, השנייה מול הבטן'), checks: [], keys: ['upL', 'upR', 'elbL', 'elbR'] },
  { id: 'victory', he: 'ניצחון (ידיים למעלה)', en: 'Victory pose', view: 'front', how: 'פנים למצלמה, שתי הידיים ישרות למעלה בצורת V.', gate: (m) => (m.aux.upL > 0.5 && m.aux.upR > 0.5 ? null : 'שתי ידיים למעלה'), checks: [chk('bent', 'הידיים לא ישרות', 'יישר את הידיים', J.both, (a) => Math.min(a.elbL, a.elbR) < 140), chk('asym', 'יד אחת נמוכה', 'שתי הידיים באותו גובה', J.hands, (a) => Math.abs(a.upL - a.upR) > 0.2)], keys: ['upL', 'upR', 'abdL', 'abdR'] },
];

/** the 8 mandatory poses of IFBB men's bodybuilding, in stage order (side poses on the left side) */
export const MANDATORY = ['front_double_bi', 'front_lat', 'side_chest_L', 'back_double_bi', 'back_lat', 'side_tri_R', 'abs_thighs', 'most_muscular'];
export const QUARTER_TURNS = ['relaxed_front', 'relaxed_right', 'relaxed_back', 'relaxed_left'];

export const POSING_CANNOT = [
  'גודל השריר, כיווץ, רוחב הגב, וואקום, הגדרה, שיזוף ותאורה – המצלמה רואה רק שלד',
  'פוזות מאחור פחות מדויקות',
];

// ---------------------------------------------------------------- "my best pose"

export interface PoseRef {
  m: Record<string, number>; // averaged measures
  ghost: number[]; // 33 × (x, y): relative to the middle of the shoulders, in torso lengths; -99 = not seen
  at: number;
}
/** how far from "my best pose" still counts as the same */
const TOL: Record<string, number> = { abdL: 12, abdR: 12, elbL: 15, elbR: 15, elbUpL: 0.1, elbUpR: 0.1, upL: 0.12, upR: 0.12, handL: 0.15, handR: 0.15, stance: 0.12, wristsY: 0.15, wristsGap: 0.15, headHands: 0.15 };
const KEY_NAME: Record<string, [string, string]> = {
  abdL: ['זרוע שמאל קרובה לגוף מהפוזה שלך', 'זרוע שמאל רחוקה מהגוף מהפוזה שלך'],
  abdR: ['זרוע ימין קרובה לגוף מהפוזה שלך', 'זרוע ימין רחוקה מהגוף מהפוזה שלך'],
  elbL: ['מרפק שמאל מכופף יותר מהפוזה שלך', 'מרפק שמאל פתוח יותר מהפוזה שלך'],
  elbR: ['מרפק ימין מכופף יותר מהפוזה שלך', 'מרפק ימין פתוח יותר מהפוזה שלך'],
  elbUpL: ['מרפק שמאל נמוך מהפוזה שלך', 'מרפק שמאל גבוה מהפוזה שלך'],
  elbUpR: ['מרפק ימין נמוך מהפוזה שלך', 'מרפק ימין גבוה מהפוזה שלך'],
  upL: ['יד שמאל נמוכה מהפוזה שלך', 'יד שמאל גבוהה מהפוזה שלך'],
  upR: ['יד ימין נמוכה מהפוזה שלך', 'יד ימין גבוהה מהפוזה שלך'],
  handL: ['יד שמאל קרובה מדי למותן', 'יד שמאל רחוקה מהמותן'],
  handR: ['יד ימין קרובה מדי למותן', 'יד ימין רחוקה מהמותן'],
  stance: ['הרגליים צרות מהפוזה שלך', 'הרגליים רחבות מהפוזה שלך'],
  wristsY: ['הידיים גבוהות מהפוזה שלך', 'הידיים נמוכות מהפוזה שלך'],
  wristsGap: ['הידיים קרובות מהפוזה שלך', 'הידיים רחוקות מהפוזה שלך'],
  headHands: ['הידיים קרובות לראש מהפוזה שלך', 'הידיים רחוקות מהראש מהפוזה שלך'],
};
const KEY_JOINTS: Record<string, number[]> = {
  abdL: J.elbL, abdR: J.elbR, elbL: J.elbL, elbR: J.elbR, elbUpL: J.elbL, elbUpR: J.elbR,
  upL: [LM.lWrist], upR: [LM.rWrist], handL: [LM.lWrist], handR: [LM.rWrist], stance: J.feet, wristsY: J.hands, wristsGap: J.hands, headHands: J.hands,
};

export function refChecks(def: PoseDef, ref: PoseRef): HoldCheck[] {
  const keys = def.custom ? Object.keys(TOL) : def.keys;
  const out: HoldCheck[] = [];
  for (const k of keys) {
    const want = ref.m[k];
    const tol = TOL[k];
    if (!Number.isFinite(want) || tol == null) continue;
    const [lo, hi] = KEY_NAME[k];
    out.push(chk(`ref_${k}_lo`, lo, lo, KEY_JOINTS[k] ?? [], (a) => a[k] < want - tol));
    out.push(chk(`ref_${k}_hi`, hi, hi, KEY_JOINTS[k] ?? [], (a) => a[k] > want + tol));
  }
  return out;
}

/** "my best pose" from the frames of the last moment: the average of each measure + the skeleton */
export function makeRef(frames: { m: Measure; raw: Pt[] }[]): PoseRef | null {
  if (frames.length < 3) return null;
  const m: Record<string, number> = {};
  for (const k of Object.keys(TOL)) {
    const xs = frames.map((f) => f.m.aux[k]).filter((x) => Number.isFinite(x));
    if (xs.length >= frames.length / 2) m[k] = xs.reduce((a, b) => a + b, 0) / xs.length;
  }
  const last = frames[frames.length - 1].raw;
  return { m, ghost: ghostOf(last), at: Date.now() };
}

/** the skeleton relative to the shoulders' middle, in torso lengths (drawn on the live body) */
export function ghostOf(raw: Pt[]): number[] {
  const shM = mid(raw[LM.lShoulder], raw[LM.rShoulder]);
  const T = Math.max(1, dist(shM, mid(raw[LM.lHip], raw[LM.rHip])));
  const out: number[] = [];
  for (let i = 0; i < 33; i++) {
    const p = raw[i];
    if (!p || p.v < SEEN) out.push(-99, -99);
    else out.push(Math.round(((p.x - shM.x) / T) * 1000) / 1000, Math.round(((p.y - shM.y) / T) * 1000) / 1000);
  }
  return out;
}

// ---------------------------------------------------------------- as a coach profile

const REQ = [LM.lShoulder, LM.rShoulder, LM.lElbow, LM.rElbow, LM.lWrist, LM.rWrist, LM.lHip, LM.rHip];

/** One pose as a "hold" profile: the clock runs while the pose is taken, "good" while no check fails. */
export function poseProfile(def: PoseDef, mirrored: boolean, ref?: PoseRef | null): ExerciseProfile {
  const checks = [...def.checks, ...(ref ? refChecks(def, ref) : [])];
  return {
    id: `pose_${def.id}`,
    kind: 'hold',
    version: '1.0',
    he: def.he,
    en: def.en,
    icon: '🏆',
    focus: 'סימטריה · גובה הזרועות · עמידה · זמן',
    muscles: [],
    equipment: '',
    group: 'פוזינג',
    plane: '',
    view: def.view === 'side' ? 'side' : 'front',
    anyView: true,
    // from the side the far arm hides behind the body: only the near side is needed
    sides: def.view === 'side' ? 'best' : 'both',
    placeHint: SIDE_FRONT,
    required: def.view === 'side' ? (s) => [idx(s, 'Shoulder'), idx(s, 'Elbow'), idx(s, 'Wrist'), idx(s, 'Hip')] : () => REQ,
    measure: (p) => poseMeasure(p, mirrored, def.view),
    posture: def.gate,
    rep: { start: 180, target: 90, minRepMs: 1000, outPhase: 'ecc' },
    primaryJoint: () => LM.rShoulder,
    primaryName: 'זווית הזרועות',
    holdChecks: checks,
    live: (m) => {
      const bad = checks.find((c) => c.bad(m));
      return { bad: bad ? bad.joints('R') : [] };
    },
    rules: [],
    cannot: POSING_CANNOT,
    match: /$^/,
    sources: ['IFBB – Men’s Bodybuilding rules (mandatory poses)'],
  };
}

/** a pose the user made up: only "my best pose" can check it */
export function customPoseDef(id: string, name: string): PoseDef {
  return { id, he: name, en: name, view: 'front', how: 'קח את הפוזה שלך. שמור אותה פעם אחת כ"הפוזה הכי טובה שלי" – ואז המאמן משווה אליה.', gate: () => null, checks: [lean], keys: [], custom: true };
}
