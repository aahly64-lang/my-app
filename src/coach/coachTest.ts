// Engine tests on synthetic landmark sequences (no camera needed).
// Run:  npx tsc --outDir /tmp/coach-test --module commonjs --target es2019 --skipLibCheck src/coach/coachTest.ts && node /tmp/coach-test/coachTest.js

import { SetAnalyzer } from './analyzer';
import { Voice } from './feedback';
import { OneEuro } from './filter';
import { angle } from './geometry';
import { profileOf } from './profiles';
import { LM, PoseFrame, Pt } from './types';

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

console.log(`${passed} passed, ${failed} failed`);
if (failed) throw new Error(`${failed} coach tests failed`);
