// 🎞 Analysis of a gallery video (1.45.0): the native side finds the body in each frame,
// the same engine as the live camera counts and checks the reps.

import { newId } from '../storage';
import { CoachSetResult, SetAnalyzer, SetTrace } from './analyzer';
import { VideoPoses } from './PoseCamera';
import { ExerciseProfile } from './profiles';
import { PoseFrame, Pt } from './types';

export function analyzeVideoPoses(v: VideoPoses, prof: ExerciseProfile): { set: CoachSetResult; trace: SetTrace; found: number } {
  const an = new SetAnalyzer(prof);
  let found = 0;
  for (const f of v.frames) {
    let pts: Pt[] | null = null;
    if (f.lm.length >= 33 * 4) {
      found++;
      pts = new Array(33);
      for (let i = 0; i < 33; i++) pts[i] = { x: f.lm[i * 4], y: f.lm[i * 4 + 1], z: f.lm[i * 4 + 2], v: f.lm[i * 4 + 3] };
    }
    const frame: PoseFrame = { t: f.t, pts, w: v.w, h: v.h, lum: 128, rot: 0 };
    an.push(frame);
  }
  const set = an.finish(newId(), Date.now());
  set.source = 'video';
  return { set, trace: an.getTrace(), found };
}
