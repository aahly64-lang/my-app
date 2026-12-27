import React, { useEffect, useMemo, useState } from 'react';
import { Alert, Linking, PermissionsAndroid, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { PaneModal as Modal } from './perf';
import { GeoAlarm, StepsSensorInfo, WalkRecord } from '../modules/geo-alarm';
import { useAppStyles } from './appStyles';
import { localDateString } from './storage';
import {
  DEFAULT_STEPS_SETTINGS,
  KIND_LABEL,
  StepsSettings,
  durText,
  goalFor,
  paceText,
  pushStepsConfig,
  useTrainingDays,
  useHealthSteps,
  useWalk,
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
  sureDays,
  useSteps,
} from './steps';
import { Palette, useTheme } from './theme';
import { useScreenFrame } from './ui';
import { setupStepsBackground } from './stepsTask';
import { RacePaceOptions, RaceLive, RocketSection, autoGoalUpdate, ghostFor } from './StepsRocket';
import { ActivityCard, CalorieBalance, NameRoutePopup, RouteLine, SavedRoutes, WalkOptions, WeatherInsights, exportCsv } from './StepsPro';
import { Badges, Calibration, HeatMap, Insights, MonthCalendar, RouteMap, SuggestedGoal, WeeklyChallenge, shareDay } from './StepsMore';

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
  const { live } = useWalk(active && !open);
  const training = useTrainingDays(open ? 1 : 0);
  const todayGoal = goalFor(settings, training.isTraining(localDateString()));
  useEffect(() => {
    pushStepsConfig(settings, todayGoal, c.accent);
  }, [settings, todayGoal, c.accent]);

  if (!GeoAlarm.available) return null;

  const today = localDateString();
  const steps = daySum(sureDays(state, settings)[today]);
  const inRide = daySum(state?.days?.[today]) - steps;
  const frac = Math.min(1, steps / Math.max(1, todayGoal));

  const enable = async () => {
    const ok = await askStepsPermission();
    if (ok) {
      await refresh();
      GeoAlarm.stepsSchedule();
      setupStepsBackground();
    }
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
          <Text style={[styles.itemSub, { marginBottom: 6 }]}>/ {fmtSteps(todayGoal)}</Text>
        </View>
        <View style={s.track}>
          <View style={[s.fill, { width: `${Math.round(frac * 100)}%` }]} />
        </View>
        <View style={[styles.row, { justifyContent: 'space-between', marginBottom: 0, marginTop: 6 }]}>
          <Text style={styles.itemSub}>≈ {stepsKm(steps, settings).toFixed(1)} ק"מ</Text>
          <Text style={styles.itemSub}>≈ {stepsKcal(steps, settings)} קל'</Text>
          <Text style={styles.itemSub}>{steps >= todayGoal ? '🎉 היעד הושג' : `${Math.round(frac * 100)}%`}</Text>
        </View>
        {inRide > 0 ? <Text style={[styles.itemSub, { marginTop: 4 }]}>🚗 ועוד {fmtSteps(inRide)} בזמן נסיעה – לא נספרים ביעד</Text> : null}
        {state && !state.started ? <Text style={[styles.itemSub, { marginTop: 4 }]}>הספירה מתחילה מעכשיו.</Text> : null}
        {live.running ? (
          <Text style={[styles.itemSub, { marginTop: 4, color: c.text }]}>
            🚶 מצב הליכה פעיל · {fmtSteps(live.steps ?? 0)} צעדים · {durText(Date.now() - (live.startedAt ?? Date.now()))}
          </Text>
        ) : null}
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
  const training = useTrainingDays();
  const goalOf = (d: string) => goalFor(settings, training.isTraining(d));
  const [route, setRoute] = useState<{ track: [number, number][]; title: string } | null>(null);
  const [naming, setNaming] = useState<WalkRecord | null>(null);
  const { state } = useSteps(true, 4000);
  const { live, history, reloadHistory } = useWalk(true);
  const today = localDateString();
  const hc = useHealthSteps(!!settings.healthConnect, addDays(today, -29), today);
  const [hcState, setHcState] = useState<string>(() => GeoAlarm.hcStatus());
  const [day, setDay] = useState(today);
  const [showSettings, setShowSettings] = useState(false);
  const [info, setInfo] = useState<StepsSensorInfo | null>(null);
  const days = useMemo(() => sureDays(state, settings), [state, settings.vehicle]); // without steps during rides (1.68.0)
  const hours = days[day] ?? new Array(24).fill(0);
  const steps = daySum(hours);
  const dayGoal = goalOf(day);
  const frac = Math.min(1, steps / Math.max(1, dayGoal));

  const week = Array.from({ length: 7 }, (_, i) => addDays(today, i - 6));
  const weekMax = Math.max(...week.map(goalOf), ...week.map((d) => daySum(days[d])));
  const hourMax = Math.max(50, ...hours);
  const last30 = Array.from({ length: 30 }, (_, i) => addDays(today, -i)).filter((d) => days[d]);
  const past7 = week.slice(0, 6).filter((d) => days[d]);
  const avg7 = past7.length ? Math.round(past7.reduce((a, d) => a + daySum(days[d]), 0) / past7.length) : 0;
  const best = Object.keys(days).reduce<string | null>((b, d) => (!b || daySum(days[d]) > daySum(days[b]) ? d : b), null);
  const streak = goalStreak(days, settings.goal);
  const peakHour = hours.reduce((b, v, i) => (v > hours[b] ? i : b), 0);
  const lastAt = state?.lastAt ? new Date(state.lastAt) : null;
  const inRide = daySum(state?.days?.[day]) - steps;
  const dayWalks = history.filter((w) => localDateString(new Date(w.start)) === day);

  const [walkRun, setWalkRun] = useState(false);
  const askGps = async (on: boolean) => {
    if (on) {
      const r = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION).catch(() => 'denied');
      if (r !== PermissionsAndroid.RESULTS.GRANTED) {
        Alert.alert('אין הרשאת מיקום', 'כדי לשמור מסלול צריך לאשר מיקום מדויק.');
        return;
      }
    }
    onSettings({ ...settings, walkGps: on });
  };
  const startWalk = async () => {
    if (state && !state.permission) {
      onEnable();
      return;
    }
    GeoAlarm.walkStart({
      stride: strideCm(settings),
      gps: !!settings.walkGps,
      run: walkRun,
      voice: walkRun && settings.runVoice !== false,
      targetMin: settings.walkTargetMin || 0,
      targetM: settings.walkTargetM || 0,
      intervalSec: settings.walkInterval || 0,
      saver: settings.saver !== false,
      paceSec: settings.walkPace || 0,
      ...(ghostFor(settings, history) ?? {}),
    });
  };
  const deleteWalk = (w: WalkRecord) =>
    Alert.alert('למחוק את ההליכה?', `${new Date(w.start).toLocaleDateString('he-IL')} · ${fmtSteps(w.steps)} צעדים`, [
      { text: 'ביטול', style: 'cancel' },
      {
        text: 'מחק',
        style: 'destructive',
        onPress: () => {
          GeoAlarm.walkDelete(w.start);
          reloadHistory();
        },
      },
    ]);
  const openRoute = (w: WalkRecord) =>
    setRoute({ track: GeoAlarm.walkTrack(w.start), title: `${new Date(w.start).toLocaleDateString('he-IL')} · ${(w.distanceM / 1000).toFixed(2)} ק"מ` });
  const connectHealth = async () => {
    const st = GeoAlarm.hcStatus();
    setHcState(st);
    if (st !== 'ok') {
      Alert.alert(
        'Health Connect',
        st === 'update' ? 'צריך להתקין או לעדכן את Health Connect מחנות Play.' : 'Health Connect לא נמצא בטלפון הזה.',
        st === 'update' ? [{ text: 'סגור', style: 'cancel' }, { text: 'פתח', onPress: () => GeoAlarm.hcOpen() }] : undefined
      );
      return;
    }
    const ok = (await GeoAlarm.hcGranted()) || (await GeoAlarm.hcRequest());
    if (ok) onSettings({ ...settings, healthConnect: true });
    else Alert.alert('אין הרשאה', 'Health Connect לא אישר קריאת צעדים. אפשר לאשר בתוך Health Connect ← הרשאות אפליקציות.');
  };

  // 🎯 the goal adjusts itself once a week (opt-in, 1.51.0)
  const hasDays = Object.keys(days).length > 0;
  useEffect(() => {
    if (!hasDays) return;
    const n = autoGoalUpdate(settings, days, goalOf);
    if (n) onSettings(n);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasDays, settings.autoGoal]);

  const num = (v: string) => Math.max(0, Math.round(Number(v.replace(/[^\d.]/g, '')) || 0));

  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <View style={[s.root, frame.root]}>
        <View style={[styles.row, { alignItems: 'center' }]}>
          <TouchableOpacity onPress={() => setShowSettings(true)} hitSlop={12}>
            <Text style={{ fontSize: 20 }}>⚙️</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => shareDay(day, steps, dayGoal, settings, dayWalks, dayWalks.reduce((a, w) => a + Math.max(0, w.floors ?? 0), 0))}
            hitSlop={12}
            accessibilityLabel="שתף בוואטסאפ"
          >
            <Text style={{ fontSize: 18 }}>📤</Text>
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
              {training.isTraining(day) && settings.goalTraining ? '🏋️ יום אימון · ' : ''}יעד {fmtSteps(dayGoal)}
              {steps < dayGoal ? ` · עוד ${fmtSteps(dayGoal - steps)}` : ' · 🎉 הושג'}
            </Text>
            <View style={[s.track, { alignSelf: 'stretch', marginTop: 10 }]}>
              <View style={[s.fill, { width: `${Math.round(frac * 100)}%` }]} />
            </View>
            <View style={[styles.row, { alignSelf: 'stretch', justifyContent: 'space-between', marginTop: 8, marginBottom: 0 }]}>
              <Text style={styles.itemSub}>{stepsKm(steps, settings).toFixed(1)} ק"מ</Text>
              <Text style={styles.itemSub}>{stepsKcal(steps, settings)} קל'</Text>
              <Text style={styles.itemSub}>≈ {stepsMinutes(steps)} דק' הליכה</Text>
            </View>
            {inRide > 0 ? (
              <Text style={[styles.itemSub, { marginTop: 6 }]}>🚗 ועוד {fmtSteps(inRide)} שנספרו בזמן נסיעה – לא נכללים ביעד. הלכת באמת? אפשר לכבות את הזיהוי ב-⚙️</Text>
            ) : null}
            {day === today && state?.inVehicle ? (
              <Text style={[styles.itemSub, { marginTop: 4 }]}>{state.inVehicle === 'bike' ? '🚲 עכשיו כנראה ברכיבה' : '🚗 עכשיו כנראה בנסיעה'}</Text>
            ) : null}
            {settings.healthConnect && hc[day] !== undefined ? (
              <Text style={[styles.itemSub, { marginTop: 4 }]}>❤️ לפי Health Connect: {fmtSteps(hc[day])}</Text>
            ) : null}
            {training.names.get(day)?.length ? (
              <Text style={[styles.itemSub, { marginTop: 4 }]} numberOfLines={2}>
                🏋️ באימון: {[...new Set(training.names.get(day))].join(', ')}
              </Text>
            ) : null}
          </View>

          <ActivityCard day={day} days={days} walks={history} goal={dayGoal} trained={(d) => training.dates.has(d)} />
          {day === today ? <CalorieBalance steps={steps} settings={settings} /> : null}

          {/* ---- 🚶 walk mode ---- */}
          <View style={styles.card}>
            <Text style={styles.subTitle}>🚶 מצב הליכה</Text>
            {live.running ? (
              <>
                <Text style={[s.hugeNum, styles.centerText]}>{fmtSteps(live.steps ?? 0)}</Text>
                <View style={[styles.row, { justifyContent: 'space-between' }]}>
                  <Text style={styles.itemSub}>⏱ {durText(Date.now() - (live.startedAt ?? Date.now()))}</Text>
                  <Text style={styles.itemSub}>{((live.distanceM ?? 0) / 1000).toFixed(2)} ק"מ</Text>
                  <Text style={styles.itemSub}>{live.cadence ? `${live.cadence} צעדים לדקה` : 'עומד'}</Text>
                </View>
                {live.targetMin || live.targetM ? (
                  <>
                    <Text style={[styles.itemSub, { marginTop: 4 }]}>
                      🎯 מטרה: {live.targetMin ? `${live.targetMin} דק'` : `${((live.targetM ?? 0) / 1000).toFixed(1)} ק"מ`} ·{' '}
                      {(live.targetProgress ?? 0) >= 1 ? '✓ הושגה!' : `${Math.round((live.targetProgress ?? 0) * 100)}%`}
                    </Text>
                    <View style={[s.track, { height: 6, marginVertical: 3 }]}>
                      <View style={[s.fill, { width: `${Math.min(100, Math.round((live.targetProgress ?? 0) * 100))}%` }]} />
                    </View>
                  </>
                ) : null}
                {live.intervalSec ? (
                  <Text style={[styles.grayBtnText, { marginTop: 2 }]}>
                    {live.fastPhase ? '⚡ עכשיו: מהר' : '🐢 עכשיו: לאט'} (כל {live.intervalSec >= 60 ? `${live.intervalSec / 60} דק'` : `${live.intervalSec} שנ'`})
                  </Text>
                ) : null}
                <RaceLive ghostDiff={live.ghostDiff} ghostMs={live.ghostMs} paceSec={live.paceSec} climbM={live.climbM} />
                {live.briskMs ? <Text style={styles.itemSub}>⚡ זמן בקצב מהיר: {durText(live.briskMs)}</Text> : null}
                {live.lowBattery ? <Text style={styles.itemSub}>🔋 סוללה נמוכה – חיסכון פעיל (מדידה קצת פחות צפופה)</Text> : null}
                {live.kind ? <Text style={styles.itemSub}>כנראה: {KIND_LABEL[live.kind]}</Text> : null}
                {paceText(live.walkingMs ?? 0, live.distanceM ?? 0) ? (
                  <Text style={styles.itemSub}>קצב: {paceText(live.walkingMs ?? 0, live.distanceM ?? 0)} דק' לק"מ</Text>
                ) : null}
                {(live.hw ?? -1) >= 0 ? (
                  <Text style={styles.itemSub}>
                    חיישן הצעדים: {fmtSteps(live.hw ?? 0)} · ניתוח תנועה: {fmtSteps(live.algo ?? 0)}
                  </Text>
                ) : null}
                {live.floors !== undefined && live.floors >= 0 ? <Text style={styles.itemSub}>🏢 קומות שעלית: {live.floors}</Text> : null}
                {live.gps ? (
                  <Text style={styles.itemSub}>{live.gpsFix ? '📍 GPS פעיל – המרחק לפי המסלול' : '📍 מחפש GPS…'}</Text>
                ) : null}
                {live.splits?.length ? (
                  <Text style={styles.itemSub}>
                    ⏱ לכל ק"מ: {live.splits.map((ms, i) => `${i + 1}) ${Math.floor(ms / 60000)}:${String(Math.round((ms % 60000) / 1000)).padStart(2, '0')}`).join('  ')}
                  </Text>
                ) : null}
                {live.gps && (live.track?.length ?? 0) >= 2 ? (
                  <TouchableOpacity style={[styles.grayBtn, { marginTop: 8 }]} onPress={() => setRoute({ track: live.track ?? [], title: 'המסלול עד עכשיו' })}>
                    <Text style={[styles.grayBtnText, styles.centerText]}>🗺 הצג מסלול</Text>
                  </TouchableOpacity>
                ) : null}
                <TouchableOpacity style={[styles.darkBtn, { marginTop: 10 }]} onPress={() => GeoAlarm.walkStop()}>
                  <Text style={styles.whiteBtnTextBig}>⏹ סיים הליכה</Text>
                </TouchableOpacity>
              </>
            ) : (
              <>
                <Text style={styles.itemSub}>
                  להליכה או ריצה מתוכננת: מודד גם קצב, זמן ומרחק. מופיעה התראה קטנה עד שעוצרים, וצורך קצת יותר סוללה (נעצר לבד
                  אחרי 4 שעות).
                </Text>
                <View style={[styles.row, { marginTop: 10 }]}>
                  {([false, true] as const).map((r) => (
                    <TouchableOpacity key={String(r)} style={[styles.segment, walkRun === r && styles.segmentOn]} onPress={() => setWalkRun(r)}>
                      <Text style={[styles.segmentText, walkRun === r && styles.segmentTextOn]}>{r ? '🏃 ריצה' : '🚶 הליכה'}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
                <TouchableOpacity style={[styles.row, { marginBottom: 2 }]} onPress={() => askGps(!settings.walkGps)}>
                  <Text style={{ fontSize: 18 }}>{settings.walkGps ? '☑' : '☐'}</Text>
                  <Text style={[styles.grayBtnText, styles.flex1]}>📍 שמור מסלול על מפה (GPS – רק בזמן ההליכה)</Text>
                </TouchableOpacity>
                {walkRun ? (
                  <TouchableOpacity style={[styles.row, { marginBottom: 2 }]} onPress={() => onSettings({ ...settings, runVoice: settings.runVoice === false })}>
                    <Text style={{ fontSize: 18 }}>{settings.runVoice === false ? '☐' : '☑'}</Text>
                    <Text style={[styles.grayBtnText, styles.flex1]}>🔊 להגיד בקול את הקצב בכל קילומטר</Text>
                  </TouchableOpacity>
                ) : null}
                <WalkOptions settings={settings} onSettings={onSettings} />
                <RacePaceOptions settings={settings} onSettings={onSettings} walks={history} />
                <TouchableOpacity style={[styles.darkBtn, { marginTop: 8 }]} onPress={startWalk}>
                  <Text style={styles.whiteBtnTextBig}>{walkRun ? '▶️ התחל ריצה' : '▶️ התחל הליכה'}</Text>
                </TouchableOpacity>
              </>
            )}
            {dayWalks.length ? (
              <View style={{ marginTop: 10 }}>
                <Text style={styles.label}>{day === today ? 'ההליכות של היום' : 'ההליכות של היום הזה'}</Text>
                {dayWalks.map((w) => (
                  <WalkRow
                    key={w.start}
                    w={w}
                    onLongPress={() => deleteWalk(w)}
                    onMap={openRoute}
                    extra={<RouteLine w={w} walks={history} settings={settings} onName={setNaming} />}
                  />
                ))}
              </View>
            ) : null}
          </View>

          <Insights days={days} goalOf={goalOf} isTraining={training.isTraining} settings={settings} />
          <WeatherInsights days={days} settings={settings} onSettings={onSettings} />
          <WeeklyChallenge days={days} settings={settings} goalOf={goalOf} />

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
              const met = v >= goalOf(d);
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

          <View style={{ marginTop: 14 }}>
            <MonthCalendar days={days} goalOf={goalOf} onPick={setDay} selected={day} />
          </View>
          <HeatMap days={days} />
          <Badges days={days} settings={settings} goalOf={goalOf} walks={history} />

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
                        <View style={[s.fill, { width: `${Math.min(100, Math.round((v / Math.max(1, goalOf(d))) * 100))}%` }]} />
                      </View>
                      <Text style={[styles.itemSub, { width: 60, textAlign: 'left' }]}>
                        {fmtSteps(v)}
                        {v >= goalOf(d) ? ' ✓' : ''}
                      </Text>
                      {settings.healthConnect ? (
                        <Text style={[styles.itemSub, { width: 52, textAlign: 'left' }]}>❤️{hc[d] !== undefined ? fmtSteps(hc[d]) : '–'}</Text>
                      ) : null}
                    </TouchableOpacity>
                  );
                })}
              </View>
            </>
          ) : null}

          {/* ---- recent walks ---- */}
          {history.length ? (
            <>
              <Text style={[styles.label, { marginTop: 14 }]}>הליכות אחרונות (לחיצה ארוכה = מחיקה)</Text>
              <View style={styles.card}>
                {[...history]
                  .reverse()
                  .slice(0, 15)
                  .map((w) => (
                    <WalkRow
                      key={w.start}
                      w={w}
                      withDate
                      onLongPress={() => deleteWalk(w)}
                      onMap={openRoute}
                      extra={<RouteLine w={w} walks={history} settings={settings} onName={setNaming} />}
                    />
                  ))}
              </View>
            </>
          ) : null}

          <SavedRoutes walks={history} settings={settings} onSettings={onSettings} />
          <RocketSection days={days} walks={history} settings={settings} onSettings={onSettings} />

          <Text style={[styles.itemSub, { marginTop: 14 }]}>
            הצעדים נספרים בחיישן של הטלפון, גם כשהאפליקציה סגורה, ונשמרים כאן לפי שעות. אחרי כיבוי והדלקה של הטלפון עלולים ללכת
            לאיבוד צעדים מהרבע שעה האחרונה לפני הכיבוי. ק"מ, קלוריות ודקות הם הערכה.
          </Text>
        </ScrollView>
      </View>
      {route ? <RouteMap track={route.track} title={route.title} onClose={() => setRoute(null)} /> : null}
      <Modal visible={showSettings} animationType="slide" onRequestClose={() => setShowSettings(false)}>
        <View style={[s.root, frame.root]}>
          <View style={[styles.row, { alignItems: 'center' }]}>
            <Text style={[styles.subTitle, styles.flex1, styles.centerText, { marginBottom: 0 }]}>⚙️ הגדרות מד צעדים</Text>
            <TouchableOpacity onPress={() => setShowSettings(false)} hitSlop={12}>
              <Text style={styles.closeX}>✕</Text>
            </TouchableOpacity>
          </View>
          <ScrollView contentContainerStyle={{ paddingBottom: frame.bottomSpace }} keyboardShouldPersistTaps="handled">
            <Calibration settings={settings} onSettings={onSettings} big />
            <Section title="🎯 יעדים" summary={`יעד יומי ${fmtSteps(settings.goal)} · ימי אימון · אתגר שבועי`} startOpen>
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
          <NumField key={`g${settings.goal}`} label="יעד משלי" value={settings.goal} onChange={(v) => v >= 100 && onSettings({ ...settings, goal: v })} />
          <SuggestedGoal days={days} settings={settings} onSet={(g) => onSettings({ ...settings, goal: g })} />
          <NumField
            label="יעד בימי אימון (ריק = כמו היעד היומי)"
            value={settings.goalTraining ?? 0}
            onChange={(v) => onSettings({ ...settings, goalTraining: v })}
            parse={num}
          />
          <NumField
            label="יעד בימים בלי אימון (ריק = כמו היעד היומי)"
            value={settings.goalRest ?? 0}
            onChange={(v) => onSettings({ ...settings, goalRest: v })}
            parse={num}
          />
          <Text style={styles.itemSub}>יום אימון = יש רישום ביומן האימונים, או שהוא מתוכנן בלוח של תוכנית.</Text>
          <NumField
            label="🏁 אתגר שבועי (ריק = סכום היעדים של השבוע)"
            value={settings.weeklyTarget ?? 0}
            onChange={(v) => onSettings({ ...settings, weeklyTarget: v })}
            parse={num}
          />
          <TouchableOpacity style={[styles.row, { marginTop: 10, marginBottom: 2 }]} onPress={() => onSettings({ ...settings, autoGoal: !settings.autoGoal, autoGoalWeek: undefined })}>
            <Text style={{ fontSize: 18 }}>{settings.autoGoal ? '☑' : '☐'}</Text>
            <Text style={[styles.grayBtnText, styles.flex1]}>🎯 יעד שמתעדכן לבד כל שבוע</Text>
          </TouchableOpacity>
          <Text style={styles.itemSub}>
            {settings.autoGoal && settings.autoGoalNote
              ? settings.autoGoalNote
              : 'ביום ראשון: עמדת ביעד 5 ימים ומעלה בשבוע שעבר – עולה ב-500. 2 ימים או פחות – יורד ב-500.'}
          </Text>
            </Section>
            <Section
              title="📐 גובה, צעד ומשקל"
              summary={[settings.heightCm ? `גובה ${settings.heightCm}` : '', `צעד ${strideCm(settings)} ס"מ`, settings.weightKg ? `משקל ${settings.weightKg}` : '']
                .filter(Boolean)
                .join(' · ')}
            >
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

            </Section>
            <Section
              title="🔔 התראות"
              summary={
                settings.goalNotify || settings.moveOn || settings.eveningOn
                  ? [settings.goalNotify ? 'יעד הושג' : '', settings.moveOn ? 'תזכורת לזוז' : '', settings.eveningOn ? 'התראת ערב' : ''].filter(Boolean).join(' · ') + ' (דלוק)'
                  : 'יעד הושג · תזכורת לזוז · ערב (כבויות)'
              }
            >
          <Text style={[styles.label, { marginTop: 0 }]}>🔔 התראות (כבויות עד שמדליקים)</Text>
          <TouchableOpacity style={[styles.row, { marginBottom: 2 }]} onPress={() => onSettings({ ...settings, goalNotify: !settings.goalNotify })}>
            <Text style={{ fontSize: 18 }}>{settings.goalNotify ? '☑' : '☐'}</Text>
            <Text style={[styles.grayBtnText, styles.flex1]}>🎉 התראה כשמגיעים ליעד היומי</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.row, { marginBottom: 2 }]} onPress={() => onSettings({ ...settings, eveningOn: !settings.eveningOn })}>
            <Text style={{ fontSize: 18 }}>{settings.eveningOn ? '☑' : '☐'}</Text>
            <Text style={[styles.grayBtnText, styles.flex1]}>⏰ התראת ערב אחת אם אתה רחוק מהיעד</Text>
          </TouchableOpacity>
          {settings.eveningOn ? (
            <>
              <View style={[styles.row, { flexWrap: 'wrap' }]}>
                {[18, 19, 20, 21].map((h) => (
                  <TouchableOpacity
                    key={h}
                    style={[styles.segment, { flex: 0, paddingHorizontal: 12 }, (settings.eveningAt ?? 19) === h && styles.segmentOn]}
                    onPress={() => onSettings({ ...settings, eveningAt: h })}
                  >
                    <Text style={[styles.segmentText, (settings.eveningAt ?? 19) === h && styles.segmentTextOn]}>{h}:00</Text>
                  </TouchableOpacity>
                ))}
              </View>
              <Text style={styles.itemSub}>רק אם עד השעה הזאת עשית פחות מ-80% מהיעד. פעם אחת ביום לכל היותר.</Text>
            </>
          ) : null}
          <TouchableOpacity style={[styles.row, { marginBottom: 2 }]} onPress={() => onSettings({ ...settings, moveOn: !settings.moveOn })}>
            <Text style={{ fontSize: 18 }}>{settings.moveOn ? '☑' : '☐'}</Text>
            <Text style={[styles.grayBtnText, styles.flex1]}>🚶 תזכורת לקום ולזוז אחרי זמן ארוך בלי צעדים</Text>
          </TouchableOpacity>
          {settings.moveOn ? (
            <>
              <Text style={styles.itemSub}>אחרי כמה זמן בלי צעדים:</Text>
              <View style={[styles.row, { flexWrap: 'wrap' }]}>
                {[45, 60, 90, 120].map((m) => (
                  <TouchableOpacity
                    key={m}
                    style={[styles.segment, { flex: 0, paddingHorizontal: 12 }, (settings.moveMin ?? 60) === m && styles.segmentOn]}
                    onPress={() => onSettings({ ...settings, moveMin: m })}
                  >
                    <Text style={[styles.segmentText, (settings.moveMin ?? 60) === m && styles.segmentTextOn]}>{m} דק'</Text>
                  </TouchableOpacity>
                ))}
              </View>
              <Text style={styles.itemSub}>רק בין השעות:</Text>
              <View style={[styles.row, { flexWrap: 'wrap' }]}>
                {[
                  [8, 18],
                  [9, 20],
                  [10, 22],
                ].map(([a, b]) => {
                  const on = (settings.moveFrom ?? 9) === a && (settings.moveTo ?? 20) === b;
                  return (
                    <TouchableOpacity
                      key={a}
                      style={[styles.segment, { flex: 0, paddingHorizontal: 12 }, on && styles.segmentOn]}
                      onPress={() => onSettings({ ...settings, moveFrom: a, moveTo: b })}
                    >
                      <Text style={[styles.segmentText, on && styles.segmentTextOn]}>
                        {a}:00–{b}:00
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
              <Text style={styles.itemSub}>נבדק בערך כל רבע שעה. לא מזכיר בזמן מצב הליכה או נסיעה.</Text>
            </>
          ) : null}

            </Section>
            <Section title="🔋 סוללה ונסיעות" summary="חיסכון בסוללה · סימון נסיעות · HONOR ברקע">
          <Text style={[styles.label, { marginTop: 0 }]}>🔋 חיסכון בסוללה</Text>
          <TouchableOpacity style={[styles.row, { marginBottom: 2 }]} onPress={() => onSettings({ ...settings, saver: settings.saver === false })}>
            <Text style={{ fontSize: 18 }}>{settings.saver === false ? '☐' : '☑'}</Text>
            <Text style={[styles.grayBtnText, styles.flex1]}>כשהסוללה נמוכה: מצב הליכה מודד פחות צפוף, ובלי תזכורת לזוז</Text>
          </TouchableOpacity>
          <Text style={styles.itemSub}>מתחת ל-20% (ובלי מטען) במצב הליכה, ומתחת ל-15% לתזכורת. ספירת הצעדים עצמה לא נפגעת.</Text>

          <Text style={[styles.label, { marginTop: 14 }]}>🚗 נסיעות</Text>
          <TouchableOpacity
            style={[styles.row, { marginBottom: 0 }]}
            onPress={() => {
              const on = settings.vehicle === false;
              GeoAlarm.stepsSetVehicle(on);
              onSettings({ ...settings, vehicle: on });
            }}
          >
            <Text style={{ fontSize: 18 }}>{settings.vehicle === false ? '☐' : '☑'}</Text>
            <Text style={[styles.grayBtnText, styles.flex1]}>סמן צעדים בזמן נסיעה ברכב או באופניים כ"לא בטוח"</Text>
          </TouchableOpacity>
          <Text style={styles.itemSub}>
            זיהוי הנסיעה של גוגל (כמעט בלי סוללה). הצעדים לא נמחקים – רק מסומנים, כי גם בנסיעה הולכים קצת.
          </Text>

          <Text style={[styles.label, { marginTop: 14 }]}>ב-HONOR: שהספירה תמשיך ברקע</Text>
          <Text style={styles.itemSub}>
            החיישן סופר גם כשהאפליקציה סגורה. כדי שהצעדים יישמרו לפי שעות, כדאי לאשר לאפליקציה לפעול ברקע: הגדרות ←
            סוללה ← ניהול הפעלת אפליקציות ← "יומן ושולחן עבודה" ← ידני, ולהדליק את שלושת המתגים.
          </Text>
          <TouchableOpacity style={[styles.grayBtn, { marginTop: 8 }]} onPress={() => GeoAlarm.openAutoStartSettings() || Linking.openSettings()}>
            <Text style={[styles.grayBtnText, styles.centerText]}>פתח את ההגדרה</Text>
          </TouchableOpacity>

            </Section>
            <Section title="🔗 חיבורים וכלים" summary="Health Connect · ייצוא לאקסל · ווידג'ט · בדיקת חיישנים">
          <Text style={[styles.label, { marginTop: 0 }]}>❤️ Health Connect</Text>
          {settings.healthConnect ? (
            <>
              <Text style={styles.itemSub}>מחובר: ליד כל יום מופיע גם המספר של מערכת הבריאות של הטלפון, להשוואה.</Text>
              <TouchableOpacity style={[styles.grayBtn, { marginTop: 6 }]} onPress={() => onSettings({ ...settings, healthConnect: false })}>
                <Text style={[styles.grayBtnText, styles.centerText]}>הפסק להציג</Text>
              </TouchableOpacity>
            </>
          ) : (
            <>
              <Text style={styles.itemSub}>
                קריאה בלבד: מציג את מספר הצעדים ש-Health Connect שומר (מ-HONOR Health, שעון וכו') ליד המספר שלנו.
                {hcState === 'none' ? ' (לא נמצא בטלפון הזה)' : ''}
              </Text>
              <TouchableOpacity style={[styles.grayBtn, { marginTop: 6 }]} onPress={connectHealth}>
                <Text style={[styles.grayBtnText, styles.centerText]}>חבר ל-Health Connect</Text>
              </TouchableOpacity>
            </>
          )}

          <Text style={[styles.label, { marginTop: 14 }]}>📊 ייצוא</Text>
          <TouchableOpacity style={[styles.grayBtn, { marginTop: 4 }]} onPress={() => exportCsv(state?.days ?? {}, state?.unsure, history, settings)}>
            <Text style={[styles.grayBtnText, styles.centerText]}>📊 ייצא לאקסל (כל הימים)</Text>
          </TouchableOpacity>
          <Text style={styles.itemSub}>קובץ CSV שנפתח באקסל / Google Sheets: יום, צעדים, ק"מ, קלוריות, דקות פעילות, נסיעה, וצעדים לכל שעה.</Text>

          <Text style={[styles.label, { marginTop: 14 }]}>📱 ווידג'ט למסך הבית</Text>
          <Text style={styles.itemSub}>
            לחיצה ארוכה על מקום ריק במסך הבית ← ווידג'טים ← "יומן ושולחן עבודה" ← "👣 צעדים". מתעדכן בערך כל רבע שעה ובכל פתיחה של
            האפליקציה.
          </Text>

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
            </Section>
          </ScrollView>
        </View>
      </Modal>
      <NameRoutePopup w={naming} settings={settings} onSettings={onSettings} onClose={() => setNaming(null)} />
    </Modal>
  );
}

function WalkRow({
  w,
  withDate,
  onLongPress,
  onMap,
  extra,
}: {
  w: WalkRecord;
  withDate?: boolean;
  onLongPress: () => void;
  onMap: (w: WalkRecord) => void;
  extra?: React.ReactNode;
}) {
  const styles = useAppStyles();
  const start = new Date(w.start);
  const time = start.toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' });
  const pace = paceText(w.walkingMs || w.end - w.start, w.distanceM);
  return (
    <TouchableOpacity onLongPress={onLongPress} activeOpacity={0.7} style={{ paddingVertical: 5 }}>
      <Text style={[styles.grayBtnText, { fontSize: 13.5 }]}>
        {w.run ? '🏃 ' : ''}
        {withDate ? `${DAY_LETTER[start.getDay()]}' ${start.getDate()}/${start.getMonth() + 1} · ` : ''}
        {time} · {fmtSteps(w.steps)} צעדים · {(w.distanceM / 1000).toFixed(2)} ק"מ · {durText(w.end - w.start)}
      </Text>
      <Text style={styles.itemSub}>
        {w.kind ? `כנראה ${KIND_LABEL[w.kind]}` : ''}
        {w.cadence ? ` · ${w.cadence} צעדים לדקה` : ''}
        {pace ? ` · ${pace} דק' לק"מ` : ''}
        {w.floors && w.floors > 0 ? ` · 🏢 ${w.floors} קומות` : ''}
        {w.targetMin || w.targetM ? (w.targetDone ? ' · 🎯 ✓' : ' · 🎯 לא הושגה') : ''}
        {w.intervalSec ? ' · ⏱ אינטרוולים' : ''}
        {w.climbM && w.climbM >= 3 ? ` · ⛰ ${w.climbM} מ' עלייה` : ''}
        {w.ghostMs ? ((w.ghostDiff ?? 0) >= 0 ? ' · 🏁 ניצחת את השיא' : ' · 🏁 מאחורי השיא') : ''}
      </Text>
      {w.gps ? (
        <TouchableOpacity onPress={() => onMap(w)} hitSlop={6}>
          <Text style={[styles.itemSub, { textDecorationLine: 'underline' }]}>🗺 מסלול על המפה</Text>
        </TouchableOpacity>
      ) : null}
      {extra}
    </TouchableOpacity>
  );
}

/** A settings part: title + one-line summary; tap the title to open / close (1.43.1). */
function Section({ title, summary, startOpen, children }: { title: string; summary: string; startOpen?: boolean; children: React.ReactNode }) {
  const styles = useAppStyles();
  const [open, setOpen] = useState(!!startOpen);
  return (
    <View style={styles.card}>
      <TouchableOpacity onPress={() => setOpen((v) => !v)} activeOpacity={0.7}>
        <View style={[styles.row, { marginBottom: 0 }]}>
          <Text style={[styles.subTitle, styles.flex1, { marginBottom: 0 }]}>{title}</Text>
          <Text style={[styles.subTitle, { marginBottom: 0 }]}>{open ? '▾' : '‹'}</Text>
        </View>
        <Text style={styles.itemSub}>{summary}</Text>
      </TouchableOpacity>
      {open ? <View style={{ marginTop: 8 }}>{children}</View> : null}
    </View>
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
