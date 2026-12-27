// 👣 Activity (steps, distance, calories, active minutes) for Claude / ChatGPT – board server 1.49.0.
// Pure functions (no database): index.ts loads the rows and calls these. Tested by scripts/test-activity.mjs.
//
// Where the numbers come from (all computed on the phone the same way the app shows them):
//   steps          – the phone's hardware step sensor, per hour, per day (StepCounter.kt). Measured.
//   distance_km    – steps × stride (the app's stride setting; else 41.5% of height; else 70 cm). Estimate.
//   active kcal    – km × 0.57 × weight kg (the app's formula; weight unknown → 70 kg). Estimate.
//   active minutes – per hour: (steps − 500) / 110, max 60; or walk mode's measured brisk time, the bigger. Estimate.
//   walking minutes– steps / 100 (the app's "דק' הליכה"). Estimate.
//   running / floors – only from "walk mode" sessions the user started (measured by the phone in that mode).
//   resting kcal   – Mifflin-St Jeor BMR from the nutrition profile (weight, height, age, sex), if filled in.
// Older app versions (≤1.48) sync only steps (+ hours for 14 days); then the server uses the same defaults
// the app uses when nothing is set, and says so in "assumptions".

export const KCAL_PER_KG_KM = 0.57;
export const DEFAULT_STRIDE_CM = 70;
export const DEFAULT_WEIGHT_KG = 70;
export const DEFAULT_GOAL = 8000;
export const WHO_WEEKLY_ACTIVE_MIN = 150;
export const MAX_SPAN_DAYS = 800; // the phone keeps 800 days

const DAY_NAMES = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
const YMD = /^\d{4}-\d{2}-\d{2}$/;

export function addDays(ymd: string, n: number): string {
  const d = new Date(ymd + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export const weekday = (ymd: string) => new Date(ymd + 'T12:00:00Z').getUTCDay();
export const weekStart = (ymd: string) => addDays(ymd, -weekday(ymd)); // Sunday (Israeli week)
const monthStart = (ymd: string) => ymd.slice(0, 8) + '01';
function monthEnd(ymd: string) {
  const d = new Date(ymd + 'T12:00:00Z');
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
}
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 86400000);
export function validYmd(s: unknown): s is string {
  if (typeof s !== 'string' || !YMD.test(s)) return false;
  const d = new Date(s + 'T12:00:00Z');
  return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}
const r2 = (x: number) => Math.round(x * 100) / 100;
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : null);
const change = (cur: number | null, prev: number | null) => (cur == null || prev == null || prev === 0 ? null : Math.round(((cur - prev) / prev) * 1000) / 10);
const sum = (xs: Array<number | null | undefined>) => xs.reduce<number>((a, b) => a + (b ?? 0), 0);

// ------------------------------------------------------------------ inputs

export interface StepRow {
  date: string;
  steps: number;
  goal?: number;
  hours?: number[];
  in_ride?: number;
  // from app 1.49.0
  km?: number;
  active_kcal?: number;
  active_min?: number;
  walk_min?: number;
  floors?: number;
  training_day?: boolean;
  _synced_at?: string; // server: when this day last changed on the server
}
export interface WalkRow {
  start: string; // local "YYYY-MM-DD HH:MM"
  minutes?: number;
  steps?: number;
  km?: number;
  run?: boolean;
  kind?: string;
  floors?: number;
  brisk_min?: number;
}
export interface Profile {
  goal?: number;
  goal_training?: number;
  goal_rest?: number;
  weekly_target?: number;
  stride_cm?: number;
  weight_kg?: number;
  height_cm?: number;
  bmr_kcal?: number; // Mifflin-St Jeor, computed on the phone
  first_day?: string; // first day the step counter counted
  app_version?: string;
}
export interface WorkoutRow {
  date: string;
  sets?: Array<{ warmup?: boolean; reps?: number }>;
}
export interface Ctx {
  today: string;
  nowMinutes: number; // minutes since local midnight (for today's partial resting kcal)
  steps: StepRow[];
  walks: WalkRow[];
  workouts: WorkoutRow[];
  profile: Profile | null;
  deviceLastSync: string | null;
}

// ------------------------------------------------------------------ ranges

export const RANGES = ['today', 'yesterday', 'this_week', 'last_week', 'last_7_days', 'last_30_days', 'this_month', 'last_month', 'this_year', 'all'] as const;
export const RANGE_SCHEMA = {
  range: {
    type: 'string',
    enum: [...RANGES],
    description:
      'today | yesterday | this_week (Sunday→today, Israeli week) | last_week (previous Sunday–Saturday) | last_7_days | last_30_days | this_month (1st→today) | last_month | this_year | all (since the step counter started). Ignored when "from" is given.',
  },
  from: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$', description: 'custom start date YYYY-MM-DD (user\'s time zone), instead of range' },
  to: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$', description: 'custom end date YYYY-MM-DD, inclusive (default: today). Needs "from".' },
};

export interface Range {
  from: string;
  to: string;
  label: string;
}
/** Validated date range, or an error message. Future days are cut at today. */
export function resolveRange(args: Record<string, unknown>, today: string, firstDay: string | null, dflt: (typeof RANGES)[number]): Range | string {
  // some clients send empty optional fields as null or "" – treat them as missing
  const a: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(args ?? {})) if (v !== null && v !== '') a[k] = v;
  if (a.to !== undefined && a.from === undefined) return 'Invalid parameters: "to" needs "from".';
  if (a.from !== undefined) {
    if (!validYmd(a.from)) return 'Invalid "from": use a real date YYYY-MM-DD.';
    if (a.to !== undefined && !validYmd(a.to)) return 'Invalid "to": use a real date YYYY-MM-DD.';
    const from = a.from;
    let to = (a.to as string | undefined) ?? today;
    if (to < from) return 'Invalid range: "to" is before "from".';
    if (from > today) return 'Invalid range: starts in the future.';
    if (to > today) to = today;
    if (daysBetween(from, to) + 1 > MAX_SPAN_DAYS) return `Range too long: at most ${MAX_SPAN_DAYS} days.`;
    return { from, to, label: 'custom' };
  }
  const r = a.range ?? dflt;
  if (typeof r !== 'string' || !(RANGES as readonly string[]).includes(r)) return `Invalid "range". Use one of: ${RANGES.join(', ')}.`;
  switch (r) {
    case 'today':
      return { from: today, to: today, label: r };
    case 'yesterday':
      return { from: addDays(today, -1), to: addDays(today, -1), label: r };
    case 'this_week':
      return { from: weekStart(today), to: today, label: r };
    case 'last_week': {
      const s = addDays(weekStart(today), -7);
      return { from: s, to: addDays(s, 6), label: r };
    }
    case 'last_7_days':
      return { from: addDays(today, -6), to: today, label: r };
    case 'last_30_days':
      return { from: addDays(today, -29), to: today, label: r };
    case 'this_month':
      return { from: monthStart(today), to: today, label: r };
    case 'last_month': {
      const end = addDays(monthStart(today), -1);
      return { from: monthStart(end), to: end, label: r };
    }
    case 'this_year':
      return { from: today.slice(0, 4) + '-01-01', to: today, label: r };
    default: {
      const f = firstDay && firstDay <= today ? firstDay : today;
      return { from: daysBetween(f, today) + 1 > MAX_SPAN_DAYS ? addDays(today, -(MAX_SPAN_DAYS - 1)) : f, to: today, label: 'all' };
    }
  }
}

// ------------------------------------------------------------------ per day

const hourActive = (steps: number) => Math.min(60, Math.max(0, steps - 500) / 110);

export function firstDayOf(ctx: Ctx): string | null {
  const dates = ctx.steps.map((d) => d.date).filter(validYmd).sort();
  const f = ctx.profile?.first_day;
  return f && validYmd(f) && (!dates[0] || f < dates[0]) ? f : dates[0] ?? null;
}

function strideOf(p: Profile | null): { cm: number; set: boolean } {
  const s = Number(p?.stride_cm);
  return s >= 30 && s <= 150 ? { cm: s, set: true } : { cm: DEFAULT_STRIDE_CM, set: false };
}
function weightOf(p: Profile | null): { kg: number; set: boolean } {
  const w = Number(p?.weight_kg);
  return w >= 25 && w <= 350 ? { kg: w, set: true } : { kg: DEFAULT_WEIGHT_KG, set: false };
}
export function goalOf(row: StepRow | undefined, p: Profile | null): number {
  const g = Number(row?.goal);
  if (g >= 100) return g;
  const pg = Number(p?.goal);
  return pg >= 100 ? pg : DEFAULT_GOAL;
}
const workoutKcal = (ws: WorkoutRow[]) => ws.reduce((a, w) => a + (w.sets ?? []).filter((s) => !s.warmup && Number(s.reps) > 0).length * 7, 0);

export interface Day {
  date: string;
  weekday: string;
  data_status: 'complete' | 'partial' | 'missing' | 'before_tracking';
  steps: number | null;
  steps_in_ride_unsure: number | null;
  goal: number;
  goal_met: boolean | null;
  goal_progress_percent: number | null;
  distance_km: number | null;
  active_calories_kcal: number | null;
  resting_calories_kcal: number | null;
  total_calories_kcal: number | null;
  strength_workout_kcal: number | null;
  active_minutes: number | null;
  walking_minutes: number | null;
  running_minutes: number | null;
  floors_climbed: number | null;
  walk_mode_sessions: number;
  source: string;
  last_synced_at: string | null;
  estimated_fields: string[];
}

export function buildDays(ctx: Ctx, from: string, to: string): Day[] {
  const byDate = new Map(ctx.steps.filter((d) => validYmd(d.date)).map((d) => [d.date, d]));
  const first = firstDayOf(ctx);
  const stride = strideOf(ctx.profile);
  const weight = weightOf(ctx.profile);
  const bmr = Number(ctx.profile?.bmr_kcal) > 500 ? Number(ctx.profile!.bmr_kcal) : null;
  const out: Day[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const row = byDate.get(d);
    const walks = ctx.walks.filter((w) => String(w.start).slice(0, 10) === d);
    const wk = ctx.workouts.filter((w) => w.date === d);
    const goal = goalOf(row, ctx.profile);
    const isToday = d === ctx.today;
    const status: Day['data_status'] = row ? (isToday || d === first ? 'partial' : 'complete') : first && d > first ? 'missing' : first && d === first ? 'partial' : 'before_tracking';
    const steps = row ? Math.max(0, Math.round(Number(row.steps) || 0)) : null;
    const inRide = Math.max(0, Number(row?.in_ride) || 0);
    const forGoal = steps == null ? null : Math.max(0, steps - inRide);
    const est: string[] = [];
    let km: number | null = null;
    let kcal: number | null = null;
    let active: number | null = null;
    let walkMin: number | null = null;
    if (steps != null) {
      km = typeof row!.km === 'number' ? row!.km : (steps * stride.cm) / 100000;
      kcal = typeof row!.active_kcal === 'number' ? row!.active_kcal : Math.round(km * KCAL_PER_KG_KM * weight.kg);
      walkMin = typeof row!.walk_min === 'number' ? row!.walk_min : Math.round(steps / 100);
      if (typeof row!.active_min === 'number') active = row!.active_min;
      else if (Array.isArray(row!.hours) && row!.hours.length) {
        const fromHours = row!.hours.reduce((a, v) => a + hourActive(Number(v) || 0), 0);
        const brisk = sum(walks.map((w) => w.brisk_min));
        active = Math.round(Math.max(fromHours, brisk));
      }
      est.push('distance_km', 'active_calories_kcal', 'walking_minutes');
      if (active != null) est.push('active_minutes');
    }
    const runs = walks.filter((w) => w.run || String(w.kind ?? '').startsWith('run'));
    const running = runs.length ? sum(runs.map((w) => w.minutes)) : null;
    const floorsW = walks.filter((w) => typeof w.floors === 'number' && w.floors! > 0);
    const floors = typeof row?.floors === 'number' ? row.floors : floorsW.length ? sum(floorsW.map((w) => w.floors)) : null;
    let resting: number | null = null;
    if (bmr && status !== 'before_tracking') {
      resting = Math.round(isToday ? (bmr * Math.min(1440, ctx.nowMinutes)) / 1440 : bmr);
      est.push('resting_calories_kcal');
    }
    const strength = wk.length ? workoutKcal(wk) : null;
    if (strength != null) est.push('strength_workout_kcal');
    out.push({
      date: d,
      weekday: DAY_NAMES[weekday(d)],
      data_status: status,
      steps,
      steps_in_ride_unsure: row ? inRide : null,
      goal,
      goal_met: forGoal == null ? null : forGoal >= goal,
      goal_progress_percent: forGoal == null ? null : pct(forGoal, goal),
      distance_km: km == null ? null : r2(km),
      active_calories_kcal: kcal,
      resting_calories_kcal: resting,
      total_calories_kcal: resting != null && kcal != null ? resting + kcal + (strength ?? 0) : null,
      strength_workout_kcal: strength,
      active_minutes: active,
      walking_minutes: walkMin,
      running_minutes: running,
      floors_climbed: floors,
      walk_mode_sessions: walks.length,
      source: row ? 'phone step sensor (app 👣 step counter)' + (walks.length ? ' + walk mode' : '') : 'none',
      last_synced_at: row?._synced_at ?? null,
      estimated_fields: est,
    });
  }
  return out;
}

export function assumptions(ctx: Ctx): string[] {
  const a: string[] = [];
  const s = strideOf(ctx.profile);
  const w = weightOf(ctx.profile);
  const fromApp = ctx.steps.some((d) => typeof d.km === 'number');
  if (!fromApp) {
    a.push(s.set ? `distance uses the app's stride ${s.cm} cm` : `distance uses a ${DEFAULT_STRIDE_CM} cm stride (the app's default; the user's own stride setting reaches the server from app 1.49.0)`);
    a.push(w.set ? `active calories use weight ${w.kg} kg` : `active calories use ${DEFAULT_WEIGHT_KG} kg (the app's default when no weight is set)`);
  }
  if (!ctx.profile?.bmr_kcal) a.push('resting / total calories: not available (needs app 1.49.0 and weight, height and age in 🥗 תזונה ← 🧮 חישוב יעד)');
  a.push('running minutes and floors exist only for walks recorded in the app\'s "walk mode"; null means not measured, not zero');
  a.push('active minutes before app 1.49.0 are known only for the last 14 days (hourly data); older days are null');
  return a;
}

export const DEFINITIONS = {
  steps: 'measured by the phone\'s hardware step sensor',
  steps_in_ride_unsure: 'part of "steps" counted while the phone thought the user was in a car/bike (probably false steps; since app 1.68.0 the app\'s screen, the goal, distance and calories leave them out: steps the app shows = steps − steps_in_ride_unsure)',
  distance_km: 'estimate: steps × stride',
  active_calories_kcal: 'estimate of calories burned by walking/running steps above resting: km × 0.57 × weight kg (the app\'s formula)',
  resting_calories_kcal: 'estimate: Mifflin-St Jeor BMR (today: the part of the day that passed)',
  total_calories_kcal: 'resting + active + strength workout estimate',
  strength_workout_kcal: 'rough estimate from the workout journal: ~7 kcal per working set (the app\'s formula)',
  active_minutes: 'estimate of brisk minutes (~100+ steps a minute) from hourly steps, or walk mode\'s measured brisk time (the bigger, never added)',
  walking_minutes: 'estimate: steps / 100 (as shown in the app)',
  running_minutes: 'measured, only from walk-mode sessions marked as running; null = no running recorded',
  floors_climbed: 'measured by the barometer, only during walk mode; null = not measured',
  data_status: 'complete = full day counted; partial = today (in progress) or the first day of counting; missing = no data from the phone for that day; before_tracking = before the step counter started',
};

// ------------------------------------------------------------------ summaries

function totals(days: Day[]) {
  const have = days.filter((d) => d.steps != null);
  const n = have.length;
  const nKm = have.filter((d) => d.distance_km != null);
  const nAct = have.filter((d) => d.active_minutes != null);
  const nRest = have.filter((d) => d.resting_calories_kcal != null);
  return {
    total_steps: n ? sum(have.map((d) => d.steps)) : null,
    total_active_calories_kcal: n ? sum(have.map((d) => d.active_calories_kcal)) : null,
    total_distance_km: nKm.length ? r2(sum(nKm.map((d) => d.distance_km))) : null,
    total_active_minutes: nAct.length ? sum(nAct.map((d) => d.active_minutes)) : null,
    active_minutes_days_known: nAct.length,
    total_resting_calories_kcal: nRest.length ? sum(nRest.map((d) => d.resting_calories_kcal)) : null,
    total_strength_workout_kcal: days.some((d) => d.strength_workout_kcal != null) ? sum(days.map((d) => d.strength_workout_kcal)) : null,
    average_steps_per_day: n ? Math.round(sum(have.map((d) => d.steps)) / n) : null,
    average_active_calories_per_day: n ? Math.round(sum(have.map((d) => d.active_calories_kcal)) / n) : null,
    average_distance_km_per_day: nKm.length ? r2(sum(nKm.map((d) => d.distance_km)) / nKm.length) : null,
    days_with_data: n,
  };
}

export function summary(ctx: Ctx, r: Range) {
  const days = buildDays(ctx, r.from, r.to);
  const t = totals(days);
  const have = days.filter((d) => d.steps != null);
  const full = have.filter((d) => d.data_status === 'complete');
  const pool = full.length ? full : have;
  const most = have.reduce<Day | null>((b, d) => (!b || d.steps! > b.steps! ? d : b), null);
  const least = pool.reduce<Day | null>((b, d) => (!b || d.steps! < b.steps! ? d : b), null);
  const goalDays = pool;
  const met = goalDays.filter((d) => d.goal_met).length;
  const len = daysBetween(r.from, r.to) + 1;
  const pFrom = addDays(r.from, -len);
  const pTo = addDays(r.from, -1);
  const prev = totals(buildDays(ctx, pFrom, pTo));
  const brief = (d: Day | null) => (d ? { date: d.date, weekday: d.weekday, steps: d.steps, active_calories_kcal: d.active_calories_kcal, distance_km: d.distance_km, data_status: d.data_status } : null);
  return {
    from: r.from,
    to: r.to,
    range: r.label,
    days_in_range: len,
    ...t,
    days_missing: days.filter((d) => d.data_status === 'missing').map((d) => d.date),
    days_missing_count: days.filter((d) => d.data_status === 'missing').length,
    days_before_tracking: days.filter((d) => d.data_status === 'before_tracking').length,
    includes_today_in_progress: days.some((d) => d.date === ctx.today && d.steps != null),
    averages_note: 'averages are over days with data (days_with_data), today included if in range',
    most_active_day: brief(most),
    least_active_day: brief(least),
    least_active_note: full.length ? 'least active among complete days (today / first day excluded)' : 'only partial days in range',
    step_goal: {
      days_evaluated: goalDays.length,
      days_goal_met: met,
      goal_met_percent: goalDays.length ? pct(met, goalDays.length) : null,
      note: full.length ? 'complete days only (today counted separately in get_activity_goals)' : 'partial days only',
    },
    previous_period: {
      from: pFrom,
      to: pTo,
      days_with_data: prev.days_with_data,
      total_steps: prev.total_steps,
      total_active_calories_kcal: prev.total_active_calories_kcal,
      total_distance_km: prev.total_distance_km,
      average_steps_per_day: prev.average_steps_per_day,
      change_total_steps_percent: change(t.total_steps, prev.total_steps),
      change_average_steps_per_day_percent: change(t.average_steps_per_day, prev.average_steps_per_day),
      change_active_calories_percent: change(t.total_active_calories_kcal, prev.total_active_calories_kcal),
      note: prev.days_with_data
        ? 'when the current period includes today (in progress), compare the per-day averages, not the totals'
        : 'no data in the previous period (the step counter started later) – no comparison',
    },
  };
}

export function goals(ctx: Ctx) {
  const today = buildDays(ctx, ctx.today, ctx.today)[0];
  const ws = weekStart(ctx.today);
  const week = buildDays(ctx, ws, ctx.today);
  const weekSteps = week.some((d) => d.steps != null) ? sum(week.map((d) => d.steps)) : null;
  const p = ctx.profile;
  const daily = today.goal;
  const weekly = Number(p?.weekly_target) >= 1000 ? Number(p!.weekly_target) : null;
  const weekAct = week.some((d) => d.active_minutes != null) ? sum(week.map((d) => d.active_minutes)) : null;
  const stepRow = ctx.steps.find((d) => d.date === ctx.today);
  return {
    daily_step_goal: daily,
    daily_step_goal_source: Number(stepRow?.goal) >= 100 ? 'app setting (today\'s goal)' : Number(p?.goal) >= 100 ? 'app setting' : 'app default 8000 (not synced)',
    today_is_training_day: typeof stepRow?.training_day === 'boolean' ? stepRow.training_day : null,
    goal_on_training_days: Number(p?.goal_training) >= 100 ? p!.goal_training : null,
    goal_on_rest_days: Number(p?.goal_rest) >= 100 ? p!.goal_rest : null,
    today: {
      steps: today.steps,
      daily_goal_progress_percent: today.goal_progress_percent,
      goal_met: today.goal_met,
      steps_left: today.steps == null ? null : Math.max(0, daily - Math.max(0, today.steps - (today.steps_in_ride_unsure ?? 0))),
      data_status: today.data_status,
    },
    weekly_steps: {
      week_from: ws,
      steps: weekSteps,
      target: weekly ?? (p ? null : null),
      target_source: weekly ? 'app weekly challenge setting' : 'not synced (app default = sum of the days\' goals)',
      progress_percent: weekly && weekSteps != null ? pct(weekSteps, weekly) : null,
      goal_days_met_this_week: week.filter((d) => d.goal_met).length,
    },
    active_minutes_weekly: {
      target: WHO_WEEKLY_ACTIVE_MIN,
      target_source: 'WHO recommendation, as shown in the app (not a user setting)',
      minutes: weekAct,
      progress_percent: weekAct == null ? null : pct(weekAct, WHO_WEEKLY_ACTIVE_MIN),
    },
    active_calories_goal: null,
    distance_goal_km: null,
    daily_active_minutes_goal: null,
    not_available: 'the app has no calorie, distance or daily active-minutes goal settings – these are null, not zero',
  };
}

export function trends(ctx: Ctx, weeks: number, months: number) {
  const first = firstDayOf(ctx);
  const all = first ? buildDays(ctx, first > ctx.today ? ctx.today : first, ctx.today) : [];
  const byDate = new Map(all.map((d) => [d.date, d]));
  const bucket = (from: string, to: string) => {
    const ds: Day[] = [];
    for (let d = from; d <= to && d <= ctx.today; d = addDays(d, 1)) {
      const x = byDate.get(d);
      if (x) ds.push(x);
    }
    const t = totals(ds);
    return {
      from,
      to,
      days_with_data: t.days_with_data,
      in_progress: to >= ctx.today,
      total_steps: t.total_steps,
      average_steps_per_day: t.average_steps_per_day,
      total_distance_km: t.total_distance_km,
      total_active_calories_kcal: t.total_active_calories_kcal,
      total_active_minutes: t.total_active_minutes,
      goal_days_met: ds.filter((d) => d.goal_met).length,
    };
  };
  const wk: any[] = [];
  for (let i = weeks - 1; i >= 0; i--) {
    const s = addDays(weekStart(ctx.today), -7 * i);
    wk.push(bucket(s, addDays(s, 6)));
  }
  const mo: any[] = [];
  for (let i = months - 1; i >= 0; i--) {
    const d = new Date(ctx.today + 'T12:00:00Z');
    const s = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - i, 1)).toISOString().slice(0, 10);
    mo.push(bucket(s, monthEnd(s)));
  }
  const withChange = (list: any[]) =>
    list
      .filter((b) => b.days_with_data > 0 || list.indexOf(b) === list.length - 1)
      .map((b, i, arr) => ({
        ...b,
        change_average_steps_percent: i ? change(b.average_steps_per_day, arr[i - 1].average_steps_per_day) : null,
      }));
  // records & streaks
  const have = all.filter((d) => d.steps != null);
  const bestDay = have.reduce<Day | null>((b, d) => (!b || d.steps! > b.steps! ? d : b), null);
  const fullWeeks = wk.filter((b) => b.days_with_data);
  let longest = 0;
  let run = 0;
  for (const d of all) {
    if (d.goal_met) run++;
    else if (d.date !== ctx.today) run = 0;
    longest = Math.max(longest, run);
  }
  let current = byDate.get(ctx.today)?.goal_met ? 1 : 0;
  for (let d = addDays(ctx.today, -1); byDate.get(d)?.goal_met; d = addDays(d, -1)) current++;
  // moving averages for the last 30 days (over days with data inside each window)
  const ma = (end: string, n: number) => {
    const xs: number[] = [];
    for (let i = 0; i < n; i++) {
      const x = byDate.get(addDays(end, -i));
      if (x?.steps != null) xs.push(x.steps);
    }
    return xs.length ? { avg: Math.round(sum(xs) / xs.length), days: xs.length } : null;
  };
  const moving: any[] = [];
  for (let i = 29; i >= 0; i--) {
    const d = addDays(ctx.today, -i);
    if (first && d < first) continue;
    const a7 = ma(d, 7);
    const a30 = ma(d, 30);
    moving.push({ date: d, steps: byDate.get(d)?.steps ?? null, ma7: a7?.avg ?? null, ma7_days: a7?.days ?? 0, ma30: a30?.avg ?? null, ma30_days: a30?.days ?? 0 });
  }
  return {
    tracking_since: first,
    days_of_data: have.length,
    weekly: withChange(wk),
    monthly: withChange(mo),
    personal_records: {
      best_day: bestDay ? { date: bestDay.date, weekday: bestDay.weekday, steps: bestDay.steps, distance_km: bestDay.distance_km } : null,
      best_week: fullWeeks.length ? fullWeeks.reduce((b, x) => (x.total_steps > b.total_steps ? x : b)) : null,
      best_month: mo.filter((b) => b.days_with_data).reduce((b: any, x) => (!b || x.total_steps > b.total_steps ? x : b), null),
      longest_goal_streak_days: longest,
    },
    current_goal_streak_days: current,
    moving_averages: moving,
    note: first ? 'weeks are Sunday–Saturday; change_% compares average steps per day with the previous bucket that has data' : 'no step data yet',
  };
}

/** Extra numbers for get_overview → fitness (null when unknown). */
export function overviewExtra(ctx: Ctx) {
  if (!ctx.steps.length) return null;
  const sumOf = (from: string) => {
    const ds = buildDays(ctx, from, ctx.today).filter((d) => d.steps != null);
    if (!ds.length) return { steps: null, kcal: null, km: null, act: null as number | null };
    const act = ds.filter((d) => d.active_minutes != null);
    return { steps: sum(ds.map((d) => d.steps)), kcal: sum(ds.map((d) => d.active_calories_kcal)), km: r2(sum(ds.map((d) => d.distance_km))), act: act.length ? sum(act.map((d) => d.active_minutes)) : null };
  };
  const t = buildDays(ctx, ctx.today, ctx.today)[0];
  const w = sumOf(weekStart(ctx.today));
  const m = sumOf(monthStart(ctx.today));
  const synced = ctx.steps.map((d) => d._synced_at).filter(Boolean).sort().pop() ?? null;
  return {
    steps_today: t.steps,
    steps_this_week: w.steps,
    steps_this_month: m.steps,
    active_calories_today: t.active_calories_kcal,
    active_calories_this_week: w.kcal,
    active_calories_this_month: m.kcal,
    distance_today_km: t.distance_km,
    distance_this_week_km: w.km,
    distance_this_month_km: m.km,
    active_minutes_today: t.active_minutes,
    active_minutes_this_week: w.act,
    daily_step_goal: t.goal,
    daily_goal_progress_percent: t.goal_progress_percent,
    activity_last_sync: synced ?? ctx.deviceLastSync,
    activity_note: 'steps measured; km, calories and minutes are estimates. Details: get_activity_history / get_activity_summary.',
  };
}

