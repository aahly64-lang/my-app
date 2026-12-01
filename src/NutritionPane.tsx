import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, ScrollView, Share, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import * as FileSystem from 'expo-file-system';
import { useAppStyles } from './appStyles';
import { useTheme } from './theme';
import { PopupShell, confirm } from './ui';
import { AiFoodItem, AiFoodPopup } from './AiFood';
import { AiAnswerPopup } from './AiUI';
import { AI_SETUP_MSG, aiAvailable, aiNutritionAnswer, aiReadLabel, aiRecipe } from './aiTools';
import * as ImagePicker from 'expo-image-picker';
import { hhmm, parseHHMM, pickTimeWheels } from './pickers';
import { FOODS, FOOD_CATS, Food, FoodKind, KIND_LABEL } from './foods';
import { KeepMeal, Meal, MealItem, Plan, SLOT_NAME, Totals, alternativesFor, slotsFor, helpersFor, helpersForRole, makePlan, totalsOf } from './mealPlan';
import { byEye, dryNote } from './measures';
import { MICROS, fmtMicro, microMark, microTotals, rdaOf, richIn } from './micro';
import {
  ManualMeal,
  NutritionProfile,
  NutritionState,
  Task,
  defaultNutrition,
  loadNutrition,
  loadTasks,
  localDateString,
  newId,
  saveNutrition,
  saveTasks,
} from './storage';

const MY_CAT = 'המזונות שהוספתי';
const GAPS = [2, 2.5, 3, 3.5, 4, 5];
const MACROS: { k: 'p' | 'c' | 'f' | 's'; label: string }[] = [
  { k: 'p', label: 'חלבון' },
  { k: 'c', label: 'פחמימות' },
  { k: 'f', label: 'שומן' },
  { k: 's', label: 'סוכר (עד)' },
];

const STYLES = {
  bal: { label: 'מאוזן', p: 0.3, c: 0.4, f: 0.3 },
  prot: { label: 'עתיר חלבון', p: 0.4, c: 0.35, f: 0.25 },
  low: { label: 'דל פחמימות', p: 0.35, c: 0.25, f: 0.4 },
} as const;
const ACTS: [number, string][] = [
  [1.2, 'יושבני'],
  [1.375, 'קלה'],
  [1.55, 'בינונית'],
  [1.725, 'גבוהה'],
];
const GOALS: [NutritionProfile['goal'], string][] = [
  ['lose', 'ירידה'],
  ['keep', 'שמירה'],
  ['gain', 'עלייה'],
];
const WEEKDAYS = ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'ש׳'];
const GLUTEN = /לחם|פיתה|לחמני|בגט|חלה|טוסט|פסטה|ספגטי|לזניה|ניוקי|קוסקוס|בורגול|פתיתים|אטריות|שיבולת שועל|קוואקר|חיטה|שעורה|כוסמין|גריסים|פריקה|דגני בוקר|גרנולה|קורנפלקס|מוזלי|מוסלי|בורקס|פיצה|שניצל|מאפה|קרואסון|עוגה|עוגיות|עוגייה|קרקר|ביסקוויט|וופל|בייגל|טורטיה|לאפה|מצה|פירורי|ופל|במבה|ביסלי|כריך|סייטן/;
const NO_GLUTEN_OK = /ללא גלוטן|כוסמת|אורז|תירס/;
const defaultProfile = (): NutritionProfile => ({ w: '', h: '', age: '', sex: 'm', act: 1.375, goal: 'keep' });

const r0 = (n: number) => Math.round(n);
/** search ignores ׳ / ' / " differences (קוטג' = קוטג׳) */
const norm = (x: string) => x.replace(/[׳'"״`]/g, '').trim();
const numOrUndef = (s: string) => {
  const v = parseFloat(s.replace(',', '.'));
  return Number.isFinite(v) && v > 0 ? v : undefined;
};
const clock = (min: number) => {
  const m = ((Math.round(min) % 1440) + 1440) % 1440;
  return hhmm(Math.floor(m / 60), m % 60);
};
const per100 = (f: Food) =>
  `100 גרם: ${r0(f.kcal)} קל׳ · חלבון ${f.p} · פחמ׳ ${f.c} · שומן ${f.f} · סוכר ${f.sugarUnknown ? '?' : f.s}`;

type CustomDraft = { id?: string; name: string; kind: FoodKind; p: string; c: string; f: string; s: string; kcal: string };

export default function NutritionPane({ dataVersion }: { active: boolean; dataVersion: number }) {
  const styles = useAppStyles();
  const c = useTheme();
  const s = useMemo(() => makeStyles(c), [c]);
  const [st, setSt] = useState<NutritionState>(defaultNutrition());
  const [query, setQuery] = useState('');
  const [cat, setCat] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [custom, setCustom] = useState<CustomDraft | null>(null);
  const [swap, setSwap] = useState<{ j: number; foodId: string } | null>(null);
  const [calc, setCalc] = useState<NutritionProfile | null>(null);
  const [saveName, setSaveName] = useState<string | null>(null);
  const [shop, setShop] = useState<number | null>(null); // days
  const [addTo, setAddTo] = useState<number | null>(null); // manual: meal index to add a food to
  const [addQuery, setAddQuery] = useState('');
  const [aiTo, setAiTo] = useState<number | null>(null);
  const [aiQa, setAiQa] = useState<null | 'ask' | 'recipe'>(null);
  const [labelBusy, setLabelBusy] = useState(false); // manual: meal index for ✨ "what I ate"
  const [amt, setAmt] = useState<{ j: number; idx: number | null; foodId: string; val: string; units: boolean } | null>(null);
  const [rename, setRename] = useState<{ j: number; name: string } | null>(null);
  const [micro, setMicro] = useState<{ title: string; items: { foodId: string; grams: number }[]; day: boolean } | null>(null);

  useEffect(() => {
    loadNutrition().then(setSt);
  }, [dataVersion]);

  const update = (patch: Partial<NutritionState>) =>
    setSt((prev) => {
      const next = { ...prev, ...patch };
      saveNutrition(next);
      return next;
    });

  const allFoods = useMemo(() => [...FOODS, ...st.custom.map((f) => ({ ...f, cat: MY_CAT, custom: true }))], [st.custom]);
  const foodById = useMemo(() => {
    const m = new Map(allFoods.map((f) => [f.id, f]));
    return (id: string) => m.get(id);
  }, [allFoods]);
  const normName = useMemo(() => new Map(allFoods.map((f) => [f.id, norm(f.name)])), [allFoods]);
  const nn = (f: Food) => normName.get(f.id) ?? f.name;
  const dislike = useMemo(() => new Set(st.dislike ?? []), [st.dislike]);
  const must = st.must ?? [];
  /** without gluten / lactose when asked */
  const dietOk = (f: Food) =>
    !(st.noGluten && GLUTEN.test(f.name) && !NO_GLUTEN_OK.test(f.name)) && !(st.noLactose && f.kind === 'd' && !/ללא לקטוז|טבעוני|סויה|שקדים|שיבולת/.test(f.name));
  const visible = (f: Food) => (!st.kosher || f.kosher) && dietOk(f);
  const suggestOk = (f: Food) => dietOk(f) && !dislike.has(f.id);
  const selectedFoods = st.selected.map(foodById).filter((f): f is Food => !!f);
  const planFoods = selectedFoods.filter(dietOk);

  const sty = STYLES[st.style ?? 'bal'];
  const kcalIn = numOrUndef(st.kcal ?? '');
  const byKcal = st.tmode === 'k';
  const targets = byKcal
    ? {
        p: kcalIn ? r0((kcalIn * sty.p) / 4) : undefined,
        c: kcalIn ? r0((kcalIn * sty.c) / 4) : undefined,
        f: kcalIn ? r0((kcalIn * sty.f) / 9) : undefined,
        s: numOrUndef(st.targets.s),
      }
    : {
        p: numOrUndef(st.targets.p),
        c: numOrUndef(st.targets.c),
        f: numOrUndef(st.targets.f),
        s: numOrUndef(st.targets.s),
      };
  const kcalTarget = (targets.p ?? 0) * 4 + (targets.c ?? 0) * 4 + (targets.f ?? 0) * 9;
  const [sh, sm] = parseHHMM(st.start);
  const startMin = sh * 60 + sm;
  const times = Array.from({ length: st.meals }, (_, j) => startMin + j * st.gap * 60);
  const [th, tm] = parseHHMM(st.trainAt ?? '17:00');
  const trainMin = st.trainOn ? th * 60 + tm : undefined;
  const keyFor = (selected: string[]) =>
    JSON.stringify([selected, targets, st.meals, st.start, st.gap, st.kosher, st.wait, st.custom.length, trainMin, must, st.noGluten, st.noLactose]);
  const inputsKey = keyFor(st.selected);
  const today = localDateString();

  // ---------- foods ----------

  const toggle = (id: string) =>
    st.selected.includes(id)
      ? update({ selected: st.selected.filter((x) => x !== id), must: must.filter((x) => x !== id) })
      : update({ selected: [...st.selected, id], dislike: (st.dislike ?? []).filter((x) => x !== id) });

  /** long press on a food: ☆ every day / 🚫 not for me / edit (own foods) */
  const foodMenu = (f: Food) => {
    const starred = must.includes(f.id);
    const disliked = dislike.has(f.id);
    // Android shows at most 3 buttons: own foods get "edit" instead of "cancel" (tap outside closes)
    const opts: { text: string; style?: 'cancel' | 'destructive'; onPress?: () => void }[] = [
      f.custom ? { text: '✏️ עריכה', onPress: () => openCustom(f) } : { text: 'ביטול', style: 'cancel' },
    ];
    opts.push({
      text: disliked ? 'בטל "לא בשבילי"' : '🚫 לא בשבילי',
      onPress: () =>
        disliked
          ? update({ dislike: (st.dislike ?? []).filter((x) => x !== f.id) })
          : update({
              dislike: [...(st.dislike ?? []), f.id],
              selected: st.selected.filter((x) => x !== f.id),
              must: must.filter((x) => x !== f.id),
            }),
    });
    opts.push({
      text: starred ? 'בטל ☆' : '☆ כל יום בתפריט',
      onPress: () =>
        starred
          ? update({ must: must.filter((x) => x !== f.id) })
          : update({
              must: [...must, f.id],
              selected: st.selected.includes(f.id) ? st.selected : [...st.selected, f.id],
              dislike: (st.dislike ?? []).filter((x) => x !== f.id),
            }),
    });
    Alert.alert(f.name, '☆ = ייכנס לתפריט כל יום. 🚫 = לא יוצע לך יותר.', opts, { cancelable: true });
  };

  const q = query.trim();
  // every word must appear (e.g. "חזה עוף צלוי"); the common list and own foods come first
  const words = norm(q).split(/\s+/).filter(Boolean);
  const matches = q
    ? allFoods.filter((f) => visible(f) && words.every((w) => nn(f).includes(w)))
    : cat
      ? allFoods.filter((f) => visible(f) && f.cat === cat)
      : [];
  const rank = (f: Food) => (f.custom ? 0 : f.common ? 1 : nn(f).startsWith(words[0] ?? '') ? 2 : 3);
  const LIMIT = 60;
  const results = [...matches].sort((a, b) => rank(a) - rank(b) || a.name.length - b.name.length).slice(0, LIMIT);
  const cats = [...FOOD_CATS, ...(st.custom.length ? [MY_CAT] : [])];

  const openCustom = (f?: Food) =>
    setCustom(
      f
        ? { id: f.id, name: f.name, kind: f.kind, p: String(f.p), c: String(f.c), f: String(f.f), s: String(f.s), kcal: String(f.kcal) }
        : { name: q, kind: 'p', p: '', c: '', f: '', s: '', kcal: '' }
    );

  const saveCustom = () => {
    if (!custom) return;
    const name = custom.name.trim();
    if (!name) {
      Alert.alert('חסר שם', 'כתוב שם למזון.');
      return;
    }
    if (allFoods.some((f) => f.name === name && f.id !== custom.id)) {
      Alert.alert('כבר קיים', `"${name}" כבר נמצא ברשימה.`);
      return;
    }
    const v = (x: string) => numOrUndef(x) ?? 0;
    const p = v(custom.p);
    const cc = v(custom.c);
    const f = v(custom.f);
    const food: Food = {
      id: custom.id ?? `c-${newId()}`,
      name,
      cat: MY_CAT,
      kind: custom.kind,
      p,
      c: cc,
      f,
      s: Math.min(v(custom.s), cc || v(custom.s)),
      kcal: numOrUndef(custom.kcal) ?? r0(p * 4 + cc * 4 + f * 9),
      kosher: true,
      max: 400,
      custom: true,
    };
    const exists = st.custom.some((x) => x.id === food.id);
    update({
      custom: exists ? st.custom.map((x) => (x.id === food.id ? food : x)) : [...st.custom, food],
      selected: st.selected.includes(food.id) ? st.selected : [...st.selected, food.id],
    });
    setCustom(null);
  };

  const deleteCustom = () => {
    const id = custom?.id;
    if (!id) return;
    confirm('מחיקת מזון', 'למחוק את המזון הזה?', 'מחק', () => {
      update({ custom: st.custom.filter((x) => x.id !== id), selected: st.selected.filter((x) => x !== id) });
      setCustom(null);
    });
  };

  // ---------- plan ----------

  const baseInput = (variant: number, selected = st.selected) => ({
    foods: selected.map(foodById).filter((f): f is Food => !!f).filter(dietOk),
    targets,
    meals: st.meals,
    start: startMin,
    gapMin: st.gap * 60,
    kosher: st.kosher,
    waitHours: st.wait,
    variant,
    trainAt: trainMin,
    must,
  });

  const canBuild = () => {
    if (!planFoods.length) {
      Alert.alert('אין מזונות', 'בחר קודם את המזונות שיש לך (בחלק "המזונות שלי").');
      return false;
    }
    if (!targets.p && !targets.c && !targets.f) {
      Alert.alert('חסר יעד', byKcal ? 'כתוב כמה קלוריות ביום.' : 'כתוב לפחות יעד אחד: חלבון, פחמימות או שומן (בגרמים ליום).');
      return false;
    }
    return true;
  };
  /** run the (short) calculation after the spinner shows */
  const busyRun = (fn: () => void) => {
    setBusy(true);
    setTimeout(() => {
      try {
        fn();
      } finally {
        setBusy(false);
      }
    }, 30);
  };

  const manualMode = st.mode === 'manual';
  const manual = st.manual;
  const kindOfItems = (items: MealItem[]): 'm' | 'd' | 'p' => {
    const ks = new Set(items.map((it) => foodById(it.foodId)?.kind));
    return ks.has('m') ? 'm' : ks.has('d') ? 'd' : 'p';
  };
  const manualPlan: Plan | undefined = manual
    ? { meals: manual.meals.map((m) => ({ ...m, type: kindOfItems(m.items) })), warnings: [], createdAt: manual.createdAt }
    : undefined;
  const week = manualMode ? undefined : st.week;
  const dayIdx = week ? Math.min(st.day ?? 0, week.plans.length - 1) : 0;
  const plan: (Plan & { key?: string }) | undefined = manualMode ? manualPlan : week ? week.plans[dayIdx] : st.plan;
  const planKey = week ? week.key : st.plan?.key;
  /** write the shown day's plan back (one day, or a day of the week) */
  const setCurPlan = (p: Plan, key = planKey ?? inputsKey, extra: Partial<NutritionState> = {}) => {
    if (week) update({ week: { ...week, plans: week.plans.map((x, i) => (i === dayIdx ? p : x)), key }, ...extra });
    else update({ plan: { ...p, key }, ...extra });
  };
  const lockedKeep = (p?: Plan): (KeepMeal | null)[] | undefined =>
    p && p.meals.length === st.meals && p.meals.some((m) => m.locked) ? p.meals.map((m) => (m.locked ? { items: m.items, locked: true } : null)) : undefined;

  /** a new one-day menu (variant 0), or "another menu" (keeps locked meals) */
  const build = (variant: number) => {
    if (!canBuild()) return;
    busyRun(() => {
      const keep = variant > 0 ? lockedKeep(plan) : undefined;
      const p = makePlan({ ...baseInput(variant), keep });
      if (week && variant > 0) setCurPlan(p, inputsKey, { variant });
      else update({ plan: { ...p, key: inputsKey }, variant, week: undefined });
    });
  };

  /** 7 days from the same foods, each day different from the days before it */
  const buildWeek = () => {
    if (!canBuild()) return;
    busyRun(() => {
      const prevUse: Record<string, number> = {};
      const plans: Plan[] = [];
      for (let d = 0; d < 7; d++) {
        const p = makePlan({ ...baseInput(st.variant + d * 7 + 1), prevUse: { ...prevUse } });
        for (const id of Object.keys(prevUse)) prevUse[id] *= 0.5; // yesterday counts more than last week
        for (const m of p.meals) for (const it of m.items) prevUse[it.foodId] = (prevUse[it.foodId] ?? 0) + 1;
        plans.push(p);
      }
      update({ week: { plans, key: inputsKey, start: new Date().getDay() }, day: 0 });
    });
  };

  // swap one food in a meal: the rest of the day keeps its foods, the grams are fitted again
  const doSwap = (nid: string) => {
    if (!swap || !plan) return;
    const sel = st.selected.includes(nid) ? st.selected : [...st.selected, nid];
    const keep: KeepMeal[] = plan.meals.map((m, j) => ({
      locked: m.locked,
      items: j === swap.j ? m.items.map((it) => (it.foodId === swap.foodId ? { foodId: nid, grams: it.grams } : it)) : m.items,
    }));
    setSwap(null);
    busyRun(() => {
      const p = makePlan({ ...baseInput(st.variant, sel), keep });
      p.meals.forEach((m, j) => (m.locked = keep[j].locked || undefined));
      setCurPlan(p, keyFor(sel), sel !== st.selected ? { selected: sel } : {});
    });
  };
  const toggleLock = (j: number) => {
    if (!plan) return;
    setCurPlan({ ...plan, meals: plan.meals.map((m, i) => (i === j ? { ...m, locked: !m.locked || undefined } : m)) });
  };

  const dayItems = plan ? plan.meals.flatMap((m) => m.items) : [];
  const day: Totals | null = plan ? totalsOf(dayItems, foodById) : null;
  const usedIds = new Set([...st.selected, ...(st.dislike ?? [])]);

  // ---------- "I ate it" + water (per date) ----------
  const track = st.track && st.track.date === today ? st.track : { date: today, key: 0, eaten: [] as number[], water: 0 };
  const eaten = plan && track.key === plan.createdAt ? track.eaten : [];
  const toggleEaten = (j: number) => {
    if (!plan) return;
    const e = eaten.includes(j) ? eaten.filter((x) => x !== j) : [...eaten, j];
    update({ track: { ...track, key: plan.createdAt, eaten: e } });
  };
  const weightKg = numOrUndef(st.profile?.w ?? '');
  const waterL = Math.round(((weightKg ? weightKg * 0.035 : 2.5) + (st.trainOn ? 0.5 : 0)) * 10) / 10;
  const glasses = Math.ceil(waterL / 0.25);
  const setWater = (n: number) => update({ track: { ...track, water: Math.max(0, Math.min(30, n)) } });

  const macroLine = (t: Totals) => `חלבון ${r0(t.p)} · פחמ׳ ${r0(t.c)} · שומן ${r0(t.f)} · סוכר ${r0(t.s)} · ${r0(t.kcal)} קל׳`;

  const resetAll = () =>
    Alert.alert('🗑 התחל מחדש', 'מה למחוק?', [
      { text: 'ביטול', style: 'cancel' },
      { text: 'נקה הכול', style: 'destructive', onPress: () => update({ plan: undefined, week: undefined, selected: [], must: [], variant: 0 }) },
      { text: 'מחק רק את התפריט', onPress: () => update({ plan: undefined, week: undefined, variant: 0 }) },
    ]);

  // ---------- saved menus ----------
  const saved = st.saved ?? [];
  const doSave = () => {
    if (!plan || saveName === null) return;
    const name = saveName.trim() || `תפריט ${today.split('-').reverse().join('/')}`;
    const { key: _k, ...bare } = plan as Plan & { key?: string };
    update({ saved: [{ id: newId(), name, plan: bare, createdAt: Date.now() }, ...saved].slice(0, 30) });
    setSaveName(null);
  };
  const openSaved = (x: (typeof saved)[number]) =>
    x.plan.meals.some((m) => m.name)
      ? update({ manual: { meals: x.plan.meals.map((m) => ({ name: m.name ?? '', time: m.time, items: m.items })), createdAt: Date.now() }, mode: 'manual' })
      : update({ plan: { ...x.plan, createdAt: Date.now(), key: inputsKey }, week: undefined, mode: 'auto' });
  const deleteSaved = (x: (typeof saved)[number]) =>
    confirm('מחיקת תפריט שמור', `למחוק את "${x.name}"?`, 'מחק', () => update({ saved: saved.filter((y) => y.id !== x.id) }));

  // ---------- shopping list ----------
  const shopLines = (days: number) => {
    const plans: Plan[] = week ? (days >= 7 ? week.plans : week.plans.slice(dayIdx, dayIdx + days)) : plan ? [plan] : [];
    const reps = week ? (days > week.plans.length ? Math.ceil(days / week.plans.length) : 1) : days;
    const sum = new Map<string, number>();
    for (const p of plans) for (const m of p.meals) for (const it of m.items) sum.set(it.foodId, (sum.get(it.foodId) ?? 0) + it.grams * reps);
    const byCat = new Map<string, string[]>();
    for (const [id, g] of sum) {
      const fd = foodById(id);
      if (!fd) continue;
      let amt: string;
      if (fd.unit && fd.unit[1] <= 150) amt = `${fd.unit[0]} × ${Math.ceil(g / fd.unit[1])}`;
      else if (g >= 1000) amt = `${(Math.round(g / 100) / 10).toString()} ק״ג`;
      else amt = `${Math.ceil(g / 10) * 10} גרם`;
      const line = `${fd.name} – ${amt}`;
      byCat.set(fd.cat, [...(byCat.get(fd.cat) ?? []), line]);
    }
    return [...byCat.entries()].sort((a, b) => a[0].localeCompare(b[0], 'he'));
  };
  const shopText = (days: number) =>
    [`🛒 רשימת קניות לתפריט (${days === 1 ? 'יום אחד' : `${days} ימים`})`, ...shopLines(days).flatMap(([cat, ls]) => ['', `*${cat}*`, ...ls.map((l) => `☐ ${l}`)])].join('\n');
  const shopToTasks = async (days: number) => {
    const tasks = await loadTasks();
    const minOrder = tasks.reduce((a, t) => Math.min(a, t.order), 0);
    const task: Task = {
      id: newId(),
      title: `🛒 קניות לתפריט (${days === 1 ? 'יום אחד' : `${days} ימים`})`,
      done: false,
      createdAt: Date.now(),
      order: minOrder - 1,
      subtasks: shopLines(days).flatMap(([, ls]) => ls.map((l) => ({ id: newId(), title: l, done: false }))),
    };
    await saveTasks([task, ...tasks]);
    setShop(null);
    Alert.alert('🛒 רשימת קניות', 'הרשימה נוספה כמשימה בטאב המשימות (עם פריט לכל מוצר).');
  };

  // ---------- target calculator ----------
  const calcResult = (pr: NutritionProfile) => {
    const w = numOrUndef(pr.w);
    const h = numOrUndef(pr.h);
    const a = numOrUndef(pr.age);
    if (!w || !h || !a) return null;
    const bmr = 10 * w + 6.25 * h - 5 * a + (pr.sex === 'm' ? 5 : -161);
    const kcal = Math.round((bmr * pr.act * (pr.goal === 'lose' ? 0.85 : pr.goal === 'gain' ? 1.1 : 1)) / 10) * 10;
    const p = Math.round(w * (pr.goal === 'keep' ? 1.6 : pr.goal === 'lose' ? 2 : 1.8));
    const f = Math.round((kcal * 0.25) / 9);
    const cc = Math.max(0, Math.round((kcal - p * 4 - f * 9) / 4));
    return { kcal, p, c: cc, f };
  };

  // ---------- share the menu (text for WhatsApp, or a PDF) ----------
  const amountOf = (it: { grams: number; count?: number }, fd: Food) =>
    it.count && fd.unit ? `${fd.unit[0]} × ${it.count} (${r0(it.grams)} גרם)` : `${r0(it.grams)} גרם`;
  const mealTitle = (m: Meal, j: number) => `${m.name ?? (m.slot ? SLOT_NAME[m.slot] : `ארוחה ${j + 1}`)} · ${clock(m.time)}`;
  const kindWord = (m: Meal) => (st.kosher ? (m.type === 'm' ? ' (בשרית)' : m.type === 'd' ? ' (חלבית)' : ' (פרווה)') : '');
  const targetsLine = () => {
    const parts = [
      targets.p ? `חלבון ${targets.p}` : '',
      targets.c ? `פחמ׳ ${targets.c}` : '',
      targets.f ? `שומן ${targets.f}` : '',
      targets.s ? `סוכר עד ${targets.s}` : '',
    ].filter(Boolean);
    return parts.length ? `יעד: ${parts.join(' · ')} גרם` : '';
  };
  const menuText = () => {
    if (!plan || !day) return '';
    const out: string[] = [week ? `🍽 התפריט שלי – יום ${WEEKDAYS[(week.start + dayIdx) % 7]}` : '🍽 התפריט שלי'];
    plan.meals.forEach((m, j) => {
      out.push('', `*${mealTitle(m, j)}*${kindWord(m)}`);
      for (const it of m.items) {
        const fd = foodById(it.foodId);
        const eye = fd ? byEye(fd, it.grams) : null;
        const dry = fd ? dryNote(fd) : null;
        if (fd) out.push(`• ${fd.name} – ${amountOf(it, fd)}${eye ? ` (${eye})` : ''}${dry ? ` – ${dry}` : ''}`);
      }
    });
    out.push('', `*סה״כ ליום:* ${macroLine(day)}`);
    const tl = targetsLine();
    if (tl) out.push(tl);
    out.push(`💧 מים: כ-${waterL} ליטר ביום (${glasses} כוסות)`);
    return out.join('\n');
  };
  const esc = (x: string) => x.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const menuHtml = () => {
    if (!plan || !day) return '';
    const meals = plan.meals
      .map((m, j) => {
        const rows = m.items
          .map((it) => {
            const fd = foodById(it.foodId);
            const eye = fd ? byEye(fd, it.grams) : null;
            return fd ? `<tr><td>${esc(fd.name)}</td><td class="n">${esc(amountOf(it, fd))}${eye ? `<br><span class="sub">${esc(eye)}</span>` : ''}</td></tr>` : '';
          })
          .join('');
        return `<div class="meal"><h2>${esc(mealTitle(m, j))}${esc(kindWord(m))}</h2><table>${rows}</table><p class="sub">${esc(macroLine(totalsOf(m.items, foodById)))}</p></div>`;
      })
      .join('');
    return `<!doctype html><html dir="rtl" lang="he"><head><meta charset="utf-8"><style>
body{font-family:sans-serif;direction:rtl;margin:28px;color:#222}
h1{font-size:22px;margin:0 0 4px}h2{font-size:16px;margin:0 0 6px}
.meal{border:1px solid #ccc;border-radius:8px;padding:10px 14px;margin:12px 0;page-break-inside:avoid}
table{width:100%;border-collapse:collapse}td{padding:3px 0;font-size:14px}td.n{text-align:left;white-space:nowrap}
.sub{color:#666;font-size:12px;margin:6px 0 0}.day{font-weight:bold;margin-top:16px}
</style></head><body><h1>🍽 התפריט שלי</h1><p class="sub">${esc(targetsLine())}</p>${meals}
<p class="day">סה״כ ליום: ${esc(macroLine(day))}</p><p class="sub">💧 מים: כ-${waterL} ליטר ביום (${glasses} כוסות)</p><p class="sub">הערכים בקירוב, לפי טבלאות תזונה. כמויות של מזון מבושל – אחרי בישול.</p></body></html>`;
  };
  const shareText = () => {
    Share.share({ message: menuText() }).catch(() => {});
  };
  const sharePdf = async () => {
    try {
      const { uri } = await Print.printToFileAsync({ html: menuHtml() });
      let file = uri;
      try {
        const dest = `${FileSystem.cacheDirectory}תפריט.pdf`;
        await FileSystem.deleteAsync(dest, { idempotent: true });
        await FileSystem.moveAsync({ from: uri, to: dest });
        file = dest;
      } catch {}
      await Sharing.shareAsync(file, { mimeType: 'application/pdf', dialogTitle: 'שיתוף התפריט', UTI: 'com.adobe.pdf' });
    } catch (e: any) {
      Alert.alert('שיתוף התפריט', 'לא הצלחתי ליצור PDF: ' + (e?.message ?? ''));
    }
  };
  const shareMenu = () =>
    Alert.alert('📤 שיתוף התפריט', 'איך לשתף?', [
      { text: 'ביטול', style: 'cancel' },
      { text: '📄 PDF', onPress: sharePdf },
      { text: '💬 טקסט (ווטסאפ)', onPress: shareText },
    ]);

  const mealCard = (m: Meal, j: number) => {
    const t = totalsOf(m.items, foodById);
    const badge = st.kosher ? (m.type === 'm' ? '🍗 בשרית' : m.type === 'd' ? '🥛 חלבית' : '🥗 פרווה') : null;
    const ate = eaten.includes(j);
    return (
      <View key={j} style={[styles.card, ate && { opacity: 0.6 }]}>
        <View style={[styles.row, { marginBottom: 4 }]}>
          <Text style={[styles.subTitle, styles.flex1, { marginBottom: 0 }]}>{mealTitle(m, j)}</Text>
          {badge ? <Text style={s.badge}>{badge}</Text> : null}
        </View>
        <View style={[styles.row, { marginBottom: 2 }]}>
          <TouchableOpacity style={[styles.chip, styles.chipSmall, ate && styles.chipActive]} onPress={() => toggleEaten(j)}>
            <Text style={[styles.chipText, ate && styles.chipTextActive]}>{ate ? '✓ אכלתי' : '○ אכלתי'}</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.chip, styles.chipSmall, m.locked && styles.chipActive]} onPress={() => toggleLock(j)}>
            <Text style={[styles.chipText, m.locked && styles.chipTextActive]}>{m.locked ? '🔒 נעולה' : '🔓 נעל'}</Text>
          </TouchableOpacity>
          {m.items.length ? (
            <TouchableOpacity style={[styles.chip, styles.chipSmall]} onPress={() => setMicro({ title: mealTitle(m, j), items: m.items, day: false })}>
              <Text style={styles.chipText}>🔬 ויטמינים</Text>
            </TouchableOpacity>
          ) : null}
        </View>
        {m.items.length === 0 ? <Text style={styles.itemSub}>אין מה לשים בארוחה הזו (מעט מזונות או יעד נמוך).</Text> : null}
        {m.items.map((it) => {
          const fd = foodById(it.foodId);
          if (!fd) return null;
          const eye = byEye(fd, it.grams);
          const dry = dryNote(fd);
          return (
            <TouchableOpacity key={it.foodId} style={s.itemRow} onPress={() => (m.locked ? toggleLock(j) : setSwap({ j, foodId: it.foodId }))} disabled={busy}>
              <Text style={[styles.itemTitle, styles.flex1]}>
                • {fd.name}
                {must.includes(fd.id) ? ' ☆' : ''}
              </Text>
              <View style={{ alignItems: 'flex-end' }}>
                <Text style={s.amount}>{amountOf(it, fd)}</Text>
                {eye ? <Text style={styles.itemSub}>{eye}</Text> : null}
                {dry ? <Text style={styles.itemSub}>{dry}</Text> : null}
              </View>
            </TouchableOpacity>
          );
        })}
        {m.items.length ? <Text style={[styles.itemSub, { marginTop: 6 }]}>{macroLine(t)}</Text> : null}
        <Text style={styles.itemSub}>💧 כוס מים</Text>
      </View>
    );
  };

  const dayCard = () => {
    if (!day) return null;
    const rows = MACROS.map(({ k, label }) => {
      const target = targets[k];
      if (!target) return null;
      const got = day[k];
      const tol = Math.max(5, target * 0.06);
      let status: string;
      let good = true;
      if (k === 's') {
        good = got <= target + 1;
        status = good ? '✅' : `${r0(got - target)} גרם מעל`;
      } else if (Math.abs(got - target) <= tol) status = '✅';
      else {
        good = false;
        status = got < target ? `חסרים ${r0(target - got)} גרם` : `${r0(got - target)} גרם יותר`;
      }
      return (
        <View key={k} style={s.itemRow}>
          <Text style={[styles.itemTitle, styles.flex1]}>
            {label.replace(' (עד)', '')}: {r0(got)} / {k === 's' ? `עד ${target}` : target}
          </Text>
          <Text style={[s.amount, { color: good ? c.success : c.danger }]}>{status}</Text>
        </View>
      );
    });
    const short = (['p', 'c', 'f'] as const).filter((k) => targets[k] && day[k] < targets[k]! - Math.max(5, targets[k]! * 0.06));
    const names = { p: 'חלבון', c: 'פחמימות', f: 'שומן' };
    return (
      <View style={[styles.card, { borderColor: c.accent, borderWidth: 1.5 }]}>
        <Text style={styles.subTitle}>סה״כ ליום מול היעד</Text>
        {rows}
        <Text style={[styles.itemSub, { marginTop: 4 }]}>{r0(day.kcal)} קלוריות</Text>
        {(manualMode ? [] : short).map((k) => (
          <View key={k} style={{ marginTop: 10 }}>
            <Text style={styles.itemSub}>💡 כדי להשלים {names[k]} אפשר להוסיף:</Text>
            <View style={[styles.row, { flexWrap: 'wrap', marginTop: 4, marginBottom: 0 }]}>
              {helpersFor(k, st.kosher, usedIds, suggestOk).map((f) => (
                <TouchableOpacity key={f.id} style={styles.chip} onPress={() => toggle(f.id)}>
                  <Text style={styles.chipText}>➕ {f.name}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>
        ))}
        {plan?.warnings.map((w) => (
          <Text key={w} style={[styles.warnText, { marginTop: 8 }]}>
            ⚠️ {w}
          </Text>
        ))}
        {(() => {
          const add = [
            ...new Map((plan?.missing ?? []).flatMap((ms) => helpersForRole(ms.role, ms.slot, st.kosher, usedIds, suggestOk)).map((f) => [f.id, f])).values(),
          ];
          return add.length ? (
            <View style={[styles.row, { flexWrap: 'wrap', marginTop: 8, marginBottom: 0 }]}>
              {add.map((f) => (
                <TouchableOpacity key={f.id} style={styles.chip} onPress={() => toggle(f.id)}>
                  <Text style={styles.chipText}>➕ {f.name}</Text>
                </TouchableOpacity>
              ))}
            </View>
          ) : null;
        })()}
        <TouchableOpacity style={[styles.grayBtn, { marginTop: 10, marginBottom: 0 }]} onPress={() => plan && setMicro({ title: 'כל היום', items: dayItems, day: true })}>
          <Text style={styles.grayBtnText}>🔬 ויטמינים ומינרלים של היום</Text>
        </TouchableOpacity>
        {trackBlock()}
      </View>
    );
  };

  const trackBlock = () => {
    if (!plan) return null;
    const ateItems = plan.meals.filter((_, j) => eaten.includes(j)).flatMap((m) => m.items);
    const ate = totalsOf(ateItems, foodById);
    return (
      <View style={{ marginTop: 12, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.border, paddingTop: 10 }}>
        <Text style={styles.label}>📋 היום ({today.split('-').reverse().join('/')})</Text>
        <Text style={styles.itemSub}>
          אכלתי {eaten.length} מתוך {plan.meals.length} ארוחות
          {eaten.length
            ? ` · חלבון ${r0(ate.p)}${targets.p ? `/${targets.p}` : ''} · פחמ׳ ${r0(ate.c)}${targets.c ? `/${targets.c}` : ''} · שומן ${r0(ate.f)}${targets.f ? `/${targets.f}` : ''} · ${r0(ate.kcal)} קל׳`
            : ' – סמן "אכלתי" על ארוחה.'}
        </Text>
        <View style={[styles.row, { marginTop: 8, marginBottom: 0, alignItems: 'center' }]}>
          <Text style={[styles.itemTitle, styles.flex1]}>
            💧 מים: {track.water}/{glasses} כוסות (כ-{waterL} ליטר)
          </Text>
          <TouchableOpacity style={[styles.grayBtn, s.waterBtn]} onPress={() => setWater(track.water - 1)}>
            <Text style={styles.grayBtnText}>−</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.grayBtn, s.waterBtn, { marginStart: 6 }]} onPress={() => setWater(track.water + 1)}>
            <Text style={styles.grayBtnText}>+</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  };

  // ---------- ✍️ "I build it myself" ----------
  const setManualMeals = (meals: ManualMeal[], extra: Partial<NutritionState> = {}) =>
    update({ manual: { meals, createdAt: manual?.createdAt ?? Date.now() }, ...extra });
  const newManual = () => {
    const slots = slotsFor(times);
    update({ manual: { meals: times.map((t, j) => ({ name: SLOT_NAME[slots[j]], time: t, items: [] })), createdAt: Date.now() }, mode: 'manual' });
  };
  const copyToManual = () => {
    const src = week ? week.plans[dayIdx] : st.plan;
    if (!src) return;
    const go = () =>
      update({
        manual: { meals: src.meals.map((m, j) => ({ name: m.slot ? SLOT_NAME[m.slot] : `ארוחה ${j + 1}`, time: m.time, items: m.items })), createdAt: Date.now() },
        mode: 'manual',
      });
    if (manual?.meals.some((m) => m.items.length)) confirm('✍️ אני בונה', 'להחליף את התפריט שבנית בעצמך בתפריט הזה?', 'החלף', go);
    else go();
  };
  const addManualMeal = () => {
    const ms = manual?.meals ?? [];
    const last = ms[ms.length - 1];
    setManualMeals([...ms, { name: `ארוחה ${ms.length + 1}`, time: last ? last.time + st.gap * 60 : startMin, items: [] }]);
  };
  const deleteManualMeal = (j: number) =>
    confirm('מחיקת ארוחה', `למחוק את "${manual?.meals[j]?.name}"?`, 'מחק', () => setManualMeals((manual?.meals ?? []).filter((_, i) => i !== j)));
  const changeManualTime = (j: number) => {
    const m = manual?.meals[j];
    if (!m) return;
    const t = ((m.time % 1440) + 1440) % 1440;
    pickTimeWheels(Math.floor(t / 60), t % 60, (h, mm) =>
      setManualMeals((manual?.meals ?? []).map((x, i) => (i === j ? { ...x, time: h * 60 + mm } : x)).sort((a, b) => a.time - b.time)),
    );
  };
  const openAmount = (j: number, idx: number | null, foodId: string) => {
    const fd = foodById(foodId);
    const it = idx !== null ? manual?.meals[j]?.items[idx] : undefined;
    const units = !!(fd?.unit && fd.unit[1] <= 150);
    const val = it ? (units ? String(Math.round((it.grams / fd!.unit![1]) * 2) / 2) : String(Math.round(it.grams))) : units ? '1' : '100';
    setAmt({ j, idx, foodId, val, units });
  };
  const saveAmount = () => {
    if (!amt || !manual) return;
    const fd = foodById(amt.foodId);
    const v = numOrUndef(amt.val);
    if (!fd || !v) {
      Alert.alert('כמות', 'כתוב כמות גדולה מאפס.');
      return;
    }
    const grams = amt.units && fd.unit ? v * fd.unit[1] : v;
    const item: MealItem = { foodId: fd.id, grams, count: amt.units && fd.unit ? v : undefined };
    const meals = manual.meals.map((m, i) => {
      if (i !== amt.j) return m;
      if (amt.idx !== null) return { ...m, items: m.items.map((x, k) => (k === amt.idx ? item : x)) };
      const k = m.items.findIndex((x) => x.foodId === fd.id);
      if (k < 0) return { ...m, items: [...m.items, item] };
      const g = m.items[k].grams + grams; // the same food again: add to it
      return { ...m, items: m.items.map((x, kk) => (kk === k ? { foodId: fd.id, grams: g, count: fd.unit && fd.unit[1] <= 150 ? g / fd.unit[1] : undefined } : x)) };
    });
    setManualMeals(meals);
    setAmt(null);
  };
  const deleteAmount = () => {
    if (!amt || !manual || amt.idx === null) return;
    setManualMeals(manual.meals.map((m, i) => (i === amt.j ? { ...m, items: m.items.filter((_, k) => k !== amt.idx) } : m)));
    setAmt(null);
  };
  /** ✨ "what I ate": add the confirmed foods to a meal; the AI's own estimates become "my foods" */
  const addFromAi = (items: { food?: Food; ai?: AiFoodItem; grams: number }[]) => {
    if (aiTo === null || !manual) return;
    let customs = st.custom;
    const added: MealItem[] = items.map(({ food, ai, grams }) => {
      let fd = food;
      if (!fd && ai) {
        fd = customs.find((x) => x.name === ai.name) ?? allFoods.find((x) => x.name === ai.name);
        if (!fd) {
          const r1 = (x: number) => Math.round(x * 10) / 10;
          const cc = r1(ai.c);
          fd = {
            id: `c-${newId()}`,
            name: ai.name,
            cat: MY_CAT,
            kind: ai.kind,
            p: r1(ai.p),
            c: cc,
            f: r1(ai.f),
            s: Math.min(r1(ai.s), cc),
            kcal: r0(ai.kcal) || r0(ai.p * 4 + ai.c * 4 + ai.f * 9),
            kosher: true,
            max: 400,
            custom: true,
          };
          customs = [...customs, fd];
        }
      }
      const units = !!(fd!.unit && fd!.unit[1] <= 150);
      return { foodId: fd!.id, grams, count: units ? grams / fd!.unit![1] : undefined };
    });
    const meals = manual.meals.map((m, i) => {
      if (i !== aiTo) return m;
      let its = m.items;
      for (const it of added) {
        const k = its.findIndex((x) => x.foodId === it.foodId);
        if (k < 0) its = [...its, it];
        else {
          const g = its[k].grams + it.grams;
          its = its.map((x, kk) => (kk === k ? { foodId: it.foodId, grams: g, count: it.count !== undefined ? (it.count * g) / it.grams : undefined } : x));
        }
      }
      return { ...m, items: its };
    });
    setManualMeals(meals, customs !== st.custom ? { custom: customs } : {});
    setAiTo(null);
  };
  const clearManual = () =>
    confirm('🗑 ניקוי', 'למחוק את התפריט שבנית בעצמך?', 'מחק', () => update({ manual: undefined }));

  const aq = addQuery.trim();
  const aWords = norm(aq).split(/\s+/).filter(Boolean);
  const aRank = (f: Food) => (f.custom ? 0 : f.common ? 1 : nn(f).startsWith(aWords[0] ?? '') ? 2 : 3);
  const addResults = aq
    ? allFoods
        .filter((f) => visible(f) && aWords.every((w) => nn(f).includes(w)))
        .sort((a, b) => aRank(a) - aRank(b) || a.name.length - b.name.length)
        .slice(0, 40)
    : allFoods.filter((f) => f.custom || st.selected.includes(f.id)).slice(0, 40);

  const aiFoods = useMemo(() => (aiTo === null ? [] : allFoods.filter((f) => visible(f) && !dislike.has(f.id))), [aiTo, allFoods, st.kosher, st.noGluten, st.noLactose, dislike]);

  const manualMealCard = (m: Meal, j: number) => {
    const t = totalsOf(m.items, foodById);
    const ate = eaten.includes(j);
    const mixed = st.kosher && m.items.some((it) => foodById(it.foodId)?.kind === 'm') && m.items.some((it) => foodById(it.foodId)?.kind === 'd');
    return (
      <View key={j} style={[styles.card, ate && { opacity: 0.6 }]}>
        <View style={[styles.row, { marginBottom: 4, alignItems: 'center' }]}>
          <TouchableOpacity style={styles.flex1} onPress={() => setRename({ j, name: m.name ?? '' })}>
            <Text style={[styles.subTitle, { marginBottom: 0 }]}>{m.name || `ארוחה ${j + 1}`} ✏️</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.grayBtn, { marginBottom: 0, paddingVertical: 6 }]} onPress={() => changeManualTime(j)}>
            <Text style={styles.grayBtnText}>🕗 {clock(m.time)}</Text>
          </TouchableOpacity>
          <TouchableOpacity style={{ paddingHorizontal: 8 }} onPress={() => deleteManualMeal(j)} hitSlop={8}>
            <Text style={{ fontSize: 18 }}>🗑</Text>
          </TouchableOpacity>
        </View>
        <View style={[styles.row, { marginBottom: 2 }]}>
          <TouchableOpacity style={[styles.chip, styles.chipSmall, ate && styles.chipActive]} onPress={() => toggleEaten(j)}>
            <Text style={[styles.chipText, ate && styles.chipTextActive]}>{ate ? '✓ אכלתי' : '○ אכלתי'}</Text>
          </TouchableOpacity>
          {m.items.length ? (
            <TouchableOpacity style={[styles.chip, styles.chipSmall]} onPress={() => setMicro({ title: mealTitle(m, j), items: m.items, day: false })}>
              <Text style={styles.chipText}>🔬 ויטמינים</Text>
            </TouchableOpacity>
          ) : null}
          {st.kosher && m.items.length ? <Text style={s.badge}>{m.type === 'm' ? '🍗 בשרית' : m.type === 'd' ? '🥛 חלבית' : '🥗 פרווה'}</Text> : null}
        </View>
        {mixed ? <Text style={styles.warnText}>⚠️ בשר וחלב באותה ארוחה.</Text> : null}
        {m.items.map((it, idx) => {
          const fd = foodById(it.foodId);
          if (!fd) return null;
          const eye = byEye(fd, it.grams);
          const dry = dryNote(fd);
          return (
            <TouchableOpacity key={it.foodId} style={s.itemRow} onPress={() => openAmount(j, idx, it.foodId)}>
              <Text style={[styles.itemTitle, styles.flex1]}>• {fd.name}</Text>
              <View style={{ alignItems: 'flex-end' }}>
                <Text style={s.amount}>{amountOf(it, fd)}</Text>
                {eye ? <Text style={styles.itemSub}>{eye}</Text> : null}
                {dry ? <Text style={styles.itemSub}>{dry}</Text> : null}
              </View>
            </TouchableOpacity>
          );
        })}
        {m.items.length ? <Text style={[styles.itemSub, { marginTop: 6 }]}>{macroLine(t)}</Text> : <Text style={styles.itemSub}>עדיין אין מזונות בארוחה.</Text>}
        <View style={[styles.row, { marginTop: 8, marginBottom: 0 }]}>
          <TouchableOpacity style={[styles.grayBtn, styles.flex1, { marginBottom: 0 }]} onPress={() => (setAddQuery(''), setAddTo(j))}>
            <Text style={styles.grayBtnText}>➕ הוסף מזון</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.grayBtn, styles.flex1, { marginBottom: 0 }]} onPress={() => setAiTo(j)}>
            <Text style={styles.grayBtnText}>✨ כתוב מה אכלת</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  };

  const manualSection = () => {
    if (!manual || !manualPlan) {
      return (
        <View style={styles.card}>
          <Text style={styles.subTitle}>✍️ אני בונה</Text>
          <Text style={styles.itemSub}>
            בונים את התפריט לבד: מוסיפים לכל ארוחה מזונות מהמאגר עם כמות, ורואים כמה יצא חלבון, פחמימות, שומן, קלוריות, ויטמינים ומינרלים – מול היעד שלמעלה.
          </Text>
          <TouchableOpacity style={[styles.greenBtnWide, { marginTop: 10 }]} onPress={newManual}>
            <Text style={styles.whiteBtnText}>➕ התחל תפריט ({st.meals} ארוחות)</Text>
          </TouchableOpacity>
          {st.plan ? (
            <TouchableOpacity style={[styles.grayBtn, { marginTop: 8 }]} onPress={copyToManual}>
              <Text style={styles.grayBtnText}>העתק את התפריט מהמחשבון האוטומטי</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      );
    }
    return (
      <>
        <Text style={[styles.sectionTitle, { marginTop: 4 }]}>התפריט שבניתי</Text>
        <Text style={styles.hintText}>לחיצה על מזון – שינוי כמות או מחיקה. לחיצה על שם הארוחה – שינוי שם.</Text>
        {manualPlan.meals.map(manualMealCard)}
        <TouchableOpacity style={[styles.grayBtn, { marginBottom: 12 }]} onPress={addManualMeal}>
          <Text style={styles.grayBtnText}>➕ הוסף ארוחה</Text>
        </TouchableOpacity>
        {dayItems.length ? dayCard() : null}
        <View style={s.grid}>
          <TouchableOpacity style={[styles.grayBtn, s.gridCell, { marginBottom: 0 }]} onPress={() => setSaveName('')} disabled={!dayItems.length}>
            <Text style={styles.grayBtnText}>💾 שמור תפריט</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.grayBtn, s.gridCell, { marginBottom: 0 }]} onPress={() => setShop(1)} disabled={!dayItems.length}>
            <Text style={styles.grayBtnText}>🛒 רשימת קניות</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.grayBtn, s.gridCell, { marginBottom: 0 }]} onPress={shareMenu} disabled={!dayItems.length}>
            <Text style={styles.grayBtnText}>📤 שתף</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.grayBtn, s.gridCell, { marginBottom: 0 }]} onPress={clearManual}>
            <Text style={styles.grayBtnText}>🗑 נקה</Text>
          </TouchableOpacity>
        </View>
        <Text style={styles.hintText}>הערכים בקירוב, לפי טבלאות תזונה. כמויות של מזון מבושל – אחרי בישול. "≈" – הערכה בעין.</Text>
      </>
    );
  };

  // ---------- render ----------

  // ✨ 📷 a nutrition label → a new "my food" (opens the usual own-food window, filled in, to check and save)
  const readLabel = async () => {
    if (!(await aiAvailable())) {
      Alert.alert('✨ בינה מלאכותית', AI_SETUP_MSG);
      return;
    }
    const pick = async (camera: boolean) => {
      const opts: ImagePicker.ImagePickerOptions = { base64: true, quality: 0.6, mediaTypes: ['images'] };
      if (camera) {
        const perm = await ImagePicker.requestCameraPermissionsAsync();
        if (!perm.granted) return;
      }
      const r = camera ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
      const a = r.canceled ? null : r.assets?.[0];
      if (!a?.base64) return;
      setLabelBusy(true);
      try {
        const l = await aiReadLabel(a.base64, a.mimeType ?? 'image/jpeg');
        setCustom({ name: l.name, kind: l.kind, p: String(l.p), c: String(l.c), f: String(l.f), s: String(l.s), kcal: String(l.kcal) });
      } catch (e: any) {
        Alert.alert('📷 תווית', e?.message ?? 'משהו השתבש. נסה שוב.');
      } finally {
        setLabelBusy(false);
      }
    };
    Alert.alert('📷 צילום תווית', 'צלם את טבלת הערכים התזונתיים של המוצר. התמונה נשלחת ל-Gemini, ואחר כך תבדוק את הערכים לפני השמירה.', [
      { text: 'ביטול', style: 'cancel' },
      { text: 'מהגלריה', onPress: () => pick(false) },
      { text: '📷 צלם', onPress: () => pick(true) },
    ]);
  };
  const recipeFoods = () =>
    (plan?.meals ?? []).flatMap((m) => m.items).map((it) => {
      const fd = foodById(it.foodId);
      return fd ? `${fd.name} – ${Math.round(it.grams)} גרם` : '';
    }).filter(Boolean);

  return (
    <View style={styles.flex1}>
      <ScrollView contentContainerStyle={styles.deskContent} keyboardShouldPersistTaps="handled">
        <View style={[styles.row, { marginBottom: 10 }]}>
          <TouchableOpacity style={[styles.grayBtn, styles.flex1, { marginBottom: 0 }]} onPress={() => setAiQa('ask')}>
            <Text style={styles.grayBtnText}>✨ שאלה</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.grayBtn, styles.flex1, { marginBottom: 0 }]} onPress={readLabel} disabled={labelBusy}>
            {labelBusy ? <ActivityIndicator color={c.text} /> : <Text style={styles.grayBtnText}>📷 תווית</Text>}
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.grayBtn, styles.flex1, { marginBottom: 0 }]}
            onPress={() => (recipeFoods().length ? setAiQa('recipe') : Alert.alert('✨ מתכון', 'אין עדיין תפריט. צור תפריט (או בנה אחד ב"✍️ אני בונה") ואז לחץ שוב.'))}
          >
            <Text style={styles.grayBtnText}>✨ מתכון</Text>
          </TouchableOpacity>
        </View>
        <View style={[styles.row, { marginBottom: 10 }]}>
          {([
            ['auto', '🍽 מחשבון אוטומטי'],
            ['manual', '✍️ אני בונה'],
          ] as const).map(([v, label]) => (
            <TouchableOpacity key={v} style={[styles.segment, (st.mode ?? 'auto') === v && styles.segmentOn]} onPress={() => update({ mode: v })}>
              <Text style={[styles.segmentText, (st.mode ?? 'auto') === v && styles.segmentTextOn]}>{label}</Text>
            </TouchableOpacity>
          ))}
        </View>

        {!manualMode ? (
          <>
        {/* 1. foods */}
        <View style={styles.card}>
          <Text style={styles.subTitle}>🥦 המזונות שלי</Text>
          <TextInput
            style={styles.input}
            value={query}
            onChangeText={setQuery}
            placeholder="חיפוש מתוך כ-4,500 מזונות (למשל: חזה עוף צלוי)"
            placeholderTextColor={c.muted}
          />
          {!q ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.navChips} keyboardShouldPersistTaps="handled">
              {cats.map((x) => (
                <TouchableOpacity key={x} style={[styles.chip, styles.chipSpaced, cat === x && styles.chipActive]} onPress={() => setCat(cat === x ? null : x)}>
                  <Text style={[styles.chipText, cat === x && styles.chipTextActive]}>{x}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          ) : null}
          <ScrollView
            style={results.length > 6 ? [s.resultsBox, { borderColor: c.cardEdge }] : undefined}
            nestedScrollEnabled
            keyboardShouldPersistTaps="handled"
          >
          {results.map((f) => {
            const on = st.selected.includes(f.id);
            return (
              <TouchableOpacity
                key={f.id}
                style={[s.foodRow, on && { backgroundColor: c.subtle }]}
                onPress={() => toggle(f.id)}
                onLongPress={() => foodMenu(f)}
              >
                <Text style={s.check}>{on ? '☑' : '☐'}</Text>
                <View style={styles.flex1}>
                  <Text style={[styles.itemTitle, dislike.has(f.id) && { color: c.muted }]}>
                    {dislike.has(f.id) ? '🚫 ' : ''}
                    {must.includes(f.id) ? '☆ ' : ''}
                    {f.name}
                    {f.kind !== 'p' ? <Text style={styles.itemSub}>{`  · ${KIND_LABEL[f.kind]}`}</Text> : null}
                  </Text>
                  <Text style={styles.itemSub}>{per100(f)}</Text>
                </View>
              </TouchableOpacity>
            );
          })}
          </ScrollView>
          {matches.length > LIMIT ? (
            <Text style={styles.hintText}>
              מוצגים {LIMIT} מתוך {matches.length}. {q ? 'הוסף עוד מילה כדי לצמצם (למשל "מבושל", "צלוי", "3%").' : 'חפש כדי למצוא מזון מסוים.'}
            </Text>
          ) : null}
          {q && results.length === 0 ? <Text style={styles.itemSub}>לא נמצא. אפשר להוסיף אותו בעצמך:</Text> : null}
          {q || cat === MY_CAT ? null : <Text style={styles.hintText}>בחר קטגוריה או חפש, ולחץ על מזון כדי לסמן אותו.</Text>}
          <TouchableOpacity style={[styles.grayBtn, { marginTop: 8 }]} onPress={() => openCustom()}>
            <Text style={styles.grayBtnText}>➕ מזון משלי (לפי התווית)</Text>
          </TouchableOpacity>
          {selectedFoods.length ? (
            <>
              <Text style={[styles.label, { marginTop: 12 }]}>נבחרו {selectedFoods.length}:</Text>
              <Text style={styles.hintText}>לחיצה ארוכה על מזון: ☆ כל יום בתפריט, או 🚫 לא בשבילי.</Text>
              <View style={[styles.row, { flexWrap: 'wrap', marginBottom: 0 }]}>
                {selectedFoods.map((f) => (
                  <TouchableOpacity
                    key={f.id}
                    style={[styles.chip, st.kosher && !f.kosher && { opacity: 0.45 }]}
                    onPress={() => toggle(f.id)}
                    onLongPress={() => foodMenu(f)}
                  >
                    <Text style={styles.chipText}>
                      {must.includes(f.id) ? '☆ ' : ''}
                      {f.name} ✕
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            </>
          ) : null}
        </View>

          </>
        ) : null}

        {/* 2. targets */}
        <View style={styles.card}>
          <Text style={styles.subTitle}>🎯 היעד היומי שלי</Text>
          <View style={styles.row}>
            {([
              ['g', 'לפי גרמים'],
              ['k', 'לפי קלוריות'],
            ] as const).map(([v, label]) => (
              <TouchableOpacity key={v} style={[styles.segment, (st.tmode ?? 'g') === v && styles.segmentOn]} onPress={() => update({ tmode: v })}>
                <Text style={[styles.segmentText, (st.tmode ?? 'g') === v && styles.segmentTextOn]}>{label}</Text>
              </TouchableOpacity>
            ))}
          </View>
          {byKcal ? (
            <>
              <View style={s.grid}>
                <View style={s.gridCell}>
                  <Text style={styles.label}>קלוריות ביום</Text>
                  <TextInput
                    style={[styles.input, styles.noMargin, { textAlign: 'center' }]}
                    keyboardType="number-pad"
                    value={st.kcal ?? ''}
                    onChangeText={(v) => update({ kcal: v })}
                    placeholder="למשל 2000"
                    placeholderTextColor={c.muted}
                  />
                </View>
                <View style={s.gridCell}>
                  <Text style={styles.label}>סוכר (עד) – גרם</Text>
                  <TextInput
                    style={[styles.input, styles.noMargin, { textAlign: 'center' }]}
                    keyboardType="decimal-pad"
                    value={st.targets.s}
                    onChangeText={(v) => update({ targets: { ...st.targets, s: v } })}
                    placeholder="לא חובה"
                    placeholderTextColor={c.muted}
                  />
                </View>
              </View>
              <View style={[styles.row, { flexWrap: 'wrap', marginTop: 8 }]}>
                {(Object.keys(STYLES) as (keyof typeof STYLES)[]).map((k) => {
                  const on = (st.style ?? 'bal') === k;
                  const x = STYLES[k];
                  return (
                    <TouchableOpacity key={k} style={[styles.chip, on && styles.chipActive]} onPress={() => update({ style: k })}>
                      <Text style={[styles.chipText, on && styles.chipTextActive]}>
                        {x.label} {Math.round(x.p * 100)}/{Math.round(x.c * 100)}/{Math.round(x.f * 100)}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
              <Text style={styles.itemSub}>
                {kcalIn ? `יוצא: חלבון ${targets.p} · פחמ׳ ${targets.c} · שומן ${targets.f} גרם ביום` : 'האחוזים: חלבון / פחמימות / שומן מתוך הקלוריות.'}
              </Text>
            </>
          ) : (
          <View style={s.grid}>
            {MACROS.map(({ k, label }) => (
              <View key={k} style={s.gridCell}>
                <Text style={styles.label}>{label} – גרם</Text>
                <TextInput
                  style={[styles.input, styles.noMargin, { textAlign: 'center' }]}
                  keyboardType="decimal-pad"
                  value={st.targets[k]}
                  onChangeText={(v) => update({ targets: { ...st.targets, [k]: v } })}
                  placeholder={k === 's' ? 'לא חובה' : '—'}
                  placeholderTextColor={c.muted}
                />
              </View>
            ))}
          </View>
          )}
          {!byKcal && kcalTarget ? <Text style={[styles.itemSub, { marginTop: 8 }]}>≈ {r0(kcalTarget)} קלוריות ביום</Text> : null}
          <TouchableOpacity style={[styles.grayBtn, { marginTop: 8 }]} onPress={() => setCalc({ ...defaultProfile(), ...(st.profile ?? {}) })}>
            <Text style={styles.grayBtnText}>🧮 חשב לי יעד (משקל, גובה, גיל)</Text>
          </TouchableOpacity>

          <Text style={[styles.label, { marginTop: 12 }]}>כמה ארוחות ביום</Text>
          <View style={[styles.row, { flexWrap: 'wrap' }]}>
            {[1, 2, 3, 4, 5, 6].map((n) => (
              <TouchableOpacity key={n} style={[styles.chip, { minWidth: 42, alignItems: 'center' }, st.meals === n && styles.chipActive]} onPress={() => update({ meals: n })}>
                <Text style={[styles.chipText, st.meals === n && styles.chipTextActive]}>{n}</Text>
              </TouchableOpacity>
            ))}
          </View>

          <View style={[styles.row, { marginTop: 4 }]}>
            <Text style={[styles.label, styles.flex1, { marginBottom: 0 }]}>הארוחה הראשונה בשעה</Text>
            <TouchableOpacity style={styles.grayBtn} onPress={() => pickTimeWheels(sh, sm, (h, m) => update({ start: hhmm(h, m) }))}>
              <Text style={[styles.grayBtnText, { fontSize: 16 }]}>🕗 {st.start}</Text>
            </TouchableOpacity>
          </View>
          {st.meals > 1 ? (
            <>
              <Text style={styles.label}>זמן בין ארוחה לארוחה</Text>
              <View style={[styles.row, { flexWrap: 'wrap' }]}>
                {GAPS.map((g) => (
                  <TouchableOpacity key={g} style={[styles.chip, st.gap === g && styles.chipActive]} onPress={() => update({ gap: g })}>
                    <Text style={[styles.chipText, st.gap === g && styles.chipTextActive]}>{g} שעות</Text>
                  </TouchableOpacity>
                ))}
              </View>
              <Text style={styles.itemSub}>השעות: {times.map(clock).join(' · ')}</Text>
            </>
          ) : null}
          <View style={[styles.row, { marginTop: 10 }]}>
            <Text style={[styles.label, styles.flex1, { marginBottom: 0 }]}>🏋️ יום אימון</Text>
            {st.trainOn ? (
              <TouchableOpacity style={[styles.grayBtn, { marginBottom: 0, marginEnd: 8 }]} onPress={() => pickTimeWheels(th, tm, (h, m) => update({ trainAt: hhmm(h, m) }))}>
                <Text style={[styles.grayBtnText, { fontSize: 16 }]}>🕔 {st.trainAt ?? '17:00'}</Text>
              </TouchableOpacity>
            ) : null}
            <TouchableOpacity style={[styles.chip, st.trainOn && styles.chipActive]} onPress={() => update({ trainOn: !st.trainOn, trainAt: st.trainAt ?? '17:00' })}>
              <Text style={[styles.chipText, st.trainOn && styles.chipTextActive]}>{st.trainOn ? 'כן' : 'לא'}</Text>
            </TouchableOpacity>
          </View>
          {st.trainOn ? <Text style={styles.hintText}>הארוחה שלפני האימון ושאחריו יקבלו יותר פחמימות, ושאחריו גם יותר חלבון.</Text> : null}
        </View>

        {!manualMode ? (
          <>
        {/* 3. filter */}
        <View style={styles.card}>
          <Text style={styles.subTitle}>סינון</Text>
          <View style={styles.row}>
            {([
              [false, 'כלל האוכלוסייה'],
              [true, 'שומר כשרות'],
            ] as const).map(([v, label]) => (
              <TouchableOpacity key={label} style={[styles.segment, st.kosher === v && styles.segmentOn]} onPress={() => update({ kosher: v })}>
                <Text style={[styles.segmentText, st.kosher === v && styles.segmentTextOn]}>{label}</Text>
              </TouchableOpacity>
            ))}
          </View>
          {st.kosher ? (
            <>
              <View style={[styles.row, { marginTop: 4 }]}>
                <Text style={[styles.label, styles.flex1, { marginBottom: 0 }]}>כמה שעות אתה מחכה מבשר לחלב</Text>
                <TextInput
                  style={[styles.input, styles.noMargin, { width: 70, textAlign: 'center' }]}
                  keyboardType="decimal-pad"
                  value={String(st.wait)}
                  onChangeText={(v) => update({ wait: numOrUndef(v) ?? 0 })}
                />
              </View>
              <Text style={styles.hintText}>
                ארוחה חלבית לא תבוא אחרי ארוחה בשרית לפני שעברו {st.wait} שעות. חלבי ואחריו בשרי – מותר. מזונות לא כשרים מוסתרים.
              </Text>
            </>
          ) : null}
          <View style={[styles.row, { flexWrap: 'wrap', marginTop: 8 }]}>
            <TouchableOpacity style={[styles.chip, st.noGluten && styles.chipActive]} onPress={() => update({ noGluten: !st.noGluten })}>
              <Text style={[styles.chipText, st.noGluten && styles.chipTextActive]}>🌾 בלי גלוטן</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.chip, st.noLactose && styles.chipActive]} onPress={() => update({ noLactose: !st.noLactose })}>
              <Text style={[styles.chipText, st.noLactose && styles.chipTextActive]}>🥛 בלי לקטוז</Text>
            </TouchableOpacity>
          </View>
          {selectedFoods.length > planFoods.length ? (
            <Text style={styles.hintText}>{selectedFoods.length - planFoods.length} מהמזונות שבחרת לא ייכנסו לתפריט בגלל הסינון.</Text>
          ) : null}
          {dislike.size ? (
            <>
              <Text style={[styles.label, { marginTop: 8 }]}>🚫 לא בשבילי (לחיצה מחזירה):</Text>
              <View style={[styles.row, { flexWrap: 'wrap', marginBottom: 0 }]}>
                {[...dislike].map((id) => {
                  const f = foodById(id);
                  return f ? (
                    <TouchableOpacity key={id} style={styles.chip} onPress={() => update({ dislike: (st.dislike ?? []).filter((x) => x !== id) })}>
                      <Text style={styles.chipText}>{f.name} ✕</Text>
                    </TouchableOpacity>
                  ) : null;
                })}
              </View>
            </>
          ) : null}
        </View>

        {/* 4. build */}
        <View style={[styles.row, { marginBottom: 14, alignItems: 'stretch' }]}>
          <TouchableOpacity style={[styles.greenBtnWide, styles.flex1, { marginBottom: 0 }]} onPress={() => build(0)} disabled={busy}>
            {busy ? <ActivityIndicator color={c.onAccent} /> : <Text style={styles.whiteBtnTextBig}>🍽 צור תפריט</Text>}
          </TouchableOpacity>
          {plan || st.selected.length ? (
            <TouchableOpacity style={[styles.grayBtn, { marginBottom: 0, marginStart: 8, justifyContent: 'center' }]} onPress={resetAll} disabled={busy}>
              <Text style={styles.grayBtnText}>🗑 התחל מחדש</Text>
            </TouchableOpacity>
          ) : null}
        </View>

        {/* 5. menu */}
        {plan ? (
          <>
            {planKey !== inputsKey ? (
              <View style={styles.warnBox}>
                <Text style={styles.warnText}>שינית משהו מאז שהתפריט נבנה – לחץ "צור תפריט" כדי לעדכן.</Text>
              </View>
            ) : null}
            <Text style={[styles.sectionTitle, { marginTop: 10 }]}>{week ? 'התפריט לשבוע' : 'התפריט שלך'}</Text>
            {week ? (
              <View style={[styles.row, { flexWrap: 'wrap' }]}>
                {week.plans.map((_, d) => (
                  <TouchableOpacity key={d} style={[styles.chip, { minWidth: 40, alignItems: 'center' }, dayIdx === d && styles.chipActive]} onPress={() => update({ day: d })}>
                    <Text style={[styles.chipText, dayIdx === d && styles.chipTextActive]}>{WEEKDAYS[(week.start + d) % 7]}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            ) : null}
            <Text style={styles.hintText}>לחיצה על מזון – החלפה במזון אחר. 🔓 נעל – הארוחה תישאר כמו שהיא ב"תפריט אחר".</Text>
            {plan.meals.map(mealCard)}
            {dayCard()}
            <View style={s.grid}>
              <TouchableOpacity style={[styles.grayBtn, s.gridCell, { marginBottom: 0 }]} onPress={() => build(st.variant + 1)} disabled={busy}>
                <Text style={styles.grayBtnText}>🔄 תפריט אחר</Text>
              </TouchableOpacity>
              {week ? (
                <TouchableOpacity style={[styles.grayBtn, s.gridCell, { marginBottom: 0 }]} onPress={() => update({ week: undefined })} disabled={busy}>
                  <Text style={styles.grayBtnText}>✖ חזור ליום אחד</Text>
                </TouchableOpacity>
              ) : (
                <TouchableOpacity style={[styles.grayBtn, s.gridCell, { marginBottom: 0 }]} onPress={buildWeek} disabled={busy}>
                  <Text style={styles.grayBtnText}>📅 תפריט לשבוע</Text>
                </TouchableOpacity>
              )}
              <TouchableOpacity style={[styles.grayBtn, s.gridCell, { marginBottom: 0 }]} onPress={() => setSaveName('')} disabled={busy}>
                <Text style={styles.grayBtnText}>💾 שמור תפריט</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.grayBtn, s.gridCell, { marginBottom: 0 }]} onPress={() => setShop(week ? 7 : 1)} disabled={busy}>
                <Text style={styles.grayBtnText}>🛒 רשימת קניות</Text>
              </TouchableOpacity>
            </View>
            <TouchableOpacity style={[styles.grayBtn, { marginTop: 10, marginBottom: 8 }]} onPress={shareMenu} disabled={busy}>
              <Text style={styles.grayBtnText}>📤 שתף תפריט (ווטסאפ / PDF)</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.grayBtn, { marginBottom: 8 }]} onPress={copyToManual} disabled={busy}>
              <Text style={styles.grayBtnText}>✍️ ערוך ידנית (העתק ל"אני בונה")</Text>
            </TouchableOpacity>
            <Text style={styles.hintText}>הערכים בקירוב, לפי טבלאות תזונה. כמויות של מזון מבושל – אחרי בישול. "≈" – הערכה בעין.</Text>
          </>
        ) : null}
          </>
        ) : (
          manualSection()
        )}

        {saved.length ? (
          <View style={[styles.card, { marginTop: 12 }]}>
            <Text style={styles.subTitle}>📂 תפריטים שמורים</Text>
            {saved.map((x) => (
              <TouchableOpacity key={x.id} style={s.foodRow} onPress={() => openSaved(x)} onLongPress={() => deleteSaved(x)}>
                <View style={styles.flex1}>
                  <Text style={styles.itemTitle}>{x.name}</Text>
                  <Text style={styles.itemSub}>
                    {new Date(x.createdAt).toLocaleDateString('he-IL')} · {x.plan.meals.length} ארוחות · {r0(totalsOf(x.plan.meals.flatMap((m) => m.items), foodById).kcal)} קל׳
                  </Text>
                </View>
                <Text style={styles.itemSub}>פתח ›</Text>
              </TouchableOpacity>
            ))}
            <Text style={styles.hintText}>לחיצה – פתיחה. לחיצה ארוכה – מחיקה.</Text>
          </View>
        ) : null}
      </ScrollView>

      <PopupShell
        visible={!!custom}
        title={custom?.id ? 'עריכת מזון' : 'מזון משלי'}
        onClose={() => setCustom(null)}
        yellow={false}
        footer={
          <View style={[styles.row, { marginBottom: 0 }]}>
            <TouchableOpacity style={[styles.greenBtnWide, styles.flex1]} onPress={saveCustom}>
              <Text style={styles.whiteBtnText}>שמור</Text>
            </TouchableOpacity>
            {custom?.id ? (
              <TouchableOpacity style={styles.redBtn} onPress={deleteCustom}>
                <Text style={styles.dangerBtnText}>מחק</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        }
      >
        {custom ? (
          <>
            <Text style={styles.label}>שם</Text>
            <TextInput style={styles.input} value={custom.name} onChangeText={(t) => setCustom({ ...custom, name: t })} placeholderTextColor={c.muted} />
            <Text style={styles.label}>סוג</Text>
            <View style={styles.row}>
              {(['p', 'm', 'd'] as FoodKind[]).map((k) => (
                <TouchableOpacity key={k} style={[styles.segment, custom.kind === k && styles.segmentOn]} onPress={() => setCustom({ ...custom, kind: k })}>
                  <Text style={[styles.segmentText, custom.kind === k && styles.segmentTextOn]}>{KIND_LABEL[k]}</Text>
                </TouchableOpacity>
              ))}
            </View>
            <Text style={[styles.label, { marginTop: 6 }]}>ערכים ל-100 גרם (כמו בתווית)</Text>
            <View style={s.grid}>
              {([
                ['p', 'חלבון'],
                ['c', 'פחמימות'],
                ['f', 'שומן'],
                ['s', 'מתוכן סוכרים'],
                ['kcal', 'קלוריות (לא חובה)'],
              ] as const).map(([k, label]) => (
                <View key={k} style={s.gridCell}>
                  <Text style={styles.label}>{label}</Text>
                  <TextInput
                    style={[styles.input, styles.noMargin, { textAlign: 'center' }]}
                    keyboardType="decimal-pad"
                    value={custom[k]}
                    onChangeText={(v) => setCustom({ ...custom, [k]: v })}
                    placeholderTextColor={c.muted}
                  />
                </View>
              ))}
            </View>
            {custom.id ? null : <Text style={styles.hintText}>המזון נשמר ויסומן אוטומטית. לחיצה ארוכה עליו – עריכה או מחיקה.</Text>}
          </>
        ) : null}
      </PopupShell>

      {/* swap a food */}
      <PopupShell visible={!!swap} title="🔁 החלפת מזון" onClose={() => setSwap(null)} yellow={false}>
        {swap && plan && foodById(swap.foodId)
          ? (() => {
              const fd = foodById(swap.foodId)!;
              const meal = plan.meals[swap.j];
              const mine = alternativesFor(fd, meal, planFoods, st.kosher);
              const more = alternativesFor(
                fd,
                meal,
                FOODS.filter((f) => f.common && !st.selected.includes(f.id) && suggestOk(f)),
                st.kosher,
              ).slice(0, 4);
              const row = (f: Food, extra?: string) => (
                <TouchableOpacity key={f.id} style={s.foodRow} onPress={() => doSwap(f.id)}>
                  <View style={styles.flex1}>
                    <Text style={styles.itemTitle}>{f.name}</Text>
                    <Text style={styles.itemSub}>
                      {per100(f)}
                      {extra ?? ''}
                    </Text>
                  </View>
                </TouchableOpacity>
              );
              return (
                <>
                  <Text style={styles.itemSub}>
                    במקום "{fd.name}" ב{mealTitle(meal, swap.j)}. הכמויות של כל היום יחושבו מחדש לפי היעד.
                  </Text>
                  <Text style={[styles.label, { marginTop: 10 }]}>מהמזונות שלך</Text>
                  {mine.length ? mine.map((f) => row(f)) : <Text style={styles.itemSub}>אין ברשימה שלך מזון מאותו סוג שמתאים לארוחה הזו.</Text>}
                  {more.length ? (
                    <>
                      <Text style={[styles.label, { marginTop: 10 }]}>עוד הצעות (ייכנסו גם לרשימה שלך)</Text>
                      {more.map((f) => row(f, ' · ➕'))}
                    </>
                  ) : null}
                  <TouchableOpacity style={[styles.grayBtn, { marginTop: 12 }]} onPress={() => (setSwap(null), foodMenu(fd))}>
                    <Text style={styles.grayBtnText}>☆ / 🚫 אפשרויות למזון הזה</Text>
                  </TouchableOpacity>
                </>
              );
            })()
          : null}
      </PopupShell>

      {/* ✍️ add a food to a meal */}
      <PopupShell visible={addTo !== null} title={`➕ הוסף מזון · ${addTo !== null ? manual?.meals[addTo]?.name ?? '' : ''}`} onClose={() => setAddTo(null)} yellow={false}>
        <TextInput
          style={styles.input}
          value={addQuery}
          onChangeText={setAddQuery}
          placeholder="חיפוש מתוך כ-4,500 מזונות (למשל: יוגורט 3%)"
          placeholderTextColor={c.muted}
          autoFocus
        />
        {!aq ? <Text style={styles.hintText}>{addResults.length ? 'המזונות שסימנת ושהוספת בעצמך – או חפש כל מזון:' : 'חפש מזון:'}</Text> : null}
        {addResults.map((f) => (
          <TouchableOpacity
            key={f.id}
            style={s.foodRow}
            onPress={() => {
              const j = addTo!;
              setAddTo(null);
              openAmount(j, null, f.id);
            }}
          >
            <View style={styles.flex1}>
              <Text style={styles.itemTitle}>
                {f.name}
                {f.kind !== 'p' ? <Text style={styles.itemSub}>{`  · ${KIND_LABEL[f.kind]}`}</Text> : null}
              </Text>
              <Text style={styles.itemSub}>{per100(f)}</Text>
            </View>
          </TouchableOpacity>
        ))}
        {aq && !addResults.length ? <Text style={styles.itemSub}>לא נמצא. אפשר להוסיף מזון משלך במחשבון האוטומטי ("➕ מזון משלי").</Text> : null}
      </PopupShell>

      <AiAnswerPopup
        visible={aiQa !== null}
        title={aiQa === 'recipe' ? '✨ מתכון מהתפריט' : '✨ שאלה על תזונה'}
        placeholder={aiQa === 'ask' ? 'למשל: כמה חלבון יש בקוטג׳? מה עדיף לפני אימון?' : undefined}
        hint="תשובה של בינה מלאכותית – בקירוב, ולא במקום ייעוץ רפואי."
        onClose={() => setAiQa(null)}
        run={(q) => (aiQa === 'recipe' ? aiRecipe(recipeFoods()) : aiNutritionAnswer(q))}
      />

      {/* ✨ what I ate */}
      <AiFoodPopup
        visible={aiTo !== null}
        mealName={aiTo !== null ? manual?.meals[aiTo]?.name ?? '' : ''}
        foods={aiFoods}
        onClose={() => setAiTo(null)}
        onAdd={addFromAi}
      />

      {/* ✍️ amount */}
      <PopupShell
        visible={!!amt}
        title={amt ? foodById(amt.foodId)?.name ?? '' : ''}
        onClose={() => setAmt(null)}
        yellow={false}
        footer={
          <View style={[styles.row, { marginBottom: 0 }]}>
            <TouchableOpacity style={[styles.greenBtnWide, styles.flex1]} onPress={saveAmount}>
              <Text style={styles.whiteBtnText}>{amt?.idx === null ? 'הוסף' : 'שמור'}</Text>
            </TouchableOpacity>
            {amt && amt.idx !== null ? (
              <TouchableOpacity style={styles.redBtn} onPress={deleteAmount}>
                <Text style={styles.dangerBtnText}>מחק</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        }
      >
        {amt
          ? (() => {
              const fd = foodById(amt.foodId);
              if (!fd) return null;
              const hasUnit = !!(fd.unit && fd.unit[1] <= 150);
              const v = numOrUndef(amt.val) ?? 0;
              const grams = amt.units && fd.unit ? v * fd.unit[1] : v;
              const t = totalsOf([{ foodId: fd.id, grams }], foodById);
              const eye = byEye(fd, grams);
              return (
                <>
                  {hasUnit ? (
                    <View style={styles.row}>
                      {([
                        [true, `${fd.unit![0]} (${fd.unit![1]} גרם)`],
                        [false, 'גרם'],
                      ] as const).map(([u, label]) => (
                        <TouchableOpacity
                          key={String(u)}
                          style={[styles.segment, amt.units === u && styles.segmentOn]}
                          onPress={() =>
                            setAmt({ ...amt, units: u, val: String(u ? Math.max(0.5, Math.round((grams / fd.unit![1]) * 2) / 2) : Math.round(grams)) })
                          }
                        >
                          <Text style={[styles.segmentText, amt.units === u && styles.segmentTextOn]}>{label}</Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                  ) : null}
                  <Text style={styles.label}>{amt.units && fd.unit ? `כמה ${fd.unit[0]}?` : 'כמה גרם?'}</Text>
                  <TextInput
                    style={[styles.input, { textAlign: 'center', fontSize: 20 }]}
                    keyboardType="decimal-pad"
                    value={amt.val}
                    onChangeText={(x) => setAmt({ ...amt, val: x })}
                    selectTextOnFocus
                    autoFocus
                  />
                  <Text style={styles.itemSub}>
                    {r0(grams)} גרם{eye ? ` (${eye})` : ''}: {macroLine(t)}
                  </Text>
                  {dryNote(fd) ? <Text style={styles.hintText}>{dryNote(fd)}</Text> : null}
                </>
              );
            })()
          : null}
      </PopupShell>

      {/* ✍️ meal name */}
      <PopupShell
        visible={!!rename}
        title="שם הארוחה"
        onClose={() => setRename(null)}
        yellow={false}
        footer={
          <TouchableOpacity
            style={styles.greenBtnWide}
            onPress={() => {
              if (rename && manual) setManualMeals(manual.meals.map((m, i) => (i === rename.j ? { ...m, name: rename.name.trim() || m.name } : m)));
              setRename(null);
            }}
          >
            <Text style={styles.whiteBtnText}>שמור</Text>
          </TouchableOpacity>
        }
      >
        <TextInput style={styles.input} value={rename?.name ?? ''} onChangeText={(x) => rename && setRename({ ...rename, name: x })} autoFocus placeholderTextColor={c.muted} />
        <View style={[styles.row, { flexWrap: 'wrap' }]}>
          {['ארוחת בוקר', 'ארוחת ביניים', 'ארוחת צהריים', 'ארוחת ערב', 'לפני אימון', 'אחרי אימון', 'לפני השינה'].map((n) => (
            <TouchableOpacity key={n} style={styles.chip} onPress={() => rename && setRename({ ...rename, name: n })}>
              <Text style={styles.chipText}>{n}</Text>
            </TouchableOpacity>
          ))}
        </View>
      </PopupShell>

      {/* vitamins & minerals */}
      <PopupShell visible={!!micro} title={`🔬 ויטמינים ומינרלים · ${micro?.title ?? ''}`} onClose={() => setMicro(null)} yellow={false}>
        {micro
          ? (() => {
              const sex = st.profile?.sex ?? 'm';
              const mt = microTotals(micro.items, foodById);
              const lows: number[] = [];
              return (
                <>
                  <Text style={styles.hintText}>
                    כמות ואחוז מההמלצה היומית למבוגר{sex === 'f' ? 'ת' : ''}. {micro.day ? '✅ 80% ומעלה · 🟡 50–80% · 🔴 פחות מ-50% (בנתרן – אדום כשיש יותר מדי).' : 'ארוחה אחת – לא אמורה להגיע ל-100%.'}
                  </Text>
                  {MICROS.map((m, i) => {
                    const v = mt.values[i];
                    const share = v / rdaOf(m, sex);
                    const mark = microMark(m, share);
                    if (micro.day && mark === '🔴' && !m.max) lows.push(i);
                    return (
                      <View key={m.name} style={s.itemRow}>
                        {micro.day ? <Text style={{ width: 22 }}>{mark}</Text> : null}
                        <Text style={[styles.itemTitle, styles.flex1]}>{m.name}</Text>
                        <Text style={styles.itemSub}>
                          {fmtMicro(v)} {m.unit}
                          {mt.known[i] < 0.7 ? ' ?' : ''}
                        </Text>
                        <Text style={[s.amount, { width: 52, textAlign: 'left' }]}>{Math.round(share * 100)}%</Text>
                      </View>
                    );
                  })}
                  {MICROS.some((_, i) => mt.known[i] < 0.7) ? (
                    <Text style={styles.hintText}>"?" – לחלק מהמזונות אין נתון (למשל מזון שהוספת בעצמך), אז הכמות האמיתית גבוהה יותר.</Text>
                  ) : null}
                  {lows.slice(0, 5).map((i) => {
                    const sug = richIn(i, suggestOk, new Set(), 3);
                    return sug.length ? (
                      <Text key={i} style={[styles.itemSub, { marginTop: 6 }]}>
                        💡 חסר {MICROS[i].name} – עשירים בו: {sug.map((f) => f.name).join(', ')}
                      </Text>
                    ) : null;
                  })}
                  <Text style={styles.hintText}>נתונים: מאגר צמרת של משרד הבריאות. הערכה כללית, לא ייעוץ רפואי.</Text>
                </>
              );
            })()
          : null}
      </PopupShell>

      {/* target calculator */}
      <PopupShell
        visible={!!calc}
        title="🧮 חישוב יעד"
        onClose={() => setCalc(null)}
        yellow={false}
        footer={
          calc && calcResult(calc) ? (
            <TouchableOpacity
              style={styles.greenBtnWide}
              onPress={() => {
                const r = calcResult(calc)!;
                update({ profile: calc, tmode: 'g', targets: { ...st.targets, p: String(r.p), c: String(r.c), f: String(r.f) } });
                setCalc(null);
              }}
            >
              <Text style={styles.whiteBtnText}>השתמש ביעד הזה</Text>
            </TouchableOpacity>
          ) : undefined
        }
      >
        {calc ? (
          <>
            <View style={s.grid}>
              {([
                ['w', 'משקל (ק״ג)'],
                ['h', 'גובה (ס״מ)'],
                ['age', 'גיל'],
              ] as const).map(([k, label]) => (
                <View key={k} style={s.gridCell}>
                  <Text style={styles.label}>{label}</Text>
                  <TextInput
                    style={[styles.input, styles.noMargin, { textAlign: 'center' }]}
                    keyboardType="decimal-pad"
                    value={calc[k]}
                    onChangeText={(v) => setCalc({ ...calc, [k]: v })}
                    placeholderTextColor={c.muted}
                  />
                </View>
              ))}
            </View>
            <Text style={[styles.label, { marginTop: 10 }]}>מין</Text>
            <View style={styles.row}>
              {([
                ['m', 'גבר'],
                ['f', 'אישה'],
              ] as const).map(([v, label]) => (
                <TouchableOpacity key={v} style={[styles.segment, calc.sex === v && styles.segmentOn]} onPress={() => setCalc({ ...calc, sex: v })}>
                  <Text style={[styles.segmentText, calc.sex === v && styles.segmentTextOn]}>{label}</Text>
                </TouchableOpacity>
              ))}
            </View>
            <Text style={[styles.label, { marginTop: 6 }]}>פעילות גופנית</Text>
            <View style={[styles.row, { flexWrap: 'wrap' }]}>
              {ACTS.map(([v, label]) => (
                <TouchableOpacity key={v} style={[styles.chip, calc.act === v && styles.chipActive]} onPress={() => setCalc({ ...calc, act: v })}>
                  <Text style={[styles.chipText, calc.act === v && styles.chipTextActive]}>{label}</Text>
                </TouchableOpacity>
              ))}
            </View>
            <Text style={styles.label}>המטרה</Text>
            <View style={styles.row}>
              {GOALS.map(([v, label]) => (
                <TouchableOpacity key={v} style={[styles.segment, calc.goal === v && styles.segmentOn]} onPress={() => setCalc({ ...calc, goal: v })}>
                  <Text style={[styles.segmentText, calc.goal === v && styles.segmentTextOn]}>{label}</Text>
                </TouchableOpacity>
              ))}
            </View>
            {(() => {
              const r = calcResult(calc);
              return r ? (
                <View style={[styles.card, { marginTop: 10, borderColor: c.accent, borderWidth: 1.5 }]}>
                  <Text style={styles.itemTitle}>כ-{r.kcal} קלוריות ביום</Text>
                  <Text style={styles.itemSub}>
                    חלבון {r.p} · פחמימות {r.c} · שומן {r.f} גרם
                  </Text>
                  <Text style={styles.hintText}>
                    חלבון {calc.goal === 'keep' ? '1.6' : calc.goal === 'lose' ? '2' : '1.8'} גרם לכל ק״ג, שומן 25% מהקלוריות, השאר פחמימות. הערכה כללית
                    (נוסחת Mifflin-St Jeor), לא ייעוץ רפואי.
                  </Text>
                </View>
              ) : (
                <Text style={styles.hintText}>מלא משקל, גובה וגיל כדי לראות את החישוב.</Text>
              );
            })()}
          </>
        ) : null}
      </PopupShell>

      {/* save the menu */}
      <PopupShell
        visible={saveName !== null}
        title="💾 שמירת תפריט"
        onClose={() => setSaveName(null)}
        yellow={false}
        footer={
          <TouchableOpacity style={styles.greenBtnWide} onPress={doSave}>
            <Text style={styles.whiteBtnText}>שמור</Text>
          </TouchableOpacity>
        }
      >
        <Text style={styles.label}>שם לתפריט</Text>
        <TextInput
          style={styles.input}
          value={saveName ?? ''}
          onChangeText={setSaveName}
          placeholder='למשל "יום אימון" או "יום מנוחה"'
          placeholderTextColor={c.muted}
        />
        <Text style={styles.hintText}>נשמר התפריט של היום שמוצג. אפשר לפתוח אותו בכל זמן מ"📂 תפריטים שמורים".</Text>
      </PopupShell>

      {/* shopping list */}
      <PopupShell
        visible={shop !== null}
        title="🛒 רשימת קניות"
        onClose={() => setShop(null)}
        yellow={false}
        footer={
          shop !== null ? (
            <View style={[styles.row, { marginBottom: 0 }]}>
              <TouchableOpacity style={[styles.greenBtnWide, styles.flex1]} onPress={() => Share.share({ message: shopText(shop) }).catch(() => {})}>
                <Text style={styles.whiteBtnText}>💬 שתף</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.grayBtn, { marginStart: 8, marginBottom: 0, justifyContent: 'center' }]} onPress={() => shopToTasks(shop)}>
                <Text style={styles.grayBtnText}>✅ למשימות</Text>
              </TouchableOpacity>
            </View>
          ) : undefined
        }
      >
        {shop !== null ? (
          <>
            <Text style={styles.label}>לכמה ימים?</Text>
            <View style={styles.row}>
              {[1, 3, 7].map((d) => (
                <TouchableOpacity key={d} style={[styles.chip, { minWidth: 56, alignItems: 'center' }, shop === d && styles.chipActive]} onPress={() => setShop(d)}>
                  <Text style={[styles.chipText, shop === d && styles.chipTextActive]}>{d === 1 ? 'יום' : `${d} ימים`}</Text>
                </TouchableOpacity>
              ))}
            </View>
            {week ? <Text style={styles.hintText}>לפי תפריט השבוע (מהיום שמוצג).</Text> : shop > 1 ? <Text style={styles.hintText}>לפי התפריט הזה, כפול {shop}.</Text> : null}
            {shopLines(shop).map(([cat, ls]) => (
              <View key={cat} style={{ marginTop: 8 }}>
                <Text style={styles.itemTitle}>{cat}</Text>
                {ls.map((l) => (
                  <Text key={l} style={styles.itemSub}>
                    ☐ {l}
                  </Text>
                ))}
              </View>
            ))}
            <Text style={styles.hintText}>כמויות של מזון מבושל (אורז, פסטה, עוף…) – אחרי בישול.</Text>
          </>
        ) : null}
      </PopupShell>
    </View>
  );
}

function makeStyles(c: ReturnType<typeof useTheme>) {
  return StyleSheet.create({
    waterBtn: { minWidth: 44, alignItems: 'center', paddingVertical: 6, marginBottom: 0 },
    resultsBox: { maxHeight: 360, borderWidth: 1, borderRadius: 10, marginTop: 4 },
    foodRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      paddingVertical: 9,
      paddingHorizontal: 6,
      borderRadius: 10,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: c.border,
    },
    check: { fontSize: 22, color: c.text },
    grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
    gridCell: { width: '47%' },
    itemRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 4 },
    amount: { fontSize: 14, fontWeight: '700', color: c.text },
    badge: { fontSize: 13, fontWeight: '700', color: c.text2, backgroundColor: c.subtle, borderRadius: 10, paddingHorizontal: 8, paddingVertical: 3, overflow: 'hidden' },
  });
}
