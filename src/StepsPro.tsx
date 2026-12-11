import React, { useEffect, useMemo, useState } from 'react';
import { Alert, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import * as FileSystem from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import * as Location from 'expo-location';
import { GeoAlarm, WalkRecord } from '../modules/geo-alarm';
import { useAppStyles } from './appStyles';
import { WorkoutEntry, loadNutrition, loadWorkoutLog, localDateString, readJson, writeJson } from './storage';
import { StepsSettings, addDays, daySum, durText, fmtSteps, stepsKcal, stepsKm } from './steps';
import { Palette, useTheme } from './theme';
import { PopupShell } from './ui';
import { FOODS } from './foods';
import { totalsOf } from './mealPlan';

/**
 * Step counter, round 3 (1.43.0): activity score, active minutes, saved routes, calorie balance,
 * weather comparison, walk-mode goal / intervals options, CSV export (opens in Excel).
 */

type Days = Record<string, number[]>;

function useS() {
  const c = useTheme();
  return { c, s: useMemo(() => makeStyles(c), [c]) };
}

const dateOf = (ymd: string) => {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(y, m - 1, d);
};

// ---------------------------------------------------------------- active minutes + score

/** Brisk minutes per hour, estimated from steps: what is above ~500 "house" steps, at ~110 steps a minute. */
const hourActive = (steps: number) => Math.min(60, Math.max(0, steps - 500) / 110);

/** Active minutes of a day: the bigger of the hourly estimate and walk mode's measured brisk time (never added). */
export function activeMinutes(hours: number[] | undefined, dayWalks: WalkRecord[]): number {
  const est = (hours ?? []).reduce((a, v) => a + hourActive(v || 0), 0);
  const brisk = dayWalks.reduce((a, w) => a + (w.briskMs ?? 0), 0) / 60000;
  return Math.round(Math.max(est, brisk));
}

export const walksOf = (walks: WalkRecord[], day: string) => walks.filter((w) => localDateString(new Date(w.start)) === day);

/** 0–100: steps vs goal 50, active minutes vs 22 a day (≈150 a week) 30, a logged workout 20. */
export function activityScore(steps: number, goal: number, active: number, trained: boolean) {
  const a = Math.round(50 * Math.min(1, steps / Math.max(1, goal)));
  const b = Math.round(30 * Math.min(1, active / 22));
  const t = trained ? 20 : 0;
  return { score: a + b + t, a, b, t };
}

export function ActivityCard({
  day,
  days,
  walks,
  goal,
  trained,
}: {
  day: string;
  days: Days;
  walks: WalkRecord[];
  goal: number;
  trained: (d: string) => boolean;
}) {
  const styles = useAppStyles();
  const { s } = useS();
  const steps = daySum(days[day]);
  const active = activeMinutes(days[day], walksOf(walks, day));
  const sc = activityScore(steps, goal, active, trained(day));
  // week = Sunday … Saturday of the shown day
  const start = addDays(day, -dateOf(day).getDay());
  const weekActive = Array.from({ length: 7 }, (_, i) => addDays(start, i))
    .filter((d) => d <= localDateString())
    .reduce((a, d) => a + activeMinutes(days[d], walksOf(walks, d)), 0);
  const word = sc.score >= 85 ? 'מצוין' : sc.score >= 65 ? 'טוב מאוד' : sc.score >= 40 ? 'בסדר' : 'יום שקט';
  return (
    <View style={styles.card}>
      <View style={[styles.row, { alignItems: 'center', marginBottom: 4 }]}>
        <View style={s.scoreCircle}>
          <Text style={s.scoreNum}>{sc.score}</Text>
        </View>
        <View style={styles.flex1}>
          <Text style={[styles.subTitle, { marginBottom: 0 }]}>⭐ ציון פעילות · {word}</Text>
          <Text style={styles.itemSub}>
            צעדים {sc.a}/50 · דקות פעילות {sc.b}/30 · אימון {sc.t}/20
          </Text>
        </View>
      </View>
      <Text style={styles.itemSub}>⚡ דקות פעילות {day === localDateString() ? 'היום' : 'ביום הזה'}: {active}</Text>
      <Text style={[styles.itemSub, { marginTop: 4 }]}>
        השבוע: {weekActive} מתוך 150 דקות (ההמלצה של ארגון הבריאות העולמי)
      </Text>
      <View style={[s.track, { marginTop: 4 }]}>
        <View style={[s.fill, { width: `${Math.min(100, Math.round((weekActive / 150) * 100))}%` }]} />
      </View>
      <Text style={[styles.itemSub, { marginTop: 4, fontSize: 11.5 }]}>
        דקת פעילות = הליכה מהירה (בערך 100 צעדים לדקה ומעלה). הערכה לפי הצעדים בכל שעה, או המדידה של מצב הליכה – הגבוה מביניהם.
      </Text>
    </View>
  );
}

// ---------------------------------------------------------------- calorie balance (today)

/** kcal of a logged workout day: ~7 per working set (strength), a rough estimate. */
export const workoutKcal = (entries: WorkoutEntry[]) => entries.reduce((a, e) => a + e.sets.filter((x) => !x.warmup).length * 7, 0);

export function CalorieBalance({ steps, settings }: { steps: number; settings: StepsSettings }) {
  const styles = useAppStyles();
  const [data, setData] = useState<{ bmr: number; eaten: number | null; workout: number; meals: string } | null | 'none'>(null);
  useEffect(() => {
    let alive = true;
    (async () => {
      const [n, log] = await Promise.all([loadNutrition(), loadWorkoutLog()]);
      const p = n.profile;
      const w = Number(p?.w) || settings.weightKg;
      const h = Number(p?.h) || settings.heightCm;
      const age = Number(p?.age);
      if (!w || !h || !age) {
        if (alive) setData('none');
        return;
      }
      const bmr = Math.round(10 * w + 6.25 * h - 5 * age + (p?.sex === 'f' ? -161 : 5));
      const today = localDateString();
      const workout = workoutKcal(log.filter((e) => e.date === today));
      // what was marked "אכלתי" today in the nutrition tab
      let eaten: number | null = null;
      let meals = '';
      const tr = n.track;
      if (tr && tr.date === today && tr.eaten.length) {
        const plans = [
          ...(n.manual ? [{ meals: n.manual.meals, createdAt: n.manual.createdAt }] : []),
          ...(n.week?.plans ?? []),
          ...(n.plan ? [n.plan] : []),
        ];
        const plan = plans.find((x) => x.createdAt === tr.key);
        if (plan) {
          const all = new Map([...FOODS, ...n.custom].map((f) => [f.id, f]));
          const items = plan.meals.filter((_, j) => tr.eaten.includes(j)).flatMap((m) => m.items);
          eaten = Math.round(totalsOf(items, (id) => all.get(id)).kcal);
          meals = `${tr.eaten.length} מתוך ${plan.meals.length} ארוחות`;
        }
      }
      if (alive) setData({ bmr, eaten, workout, meals });
    })().catch(() => alive && setData('none'));
    return () => {
      alive = false;
    };
  }, [settings.weightKg, settings.heightCm]);
  if (!data) return null;
  if (data === 'none')
    return (
      <View style={styles.card}>
        <Text style={styles.subTitle}>⚖️ מאזן קלוריות</Text>
        <Text style={styles.itemSub}>
          כדי לחשב צריך משקל, גובה וגיל: 🥗 תזונה ← 🧮 חישוב יעד (פעם אחת). אחרי זה יופיע כאן כמה שרפת מול כמה אכלת.
        </Text>
      </View>
    );
  const move = stepsKcal(steps, settings);
  const burned = data.bmr + move + data.workout;
  return (
    <View style={styles.card}>
      <Text style={styles.subTitle}>⚖️ מאזן קלוריות היום</Text>
      <Text style={styles.itemSub}>🔥 שריפה ביום שלם ≈ {fmtSteps(burned)} קל'</Text>
      <Text style={[styles.itemSub, { fontSize: 12 }]}>
        {'   '}מנוחה (חילוף חומרים) {fmtSteps(data.bmr)} + צעדים {fmtSteps(move)}
        {data.workout ? ` + אימון ≈ ${fmtSteps(data.workout)}` : ''}
      </Text>
      {data.eaten !== null ? (
        <>
          <Text style={[styles.itemSub, { marginTop: 4 }]}>
            🍽 אכלת ≈ {fmtSteps(data.eaten)} קל' ({data.meals} שסימנת "אכלתי")
          </Text>
          <Text style={[styles.grayBtnText, { marginTop: 4 }]}>
            {data.eaten <= burned ? `גירעון של כ-${fmtSteps(burned - data.eaten)} קל'` : `עודף של כ-${fmtSteps(data.eaten - burned)} קל'`}
          </Text>
        </>
      ) : (
        <Text style={[styles.itemSub, { marginTop: 4 }]}>🍽 מה שאכלת: מסמנים "אכלתי" על הארוחות בתפריט של 🥗 תזונה.</Text>
      )}
      <Text style={[styles.itemSub, { marginTop: 4, fontSize: 11.5 }]}>הכול הערכה גסה (נוסחת Mifflin לשריפה במנוחה).</Text>
    </View>
  );
}

// ---------------------------------------------------------------- weather comparison (Open-Meteo, no key)

const WEATHER_KEY = '@avi_steps_weather_v1';
type Weather = { at: number; days: Record<string, [number, number]> }; // day → [max °C, rain mm]

/**
 * Daily max temperature and rain for the last ~3 months, from Open-Meteo (free, no key). Only a rough
 * location is sent (rounded to ~10 km), taken from the phone's last known position – never asks for permission.
 */
async function fetchWeather(): Promise<Weather | null> {
  const perm = await Location.getForegroundPermissionsAsync();
  if (!perm.granted) return null;
  const pos = await Location.getLastKnownPositionAsync({ maxAge: 7 * 86400000 });
  if (!pos) return null;
  const lat = Math.round(pos.coords.latitude * 10) / 10;
  const lon = Math.round(pos.coords.longitude * 10) / 10;
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&daily=temperature_2m_max,precipitation_sum&past_days=92&forecast_days=1&timezone=auto`;
  const r = await fetch(url);
  if (!r.ok) return null;
  const j = await r.json();
  const t: string[] = j?.daily?.time ?? [];
  const days: Weather['days'] = {};
  t.forEach((d, i) => {
    const mx = j.daily.temperature_2m_max?.[i];
    const rain = j.daily.precipitation_sum?.[i];
    if (typeof mx === 'number') days[d] = [mx, typeof rain === 'number' ? rain : 0];
  });
  return { at: Date.now(), days };
}

function useWeather(on: boolean) {
  const [w, setW] = useState<Weather | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    if (!on) return;
    let alive = true;
    (async () => {
      const cached = await readJson<Weather>(WEATHER_KEY);
      if (cached && alive) setW(cached);
      if (cached && Date.now() - cached.at < 12 * 3600000) return;
      const fresh = await fetchWeather().catch(() => null);
      if (fresh) {
        writeJson(WEATHER_KEY, fresh);
        if (alive) setW(fresh);
      } else if (!cached && alive) setErr('לא הצלחתי להביא מזג אוויר (צריך אינטרנט והרשאת מיקום שכבר קיימת באפליקציה).');
    })();
    return () => {
      alive = false;
    };
  }, [on]);
  return { w, err };
}

export function WeatherInsights({ days, settings, onSettings }: { days: Days; settings: StepsSettings; onSettings: (s: StepsSettings) => void }) {
  const styles = useAppStyles();
  const { w, err } = useWeather(!!settings.weather);
  if (!settings.weather)
    return (
      <TouchableOpacity style={[styles.grayBtn, { marginBottom: 10 }]} onPress={() => onSettings({ ...settings, weather: true })}>
        <Text style={[styles.grayBtnText, styles.centerText]}>🌤 בדוק איך מזג האוויר משפיע על הצעדים</Text>
      </TouchableOpacity>
    );
  const today = localDateString();
  const list = Object.keys(days).filter((d) => d < today && w?.days[d] && daySum(days[d]) > 300);
  const avg = (l: string[]) => (l.length ? Math.round(l.reduce((a, d) => a + daySum(days[d]), 0) / l.length) : 0);
  const hot = list.filter((d) => (w?.days[d]?.[0] ?? 0) >= 30);
  const rain = list.filter((d) => (w?.days[d]?.[1] ?? 0) >= 1);
  const normal = list.filter((d) => !hot.includes(d) && !rain.includes(d));
  const lines: string[] = [];
  const cmp = (l: string[], label: string) => {
    if (l.length < 2 || normal.length < 3) return;
    const a = avg(l);
    const b = avg(normal);
    const p = b ? Math.round(((a - b) / b) * 100) : 0;
    lines.push(
      Math.abs(p) < 8
        ? `${label} (${l.length}) אתה הולך בערך כמו בימים רגילים.`
        : `${label} (${l.length}) אתה הולך ${Math.abs(p)}% ${p > 0 ? 'יותר' : 'פחות'} מבימים רגילים (${fmtSteps(a)} מול ${fmtSteps(b)}).`
    );
  };
  cmp(hot, 'בימים חמים מ-30°');
  cmp(rain, 'בימים גשומים');
  const tw = w?.days[today];
  return (
    <View style={styles.card}>
      <View style={[styles.row, { marginBottom: 2 }]}>
        <Text style={[styles.subTitle, styles.flex1, { marginBottom: 0 }]}>🌤 צעדים ומזג אוויר</Text>
        <TouchableOpacity onPress={() => onSettings({ ...settings, weather: false })} hitSlop={10}>
          <Text style={styles.itemSub}>הסתר</Text>
        </TouchableOpacity>
      </View>
      {tw ? <Text style={styles.itemSub}>היום: עד {Math.round(tw[0])}°{tw[1] >= 1 ? ` · גשם ${Math.round(tw[1])} מ"מ` : ''}</Text> : null}
      {lines.length ? (
        lines.map((l) => (
          <Text key={l} style={[styles.grayBtnText, { marginTop: 4 }]}>
            • {l}
          </Text>
        ))
      ) : (
        <Text style={styles.itemSub}>{err || (w ? 'עוד אין מספיק ימים חמים או גשומים להשוואה. זה יתמלא עם הזמן.' : 'טוען…')}</Text>
      )}
      <Text style={[styles.itemSub, { marginTop: 4, fontSize: 11.5 }]}>
        מזג האוויר מ-Open-Meteo (חינם). נשלח רק מיקום משוער (ברמת עיר), פעם ב-12 שעות לכל היותר.
      </Text>
    </View>
  );
}

// ---------------------------------------------------------------- saved routes

export interface SavedRoute {
  id: string;
  name: string;
  a: [number, number]; // start
  b: [number, number]; // end
  m: number; // distance (m)
}

function meters(p: [number, number], q: [number, number]) {
  const R = 6371000;
  const toR = Math.PI / 180;
  const dLat = (q[0] - p[0]) * toR;
  const dLon = (q[1] - p[1]) * toR;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(p[0] * toR) * Math.cos(q[0] * toR) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}

const ends = new Map<number, [[number, number], [number, number]] | null>();
function endsOf(w: WalkRecord) {
  if (!ends.has(w.start)) {
    const t = w.gps ? GeoAlarm.walkTrack(w.start) : [];
    ends.set(w.start, t.length >= 2 ? [t[0], t[t.length - 1]] : null);
  }
  return ends.get(w.start) ?? null;
}

/** The saved route a walk went on: named by hand, or the same start, end (~150 m) and distance (±15%). */
export function routeOf(w: WalkRecord, settings: StepsSettings): SavedRoute | undefined {
  const routes = settings.routes ?? [];
  const byHand = settings.walkRoute?.[String(w.start)];
  if (byHand) return routes.find((r) => r.id === byHand);
  if (!w.gps || !routes.length) return undefined;
  const e = endsOf(w);
  if (!e) return undefined;
  return routes.find((r) => meters(r.a, e[0]) < 150 && meters(r.b, e[1]) < 150 && Math.abs(w.distanceM - r.m) <= r.m * 0.15);
}

const walkTime = (w: WalkRecord) => w.end - w.start;
const clock = (ms: number) => {
  const sec = Math.round(ms / 1000);
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const ss = String(sec % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
};

/** Line under a GPS walk: its route, the best time on it, and a button to name it. */
export function RouteLine({
  w,
  walks,
  settings,
  onName,
}: {
  w: WalkRecord;
  walks: WalkRecord[];
  settings: StepsSettings;
  onName: (w: WalkRecord) => void;
}) {
  const styles = useAppStyles();
  if (!w.gps) return null;
  const r = routeOf(w, settings);
  if (!r)
    return (
      <TouchableOpacity onPress={() => onName(w)} hitSlop={6}>
        <Text style={[styles.itemSub, { textDecorationLine: 'underline' }]}>🏷 שמור כמסלול קבוע</Text>
      </TouchableOpacity>
    );
  const same = walks.filter((x) => x.gps && routeOf(x, settings)?.id === r.id);
  const best = same.reduce((b, x) => (walkTime(x) < walkTime(b) ? x : b), w);
  return (
    <Text style={styles.itemSub}>
      🛣 {r.name} · {same.length} פעמים · השיא {clock(walkTime(best))}
      {best.start === w.start && same.length > 1 ? ' 🏆 זה השיא!' : ` (עכשיו ${clock(walkTime(w))})`}
    </Text>
  );
}

/** Popup to name a GPS walk as a saved route (or rename / delete the route it is on). */
export function NameRoutePopup({
  w,
  settings,
  onSettings,
  onClose,
}: {
  w: WalkRecord | null;
  settings: StepsSettings;
  onSettings: (s: StepsSettings) => void;
  onClose: () => void;
}) {
  const styles = useAppStyles();
  const [name, setName] = useState('');
  useEffect(() => setName(''), [w]);
  if (!w) return null;
  const save = () => {
    const n = name.trim();
    if (!n) return;
    const e = endsOf(w);
    if (!e) {
      Alert.alert('אין מסלול', 'להליכה הזאת לא נשמרו מספיק נקודות GPS.');
      return;
    }
    const r: SavedRoute = { id: String(Date.now()), name: n, a: e[0], b: e[1], m: Math.round(w.distanceM) };
    onSettings({
      ...settings,
      routes: [...(settings.routes ?? []), r],
      walkRoute: { ...(settings.walkRoute ?? {}), [String(w.start)]: r.id },
    });
    onClose();
  };
  return (
    <PopupShell
      visible
      title="🏷 שם למסלול"
      onClose={onClose}
      yellow={false}
      footer={
        <TouchableOpacity style={styles.darkBtn} onPress={save}>
          <Text style={styles.whiteBtnTextBig}>שמור</Text>
        </TouchableOpacity>
      }
    >
      <Text style={styles.itemSub}>
        {(w.distanceM / 1000).toFixed(2)} ק"מ · {durText(w.end - w.start)}. בפעם הבאה שתלך באותו מסלול (אותה התחלה, אותו סוף, מרחק
        דומה) הוא יזוהה לבד, ותראה מה השיא שלך בו.
      </Text>
      <TextInput style={[styles.input, { marginTop: 8 }]} value={name} onChangeText={setName} placeholder="למשל: סיבוב הפארק" autoFocus />
    </PopupShell>
  );
}

/** List of saved routes (long press = delete). */
export function SavedRoutes({
  walks,
  settings,
  onSettings,
}: {
  walks: WalkRecord[];
  settings: StepsSettings;
  onSettings: (s: StepsSettings) => void;
}) {
  const styles = useAppStyles();
  const routes = settings.routes ?? [];
  if (!routes.length) return null;
  const remove = (r: SavedRoute) =>
    Alert.alert(`למחוק את המסלול "${r.name}"?`, 'ההליכות עצמן לא נמחקות.', [
      { text: 'ביטול', style: 'cancel' },
      {
        text: 'מחק',
        style: 'destructive',
        onPress: () => {
          const wr = { ...(settings.walkRoute ?? {}) };
          for (const k of Object.keys(wr)) if (wr[k] === r.id) delete wr[k];
          onSettings({ ...settings, routes: routes.filter((x) => x.id !== r.id), walkRoute: wr });
        },
      },
    ]);
  return (
    <>
      <Text style={[styles.label, { marginTop: 14 }]}>🛣 המסלולים שלי (לחיצה ארוכה = מחיקה)</Text>
      <View style={styles.card}>
        {routes.map((r) => {
          const same = walks.filter((x) => x.gps && routeOf(x, settings)?.id === r.id);
          const best = same.length ? Math.min(...same.map(walkTime)) : 0;
          const last = same.length ? same[same.length - 1] : null;
          return (
            <TouchableOpacity key={r.id} onLongPress={() => remove(r)} style={{ paddingVertical: 5 }} activeOpacity={0.7}>
              <Text style={styles.grayBtnText}>
                {r.name} · {(r.m / 1000).toFixed(2)} ק"מ
              </Text>
              <Text style={styles.itemSub}>
                {same.length} פעמים{best ? ` · השיא ${clock(best)}` : ''}
                {last ? ` · אחרונה ${clock(walkTime(last))}` : ''}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </>
  );
}

// ---------------------------------------------------------------- walk-mode options (goal, intervals)

const TARGETS: { label: string; min?: number; m?: number }[] = [
  { label: 'בלי' },
  { label: "20 דק'", min: 20 },
  { label: "30 דק'", min: 30 },
  { label: "45 דק'", min: 45 },
  { label: '3 ק"מ', m: 3000 },
  { label: '5 ק"מ', m: 5000 },
];
const INTERVALS: { label: string; sec: number }[] = [
  { label: 'בלי', sec: 0 },
  { label: "30 שנ'", sec: 30 },
  { label: 'דקה', sec: 60 },
  { label: "2 דק'", sec: 120 },
  { label: "3 דק'", sec: 180 },
];

export function WalkOptions({ settings, onSettings }: { settings: StepsSettings; onSettings: (s: StepsSettings) => void }) {
  const styles = useAppStyles();
  const curT = TARGETS.findIndex((t) => (t.min ?? 0) === (settings.walkTargetMin ?? 0) && (t.m ?? 0) === (settings.walkTargetM ?? 0));
  const curI = settings.walkInterval ?? 0;
  const seg = (on: boolean) => [styles.segment, { flex: 0, paddingHorizontal: 10 }, on && styles.segmentOn];
  return (
    <>
      <Text style={[styles.label, { marginTop: 8 }]}>🎯 מטרה (קול בחצי ובסוף)</Text>
      <View style={[styles.row, { flexWrap: 'wrap' }]}>
        {TARGETS.map((t, i) => (
          <TouchableOpacity key={t.label} style={seg(i === Math.max(0, curT))} onPress={() => onSettings({ ...settings, walkTargetMin: t.min ?? 0, walkTargetM: t.m ?? 0 })}>
            <Text style={[styles.segmentText, i === Math.max(0, curT) && styles.segmentTextOn]}>{t.label}</Text>
          </TouchableOpacity>
        ))}
      </View>
      <Text style={styles.label}>⏱ אינטרוולים: מהר / לאט לסירוגין (צפצוף + קול)</Text>
      <View style={[styles.row, { flexWrap: 'wrap' }]}>
        {INTERVALS.map((t) => (
          <TouchableOpacity key={t.sec} style={seg(curI === t.sec)} onPress={() => onSettings({ ...settings, walkInterval: t.sec })}>
            <Text style={[styles.segmentText, curI === t.sec && styles.segmentTextOn]}>{t.label}</Text>
          </TouchableOpacity>
        ))}
      </View>
    </>
  );
}

// ---------------------------------------------------------------- export (CSV that opens in Excel)

export async function exportCsv(days: Days, unsure: Days | undefined, walks: WalkRecord[], settings: StepsSettings) {
  const list = Object.keys(days).sort();
  if (!list.length) {
    Alert.alert('אין נתונים', 'עדיין אין צעדים לייצא.');
    return;
  }
  const head = ['תאריך', 'צעדים', 'ק"מ', 'קלוריות', 'דקות פעילות', 'בזמן נסיעה', ...Array.from({ length: 24 }, (_, h) => `${h}:00`)];
  const rows = list.map((d) => {
    const st = daySum(days[d]);
    return [
      d,
      st,
      stepsKm(st, settings).toFixed(2),
      stepsKcal(st, settings),
      activeMinutes(days[d], walksOf(walks, d)),
      daySum(unsure?.[d]),
      ...Array.from({ length: 24 }, (_, h) => days[d][h] || 0),
    ].join(',');
  });
  const csv = '﻿' + [head.map((x) => `"${x}"`).join(','), ...rows].join('\r\n');
  const file = `${FileSystem.cacheDirectory}steps-${localDateString()}.csv`;
  try {
    await FileSystem.writeAsStringAsync(file, csv, { encoding: FileSystem.EncodingType.UTF8 });
    await Sharing.shareAsync(file, { mimeType: 'text/csv', dialogTitle: 'ייצוא צעדים לאקסל' });
  } catch {
    Alert.alert('הייצוא נכשל', 'לא הצלחתי ליצור את הקובץ.');
  }
}

function makeStyles(c: Palette) {
  return StyleSheet.create({
    scoreCircle: {
      width: 54,
      height: 54,
      borderRadius: 27,
      borderWidth: 4,
      borderColor: c.accent,
      alignItems: 'center',
      justifyContent: 'center',
      marginEnd: 10,
    },
    scoreNum: { fontSize: 20, fontWeight: '800', color: c.text },
    track: { height: 8, borderRadius: 5, backgroundColor: c.seg, overflow: 'hidden' },
    fill: { height: '100%', borderRadius: 5, backgroundColor: c.accent },
  });
}
