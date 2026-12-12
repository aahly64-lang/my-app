// AI coach (1.44.0) – shared types. The engine (everything in src/coach except the *.tsx screens)
// has no React / native imports, so it can be tested with synthetic landmark sequences.

/** One landmark in pixels of the upright camera frame (mirrored for the front camera). */
export interface Pt {
  x: number;
  y: number;
  z: number; // MediaPipe relative depth (scaled like x) – rough, not used for decisions
  v: number; // visibility 0..1
}

/** One analysed camera frame. pts = null when no person was found. */
export interface PoseFrame {
  t: number; // ms
  pts: Pt[] | null;
  w: number;
  h: number;
  lum: number; // average brightness 0..255
  rot?: number; // how the phone is held: 0 portrait, 90 left side up, 180, 270 right side up
}

/** Turns screen coordinates so that "up" is up in the real world (the phone may lie on its side). */
export function upright(pts: Pt[], rot: number | undefined): Pt[] {
  switch (rot) {
    case 90:
      return pts.map((p) => ({ ...p, x: -p.y, y: p.x }));
    case 180:
      return pts.map((p) => ({ ...p, x: -p.x, y: -p.y }));
    case 270:
      return pts.map((p) => ({ ...p, x: p.y, y: -p.x }));
    default:
      return pts;
  }
}

/** MediaPipe Pose Landmarker indices (33 points). */
export const LM = {
  nose: 0,
  lEar: 7,
  rEar: 8,
  lShoulder: 11,
  rShoulder: 12,
  lElbow: 13,
  rElbow: 14,
  lWrist: 15,
  rWrist: 16,
  lIndex: 19,
  rIndex: 20,
  lHip: 23,
  rHip: 24,
  lKnee: 25,
  rKnee: 26,
  lAnkle: 27,
  rAnkle: 28,
  lHeel: 29,
  rHeel: 30,
  lFoot: 31,
  rFoot: 32,
} as const;

export type Side = 'L' | 'R';

/** Landmark index of a joint on one side. */
export function idx(side: Side, joint: 'Shoulder' | 'Elbow' | 'Wrist' | 'Hip' | 'Knee' | 'Ankle'): number {
  return (LM as Record<string, number>)[(side === 'L' ? 'l' : 'r') + joint];
}

export const ENGINE_VERSION = '1.0';
