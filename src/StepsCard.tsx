import React, { useEffect, useMemo, useState } from 'react';
import { Alert, Linking, Modal, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { GeoAlarm, StepsSensorInfo } from '../modules/geo-alarm';
import { useAppStyles } from './appStyles';
import { localDateString } from './storage';
import {
  DEFAULT_STEPS_SETTINGS,
  StepsSettings,
  addDays,
  askStepsPermission,
  daySum,
  fmtSteps,
  goalStreak,
  loadStepsSettings,
  saveStepsSettings,
  stepsKcal,
  stepsKm,
  stepsMinutes,
  strideCm,
  useSteps,
} from './steps';
import { Palette, useTheme } from './theme';
import { useScreenFrame } from './ui';

const DAY_NAMES = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
const DAY_LETTER = ['א', 'ב', 'ג', 'ד', 'ה', 'ו', 'ש'];

function dow(ymd: string): number {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(y, m - 1, d).getDay();
}

const shortDate = (ymd: string) => `${Number(ymd.slice(8, 10))}/${Number(ymd.slice(5, 7))}`;

/** "👣 צעדים היום" card at the top of the fitness → training screen; tap opens the full screen. */
export default function StepsCard({ active }: { active: boolean }) {
  const styles = useAppStyles();
  const c = useTheme();
  const s = useMemo(() => makeStyles(c), [c]);
  const [open, setOpen] = useState(false);
  const [settings, setSettings] = useState<StepsSettings>(DEFAULT_STEPS_SETTINGS);
  useEffect(() => {
    loadStepsSettings().then(setSettings); // again on open: a restore may have changed them
  }, [open]);
  const { state, refresh } = useSteps(active && !open, 8000);

  if (!GeoAlarm.available) return null;

  const today = localDateString();
  const steps = daySum(state?.days?.[today]);
  const frac = Math.min(1, steps / Math.max(1, settings.goal));

  const enable = async () => {
    const ok = await askStepsPermission();
    if (ok) refresh();
    else
      Alert.alert('אין הרשאה', 'כדי לספור צעדים צריך לאשר "פעילות גופנית". אפשר לאשר בהגדרות של האפליקציה.', [
        { text: 'סגור', style: 'cancel' },
        { text: 'פתח הגדרות', onPress: () => Linking.openSettings() },
      ]);
  };

  let body: React.ReactNode;
  if (state && !state.sensor) {
    body = <Text style={styles.itemSub}>בטלפון הזה אין חיישן צעדים. לחץ לפרטים.</Text>;
  } else if (state && !state.permission) {
    body = <Text style={styles.itemSub}>לחץ כדי להפעיל (צריך לאשר "פעילות גופנית" פעם אחת).</Text>;
  } else {
    body = (
      <>
        <View style={[styles.row, { alignItems: 'flex-end', marginBottom: 2 }]}>
          <Text style={s.bigNum}>{fmtSteps(steps)}</Text>
          <Text style={[styles.itemSub, { marginBottom: 6 }]}>/ {fmtSteps(settings.goal)}</Text>
        </View>
        <View style={s.track}>
          <View style={[s.fill, { width: `${Math.round(frac * 100)}%` }]} />
        </View>
        <View style={[styles.row, { justifyContent: 'space-between', marginBottom: 0, marginTop: 6 }]}>
          <Text style={styles.itemSub}>≈ {stepsKm(steps, settings).toFixed(1)} ק"מ</Text>
          <Text style={styles.itemSub}>≈ {stepsKcal(steps, settings)} קל'</Text>
          <Text style={styles.itemSub}>{steps >= settings.goal ? '🎉 היעד הושג' : `${Math.round(frac * 100)}%`}</Text>
        </View>
        {state && !state.started ? <Text style={[styles.itemSub, { marginTop: 4 }]}>הספירה מתחילה מעכשיו.</Text> : null}
      </>
    );
  }

  return (
    <>
      <TouchableOpacity
        style={styles.card}
        activeOpacity={0.8}
        onPress={() => (state && state.sensor && !state.permission ? enable() : setOpen(true))}
      >
        <View style={[styles.row, { marginBottom: 4 }]}>
          <Text style={[styles.subTitle, styles.flex1, { marginBottom: 0 }]}>👣 צעדים היום</Text>
          <Text style={styles.itemSub}>לפרטים ›</Text>
        </View>
        {body}
      </TouchableOpacity>
      {open ? (
        <StepsScreen
          settings={settings}
          onSettings={(n) => {
            setSettings(n);
            saveStepsSettings(n);
          }}
          onEnable={enable}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}

function StepsScreen({
  settings,
  onSettings,
  onEnable,
  onClose,
}: {
  settings: StepsSettings;
  onSettings: (s: StepsSettings) => void;
  onEnable: () => void;
  onClose: () => void;
}) {
  const styles = useAppStyles();
  const c = useTheme();
  const s = useMemo(() => makeStyles(c), [c]);
  const frame = useScreenFrame();
  const { state } = useSteps(true, 4000);
  const today = localDateString();
  const [day, setDay] = useState(today);
  const [showSettings, setShowSettings] = useState(false);
  const [info, setInfo] = useState<StepsSensorInfo | null>(null);
  const days = state?.days ?? {};
  const hours = days[day] ?? new Array(24).fill(0);
  const steps = daySum(hours);
  const frac = Math.min(1, steps / Math.max(1, settings.goal));

  const week = Array.from({ length: 7 }, (_, i) => addDays(today, i - 6));
  const weekMax = Math.max(settings.goal, ...week.map((d) => daySum(days[d])));
  const hourMax = Math.max(50, ...hours);
  const last30 = Array.from({ length: 30 }, (_, i) => addDays(today, -i)).filter((d) => days[d]);
  const past7 = week.slice(0, 6).filter((d) => days[d]);
  const avg7 = past7.length ? Math.round(past7.reduce((a, d) => a + daySum(days[d]), 0) / past7.length) : 0;
  const best = Object.keys(days).reduce<string | null>((b, d) => (!b || daySum(days[d]) > daySum(days[b]) ? d : b), null);
  const streak = goalStreak(days, settings.goal);
  const peakHour = hours.reduce((b, v, i) => (v > hours[b] ? i : b), 0);
  const lastAt = state?.lastAt ? new Date(state.lastAt) : null;

  const num = (v: string) => Math.max(0, Math.round(Number(v.replace(/[^\d.]/g, '')) || 0));

  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <View style={[s.root, frame.root]}>
        <View style={[styles.row, { alignItems: 'center' }]}>
          <TouchableOpacity onPress={() => setShowSettings((v) => !v)} hitSlop={12}>
            <Text style={{ fontSize: 20 }}>⚙️</Text>
          </TouchableOpacity>
          <Text style={[styles.subTitle, styles.flex1, styles.centerText, { marginBottom: 0 }]}>👣 מד צעדים</Text>
          <TouchableOpacity onPress={onClose} hitSlop={12}>
            <Text style={styles.closeX}>✕</Text>
          </TouchableOpacity>
        </View>
        <ScrollView contentContainerStyle={{ paddingBottom: frame.bottomSpace }} keyboardShouldPersistTaps="handled">
          {state && !state.sensor ? (
            <View style={styles.card}>
              <Text style={styles.subTitle}>אין חיישן צעדים</Text>
              <Text style={styles.itemSub}>
                הטלפון הזה לא מדווח על חיישן צעדים. בשלב הבא אפשר להוסיף ספירה לפי חיישן התנועה, אבל היא צורכת יותר סוללה
                ופועלת רק כשמפעילים אותה. פרטי החיישנים: ⚙️ ← 🔧 בדיקת חיישנים.
              </Text>
            </View>
          ) : state && !state.permission ? (
            <TouchableOpacity style={[styles.darkBtn, { marginVertical: 10 }]} onPress={onEnable}>
              <Text style={styles.whiteBtnTextBig}>הפעל ספירת צעדים</Text>
            </TouchableOpacity>
          ) : null}

          {/* ---- the day ---- */}
          <View style={[styles.card, { alignItems: 'center', marginTop: 10 }]}>
            <Text style={styles.itemSub}>
              {day === today ? 'היום' : shortDate(day)} · יום {DAY_NAMES[dow(day)]}
            </Text>
            <Text style={s.hugeNum}>{fmtSteps(steps)}</Text>
            <Text style={styles.itemSub}>
              יעד {fmtSteps(settings.goal)}
              {steps < settings.goal ? ` · עוד ${fmtSteps(settings.goal - steps)}` : ' · 🎉 הושג'}
            </Text>
            <View style={[s.track, { alignSelf: 'stretch', marginTop: 10 }]}>
              <View style={[s.fill, { width: `${Math.round(frac * 100)}%` }]} />
            </View>
            <View style={[styles.row, { alignSelf: 'stretch', justifyContent: 'space-between', marginTop: 8, marginBottom: 0 }]}>
              <Text style={styles.itemSub}>{stepsKm(steps, settings).toFixed(1)} ק"מ</Text>
              <Text style={styles.itemSub}>{stepsKcal(steps, settings)} קל'</Text>
              <Text style={styles.itemSub}>≈ {stepsMinutes(steps)} דק' הליכה</Text>
            </View>
          </View>

          {/* ---- by hour: 0:00 on the left ---- */}
          <Text style={styles.label}>לפי שעות היום</Text>
          <View style={s.hourRow}>
            {hours.map((v, h) => (
              <View key={h} style={s.hourCol}>
                <View style={[s.hourBar, { height: Math.max(2, (v / hourMax) * 80), opacity: v ? 1 : 0.35 }]} />
              </View>
            ))}
          </View>
          <View style={[s.hourRow, { height: undefined, justifyContent: 'space-between' }]}>
            {['0:00', '6:00', '12:00', '18:00', '23:00'].map((t) => (
              <Text key={t} style={s.axis}>
                {t}
              </Text>
            ))}
          </View>
          {steps > 0 ? (
            <Text style={[styles.itemSub, { marginTop: 4 }]}>
              הכי הרבה ב-{peakHour}:00–{peakHour + 1}:00 ({fmtSteps(hours[peakHour])} צעדים)
            </Text>
          ) : null}

          {/* ---- last 7 days (tap a day to see it) ---- */}
          <Text style={[styles.label, { marginTop: 14 }]}>7 הימים האחרונים</Text>
          <View style={s.weekRow}>
            {week.map((d) => {
              const v = daySum(days[d]);
              const met = v >= settings.goal;
              return (
                <TouchableOpacity key={d} style={s.weekCol} onPress={() => setDay(d)} activeOpacity={0.7}>
                  <Text style={s.weekVal} numberOfLines={1}>
                    {v ? (v >= 1000 ? `${(v / 1000).toFixed(1)}k` : v) : ''}
                  </Text>
                  <View
                    style={[
                      s.weekBar,
                      { height: Math.max(3, (v / weekMax) * 90) },
                      !met && { opacity: 0.45 },
                      d === day && { borderWidth: 2, borderColor: c.text },
                    ]}
                  />
                  <Text style={[s.axis, d === day && { color: c.text, fontWeight: '700' }]}>{DAY_LETTER[dow(d)]}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
          <View style={[styles.row, { justifyContent: 'space-between', marginTop: 6 }]}>
            <Text style={styles.itemSub}>ממוצע 6 ימים: {fmtSteps(avg7)}</Text>
            <Text style={styles.itemSub}>{streak ? `🔥 רצף יעד: ${streak} ${streak === 1 ? 'יום' : 'ימים'}` : ''}</Text>
          </View>
          {best && daySum(days[best]) > 0 ? (
            <Text style={styles.itemSub}>
              🏆 השיא: {fmtSteps(daySum(days[best]))} ({shortDate(best)})
            </Text>
          ) : null}

          {/* ---- history ---- */}
          {last30.length > 1 ? (
            <>
              <Text style={[styles.label, { marginTop: 14 }]}>30 הימים האחרונים</Text>
              <View style={styles.card}>
                {last30.map((d) => {
                  const v = daySum(days[d]);
                  return (
                    <TouchableOpacity key={d} style={s.histRow} onPress={() => setDay(d)}>
                      <Text style={[styles.itemSub, { width: 78 }]}>
                        {DAY_LETTER[dow(d)]}' {shortDate(d)}
                      </Text>
                      <View style={[s.track, styles.flex1, { height: 8 }]}>
                        <View style={[s.fill, { width: `${Math.min(100, Math.round((v / Math.max(1, settings.goal)) * 100))}%` }]} />
                      </View>
                      <Text style={[styles.itemSub, { width: 60, textAlign: 'left' }]}>
                        {fmtSteps(v)}
                        {v >= settings.goal ? ' ✓' : ''}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </>
          ) : null}

          {/* ---- settings ---- */}
          {showSettings ? (
            <View style={[styles.card, { marginTop: 14 }]}>
              <Text style={styles.subTitle}>⚙️ הגדרות מד צעדים</Text>
              <Text style={styles.label}>יעד יומי (צעדים)</Text>
              <View style={[styles.row, { flexWrap: 'wrap' }]}>
                {[5000, 6000, 8000, 10000, 12000].map((g) => (
                  <TouchableOpacity
                    key={g}
                    style={[styles.segment, { flex: 0, paddingHorizontal: 12 }, settings.goal === g && styles.segmentOn]}
                    onPress={() => onSettings({ ...settings, goal: g })}
                  >
                    <Text style={[styles.segmentText, settings.goal === g && styles.segmentTextOn]}>{fmtSteps(g)}</Text>
                  </TouchableOpacity>
                ))}
              </View>
              <NumField label="יעד משלי" value={settings.goal} onChange={(v) => v >= 100 && onSettings({ ...settings, goal: v })} />
              <NumField label='גובה (ס"מ)' value={settings.heightCm} onChange={(v) => onSettings({ ...settings, heightCm: v })} parse={num} />
              <NumField
                label={`אורך צעד (ס"מ) – ריק = לפי הגובה (עכשיו ${strideCm(settings)})`}
                value={settings.strideCm}
                onChange={(v) => onSettings({ ...settings, strideCm: v })}
                parse={num}
              />
              <NumField label='משקל (ק"ג) – לחישוב קלוריות' value={settings.weightKg} onChange={(v) => onSettings({ ...settings, weightKg: v })} parse={num} />
              <Text style={[styles.itemSub, { marginTop: 4 }]}>
                💡 לאורך צעד מדויק: לך 10 צעדים רגילים, מדוד את המרחק בס"מ וחלק ב-10.
              </Text>

              <Text style={[styles.label, { marginTop: 14 }]}>ב-HONOR: שהספירה תמשיך ברקע</Text>
              <Text style={styles.itemSub}>
                החיישן סופר גם כשהאפליקציה סגורה. כדי שהצעדים יישמרו לפי שעות, כדאי לאשר לאפליקציה לפעול ברקע: הגדרות ←
                סוללה ← ניהול הפעלת אפליקציות ← "יומן ושולחן עבודה" ← ידני, ולהדליק את שלושת המתגים.
              </Text>
              <TouchableOpacity style={[styles.grayBtn, { marginTop: 8 }]} onPress={() => GeoAlarm.openAutoStartSettings() || Linking.openSettings()}>
                <Text style={[styles.grayBtnText, styles.centerText]}>פתח את ההגדרה</Text>
              </TouchableOpacity>

              <TouchableOpacity style={[styles.grayBtn, { marginTop: 8 }]} onPress={() => setInfo(GeoAlarm.stepsSensorInfo())}>
                <Text style={[styles.grayBtnText, styles.centerText]}>🔧 בדיקת חיישנים</Text>
              </TouchableOpacity>
              {info ? (
                <View style={{ marginTop: 8 }}>
                  <Text style={styles.itemSub}>
                    {info.model} · Android {info.android}
                  </Text>
                  {info.sensors.map((x) => (
                    <Text key={x.type} style={styles.itemSub}>
                      {x.present ? '✓' : '✗'} {SENSOR_NAMES[x.type] ?? x.type}
                      {x.present && x.name ? ` – ${x.name}${x.wakeUp ? ' (wake-up)' : ''}` : ''}
                    </Text>
                  ))}
                  <Text style={styles.itemSub}>
                    קריאה אחרונה: {lastAt ? `${lastAt.toLocaleDateString('he-IL')} ${lastAt.toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' })}` : 'עדיין לא'}
                  </Text>
                  <Text style={styles.itemSub}>הרשאת פעילות גופנית: {state?.permission ? '✓ יש' : '✗ אין'}</Text>
                </View>
              ) : null}
            </View>
          ) : null}

          <Text style={[styles.itemSub, { marginTop: 14 }]}>
            הצעדים נספרים בחיישן של הטלפון, גם כשהאפליקציה סגורה, ונשמרים כאן לפי שעות. אחרי כיבוי והדלקה של הטלפון עלולים ללכת
            לאיבוד צעדים מהרבע שעה האחרונה לפני הכיבוי. ק"מ, קלוריות ודקות הם הערכה.
          </Text>
        </ScrollView>
      </View>
    </Modal>
  );
}

const SENSOR_NAMES: Record<string, string> = {
  step_counter: 'חיישן ספירת צעדים',
  step_detector: 'חיישן זיהוי צעד',
  accelerometer: 'חיישן תאוצה',
  gyroscope: 'ג׳ירוסקופ',
  significant_motion: 'זיהוי תנועה',
  pressure: 'ברומטר (מדרגות)',
};

function NumField({
  label,
  value,
  onChange,
  parse,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  parse?: (v: string) => number;
}) {
  const styles = useAppStyles();
  const [text, setText] = useState(value ? String(value) : '');
  return (
    <>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        style={styles.input}
        keyboardType="number-pad"
        value={text}
        onChangeText={setText}
        onEndEditing={() => onChange(parse ? parse(text) : Math.round(Number(text) || 0))}
        placeholder="—"
      />
    </>
  );
}

function makeStyles(c: Palette) {
  return StyleSheet.create({
    root: { flex: 1, backgroundColor: c.bg, padding: 16 },
    bigNum: { fontSize: 32, fontWeight: '800', color: c.text },
    hugeNum: { fontSize: 44, fontWeight: '800', color: c.text, marginVertical: 2 },
    track: { height: 10, borderRadius: 6, backgroundColor: c.seg, overflow: 'hidden' },
    fill: { height: '100%', borderRadius: 6, backgroundColor: c.accent },
    // the app is right-to-left: row-reverse puts 0:00 on the left, like a clock read left to right
    hourRow: { flexDirection: 'row-reverse', alignItems: 'flex-end', height: 86, gap: 2 },
    hourCol: { flex: 1, alignItems: 'center', justifyContent: 'flex-end' },
    hourBar: { width: '100%', borderRadius: 2, backgroundColor: c.accent },
    axis: { fontSize: 11, color: c.muted },
    weekRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
    weekCol: { flex: 1, alignItems: 'center', justifyContent: 'flex-end' },
    weekBar: { width: '100%', borderRadius: 4, backgroundColor: c.accent, marginVertical: 3 },
    weekVal: { fontSize: 10.5, color: c.muted },
    histRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 5 },
  });
}
