// 🤖 "כתוב מה אכלת": free text → foods from the built-in table with grams (Gemini, free tier).
// Nothing is added until the user presses "הוסף לארוחה"; every row can be switched or removed.
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { useAppStyles } from './appStyles';
import { useTheme } from './theme';
import { PopupShell } from './ui';
import { Food, FoodKind, KIND_LABEL } from './foods';
import { aiReady, askAi, loadAi, parseJson } from './ai';

export interface AiFoodItem {
  name: string;
  grams: number;
  kcal: number;
  p: number;
  c: number;
  f: number;
  s: number;
  kind: FoodKind;
}

interface Row {
  ai: AiFoodItem;
  cands: Food[];
  pick: number; // index in cands, or -1 = the AI's own estimate (becomes one of "my foods")
  grams: string;
}

const SYSTEM =
  'אתה עוזר תזונה. המשתמש כותב בעברית חופשית מה הוא אכל. החזר JSON בלבד: מערך של פריטים, ' +
  'כל פריט: {"name": שם קצר וכללי בעברית כמו בטבלת תזונה ישראלית (למשל "פיתה", "ביצה", "שקשוקה", "קוטג\' 5%", "אורז לבן מבושל"), ' +
  '"grams": כמה גרם נאכלו בערך (מוכן לאכילה), "kcal","p","c","f","s": קלוריות, חלבון, פחמימות, שומן וסוכר ל-100 גרם, ' +
  '"kind": "m" לבשרי, "d" לחלבי, "p" לפרווה}. ' +
  'מנה מורכבת – פרק לרכיבים עיקריים כשזה הגיוני (למשל פיתה + שקשוקה). אם לא צוינה כמות – הערך מנה רגילה. ' +
  'אם הטקסט לא מתאר אוכל – החזר [].';

const norm = (x: string) => x.replace(/[׳'"״`]/g, '').trim();
const num = (x: unknown) => (typeof x === 'number' && isFinite(x) ? x : Number(x) || 0);

/** foods from the table that fit the AI's name, best first */
function candidatesFor(name: string, kcal: number, foods: Food[]): Food[] {
  const words = norm(name).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const names = new Map(foods.map((f) => [f.id, norm(f.name)]));
  for (let n = words.length; n >= 1; n--) {
    const ws = words.slice(0, n);
    const hits = foods.filter((f) => ws.every((w) => names.get(f.id)!.includes(w)));
    if (!hits.length) continue;
    const score = (f: Food) =>
      (f.custom ? 0 : f.common ? 1 : 3) + (names.get(f.id)!.startsWith(words[0]) ? 0 : 2) + (kcal ? Math.min(3, Math.abs(f.kcal - kcal) / 80) : 0);
    return hits.sort((a, b) => score(a) - score(b) || a.name.length - b.name.length).slice(0, 6);
  }
  return [];
}

export function AiFoodPopup({
  visible,
  mealName,
  foods,
  onClose,
  onAdd,
  onSetup,
}: {
  visible: boolean;
  mealName: string;
  /** the foods that may be suggested (already filtered: kosher, gluten…) */
  foods: Food[];
  onClose: () => void;
  /** food = an existing food, or ai = a new one to add to "my foods" */
  onAdd: (items: { food?: Food; ai?: AiFoodItem; grams: number }[]) => void;
  onSetup?: () => void;
}) {
  const styles = useAppStyles();
  const c = useTheme();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [rows, setRows] = useState<Row[] | null>(null);

  useEffect(() => {
    if (visible) {
      setText('');
      setRows(null);
      loadAi().then((cfg) => {
        if (!aiReady(cfg)) {
          onClose();
          Alert.alert(
            '🤖 בינה מלאכותית',
            'כדי להשתמש בזה צריך פעם אחת להדביק מפתח חינמי של גוגל.\nהגדרות ⚙️ ← 🤖 בינה מלאכותית.',
            onSetup ? [{ text: 'סגור', style: 'cancel' }, { text: 'להגדרות', onPress: onSetup }] : undefined,
          );
        }
      });
    }
  }, [visible]);

  const run = async () => {
    const t = text.trim();
    if (!t) return;
    setBusy(true);
    try {
      const out = parseJson<any>(await askAi(t, { json: true, system: SYSTEM }));
      const list: any[] = Array.isArray(out) ? out : Array.isArray(out?.items) ? out.items : [];
      const items: AiFoodItem[] = list
        .filter((x) => x && typeof x.name === 'string' && x.name.trim())
        .map((x) => ({
          name: String(x.name).trim().slice(0, 60),
          grams: Math.max(1, Math.round(num(x.grams)) || 100),
          kcal: Math.max(0, num(x.kcal)),
          p: Math.max(0, num(x.p)),
          c: Math.max(0, num(x.c)),
          f: Math.max(0, num(x.f)),
          s: Math.max(0, num(x.s)),
          kind: x.kind === 'm' || x.kind === 'd' ? x.kind : 'p',
        }));
      if (!items.length) {
        Alert.alert('🤖', 'לא זיהיתי מזונות בטקסט. נסה לכתוב למשל: "פיתה עם שקשוקה משתי ביצים".');
        return;
      }
      setRows(items.map((ai) => {
        const cands = candidatesFor(ai.name, ai.kcal, foods);
        return { ai, cands, pick: cands.length ? 0 : -1, grams: String(ai.grams) };
      }));
    } catch (e: any) {
      Alert.alert('🤖 בינה מלאכותית', e?.message ?? 'משהו השתבש. נסה שוב.');
    } finally {
      setBusy(false);
    }
  };

  const setRow = (i: number, patch: Partial<Row>) => setRows((rs) => rs && rs.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  /** 🔁 next option: the table's matches, then the AI's own estimate */
  const next = (i: number) => {
    const r = rows![i];
    const opts = r.cands.length + 1;
    const cur = r.pick < 0 ? r.cands.length : r.pick;
    const n = (cur + 1) % opts;
    setRow(i, { pick: n === r.cands.length ? -1 : n });
  };

  const add = () => {
    const ok = (rows ?? []).map((r) => ({ r, g: Number(r.grams.replace(',', '.')) })).filter(({ g }) => g > 0);
    if (!ok.length) return;
    onAdd(ok.map(({ r, g }) => (r.pick >= 0 ? { food: r.cands[r.pick], grams: g } : { ai: r.ai, grams: g })));
  };

  const kcalOf = (r: Row) => {
    const g = Number(r.grams.replace(',', '.')) || 0;
    const k = r.pick >= 0 ? r.cands[r.pick].kcal : r.ai.kcal;
    return Math.round((k * g) / 100);
  };

  return (
    <PopupShell
      visible={visible}
      title={`🤖 כתוב מה אכלת · ${mealName}`}
      onClose={onClose}
      yellow={false}
      footer={
        rows?.length ? (
          <TouchableOpacity style={styles.greenBtnWide} onPress={add}>
            <Text style={styles.whiteBtnText}>➕ הוסף לארוחה ({rows.length})</Text>
          </TouchableOpacity>
        ) : undefined
      }
    >
      <TextInput
        style={[styles.input, { minHeight: 70, textAlignVertical: 'top' }]}
        value={text}
        onChangeText={setText}
        placeholder="למשל: פיתה עם שקשוקה משתי ביצים וסלט קטן"
        placeholderTextColor={c.muted}
        multiline
        autoFocus
      />
      <TouchableOpacity style={[styles.grayBtn, { marginTop: 8 }]} onPress={run} disabled={busy || !text.trim()}>
        {busy ? <ActivityIndicator color={c.text} /> : <Text style={styles.grayBtnText}>🤖 {rows ? 'תבין שוב' : 'תבין לי'}</Text>}
      </TouchableOpacity>
      {!rows ? (
        <Text style={styles.hintText}>
          הטקסט נשלח לגוגל (Gemini, חינם) רק כשלוחצים "תבין לי". אחר כך תראה את הרשימה ותוכל לשנות כמויות, להחליף או למחוק לפני ההוספה.
        </Text>
      ) : (
        <>
          <Text style={styles.hintText}>🔁 = מזון אחר מהמאגר. ✨ = הערכה של ה-AI (תישמר ב"המזונות שהוספתי"). הכמויות בקירוב – אפשר לתקן.</Text>
          {rows.map((r, i) => {
            const fd = r.pick >= 0 ? r.cands[r.pick] : null;
            const kind = fd ? fd.kind : r.ai.kind;
            return (
              <View key={i} style={{ paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: c.borderSoft }}>
                <View style={[styles.row, { alignItems: 'center', marginBottom: 2 }]}>
                  <Text style={[styles.itemTitle, styles.flex1]}>
                    {fd ? fd.name : `✨ ${r.ai.name}`}
                    {kind !== 'p' ? <Text style={styles.itemSub}>{`  · ${KIND_LABEL[kind]}`}</Text> : null}
                  </Text>
                  <TouchableOpacity onPress={() => next(i)} hitSlop={8} style={{ paddingHorizontal: 6 }}>
                    <Text style={{ fontSize: 18 }}>🔁</Text>
                  </TouchableOpacity>
                  <TouchableOpacity onPress={() => setRows(rows.filter((_, k) => k !== i))} hitSlop={8} style={{ paddingHorizontal: 6 }}>
                    <Text style={{ fontSize: 18, color: c.danger }}>✕</Text>
                  </TouchableOpacity>
                </View>
                <View style={[styles.row, { alignItems: 'center', marginBottom: 0 }]}>
                  <TextInput
                    style={[styles.input, { width: 80, textAlign: 'center', paddingVertical: 4, marginBottom: 0 }]}
                    keyboardType="decimal-pad"
                    value={r.grams}
                    onChangeText={(x) => setRow(i, { grams: x })}
                    selectTextOnFocus
                  />
                  <Text style={[styles.itemSub, styles.flex1]}>
                    גרם · {kcalOf(r)} קלוריות{fd && norm(fd.name) !== norm(r.ai.name) ? ` · זוהה: ${r.ai.name}` : ''}
                  </Text>
                </View>
              </View>
            );
          })}
        </>
      )}
    </PopupShell>
  );
}
