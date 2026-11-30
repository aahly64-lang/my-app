// Meal calculator. First the menu is COMPOSED like real meals (by the meal's time: breakfast / lunch /
// dinner / snack; each main meal = protein + carb + vegetables + a fat or sauce), with an optional kosher
// rule (no dairy meal within N hours after a meat meal; dairy → meat is fine). Only then the grams of each
// item are fitted to the daily targets.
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
  variant: number; // 0 = first menu, 1.. = another menu
  /** per meal: keep these foods (swap / "another menu" with locked meals); locked = keep the grams too */
  keep?: (KeepMeal | null | undefined)[];
  /** foods that must be in the day's menu (☆) */
  must?: string[];
  /** training time (minutes after midnight): more carbs before/after, more protein after */
  trainAt?: number;
  /** how often each food was used on earlier days (a week menu: variety between days) */
  prevUse?: Record<string, number>;
}
export interface KeepMeal {
  items: MealItem[];
  locked?: boolean;
}
export interface MealItem {
  foodId: string;
  grams: number;
  count?: number; // units (eggs, slices…) when the food has a unit
}
export type Slot = 'b' | 'l' | 'd' | 's'; // breakfast / lunch / dinner / snack
export interface Meal {
  time: number; // minutes after midnight (may pass 24h)
  type: 'm' | 'd' | 'p'; // meat / dairy / parve meal
  slot?: Slot;
  locked?: boolean;
  name?: string; // own name ("✍️ אני בונה")
  items: MealItem[];
}
export type Role = 'protein' | 'carb' | 'veg' | 'fat' | 'fruit' | 'snack' | 'drink' | 'dish';
export interface Plan {
  meals: Meal[];
  warnings: string[];
  /** roles worth adding, with the slot they're missing in (for "add" suggestions) */
  missing?: { role: Role; slot: Slot }[];
  createdAt: number;
}
export type Totals = { kcal: number; p: number; c: number; f: number; s: number };

export const SLOT_NAME: Record<Slot, string> = { b: 'ארוחת בוקר', l: 'ארוחת צהריים', d: 'ארוחת ערב', s: 'ארוחת ביניים' };
const KEYS = ['p', 'c', 'f'] as const;
/** Protein matters most, then carbs; going OVER a target costs much less than falling short. */
const KW: Record<(typeof KEYS)[number], number> = { p: 3, c: 2, f: 1 };
const OVER_W = 0.35;
/** Within this many grams of a target counts as reached (same rule as the day card). */
const tolOf = (T: number) => Math.max(5, T * 0.06);

// ---------------------------------------------------------------- what a food is

const has = (f: Food, re: RegExp) => re.test(f.name);
const BREAKFAST_ONLY = /שיבולת שועל|קוואקר|דגני בוקר|גרנולה|קורנפלקס|דייסה|מוזלי|מוסלי|פצפוצי/;
const MAIN_CARB = /אורז|פסטה|קוסקוס|בורגול|קינואה|פתיתים|אטריות|ספגטי|לזניה|ניוקי|תפוח אדמה|תפוחי אדמה|תפו"א|בטטה|צ'יפס|צ׳יפס|פירה|כוסמת|גריסים|פריקה|מג'דרה|מג׳דרה/;
const BREAKFAST_FISH = /טונה|סרדין|הרינג|מעושן|מקרל/;
/** oats / cereal are eaten with milk, yogurt, cottage, eggs or protein powder – never alone, never with tuna */
const oatsPartner = (f: Food) =>
  (f.kind === 'd' && !has(f, /חמאה|שמנת/)) || f.cat === 'ביצים' || has(f, /אבקת חלבון|משקה סויה|חלב סויה|חלב שקדים|חלב שיבולת/);

export function roleOf(f: Food): Role {
  switch (f.cat) {
    case 'עוף והודו':
    case 'בשר':
    case 'דגים':
    case 'ביצים':
      return 'protein';
    case 'חלב וגבינות':
      if (has(f, /חמאה|שמנת/)) return 'fat';
      if (has(f, /^חלב|שוקו|משקה|קפיר|מלבין|^קקאו/)) return 'drink';
      return 'protein';
    case 'קטניות וטבעוני':
      if (has(f, /ממרח|חומוס \(ממרח|סלט חומוס/)) return 'fat';
      if (has(f, /משקה|חלב סויה|חלב שקדים/)) return 'drink';
      return 'protein';
    case 'דגנים ולחם':
      return has(f, /פופקורן|ביסלי|במבה/) ? 'snack' : 'carb';
    case 'ירקות':
      if (has(f, /^אבוקדו|^זיתים|^זית /)) return 'fat';
      if (has(f, /^תפוח אדמה|^תפוחי אדמה|^בטטה|^תירס|צ'יפס|צ׳יפס|פירה/)) return 'carb';
      return 'veg';
    case 'פירות':
      return has(f, /מיץ|נקטר/) ? 'drink' : 'fruit';
    case 'אגוזים וזרעים':
    case 'שמנים ורטבים':
      return has(f, /דבש|ריבה|סילאן|^סוכר|ממרח שוקולד/) ? 'snack' : 'fat';
    case 'חלבון וחטיפים':
    case 'מתוקים וחטיפים':
      return 'snack';
    case 'משקאות':
      return 'drink';
    case 'משקאות ומאכלים':
      if (has(f, /שקשוקה/)) return 'protein';
      if (has(f, /פיצה|בורקס/)) return 'dish';
      return 'drink';
    case 'מנות ומרקים':
      return 'dish';
    default:
      return f.p >= 10 ? 'protein' : f.c >= 15 ? 'carb' : f.f >= 30 ? 'fat' : 'veg';
  }
}

/** Fine for breakfast? (no chicken/meat/cooked rice; oats and cereal only here or in a snack) */
function okFor(f: Food, role: Role, slot: Slot): boolean {
  const main = slot === 'l' || slot === 'd';
  if (main) {
    if (has(f, BREAKFAST_ONLY)) return false;
    if (role === 'snack' || role === 'drink') return false;
    if (role === 'fat' && f.cat === 'אגוזים וזרעים' && !has(f, /טחינה|שומשום|צנובר/)) return false;
    return true;
  }
  // breakfast and snack
  if (f.cat === 'עוף והודו' || f.cat === 'בשר') return has(f, /פסטרמה|נקניק/) && slot === 'b';
  if (f.cat === 'דגים') return has(f, BREAKFAST_FISH);
  if (role === 'carb' && has(f, MAIN_CARB)) return false;
  if (role === 'dish') return slot === 'b' && has(f, /שקשוקה|בורקס|חביתה|פנקייק|טוסט|כריך/);
  if (slot === 's') return ['fruit', 'snack', 'drink', 'protein', 'fat', 'carb'].includes(role) && !(role === 'fat' && f.cat === 'שמנים ורטבים');
  return true;
}

/** Grams per meal: [least, most]. */
function bounds(f: Food, role: Role, slot: Slot): [number, number] {
  const unitG = f.unit && f.unit[1] <= 150 ? f.unit[1] : 0;
  let b: [number, number];
  switch (role) {
    case 'protein':
      if (f.cat === 'ביצים') b = [unitG || 55, 4 * (unitG || 55)];
      else if (f.kind === 'd') b = [60, slot === 's' ? 200 : 250];
      else b = [80, 200];
      break;
    case 'carb':
      if (has(f, BREAKFAST_ONLY)) b = [30, 100];
      else if (f.cat === 'דגנים ולחם' && !has(f, MAIN_CARB)) b = [unitG || 30, unitG ? Math.max(unitG * 3, 90) : 100];
      else b = [60, 300];
      break;
    case 'fat':
      if (f.f > 80) b = [5, 15]; // oils, butter
      else if (has(f, /אבוקדו/)) b = [40, 100];
      else if (f.cat === 'אגוזים וזרעים') b = [10, 30];
      else b = [10, 40];
      break;
    case 'fruit':
      // dried / dense fruit (dates, raisins…): a few pieces; fresh fruit: 1–2 pieces
      if (f.kcal > 150) b = unitG ? [unitG, 3 * unitG] : [20, 50];
      else b = unitG ? [Math.min(unitG, 150), Math.min(2 * unitG, 250)] : [80, 200];
      break;
    case 'snack':
      b = [20, has(f, /אבקת חלבון|חטיף חלבון/) ? 40 : 50];
      break;
    case 'drink':
      b = [150, 300];
      break;
    case 'dish':
      b = [150, 450];
      break;
    default:
      b = [100, 250];
  }
  return [Math.min(b[0], f.max), Math.min(b[1], f.max)];
}

// ---------------------------------------------------------------- helpers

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
  let x = (seed * 2654435761 + 1013904223) % 4294967296 || 1;
  return () => {
    x ^= x << 13;
    x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    return x / 4294967296;
  };
}

/** Grams → shown amount: units (whole for small, halves for bigger) for foods with a unit, else 5 g steps. */
export function roundItem(fd: Food, grams: number, role: Role): MealItem | null {
  if (fd.unit && fd.unit[1] <= 150) {
    const steps = fd.unit[1] < 60 ? 1 : 2;
    const count = Math.max(1 / steps, Math.round((grams / fd.unit[1]) * steps) / steps);
    return { foodId: fd.id, grams: count * fd.unit[1], count };
  }
  const step = role === 'veg' ? 10 : 5;
  const r = Math.max(step, Math.round(grams / step) * step);
  return { foodId: fd.id, grams: r };
}

// ---------------------------------------------------------------- the plan

type Slotted = {
  time: number;
  slot: Slot;
  kind: 'm' | 'd' | 'p';
  locked?: boolean;
  canAdd: (f: Food) => boolean;
  /** dairy allowed at this time (kosher wait after meat) */
  dairyOk: boolean;
  items: { f: Food; role: Role; lb: number; ub: number; fixed?: number; must?: boolean }[];
};

export function slotsFor(times: number[]): Slot[] {
  const M = times.length;
  const byHour = (t: number): Slot => {
    const h = (t / 60) % 24;
    return h < 11 ? 'b' : h < 17 ? 'l' : 'd';
  };
  if (M <= 3) {
    // by the hour, but never two of the same (8:00, 11:00, 14:00 → breakfast, lunch, dinner)
    const order: Slot[] = ['b', 'l', 'd'];
    const out: Slot[] = [];
    times.forEach((t, j) => {
      let s = byHour(t);
      const prev = out[j - 1];
      if (prev && order.indexOf(s) <= order.indexOf(prev)) s = order[Math.min(2, order.indexOf(prev) + 1)];
      out.push(s);
    });
    return out;
  }
  // 4+ meals: three main meals (first, the one nearest 13:00, last); the rest are snacks
  let mid = 1;
  for (let j = 1; j < M - 1; j++) if (Math.abs(times[j] - 780) < Math.abs(times[mid] - 780)) mid = j;
  return times.map((t, j) => (j === 0 || j === mid || j === M - 1 ? byHour(t) : 's'));
}

export function makePlan(inp: PlanInput): Plan {
  const warnings: string[] = [];
  const missing: { role: Role; slot: Slot }[] = [];
  const M = Math.max(1, Math.min(8, Math.round(inp.meals)));
  const foods = inp.foods.filter((f) => !inp.kosher || f.kosher);
  if (inp.kosher && foods.length < inp.foods.length) warnings.push('מזונות שאינם כשרים לא נכנסו לתפריט.');
  const times = Array.from({ length: M }, (_, j) => inp.start + j * inp.gapMin);
  const slots = slotsFor(times);
  const rand = rng(inp.variant * 977 + 13);
  const roles = new Map(foods.map((f) => [f.id, roleOf(f)]));
  const role = (f: Food) => roles.get(f.id)!;
  const used = new Map<string, number>(Object.entries(inp.prevUse ?? {})); // how many meals each food is in (variety)
  const byId = new Map(foods.map((f) => [f.id, f]));
  const lastPick: Partial<Record<Role, string>> = {};

  /** One of the candidates: the least used so far, a different one than last time, a bit random. */
  const pick = (cands: Food[], r: Role): Food | undefined => {
    if (!cands.length) return undefined;
    // fruit and snacks: never the same one twice a day when there is another choice
    if (r === 'fruit' || r === 'snack') {
      const fresh = cands.filter((f) => !used.has(f.id));
      if (fresh.length) cands = fresh;
      else if (cands.some((f) => f.kcal > 150)) cands = cands.filter((f) => f.kcal <= 150);
      if (!cands.length) return undefined;
    }
    const scored = cands.map((f) => [(used.get(f.id) ?? 0) * 2 + (lastPick[r] === f.id ? 1.5 : 0) + rand() * 1.2, f] as const);
    scored.sort((a, b) => a[0] - b[0]);
    const f = scored[0][1];
    used.set(f.id, (used.get(f.id) ?? 0) + 1);
    lastPick[r] = f.id;
    return f;
  };

  const anyVeg = foods.some((f) => role(f) === 'veg');
  let lastMeat = -1e9;
  const meals: Slotted[] = times.map((time, j) => {
    const slot = slots[j];
    const main = slot === 'l' || slot === 'd';
    const dairyOk = !inp.kosher || time - lastMeat >= inp.waitHours * 60;
    const fits = (f: Food, r: Role) => role(f) === r && okFor(f, r, slot) && (dairyOk || f.kind !== 'd');
    // the meal's kind (kosher only): main meals are meat when there is meat; breakfast/snack dairy when allowed
    let kind: 'm' | 'd' | 'p' = 'p';
    if (inp.kosher) {
      const proteins = foods.filter((f) => fits(f, 'protein') || (main && fits(f, 'dish')));
      if (main && proteins.some((f) => f.kind === 'm')) kind = 'm';
      else if (dairyOk && foods.some((f) => f.kind === 'd' && okFor(f, role(f), slot))) kind = 'd';
      else if (!main && !dairyOk && proteins.some((f) => f.kind === 'm')) kind = 'p';
    }
    const kindOk = (f: Food) => !inp.kosher || f.kind === 'p' || f.kind === kind;
    const cand = (r: Role) => foods.filter((f) => fits(f, r) && kindOk(f));
    const items: Slotted['items'] = [];
    const add = (f: Food | undefined, r: Role) => {
      if (!f || items.some((x) => x.f.id === f.id)) return;
      const [lb, ub] = bounds(f, r, slot);
      items.push({ f, role: r, lb, ub });
    };

    const kp = inp.keep?.[j];
    if (kp) {
      // the same foods as before (a swap, or a locked meal)
      for (const it of kp.items) {
        const f = byId.get(it.foodId);
        if (!f || items.some((x) => x.f.id === f.id)) continue;
        const r = role(f);
        const [lb, ub] = bounds(f, r, slot);
        items.push({ f, role: r, lb: Math.min(lb, it.grams), ub: Math.max(ub, it.grams), fixed: kp.locked || r === 'veg' ? it.grams : undefined });
        used.set(f.id, (used.get(f.id) ?? 0) + 1);
      }
      const ik = new Set(items.map((x) => x.f.kind));
      if (inp.kosher) kind = ik.has('m') ? 'm' : ik.has('d') ? 'd' : kind;
    } else if (main) {
      // protein (or a ready dish), carb, 1–3 vegetables, a fat/sauce
      const meatFirst = cand('protein').filter((f) => f.kind === 'm' || f.cat === 'דגים' || f.cat === 'קטניות וטבעוני');
      const prot = pick(meatFirst.length ? meatFirst : cand('protein'), 'protein');
      const dish = !prot ? pick(cand('dish'), 'dish') : undefined;
      add(prot, 'protein');
      add(dish, 'dish');
      if (!prot && !dish) missing.push({ role: 'protein', slot });
      if (!(dish && dish.c >= 12)) {
        const carb = pick(cand('carb'), 'carb');
        add(carb, 'carb');
        if (!carb) missing.push({ role: 'carb', slot });
      }
      const vegs = cand('veg');
      const nVeg = Math.min(vegs.length, 3);
      for (let q = 0; q < nVeg; q++) add(pick(vegs.filter((v) => !items.some((x) => x.f.id === v.id)), 'veg'), 'veg');
      // a sauce/fat makes the meal less dry: tahini/olive oil with the salad
      const fats = cand('fat');
      const pref = fats.filter((f) => has(f, /טחינה|שמן זית|חומוס|רוטב|אבוקדו/));
      add(pick(pref.length ? pref : fats, 'fat'), 'fat');
    } else if (slot === 'b') {
      // 1–2 breakfast proteins, bread/oats, vegetables, a spread, maybe a fruit
      const prots = cand('protein');
      const p1 = pick(prots, 'protein');
      add(p1, 'protein');
      if (prots.length > 1 && rand() < 0.7) add(pick(prots.filter((x) => x.id !== p1?.id), 'protein'), 'protein');
      if (!p1) {
        const dish = pick(cand('dish'), 'dish');
        add(dish, 'dish');
        if (!dish) missing.push({ role: 'protein', slot });
      }
      // tuna/fish goes with bread, not with oats or cereal
      const fishy = items.some((x) => x.f.cat === 'דגים');
      const partner = items.some((x) => oatsPartner(x.f));
      const carbs = cand('carb');
      const breadish = carbs.filter((f) => !has(f, BREAKFAST_ONLY));
      const carb = pick(fishy || !partner ? breadish : carbs, 'carb');
      add(carb, 'carb');
      if (!carb) missing.push({ role: 'carb', slot });
      const oats = carb && has(carb, BREAKFAST_ONLY);
      if (!oats) {
        const vegs = cand('veg');
        for (let q = 0; q < Math.min(2, vegs.length); q++) add(pick(vegs.filter((v) => !items.some((x) => x.f.id === v.id)), 'veg'), 'veg');
        add(pick(cand('fat').filter((f) => f.f < 80 || has(f, /שמן זית/)), 'fat'), 'fat');
      } else {
        add(pick(cand('fruit'), 'fruit'), 'fruit');
        add(pick(cand('fat').filter((f) => f.cat === 'אגוזים וזרעים'), 'fat'), 'fat');
      }
      if (!oats && rand() < 0.5) add(pick(cand('fruit'), 'fruit'), 'fruit');
    } else {
      // snack: something with protein (yogurt, protein snack) + fruit or nuts
      const protLike = [...cand('protein').filter((f) => f.kind === 'd' || f.cat === 'ביצים'), ...cand('snack').filter((f) => f.p >= 15)];
      const pl = pick(protLike.length ? protLike : cand('protein'), 'protein');
      if (pl) add(pl, role(pl));
      const side = [...cand('fruit'), ...cand('fat').filter((f) => f.cat === 'אגוזים וזרעים' && !has(f, /טחינה|ממרח|חמאת/))];
      const sd = pick(side, 'fruit');
      if (sd) add(sd, role(sd));
      // no yogurt/egg/protein snack in the list (or only fruit): a protein from the list (tuna…) with vegetables
      if (!items.some((x) => x.role === 'protein' || x.f.p >= 15)) {
        const ok = (f: Food) => role(f) === 'protein' && kindOk(f) && (dairyOk || f.kind !== 'd');
        const light = foods.filter((f) => ok(f) && okFor(f, 'protein', slot));
        const prot = pick(light.length ? light : foods.filter(ok), 'protein');
        if (prot && !items.some((x) => x.f.id === prot.id)) {
          const [lb, ub] = bounds(prot, 'protein', 's');
          items.push({ f: prot, role: 'protein', lb, ub: Math.min(ub, 150) });
          const vegs = foods.filter((f) => role(f) === 'veg');
          for (let q = 0; q < Math.min(2, vegs.length); q++) add(pick(vegs.filter((v) => !items.some((x) => x.f.id === v.id)), 'veg'), 'veg');
        }
      }
      if (!items.some((x) => oatsPartner(x.f) || x.role === 'fruit')) missing.push({ role: 'protein', slot });
    }
    // vegetables: a fixed salad-size amount
    const vegItems = items.filter((x) => x.role === 'veg');
    const vegTotal = main ? 220 : 120;
    if (!kp) for (const v of vegItems) v.fixed = Math.round(vegTotal / vegItems.length / 10) * 10;
    if (inp.kosher && items.some((x) => x.f.kind === 'm')) lastMeat = time;
    const kinds = new Set(items.map((x) => x.f.kind));
    // what may still be added to this meal when closing gaps (same kosher kind, fits the meal)
    const canAdd = (f: Food) => {
      if (kp?.locked) return false;
      const r = role(f);
      if (r === 'veg' || r === 'drink' || r === 'dish') return false;
      return fits(f, r) && kindOk(f);
    };
    return { time, slot, kind: kinds.has('m') ? 'm' : kinds.has('d') ? 'd' : 'p', locked: !!kp?.locked, canAdd, dairyOk, items };
  });

  // ☆ foods that must be in the menu every day
  for (const id of inp.must ?? []) {
    const f = byId.get(id);
    if (!f || meals.some((m) => m.items.some((x) => x.f.id === id))) continue;
    const r = role(f);
    const okMeals = meals
      .map((m, j) => ({ m, j }))
      .filter(({ m }) => !m.locked && (r === 'veg' || r === 'drink' || r === 'dish' || m.canAdd(f)));
    if (!okMeals.length) {
      warnings.push(`לא מצאתי ארוחה שמתאימה ל"${f.name}" (☆).`);
      continue;
    }
    // the meal of the right kind with the fewest items (breakfast first for drinks like coffee)
    okMeals.sort((a, b) => a.m.items.length - b.m.items.length || a.j - b.j);
    const { m } = okMeals[0];
    const [lb, ub] = bounds(f, r, m.slot);
    m.items.push({ f, role: r, lb, ub, fixed: r === 'veg' ? 100 : undefined, must: true });
  }

  if (!anyVeg && foods.length) {
    warnings.push('לא בחרת ירקות – כדאי להוסיף (עגבנייה, מלפפון, חסה…) כדי שהארוחות לא יהיו יבשות.');
    missing.push({ role: 'veg', slot: 'l' });
  }

  // ---------- amounts: fit the grams of the chosen items to the targets ----------
  const t = inp.targets;
  const keys = KEYS.filter((k) => (t[k] ?? 0) > 0);
  // meal sizes: lunch the biggest, snacks small; around training more carbs (before/after) and protein (after)
  const baseW = (s: Slot) => (s === 's' ? 0.45 : s === 'l' ? 1.4 : 1);
  let pre = -1;
  let post = -1;
  if (inp.trainAt !== undefined) {
    meals.forEach((m, j) => {
      if (m.time <= inp.trainAt! - 30) pre = j;
      else if (post < 0 && m.time >= inp.trainAt!) post = j;
    });
  }
  const wOf = (j: number, k: (typeof KEYS)[number]) => {
    let w = baseW(meals[j].slot);
    if (k === 'c' && (j === pre || j === post)) w *= 1.4;
    if (k === 'p' && j === post) w *= 1.3;
    return w;
  };
  const wSum = { p: 0, c: 0, f: 0 };
  for (const k of KEYS) meals.forEach((_, j) => (wSum[k] += wOf(j, k)));
  // at least ~20–25 g protein in each main meal
  const mains = meals.map((m, j) => (m.slot === 's' ? -1 : j)).filter((j) => j >= 0);
  const minP = t.p ? Math.min(25, (t.p * 0.75) / Math.max(1, mains.length)) : 0;
  const vars: { j: number; q: number; f: Food; lb: number; ub: number }[] = [];
  meals.forEach((m, j) => m.items.forEach((it, q) => it.fixed === undefined && vars.push({ j, q, f: it.f, lb: it.lb / 100, ub: it.ub / 100 })));
  const fixedTot = (k: (typeof KEYS)[number] | 's', j?: number) =>
    meals.reduce((a, m, jj) => (j !== undefined && jj !== j ? a : a + m.items.reduce((b, it) => b + (it.fixed ? (it.f[k] * it.fixed) / 100 : 0), 0)), 0);
  const fixedDay = { p: fixedTot('p'), c: fixedTot('c'), f: fixedTot('f'), s: fixedTot('s') };
  const fixedMeal = meals.map((_, j) => ({ p: fixedTot('p', j), c: fixedTot('c', j), f: fixedTot('f', j) }));
  const MEAL_W = 0.25;
  const LAMBDA = 0.002;
  let L = 2 * LAMBDA;
  for (const k of keys) {
    let s2 = 0;
    for (const v of vars) s2 += v.f[k] * v.f[k];
    L += (2 * KW[k] * s2 * (1 + MEAL_W)) / (t[k]! * t[k]!);
  }
  if (t.s) {
    let s2 = 0;
    for (const v of vars) s2 += v.f.s * v.f.s;
    L += (2 * s2) / (t.s * t.s);
  }
  const step = 1 / L;
  const clip = (x: number, v: (typeof vars)[number]) => Math.min(v.ub, Math.max(v.lb, x));
  let x = vars.map((v) => clip((v.lb + v.ub) / 3, v));
  let yv = x.slice();
  let tk = 1;
  const grad = (y: number[]) => {
    const g = y.map((yi) => 2 * LAMBDA * yi);
    for (const k of keys) {
      const T = t[k]!;
      let day = fixedDay[k];
      const perMeal = fixedMeal.map((fm) => fm[k]);
      vars.forEach((v, i) => {
        day += v.f[k] * y[i];
        perMeal[v.j] += v.f[k] * y[i];
      });
      const rd = (day - T) / (T * T);
      vars.forEach((v, i) => {
        const share = (T * wOf(v.j, k)) / wSum[k];
        const rm = (perMeal[v.j] - share) / (T * T);
        g[i] += KW[k] * (2 * rd * v.f[k] + 2 * MEAL_W * rm * v.f[k]);
      });
    }
    if (t.s) {
      let sum = fixedDay.s;
      vars.forEach((v, i) => (sum += v.f.s * y[i]));
      if (sum > t.s) vars.forEach((v, i) => (g[i] += (2 * (sum - t.s!) * v.f.s) / (t.s! * t.s!)));
    }
    return g;
  };
  for (let it = 0; it < 3000 && vars.length; it++) {
    const g = grad(yv);
    const nx = yv.map((y, i) => clip(y - step * g[i], vars[i]));
    const nt = (1 + Math.sqrt(1 + 4 * tk * tk)) / 2;
    yv = nx.map((v, i) => clip(v + ((tk - 1) / nt) * (v - x[i]), vars[i]));
    x = nx;
    tk = nt;
  }

  // ---------- rounded amounts, then close the gaps from the user's own list ----------
  type Cell = { j: number; f: Food; role: Role; g: number; lb: number; ub: number; step: number; fixed: boolean; must?: boolean };
  const stepOf = (f: Food, r: Role) =>
    f.unit && f.unit[1] <= 150 ? (f.unit[1] < 60 && !(r === 'fat' && f.f > 80) ? f.unit[1] : f.unit[1] / 2) : r === 'veg' ? 10 : 5;
  const snap = (g: number, st: number, lb: number, ub: number) => {
    const lo = Math.ceil(lb / st - 1e-9) * st;
    const hi = Math.max(lo, Math.floor(ub / st + 1e-9) * st);
    return Math.min(hi, Math.max(lo, Math.round(g / st) * st));
  };
  const cells: Cell[] = [];
  meals.forEach((m, j) =>
    m.items.forEach((it, q) => {
      const st = stepOf(it.f, it.role);
      if (it.fixed !== undefined) {
        cells.push({ j, f: it.f, role: it.role, g: it.fixed, lb: it.fixed, ub: it.fixed, step: st, fixed: true });
        return;
      }
      const vi = vars.findIndex((v) => v.j === j && v.q === q);
      cells.push({ j, f: it.f, role: it.role, g: snap(x[vi] * 100, st, it.lb, it.ub), lb: it.lb, ub: it.ub, step: st, fixed: false, must: it.must });
    }),
  );
  // the same score as above, on real (rounded) amounts; inside ±TOL of the day's target costs nothing
  const score = () => {
    const day = { p: 0, c: 0, f: 0, s: 0 };
    const per = meals.map(() => ({ p: 0, c: 0, f: 0 }));
    for (const c of cells) {
      for (const k of KEYS) {
        day[k] += (c.f[k] * c.g) / 100;
        per[c.j][k] += (c.f[k] * c.g) / 100;
      }
      day.s += (c.f.s * c.g) / 100;
    }
    let e = 0;
    for (const k of keys) {
      const T = t[k]!;
      const diff = day[k] - T;
      const d = Math.max(0, Math.abs(diff) - tolOf(T) / 2); // aim well inside the "reached" range
      e += ((diff > 0 ? OVER_W : 1) * KW[k] * d * d) / (T * T);
      per.forEach((pm, j) => {
        const share = (T * wOf(j, k)) / wSum[k];
        e += (KW[k] * 0.05 * (pm[k] - share) ** 2) / (T * T);
      });
      if (k === 'p' && minP) {
        for (const j of mains) if (per[j].p < minP) e += (KW.p * (minP - per[j].p) ** 2) / (T * T);
        per.forEach((pm, j) => {
          if (meals[j].slot === 's' && pm.p < 10) e += (KW.p * (10 - pm.p) ** 2) / (T * T);
        });
      }
    }
    if (t.s) {
      // sugar from the fixed vegetables can't be avoided; count only what comes above it
      const cap = Math.max(t.s, fixedDay.s);
      if (day.s > cap) e += (day.s - cap) ** 2 / Math.max(t.s, 25) ** 2;
    }
    return { e, day };
  };
  const climb = () => {
    let cur = score().e;
    for (let it = 0; it < 600; it++) {
      let best = -1;
      let bestDir = 0;
      let bestE = cur - 1e-9;
      cells.forEach((c, i) => {
        if (c.fixed) return;
        for (const dir of [1, -1]) {
          let ng = c.g + dir * c.step;
          // a fruit, a sweet or a snack's fat may be dropped altogether (e.g. to keep sugar under the limit)
          if (
            ng < c.lb - 1e-9 &&
            dir < 0 &&
            c.g > 0 &&
            (c.role === 'fruit' || c.role === 'snack' || c.role === 'fat') &&
            !c.must &&
            c.f.p < 10 && // never drop the meal's protein (a protein bar/powder is a 'snack')
            !(oatsPartner(c.f) && cells.some((o) => o.j === c.j && o.g > 0 && has(o.f, BREAKFAST_ONLY))) &&
            cells.some((o) => o !== c && o.j === c.j && o.g > 0)
          )
            ng = 0;
          else if (ng < c.lb - 1e-9 || ng > c.ub + 1e-9) continue;
          if (c.g === 0 && dir > 0) ng = Math.ceil(c.lb / c.step - 1e-9) * c.step;
          const old = c.g;
          c.g = ng;
          const e = score().e;
          c.g = old;
          if (e < bestE) {
            bestE = e;
            best = i;
            bestDir = dir;
          }
        }
      });
      if (best < 0) break;
      {
        const c = cells[best];
        let ng = c.g + bestDir * c.step;
        if (ng < c.lb - 1e-9 && bestDir < 0) ng = 0;
        else if (c.g === 0 && bestDir > 0) ng = Math.ceil(c.lb / c.step - 1e-9) * c.step;
        c.g = ng;
      }
      cur = bestE;
    }
  };
  climb();
  // still short? add a food from the user's list to a meal where it fits (up to 4 additions)
  const shortOf = () => {
    const { day } = score();
    return keys.filter((k) => day[k] < t[k]! - tolOf(t[k]!));
  };
  for (let add = 0; add < 4 && shortOf().length; add++) {
    const before = score().e;
    let bestCell: Cell | null = null;
    let bestE = before - 1e-6;
    meals.forEach((m, j) => {
      for (const f of foods) {
        if (cells.some((c) => c.j === j && c.f.id === f.id)) continue;
        if (!m.canAdd(f)) continue;
        const r = role(f);
        if ((r === 'fruit' || r === 'snack') && cells.some((c) => c.f.id === f.id)) continue; // no repeats
        if (has(f, BREAKFAST_ONLY) && !cells.some((c) => c.j === j && c.g > 0 && oatsPartner(c.f))) continue; // never oats alone
        // only what the meal is still missing (no rice next to sweet potato); breakfast/snack may get a 2nd protein
        const same = cells.filter((c) => c.j === j && (c.role === r || (r === 'carb' && c.role === 'dish'))).length;
        if (same >= (r === 'protein' && m.slot !== 'l' && m.slot !== 'd' ? 2 : 1)) continue;
        const [lb, ub] = bounds(f, r, m.slot);
        if (ub <= 0) continue;
        const st = stepOf(f, r);
        const c: Cell = { j, f, role: r, g: snap(lb, st, lb, ub), lb, ub, step: st, fixed: false };
        cells.push(c);
        // try it a bit bigger too
        let e = score().e;
        for (let g = c.g + st; g <= ub + 1e-9; g += st) {
          const old = c.g;
          c.g = g;
          const e2 = score().e;
          if (e2 < e) e = e2;
          else {
            c.g = old;
            break;
          }
        }
        cells.pop();
        if (e < bestE) {
          bestE = e;
          bestCell = c;
        }
      }
    });
    if (!bestCell) break;
    cells.push(bestCell);
    climb();
  }
  // last check, meal by meal: protein and a carb in every meal, and never oats/cereal without milk/yogurt/eggs
  const mealSum = (j: number, k: 'p' | 'c') => cells.reduce((a, c) => a + (c.j === j ? (c.f[k] * c.g) / 100 : 0), 0);
  const live = (j: number) => cells.filter((c) => c.j === j && c.g > 0);
  const addCell = (j: number, f: Food) => {
    const r = role(f);
    const [lb, ub] = bounds(f, r, meals[j].slot);
    if (ub <= 0) return false;
    const st = stepOf(f, r);
    const old = cells.find((c) => c.j === j && c.f.id === f.id);
    if (old) old.g = snap(lb, st, lb, ub);
    else cells.push({ j, f, role: r, g: snap(lb, st, lb, ub), lb, ub, step: st, fixed: false });
    return true;
  };
  const isOats = (f: Food) => has(f, BREAKFAST_ONLY);
  let fixedSome = false;
  meals.forEach((m, j) => {
    if (m.locked) return;
    // a looser "fits this meal" for the last resort: kosher rules still hold, breakfast-only foods stay out of lunch/dinner
    const loose = (f: Food) => {
      const r = role(f);
      if ((m.slot === 'l' || m.slot === 'd') && (isOats(f) || r === 'snack' || r === 'drink')) return false;
      if (!inp.kosher || f.kind === 'p') return true;
      const ks = new Set(live(j).map((c) => c.f.kind));
      if (f.kind === 'd') return m.dairyOk && !ks.has('m');
      return !ks.has('d') && (m.slot === 'l' || m.slot === 'd' || m.kind !== 'd');
    };
    const pickFrom = (ok: (f: Food) => boolean, strict = true) => {
      const pool = foods.filter((f) => ok(f) && !live(j).some((c) => c.f.id === f.id));
      const fit = pool.filter((f) => m.canAdd(f));
      if (fit.length || strict) return fit.sort((a, b) => b.p - a.p)[0];
      // nothing that "belongs" here: fish/eggs/legumes before poultry before red meat
      const rank = (f: Food) => (f.cat === 'בשר' ? 2 : f.cat === 'עוף והודו' ? 1 : 0);
      return pool.filter(loose).sort((a, b) => rank(a) - rank(b) || b.p - a.p)[0];
    };
    // oats need a partner: one already in the meal, one from the list, or the oats go
    if (live(j).some((c) => isOats(c.f)) && !live(j).some((c) => oatsPartner(c.f))) {
      const inMeal = cells.find((c) => c.j === j && oatsPartner(c.f));
      const partner = inMeal?.f ?? pickFrom((f) => oatsPartner(f) && role(f) !== 'drink') ?? pickFrom(oatsPartner, false);
      if (partner && addCell(j, partner)) fixedSome = true;
      else {
        for (const c of cells) if (c.j === j && isOats(c.f)) c.g = 0;
        const carb = pickFrom((f) => (role(f) === 'carb' || role(f) === 'fruit') && !isOats(f));
        if (carb) addCell(j, carb);
        fixedSome = true;
      }
    }
    // protein
    if (mealSum(j, 'p') < (m.slot === 's' ? 7 : 10)) {
      const isProt = (f: Food) => role(f) === 'protein' || (role(f) === 'snack' && f.p >= 15);
      const prot = pickFrom(isProt) ?? pickFrom(isProt, false);
      if (prot && addCell(j, prot)) fixedSome = true;
    }
    // carb (bread/rice/fruit…; oats only with a partner)
    if (mealSum(j, 'c') < 10) {
      const partner = live(j).some((c) => oatsPartner(c.f));
      const isCarb = (f: Food) => (role(f) === 'carb' || role(f) === 'fruit') && (partner || !isOats(f));
      const carb = pickFrom(isCarb) ?? pickFrom(isCarb, false);
      if (carb && addCell(j, carb)) fixedSome = true;
      else if (!partner && m.slot !== 'l' && m.slot !== 'd') {
        // no bread or fruit: oats/cereal together with milk/yogurt from the list
        const oats = pickFrom(isOats, false);
        const pt = pickFrom(oatsPartner, false);
        if (oats && pt && addCell(j, pt) && addCell(j, oats)) fixedSome = true;
      }
    }
  });
  if (fixedSome) {
    // re-balance, but keep what was just added in the meal
    const keepers = cells.filter((c) => c.g > 0 && (c.role === 'protein' || c.role === 'carb' || oatsPartner(c.f) || c.f.p >= 10));
    const saved = keepers.map((c) => c.lb);
    keepers.forEach((c) => (c.lb = Math.max(c.lb, c.step)));
    climb();
    keepers.forEach((c, i) => (c.lb = saved[i]));
  }
  const finalDay = score().day;
  if (t.f && finalDay.f > t.f + tolOf(t.f))
    warnings.push(
      `השומן יצא ${Math.round(finalDay.f - t.f)} גרם מעל היעד: עם המזונות שבחרת אי אפשר להגיע לחלבון ולפחמימות עם פחות שומן. אפשר להעלות את יעד השומן או לבחור מזונות רזים יותר.`,
    );
  if (t.s && finalDay.s > t.s + 3)
    warnings.push(
      fixedDay.s > t.s
        ? `יעד הסוכר (עד ${t.s} גרם) נמוך מדי: הירקות לבד נותנים כ-${Math.round(fixedDay.s)} גרם סוכר טבעי.`
        : `הסוכר יצא ${Math.round(finalDay.s - t.s)} גרם מעל הגבול.`,
    );
  if (keys.some((k) => finalDay[k] < t[k]! - tolOf(t[k]!)))
    warnings.push('עם המזונות שבחרת ובכמויות הגיוניות אי אפשר להגיע לכל היעד. כדאי להוסיף לרשימה מזון מההצעות למעלה וליצור תפריט שוב.');

  const out: Meal[] = meals.map((m, j) => {
    const items: MealItem[] = [];
    for (const c of cells) {
      if (c.j !== j || c.g <= 0) continue;
      if (c.f.unit && c.f.unit[1] <= 150) items.push({ foodId: c.f.id, grams: c.g, count: Math.round((c.g / c.f.unit[1]) * 2) / 2 });
      else items.push({ foodId: c.f.id, grams: Math.round(c.g) });
    }
    // order inside a meal: protein, carb, vegetables, fat, the rest
    const ord: Role[] = ['protein', 'dish', 'carb', 'veg', 'fat', 'fruit', 'snack', 'drink'];
    const rOf = (id: string) => ord.indexOf(role(foods.find((f) => f.id === id)!));
    items.sort((a, b) => rOf(a.foodId) - rOf(b.foodId));
    return { time: m.time, slot: m.slot, type: m.kind, locked: m.locked || undefined, items };
  });
  // the meal kind may change after additions (kosher badge)
  out.forEach((m) => {
    const kinds = new Set(m.items.map((it) => foods.find((f) => f.id === it.foodId)!.kind));
    m.type = kinds.has('m') ? 'm' : kinds.has('d') ? 'd' : 'p';
  });

  // explain what is missing (once per role+slot)
  const seen = new Set<string>();
  const roleName: Partial<Record<Role, string>> = { protein: 'חלבון', carb: 'פחמימה' };
  const example: Partial<Record<string, string>> = {
    'carb-b': 'לחם, פיתה או שיבולת שועל',
    'carb-l': 'אורז, פסטה או תפוח אדמה',
    'carb-d': 'אורז, פסטה או תפוח אדמה',
    'protein-b': 'ביצים, קוטג׳ או יוגורט',
    'protein-l': 'עוף, בשר, דג או קטניות',
    'protein-d': 'עוף, בשר, דג או קטניות',
  };
  const uniqueMissing = missing.filter((x) => {
    const key = `${x.role}-${x.slot === 'd' ? 'l' : x.slot}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  for (const ms of uniqueMissing) {
    if (ms.slot === 's') {
      warnings.push('אין ברשימה מזון שמתאים לארוחת ביניים – כדאי להוסיף יוגורט, ביצה, פרי או אגוזים.');
      continue;
    }
    if (!roleName[ms.role]) continue;
    const k = ms.role === 'protein' ? 'p' : 'c';
    const filled = meals.every((m, j) => (m.slot === 'd' ? 'l' : m.slot) !== (ms.slot === 'd' ? 'l' : ms.slot) || mealSum(j, k) >= 10);
    const ex = example[`${ms.role}-${ms.slot}`] ?? '';
    warnings.push(
      filled
        ? `ל${SLOT_NAME[ms.slot]} השלמתי ${roleName[ms.role]} ממה שיש ברשימה. לארוחה מתאימה יותר כדאי להוסיף למשל ${ex}.`
        : `ל${SLOT_NAME[ms.slot]} חסר ${roleName[ms.role]} – הוסף למשל ${ex}.`,
    );
  }
  return { meals: out, warnings, missing: uniqueMissing, createdAt: Date.now() };
}

/** Foods that help close a gap in this nutrient (most of it per calorie), from the common list. */
export function helpersFor(k: 'p' | 'c' | 'f', kosher: boolean, exclude: Set<string>, ok: (f: Food) => boolean = () => true): Food[] {
  return FOODS.filter((f) => f.common && (!kosher || f.kosher) && !exclude.has(f.id) && ok(f) && f.kcal > 0 && f[k] > 0)
    .sort((a, b) => b[k] / b.kcal - a[k] / a.kcal)
    .slice(0, 3);
}

/** Common foods that fill a missing part of a meal. */
export function helpersForRole(r: Role, slot: Slot, kosher: boolean, exclude: Set<string>, ok: (f: Food) => boolean = () => true): Food[] {
  const names: Partial<Record<string, string[]>> = {
    'protein-b': ['ביצה', 'קוטג׳ 5%', 'יוגורט יווני 0%'],
    'protein-s': ['יוגורט יווני 0%', 'ביצה', 'בננה'],
    'protein-m': ['חזה עוף (מבושל/צלוי)', 'אמנון אפוי', 'עדשים מבושלות'],
    'carb-b': ['לחם מלא', 'פיתה', 'שיבולת שועל (יבשה)'],
    'carb-m': ['אורז לבן מבושל', 'פסטה מבושלת', 'תפוח אדמה אפוי'],
    'veg-m': ['עגבנייה', 'מלפפון', 'פלפל אדום'],
  };
  const key = `${r}-${slot === 'b' ? 'b' : slot === 's' && r === 'protein' ? 's' : 'm'}`;
  return (names[key] ?? [])
    .map((n) => FOODS.find((f) => f.id === n))
    .filter((f): f is Food => !!f && !exclude.has(f.id) && ok(f) && (!kosher || f.kosher));
}

/** Foods that can take the place of `food` in this meal: same role, fit the meal and its kosher kind. */
export function alternativesFor(food: Food, meal: Meal, pool: Food[], kosher: boolean): Food[] {
  const r = roleOf(food);
  const slot = meal.slot ?? 'l';
  const inMeal = new Set(meal.items.map((it) => it.foodId));
  return pool.filter(
    (f) =>
      !inMeal.has(f.id) &&
      roleOf(f) === r &&
      okFor(f, r, slot) &&
      (!kosher || (f.kosher && (f.kind === 'p' || f.kind === food.kind))),
  );
}
