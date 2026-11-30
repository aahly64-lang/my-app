// Vitamins & minerals: names, units and the recommended daily amount (adults, US/EU DRI – same numbers the
// Israeli Ministry of Health uses). Values per 100 g come from צמרת (src/microDb.json, scripts/build-micro.py).
import { FOODS, Food } from './foods';

export interface Micro {
  name: string;
  unit: string;
  m: number; // daily recommendation, men
  f: number; // women
  max?: boolean; // an upper limit, not a goal (sodium)
}
// same order as KEYS in scripts/build-micro.py
export const MICROS: Micro[] = [
  { name: 'סיבים תזונתיים', unit: 'גרם', m: 30, f: 25 },
  { name: 'סידן', unit: 'מ״ג', m: 1000, f: 1000 },
  { name: 'ברזל', unit: 'מ״ג', m: 8, f: 18 },
  { name: 'מגנזיום', unit: 'מ״ג', m: 420, f: 320 },
  { name: 'אשלגן', unit: 'מ״ג', m: 3400, f: 2600 },
  { name: 'נתרן', unit: 'מ״ג', m: 2300, f: 2300, max: true },
  { name: 'אבץ', unit: 'מ״ג', m: 11, f: 8 },
  { name: 'ויטמין A', unit: 'מק״ג', m: 900, f: 700 },
  { name: 'ויטמין C', unit: 'מ״ג', m: 90, f: 75 },
  { name: 'ויטמין D', unit: 'מק״ג', m: 15, f: 15 },
  { name: 'ויטמין E', unit: 'מ״ג', m: 15, f: 15 },
  { name: 'ויטמין B1', unit: 'מ״ג', m: 1.2, f: 1.1 },
  { name: 'ויטמין B2', unit: 'מ״ג', m: 1.3, f: 1.1 },
  { name: 'ויטמין B3 (ניאצין)', unit: 'מ״ג', m: 16, f: 14 },
  { name: 'ויטמין B6', unit: 'מ״ג', m: 1.3, f: 1.3 },
  { name: 'חומצה פולית', unit: 'מק״ג', m: 400, f: 400 },
  { name: 'ויטמין B12', unit: 'מק״ג', m: 2.4, f: 2.4 },
];

export interface MicroTotals {
  values: number[];
  /** share of the grams whose food has a value for this nutrient (0–1): low = the number is a lower bound */
  known: number[];
}

export function microTotals(items: { foodId: string; grams: number }[], foodById: (id: string) => Food | undefined): MicroTotals {
  const values = MICROS.map(() => 0);
  const knownG = MICROS.map(() => 0);
  let allG = 0;
  for (const it of items) {
    const fd = foodById(it.foodId);
    if (!fd) continue;
    allG += it.grams;
    MICROS.forEach((_, i) => {
      const v = fd.mic?.[i];
      if (v === null || v === undefined) return;
      values[i] += (v * it.grams) / 100;
      knownG[i] += it.grams;
    });
  }
  return { values, known: knownG.map((g) => (allG ? g / allG : 1)) };
}

export const rdaOf = (m: Micro, sex: 'm' | 'f' = 'm') => (sex === 'f' ? m.f : m.m);

/** ✅ / 🟡 / 🔴 for a share of the daily amount (sodium: too much is red) */
export function microMark(m: Micro, share: number): '✅' | '🟡' | '🔴' {
  if (m.max) return share > 1 ? '🔴' : share > 0.8 ? '🟡' : '✅';
  return share >= 0.8 ? '✅' : share >= 0.5 ? '🟡' : '🔴';
}

export const fmtMicro = (v: number) => (v >= 100 ? String(Math.round(v)) : v >= 10 ? v.toFixed(0) : v >= 1 ? v.toFixed(1) : v.toFixed(2));

/** Common foods rich in this nutrient (per calorie), for "missing" suggestions. */
export function richIn(i: number, ok: (f: Food) => boolean, exclude: Set<string>, n = 3): Food[] {
  return FOODS.filter((f) => f.common && f.kcal > 20 && ok(f) && !exclude.has(f.id) && (f.mic?.[i] ?? 0) > 0)
    .sort((a, b) => (b.mic![i]! / b.kcal) - (a.mic![i]! / a.kcal))
    .slice(0, n);
}
