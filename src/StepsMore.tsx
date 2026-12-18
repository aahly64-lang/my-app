import React, { useMemo, useState } from 'react';
import { Alert, Linking, Share, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { PaneModal as Modal } from './perf';
import MapView, { Marker, Polyline, PROVIDER_GOOGLE } from 'react-native-maps';
import { GeoAlarm, WalkRecord } from '../modules/geo-alarm';
import { useAppStyles } from './appStyles';
import { localDateString } from './storage';
import { StepsSettings, addDays, daySum, durText, fmtSteps, goalFor, stepsKcal, stepsKm, strideCm } from './steps';
import { Palette, useTheme } from './theme';
import { isHex, mix } from './colorUtil';
import { useScreenFrame } from './ui';

/**
 * Step counter, more parts of the screen (1.41.0): monthly calendar, weekly challenge, heat map,
 * insights, records & badges, suggested goal, 100-step calibration, route map, sharing.
 */

type Days = Record<string, number[]>;
const DAY_LETTER = ['א', 'ב', 'ג', 'ד', 'ה', 'ו', 'ש'];
const DAY_NAMES = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
const MONTHS = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'];

const dateOf = (ymd: string) => {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(y, m - 1, d);
};
const pct = (a: number, b: number) => (b ? Math.round(((a - b) / b) * 100) : 0);
const signed = (n: number) => (n > 0 ? `+${n}%` : `${n}%`);

function useS() {
  const c = useTheme();
  return { c, s: useMemo(() => makeStyles(c), [c]) };
}

// ---------------------------------------------------------------- weekly challenge (Sunday–Saturday)

export function WeeklyChallenge({ days, settings, goalOf }: { days: Days; settings: StepsSettings; goalOf: (d: string) => number }) {
  const styles = useAppStyles();
  const { s } = useS();
  const today = localDateString();
  const start = addDays(today, -dateOf(today).getDay());
  const week = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  const target = settings.weeklyTarget && settings.weeklyTarget >= 1000 ? settings.weeklyTarget : week.reduce((a, d) => a + goalOf(d), 0);
  const done = week.reduce((a, d) => a + daySum(days[d]), 0);
  const left = Math.max(0, target - done);
  const daysLeft = 7 - dateOf(today).getDay(); // including today
  return (
    <View style={styles.card}>
      <Text style={styles.subTitle}>🏁 אתגר השבוע</Text>
      <View style={[styles.row, { alignItems: 'flex-end', marginBottom: 4 }]}>
        <Text style={s.mid}>{fmtSteps(done)}</Text>
        <Text style={styles.itemSub}>/ {fmtSteps(target)}</Text>
      </View>
      <View style={s.track}>
        <View style={[s.fill, { width: `${Math.min(100, Math.round((done / Math.max(1, target)) * 100))}%` }]} />
      </View>
      <Text style={[styles.itemSub, { marginTop: 6 }]}>
        {left === 0 ? '🎉 עמדת באתגר השבוע!' : `עוד ${fmtSteps(left)} ב-${daysLeft} ${daysLeft === 1 ? 'יום' : 'ימים'} (≈ ${fmtSteps(Math.ceil(left / daysLeft))} ליום)`}
      </Text>
    </View>
  );
}

// ---------------------------------------------------------------- monthly calendar

export function MonthCalendar({ days, goalOf, onPick, selected }: { days: Days; goalOf: (d: string) => number; onPick: (d: string) => void; selected: string }) {
  const styles = useAppStyles();
  const { c, s } = useS();
  const today = localDateString();
  const [offset, setOffset] = useState(0); // months back
  const now = new Date();
  const first = new Date(now.getFullYear(), now.getMonth() - offset, 1);
  const y = first.getFullYear();
  const m = first.getMonth();
  const count = new Date(y, m + 1, 0).getDate();
  const ymd = (d: number) => localDateString(new Date(y, m, d));
  const cells: (string | null)[] = [...Array(first.getDay()).fill(null), ...Array.from({ length: count }, (_, i) => ymd(i + 1))];
  while (cells.length % 7) cells.push(null);
  const weeks = Array.from({ length: cells.length / 7 }, (_, i) => cells.slice(i * 7, i * 7 + 7));

  const stat = (yy: number, mm: number, upTo: number) => {
    let total = 0, n = 0, met = 0;
    for (let d = 1; d <= upTo; d++) {
      const k = localDateString(new Date(yy, mm, d));
      if (k > today) break;
      const v = daySum(days[k]);
      if (days[k]) n++;
      total += v;
      if (v >= goalOf(k) && v > 0) met++;
    }
    return { total, avg: n ? Math.round(total / n) : 0, met };
  };
  const isCurrent = offset === 0;
  const upTo = isCurrent ? now.getDate() : count;
  const cur = stat(y, m, upTo);
  const prevCount = new Date(y, m, 0).getDate();
  const prev = stat(m === 0 ? y - 1 : y, m === 0 ? 11 : m - 1, isCurrent ? Math.min(upTo, prevCount) : prevCount);

  return (
    <View style={styles.card}>
      <View style={[styles.row, { alignItems: 'center' }]}>
        <TouchableOpacity onPress={() => setOffset(offset + 1)} hitSlop={10}>
          <Text style={s.nav}>›</Text>
        </TouchableOpacity>
        <Text style={[styles.subTitle, styles.flex1, styles.centerText, { marginBottom: 0 }]}>
          📅 {MONTHS[m]} {y}
        </Text>
        <TouchableOpacity onPress={() => offset > 0 && setOffset(offset - 1)} hitSlop={10} disabled={offset === 0}>
          <Text style={[s.nav, offset === 0 && { opacity: 0.25 }]}>‹</Text>
        </TouchableOpacity>
      </View>
      <View style={s.calRow}>
        {DAY_LETTER.map((l) => (
          <Text key={l} style={[s.calHead]}>
            {l}
          </Text>
        ))}
      </View>
      {weeks.map((w, i) => (
        <View key={i} style={s.calRow}>
          {w.map((d, j) => {
            if (!d) return <View key={j} style={s.calCell} />;
            const v = daySum(days[d]);
            const ratio = v / Math.max(1, goalOf(d));
            const future = d > today;
            return (
              <TouchableOpacity
                key={j}
                style={[
                  s.calCell,
                  !future && v > 0 && { backgroundColor: tint(c, ratio >= 1 ? 1 : ratio >= 0.5 ? 0.5 : 0.22) },
                  d === selected && { borderWidth: 2, borderColor: c.text },
                ]}
                disabled={future}
                onPress={() => onPick(d)}
              >
                <Text style={[s.calNum, !future && ratio >= 1 && { color: c.onAccent, fontWeight: '700' }, future && { color: c.muted }]}>
                  {Number(d.slice(8))}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      ))}
      <Text style={[styles.itemSub, { marginTop: 8 }]}>
        סה"כ {fmtSteps(cur.total)} · ממוצע {fmtSteps(cur.avg)} ליום · {cur.met} ימים ביעד
      </Text>
      {prev.total > 0 ? (
        <Text style={styles.itemSub}>
          לעומת {MONTHS[m === 0 ? 11 : m - 1]}
          {isCurrent ? ` (באותם ${upTo} ימים)` : ''}: {signed(pct(cur.total, prev.total))} ({fmtSteps(prev.total)})
        </Text>
      ) : null}
    </View>
  );
}

// ---------------------------------------------------------------- heat map (weekday × hour, last 8 weeks)

export function HeatMap({ days }: { days: Days }) {
  const styles = useAppStyles();
  const { c, s } = useS();
  const today = localDateString();
  const grid = useMemo(() => {
    const sum = Array.from({ length: 7 }, () => new Array(24).fill(0));
    const n = new Array(7).fill(0);
    for (let i = 1; i <= 56; i++) {
      const d = addDays(today, -i);
      const h = days[d];
      if (!h) continue;
      const wd = dateOf(d).getDay();
      n[wd]++;
      h.forEach((v, k) => (sum[wd][k] += v || 0));
    }
    return sum.map((row, wd) => row.map((v) => (n[wd] ? v / n[wd] : 0)));
  }, [days, today]);
  const max = Math.max(1, ...grid.flat());
  if (max <= 1) return null;
  let best = { wd: 0, h: 0, v: 0 };
  grid.forEach((row, wd) => row.forEach((v, h) => v > best.v && (best = { wd, h, v })));
  return (
    <View style={styles.card}>
      <Text style={styles.subTitle}>🔥 מתי אתה הכי פעיל</Text>
      {grid.map((row, wd) => (
        <View key={wd} style={[styles.row, { marginBottom: 2, gap: 4 }]}>
          <Text style={[s.axis, { width: 12 }]}>{DAY_LETTER[wd]}</Text>
          {/* 0:00 on the left */}
          <View style={[s.heatRow]}>
            {row.map((v, h) => (
              <View key={h} style={[s.heatCell, { backgroundColor: c.accent, opacity: v ? 0.12 + 0.88 * (v / max) : 0.05 }]} />
            ))}
          </View>
        </View>
      ))}
      <View style={[s.heatRow, { marginStart: 16, justifyContent: 'space-between' }]}>
        {['0', '6', '12', '18', '23'].map((t) => (
          <Text key={t} style={s.axis}>
            {t}
          </Text>
        ))}
      </View>
      <Text style={[styles.itemSub, { marginTop: 6 }]}>
        הכי פעיל: יום {DAY_NAMES[best.wd]} בין {best.h}:00 ל-{best.h + 1}:00 (8 השבועות האחרונים)
      </Text>
    </View>
  );
}

// ---------------------------------------------------------------- insights

export function Insights({
  days,
  goalOf,
  isTraining,
  settings,
}: {
  days: Days;
  goalOf: (d: string) => number;
  isTraining: (d: string) => boolean;
  settings: StepsSettings;
}) {
  const styles = useAppStyles();
  const today = localDateString();
  const lines: string[] = [];
  const hour = new Date().getHours();
  const todayHours = days[today] ?? [];
  const soFar = todayHours.slice(0, hour + 1).reduce((a, b) => a + (b || 0), 0);
  // today vs the usual by this hour (last 14 days)
  const past = Array.from({ length: 14 }, (_, i) => addDays(today, -1 - i)).filter((d) => days[d]);
  if (past.length >= 3 && hour >= 9) {
    const usual = past.reduce((a, d) => a + days[d].slice(0, hour + 1).reduce((x, y) => x + (y || 0), 0), 0) / past.length;
    if (usual > 300) {
      const p = pct(soFar, usual);
      lines.push(
        Math.abs(p) < 8
          ? 'היום אתה בדיוק בקצב הרגיל שלך לשעה הזאת.'
          : `היום הלכת עד עכשיו ${Math.abs(p)}% ${p > 0 ? 'יותר' : 'פחות'} מהרגיל לשעה הזאת.`
      );
    }
  }
  const left = goalOf(today) - daySum(days[today]);
  if (left > 0 && left < 6000) lines.push(`ליעד של היום: עוד ${fmtSteps(left)} צעדים ≈ ${Math.max(1, Math.round(left / 100))} דקות הליכה.`);
  // this week vs last week, same days
  const wd = dateOf(today).getDay();
  const thisW = Array.from({ length: wd + 1 }, (_, i) => daySum(days[addDays(today, -i)])).reduce((a, b) => a + b, 0);
  const lastW = Array.from({ length: wd + 1 }, (_, i) => daySum(days[addDays(today, -7 - i)])).reduce((a, b) => a + b, 0);
  if (lastW > 2000 && wd >= 1) lines.push(`השבוע עד עכשיו: ${signed(pct(thisW, lastW))} לעומת אותם ימים בשבוע שעבר.`);
  // training vs rest days (60 days)
  const sixty = Array.from({ length: 60 }, (_, i) => addDays(today, -1 - i)).filter((d) => days[d]);
  const tr = sixty.filter(isTraining);
  const rs = sixty.filter((d) => !isTraining(d));
  if (tr.length >= 3 && rs.length >= 3) {
    const a = Math.round(tr.reduce((x, d) => x + daySum(days[d]), 0) / tr.length);
    const b = Math.round(rs.reduce((x, d) => x + daySum(days[d]), 0) / rs.length);
    lines.push(`בימי אימון אתה הולך בממוצע ${fmtSteps(a)}, ובימים בלי אימון ${fmtSteps(b)}.`);
  }
  // best weekday (8 weeks)
  const byWd = Array.from({ length: 7 }, () => [] as number[]);
  for (let i = 1; i <= 56; i++) {
    const d = addDays(today, -i);
    if (days[d]) byWd[dateOf(d).getDay()].push(daySum(days[d]));
  }
  const avgs = byWd.map((l) => (l.length >= 2 ? l.reduce((a, b) => a + b, 0) / l.length : -1));
  const bestWd = avgs.indexOf(Math.max(...avgs));
  const worstWd = avgs.indexOf(Math.min(...avgs.map((v) => (v < 0 ? Infinity : v))));
  if (avgs.filter((v) => v >= 0).length >= 5 && bestWd !== worstWd)
    lines.push(`היום הכי פעיל שלך: ${DAY_NAMES[bestWd]}. הכי שקט: ${DAY_NAMES[worstWd]}.`);
  if (!lines.length) return null;
  return (
    <View style={styles.card}>
      <Text style={styles.subTitle}>💡 תובנות</Text>
      {lines.map((l) => (
        <Text key={l} style={[styles.grayBtnText, { fontWeight: '400', marginBottom: 4 }]}>
          • {l}
        </Text>
      ))}
      {settings.factor && settings.factor !== 1 ? <Text style={styles.itemSub}>📏 הספירה מתוקנת לפי הכיול (×{settings.factor.toFixed(2)}).</Text> : null}
    </View>
  );
}

// ---------------------------------------------------------------- records & badges

export function Badges({ days, settings, goalOf, walks }: { days: Days; settings: StepsSettings; goalOf: (d: string) => number; walks: WalkRecord[] }) {
  const styles = useAppStyles();
  const { c, s } = useS();
  const keys = Object.keys(days).sort();
  const totals = keys.map((d) => daySum(days[d]));
  const best = Math.max(0, ...totals);
  const bestDay = keys[totals.indexOf(best)];
  const totalSteps = totals.reduce((a, b) => a + b, 0);
  const totalKm = stepsKm(totalSteps, settings);
  // best Sunday–Saturday week
  const weeks = new Map<string, number>();
  keys.forEach((d, i) => {
    const w = addDays(d, -dateOf(d).getDay());
    weeks.set(w, (weeks.get(w) ?? 0) + totals[i]);
  });
  let bestWeek = 0;
  let bestWeekStart = '';
  weeks.forEach((v, k) => v > bestWeek && ((bestWeek = v), (bestWeekStart = k)));
  // longest run of goal days
  let run = 0, longest = 0, prev = '';
  for (const d of keys) {
    const ok = daySum(days[d]) >= goalOf(d);
    run = ok ? (prev && addDays(prev, 1) === d ? run + 1 : 1) : 0;
    prev = ok ? d : '';
    longest = Math.max(longest, run);
  }
  const longestWalk = walks.reduce((m, w) => Math.max(m, w.distanceM), 0);
  const badges: { icon: string; name: string; got: boolean; hint?: string }[] = [
    { icon: '👟', name: '10,000 ביום', got: best >= 10000 },
    { icon: '🥈', name: '15,000 ביום', got: best >= 15000 },
    { icon: '🥇', name: '20,000 ביום', got: best >= 20000 },
    { icon: '📅', name: 'שבוע שלם ביעד', got: longest >= 7, hint: `${longest}/7` },
    { icon: '🔥', name: '30 ימים ביעד ברצף', got: longest >= 30, hint: `${longest}/30` },
    ...[50, 100, 250, 500, 1000].map((k) => ({ icon: '🛣', name: `${k} ק"מ מצטבר`, got: totalKm >= k, hint: `${Math.floor(totalKm)}/${k}` })),
    { icon: '🚶', name: 'הליכה של 5 ק"מ', got: longestWalk >= 5000 },
    { icon: '🏃', name: 'הליכה/ריצה של 10 ק"מ', got: longestWalk >= 10000 },
  ];
  // earned ones + the next one of each kind not yet earned
  const shown = badges.filter((b, i) => b.got || !badges.slice(0, i).some((x) => !x.got && x.icon === b.icon));
  return (
    <View style={styles.card}>
      <Text style={styles.subTitle}>🏆 שיאים ותגים</Text>
      {best > 0 ? <Text style={styles.itemSub}>היום הכי טוב: {fmtSteps(best)} ({bestDay ? `${Number(bestDay.slice(8))}/${Number(bestDay.slice(5, 7))}` : ''})</Text> : null}
      {bestWeek > 0 ? (
        <Text style={styles.itemSub}>
          השבוע הכי טוב: {fmtSteps(bestWeek)} (מ-{Number(bestWeekStart.slice(8))}/{Number(bestWeekStart.slice(5, 7))})
        </Text>
      ) : null}
      <Text style={styles.itemSub}>
        מצטבר: {fmtSteps(totalSteps)} צעדים ≈ {Math.round(totalKm)} ק"מ · רצף ארוך ביותר: {longest} ימים
      </Text>
      <View style={[styles.row, { flexWrap: 'wrap', marginTop: 8 }]}>
        {shown.map((b) => (
          <View key={b.name} style={[s.badge, { borderColor: b.got ? c.accent : c.border, opacity: b.got ? 1 : 0.5 }]}>
            <Text style={{ fontSize: 15 }}>{b.icon}</Text>
            <Text style={[styles.itemSub, { color: c.text }]}>
              {b.name}
              {!b.got && b.hint ? ` (${b.hint})` : ''}
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}

// ---------------------------------------------------------------- suggested goal

export function SuggestedGoal({ days, settings, onSet }: { days: Days; settings: StepsSettings; onSet: (g: number) => void }) {
  const styles = useAppStyles();
  const today = localDateString();
  const past = Array.from({ length: 14 }, (_, i) => addDays(today, -1 - i)).filter((d) => days[d]);
  if (past.length < 5) return <Text style={styles.itemSub}>💡 יעד מוצע יופיע אחרי 5 ימים של ספירה.</Text>;
  const avg = past.reduce((a, d) => a + daySum(days[d]), 0) / past.length;
  const sugg = Math.max(3000, Math.ceil((avg * 1.1) / 500) * 500);
  if (Math.abs(sugg - settings.goal) < 500) return <Text style={styles.itemSub}>💡 היעד שלך מתאים לממוצע שלך ({fmtSteps(Math.round(avg))}).</Text>;
  return (
    <View style={[styles.row, { marginTop: 4 }]}>
      <Text style={[styles.itemSub, styles.flex1]}>
        💡 יעד מוצע: {fmtSteps(sugg)} (הממוצע שלך ב-14 ימים: {fmtSteps(Math.round(avg))}, ועוד 10%)
      </Text>
      <TouchableOpacity style={[styles.grayBtn, { minHeight: 34, paddingVertical: 6 }]} onPress={() => onSet(sugg)}>
        <Text style={styles.grayBtnText}>קבע</Text>
      </TouchableOpacity>
    </View>
  );
}

// ---------------------------------------------------------------- 100-step calibration

export function Calibration({ settings, onSettings, big }: { settings: StepsSettings; onSettings: (s: StepsSettings) => void; big?: boolean }) {
  const styles = useAppStyles();
  const [phase, setPhase] = useState<'idle' | 'walking' | 'done'>('idle');
  const [open, setOpen] = useState(!big); // big: one large button first (settings screen, 1.43.1)
  const [base, setBase] = useState(0);
  const [counted, setCounted] = useState(0);
  const start = async () => {
    const st = await GeoAlarm.stepsSample();
    if (!st || st.raw === undefined || st.raw < 0) {
      Alert.alert('אי אפשר לכייל', 'חיישן הצעדים לא נותן קריאה כרגע. בדוק שההרשאה מאושרת ונסה שוב.');
      return;
    }
    setBase(st.raw);
    setPhase('walking');
  };
  const finish = async () => {
    // some chips report a few seconds late: read twice
    await GeoAlarm.stepsSample();
    await new Promise((r) => setTimeout(r, 1500));
    const st = await GeoAlarm.stepsSample();
    const n = Math.round((st?.raw ?? base) - base);
    if (n < 30) {
      Alert.alert('נספרו מעט מדי', `הטלפון ספר רק ${n} צעדים. חכה כמה שניות ונסה "סיימתי" שוב, או התחל מחדש.`);
      return;
    }
    setCounted(n);
    setPhase('done');
  };
  const f = counted ? 100 / counted : 1;
  if (big && !open)
    return (
      <TouchableOpacity style={[styles.darkBtn, { marginVertical: 8 }]} onPress={() => setOpen(true)}>
        <Text style={styles.whiteBtnTextBig}>📏 כיול 100 צעדים</Text>
      </TouchableOpacity>
    );
  return (
    <View style={big ? [styles.card, { marginTop: 8 }] : undefined}>
      <Text style={[styles.label, { marginTop: big ? 0 : 14 }]}>📏 כיול 100 צעדים</Text>
      {phase === 'idle' ? (
        <>
          <Text style={styles.itemSub}>
            בודק אם הטלפון סופר נכון. לוחצים "התחל", הולכים 100 צעדים וסופרים בראש, ולוחצים "סיימתי".
            {settings.factor && settings.factor !== 1 ? ` עכשיו פעיל תיקון ×${settings.factor.toFixed(2)}.` : ''}
          </Text>
          <View style={[styles.row, { marginTop: 6 }]}>
            <TouchableOpacity style={[styles.grayBtn, styles.flex1]} onPress={start}>
              <Text style={[styles.grayBtnText, styles.centerText]}>▶️ התחל</Text>
            </TouchableOpacity>
            {settings.factor && settings.factor !== 1 ? (
              <TouchableOpacity style={[styles.grayBtn, styles.flex1]} onPress={() => onSettings({ ...settings, factor: 1 })}>
                <Text style={[styles.grayBtnText, styles.centerText]}>בטל את התיקון</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        </>
      ) : phase === 'walking' ? (
        <>
          <Text style={styles.itemSub}>לך עכשיו 100 צעדים רגילים וספור אותם. בסוף לחץ "סיימתי".</Text>
          <View style={[styles.row, { marginTop: 6 }]}>
            <TouchableOpacity style={[styles.darkBtn, styles.flex1]} onPress={finish}>
              <Text style={styles.whiteBtnText}>✓ סיימתי 100 צעדים</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.grayBtn]} onPress={() => setPhase('idle')}>
              <Text style={styles.grayBtnText}>ביטול</Text>
            </TouchableOpacity>
          </View>
        </>
      ) : (
        <>
          <Text style={styles.grayBtnText}>
            הטלפון ספר {counted} מתוך 100 ({Math.round((counted / 100) * 100)}%).
          </Text>
          {Math.abs(counted - 100) <= 4 ? (
            <Text style={styles.itemSub}>✓ מדויק – אין צורך בתיקון.</Text>
          ) : f < 0.7 || f > 1.3 ? (
            <Text style={styles.itemSub}>ההפרש גדול מדי לתיקון אוטומטי. כדאי לנסות שוב, עם הטלפון בכיס.</Text>
          ) : (
            <TouchableOpacity style={[styles.darkBtn, { marginTop: 6 }]} onPress={() => (onSettings({ ...settings, factor: Math.round(f * 100) / 100 }), setPhase('idle'))}>
              <Text style={styles.whiteBtnText}>החל תיקון ×{f.toFixed(2)} מעכשיו</Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity style={[styles.grayBtn, { marginTop: 6 }]} onPress={() => setPhase('idle')}>
            <Text style={[styles.grayBtnText, styles.centerText]}>סגור</Text>
          </TouchableOpacity>
        </>
      )}
    </View>
  );
}

// ---------------------------------------------------------------- route map

export function RouteMap({
  track,
  title,
  onClose,
  many,
}: {
  track: [number, number][];
  title: string;
  onClose: () => void;
  many?: [number, number][][]; // 🗺 all routes on one map (1.51.0)
}) {
  const styles = useAppStyles();
  const { c } = useS();
  const frame = useScreenFrame();
  const lines = (many ?? [track]).map((t) => t.map(([latitude, longitude]) => ({ latitude, longitude }))).filter((l) => l.length >= 2);
  const all = lines.flat();
  const pts = lines[0] ?? [];
  const lats = all.map((p) => p.latitude);
  const lons = all.map((p) => p.longitude);
  const region = all.length
    ? {
        latitude: (Math.min(...lats) + Math.max(...lats)) / 2,
        longitude: (Math.min(...lons) + Math.max(...lons)) / 2,
        latitudeDelta: Math.max(0.004, (Math.max(...lats) - Math.min(...lats)) * 1.5),
        longitudeDelta: Math.max(0.004, (Math.max(...lons) - Math.min(...lons)) * 1.5),
      }
    : { latitude: 31.95, longitude: 34.8, latitudeDelta: 0.5, longitudeDelta: 0.5 };
  // ⛰ height along the route, when the points carry it (walks from 1.51.0)
  const heights = many ? [] : (track as unknown as number[][]).map((p) => p[2]).filter((h): h is number => typeof h === 'number');
  const hMin = heights.length ? Math.min(...heights) : 0;
  const hMax = heights.length ? Math.max(...heights) : 0;
  const shown = heights.length > 60 ? heights.filter((_, i) => i % Math.ceil(heights.length / 60) === 0) : heights;
  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <View style={[{ flex: 1, backgroundColor: c.bg }, frame.root]}>
        <View style={[styles.row, { padding: 12, marginBottom: 0 }]}>
          <Text style={[styles.subTitle, styles.flex1, { marginBottom: 0 }]}>📍 {title}</Text>
          <TouchableOpacity onPress={onClose} hitSlop={12}>
            <Text style={styles.closeX}>✕</Text>
          </TouchableOpacity>
        </View>
        {!lines.length ? (
          <Text style={[styles.emptyText, { padding: 16 }]}>אין מסלול להצגה (ה-GPS עוד לא מצא מיקום מדויק).</Text>
        ) : (
          <MapView style={{ flex: 1 }} provider={PROVIDER_GOOGLE} initialRegion={region}>
            {lines.map((l, i) => (
              <Polyline key={i} coordinates={l} strokeWidth={many ? 4 : 5} strokeColor={many ? mix(c.accent, c.text, (i % 4) * 0.15) : c.accent} />
            ))}
            {!many ? <Marker coordinate={pts[0]} pinColor="green" title="התחלה" /> : null}
            {!many ? <Marker coordinate={pts[pts.length - 1]} pinColor="red" title="סוף" /> : null}
          </MapView>
        )}
        {shown.length >= 5 && hMax - hMin >= 3 ? (
          <View style={{ padding: 12 }}>
            <Text style={styles.itemSub}>
              ⛰ גובה לאורך המסלול: {Math.round(hMin)}–{Math.round(hMax)} מ' (לפי GPS, בקירוב)
            </Text>
            <View style={{ flexDirection: 'row-reverse', alignItems: 'flex-end', height: 60, gap: 1, marginTop: 4 }}>
              {shown.map((h, i) => (
                <View key={i} style={{ flex: 1, height: Math.max(2, ((h - hMin) / (hMax - hMin)) * 56), backgroundColor: c.accent, borderRadius: 1 }} />
              ))}
            </View>
          </View>
        ) : null}
        {many ? <Text style={[styles.itemSub, { padding: 12 }]}>{lines.length} הליכות עם מסלול</Text> : null}
      </View>
    </Modal>
  );
}

// ---------------------------------------------------------------- share a day

export async function shareDay(day: string, steps: number, goal: number, settings: StepsSettings, walks: WalkRecord[], floors?: number) {
  const d = dateOf(day);
  const lines = [
    `👣 הצעדים שלי – יום ${DAY_NAMES[d.getDay()]} ${d.getDate()}/${d.getMonth() + 1}`,
    `${fmtSteps(steps)} צעדים${steps >= goal ? ' ✓ היעד הושג' : ` (${Math.round((steps / Math.max(1, goal)) * 100)}% מהיעד ${fmtSteps(goal)})`}`,
    `≈ ${stepsKm(steps, settings).toFixed(1)} ק"מ · ${stepsKcal(steps, settings)} קלוריות`,
  ];
  for (const w of walks)
    lines.push(`${w.run ? '🏃' : '🚶'} ${durText(w.end - w.start)} · ${(w.distanceM / 1000).toFixed(2)} ק"מ · ${fmtSteps(w.steps)} צעדים`);
  if (floors && floors > 0) lines.push(`🏢 ${floors} קומות`);
  const text = lines.join('\n');
  try {
    await Linking.openURL(`whatsapp://send?text=${encodeURIComponent(text)}`);
  } catch {
    await Share.share({ message: text }).catch(() => {});
  }
}

export { strideCm };

/** The accent mixed into the card color (instead of transparency, so the day's number stays readable). */
function tint(c: Palette, t: number): string {
  return isHex(c.accent) && isHex(c.card) ? mix(c.card, c.accent, t) : c.accent;
}

function makeStyles(c: Palette) {
  return StyleSheet.create({
    mid: { fontSize: 26, fontWeight: '800', color: c.text },
    track: { height: 10, borderRadius: 6, backgroundColor: c.seg, overflow: 'hidden' },
    fill: { height: '100%', borderRadius: 6, backgroundColor: c.accent },
    nav: { fontSize: 26, color: c.text, paddingHorizontal: 10 },
    calRow: { flexDirection: 'row', gap: 4, marginBottom: 4 },
    calHead: { flex: 1, textAlign: 'center', fontSize: 11, color: c.muted },
    calCell: { flex: 1, aspectRatio: 1, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
    calNum: { fontSize: 12, color: c.text },
    heatRow: { flex: 1, flexDirection: 'row-reverse', gap: 1 },
    heatCell: { flex: 1, height: 12, borderRadius: 2 },
    axis: { fontSize: 10.5, color: c.muted },
    badge: { flexDirection: 'row', alignItems: 'center', gap: 4, borderWidth: 1, borderRadius: 999, paddingHorizontal: 9, paddingVertical: 4 },
  });
}
