// ⏱ Rest between sets (1.29.0): the card at the top of the workouts tab, its full screen,
// settings, intervals and plates calculator. The countdown runs natively (works with the screen locked).
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Animated,
  AppState,
  Easing,
  Modal,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { Feather } from '@expo/vector-icons';
import { GeoAlarm, RestNativeState } from '../modules/geo-alarm';
import { useAppStyles } from './appStyles';
import { useTheme } from './theme';
import { PopupShell, useScreenFrame } from './ui';
import { AiAnswerPopup, AiAskPopup } from './AiUI';
import { aiDuration, aiRestTip } from './aiTools';
import { parseDuration } from './duration';
import { loadRestPresets, saveRestPresets } from './storage';
import {
  DEFAULT_REST_SETTINGS,
  GOAL_HINT,
  GOAL_LABEL,
  RestGoal,
  RestMeta,
  RestSettings,
  WorkoutSession,
  emomSegs,
  hmmss,
  intervalSegs,
  loadRestSettings,
  mmss,
  onRestChange,
  parseVoiceCmd,
  platesFor,
  restAdjust,
  restLabel,
  restLeft,
  restMeta,
  restPause,
  restResume,
  restRunning,
  restSkip,
  restState,
  restStop,
  saveRestSettings,
  startIntervals,
  startRest,
  tabataSegs,
} from './restTimer';

const OVERTIME_SHOW_MS = 10 * 60_000;

/** Live native state, refreshed while it matters (4× a second while visible and running). */
export function useRestState(active: boolean) {
  const [st, setSt] = useState<RestNativeState | null>(() => restState());
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const refresh = () => {
      setSt(restState());
      setNow(Date.now());
    };
    const off = onRestChange(refresh);
    const sub = AppState.addEventListener('change', (s) => s === 'active' && refresh());
    return () => {
      off();
      sub.remove();
    };
  }, []);
  const live = restRunning(st) || (!!st?.endedAt && !st.skipped && now - st.endedAt < OVERTIME_SHOW_MS);
  useEffect(() => {
    if (!active) return;
    setSt(restState());
    setNow(Date.now());
    if (!live) return;
    const i = setInterval(() => {
      setSt(restState());
      setNow(Date.now());
    }, 250);
    return () => clearInterval(i);
  }, [active, live]);
  return { st, now };
}

/** A ring of 60 ticks; the lit part shows what's left (green → yellow → red). */
export function Dial({ size, frac, color, track, children }: { size: number; frac: number; color: string; track: string; children?: React.ReactNode }) {
  const lit = Math.round(Math.max(0, Math.min(1, frac)) * 60);
  const h = Math.max(8, size * 0.075);
  const w = Math.max(3, size * 0.018);
  return (
    <View style={{ width: size, height: size, alignSelf: 'center', alignItems: 'center', justifyContent: 'center' }}>
      {Array.from({ length: 60 }, (_, i) => (
        <View
          key={i}
          style={{
            position: 'absolute',
            top: size / 2 - h / 2,
            left: size / 2 - w / 2,
            width: w,
            height: h,
            borderRadius: w / 2,
            backgroundColor: i < lit ? color : track,
            transform: [{ rotate: `${i * 6}deg` }, { translateY: -(size / 2 - h / 2) }],
          }}
        />
      ))}
      {children}
    </View>
  );
}

function SwitchRow({ label, sub, value, onChange }: { label: string; sub?: string; value: boolean; onChange: (v: boolean) => void }) {
  const c = useTheme();
  const styles = useAppStyles();
  return (
    <View style={[styles.row, { alignItems: 'center', marginBottom: 8 }]}>
      <View style={styles.flex1}>
        <Text style={styles.itemTitle}>{label}</Text>
        {sub ? <Text style={styles.itemSub}>{sub}</Text> : null}
      </View>
      <Switch trackColor={{ false: c.switchOff, true: c.accent }} thumbColor="#FFFFFF" value={value} onValueChange={onChange} />
    </View>
  );
}

function Chips<T extends string | number>({ items, value, onChange }: { items: [T, string][]; value: T; onChange: (v: T) => void }) {
  const styles = useAppStyles();
  return (
    <View style={[styles.row, { flexWrap: 'wrap', marginBottom: 10 }]}>
      {items.map(([v, l]) => (
        <TouchableOpacity key={String(v)} style={[styles.chip, v === value && styles.chipActive]} onPress={() => onChange(v)}>
          <Text style={[styles.chipText, v === value && styles.chipTextActive]}>{l}</Text>
        </TouchableOpacity>
      ))}
    </View>
  );
}

export default function RestCard({
  active,
  dataVersion,
  session,
  exName,
  onFeel,
  onOpenExercise,
  onFinish,
}: {
  active: boolean;
  dataVersion: number;
  session: WorkoutSession | null;
  exName: (id: string) => string;
  onFeel: (meta: RestMeta, feel: 1 | 2 | 3) => void;
  onOpenExercise: (exerciseId: string) => void;
  onFinish: () => void;
}) {
  const styles = useAppStyles();
  const c = useTheme();
  const s = useMemo(() => makeStyles(c), [c]);
  const { width } = useWindowDimensions();
  const frame = useScreenFrame();
  const { st, now } = useRestState(active);
  const [settings, setSettings] = useState<RestSettings>(DEFAULT_REST_SETTINGS);
  const [presets, setPresets] = useState<number[]>([]);
  const [edit, setEdit] = useState<{ index: number | null; min: string; sec: string } | null>(null);
  const [full, setFull] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showIntervals, setShowIntervals] = useState(false);
  const [showPlates, setShowPlates] = useState(false);
  const [aiTimeOpen, setAiTimeOpen] = useState(false);
  const [tipOpen, setTipOpen] = useState(false);
  const [rated, setRated] = useState<Record<number, number>>({});

  useEffect(() => {
    loadRestPresets().then(setPresets);
    loadRestSettings().then(setSettings);
  }, [dataVersion]);

  const persistSettings = (next: RestSettings) => {
    setSettings(next);
    saveRestSettings(next);
  };
  const setOpt = <K extends keyof RestSettings['opts']>(k: K, v: RestSettings['opts'][K]) =>
    persistSettings({ ...settings, opts: { ...settings.opts, [k]: v } });

  const running = restRunning(st);
  const paused = running && !!st?.pausedLeft;
  const meta = restMeta(st);
  const { left, seg, idx } = restLeft(st, now);
  const total = running ? Math.max(seg, left) : 0;
  const frac = total ? left / total : 0;
  const ringColor = frac > 0.5 ? c.success : frac > 0.2 ? c.warnText : c.danger;
  const ended = !running && !!st?.endedAt && !st.skipped && now - st.endedAt < OVERTIME_SHOW_MS;
  const overtime = ended ? (now - (st!.endedAt as number)) / 1000 : 0;
  const segLabel = running && st?.segs && st.segs.length > 1 ? st.segs[idx]?.label : '';
  const startedKey = st?.startedAt ?? 0;
  const canRate = running && !meta.intervals && meta.feelAsked && !rated[startedKey];

  // Full screen keeps the screen on (if chosen).
  useEffect(() => {
    if (!full || !settings.keepAwake) return;
    GeoAlarm.keepScreenOn(true);
    return () => GeoAlarm.keepScreenOn(false);
  }, [full, settings.keepAwake]);

  // ---------- presets ----------

  const persistPresets = (next: number[]) => {
    setPresets(next);
    saveRestPresets(next);
  };
  const openEdit = (index: number | null) => {
    const v = index === null ? 0 : presets[index];
    setEdit({ index, min: v ? String(Math.floor(v / 60)) : '', sec: v ? String(v % 60) : '' });
  };
  const presetMenu = (i: number) =>
    Alert.alert(restLabel(presets[i]), 'מה לעשות עם הזמן הזה?', [
      { text: 'ביטול', style: 'cancel' },
      { text: 'מחק', style: 'destructive', onPress: () => persistPresets(presets.filter((_, j) => j !== i)) },
      { text: 'שנה', onPress: () => openEdit(i) },
    ]);
  const saveEdit = (andStart: boolean) => {
    if (!edit) return;
    const t = (parseInt(edit.min || '0', 10) || 0) * 60 + (parseInt(edit.sec || '0', 10) || 0);
    if (t < 5 || t > 3600) {
      Alert.alert('זמן לא תקין', 'בחר זמן בין 5 שניות לשעה.');
      return;
    }
    let next = edit.index === null ? [...presets, t] : presets.map((x, j) => (j === edit.index ? t : x));
    next = [...new Set(next)].sort((a, b) => a - b);
    persistPresets(next);
    setEdit(null);
    if (andStart) startRest({ sec: t });
  };

  // ---------- voice ----------

  const voice = async () => {
    const said = await GeoAlarm.listen('למשל: "דקה וחצי", "עוד שלושים", "דלג", "עצור"');
    if (said === null) {
      Alert.alert('הקלטה קולית', 'זיהוי דיבור לא זמין בטלפון. אפשר להתקין את אפליקציית Google.');
      return;
    }
    if (!said.trim()) return;
    const cmd = parseVoiceCmd(said);
    if (!cmd) {
      Alert.alert('⏱ מנוחה', `לא הבנתי ("${said}"). אפשר לומר למשל "דקה וחצי", "עוד שלושים", "דלג" או "עצור", או ללחוץ ✨.`);
      return;
    }
    if (cmd.kind === 'start') startRest({ sec: cmd.sec });
    else if (cmd.kind === 'add') running || ended ? restAdjust(cmd.sec) : cmd.sec > 0 && startRest({ sec: cmd.sec });
    else if (!running) Alert.alert('⏱ מנוחה', 'אין מנוחה פעילה עכשיו.');
    else if (cmd.kind === 'skip') restSkip();
    else if (cmd.kind === 'pause') restPause();
    else if (cmd.kind === 'resume') restResume();
  };

  const rate = (f: 1 | 2 | 3) => {
    setRated((r) => ({ ...r, [startedKey]: f }));
    onFeel(meta, f);
    if (settings.adaptive && running && meta.total) {
      const nextTotal = f === 1 ? Math.max(20, meta.total - Math.max(15, meta.total * 0.15)) : f === 3 ? meta.total + Math.max(20, meta.total * 0.25) : meta.total;
      const delta = Math.round(nextTotal - meta.total);
      if (delta) restAdjust(delta);
    }
  };

  // 🔄 back to the full time of this rest (while running), or the same rest again (after the end)
  const restartRest = () => {
    if (seg <= 0) return;
    if (running) {
      const delta = Math.round(seg - left);
      if (delta > 0) restAdjust(delta);
    } else restAdjust(seg);
  };

  // ---------- pieces ----------

  const digits = (size: number) => (
    <View style={{ alignItems: 'center' }}>
      <Text style={[s.digits, { fontSize: size, color: paused ? c.muted : c.text }]}>{mmss(Math.ceil(left))}</Text>
      {paused ? <Text style={s.dialSub}>⏸ מושהה</Text> : total ? <Text style={s.dialSub}>מתוך {mmss(total)}</Text> : null}
    </View>
  );

  const nextBox = () =>
    meta.next || meta.pr || meta.water ? (
      <View style={s.nextBox}>
        {meta.pr ? <Text style={[styles.itemTitle, { color: c.success }]}>🏆 {meta.pr}</Text> : null}
        {meta.next ? (
          <Text style={styles.itemTitle}>
            <Text style={{ color: c.muted }}>הבא בתור: </Text>
            {meta.next}
          </Text>
        ) : null}
        {meta.nextWeight && platesFor(meta.nextWeight, settings.barKg) ? (
          <Text style={styles.itemSub}>🏋️ {plateText(meta.nextWeight, settings.barKg)}</Text>
        ) : null}
        {meta.water ? <Text style={[styles.itemSub, { color: c.link }]}>💧 זמן ללגימת מים</Text> : null}
        {meta.nextExerciseId ? (
          <TouchableOpacity style={[styles.grayBtn, { marginTop: 8 }]} onPress={() => (setFull(false), onOpenExercise(meta.nextExerciseId!))}>
            <Text style={[styles.grayBtnText, { textAlign: 'center' }]}>➡️ סופרסט: פתח את {exName(meta.nextExerciseId)}</Text>
          </TouchableOpacity>
        ) : null}
      </View>
    ) : null;

  const feelRow = () =>
    canRate ? (
      <View style={{ marginBottom: 8 }}>
        <Text style={[styles.label, { textAlign: 'center' }]}>איך היה הסט?</Text>
        <View style={styles.row}>
          {([1, 2, 3] as const).map((f) => (
            <TouchableOpacity key={f} style={[styles.grayBtn, styles.flex1, { alignItems: 'center' }]} onPress={() => rate(f)}>
              <Text style={styles.grayBtnText}>{f === 1 ? '😊 קל' : f === 2 ? '😐 בינוני' : '😵 קשה'}</Text>
            </TouchableOpacity>
          ))}
        </View>
      </View>
    ) : null;

  const controls = (big: boolean) => (
    <View style={styles.row}>
      <TouchableOpacity style={[styles.grayBtn, styles.flex1, s.ctl]} onPress={() => restAdjust(-15)}>
        <Text style={[styles.grayBtnText, big && s.ctlBig]}>−15</Text>
      </TouchableOpacity>
      <TouchableOpacity style={[styles.grayBtn, styles.flex1, s.ctl]} onPress={() => (paused ? restResume() : restPause())}>
        <Text style={[styles.grayBtnText, big && s.ctlBig]}>{paused ? '▶' : '⏸'}</Text>
      </TouchableOpacity>
      <TouchableOpacity style={[styles.grayBtn, styles.flex1, s.ctl]} onPress={() => restAdjust(15)}>
        <Text style={[styles.grayBtnText, big && s.ctlBig]}>+15</Text>
      </TouchableOpacity>
      {big ? (
        <TouchableOpacity style={[styles.grayBtn, styles.flex1, s.ctl]} onPress={() => restAdjust(30)}>
          <Text style={[styles.grayBtnText, s.ctlBig]}>+30</Text>
        </TouchableOpacity>
      ) : null}
      <TouchableOpacity style={[styles.grayBtn, styles.flex1, s.ctl]} onPress={restartRest} accessibilityLabel="מהתחלה">
        <Text style={[styles.grayBtnText, big && s.ctlBig]}>🔄</Text>
      </TouchableOpacity>
      <TouchableOpacity style={[styles.grayBtn, styles.flex1, s.ctl]} onPress={restSkip} accessibilityLabel="דלג">
        <Text style={[styles.grayBtnText, big && s.ctlBig]}>⏭</Text>
      </TouchableOpacity>
    </View>
  );

  const endedBanner = () =>
    ended ? (
      <View style={s.endedBox}>
        <View style={styles.flex1}>
          <Text style={[styles.itemTitle, { color: c.okText }]}>{meta.intervals ? '✅ סיימת את האינטרוולים!' : '✅ המנוחה נגמרה – לסט הבא!'}</Text>
          <Text style={[styles.itemSub, { color: c.okText }]}>עברו {mmss(overtime)} מאז הסוף</Text>
        </View>
        {!meta.intervals && seg > 0 ? (
          <TouchableOpacity onPress={restartRest} hitSlop={8} style={{ paddingHorizontal: 6 }}>
            <Text style={[styles.linkText, { color: c.okText }]}>🔄 שוב</Text>
          </TouchableOpacity>
        ) : null}
        <TouchableOpacity onPress={() => restAdjust(30)} hitSlop={8} style={{ paddingHorizontal: 6 }}>
          <Text style={[styles.linkText, { color: c.okText }]}>+30</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={restStop} hitSlop={8} style={{ paddingHorizontal: 6 }}>
          <Text style={{ color: c.okText, fontSize: 16, fontWeight: '700' }}>✕</Text>
        </TouchableOpacity>
      </View>
    ) : null;

  const sessionLine = () =>
    session ? (
      <View style={[styles.row, { alignItems: 'center', marginBottom: 8 }]}>
        <Text style={[styles.itemSub, styles.flex1]}>
          🏋️ באימון {hmmss((now - session.startAt) / 1000)} · {session.sets} סטים
          {session.rests ? ` · מנוחה ממוצעת ${mmss(session.restSec / session.rests)}` : ''}
        </Text>
        <TouchableOpacity onPress={onFinish} hitSlop={8}>
          <Text style={styles.linkText}>🏁 סיים</Text>
        </TouchableOpacity>
      </View>
    ) : null;

  // ---------- render ----------

  const dialSmall = Math.min(190, width * 0.48);
  const dialBig = Math.min(320, width - 64);

  return (
    <View style={styles.card}>
      <View style={[styles.row, { alignItems: 'center', marginBottom: 4 }]}>
        <Text style={[styles.subTitle, styles.flex1, { marginBottom: 0 }]}>⏱ מנוחה בין סטים</Text>
        <TouchableOpacity onPress={() => setShowSettings(true)} hitSlop={8} style={{ paddingHorizontal: 6 }} accessibilityLabel="הגדרות מנוחה">
          <Text style={{ fontSize: 18 }}>⚙️</Text>
        </TouchableOpacity>
      </View>
      {sessionLine()}
      {running ? (
        <>
          {segLabel ? <Text style={[styles.itemTitle, { textAlign: 'center', marginBottom: 4 }]}>{segLabel}</Text> : null}
          <TouchableOpacity onPress={() => setFull(true)} activeOpacity={0.8}>
            <Dial size={dialSmall} frac={frac} color={ringColor} track={c.border}>
              {digits(dialSmall * 0.24)}
            </Dial>
          </TouchableOpacity>
          {nextBox()}
          {feelRow()}
          {controls(false)}
          <TouchableOpacity onPress={() => setFull(true)} style={{ alignSelf: 'center', marginTop: 4 }} hitSlop={8}>
            <Text style={styles.linkText}>⛶ מסך מלא</Text>
          </TouchableOpacity>
        </>
      ) : (
        <>
          {endedBanner()}
          <View style={[styles.row, { flexWrap: 'wrap' }]}>
            {presets.map((sec, i) => (
              <TouchableOpacity
                key={`${sec}-${i}`}
                style={[styles.chip, { minWidth: 56, alignItems: 'center' }]}
                onPress={() => startRest({ sec })}
                onLongPress={() => presetMenu(i)}
                delayLongPress={400}
              >
                <Text style={styles.chipText}>{restLabel(sec)}</Text>
              </TouchableOpacity>
            ))}
            <TouchableOpacity style={[styles.chip, { alignItems: 'center' }]} onPress={() => openEdit(null)}>
              <Text style={styles.chipText}>➕ זמן משלי</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.chip, { alignItems: 'center' }]} onPress={voice} accessibilityLabel="אמור כמה זמן">
              <Feather name="mic" size={16} color={c.text2} />
            </TouchableOpacity>
            <TouchableOpacity style={[styles.chip, { alignItems: 'center' }]} onPress={() => setAiTimeOpen(true)} accessibilityLabel="משפט חופשי">
              <Text style={styles.chipText}>✨</Text>
            </TouchableOpacity>
          </View>
          <View style={[styles.row, { marginTop: 4 }]}>
            <TouchableOpacity style={[styles.grayBtn, styles.flex1, { alignItems: 'center' }]} onPress={() => setShowIntervals(true)}>
              <Text style={styles.grayBtnText}>🔁 אינטרוולים</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.grayBtn, styles.flex1, { alignItems: 'center' }]} onPress={() => setShowPlates(true)}>
              <Text style={styles.grayBtnText}>🧮 פלטות</Text>
            </TouchableOpacity>
          </View>
          <Text style={styles.hintText}>
            לחיצה ארוכה על זמן: שינוי או מחיקה. עובד גם כשהמסך נעול. ב"✓" על סט ביומן המנוחה מתחילה לבד.
          </Text>
        </>
      )}

      {/* ---------- full screen ---------- */}
      <Modal visible={full} animationType="slide" onRequestClose={() => setFull(false)}>
        <View style={[s.fullRoot, frame.root]}>
          <View style={[styles.row, { alignItems: 'center' }]}>
            <Text style={[styles.subTitle, styles.flex1, { marginBottom: 0 }]} numberOfLines={1}>
              {segLabel || (meta.exerciseId ? `⏱ מנוחה · ${exName(meta.exerciseId)}` : '⏱ מנוחה')}
            </Text>
            <TouchableOpacity onPress={() => setFull(false)} hitSlop={12}>
              <Text style={styles.closeX}>✕</Text>
            </TouchableOpacity>
          </View>
          <ScrollView contentContainerStyle={{ paddingBottom: 40 }}>
            {running ? (
              <>
                <View style={{ marginVertical: 14 }}>
                  <Dial size={dialBig} frac={frac} color={ringColor} track={c.border}>
                    {settings.breathing && !meta.intervals && !paused ? <Breath size={dialBig * 0.62} color={ringColor} now={now} /> : null}
                    {digits(dialBig * 0.22)}
                  </Dial>
                </View>
                {nextBox()}
                {feelRow()}
                {controls(true)}
                <View style={[styles.row, { marginTop: 4 }]}>
                  <TouchableOpacity style={[styles.grayBtn, styles.flex1, s.ctl]} onPress={voice}>
                    <Text style={styles.grayBtnText}>🎙 פקודה בקול</Text>
                  </TouchableOpacity>
                  {settings.aiTip && meta.exerciseId ? (
                    <TouchableOpacity style={[styles.grayBtn, styles.flex1, s.ctl]} onPress={() => setTipOpen(true)}>
                      <Text style={styles.grayBtnText}>✨ טיפ לסט הבא</Text>
                    </TouchableOpacity>
                  ) : null}
                </View>
              </>
            ) : (
              <View style={{ alignItems: 'center', paddingVertical: 30 }}>
                {ended ? (
                  <>
                    <Text style={[s.digits, { fontSize: 40, color: c.success }]}>{meta.intervals ? '✅ סיימת!' : '✅ לסט הבא!'}</Text>
                    <Text style={[s.dialSub, { fontSize: 18, marginTop: 8 }]}>עברו {mmss(overtime)} מאז סוף המנוחה</Text>
                    {nextBox()}
                    <View style={[styles.row, { marginTop: 16 }]}>
                      <TouchableOpacity style={[styles.grayBtn, styles.flex1, s.ctl]} onPress={() => restAdjust(30)}>
                        <Text style={styles.grayBtnText}>+30 שנ׳ מנוחה</Text>
                      </TouchableOpacity>
                      {!meta.intervals && seg > 0 ? (
                        <TouchableOpacity style={[styles.grayBtn, styles.flex1, s.ctl]} onPress={restartRest}>
                          <Text style={styles.grayBtnText}>🔄 שוב</Text>
                        </TouchableOpacity>
                      ) : null}
                      <TouchableOpacity style={[styles.greenBtnWide, styles.flex1]} onPress={() => (restStop(), setFull(false))}>
                        <Text style={styles.whiteBtnText}>סגור</Text>
                      </TouchableOpacity>
                    </View>
                  </>
                ) : (
                  <>
                    <Text style={styles.emptyText}>אין מנוחה פעילה. בחר זמן:</Text>
                    <View style={[styles.row, { flexWrap: 'wrap', justifyContent: 'center' }]}>
                      {presets.map((sec, i) => (
                        <TouchableOpacity key={`${sec}-${i}`} style={[styles.chip, { minWidth: 64, alignItems: 'center' }]} onPress={() => startRest({ sec })}>
                          <Text style={styles.chipText}>{restLabel(sec)}</Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                  </>
                )}
              </View>
            )}
          </ScrollView>
        </View>
      </Modal>

      {/* ---------- my own time ---------- */}
      <PopupShell visible={!!edit} title={edit?.index === null ? 'זמן מנוחה משלי' : 'שינוי זמן מנוחה'} onClose={() => setEdit(null)} yellow={false}>
        {edit ? (
          <>
            <View style={styles.row}>
              <View style={styles.flex1}>
                <Text style={styles.label}>דקות</Text>
                <TextInput
                  style={[styles.input, { textAlign: 'center' }]}
                  keyboardType="number-pad"
                  value={edit.min}
                  onChangeText={(v) => setEdit({ ...edit, min: v.replace(/\D/g, '') })}
                  placeholder="0"
                  placeholderTextColor={c.muted}
                  autoFocus
                />
              </View>
              <View style={styles.flex1}>
                <Text style={styles.label}>שניות</Text>
                <TextInput
                  style={[styles.input, { textAlign: 'center' }]}
                  keyboardType="number-pad"
                  value={edit.sec}
                  onChangeText={(v) => setEdit({ ...edit, sec: v.replace(/\D/g, '') })}
                  placeholder="0"
                  placeholderTextColor={c.muted}
                />
              </View>
            </View>
            <View style={styles.row}>
              <TouchableOpacity style={[styles.greenBtnWide, styles.flex1]} onPress={() => saveEdit(false)}>
                <Text style={styles.whiteBtnText}>שמור</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.grayBtn, styles.flex1]} onPress={() => saveEdit(true)}>
                <Text style={styles.grayBtnText}>שמור והתחל</Text>
              </TouchableOpacity>
            </View>
          </>
        ) : null}
      </PopupShell>

      {/* ---------- settings ---------- */}
      <PopupShell visible={showSettings} title="⚙️ הגדרות מנוחה" onClose={() => setShowSettings(false)} yellow={false}>
        <Text style={styles.label}>בסוף המנוחה</Text>
        <Chips
          items={[
            ['both', '🔔📳 צפצוף ורטט'],
            ['beep', '🔔 צפצוף'],
            ['vibrate', '📳 רטט'],
          ]}
          value={settings.opts.sound}
          onChange={(v) => setOpt('sound', v)}
        />
        <Text style={styles.label}>עוצמה</Text>
        <Chips
          items={[
            [40, 'חלש'],
            [70, 'בינוני'],
            [100, 'חזק'],
          ]}
          value={settings.opts.volume}
          onChange={(v) => setOpt('volume', v)}
        />
        <SwitchRow label="🗣 קול בעברית" sub='"עשר שניות", "קדימה, סט 3 של סקוואט"' value={settings.opts.voice} onChange={(v) => setOpt('voice', v)} />
        {settings.opts.voice ? (
          <SwitchRow label="🎧 קול רק כשאוזניות מחוברות" value={settings.opts.voiceHp} onChange={(v) => setOpt('voiceHp', v)} />
        ) : null}
        <SwitchRow label="⏳ אזהרה 10 שניות לפני הסוף" value={settings.opts.warn} onChange={(v) => setOpt('warn', v)} />
        <SwitchRow label="3-2-1 צפצופים לפני הסוף" value={settings.opts.count} onChange={(v) => setOpt('count', v)} />
        <SwitchRow
          label="🔒 שעון חי במסך הנעילה"
          sub="התראה עם הזמן שנשאר ו-+15 / דלג. מופיעה רק בזמן מנוחה."
          value={settings.opts.notif}
          onChange={(v) => setOpt('notif', v)}
        />
        <TouchableOpacity style={[styles.grayBtn, { alignItems: 'center', marginBottom: 12 }]} onPress={() => GeoAlarm.restPreview(settings.opts)}>
          <Text style={styles.grayBtnText}>🔊 נסה את הצליל</Text>
        </TouchableOpacity>
        <Text style={styles.hintText}>מוזיקה שמתנגנת לא נעצרת – רק יורדת לרגע בזמן הצפצוף או הקול. עם אוזניות הצליל הולך לאוזניות.</Text>

        <Text style={[styles.label, { marginTop: 10 }]}>המטרה שלי (זמן מנוחה לתרגיל שאין לו זמן משלו)</Text>
        <Chips
          items={(['strength', 'hypertrophy', 'endurance'] as RestGoal[]).map((g) => [g, GOAL_LABEL[g]] as [RestGoal, string])}
          value={settings.goal}
          onChange={(v) => persistSettings({ ...settings, goal: v })}
        />
        {GOAL_HINT[settings.goal] ? <Text style={[styles.hintText, { marginTop: -6 }]}>{GOAL_HINT[settings.goal]}</Text> : null}
        <Text style={styles.label}>מנוחה נוספת אחרי הסט האחרון של תרגיל</Text>
        <Chips
          items={[
            [0, 'בלי'],
            [30, '+30 שנ׳'],
            [60, '+דקה'],
            [90, '+1:30'],
          ]}
          value={settings.transitionExtra}
          onChange={(v) => persistSettings({ ...settings, transitionExtra: v })}
        />
        <SwitchRow label='✓ על סט מתחיל מנוחה לבד' value={settings.autoStart} onChange={(v) => persistSettings({ ...settings, autoStart: v })} />
        <SwitchRow
          label='"איך היה הסט?" משנה את המנוחה'
          sub="קל: קצת פחות מנוחה. קשה: יותר מנוחה."
          value={settings.adaptive}
          onChange={(v) => persistSettings({ ...settings, adaptive: v })}
        />
        <Text style={styles.label}>💧 תזכורת לשתות מים</Text>
        <Chips
          items={[
            [0, 'כבוי'],
            [6, 'כל 6 סטים'],
            [10, 'כל 10'],
            [15, 'כל 15'],
          ]}
          value={settings.waterEvery}
          onChange={(v) => persistSettings({ ...settings, waterEvery: v })}
        />
        <Text style={styles.label}>מסך מלא</Text>
        <SwitchRow label="💡 המסך לא נכבה" value={settings.keepAwake} onChange={(v) => persistSettings({ ...settings, keepAwake: v })} />
        <SwitchRow label="🫁 נשימה מודרכת" sub="עיגול שגדל (שאיפה 4) וקטן (נשיפה 6)" value={settings.breathing} onChange={(v) => persistSettings({ ...settings, breathing: v })} />
        <SwitchRow label="✨ כפתור טיפ לסט הבא" value={settings.aiTip} onChange={(v) => persistSettings({ ...settings, aiTip: v })} />
        <Text style={styles.label}>משקל המוט (למחשבון הפלטות)</Text>
        <Chips
          items={[
            [20, '20 ק״ג'],
            [15, '15 ק״ג'],
            [10, '10 ק״ג'],
            [0, 'בלי מוט'],
          ]}
          value={settings.barKg}
          onChange={(v) => persistSettings({ ...settings, barKg: v })}
        />
      </PopupShell>

      <IntervalsPopup visible={showIntervals} onClose={() => setShowIntervals(false)} onStarted={() => (setShowIntervals(false), setFull(true))} />
      <PlatesPopup visible={showPlates} bar={settings.barKg} onClose={() => setShowPlates(false)} />

      <AiAskPopup
        visible={aiTimeOpen}
        title="✨ מנוחה במשפט"
        placeholder='למשל: "מנוחה של כוח", "שתי דקות וחצי"'
        hint="כתוב או אמור כמה לנוח, והמנוחה מתחילה."
        onClose={() => setAiTimeOpen(false)}
        run={async (text) => {
          const secs = parseDuration(text) ?? (await aiDuration(text));
          setAiTimeOpen(false);
          await startRest({ sec: secs });
        }}
      />
      <AiAnswerPopup
        visible={tipOpen}
        title="✨ טיפ לסט הבא"
        onClose={() => setTipOpen(false)}
        run={() => aiRestTip(exName(meta.nextExerciseId ?? meta.exerciseId ?? ''), meta.next)}
      />
    </View>
  );
}

export const plateText = (weight: number, bar: number) => {
  const p = platesFor(weight, bar);
  if (!p) return '';
  const side = p.side.map((x) => String(x)).join(' + ');
  return `${weight} ק״ג = ${bar ? `מוט ${bar} + ` : ''}בכל צד: ${side || '—'}${p.rest > 0 ? ` (חסר ${p.rest} בכל צד)` : ''}`;
};

/** Breathing guide: grows for 4 seconds (in), shrinks for 6 (out). */
function Breath({ size, color, now }: { size: number; color: string; now: number }) {
  const scale = useRef(new Animated.Value(0.55)).current;
  const t0 = useRef(Date.now()).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(scale, { toValue: 1, duration: 4000, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
        Animated.timing(scale, { toValue: 0.55, duration: 6000, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [scale]);
  const inhale = (now - t0) % 10000 < 4000;
  return (
    <>
      <Animated.View
        style={{
          position: 'absolute',
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: color,
          opacity: 0.13,
          transform: [{ scale }],
        }}
      />
      <Text style={{ position: 'absolute', bottom: size * 0.18, color, fontWeight: '700', fontSize: 14 }}>{inhale ? 'שאיפה…' : 'נשיפה…'}</Text>
    </>
  );
}

function IntervalsPopup({ visible, onClose, onStarted }: { visible: boolean; onClose: () => void; onStarted: () => void }) {
  const styles = useAppStyles();
  const c = useTheme();
  const [emom, setEmom] = useState('10');
  const [work, setWork] = useState('40');
  const [rest, setRest] = useState('20');
  const [rounds, setRounds] = useState('6');
  const n = (x: string, min: number, max: number) => Math.max(min, Math.min(max, parseInt(x || '0', 10) || 0));
  const input = (value: string, set: (v: string) => void, label: string) => (
    <View style={styles.flex1}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        style={[styles.input, { textAlign: 'center' }]}
        keyboardType="number-pad"
        value={value}
        onChangeText={(v) => set(v.replace(/\D/g, ''))}
        placeholderTextColor={c.muted}
      />
    </View>
  );
  const go = async (name: string, segs: ReturnType<typeof tabataSegs>, say: string) => {
    await startIntervals(name, segs, say);
    onStarted();
  };
  return (
    <PopupShell visible={visible} title="🔁 אינטרוולים" onClose={onClose} yellow={false}>
      <Text style={styles.itemTitle}>טבטה</Text>
      <Text style={styles.itemSub}>20 שניות עבודה, 10 מנוחה, 8 סבבים (4 דקות)</Text>
      <TouchableOpacity style={[styles.greenBtnWide, { marginVertical: 8 }]} onPress={() => go('🔁 טבטה', tabataSegs(), 'טבטה. מתכוננים')}>
        <Text style={styles.whiteBtnText}>▶ התחל טבטה</Text>
      </TouchableOpacity>

      <Text style={[styles.itemTitle, { marginTop: 10 }]}>EMOM – כל דקה על הדקה</Text>
      <Text style={styles.itemSub}>בתחילת כל דקה עושים את הסט, ונחים עד סוף הדקה.</Text>
      <View style={styles.row}>{input(emom, setEmom, 'כמה דקות')}</View>
      <TouchableOpacity style={[styles.greenBtnWide, { marginBottom: 8 }]} onPress={() => go('🔁 EMOM', emomSegs(n(emom, 1, 60)), 'אמום. מתכוננים')}>
        <Text style={styles.whiteBtnText}>▶ התחל EMOM</Text>
      </TouchableOpacity>

      <Text style={[styles.itemTitle, { marginTop: 10 }]}>משלי (HIIT)</Text>
      <View style={styles.row}>
        {input(work, setWork, 'עבודה (שנ׳)')}
        {input(rest, setRest, 'מנוחה (שנ׳)')}
        {input(rounds, setRounds, 'סבבים')}
      </View>
      <TouchableOpacity
        style={styles.greenBtnWide}
        onPress={() => go('🔁 אינטרוולים', intervalSegs(n(work, 5, 600), n(rest, 0, 600), n(rounds, 1, 50), 'אינטרוולים'), 'מתכוננים')}
      >
        <Text style={styles.whiteBtnText}>▶ התחל</Text>
      </TouchableOpacity>
      <Text style={styles.hintText}>יש 10 שניות להתכונן. בכל מעבר יש צפצוף והקול אומר "עבודה" או "מנוחה". עובד גם כשהמסך נעול.</Text>
    </PopupShell>
  );
}

function PlatesPopup({ visible, bar, onClose }: { visible: boolean; bar: number; onClose: () => void }) {
  const styles = useAppStyles();
  const c = useTheme();
  const [w, setW] = useState('');
  const weight = parseFloat(w.replace(',', '.'));
  const p = Number.isFinite(weight) ? platesFor(weight, bar) : null;
  return (
    <PopupShell visible={visible} title="🧮 מחשבון פלטות" onClose={onClose} yellow={false}>
      <Text style={styles.label}>המשקל הכולל (ק״ג)</Text>
      <TextInput
        style={[styles.input, { textAlign: 'center', fontSize: 20 }]}
        keyboardType="decimal-pad"
        value={w}
        onChangeText={setW}
        placeholder="80"
        placeholderTextColor={c.muted}
        autoFocus
      />
      {p ? (
        <>
          <Text style={[styles.itemTitle, { marginTop: 6 }]}>בכל צד של המוט:</Text>
          <View style={[styles.row, { flexWrap: 'wrap', marginTop: 6 }]}>
            {p.side.map((x, i) => (
              <View key={i} style={[styles.chip, styles.chipActive]}>
                <Text style={[styles.chipText, styles.chipTextActive]}>{x}</Text>
              </View>
            ))}
          </View>
          {p.rest > 0 ? <Text style={styles.hintText}>אי אפשר להגיע בדיוק – חסר {p.rest} ק״ג בכל צד.</Text> : null}
        </>
      ) : w ? (
        <Text style={styles.hintText}>{bar ? `המשקל צריך להיות יותר מהמוט (${bar} ק״ג).` : 'כתוב משקל.'}</Text>
      ) : null}
      <Text style={styles.hintText}>{bar ? `לפי מוט של ${bar} ק״ג (אפשר לשנות בהגדרות ⚙️).` : 'בלי מוט (אפשר לשנות בהגדרות ⚙️).'}</Text>
    </PopupShell>
  );
}

function makeStyles(c: ReturnType<typeof useTheme>) {
  return StyleSheet.create({
    digits: { fontWeight: '300', textAlign: 'center', fontVariant: ['tabular-nums'] },
    dialSub: { color: c.muted, fontSize: 12.5, textAlign: 'center', marginTop: -2 },
    nextBox: { backgroundColor: c.subtle, borderRadius: 14, padding: 10, marginVertical: 8, gap: 2, alignSelf: 'stretch' },
    endedBox: { flexDirection: 'row', alignItems: 'center', backgroundColor: c.okBg, borderRadius: 14, padding: 10, marginBottom: 10 },
    ctl: { alignItems: 'center', paddingHorizontal: 4 },
    ctlBig: { fontSize: 18, fontWeight: '700' },
    fullRoot: { flex: 1, backgroundColor: c.bg, padding: 16 },
  });
}
