import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, ScrollView, Share, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import * as FileSystem from 'expo-file-system';
import { useAppStyles } from './appStyles';
import { useTheme } from './theme';
import { PopupShell, confirm } from './ui';
import { hhmm, parseHHMM, pickTimeWheels } from './pickers';
import { FOODS, FOOD_CATS, Food, FoodKind, KIND_LABEL } from './foods';
import { Meal, SLOT_NAME, Totals, helpersFor, helpersForRole, makePlan, totalsOf } from './mealPlan';
import { NutritionState, defaultNutrition, loadNutrition, newId, saveNutrition } from './storage';

const MY_CAT = 'המזונות שהוספתי';
const GAPS = [2, 2.5, 3, 3.5, 4, 5];
const MACROS: { k: 'p' | 'c' | 'f' | 's'; label: string }[] = [
  { k: 'p', label: 'חלבון' },
  { k: 'c', label: 'פחמימות' },
  { k: 'f', label: 'שומן' },
  { k: 's', label: 'סוכר (עד)' },
];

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
  const visible = (f: Food) => !st.kosher || f.kosher;
  const selectedFoods = st.selected.map(foodById).filter((f): f is Food => !!f);

  const targets = {
    p: numOrUndef(st.targets.p),
    c: numOrUndef(st.targets.c),
    f: numOrUndef(st.targets.f),
    s: numOrUndef(st.targets.s),
  };
  const kcalTarget = (targets.p ?? 0) * 4 + (targets.c ?? 0) * 4 + (targets.f ?? 0) * 9;
  const [sh, sm] = parseHHMM(st.start);
  const startMin = sh * 60 + sm;
  const times = Array.from({ length: st.meals }, (_, j) => startMin + j * st.gap * 60);
  const inputsKey = JSON.stringify([st.selected, st.targets, st.meals, st.start, st.gap, st.kosher, st.wait, st.custom.length]);

  // ---------- foods ----------

  const toggle = (id: string) =>
    update({ selected: st.selected.includes(id) ? st.selected.filter((x) => x !== id) : [...st.selected, id] });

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

  const build = (variant: number) => {
    if (!selectedFoods.length) {
      Alert.alert('אין מזונות', 'בחר קודם את המזונות שיש לך (בחלק "המזונות שלי").');
      return;
    }
    if (!targets.p && !targets.c && !targets.f) {
      Alert.alert('חסר יעד', 'כתוב לפחות יעד אחד: חלבון, פחמימות או שומן (בגרמים ליום).');
      return;
    }
    setBusy(true);
    // let the spinner show before the (short) calculation
    setTimeout(() => {
      try {
        const plan = makePlan({
          foods: selectedFoods,
          targets,
          meals: st.meals,
          start: startMin,
          gapMin: st.gap * 60,
          kosher: st.kosher,
          waitHours: st.wait,
          variant,
        });
        update({ plan: { ...plan, key: inputsKey }, variant });
      } finally {
        setBusy(false);
      }
    }, 30);
  };

  const plan = st.plan;
  const dayItems = plan ? plan.meals.flatMap((m) => m.items) : [];
  const day: Totals | null = plan ? totalsOf(dayItems, foodById) : null;
  const usedIds = new Set(st.selected);

  const macroLine = (t: Totals) => `חלבון ${r0(t.p)} · פחמ׳ ${r0(t.c)} · שומן ${r0(t.f)} · סוכר ${r0(t.s)} · ${r0(t.kcal)} קל׳`;

  const resetAll = () =>
    Alert.alert('🗑 התחל מחדש', 'מה למחוק?', [
      { text: 'ביטול', style: 'cancel' },
      { text: 'נקה הכול', style: 'destructive', onPress: () => update({ plan: undefined, selected: [], variant: 0 }) },
      { text: 'מחק רק את התפריט', onPress: () => update({ plan: undefined, variant: 0 }) },
    ]);

  // ---------- share the menu (text for WhatsApp, or a PDF) ----------
  const amountOf = (it: { grams: number; count?: number }, fd: Food) =>
    it.count && fd.unit ? `${fd.unit[0]} × ${it.count} (${r0(it.grams)} גרם)` : `${r0(it.grams)} גרם`;
  const mealTitle = (m: Meal, j: number) => `${m.slot ? SLOT_NAME[m.slot] : `ארוחה ${j + 1}`} · ${clock(m.time)}`;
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
    const out: string[] = ['🍽 התפריט שלי'];
    plan.meals.forEach((m, j) => {
      out.push('', `*${mealTitle(m, j)}*${kindWord(m)}`);
      for (const it of m.items) {
        const fd = foodById(it.foodId);
        if (fd) out.push(`• ${fd.name} – ${amountOf(it, fd)}`);
      }
    });
    out.push('', `*סה״כ ליום:* ${macroLine(day)}`);
    const tl = targetsLine();
    if (tl) out.push(tl);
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
            return fd ? `<tr><td>${esc(fd.name)}</td><td class="n">${esc(amountOf(it, fd))}</td></tr>` : '';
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
<p class="day">סה״כ ליום: ${esc(macroLine(day))}</p><p class="sub">הערכים בקירוב, לפי טבלאות תזונה. כמויות של מזון מבושל – אחרי בישול.</p></body></html>`;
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
    return (
      <View key={j} style={styles.card}>
        <View style={[styles.row, { marginBottom: 4 }]}>
          <Text style={[styles.subTitle, styles.flex1, { marginBottom: 0 }]}>
            {mealTitle(m, j)}
          </Text>
          {badge ? <Text style={s.badge}>{badge}</Text> : null}
        </View>
        {m.items.length === 0 ? <Text style={styles.itemSub}>אין מה לשים בארוחה הזו (מעט מזונות או יעד נמוך).</Text> : null}
        {m.items.map((it) => {
          const fd = foodById(it.foodId);
          if (!fd) return null;
          return (
            <View key={it.foodId} style={s.itemRow}>
              <Text style={[styles.itemTitle, styles.flex1]}>• {fd.name}</Text>
              <Text style={s.amount}>{amountOf(it, fd)}</Text>
            </View>
          );
        })}
        {m.items.length ? <Text style={[styles.itemSub, { marginTop: 6 }]}>{macroLine(t)}</Text> : null}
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
        {short.map((k) => (
          <View key={k} style={{ marginTop: 10 }}>
            <Text style={styles.itemSub}>💡 כדי להשלים {names[k]} אפשר להוסיף:</Text>
            <View style={[styles.row, { flexWrap: 'wrap', marginTop: 4, marginBottom: 0 }]}>
              {helpersFor(k, st.kosher, usedIds).map((f) => (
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
          const add = [...new Map((plan?.missing ?? []).flatMap((ms) => helpersForRole(ms.role, ms.slot, st.kosher, usedIds)).map((f) => [f.id, f])).values()];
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
      </View>
    );
  };

  // ---------- render ----------

  return (
    <View style={styles.flex1}>
      <ScrollView contentContainerStyle={styles.deskContent} keyboardShouldPersistTaps="handled">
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
                onLongPress={f.custom ? () => openCustom(f) : undefined}
              >
                <Text style={s.check}>{on ? '☑' : '☐'}</Text>
                <View style={styles.flex1}>
                  <Text style={styles.itemTitle}>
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
              <View style={[styles.row, { flexWrap: 'wrap', marginBottom: 0 }]}>
                {selectedFoods.map((f) => (
                  <TouchableOpacity
                    key={f.id}
                    style={[styles.chip, st.kosher && !f.kosher && { opacity: 0.45 }]}
                    onPress={() => toggle(f.id)}
                    onLongPress={f.custom ? () => openCustom(f) : undefined}
                  >
                    <Text style={styles.chipText}>{f.name} ✕</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </>
          ) : null}
        </View>

        {/* 2. targets */}
        <View style={styles.card}>
          <Text style={styles.subTitle}>🎯 היעד היומי שלי</Text>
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
          {kcalTarget ? <Text style={[styles.itemSub, { marginTop: 8 }]}>≈ {r0(kcalTarget)} קלוריות ביום</Text> : null}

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
        </View>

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
            {plan.key !== inputsKey ? (
              <View style={styles.warnBox}>
                <Text style={styles.warnText}>שינית משהו מאז שהתפריט נבנה – לחץ "צור תפריט" כדי לעדכן.</Text>
              </View>
            ) : null}
            <Text style={[styles.sectionTitle, { marginTop: 10 }]}>התפריט שלך</Text>
            {plan.meals.map(mealCard)}
            {dayCard()}
            <TouchableOpacity style={[styles.grayBtn, { marginBottom: 8 }]} onPress={() => build(st.variant + 1)} disabled={busy}>
              <Text style={styles.grayBtnText}>🔄 תפריט אחר מאותם מזונות</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.grayBtn, { marginBottom: 8 }]} onPress={shareMenu} disabled={busy}>
              <Text style={styles.grayBtnText}>📤 שתף תפריט (ווטסאפ / PDF)</Text>
            </TouchableOpacity>
            <Text style={styles.hintText}>הערכים בקירוב, לפי טבלאות תזונה. כמויות של מזון מבושל – אחרי בישול.</Text>
          </>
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
    </View>
  );
}

function makeStyles(c: ReturnType<typeof useTheme>) {
  return StyleSheet.create({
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
