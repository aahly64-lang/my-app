// Repetition detection: a small state machine on the smoothed main angle.
//  wait   → the start position must be held briefly before the first rep (no counting of random moves)
//  ready  → at the start position
//  out    → moving toward the target; the furthest point and its time are kept
//  back to the start position → the rep is complete: full (target reached) or partial (≥ 40% of the way)
// Hysteresis between leaving (22%) and returning (15%) prevents double counting.

import { RepData, RepSample } from './profiles';

export interface RepCfg {
  start: number;
  target: number;
  minRepMs: number;
}

type State = 'wait' | 'ready' | 'out';

const LEAVE = 0.22;
const RETURN = 0.15;
const PARTIAL = 0.4;
const HOLD_START_MS = 300;
const LOST_MS = 1500;
const MAX_REP_MS = 15000;
const STILL = 0.04; // progress change that counts as movement
const STILL_MS = 700;

export class RepCounter {
  state: State = 'wait';
  count = 0;
  full = 0;
  partial = 0;
  private readySince = 0;
  private lastStartT = 0;
  private lastGood = 0;
  private maxP = 0;
  private peakT = 0;
  private peak = 0;
  private minA = Infinity;
  private maxA = -Infinity;
  private samples: RepSample[] = [];
  private confSum = 0;
  private confN = 0;
  private moveP = 0;
  private moveT = 0;
  private restA = NaN;
  /** mid-rep pause longer than 2.5 s (not at the turning point) */
  stalled = false;

  constructor(private cfg: RepCfg) {}

  progress(a: number): number {
    return (a - this.cfg.start) / (this.cfg.target - this.cfg.start);
  }

  /** No usable frame at time t. */
  miss(t: number) {
    if (this.state === 'out' && t - this.lastGood > LOST_MS) this.abort();
    else if (this.state === 'ready' && t - this.lastGood > LOST_MS) this.state = 'wait';
  }

  private abort() {
    this.state = 'wait';
    this.readySince = 0;
    this.samples = [];
  }

  /** A good frame. Returns the rep when one has just been completed. */
  push(t: number, a: number, aux: Record<string, number>, conf: number): RepData | null {
    this.lastGood = t;
    const p = this.progress(a);
    if (this.state === 'wait') {
      if (p < RETURN) {
        if (!this.readySince) this.readySince = t;
        if (t - this.readySince >= HOLD_START_MS) {
          this.state = 'ready';
          this.lastStartT = t;
          this.restA = a;
        }
      } else this.readySince = 0;
      return null;
    }
    if (this.state === 'ready') {
      if (p < RETURN) {
        this.lastStartT = t;
        // the start position = the point furthest from the target while waiting
        if (!Number.isFinite(this.restA) || p < this.progress(this.restA)) this.restA = a;
        return null;
      }
      if (p > LEAVE) {
        this.state = 'out';
        this.maxP = p;
        this.peakT = t;
        this.peak = a;
        this.minA = a;
        this.maxA = a;
        this.samples = [{ t, primary: a, aux }];
        this.confSum = conf;
        this.confN = 1;
        this.moveP = p;
        this.moveT = t;
        this.stalled = false;
      }
      return null;
    }
    // out
    this.samples.push({ t, primary: a, aux });
    this.confSum += conf;
    this.confN++;
    this.minA = Math.min(this.minA, a);
    this.maxA = Math.max(this.maxA, a);
    if (p > this.maxP) {
      this.maxP = p;
      this.peakT = t;
      this.peak = a;
    }
    if (Math.abs(p - this.moveP) > STILL) {
      this.moveP = p;
      this.moveT = t;
      this.stalled = false;
    } else if (t - this.moveT > 2500 && this.maxP > 0.3 && p < this.maxP - 0.1) {
      this.stalled = true;
    }
    if (t - this.lastStartT > MAX_REP_MS) {
      this.abort();
      return null;
    }
    if (p >= RETURN) return null;
    // back at the start position: the rep is complete
    const start = this.lastStartT;
    const restA = Number.isFinite(this.restA) ? this.restA : this.cfg.start;
    this.restA = a;
    this.state = 'ready';
    this.readySince = t;
    this.lastStartT = t;
    if (t - start < this.cfg.minRepMs || this.maxP < PARTIAL) return null; // jitter / a small move
    const full = this.maxP >= 1;
    this.count++;
    if (full) this.full++;
    else this.partial++;
    return {
      n: this.count,
      full,
      start,
      peakT: this.peakT,
      end: t,
      outMs: this.peakT - start,
      backMs: t - this.peakT,
      holdMs: holdTime(this.samples, this.cfg),
      maxP: this.maxP,
      peak: this.peak,
      rom: this.maxA - this.minA,
      conf: this.confN ? this.confSum / this.confN : 0,
      restA,
      samples: this.samples,
    };
  }
}

/** Time spent without movement inside the rep (≥ 0.7 s stretches). */
function holdTime(samples: RepSample[], cfg: RepCfg): number {
  const span = cfg.target - cfg.start;
  let total = 0;
  let i = 0;
  while (i < samples.length) {
    let j = i;
    while (j + 1 < samples.length && Math.abs((samples[j + 1].primary - samples[i].primary) / span) < STILL) j++;
    const d = samples[j].t - samples[i].t;
    if (d >= STILL_MS) total += d;
    i = j + 1;
  }
  return total;
}
