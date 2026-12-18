import React, { useMemo, useState } from 'react';
import { Alert, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { GeoAlarm, WalkRecord } from '../modules/geo-alarm';
import { useAppStyles } from './appStyles';
import { localDateString } from './storage';
import { StepsSettings, addDays, daySum, fmtSteps, stepsKm } from './steps';
import { routeOf } from './StepsPro';
import { RouteMap } from './StepsMore';
import { Palette, useTheme } from './theme';
import { PopupShell } from './ui';

/**
 * Step counter, round 4 (1.51.0): the "🚀 עוד" part – active hours, virtual journey on the Israel
 * Trail, long trends, shoes, all routes on one map; plus race / pace options for walk mode and the
 * weekly self-adjusting goal.
 */

type Days = Record<string, number[]>;
const MONTHS = ['ינו', 'פבר', 'מרץ', 'אפר', 'מאי', 'יוני', 'יולי', 'אוג', 'ספט', 'אוק', 'נוב', 'דצמ'];
const MONTHS_FULL = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'];

function useS() {
  const c = useTheme();
  return { c, s: useMemo(() => makeStyles(c), [c]) };
}

const dateOf = (ymd: string) => {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(y, m - 1, d);
};
const sunday = (ymd: string) => addDays(ymd, -dateOf(ymd).getDay());
const clock = (ms: number) => {
  const sec = Math.round(Math.abs(ms) / 1000);
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const ss = String(sec % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
};

// ---------------------------------------------------------------- 🎯 goal that adjusts itself every week

/**
 * Once a week (from Sunday): last week's goal met on 5+ days → +500, on 2 or fewer → −500 (3,000–20,000).
 * Returns the new settings, or null when nothing to do.
 */
export function autoGoalUpdate(s: StepsSettings, days: Days, goalOf: (d: string) => number): StepsSettings | null {
  if (!s.autoGoal) return null;
  const thisWeek = sunday(localDateString());
  if (s.autoGoalWeek === thisWeek) return null;
  if (!s.autoGoalWeek) return { ...s, autoGoalWeek: thisWeek, autoGoalNote: 'היעד יתעדכן ביום ראשון הבא, לפי השבוע הזה.' };
  const last = Array.from({ length: 7 }, (_, i) => addDays(thisWeek, i - 7));
  const withData = last.filter((d) => days[d]);
  if (withData.length < 4) return { ...s, autoGoalWeek: thisWeek, autoGoalNote: 'בשבוע שעבר היו מעט ימים עם נתונים – היעד לא השתנה.' };
  const met = withData.filter((d) => daySum(days[d]) >= goalOf(d)).length;
  let goal = s.goal;
  let note = `בשבוע שעבר עמדת ביעד ${met} ימים – היעד נשאר ${fmtSteps(goal)}.`;
  if (met >= 5 && goal < 20000) {
    goal = Math.min(20000, goal + 500);
    note = `בשבוע שעבר עמדת ביעד ${met} ימים 💪 – היעד עלה ל-${fmtSteps(goal)}.`;
  } else if (met <= 2 && goal > 3000) {
    goal = Math.max(3000, goal - 500);
    note = `בשבוע שעבר עמדת ביעד ${met} ימים – היעד ירד ל-${fmtSteps(goal)}, שיהיה בהישג יד.`;
  }
  return { ...s, goal, autoGoalWeek: thisWeek, autoGoalNote: note };
}

// ---------------------------------------------------------------- 🏁 race + 🎧 pace (walk-mode options)

/** The best walk on the chosen saved route, for the race. */
export function ghostFor(s: StepsSettings, walks: WalkRecord[]): { ghostMs: number; ghostM: number } | null {
  if (!s.ghostRoute) return null;
  const r = (s.routes ?? []).find((x) => x.id === s.ghostRoute);
  if (!r) return null;
  const same = walks.filter((w) => w.gps && routeOf(w, s)?.id === r.id);
  if (!same.length) return null;
  const best = same.reduce((b, w) => (w.end - w.start < b.end - b.start ? w : b));
  return { ghostMs: best.end - best.start, ghostM: Math.round(best.distanceM || r.m) };
}

const PACES: { label: string; sec: number }[] = [
  { label: 'בלי', sec: 0 },
  { label: '12:00', sec: 720 },
  { label: '11:00', sec: 660 },
  { label: '10:00', sec: 600 },
  { label: '9:00', sec: 540 },
  { label: '7:00', sec: 420 },
  { label: '6:00', sec: 360 },
];

export function RacePaceOptions({
  settings,
  onSettings,
  walks,
}: {
  settings: StepsSettings;
  onSettings: (s: StepsSettings) => void;
  walks: WalkRecord[];
}) {
  const styles = useAppStyles();
  const seg = (on: boolean) => [styles.segment, { flex: 0, paddingHorizontal: 10 }, on && styles.segmentOn];
  const routes = (settings.routes ?? []).filter((r) => walks.some((w) => w.gps && routeOf(w, settings)?.id === r.id));
  const pace = settings.walkPace ?? 0;
  return (
    <>
      <Text style={styles.label}>🎧 מאמן קצב (דקות לק"מ) – אומר "תגביר" או "תאט"</Text>
      <View style={[styles.row, { flexWrap: 'wrap' }]}>
        {PACES.map((p) => (
          <TouchableOpacity key={p.sec} style={seg(pace === p.sec)} onPress={() => onSettings({ ...settings, walkPace: p.sec })}>
            <Text style={[styles.segmentText, pace === p.sec && styles.segmentTextOn]}>{p.label}</Text>
          </TouchableOpacity>
        ))}
      </View>
      {routes.length ? (
        <>
          <Text style={styles.label}>🏁 מירוץ נגד השיא (קול כל חצי ק"מ)</Text>
          <View style={[styles.row, { flexWrap: 'wrap' }]}>
            <TouchableOpacity style={seg(!settings.ghostRoute)} onPress={() => onSettings({ ...settings, ghostRoute: '' })}>
              <Text style={[styles.segmentText, !settings.ghostRoute && styles.segmentTextOn]}>בלי</Text>
            </TouchableOpacity>
            {routes.map((r) => {
              const on = settings.ghostRoute === r.id;
              return (
                <TouchableOpacity key={r.id} style={seg(on)} onPress={() => onSettings({ ...settings, ghostRoute: r.id })}>
                  <Text style={[styles.segmentText, on && styles.segmentTextOn]}>{r.name}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
          {settings.ghostRoute && ghostFor(settings, walks) ? (
            <Text style={styles.itemSub}>השיא במסלול: {clock(ghostFor(settings, walks)!.ghostMs)}</Text>
          ) : null}
        </>
      ) : (
        <Text style={[styles.itemSub, { marginTop: 6 }]}>🏁 מירוץ נגד השיא: אחרי ששומרים מסלול קבוע (🏷 על הליכה עם GPS) אפשר לבחור אותו כאן.</Text>
      )}
    </>
  );
}

/** Live lines while walking: race and pace. */
export function RaceLive({ ghostDiff, ghostMs, paceSec, climbM }: { ghostDiff?: number; ghostMs?: number; paceSec?: number; climbM?: number }) {
  const styles = useAppStyles();
  return (
    <>
      {ghostMs ? (
        <Text style={[styles.grayBtnText, { marginTop: 2 }]}>
          🏁 {Math.abs(ghostDiff ?? 0) < 5 ? 'בדיוק בקצב השיא' : `${clock((ghostDiff ?? 0) * 1000)} ${(ghostDiff ?? 0) > 0 ? 'לפני השיא' : 'מאחורי השיא'}`}
        </Text>
      ) : null}
      {paceSec ? <Text style={styles.itemSub}>🎧 קצב יעד: {clock(paceSec * 1000)} דק' לק"מ</Text> : null}
      {climbM ? <Text style={styles.itemSub}>⛰ עלייה מצטברת: {climbM} מ'</Text> : null}
    </>
  );
}

// ---------------------------------------------------------------- 🚀 the "more" part

export function RocketSection({
  days,
  walks,
  settings,
  onSettings,
}: {
  days: Days;
  walks: WalkRecord[];
  settings: StepsSettings;
  onSettings: (s: StepsSettings) => void;
}) {
  const styles = useAppStyles();
  const [open, setOpen] = useState(false);
  return (
    <View style={styles.card}>
      <TouchableOpacity onPress={() => setOpen((v) => !v)} activeOpacity={0.7}>
        <View style={[styles.row, { marginBottom: 0 }]}>
          <Text style={[styles.subTitle, styles.flex1, { marginBottom: 0 }]}>🚀 עוד</Text>
          <Text style={[styles.subTitle, { marginBottom: 0 }]}>{open ? '▾' : '‹'}</Text>
        </View>
        <Text style={styles.itemSub}>שעות פעילות · מסע בשביל ישראל · מגמות · נעליים · כל המסלולים</Text>
      </TouchableOpacity>
      {open ? (
        <View style={{ marginTop: 8 }}>
          <ActiveHours days={days} settings={settings} onSettings={onSettings} />
          <Journey days={days} settings={settings} onSettings={onSettings} />
          <Trends days={days} />
          <Shoes days={days} settings={settings} onSettings={onSettings} />
          <AllRoutes walks={walks} />
        </View>
      ) : null}
    </View>
  );
}

// ---------------------------------------------------------------- 🕐 active hours

function ActiveHours({ days, settings, onSettings }: { days: Days; settings: StepsSettings; onSettings: (s: StepsSettings) => void }) {
  const styles = useAppStyles();
  const { s } = useS();
  const today = localDateString();
  const goal = settings.hourGoal ?? 10;
  const count = (d: string) => (days[d] ?? []).filter((v) => v >= 250).length;
  const hours = days[today] ?? [];
  const n = count(today);
  const week = Array.from({ length: 7 }, (_, i) => addDays(today, -1 - i)).filter((d) => days[d]);
  const avg = week.length ? week.reduce((a, d) => a + count(d), 0) / week.length : 0;
  return (
    <View style={s.block}>
      <Text style={styles.grayBtnText}>
        🕐 שעות פעילות היום: {n} מתוך {goal} {n >= goal ? '✓' : ''}
      </Text>
      <Text style={styles.itemSub}>שעה פעילה = לפחות 250 צעדים באותה שעה.{week.length ? ` ממוצע השבוע: ${avg.toFixed(1)}.` : ''}</Text>
      <View style={s.hourDots}>
        {Array.from({ length: 24 }, (_, h) => (
          <View key={h} style={[s.dot, (hours[h] ?? 0) >= 250 && s.dotOn]} />
        ))}
      </View>
      <View style={[s.hourDots, { justifyContent: 'space-between', marginTop: 2 }]}>
        {['0', '6', '12', '18', '23'].map((t) => (
          <Text key={t} style={s.axis}>
            {t}
          </Text>
        ))}
      </View>
      <View style={[styles.row, { flexWrap: 'wrap', marginTop: 4 }]}>
        <Text style={[styles.itemSub, { alignSelf: 'center' }]}>יעד:</Text>
        {[8, 10, 12].map((g) => (
          <TouchableOpacity
            key={g}
            style={[styles.segment, { flex: 0, paddingHorizontal: 10, paddingVertical: 4 }, goal === g && styles.segmentOn]}
            onPress={() => onSettings({ ...settings, hourGoal: g })}
          >
            <Text style={[styles.segmentText, goal === g && styles.segmentTextOn]}>{g} שעות</Text>
          </TouchableOpacity>
        ))}
      </View>
    </View>
  );
}

// ---------------------------------------------------------------- 🇮🇱 virtual journey (Israel National Trail, ~1,100 km)

const TRAIL: [number, string][] = [
  [0, 'קיבוץ דן'],
  [70, 'הר מירון'],
  [130, 'הכנרת'],
  [175, 'הר תבור'],
  [260, 'הכרמל'],
  [310, 'זכרון יעקב'],
  [360, 'חוף השרון'],
  [410, 'תל אביב'],
  [500, 'הרי ירושלים'],
  [570, 'בית גוברין'],
  [690, 'ערד'],
  [830, 'מכתש רמון'],
  [960, 'הערבה'],
  [1100, 'אילת'],
];
const TRAIL_KM = 1100;

function Journey({ days, settings, onSettings }: { days: Days; settings: StepsSettings; onSettings: (s: StepsSettings) => void }) {
  const styles = useAppStyles();
  const { s } = useS();
  const all = Object.keys(days).sort();
  const from = settings.journeyFrom ?? all[0] ?? localDateString();
  const km = all.filter((d) => d >= from).reduce((a, d) => a + stepsKm(daySum(days[d]), settings), 0);
  const laps = Math.floor(km / TRAIL_KM);
  const at = km - laps * TRAIL_KM;
  const passed = [...TRAIL].reverse().find(([k]) => k <= at) ?? TRAIL[0];
  const next = TRAIL.find(([k]) => k > at);
  const restart = () =>
    Alert.alert('להתחיל את המסע מחדש?', 'הספירה תתחיל מהיום, מקיבוץ דן.', [
      { text: 'ביטול', style: 'cancel' },
      { text: 'התחל מחדש', onPress: () => onSettings({ ...settings, journeyFrom: localDateString() }) },
    ]);
  return (
    <View style={s.block}>
      <Text style={styles.grayBtnText}>🇮🇱 מסע בשביל ישראל: {km.toFixed(1)} ק"מ</Text>
      <Text style={styles.itemSub}>
        {laps ? `🏆 סיימת את השביל ${laps} ${laps === 1 ? 'פעם' : 'פעמים'}! ` : ''}
        עברת את {passed[1]}
        {next ? ` · עוד ${(next[0] - at).toFixed(0)} ק"מ ל${next[1]}` : ''}
      </Text>
      <View style={[s.track, { marginTop: 6 }]}>
        <View style={[s.fill, { width: `${Math.min(100, (at / TRAIL_KM) * 100)}%` }]} />
      </View>
      <View style={[styles.row, { justifyContent: 'space-between', marginTop: 2, marginBottom: 0 }]}>
        <Text style={s.axis}>דן</Text>
        <Text style={s.axis}>אילת (~1,100 ק"מ)</Text>
      </View>
      <TouchableOpacity onPress={restart} hitSlop={6}>
        <Text style={[styles.itemSub, { textDecorationLine: 'underline' }]}>
          מאז {dateOf(from).toLocaleDateString('he-IL')} · התחל מחדש
        </Text>
      </TouchableOpacity>
      <Text style={[styles.itemSub, { fontSize: 11.5 }]}>המרחקים בין התחנות בקירוב. נספר לפי הצעדים וגודל הצעד.</Text>
    </View>
  );
}

// ---------------------------------------------------------------- 📈 long trends

function Trends({ days }: { days: Days }) {
  const styles = useAppStyles();
  const { s } = useS();
  const today = localDateString();
  const ym = (d: string) => d.slice(0, 7);
  const byMonth = new Map<string, number[]>();
  for (const d of Object.keys(days)) {
    const v = daySum(days[d]);
    if (v > 0) byMonth.set(ym(d), [...(byMonth.get(ym(d)) ?? []), v]);
  }
  const avgOf = (k: string) => {
    const l = byMonth.get(k);
    return l && l.length ? Math.round(l.reduce((a, b) => a + b, 0) / l.length) : 0;
  };
  const t = dateOf(today);
  const keyOf = (y: number, m: number) => {
    const d = new Date(y, m, 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  };
  const months = Array.from({ length: 12 }, (_, i) => keyOf(t.getFullYear(), t.getMonth() - 11 + i)).filter(
    (k, i, arr) => byMonth.has(k) || arr.slice(0, i).some((x) => byMonth.has(x))
  );
  if (!months.length) return null;
  const max = Math.max(1, ...months.map(avgOf));
  const cur = keyOf(t.getFullYear(), t.getMonth());
  const prev = keyOf(t.getFullYear(), t.getMonth() - 1);
  const lastYear = keyOf(t.getFullYear() - 1, t.getMonth());
  const pct = (a: number, b: number) => Math.round(((a - b) / b) * 100);
  const lines: string[] = [];
  if (avgOf(cur) && avgOf(prev)) {
    const p = pct(avgOf(cur), avgOf(prev));
    lines.push(`${MONTHS_FULL[t.getMonth()]} עד עכשיו: ${fmtSteps(avgOf(cur))} ביום – ${Math.abs(p)}% ${p >= 0 ? 'יותר' : 'פחות'} מהחודש הקודם.`);
  }
  if (avgOf(cur) && avgOf(lastYear)) {
    const p = pct(avgOf(cur), avgOf(lastYear));
    lines.push(`לעומת ${MONTHS_FULL[t.getMonth()]} בשנה שעברה: ${p >= 0 ? '+' : ''}${p}%.`);
  }
  const year = String(t.getFullYear());
  const yearSum = Object.keys(days)
    .filter((d) => d.startsWith(year))
    .reduce((a, d) => a + daySum(days[d]), 0);
  if (yearSum) lines.push(`ב-${year}: ${fmtSteps(yearSum)} צעדים.`);
  return (
    <View style={s.block}>
      <Text style={styles.grayBtnText}>📈 ממוצע יומי לפי חודש</Text>
      <View style={s.monthRow}>
        {months.map((k) => (
          <View key={k} style={s.monthCol}>
            <Text style={s.val} numberOfLines={1}>
              {avgOf(k) ? `${(avgOf(k) / 1000).toFixed(1)}k` : ''}
            </Text>
            <View style={[s.bar, { height: Math.max(2, (avgOf(k) / max) * 60) }, k === cur && { opacity: 0.6 }]} />
            <Text style={s.axis}>{MONTHS[Number(k.slice(5, 7)) - 1]}</Text>
          </View>
        ))}
      </View>
      {lines.map((l) => (
        <Text key={l} style={styles.itemSub}>
          • {l}
        </Text>
      ))}
    </View>
  );
}

// ---------------------------------------------------------------- 👟 shoes

type Shoe = NonNullable<StepsSettings['shoes']>[number];

function Shoes({ days, settings, onSettings }: { days: Days; settings: StepsSettings; onSettings: (s: StepsSettings) => void }) {
  const styles = useAppStyles();
  const { s } = useS();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [km0, setKm0] = useState('');
  const shoes = settings.shoes ?? [];
  const today = localDateString();
  const kmOf = (x: Shoe) =>
    (x.km0 ?? 0) +
    Object.keys(days)
      .filter((d) => d >= x.from && d <= (x.to ?? today))
      .reduce((a, d) => a + stepsKm(daySum(days[d]), settings), 0);
  const add = () => {
    const n = name.trim();
    if (!n) return;
    // the shoe in use until now is retired yesterday
    const prev = shoes.map((x) => (x.to ? x : { ...x, to: addDays(today, -1) }));
    onSettings({ ...settings, shoes: [...prev, { id: String(Date.now()), name: n, from: today, km0: Math.max(0, Number(km0) || 0) }] });
    setAdding(false);
    setName('');
    setKm0('');
  };
  const menu = (x: Shoe) =>
    Alert.alert(x.name, `${kmOf(x).toFixed(0)} ק"מ`, [
      { text: 'ביטול', style: 'cancel' },
      ...(!x.to
        ? [{ text: 'הוצא משימוש', onPress: () => onSettings({ ...settings, shoes: shoes.map((y) => (y.id === x.id ? { ...y, to: today } : y)) }) }]
        : []),
      { text: 'מחק', style: 'destructive' as const, onPress: () => onSettings({ ...settings, shoes: shoes.filter((y) => y.id !== x.id) }) },
    ]);
  return (
    <View style={s.block}>
      <Text style={styles.grayBtnText}>👟 הנעליים שלי</Text>
      {shoes.length ? (
        [...shoes].reverse().map((x) => {
          const k = kmOf(x);
          return (
            <TouchableOpacity key={x.id} onLongPress={() => menu(x)} style={{ paddingVertical: 3 }}>
              <Text style={styles.itemSub}>
                {x.to ? '' : '▶ '}
                {x.name} · {k.toFixed(0)} ק"מ{x.to ? ' (לא בשימוש)' : ''}
                {!x.to && k >= 600 ? ' · ⚠️ כדאי להחליף (מעל 600 ק"מ)' : !x.to && k >= 500 ? ' · עוד מעט 600' : ''}
              </Text>
            </TouchableOpacity>
          );
        })
      ) : (
        <Text style={styles.itemSub}>מוסיפים זוג נעליים, וכל הצעדים מהיום נספרים עליו. אחרי ~600 ק"מ מופיעה המלצה להחליף.</Text>
      )}
      <TouchableOpacity style={[styles.grayBtn, { marginTop: 6 }]} onPress={() => setAdding(true)}>
        <Text style={[styles.grayBtnText, styles.centerText]}>➕ זוג חדש</Text>
      </TouchableOpacity>
      {shoes.length ? <Text style={[styles.itemSub, { fontSize: 11.5 }]}>לחיצה ארוכה על זוג = הוצאה משימוש / מחיקה.</Text> : null}
      <PopupShell
        visible={adding}
        title="👟 זוג נעליים חדש"
        onClose={() => setAdding(false)}
        yellow={false}
        footer={
          <TouchableOpacity style={styles.darkBtn} onPress={add}>
            <Text style={styles.whiteBtnTextBig}>שמור</Text>
          </TouchableOpacity>
        }
      >
        <Text style={styles.label}>שם</Text>
        <TextInput style={styles.input} value={name} onChangeText={setName} placeholder="למשל: נייקי אפורות" />
        <Text style={styles.label}>כמה ק"מ כבר הלכת איתן (לא חובה)</Text>
        <TextInput style={styles.input} value={km0} onChangeText={setKm0} keyboardType="number-pad" placeholder="0" />
        <Text style={styles.itemSub}>הזוג הקודם (אם יש) יעבור ל"לא בשימוש".</Text>
      </PopupShell>
    </View>
  );
}

// ---------------------------------------------------------------- 🗺 all routes on one map

function AllRoutes({ walks }: { walks: WalkRecord[] }) {
  const styles = useAppStyles();
  const [many, setMany] = useState<[number, number][][] | null>(null);
  const gps = walks.filter((w) => w.gps);
  if (!gps.length) return null;
  return (
    <>
      <TouchableOpacity
        style={[styles.grayBtn, { marginTop: 8 }]}
        onPress={() => setMany(gps.slice(-40).map((w) => GeoAlarm.walkTrack(w.start)).filter((t) => t.length >= 2))}
      >
        <Text style={[styles.grayBtnText, styles.centerText]}>🗺 כל המסלולים על מפה אחת ({Math.min(40, gps.length)})</Text>
      </TouchableOpacity>
      {many ? <RouteMap track={[]} many={many} title="כל המסלולים שלי" onClose={() => setMany(null)} /> : null}
    </>
  );
}

function makeStyles(c: Palette) {
  return StyleSheet.create({
    block: { paddingVertical: 8, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.border },
    hourDots: { flexDirection: 'row-reverse', gap: 2, marginTop: 6 },
    dot: { flex: 1, height: 12, borderRadius: 3, backgroundColor: c.seg },
    dotOn: { backgroundColor: c.accent },
    axis: { fontSize: 10.5, color: c.muted },
    track: { height: 8, borderRadius: 5, backgroundColor: c.seg, overflow: 'hidden' },
    // RTL: the start (Dan) on the right, like reading Hebrew
    fill: { height: '100%', borderRadius: 5, backgroundColor: c.accent },
    monthRow: { flexDirection: 'row-reverse', alignItems: 'flex-end', gap: 4, marginTop: 6 },
    monthCol: { flex: 1, alignItems: 'center', justifyContent: 'flex-end' },
    bar: { width: '100%', borderRadius: 3, backgroundColor: c.accent, marginVertical: 2 },
    val: { fontSize: 9, color: c.muted },
  });
}
