// Is the picture good enough to judge? No feedback is given from a frame that fails these checks.

import { dist } from './geometry';
import { ExerciseProfile } from './profiles';
import { LM, PoseFrame, Pt, Side } from './types';

export interface Quality {
  ok: boolean;
  msg: string | null; // what the user should do
  side: Side | null;
  conf: number; // mean visibility of the needed joints
}

const PART: Record<number, string> = {
  [LM.lShoulder]: 'הכתפיים',
  [LM.rShoulder]: 'הכתפיים',
  [LM.lElbow]: 'המרפקים',
  [LM.rElbow]: 'המרפקים',
  [LM.lWrist]: 'כפות הידיים',
  [LM.rWrist]: 'כפות הידיים',
  [LM.lHip]: 'האגן',
  [LM.rHip]: 'האגן',
  [LM.lKnee]: 'הברכיים',
  [LM.rKnee]: 'הברכיים',
  [LM.lAnkle]: 'הקרסוליים',
  [LM.rAnkle]: 'הקרסוליים',
  [LM.lFoot]: 'כפות הרגליים',
  [LM.rFoot]: 'כפות הרגליים',
  [LM.lEar]: 'הראש',
  [LM.rEar]: 'הראש',
  [LM.lIndex]: 'האצבעות',
  [LM.rIndex]: 'האצבעות',
  [LM.nose]: 'הראש',
};

const inFrame = (p: Pt, w: number, h: number) => p.x > w * 0.01 && p.x < w * 0.99 && p.y > h * 0.01 && p.y < h * 0.99;
const seen = (p: Pt, w: number, h: number) => p.v >= 0.5 && inFrame(p, w, h);

export function sideScore(f: PoseFrame, prof: ExerciseProfile, s: Side): number {
  const pts = f.pts!;
  const req = prof.required(s);
  return req.reduce((n, i) => n + pts[i].v, 0) / req.length;
}

export function assessQuality(f: PoseFrame, prof: ExerciseProfile, prevSide: Side | null): Quality {
  if (f.lum < 28) return { ok: false, msg: 'התאורה חלשה – הדלק אור', side: null, conf: 0 };
  if (!f.pts) return { ok: false, msg: 'לא רואים אותך – היכנס לתמונה', side: null, conf: 0 };
  const pts = f.pts;
  let side: Side = 'R';
  if (prof.sides === 'best') {
    const l = sideScore(f, prof, 'L');
    const r = sideScore(f, prof, 'R');
    // keep the current side unless the other one is clearly better (no flicker)
    side = prevSide && Math.abs(l - r) < 0.15 ? prevSide : l > r ? 'L' : 'R';
  }
  const req = prof.required(side);
  const conf = req.reduce((n, i) => n + pts[i].v, 0) / req.length;
  const missing = req.filter((i) => !seen(pts[i], f.w, f.h));
  if (missing.length) {
    const names = Array.from(new Set(missing.map((i) => PART[i]).filter(Boolean)));
    const atEdge = missing.some((i) => pts[i].v >= 0.3 && !inFrame(pts[i], f.w, f.h));
    const head = missing.length >= req.length / 2 || atEdge ? 'התרחק מעט מהמצלמה' : 'זוז למרכז התמונה';
    return { ok: false, msg: `${head} – לא רואים את ${names.join(' ו')}`, side, conf };
  }
  // camera angle: from the side the shoulders overlap, from the front they are far apart
  const sh = dist(pts[LM.lShoulder], pts[LM.rShoulder]);
  const hipMid = { x: (pts[LM.lHip].x + pts[LM.rHip].x) / 2, y: (pts[LM.lHip].y + pts[LM.rHip].y) / 2, z: 0, v: 1 };
  const shMid = { x: (pts[LM.lShoulder].x + pts[LM.rShoulder].x) / 2, y: (pts[LM.lShoulder].y + pts[LM.rShoulder].y) / 2, z: 0, v: 1 };
  const torso = dist(hipMid, shMid);
  if (torso > 0 && !prof.anyView) {
    const ratio = sh / torso;
    if (prof.view === 'side' && ratio > 0.6) return { ok: false, msg: 'נדרש צילום מהצד – סובב את הגוף או את הטלפון', side, conf };
    if (prof.view === 'front' && ratio < 0.4) return { ok: false, msg: 'עמוד עם הפנים למצלמה', side, conf };
  }
  if (conf < 0.55) return { ok: false, msg: 'הזיהוי לא בטוח – שפר תאורה או התרחק מעט', side, conf };
  return { ok: true, msg: null, side, conf };
}
