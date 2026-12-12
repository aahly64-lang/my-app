// Runs one set: picture quality → measurement → smoothing → rep detection → form rules.
// The screen feeds it frames and reads `snap` (cheap to copy) to draw.

import { OneEuro } from './filter';
import { ExerciseProfile, Measure, RepData } from './profiles';
import { assessQuality } from './quality';
import { RepCounter } from './reps';
import { ENGINE_VERSION, PoseFrame, Side, upright } from './types';

export interface RepResult {
  n: number;
  full: boolean;
  peak: number; // main angle at the turning point
  rom: number;
  maxP: number;
  outMs: number;
  backMs: number;
  holdMs: number;
  conf: number;
  issues: string[]; // rule ids
  unsure: string[]; // rule ids that couldn't be judged for this rep
  at: number; // ms since the set started
}

export interface CoachSetResult {
  id: string;
  at: number; // epoch ms
  ex: string;
  profileVersion: string;
  engineVersion: string;
  reps: RepResult[];
  full: number;
  partial: number;
  durationMs: number; // first rep start → last rep end
  avgRepMs: number;
  avgOutMs: number;
  avgBackMs: number;
  conf: number;
  issues: { id: string; label: string; reps: number[] }[];
  notes: string[]; // set-level findings
  cannot: string[];
  weight?: number;
  entryId?: string; // saved in the workout log
}

export interface Snap {
  count: number;
  full: number;
  partial: number;
  quality: string | null; // null = picture OK
  posture: string | null;
  ready: boolean; // start position recognised – counting is on
  angle: number | null;
  side: Side | null;
  bad: number[];
  labels: { i: number; t: string; bad: boolean }[];
  cue: string | null; // last form hint (shown on screen)
  cueAt: number;
  stalled: boolean;
}

export type RepEvent = { rep: RepResult; cues: string[] };

export class SetAnalyzer {
  private counter: RepCounter;
  private filt = new OneEuro(1.2, 0.02);
  private auxFilt: Record<string, OneEuro> = {};
  private side: Side | null = null;
  private reps: RepResult[] = [];
  private repData: RepData[] = [];
  private t0 = 0;
  private confSum = 0;
  private confN = 0;
  snap: Snap = {
    count: 0,
    full: 0,
    partial: 0,
    quality: 'מחפש אותך…',
    posture: null,
    ready: false,
    angle: null,
    side: null,
    bad: [],
    labels: [],
    cue: null,
    cueAt: 0,
    stalled: false,
  };

  constructor(public prof: ExerciseProfile) {
    this.counter = new RepCounter({ start: prof.rep.start, target: prof.rep.target, minRepMs: prof.rep.minRepMs });
  }

  /** Feed one frame. Returns a rep event when a rep was just completed. */
  push(f: PoseFrame): RepEvent | null {
    if (!this.t0) this.t0 = f.t;
    const q = assessQuality(f, this.prof, this.side);
    const s = this.snap;
    s.quality = q.msg;
    if (!q.ok || !f.pts || !q.side) {
      this.counter.miss(f.t);
      s.ready = this.counter.state !== 'wait';
      s.bad = [];
      s.labels = [];
      s.angle = null;
      return null;
    }
    if (q.side !== this.side) {
      this.side = q.side;
      this.filt.reset();
      this.auxFilt = {};
    }
    s.side = q.side;
    const raw = this.prof.measure(upright(f.pts, f.rot), q.side);
    if (!raw || !Number.isFinite(raw.primary)) {
      this.counter.miss(f.t);
      return null;
    }
    const m: Measure = { primary: this.filt.next(raw.primary, f.t), aux: {} };
    for (const k of Object.keys(raw.aux)) {
      if (!this.auxFilt[k]) this.auxFilt[k] = new OneEuro(1.5, 0.02);
      m.aux[k] = this.auxFilt[k].next(raw.aux[k], f.t);
    }
    s.angle = m.primary;
    s.posture = this.prof.posture(m);
    if (s.posture) {
      this.counter.miss(f.t);
      s.ready = false;
      s.bad = [];
      s.labels = [];
      return null;
    }
    this.confSum += q.conf;
    this.confN++;
    const live = this.prof.live?.(m, q.side);
    s.bad = live?.bad ?? [];
    s.labels = [{ i: this.prof.primaryJoint(q.side), t: `${Math.round(m.primary)}°`, bad: false }];
    if (live?.label) s.labels.push(live.label);
    const rep = this.counter.push(f.t, m.primary, m.aux, q.conf);
    s.ready = this.counter.state !== 'wait';
    s.stalled = this.counter.stalled;
    s.count = this.counter.count;
    s.full = this.counter.full;
    s.partial = this.counter.partial;
    if (!rep) return null;
    const issues: string[] = [];
    const unsure: string[] = [];
    const cues: string[] = [];
    for (const r of this.prof.rules) {
      const v = r.check(rep);
      if (v === null) unsure.push(r.id);
      else if (v) {
        issues.push(r.id);
        cues.push(r.cue);
      }
    }
    const res: RepResult = {
      n: rep.n,
      full: rep.full,
      peak: Math.round(rep.peak),
      rom: Math.round(rep.rom),
      maxP: Math.round(rep.maxP * 100) / 100,
      outMs: rep.outMs,
      backMs: rep.backMs,
      holdMs: rep.holdMs,
      conf: Math.round(rep.conf * 100) / 100,
      issues,
      unsure,
      at: rep.start - this.t0,
    };
    this.reps.push(res);
    this.repData.push(rep);
    if (cues.length) {
      s.cue = cues[0];
      s.cueAt = f.t;
    }
    return { rep: res, cues };
  }

  finish(id: string, at: number): CoachSetResult {
    const reps = this.reps;
    const avg = (xs: number[]) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : 0);
    const issues = this.prof.rules
      .map((r) => ({ id: r.id, label: r.label, reps: reps.filter((x) => x.issues.includes(r.id)).map((x) => x.n) }))
      .filter((x) => x.reps.length);
    const notes: string[] = [];
    if (reps.length >= 6) {
      const first = avg(reps.slice(0, 3).map((r) => r.rom));
      const last = avg(reps.slice(-3).map((r) => r.rom));
      if (first > 0 && last < first * 0.88) notes.push(`הטווח התקצר לקראת סוף הסט (${first}° בהתחלה, ${last}° בסוף)`);
      const firstD = avg(reps.slice(0, 3).map((r) => r.outMs + r.backMs));
      const lastD = avg(reps.slice(-3).map((r) => r.outMs + r.backMs));
      if (firstD > 0 && lastD > firstD * 1.4) notes.push('החזרות האחרונות היו איטיות יותר – סימן לעייפות');
    }
    if (reps.length >= 4) {
      const d = reps.map((r) => r.outMs + r.backMs);
      const mean = d.reduce((a, b) => a + b, 0) / d.length;
      const sd = Math.sqrt(d.reduce((a, b) => a + (b - mean) ** 2, 0) / d.length);
      if (mean > 0 && sd / mean < 0.15) notes.push('קצב אחיד בין החזרות ✓');
    }
    if (reps.some((r) => r.holdMs >= 700)) notes.push('היו עצירות באמצע חזרה');
    const unsure = this.prof.rules.filter((r) => reps.length > 0 && reps.every((x) => x.unsure.includes(r.id))).map((r) => r.label);
    return {
      id,
      at,
      ex: this.prof.id,
      profileVersion: this.prof.version,
      engineVersion: ENGINE_VERSION,
      reps,
      full: reps.filter((r) => r.full).length,
      partial: reps.filter((r) => !r.full).length,
      durationMs: reps.length ? reps[reps.length - 1].at + reps[reps.length - 1].outMs + reps[reps.length - 1].backMs - reps[0].at : 0,
      avgRepMs: avg(reps.map((r) => r.outMs + r.backMs)),
      avgOutMs: avg(reps.map((r) => r.outMs)),
      avgBackMs: avg(reps.map((r) => r.backMs)),
      conf: this.confN ? Math.round((this.confSum / this.confN) * 100) / 100 : 0,
      issues,
      notes,
      cannot: [...this.prof.cannot, ...unsure.map((l) => `${l} (הזיהוי לא היה בטוח מספיק)`)],
    };
  }
}
