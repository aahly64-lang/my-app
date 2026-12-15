// Runs one set: picture quality → measurement → smoothing → rep detection → form rules.
// The screen feeds it frames and reads `snap` (cheap to copy) to draw.

import { OneEuro } from './filter';
import { ExerciseProfile, Measure, RepData } from './profiles';
import { setScore } from './score';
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
  restA?: number; // main angle at the start position (1.45.0)
}

/** A timed hold (plank) – 1.45.0 */
export interface HoldResult {
  ms: number; // time in position
  goodMs: number; // …of it in good form
  issues: { id: string; label: string; ms: number }[];
}

/** The skeleton of the set for the slow-motion replay (1.45.0): 13 points, ~12 frames a second. */
export interface SetTrace {
  t: number[]; // ms since the set started
  p: number[]; // per frame 13 × (x, y), rounded, upright; -1 = not seen
}
export const TRACE_POINTS = [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28];

/**
 * 1.48.0: what is needed to draw over the set's video – the camera's own (not turned) points,
 * 0..1 of the analysed picture, with the main angle and "a problem now" for every kept frame.
 */
export interface VideoTrace {
  T0: number; // phone clock (uptime ms) of the set's first frame – the video's clock is matched to it
  w: number; // the analysed picture
  h: number;
  t: number[]; // ms since T0
  xy: number[]; // 13 × (x, y) per frame, 0..1, -1 = not seen
  a: (number | null)[]; // main angle
  b: number[]; // 1 = a joint was red
  r: number[]; // how the phone was held (0/90/180/270)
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
  // 1.45.0
  name?: string; // the exercise name (custom exercises keep it even if deleted)
  hold?: HoldResult;
  score?: number | null; // technique 0..100
  source?: 'live' | 'video';
  goal?: string; // "10 חזרות" / "40 שנ'"
  calibrated?: boolean;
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
  holdMs: number; // hold exercises: time in position
  goodMs: number;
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
    holdMs: 0,
    goodMs: 0,
  };
  // hold exercises
  private holdLast = 0;
  private holdIssues = new Map<string, number>();
  private holdBad: string | null = null;
  // replay
  private trace: SetTrace = { t: [], p: [] };
  private traceLast = -1e9;
  /** 1.48.0: keep the video trace too (only while a video is recorded) */
  keepVideo = false;
  private vt: VideoTrace = { T0: 0, w: 0, h: 0, t: [], xy: [], a: [], b: [], r: [] };
  private vtLast = -1e9;

  constructor(public prof: ExerciseProfile) {
    this.counter = new RepCounter({ start: prof.rep.start, target: prof.rep.target, minRepMs: prof.rep.minRepMs });
  }

  /** Feed one frame. Returns a rep event when a rep was just completed. */
  push(f: PoseFrame): RepEvent | null {
    const ev = this.pushFrame(f);
    if (this.keepVideo) this.recordVideo(f);
    return ev;
  }

  private recordVideo(f: PoseFrame) {
    if (f.t - this.vtLast < 70 || this.vt.t.length > 4000) return;
    this.vtLast = f.t;
    const v = this.vt;
    if (!v.T0) v.T0 = this.t0 || f.t;
    if (f.w && f.h) {
      v.w = f.w;
      v.h = f.h;
    }
    v.t.push(f.t - v.T0);
    for (const i of TRACE_POINTS) {
      const p = f.pts?.[i];
      if (p && p.v >= 0.5 && f.w && f.h) v.xy.push(Math.round((p.x / f.w) * 1000) / 1000, Math.round((p.y / f.h) * 1000) / 1000);
      else v.xy.push(-1, -1);
    }
    const s = this.snap;
    v.a.push(s.quality || s.angle == null ? null : Math.round(s.angle));
    v.b.push(s.bad.length ? 1 : 0);
    v.r.push(f.rot ?? 0);
  }

  getVideoTrace(): VideoTrace {
    return this.vt;
  }

  private pushFrame(f: PoseFrame): RepEvent | null {
    if (!this.t0) this.t0 = f.t;
    this.record(f);
    const q = assessQuality(f, this.prof, this.side);
    const s = this.snap;
    s.quality = q.msg;
    if (!q.ok || !f.pts || !q.side) {
      this.counter.miss(f.t);
      s.ready = this.counter.state !== 'wait';
      s.bad = [];
      s.labels = [];
      s.angle = null;
      this.holdLast = 0;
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
      this.holdLast = 0;
      return null;
    }
    this.confSum += q.conf;
    this.confN++;
    const live = this.prof.live?.(m, q.side);
    s.bad = live?.bad ?? [];
    s.labels = [{ i: this.prof.primaryJoint(q.side), t: `${Math.round(m.primary)}°`, bad: false }];
    if (live?.label) s.labels.push(live.label);
    if (this.prof.kind === 'hold') return this.holdFrame(f.t, m, q.side);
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
      restA: Math.round(rep.restA),
    };
    this.reps.push(res);
    this.repData.push(rep);
    if (cues.length) {
      s.cue = cues[0];
      s.cueAt = f.t;
    }
    return { rep: res, cues };
  }

  /** Hold exercises: the clock runs only in position; time in bad form is kept per problem. */
  private holdFrame(t: number, m: Measure, side: Side): RepEvent | null {
    const s = this.snap;
    s.ready = true;
    const dt = this.holdLast ? Math.min(500, t - this.holdLast) : 0;
    this.holdLast = t;
    const bad = (this.prof.holdChecks ?? []).find((c) => c.bad(m));
    s.holdMs += dt;
    if (bad) this.holdIssues.set(bad.id, (this.holdIssues.get(bad.id) ?? 0) + dt);
    else s.goodMs += dt;
    if (bad && bad.id !== this.holdBad) {
      s.cue = bad.cue;
      s.cueAt = t;
    }
    this.holdBad = bad?.id ?? null;
    if (bad) s.bad = bad.joints(side);
    return null;
  }

  /** the current form problem of a hold (for the voice) */
  get holdCue(): string | null {
    return (this.prof.holdChecks ?? []).find((c) => c.id === this.holdBad)?.cue ?? null;
  }

  private record(f: PoseFrame) {
    if (f.t - this.traceLast < 80 || this.trace.t.length > 2400) return;
    this.traceLast = f.t;
    const pts = f.pts ? upright(f.pts, f.rot) : null;
    this.trace.t.push(f.t - this.t0);
    for (const i of TRACE_POINTS) {
      const p = pts?.[i];
      if (p && p.v >= 0.5) this.trace.p.push(Math.round(p.x), Math.round(p.y));
      else this.trace.p.push(-1, -1);
    }
  }

  getTrace(): SetTrace {
    return this.trace;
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
    const hold: HoldResult | undefined =
      this.prof.kind === 'hold'
        ? {
            ms: Math.round(this.snap.holdMs),
            goodMs: Math.round(this.snap.goodMs),
            issues: (this.prof.holdChecks ?? [])
              .map((c) => ({ id: c.id, label: c.label, ms: Math.round(this.holdIssues.get(c.id) ?? 0) }))
              .filter((x) => x.ms >= 1000),
          }
        : undefined;
    if (hold && hold.ms >= 20000) {
      // form in the last third vs the first two thirds is not tracked per time; a simple note
      if (hold.goodMs / hold.ms < 0.7) notes.push('חלק גדול מהזמן הגוף לא היה בקו ישר');
    }
    const res: CoachSetResult = {
      name: this.prof.he,
      hold,
      source: 'live',
      calibrated: undefined,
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
    res.score = setScore(res);
    return res;
  }
}
