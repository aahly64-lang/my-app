// Meal calculator: grams per food to reach the daily targets, then a split into meals by time,
// with an optional kosher rule (no dairy meal within N hours after a meat meal; dairy → meat is fine).
import { FOODS, Food } from './foods';

export interface Targets {
  p?: number; // protein g/day
  c?: number; // carbs
  f?: number; // fat
  s?: number; // sugars – upper limit
}
export interface PlanInput {
  foods: Food[];
  targets: Targets;
  meals: number;
  start: number; // first meal, minutes after midnight
  gapMin: number; // minutes between meals
  kosher: boolean;
  waitHours: number; // meat → dairy
  variant: number; // 0 = best plan, 1.. = another menu
}
export interface MealItem {
  foodId: string;
  grams: number;
  count?: number; // units (eggs, slices…) when the food has a unit
}
export interface Meal {
  time: number; // minutes after midnight (may pass 24h)
  type: 'm' | 'd' | 'p'; // meat / dairy / parve meal
  items: MealItem[];
}
export interface Plan {
  meals: Meal[];
  warnings: string[];
  createdAt: number;
}
export type Totals = { kcal: number; p: number; c: number; f: number; s: number };

const KEYS = ['p', 'c', 'f'] as const;

/** A normal serving per category (g) – decides in how many meals a food appears. */
const PORTION: Record<string, number> = {
  'עוף והודו': 130,
  'בשר': 130,
  'דגים': 130,
  'ביצים': 110,
  'חלב וגבינות': 150,
  'דגנים ולחם': 120,
  'קטניות וטבעוני': 150,
  'ירקות': 150,
  'פירות': 150,
  'אגוזים וזרעים': 25,
  'שמנים ורטבים': 10,
  'חלבון וחטיפים': 35,
  'משקאות ומאכלים': 200,
  'מנות ומרקים': 250,
  'מתוקים וחטיפים': 50,
  'משקאות': 250,
};

export function totalsOf(items: MealItem[], foodById: (id: string) => Food | undefined): Totals {
  const t: Totals = { kcal: 0, p: 0, c: 0, f: 0, s: 0 };
  for (const it of items) {
    const fd = foodById(it.foodId);
    if (!fd) continue;
    const k = it.grams / 100;
    t.kcal += fd.kcal * k;
    t.p += fd.p * k;
    t.c += fd.c * k;
    t.f += fd.f * k;
    t.s += fd.s * k;
  }
  return t;
}

/** Small seeded random numbers, so "another menu" differs but the same variant is repeatable. */
function rng(seed: number) {
  let x = (seed * 2654435761) % 4294967296 || 1;
  return () => {
    x ^= x << 13;
    x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    return x / 4294967296;
  };
}

/** Grams per day (in 100 g units) for each food: least squares to the targets, within 0…max. */
function solveTotals(foods: Food[], t: Targets): number[] {
  const n = foods.length;
  const keys = KEYS.filter((k) => (t[k] ?? 0) > 0);
  const lambda = 0.003; // spread the amounts over the chosen foods
  const sugarW = 1;
  const ub = foods.map((f) => f.max / 100);
  let L = 2 * lambda;
  for (const k of keys) for (const fd of foods) L += (2 * fd[k] * fd[k]) / (t[k]! * t[k]!);
  if (t.s) for (const fd of foods) L += (2 * sugarW * fd.s * fd.s) / (t.s * t.s);
  const step = 1 / L;
  let x = foods.map(() => 0.5);
  let yv = x.slice();
  let tk = 1;
  const grad = (v: number[]) => {
    const g = v.map((xi) => 2 * lambda * xi);
    for (const k of keys) {
      let sum = 0;
      for (let i = 0; i < n; i++) sum += foods[i][k] * v[i];
      const r = (sum - t[k]!) / (t[k]! * t[k]!);
      for (let i = 0; i < n; i++) g[i] += 2 * r * foods[i][k];
    }
    if (t.s) {
      let sum = 0;
      for (let i = 0; i < n; i++) sum += foods[i].s * v[i];
      if (sum > t.s) {
        const r = (sugarW * (sum - t.s)) / (t.s * t.s);
        for (let i = 0; i < n; i++) g[i] += 2 * r * foods[i].s;
      }
    }
    return g;
  };
  for (let it = 0; it < 4000; it++) {
    const g = grad(yv);
    const nx = yv.map((v, i) => Math.min(ub[i], Math.max(0, v - step * g[i])));
    const nt = (1 + Math.sqrt(1 + 4 * tk * tk)) / 2;
    yv = nx.map((v, i) => Math.min(ub[i], Math.max(0, v + ((tk - 1) / nt) * (v - x[i]))));
    x = nx;
    tk = nt;
  }
  return x;
}

/** Euclidean projection of v onto { w ≥ 0, Σw = total }. */
function projectSimplex(v: number[], total: number): number[] {
  if (total <= 0) return v.map(() => 0);
  const u = [...v].sort((a, b) => b - a);
  let css = 0;
  let theta = 0;
  for (let i = 0; i < u.length; i++) {
    css += u[i];
    const t = (css - total) / (i + 1);
    if (u[i] - t > 0) theta = t;
  }
  return v.map((x) => Math.max(0, x - theta));
}

/** Splits each food's daily amount over the meals it may go into, so every meal gets ~1/M of the targets. */
function splitMeals(foods: Food[], x: number[], allowed: boolean[][], t: Targets, M: number, seed: number) {
  const n = foods.length;
  const keys = KEYS.filter((k) => (t[k] ?? 0) > 0);
  const per = (k: (typeof KEYS)[number]) => t[k]! / M;
  const rand = rng(seed + 7);
  const tilt = foods.map(() => Array.from({ length: M }, () => (seed ? (rand() - 0.5) * 0.15 : 0)));
  // start: even split (or random for another menu)
  let y = foods.map((_, i) => {
    const idx = allowed[i].map((a, j) => (a ? j : -1)).filter((j) => j >= 0);
    const w = idx.map(() => (seed ? 0.2 + rand() : 1));
    const sw = w.reduce((a, b) => a + b, 0);
    const row = Array(M).fill(0);
    idx.forEach((j, q) => (row[j] = (x[i] * w[q]) / sw));
    return row;
  });
  let L = 0.0001;
  for (const k of keys) for (const fd of foods) L += (2 * fd[k] * fd[k]) / (per(k) * per(k));
  const step = 1 / L;
  for (let it = 0; it < 900; it++) {
    const g = foods.map((_, i) => tilt[i].slice());
    for (let j = 0; j < M; j++) {
      for (const k of keys) {
        let sum = 0;
        for (let i = 0; i < n; i++) sum += foods[i][k] * y[i][j];
        const r = (sum - per(k)) / (per(k) * per(k));
        for (let i = 0; i < n; i++) g[i][j] += 2 * r * foods[i][k];
      }
    }
    y = y.map((row, i) => {
      const idx = allowed[i].map((a, j) => (a ? j : -1)).filter((j) => j >= 0);
      const proj = projectSimplex(idx.map((j) => row[j] - step * g[i][j]), x[i]);
      const out = Array(M).fill(0);
      idx.forEach((j, q) => (out[j] = proj[q]));
      return out;
    });
  }
  // No crumbs: a piece under 20 g (or a tiny share) moves to that food's biggest piece.
  for (let i = 0; i < n; i++) {
    for (;;) {
      const row = y[i];
      const parts = row.map((v, j) => [v, j] as const).filter(([v]) => v > 1e-6);
      if (parts.length <= 1) break;
      const small = parts.filter(([v]) => v < 0.2 || v < x[i] * 0.15).sort((a, b) => a[0] - b[0])[0];
      if (!small) break;
      const big = parts.reduce((a, b) => (b[0] > a[0] ? b : a));
      if (big[1] === small[1]) break;
      row[big[1]] += small[0];
      row[small[1]] = 0;
    }
  }
  let score = 0;
  for (let j = 0; j < M; j++)
    for (const k of keys) {
      let sum = 0;
      for (let i = 0; i < n; i++) sum += foods[i][k] * y[i][j];
      score += ((sum - per(k)) / per(k)) ** 2;
    }
  return { y, score };
}

/** Grams → shown amount: units (½ steps) for foods with a unit, else 5 g steps. */
function roundItem(fd: Food, g100: number): MealItem | null {
  const grams = g100 * 100;
  if (fd.unit && fd.unit[1] <= 150) {
    // small units (an egg, a slice) in whole numbers, bigger ones (a pita, a banana) in halves
    const steps = fd.unit[1] < 60 ? 1 : 2;
    const count = Math.round((grams / fd.unit[1]) * steps) / steps;
    if (count <= 0) return null;
    return { foodId: fd.id, grams: count * fd.unit[1], count };
  }
  const r = Math.round(grams / 5) * 5;
  return r >= 5 ? { foodId: fd.id, grams: r } : null;
}

export function makePlan(inp: PlanInput): Plan {
  const warnings: string[] = [];
  const M = Math.max(1, Math.min(8, Math.round(inp.meals)));
  let foods = inp.foods.filter((f) => !inp.kosher || f.kosher);
  if (inp.kosher && foods.length < inp.foods.length) warnings.push('מזונות שאינם כשרים לא נכנסו לתפריט.');
  const times = Array.from({ length: M }, (_, j) => inp.start + j * inp.gapMin);

  // Meal types. Kosher with both meat and dairy: try every meat/dairy pattern that keeps the wait.
  type T = 'm' | 'd' | 'p';
  let patterns: T[][] = [Array(M).fill('p')];
  if (inp.kosher) {
    const hasM = foods.some((f) => f.kind === 'm');
    const hasD = foods.some((f) => f.kind === 'd');
    if (hasM && hasD) {
      const ok: T[][] = [];
      for (let mask = 1; mask < (1 << M) - 1; mask++) {
        const pat: T[] = Array.from({ length: M }, (_, j) => ((mask >> j) & 1 ? 'm' : 'd'));
        let valid = true;
        for (let j = 0; j < M && valid; j++)
          if (pat[j] === 'd')
            for (let q = 0; q < j; q++) if (pat[q] === 'm' && times[j] - times[q] < inp.waitHours * 60) valid = false;
        if (valid) ok.push(pat);
      }
      if (ok.length) patterns = ok;
      else {
        warnings.push(
          M === 1
            ? 'בארוחה אחת אי אפשר לשלב בשרי וחלבי, לכן המזונות החלביים לא נכנסו.'
            : 'עם השעות האלה אין מספיק זמן המתנה מבשר לחלב, לכן המזונות החלביים לא נכנסו.'
        );
        foods = foods.filter((f) => f.kind !== 'd');
        patterns = [Array(M).fill('m')];
      }
    } else if (hasM) patterns = [Array(M).fill('m')];
    else if (hasD) patterns = [Array(M).fill('d')];
  }

  if (!foods.length) return { meals: times.map((time) => ({ time, type: 'p', items: [] })), warnings, createdAt: Date.now() };

  const x = solveTotals(foods, inp.targets);
  // Each food goes into only as many meals as its amount makes sense for (e.g. 260 g chicken → 2 meals),
  // spread so that meals differ. Several random spreads are tried; the most balanced one wins.
  const rand = rng(inp.variant * 977 + 13);
  if (patterns.length > 6) {
    // keep the patterns whose number of dairy meals fits the share of dairy in the day
    let dairyP = 0;
    let allP = 0;
    foods.forEach((fd, i) => {
      allP += fd.p * x[i] + fd.c * x[i] * 0.3;
      if (fd.kind === 'd') dairyP += fd.p * x[i] + fd.c * x[i] * 0.3;
    });
    const want = allP > 0 ? (dairyP / allP) * M : M / 2;
    patterns = patterns
      .map((pat) => [Math.abs(pat.filter((q) => q === 'd').length - want) + rand() * 0.3, pat] as const)
      .sort((a, b) => a[0] - b[0])
      .slice(0, 6)
      .map(([, pat]) => pat);
  }
  const candidates: { pat: T[]; y: number[][]; score: number }[] = [];
  patterns.forEach((pat, pi) => {
    const tries = Math.max(3, Math.min(10, Math.floor(24 / patterns.length)));
    for (let tr = 0; tr < tries; tr++) {
      const load = Array(M).fill(0);
      const order = foods.map((_, i) => i).sort((a, b) => x[b] - x[a]);
      const allowed: boolean[][] = foods.map(() => Array(M).fill(false));
      for (const i of order) {
        const fd = foods[i];
        const ok = pat.map((t, j) => (!inp.kosher || fd.kind === 'p' || t === 'p' || fd.kind === t ? j : -1)).filter((j) => j >= 0);
        const portion = fd.unit && fd.unit[1] * 2 < (PORTION[fd.cat] ?? 120) ? fd.unit[1] * 2 : PORTION[fd.cat] ?? 120;
        const k = Math.max(1, Math.min(ok.length, Math.round((x[i] * 100) / portion)));
        // fill the emptiest meals first, with a little randomness
        const pickJ = ok.map((j) => [load[j] + rand() * 0.6, j] as const).sort((a, b) => a[0] - b[0]).slice(0, k).map(([, j]) => j);
        for (const j of pickJ) {
          allowed[i][j] = true;
          load[j] += 1;
        }
      }
      const r = splitMeals(foods, x, allowed, inp.targets, M, inp.variant * 31 + pi * 7 + tr);
      candidates.push({ pat, ...r });
    }
  });
  candidates.sort((a, b) => a.score - b.score);
  // Another menu: a near-best pattern in turn (all are valid and balanced).
  const good = candidates.filter((c) => c.score <= candidates[0].score * 1.5 + 0.05);
  const pick = good[inp.variant % good.length];

  const meals: Meal[] = times.map((time, j) => {
    const items: MealItem[] = [];
    foods.forEach((fd, i) => {
      const it = roundItem(fd, pick.y[i][j]);
      if (it) items.push(it);
    });
    const kinds = new Set(items.map((it) => foods.find((f) => f.id === it.foodId)!.kind));
    const type: T = kinds.has('m') ? 'm' : kinds.has('d') ? 'd' : 'p';
    return { time, type, items };
  });
  return { meals, warnings, createdAt: Date.now() };
}

/** Foods that help close a gap in this nutrient (most of it per calorie). */
export function helpersFor(k: 'p' | 'c' | 'f', kosher: boolean, exclude: Set<string>): Food[] {
  return FOODS.filter((f) => f.common && (!kosher || f.kosher) && !exclude.has(f.id) && f.kcal > 0 && f[k] > 0)
    .sort((a, b) => b[k] / b.kcal - a[k] / a.kcal)
    .slice(0, 3);
}
