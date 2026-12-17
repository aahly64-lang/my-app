// Engine tests on synthetic landmark sequences (no camera needed).
// Run:  npx tsc --outDir /tmp/coach-test --module commonjs --target es2019 --skipLibCheck src/coach/coachTest.ts && node /tmp/coach-test/coachTest.js

import { SetAnalyzer } from './analyzer';
import { learnCustom, customProfile } from './custom';
import { Voice, secWord } from './feedback';
import { setScore } from './score';
import { calibFrom } from './calib';
import { workoutSteps } from './workout';
import { OneEuro } from './filter';
import { angle } from './geometry';
import { PROFILES, profileOf } from './profiles';
import { COACH_GROUPS, searchProfiles } from './catalog';
import { AREAS, GUIDED, INJURIES, doseText, injuryOf, rehabEx, stageMinutes } from './rehab';
import { COMMON, howTo } from './howto';
import { profileForName } from './workout';
import { LM, PoseFrame, Pt } from './types';
import { POSES, makeRef, poseMeasure, poseProfile } from './posing';

let failed = 0;
let passed = 0;
function expect(name: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) passed++;
  else {
    failed++;
    console.log(`✗ ${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
  }
}
function near(name: string, got: number, want: number, tol: number) {
  if (Math.abs(got - want) <= tol) passed++;
  else {
    failed++;
    console.log(`✗ ${name}: got ${got}, want ${want} ±${tol}`);
  }
}

// deterministic noise
let seed = 7;
const rnd = () => {
  seed = (seed * 16807) % 2147483647;
  return (seed / 2147483647) * 2 - 1;
};
const P = (x: number, y: number, v = 0.95, noise = 1.5): Pt => ({ x: x + rnd() * noise, y: y + rnd() * noise, z: 0, v });

function blank(): Pt[] {
  return Array.from({ length: 33 }, () => ({ x: 500, y: 500, z: 0, v: 0.1 }));
}
/** side view: the right side is seen, the left one hides behind it */
function side(pts: Pt[], j: Record<string, [number, number]>) {
  const map: Record<string, [number, number]> = {
    Shoulder: [LM.rShoulder, LM.lShoulder],
    Elbow: [LM.rElbow, LM.lElbow],
    Wrist: [LM.rWrist, LM.lWrist],
    Hip: [LM.rHip, LM.lHip],
    Knee: [LM.rKnee, LM.lKnee],
    Ankle: [LM.rAnkle, LM.lAnkle],
  };
  for (const k of Object.keys(j)) {
    const [r, l] = map[k];
    pts[r] = P(j[k][0], j[k][1]);
    pts[l] = P(j[k][0] + 6, j[k][1] + 4, 0.4);
  }
  return pts;
}

/** angle path of one rep: from → to → from, `ms` long */
function repPath(from: number, to: number, ms: number, fps = 30): number[] {
  const n = Math.round((ms / 1000) * fps);
  return Array.from({ length: n }, (_, i) => from + (to - from) * Math.sin((Math.PI * i) / (n - 1)));
}
const hold = (a: number, ms: number, fps = 30) => Array.from({ length: Math.round((ms / 1000) * fps) }, () => a);

function run(exId: string, frames: PoseFrame[]) {
  const an = new SetAnalyzer(profileOf(exId));
  for (const f of frames) an.push(f);
  return an.finish('t', 0);
}

// ---------------------------------------------------------------- geometry & filter
expect('angle 90', Math.round(angle({ x: 0, y: -1, z: 0, v: 1 }, { x: 0, y: 0, z: 0, v: 1 }, { x: 1, y: 0, z: 0, v: 1 })), 90);
expect('angle 180', Math.round(angle({ x: -1, y: 0, z: 0, v: 1 }, { x: 0, y: 0, z: 0, v: 1 }, { x: 1, y: 0, z: 0, v: 1 })), 180);
{
  const f = new OneEuro(1.2, 0.02);
  let out = 0;
  for (let i = 0; i < 60; i++) out = f.next(100 + (i % 2 ? 3 : -3), i * 33);
  near('one-euro smooths ±3 jitter', out, 100, 1.5);
}

// ---------------------------------------------------------------- push-ups
function pushFrame(t: number, theta: number, sag = 0, rot = 0): PoseFrame {
  const L = 150;
  const d = Math.sqrt(2 * L * L - 2 * L * L * Math.cos((theta * Math.PI) / 180));
  const wr: [number, number] = [300, 800];
  const sh: [number, number] = [300, 800 - d];
  const el: [number, number] = [300 + Math.sqrt(Math.max(0, L * L - (d / 2) ** 2)), 800 - d / 2];
  const ank: [number, number] = [900, 790];
  const hip: [number, number] = [600, sh[1] + (ank[1] - sh[1]) * 0.5 + sag * 600];
  const knee: [number, number] = [750, (hip[1] + ank[1]) / 2];
  let pts = side(blank(), { Shoulder: sh, Elbow: el, Wrist: wr, Hip: hip, Knee: knee, Ankle: ank });
  // the phone on its side (90 = left side up): the screen shows the world turned
  if (rot === 90) pts = pts.map((p) => ({ ...p, x: p.y, y: 1000 - p.x }));
  return { t, pts, w: 1000, h: 1000, lum: 120, rot };
}
function pushSet(opts: { rot?: number } = {}) {
  const frames: PoseFrame[] = [];
  let t = 0;
  const add = (a: number, sag = 0) => frames.push(pushFrame((t += 33), a, sag, opts.rot ?? 0));
  hold(165, 1000).forEach((a) => add(a));
  for (let r = 1; r <= 10; r++) {
    const bottom = r === 7 || r === 10 ? 118 : 82;
    const ms = r === 4 ? 1200 : 2000;
    repPath(165, bottom, ms).forEach((a) => add(a, r === 9 ? 0.16 : 0));
    hold(165, 300).forEach((a) => add(a));
  }
  return frames;
}
{
  const s = run('pushup', pushSet());
  expect('push-ups: count', s.reps.length, 10);
  expect('push-ups: full', s.full, 8);
  expect('push-ups: partial reps', s.reps.filter((r) => !r.full).map((r) => r.n), [7, 10]);
  expect('push-ups: shallow', s.issues.find((i) => i.id === 'shallow')?.reps, [7, 10]);
  expect('push-ups: sag only on rep 9', s.issues.find((i) => i.id === 'sag')?.reps, [9]);
  expect('push-ups: no pike', s.issues.find((i) => i.id === 'pike'), undefined);
  near('push-ups: rep 1 depth ≈82°', s.reps[0].peak, 82, 6);
  near('push-ups: rep 4 fast (1.2 s)', s.reps[3].outMs + s.reps[3].backMs, 1200, 250);
}
{
  const s = run('pushup', pushSet({ rot: 90 }));
  expect('push-ups, phone on its side: count', s.reps.length, 10);
  expect('push-ups, phone on its side: sag on 9', s.issues.find((i) => i.id === 'sag')?.reps, [9]);
}
{
  // standing still at the top with jitter: no reps
  const frames: PoseFrame[] = [];
  for (let i = 0; i < 300; i++) frames.push(pushFrame(i * 33, 160 + rnd() * 4));
  expect('push-ups: jitter → 0 reps', run('pushup', frames).reps.length, 0);
}
{
  // standing upright (not in push-up position): nothing is counted
  const frames: PoseFrame[] = [];
  let t = 0;
  for (let r = 0; r < 5; r++)
    repPath(165, 80, 2000).forEach((a) => {
      const f = pushFrame((t += 33), a);
      f.pts = f.pts!.map((p) => ({ ...p, x: p.y, y: p.x })); // body vertical
      frames.push(f);
    });
  expect('push-ups: arm moves while standing → 0 reps', run('pushup', frames).reps.length, 0);
}
{
  // elbow hidden for 0.5 s mid-rep → still counted; hidden for 2.5 s → that rep is dropped
  const mk = (hideMs: number) => {
    const frames: PoseFrame[] = [];
    let t = 0;
    hold(165, 800).forEach((a) => frames.push(pushFrame((t += 33), a)));
    const path = repPath(165, 82, 2000);
    path.forEach((a, i) => {
      const f = pushFrame((t += 33), a);
      if (i > 20 && i < 20 + hideMs / 33) f.pts![LM.rElbow] = { ...f.pts![LM.rElbow], v: 0.1 };
      frames.push(f);
      if (i === 25 && hideMs > 2000) for (let k = 0; k < hideMs / 33; k++) frames.push({ ...pushFrame((t += 33), a), pts: null });
    });
    hold(165, 500).forEach((a) => frames.push(pushFrame((t += 33), a)));
    return run('pushup', frames).reps.length;
  };
  expect('push-ups: short occlusion keeps the rep', mk(500), 1);
  expect('push-ups: long occlusion drops the rep', mk(2500), 0);
}
{
  // not enough light → nothing judged
  const frames = pushSet().map((f) => ({ ...f, lum: 15 }));
  expect('push-ups: dark → 0 reps', run('pushup', frames).reps.length, 0);
}
{
  // person too close: wrists out of the frame → quality message, no reps
  const an = new SetAnalyzer(profileOf('pushup'));
  for (const f of pushSet().slice(0, 200)) {
    f.pts![LM.rWrist] = { ...f.pts![LM.rWrist], y: 1200, v: 0.6 };
    an.push(f);
  }
  expect('push-ups: out of frame message', (an.snap.quality ?? '').startsWith('התרחק'), true);
  expect('push-ups: out of frame → 0', an.snap.count, 0);
}

// ---------------------------------------------------------------- dumbbell curl
function curlFrame(t: number, theta: number, drift = 0, lean = 0): PoseFrame {
  const hip: [number, number] = [500, 700];
  const lr = (lean * Math.PI) / 180;
  const sh: [number, number] = [hip[0] + Math.sin(lr) * 300, hip[1] - Math.cos(lr) * 300];
  const dr = (drift * Math.PI) / 180 + lr;
  const el: [number, number] = [sh[0] + Math.sin(dr) * 150, sh[1] + Math.cos(dr) * 150];
  const ux = (sh[0] - el[0]) / 150;
  const uy = (sh[1] - el[1]) / 150;
  const th = (theta * Math.PI) / 180;
  const wx = ux * Math.cos(th) - uy * Math.sin(th);
  const wy = ux * Math.sin(th) + uy * Math.cos(th);
  const wr: [number, number] = [el[0] - wx * 140, el[1] + wy * 140];
  const pts = side(blank(), { Shoulder: sh, Elbow: el, Wrist: wr, Hip: hip, Knee: [500, 850], Ankle: [500, 980] });
  return { t, pts, w: 1000, h: 1000, lum: 120 };
}
{
  near('curl generator: elbow angle', angle(curlFrame(0, 70).pts![LM.rShoulder], curlFrame(0, 70).pts![LM.rElbow], curlFrame(0, 70).pts![LM.rWrist]), 70, 3);
  const frames: PoseFrame[] = [];
  let t = 0;
  hold(165, 800).forEach((a) => frames.push(curlFrame((t += 33), a)));
  for (let r = 1; r <= 8; r++) {
    const top = r === 6 ? 95 : 45;
    const n = Math.round(2.4 * 30);
    for (let i = 0; i < n; i++) {
      const k = Math.sin((Math.PI * i) / (n - 1));
      frames.push(curlFrame((t += 33), 165 + (top - 165) * k, r === 3 ? 45 * k : 0, r === 5 ? 14 * Math.sin((2 * Math.PI * i) / (n - 1)) : 0));
    }
    hold(165, 300).forEach((a) => frames.push(curlFrame((t += 33), a)));
  }
  const s = run('db_curl', frames);
  expect('curl: count', s.reps.length, 8);
  expect('curl: partial = rep 6', s.reps.filter((r) => !r.full).map((r) => r.n), [6]);
  expect('curl: elbow drift on rep 3', s.issues.find((i) => i.id === 'elbow')?.reps, [3]);
  expect('curl: swing on rep 5', s.issues.find((i) => i.id === 'swing')?.reps, [5]);
}

// ---------------------------------------------------------------- lateral raise
function raiseFrame(t: number, aL: number, aR: number, lean = 0): PoseFrame {
  const pts = blank();
  const lx = lean * 3;
  pts[LM.lHip] = P(580, 700);
  pts[LM.rHip] = P(420, 700);
  pts[LM.lShoulder] = P(600 + lx, 400);
  pts[LM.rShoulder] = P(400 + lx, 400);
  const arm = (sh: Pt, a: number, dir: number): [Pt, Pt] => {
    const r = (a * Math.PI) / 180;
    const el = P(sh.x + dir * Math.sin(r) * 130, sh.y + Math.cos(r) * 130);
    const wr = P(el.x + dir * Math.sin(r + 0.15) * 120, el.y + Math.cos(r + 0.15) * 120);
    return [el, wr];
  };
  [pts[LM.lElbow], pts[LM.lWrist]] = arm(pts[LM.lShoulder], aL, 1);
  [pts[LM.rElbow], pts[LM.rWrist]] = arm(pts[LM.rShoulder], aR, -1);
  return { t, pts, w: 1000, h: 1000, lum: 120 };
}
{
  const frames: PoseFrame[] = [];
  let t = 0;
  hold(12, 800).forEach((a) => frames.push(raiseFrame((t += 33), a, a)));
  for (let r = 1; r <= 6; r++) {
    const top = r === 5 ? 60 : 88;
    repPath(12, top, 2600).forEach((a) => frames.push(raiseFrame((t += 33), a, r === 3 ? 12 + (a - 12) * 0.62 : a)));
    hold(12, 300).forEach((a) => frames.push(raiseFrame((t += 33), a, a)));
  }
  const s = run('lateral_raise', frames);
  expect('raise: count', s.reps.length, 6);
  expect('raise: partial = rep 5', s.reps.filter((r) => !r.full).map((r) => r.n), [5]);
  expect('raise: asymmetry on rep 3', s.issues.find((i) => i.id === 'asym')?.reps, [3]);
  expect('raise: no swing', s.issues.find((i) => i.id === 'swing'), undefined);
}
{
  // side view while the profile needs the front → message, no reps
  const an = new SetAnalyzer(profileOf('lateral_raise'));
  for (let i = 0; i < 60; i++) {
    const f = raiseFrame(i * 33, 12, 12);
    f.pts![LM.lShoulder] = { ...f.pts![LM.rShoulder] };
    f.pts![LM.lHip] = { ...f.pts![LM.rHip] };
    an.push(f);
  }
  expect('raise: wrong camera angle message', an.snap.quality, 'עמוד עם הפנים למצלמה');
}

// ---------------------------------------------------------------- voice
{
  const said: string[] = [];
  const v = new Voice('rep', (x) => said.push(x));
  v.onRep(1, [], 0);
  v.onRep(2, ['רד לאט יותר'], 2000);
  v.onRep(3, ['רד לאט יותר'], 4000); // same hint again within 15 s → only the number
  v.onRep(4, [], 4500); // too soon after the previous message → silent
  expect('voice: messages', said, ['אחת', 'שתיים. רד לאט יותר', 'שלוש']);
  const quiet: string[] = [];
  const off = new Voice('end', (x) => quiet.push(x));
  off.onRep(1, ['x'], 0);
  off.onEnd(10, 8, 'רד עוד קצת', 5000);
  expect('voice: end-of-set only', quiet, ['הסט הסתיים. 10 חזרות, 8 מלאות. רד עוד קצת']);
}

// ---------------------------------------------------------------- 1.45.0: score, plank, new exercises, custom, calibration
{
  const s = run('pushup', pushSet());
  // 10 reps: 7 & 10 partial (−30 each), 9 sag (−12) → (8×100 + 2×70 − 12)/10 = 92.8
  near('score: push-up set', s.score ?? -1, 93, 1);
  expect('score: recomputed', setScore(s), s.score);
}
{
  // plank: 20 s straight, then 10 s sagging, then up
  const frames: PoseFrame[] = [];
  let t = 0;
  for (let i = 0; i < 30 * 30; i++) frames.push(pushFrame((t += 33), 165, i > 600 ? 0.16 : 0));
  const s = run('plank', frames);
  near('plank: held ≈30 s', (s.hold?.ms ?? 0) / 1000, 30, 1.5);
  near('plank: good form ≈20 s', (s.hold?.goodMs ?? 0) / 1000, 20, 1.5);
  expect('plank: sag found', s.hold?.issues.map((i) => i.id), ['sag']);
  near('plank: score ≈67', s.score ?? -1, 67, 4);
  expect('plank: no reps', s.reps.length, 0);
}
{
  // lunge (side view): knee 170 → 95
  const lf = (t: number, k: number, lean = 0): PoseFrame => {
    const hip: [number, number] = [500, 500];
    const r = (k * Math.PI) / 180;
    const knee: [number, number] = [500 + 200 * Math.sin((180 - k) * Math.PI / 360), 700 - 0];
    // place the ankle so that the hip-knee-ankle angle is k
    const ux = (hip[0] - knee[0]);
    const uy = (hip[1] - knee[1]);
    const l = Math.hypot(ux, uy);
    const ax = knee[0] + (ux * Math.cos(r) - uy * Math.sin(r)) / l * 200;
    const ay = knee[1] + (ux * Math.sin(r) + uy * Math.cos(r)) / l * 200;
    const lr = (lean * Math.PI) / 180;
    const sh: [number, number] = [hip[0] + Math.sin(lr) * 300, hip[1] - Math.cos(lr) * 300];
    return { t, pts: side(blank(), { Shoulder: sh, Elbow: [sh[0], sh[1] + 150], Wrist: [sh[0], sh[1] + 280], Hip: hip, Knee: knee, Ankle: [ax, ay] }), w: 1000, h: 1000, lum: 120 };
  };
  near('lunge generator: knee angle', angle(lf(0, 100).pts![LM.rHip], lf(0, 100).pts![LM.rKnee], lf(0, 100).pts![LM.rAnkle]), 100, 3);
  const frames: PoseFrame[] = [];
  let t = 0;
  hold(170, 800).forEach((a) => frames.push(lf((t += 33), a)));
  for (let r = 1; r <= 5; r++) {
    repPath(170, r === 2 ? 135 : 92, 2200).forEach((a) => frames.push(lf((t += 33), a, r === 4 ? 32 : 0)));
    hold(170, 300).forEach((a) => frames.push(lf((t += 33), a)));
  }
  const s = run('lunge', frames);
  expect('lunge: count', s.reps.length, 5);
  expect('lunge: partial = rep 2', s.reps.filter((r) => !r.full).map((r) => r.n), [2]);
  expect('lunge: lean on rep 4', s.issues.find((i) => i.id === 'lean')?.reps, [4]);
}
{
  // my own exercise: learn from 3 push-ups, then count 6 more with the learned profile
  const frames = pushSet().slice(0, 30 + 3 * 75);
  const res = learnCustom(frames, 'שכיבה שלי', 'side', 'custom_t');
  expect('custom: learned', res.ok, true);
  expect('custom: joint = elbow', res.ex?.joint, 'elbow');
  const an = new SetAnalyzer(customProfile(res.ex!));
  for (const f of pushSet()) an.push(f);
  expect('custom: counts the set', an.finish('c', 0).reps.length >= 8, true);
  const still: PoseFrame[] = [];
  for (let i = 0; i < 200; i++) still.push(pushFrame(i * 33, 160 + rnd() * 3));
  expect('custom: no movement → not learned', learnCustom(still, 'x', 'side', 'c2').ok, false);
}
{
  // calibration from a set whose start position is 150° and depth ≈100°
  const frames: PoseFrame[] = [];
  let t = 0;
  hold(150, 800).forEach((a) => frames.push(pushFrame((t += 33), a)));
  for (let r = 0; r < 5; r++) {
    repPath(150, 100, 2000).forEach((a) => frames.push(pushFrame((t += 33), a)));
    hold(150, 300).forEach((a) => frames.push(pushFrame((t += 33), a)));
  }
  const s = run('pushup', frames);
  const c = calibFrom(s);
  near('calib: start', c?.start ?? 0, 150, 5);
  near('calib: target', c?.target ?? 0, 104, 6);
}
{
  expect('secWord 10', secWord(10), 'עשר שניות');
  expect('secWord 70', secWord(70), 'דקה ועשר שניות');
  expect('secWord 120', secWord(120), 'שתי דקות');
  const w = workoutSteps({ name: 'א', exercises: [
    { name: 'שכיבות סמיכה', sets: 3, reps: '8-12' },
    { name: 'פלאנק', sets: 2, reps: '30 שניות' },
    { name: 'סקוואט', sets: 3, reps: '10' },
  ] });
  expect('workout: steps', w.steps.length, 8);
  expect('workout: reps = upper number', w.steps[0].reps, 12);
  expect('workout: plank seconds', w.steps[3].sec, 30);
  expect('workout: squat found (1.48.0)', w.skipped, []);
}
{
  const said: string[] = [];
  const v = new Voice('rep', (x) => said.push(x));
  v.quietCounts = true;
  v.onRep(1, [], 0);
  v.onRep(2, ['רד לאט יותר'], 2000);
  expect('voice: metronome mode says only hints', said, ['רד לאט יותר']);
}

// ---------------------------------------------------------------- 1.46.0: the catalogue
{
  expect('catalogue: 200+ exercises', PROFILES.length >= 200, true);
  expect('catalogue: unique ids', new Set(PROFILES.map((p) => p.id)).size, PROFILES.length);
  expect('catalogue: old ids kept', ['pushup', 'db_curl', 'lateral_raise', 'lunge', 'shoulder_press', 'db_row', 'pullup', 'dips', 'front_raise', 'crunch', 'plank'].every((id) => profileOf(id).id === id), true);
  const lost = PROFILES.filter((p) => profileForName(p.he)?.id !== p.id || profileForName(p.en)?.id !== p.id).map((p) => p.id);
  expect('catalogue: every name finds its own exercise', lost, []);
  // 1.48.0: squats are in (the app is for everyone, not only for Avi)
  expect('catalogue: squats 15+', PROFILES.filter((p) => /squat/i.test(p.en)).length >= 15, true);
  expect('match: squat', profileForName('סקוואט')?.id, 'squat');
  expect('match: barbell back squat', profileForName('סקוואט עם מוט')?.id, 'squat_bb');
  expect('match: goblet', profileForName('גובלט סקוואט עם קטלבל')?.id, 'squat_goblet');
  expect('match: sumo squat ≠ sumo deadlift', profileForName('סומו סקוואט')?.id, 'squat_sumo');
  expect('match: butterfly stretch ≠ chest fly', profileForName('מתיחת פרפר')?.id, 'stretch_butterfly');
  expect('match: TRX row', profileForName('חתירה ב-TRX')?.id, 'trx_row');
  expect('match: incline press', profileForName('לחיצת חזה בשיפוע עליון עם משקולות')?.id, 'incline_db');
  expect('match: diamond push-ups', profileForName('שכיבות סמיכה יהלום')?.id, 'pushup_diamond');
  expect('match: pushdown on the cable', profileForName('פשיטת מרפקים בפולי עליון')?.id, 'pushdown');
  expect('match: leg curl ≠ biceps curl', profileForName('כפיפת ברכיים בגומייה')?.id, 'leg_curl_band');
  expect('howto: every exercise has an explanation', PROFILES.filter((p) => !howTo(p.id)).map((p) => p.id), []);
  expect('common: every group shows 5–8 first', COACH_GROUPS.map((g) => PROFILES.filter((p) => p.group === g && COMMON.has(p.id)).length).every((n) => n >= 5 && n <= 8), true);
  expect('search: "פולי"', searchProfiles(PROFILES, 'פולי').slice(0, 1).map((p) => p.id), ['pulldown']);
  expect('search: "כבל יד אחורית" finds pushdowns', searchProfiles(PROFILES, 'כבל יד אחורית').some((p) => p.id === 'pushdown'), true);
}
{
  // bench press (lying, side view): 6 reps, rep 3 half-way
  const frame = (t: number, theta: number): PoseFrame => {
    const sh: [number, number] = [300, 600];
    const el: [number, number] = [300, 450];
    const r = (theta * Math.PI) / 180;
    const pts = side(blank(), { Shoulder: sh, Elbow: el, Wrist: [el[0] + 150 * Math.sin(r), el[1] + 150 * Math.cos(r)], Hip: [600, 610], Knee: [750, 560], Ankle: [900, 610] });
    return { t, pts, w: 1000, h: 1000, lum: 120 };
  };
  near('bench frame angle', angle(frame(0, 120).pts![LM.rShoulder], frame(0, 120).pts![LM.rElbow], frame(0, 120).pts![LM.rWrist]), 120, 4);
  const frames: PoseFrame[] = [];
  let t = 0;
  hold(160, 800).forEach((a) => frames.push(frame((t += 33), a)));
  for (let k = 1; k <= 6; k++) {
    repPath(160, k === 3 ? 120 : 80, 2200).forEach((a) => frames.push(frame((t += 33), a)));
    hold(160, 300).forEach((a) => frames.push(frame((t += 33), a)));
  }
  const s = run('bench_db', frames);
  expect('bench press: count', s.reps.length, 6);
  expect('bench press: shallow rep 3', s.issues.find((i) => i.id === 'shallow')?.reps, [3]);
}
{
  // jumping jacks (front): 12 fast reps
  const frames: PoseFrame[] = [];
  let t = 0;
  hold(25, 800).forEach((a) => frames.push(raiseFrame((t += 33), a, a)));
  for (let k = 0; k < 12; k++) repPath(25, 150, 700).forEach((a) => frames.push(raiseFrame((t += 33), a, a)));
  hold(25, 500).forEach((a) => frames.push(raiseFrame((t += 33), a, a)));
  expect('jumping jacks: count', run('jumping_jacks', frames).reps.length, 12);
}
{
  // wall sit: 20 s at 90°, then 10 s too high (125°)
  const frame = (t: number, knee: number): PoseFrame => {
    const kn: [number, number] = [560, 600];
    const phi = ((180 - knee) * Math.PI) / 180; // thigh points back to the hip, the shin hangs down
    const pts = side(blank(), { Shoulder: [400, 300], Hip: [400, 600], Knee: kn, Ankle: [kn[0] + 160 * Math.cos(phi), kn[1] + 160 * Math.sin(phi)] });
    return { t, pts, w: 1000, h: 1000, lum: 120 };
  };
  const frames: PoseFrame[] = [];
  let t = 0;
  for (let i = 0; i < 600; i++) frames.push(frame((t += 33), 90));
  for (let i = 0; i < 300; i++) frames.push(frame((t += 33), 125));
  const s = run('wall_sit', frames);
  near('wall sit: held ≈30 s', (s.hold?.ms ?? 0) / 1000, 30, 1.5);
  near('wall sit: good ≈20 s', (s.hold?.goodMs ?? 0) / 1000, 20, 1.5);
}

// ---------------------------------------------------------------- 1.48.0: squats, stretches
{
  // squat (side view): 5 reps, rep 2 only half-way down
  const frame = (t: number, knee: number): PoseFrame => {
    const kn: [number, number] = [560, 750];
    const an: [number, number] = [500, 900];
    const a0 = Math.atan2(an[1] - kn[1], an[0] - kn[0]);
    const a = a0 - (knee * Math.PI) / 180;
    const hip: [number, number] = [kn[0] + 160 * Math.cos(a), kn[1] + 160 * Math.sin(a)];
    const sh: [number, number] = [hip[0] + 250 * Math.sin(0.35), hip[1] - 250 * Math.cos(0.35)];
    const pts = side(blank(), { Shoulder: sh, Hip: hip, Knee: kn, Ankle: an, Elbow: [sh[0] + 40, sh[1] + 100], Wrist: [sh[0] + 90, sh[1] + 120] });
    return { t, pts, w: 1000, h: 1000, lum: 120 };
  };
  near('squat frame angle', angle(frame(0, 100).pts![LM.rHip], frame(0, 100).pts![LM.rKnee], frame(0, 100).pts![LM.rAnkle]), 100, 4);
  const frames: PoseFrame[] = [];
  let t = 0;
  hold(170, 800).forEach((a) => frames.push(frame((t += 33), a)));
  for (let k = 1; k <= 5; k++) {
    repPath(170, k === 2 ? 125 : 85, 2400).forEach((a) => frames.push(frame((t += 33), a)));
    hold(170, 300).forEach((a) => frames.push(frame((t += 33), a)));
  }
  const s = run('squat', frames);
  expect('squat: count', s.reps.length, 5);
  expect('squat: shallow rep 2', s.issues.find((i) => i.id === 'shallow')?.reps, [2]);
}
{
  // butterfly stretch (front): 10 s with knees low (90°), 5 s with knees high (50°), 3 s standing up (gate)
  const frame = (t: number, spread: number): PoseFrame => {
    const pts = blank();
    const set = (i: number, x: number, y: number) => (pts[i] = P(x, y));
    set(LM.lShoulder, 570, 300);
    set(LM.rShoulder, 430, 300);
    set(LM.lHip, 550, 600);
    set(LM.rHip, 450, 600);
    const h = ((spread / 2) * Math.PI) / 180;
    set(LM.lKnee, 500 + 150 * Math.sin(h), 600 + 150 * Math.cos(h));
    set(LM.rKnee, 500 - 150 * Math.sin(h), 600 + 150 * Math.cos(h));
    return { t, pts, w: 1000, h: 1000, lum: 120 };
  };
  const frames: PoseFrame[] = [];
  let t = 0;
  for (let i = 0; i < 300; i++) frames.push(frame((t += 33), 90));
  for (let i = 0; i < 150; i++) frames.push(frame((t += 33), 50));
  for (let i = 0; i < 90; i++) frames.push(frame((t += 33), 20));
  const s = run('stretch_butterfly', frames);
  near('butterfly: held ≈15 s', (s.hold?.ms ?? 0) / 1000, 15, 1);
  near('butterfly: good ≈10 s', (s.hold?.goodMs ?? 0) / 1000, 10, 1);
  expect('timer hold: any camera angle', profileOf('child_pose').anyView, true);
}

// ---------------------------------------------------------------- 1.48.0: posing
{
  // front double biceps, front camera (mirror): the user's left arm is on the left of the picture.
  // MediaPipe calls it "right" in a mirrored picture – the pose must go by the picture, not the label.
  const frame = (t: number, leftElbowDrop: number): PoseFrame => {
    const pts = blank();
    const set = (i: number, x: number, y: number) => (pts[i] = P(x, y, 0.95, 0.5));
    set(LM.rShoulder, 420, 300); // on the left of the picture
    set(LM.lShoulder, 580, 300);
    set(LM.rHip, 440, 600);
    set(LM.lHip, 560, 600);
    set(LM.rElbow, 290, 300 + leftElbowDrop);
    set(LM.rWrist, 300, 180 + leftElbowDrop);
    set(LM.lElbow, 710, 300);
    set(LM.lWrist, 700, 180);
    set(LM.rAnkle, 420, 950);
    set(LM.lAnkle, 580, 950);
    set(LM.nose, 500, 200);
    return { t, pts, w: 1000, h: 1000, lum: 120 };
  };
  const def = POSES.find((p) => p.id === 'front_double_bi')!;
  const m = poseMeasure(frame(0, 0).pts!, true, 'front')!;
  expect('pose: gate passes', def.gate(m), null);
  const low = poseMeasure(frame(0, 90).pts!, true, 'front')!;
  expect('pose: the low elbow is the user\'s left', def.checks.find((c) => c.bad(low))?.id, 'elbLowL');
  const back = poseMeasure(frame(0, 90).pts!, false, 'front')!;
  expect('pose: back camera (no mirror) → right', def.checks.find((c) => c.bad(back))?.id, 'elbLowR');
  // 6 s good, 3 s with the left elbow low
  const frames: PoseFrame[] = [];
  let t = 0;
  for (let i = 0; i < 180; i++) frames.push(frame((t += 33), 0));
  for (let i = 0; i < 90; i++) frames.push(frame((t += 33), 90));
  const an = new SetAnalyzer(poseProfile(def, true));
  for (const f of frames) an.push(f);
  const r = an.finish('p', 0);
  near('pose: held ≈9 s', (r.hold?.ms ?? 0) / 1000, 9, 0.6);
  near('pose: good ≈6 s', (r.hold?.goodMs ?? 0) / 1000, 6, 0.6);
  // "my best pose": the same pose with the arms lower than the saved one is flagged
  const ref = makeRef([0, 1, 2, 3].map((k) => ({ m: poseMeasure(frame(k, 0).pts!, true, 'front')!, raw: frame(k, 0).pts! })))!;
  expect('ref: ghost has 33 points', ref.ghost.length, 66);
  const withRef = poseProfile(def, true, ref);
  const lower = poseMeasure(frame(0, 40).pts!, true, 'front')!;
  expect('ref: lower elbow vs. my best pose', withRef.holdChecks!.some((c) => c.id === 'ref_elbUpL_lo' && c.bad(lower)), true);
  expect('poses: 18', POSES.length, 18);
}

// ---------------------------------------------------------------- 1.50.0: rehab by injury
{
  expect('rehab: 15+ injuries', INJURIES.length >= 15, true);
  expect('rehab: unique ids', new Set(INJURIES.map((x) => x.id)).size, INJURIES.length);
  const missing = INJURIES.flatMap((x) => x.stages.flatMap((s) => s.items.filter((it) => !rehabEx(it.ex)).map((it) => `${x.id}:${it.ex}`)));
  expect('rehab: every exercise exists', missing, []);
  const noHow = INJURIES.flatMap((x) => x.stages.flatMap((s) => s.items.filter((it) => !rehabEx(it.ex)?.how).map((it) => it.ex)));
  expect('rehab: every exercise has an explanation', noHow, []);
  expect('rehab: every injury has an area', INJURIES.every((x) => (AREAS as readonly string[]).includes(x.area)), true);
  expect('rehab: dose is reps or seconds', INJURIES.every((x) => x.stages.every((s) => s.items.every((it) => it.sets > 0 && (!!it.sec !== !!it.reps)))), true);
  const used = new Set(INJURIES.flatMap((x) => x.stages.flatMap((s) => s.items.map((it) => it.ex))));
  expect('rehab: every guided exercise is used', Object.keys(GUIDED).filter((id) => !used.has(id)), []);
  expect('rehab: guided ids are not camera ids', Object.keys(GUIDED).filter((id) => PROFILES.some((p) => p.id === id)), []);
  expect('rehab: tennis elbow stage 2 starts eccentric', injuryOf('tennis_elbow')?.stages[1].items[0].ex, 'wrist_ext_ecc');
  expect('rehab: dose text', doseText({ ex: 'x', sets: 2, reps: 10, hold: 5, each: true }), '2 × 10 · החזקה 5 שנ׳ · כל צד');
  expect('rehab: minutes', stageMinutes({ name: '', when: '', items: [{ ex: 'x', sets: 3, sec: 30 }] }) >= 1, true);
  expect('match: spanish squat', profileForName('סקוואט ספרדי')?.id, 'spanish_squat');
  expect('match: heel drop ≠ calf on a step', profileForName('הורדת עקב ממדרגה')?.id, 'heel_drop');
}

console.log(`${passed} passed, ${failed} failed`);
if (failed) throw new Error(`${failed} coach tests failed`);
