import { Pt } from './types';

const DEG = 180 / Math.PI;

/** Angle ABC at B, in degrees (0..180), in the image plane. */
export function angle(a: Pt, b: Pt, c: Pt): number {
  const v1x = a.x - b.x;
  const v1y = a.y - b.y;
  const v2x = c.x - b.x;
  const v2y = c.y - b.y;
  const n = Math.hypot(v1x, v1y) * Math.hypot(v2x, v2y);
  if (n === 0) return NaN;
  const cos = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / n));
  return Math.acos(cos) * DEG;
}

export function dist(a: Pt, b: Pt): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function mid(a: Pt, b: Pt): Pt {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2, v: Math.min(a.v, b.v) };
}

/** Angle of the segment from -> to away from vertical (0 = straight up/down, 90 = horizontal). */
export function fromVertical(from: Pt, to: Pt): number {
  const dx = Math.abs(to.x - from.x);
  const dy = Math.abs(to.y - from.y);
  return Math.atan2(dx, dy) * DEG;
}

/** Signed lean of the segment from -> to (degrees, + = top leaning to +x). */
export function signedLean(bottom: Pt, top: Pt): number {
  return Math.atan2(top.x - bottom.x, bottom.y - top.y) * DEG;
}

/**
 * Signed distance of p from the line a-b, as a fraction of |ab|.
 * Positive = p is lower in the image (larger y) than the line.
 */
export function offLine(a: Pt, b: Pt, p: Pt): number {
  const len = dist(a, b);
  if (len === 0) return 0;
  // cross product gives the perpendicular distance; orient it so + points down the image
  let d = ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) / len;
  if (b.x < a.x) d = -d;
  return d / len;
}
