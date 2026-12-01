import React, { useEffect, useMemo, useState } from 'react';
import { Alert, Linking, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, Vibration, View } from 'react-native';
import { useAppStyles } from './appStyles';
import { useTheme } from './theme';
import { PopupShell, confirm } from './ui';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AiAnswerPopup } from './AiUI';
import { AiPlanDay, aiProgress, aiWorkoutPlan } from './aiTools';
import { DAY_LETTERS, parseYMD } from './pickers';
import {
  Exercise,
  WorkoutEntry,
  WorkoutGroup,
  WorkoutLink,
  WorkoutSet,
  loadExercises,
  loadGroups,
  loadWorkoutLog,
  loadRestPresets,
  localDateString,
  newId,
  saveExercises,
  saveRestPresets,
  saveWorkoutLog,
} from './storage';

const MONTHS = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'];
const restLabel = (s: number) => (s % 60 === 0 ? `${s / 60} דק׳` : s > 60 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : `${s} שנ׳`);

/** "12.5" / "12,5" → 12.5; empty or bad → undefined */
function num(s: string): number | undefined {
  const v = parseFloat(s.replace(',', '.'));
  return Number.isFinite(v) && v > 0 ? v : undefined;
}
const fmtNum = (n: number) => (Math.round(n * 10) / 10).toString();

/** "3×10 · 12 ק״ג" when all sets match, otherwise each set. */
export function setsSummary(sets: WorkoutSet[]): string {
  if (!sets.length) return '';
  const w0 = sets[0].weight ?? 0;
  if (sets.every((s) => s.reps === sets[0].reps && (s.weight ?? 0) === w0)) {
    return `${sets.length}×${sets[0].reps}${w0 ? ` · ${fmtNum(w0)} ק״ג` : ''}`;
  }
  return sets.map((s) => (s.weight ? `${s.reps}×${fmtNum(s.weight)} ק״ג` : `${s.reps}`)).join(' · ');
}

const shortDate = (ymd: string) => {
  const d = parseYMD(ymd);
  return d ? `${d.getDate()}/${d.getMonth() + 1}` : ymd;
};

function dayTitle(ymd: string): string {
  const today = localDateString();
  if (ymd === today) return 'היום';
  const y = new Date();
  y.setDate(y.getDate() - 1);
  if (ymd === localDateString(y)) return 'אתמול';
  const d = parseYMD(ymd);
  return d ? `יום ${DAY_LETTERS[d.getDay()]}׳, ${shortDate(ymd)}` : ymd;
}

type SetDraft = { reps: string; weight: string };
type LogDraft = { exerciseId: string; date: string; sets: SetDraft[]; note: string; entryId?: string; fromLast: boolean };
type ExDraft = { id?: string; name: string; videoId?: string };

// ---------------------------------------------------------------- rest timer

function RestTimer({ active, dataVersion }: { active: boolean; dataVersion: number }) {
  const styles = useAppStyles();
  const c = useTheme();
  const [endAt, setEndAt] = useState<number | null>(null);
  const [now, setNow] = useState(Date.now());
  const [ended, setEnded] = useState(false);
  const [presets, setPresets] = useState<number[]>([]);
  const [edit, setEdit] = useState<{ index: number | null; min: string; sec: string } | null>(null);

  useEffect(() => {
    loadRestPresets().then(setPresets);
  }, [dataVersion]);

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
    const total = (parseInt(edit.min || '0', 10) || 0) * 60 + (parseInt(edit.sec || '0', 10) || 0);
    if (total < 5 || total > 3600) {
      Alert.alert('זמן לא תקין', 'בחר זמן בין 5 שניות לשעה.');
      return;
    }
    let next = edit.index === null ? [...presets, total] : presets.map((x, j) => (j === edit.index ? total : x));
    next = [...new Set(next)].sort((a, b) => a - b);
    persistPresets(next);
    setEdit(null);
    if (andStart) start(total);
  };

  // Fires the vibration even while the tab is hidden (the app has to be open).
  useEffect(() => {
    if (!endAt) return;
    const t = setTimeout(() => {
      // Coming back to the app long after the end: don't buzz late.
      if (Date.now() - endAt < 5000) Vibration.vibrate([0, 600, 250, 600, 250, 600]);
      setEndAt(null);
      setEnded(true);
    }, Math.max(0, endAt - Date.now()));
    return () => clearTimeout(t);
  }, [endAt]);

  // The countdown only redraws while it's on screen.
  useEffect(() => {
    if (!endAt || !active) return;
    setNow(Date.now());
    const i = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(i);
  }, [endAt, active]);

  const start = (sec: number) => {
    setEnded(false);
    setNow(Date.now());
    setEndAt(Date.now() + sec * 1000);
  };
  const left = endAt ? Math.max(0, Math.ceil((endAt - now) / 1000)) : 0;

  return (
    <View style={styles.card}>
      <Text style={styles.subTitle}>⏱ מנוחה בין סטים</Text>
      {endAt ? (
        <>
          <Text style={[styles.timerText, { color: c.text }]}>
            {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}
          </Text>
          <View style={styles.row}>
            <TouchableOpacity style={[styles.grayBtn, styles.flex1]} onPress={() => setEndAt((e) => (e ? e + 15000 : e))}>
              <Text style={styles.grayBtnText}>+15 שנ׳</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.grayBtn, styles.flex1]} onPress={() => setEndAt(null)}>
              <Text style={styles.grayBtnText}>עצור</Text>
            </TouchableOpacity>
          </View>
        </>
      ) : (
        <>
          {ended ? <Text style={[styles.itemTitle, { marginBottom: 8 }]}>✅ המנוחה נגמרה – לסט הבא!</Text> : null}
          <View style={[styles.row, { flexWrap: 'wrap' }]}>
            {presets.map((sec, i) => (
              <TouchableOpacity
                key={`${sec}-${i}`}
                style={[styles.chip, { minWidth: 56, alignItems: 'center' }]}
                onPress={() => start(sec)}
                onLongPress={() => presetMenu(i)}
                delayLongPress={400}
              >
                <Text style={styles.chipText}>{restLabel(sec)}</Text>
              </TouchableOpacity>
            ))}
            <TouchableOpacity style={[styles.chip, { alignItems: 'center' }]} onPress={() => openEdit(null)}>
              <Text style={styles.chipText}>➕ זמן משלי</Text>
            </TouchableOpacity>
          </View>
          <Text style={styles.hintText}>לחיצה ארוכה על זמן: שינוי או מחיקה. בסוף המנוחה הטלפון ירטוט (כשהאפליקציה פתוחה).</Text>
        </>
      )}
      <PopupShell
        visible={!!edit}
        title={edit?.index === null ? 'זמן מנוחה משלי' : 'שינוי זמן מנוחה'}
        onClose={() => setEdit(null)}
        yellow={false}
      >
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
    </View>
  );
}

// ---------------------------------------------------------------- main pane

export default function TrainingPane({ active, dataVersion }: { active: boolean; dataVersion: number }) {
  const styles = useAppStyles();
  const c = useTheme();
  const s = useMemo(() => makeStyles(c), [c]);
  const [exercises, setExercises] = useState<Exercise[]>([]);
  const [log, setLog] = useState<WorkoutEntry[]>([]);
  const [groups, setGroups] = useState<WorkoutGroup[]>([]);
  const [date, setDate] = useState(localDateString());
  const [month, setMonth] = useState(() => {
    const d = new Date();
    return { y: d.getFullYear(), m: d.getMonth() };
  });
  const [newName, setNewName] = useState('');
  const [logDraft, setLogDraft] = useState<LogDraft | null>(null);
  const [exDraft, setExDraft] = useState<ExDraft | null>(null);
  const [pickVideo, setPickVideo] = useState(false);
  const [videoQuery, setVideoQuery] = useState('');
  const [graphId, setGraphId] = useState<string | null>(null);
  // ✨ AI: weekly plan (kept on the phone) and progress analysis of one exercise
  const [plan, setPlan] = useState<AiPlanDay[] | null>(null);
  const [planAsk, setPlanAsk] = useState(false);
  const [progressOf, setProgressOf] = useState<string | null>(null);
  useEffect(() => {
    AsyncStorage.getItem(AI_PLAN_KEY)
      .then((x) => setPlan(x ? JSON.parse(x) : null))
      .catch(() => {});
  }, [dataVersion]);
  const savePlan = (p: AiPlanDay[] | null) => {
    setPlan(p);
    (p ? AsyncStorage.setItem(AI_PLAN_KEY, JSON.stringify(p)) : AsyncStorage.removeItem(AI_PLAN_KEY)).catch(() => {});
  };

  useEffect(() => {
    (async () => {
      setExercises(await loadExercises());
      setLog(await loadWorkoutLog());
    })();
  }, [dataVersion]);

  // Videos can change in the other sub-tab: refresh when this one is shown.
  useEffect(() => {
    if (!active) return;
    loadGroups().then((g) => setGroups(g ?? []));
  }, [active, dataVersion]);

  const persistEx = (next: Exercise[]) => {
    setExercises(next);
    saveExercises(next);
  };
  const persistLog = (next: WorkoutEntry[]) => {
    setLog(next);
    saveWorkoutLog(next);
  };

  const videos = useMemo(() => {
    const m = new Map<string, { v: WorkoutLink; where: string }>();
    for (const g of groups) for (const sb of g.subs) for (const v of sb.videos) m.set(v.id, { v, where: `${g.name} › ${sb.name}` });
    return m;
  }, [groups]);

  const byExercise = useMemo(() => {
    const m = new Map<string, WorkoutEntry[]>();
    for (const e of log) {
      const arr = m.get(e.exerciseId) ?? [];
      arr.push(e);
      m.set(e.exerciseId, arr);
    }
    for (const arr of m.values()) arr.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.at - b.at));
    return m;
  }, [log]);

  const trainedDays = useMemo(() => new Set(log.map((e) => e.date)), [log]);
  const dayEntries = log.filter((e) => e.date === date).sort((a, b) => a.at - b.at);
  const exName = (id: string) => exercises.find((x) => x.id === id)?.name ?? 'תרגיל שנמחק';

  // This week (Sunday to Saturday) and the shown month.
  const weekCount = useMemo(() => {
    const d = new Date();
    d.setDate(d.getDate() - d.getDay());
    const start = localDateString(d);
    const today = localDateString();
    return [...trainedDays].filter((x) => x >= start && x <= today).length;
  }, [trainedDays]);
  const monthPrefix = `${month.y}-${String(month.m + 1).padStart(2, '0')}-`;
  const monthCount = [...trainedDays].filter((x) => x.startsWith(monthPrefix)).length;

  const openVideo = async (videoId?: string) => {
    const v = videoId ? videos.get(videoId)?.v : undefined;
    if (!v) {
      Alert.alert('הסרטון לא נמצא', 'ייתכן שהסרטון נמחק מהסרטונים. אפשר לחבר סרטון אחר בעריכת התרגיל.');
      return;
    }
    try {
      await Linking.openURL(v.url);
    } catch {
      Alert.alert('קישור לא תקין', 'לא ניתן לפתוח את הקישור.');
    }
  };

  // ---------- exercises ----------

  const addExercise = () => {
    const name = newName.trim();
    if (!name) return;
    if (exercises.some((x) => x.name === name)) {
      Alert.alert('כבר קיים', `התרגיל "${name}" כבר ברשימה.`);
      return;
    }
    persistEx([...exercises, { id: newId(), name, createdAt: Date.now() }]);
    setNewName('');
  };

  const saveExercise = () => {
    if (!exDraft?.id) return;
    const name = exDraft.name.trim();
    if (!name) {
      Alert.alert('חסר שם', 'כתוב שם לתרגיל.');
      return;
    }
    persistEx(exercises.map((x) => (x.id === exDraft.id ? { ...x, name, videoId: exDraft.videoId } : x)));
    setExDraft(null);
    setPickVideo(false);
  };

  const deleteExercise = () => {
    const id = exDraft?.id;
    if (!id) return;
    const n = byExercise.get(id)?.length ?? 0;
    confirm('מחיקת תרגיל', n ? `למחוק את התרגיל ואת ${n} הרישומים שלו ביומן?` : 'למחוק את התרגיל?', 'מחק', () => {
      persistEx(exercises.filter((x) => x.id !== id));
      if (n) persistLog(log.filter((e) => e.exerciseId !== id));
      setExDraft(null);
      setPickVideo(false);
    });
  };

  // ---------- log ----------

  const openLog = (exerciseId: string, forDate: string) => {
    const existing = log.find((e) => e.exerciseId === exerciseId && e.date === forDate);
    const toDraft = (sets: WorkoutSet[]) => sets.map((x) => ({ reps: String(x.reps), weight: x.weight ? fmtNum(x.weight) : '' }));
    if (existing) {
      setLogDraft({ exerciseId, date: forDate, sets: toDraft(existing.sets), note: existing.note ?? '', entryId: existing.id, fromLast: false });
      return;
    }
    const prev = (byExercise.get(exerciseId) ?? []).filter((e) => e.date < forDate).pop();
    setLogDraft({
      exerciseId,
      date: forDate,
      sets: prev ? toDraft(prev.sets) : [{ reps: '', weight: '' }],
      note: '',
      fromLast: !!prev,
    });
  };

  const updateSet = (i: number, patch: Partial<SetDraft>) =>
    setLogDraft((d) => (d ? { ...d, sets: d.sets.map((x, j) => (j === i ? { ...x, ...patch } : x)) } : d));

  const saveLog = () => {
    if (!logDraft) return;
    const sets: WorkoutSet[] = [];
    for (const x of logDraft.sets) {
      const reps = num(x.reps);
      if (!reps) continue;
      const weight = num(x.weight);
      sets.push(weight ? { reps: Math.round(reps), weight } : { reps: Math.round(reps) });
    }
    if (!sets.length) {
      Alert.alert('אין סטים', 'כתוב כמה חזרות עשית לפחות בסט אחד.');
      return;
    }
    const note = logDraft.note.trim() || undefined;
    const rest = log.filter((e) => e.id !== logDraft.entryId);
    persistLog([
      ...rest,
      { id: logDraft.entryId ?? newId(), date: logDraft.date, exerciseId: logDraft.exerciseId, sets, note, at: Date.now() },
    ]);
    setLogDraft(null);
  };

  const deleteLog = () => {
    const id = logDraft?.entryId;
    if (!id) return;
    confirm('מחיקת רישום', 'למחוק את הרישום הזה מהיומן?', 'מחק', () => {
      persistLog(log.filter((e) => e.id !== id));
      setLogDraft(null);
    });
  };

  // ---------- calendar ----------

  const shiftMonth = (delta: number) =>
    setMonth(({ y, m }) => {
      const d = new Date(y, m + delta, 1);
      return { y: d.getFullYear(), m: d.getMonth() };
    });

  const calendar = () => {
    const first = new Date(month.y, month.m, 1).getDay();
    const days = new Date(month.y, month.m + 1, 0).getDate();
    const cells: (number | null)[] = [...Array(first).fill(null), ...Array.from({ length: days }, (_, i) => i + 1)];
    while (cells.length % 7) cells.push(null);
    const rows: (number | null)[][] = [];
    for (let i = 0; i < cells.length; i += 7) rows.push(cells.slice(i, i + 7));
    const today = localDateString();
    return (
      <View style={styles.card}>
        <View style={s.monthRow}>
          <TouchableOpacity style={s.monthBtn} onPress={() => shiftMonth(-1)} accessibilityLabel="חודש קודם">
            <Text style={s.monthBtnText}>›</Text>
          </TouchableOpacity>
          <Text style={[styles.subTitle, { marginBottom: 0 }]}>
            {MONTHS[month.m]} {month.y}
          </Text>
          <TouchableOpacity style={s.monthBtn} onPress={() => shiftMonth(1)} accessibilityLabel="חודש הבא">
            <Text style={s.monthBtnText}>‹</Text>
          </TouchableOpacity>
        </View>
        <View style={s.weekRow}>
          {DAY_LETTERS.map((l) => (
            <Text key={l} style={s.weekLetter}>
              {l}
            </Text>
          ))}
        </View>
        {rows.map((r, ri) => (
          <View key={ri} style={s.weekRow}>
            {r.map((d, di) => {
              if (!d) return <View key={di} style={s.cell} />;
              const ymd = `${monthPrefix}${String(d).padStart(2, '0')}`;
              const trained = trainedDays.has(ymd);
              const sel = ymd === date;
              return (
                <TouchableOpacity key={di} style={s.cell} onPress={() => setDate(ymd)}>
                  <View style={[s.dayDot, trained && s.dayTrained, sel && s.daySelected]}>
                    <Text style={[s.dayText, trained && s.dayTextTrained, ymd === today && s.dayToday]}>{d}</Text>
                  </View>
                </TouchableOpacity>
              );
            })}
          </View>
        ))}
        <Text style={[styles.itemSub, { marginTop: 8, textAlign: 'center' }]}>
          השבוע: {weekCount} ימי אימון · ב{MONTHS[month.m]}: {monthCount}
        </Text>
      </View>
    );
  };

  // ---------- graph ----------

  const graphPopup = () => {
    const ex = exercises.find((x) => x.id === graphId);
    const entries = graphId ? byExercise.get(graphId) ?? [] : [];
    const byWeight = entries.some((e) => e.sets.some((x) => x.weight));
    const value = (e: WorkoutEntry) =>
      byWeight ? Math.max(0, ...e.sets.map((x) => x.weight ?? 0)) : e.sets.reduce((a, x) => a + x.reps, 0);
    const shown = entries.slice(-30);
    const max = Math.max(1, ...shown.map(value));
    const best = entries.reduce<WorkoutEntry | null>((b, e) => (!b || value(e) > value(b) ? e : b), null);
    return (
      <PopupShell visible={!!graphId} title={`📈 ${ex?.name ?? ''}`} onClose={() => setGraphId(null)} yellow={false}>
        {entries.length === 0 ? (
          <Text style={styles.emptyText}>עדיין אין רישומים לתרגיל הזה.</Text>
        ) : (
          <>
            <Text style={styles.label}>{byWeight ? 'המשקל הכבד ביותר בכל אימון (ק״ג)' : 'סך החזרות בכל אימון'}</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.chart}>
              {shown.map((e) => (
                <View key={e.id} style={s.barCol}>
                  <Text style={s.barValue}>{fmtNum(value(e))}</Text>
                  <View style={[s.bar, { height: Math.max(4, (value(e) / max) * 120) }]} />
                  <Text style={s.barDate}>{shortDate(e.date)}</Text>
                </View>
              ))}
            </ScrollView>
            <Text style={styles.itemSub}>
              {entries.length} אימונים
              {best ? ` · שיא: ${fmtNum(value(best))}${byWeight ? ' ק״ג' : ' חזרות'} (${shortDate(best.date)})` : ''}
            </Text>
            <TouchableOpacity style={[styles.grayBtn, { marginTop: 10 }]} onPress={() => (setGraphId(null), setProgressOf(ex?.id ?? null))}>
              <Text style={styles.grayBtnText}>✨ נתח את ההתקדמות</Text>
            </TouchableOpacity>
            <Text style={[styles.label, { marginTop: 14 }]}>היסטוריה</Text>
            {[...entries].reverse().map((e) => (
              <TouchableOpacity
                key={e.id}
                style={s.histRow}
                onPress={() => {
                  setGraphId(null);
                  openLog(e.exerciseId, e.date);
                }}
              >
                <Text style={[styles.itemSub, { width: 52 }]}>{shortDate(e.date)}</Text>
                <View style={styles.flex1}>
                  <Text style={styles.itemTitle}>{setsSummary(e.sets)}</Text>
                  {e.note ? <Text style={styles.itemSub}>{e.note}</Text> : null}
                </View>
              </TouchableOpacity>
            ))}
          </>
        )}
      </PopupShell>
    );
  };

  // ---------- popups ----------

  const logPopup = () => {
    const ex = exercises.find((x) => x.id === logDraft?.exerciseId);
    return (
      <PopupShell
        visible={!!logDraft}
        title={`${ex?.name ?? ''} · ${logDraft ? dayTitle(logDraft.date) : ''}`}
        onClose={() => setLogDraft(null)}
        yellow={false}
        footer={
          <View style={[styles.row, { marginBottom: 0 }]}>
            <TouchableOpacity style={[styles.greenBtnWide, styles.flex1]} onPress={saveLog}>
              <Text style={styles.whiteBtnText}>שמור</Text>
            </TouchableOpacity>
            {logDraft?.entryId ? (
              <TouchableOpacity style={styles.redBtn} onPress={deleteLog}>
                <Text style={styles.dangerBtnText}>מחק</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        }
      >
        {logDraft ? (
          <>
            {logDraft.fromLast ? <Text style={styles.hintText}>מולא לפי הפעם הקודמת – שנה מה שצריך.</Text> : null}
            {ex?.videoId ? (
              <TouchableOpacity onPress={() => openVideo(ex.videoId)} style={{ marginBottom: 8 }}>
                <Text style={styles.linkText}>🎬 איך עושים את התרגיל</Text>
              </TouchableOpacity>
            ) : null}
            <View style={[styles.row, { marginBottom: 2 }]}>
              <Text style={[styles.label, { width: 44 }]}>סט</Text>
              <Text style={[styles.label, styles.flex1]}>חזרות</Text>
              <Text style={[styles.label, styles.flex1]}>משקל (ק״ג)</Text>
              <View style={{ width: 36 }} />
            </View>
            {logDraft.sets.map((x, i) => (
              <View key={i} style={styles.row}>
                <Text style={[styles.itemTitle, { width: 44, textAlign: 'center' }]}>{i + 1}</Text>
                <TextInput
                  style={[styles.input, styles.flex1, styles.noMargin, { textAlign: 'center' }]}
                  keyboardType="number-pad"
                  value={x.reps}
                  onChangeText={(t) => updateSet(i, { reps: t })}
                  placeholder="10"
                  placeholderTextColor={c.muted}
                />
                <TextInput
                  style={[styles.input, styles.flex1, styles.noMargin, { textAlign: 'center' }]}
                  keyboardType="decimal-pad"
                  value={x.weight}
                  onChangeText={(t) => updateSet(i, { weight: t })}
                  placeholder="—"
                  placeholderTextColor={c.muted}
                />
                <TouchableOpacity
                  style={[styles.iconBtn, { width: 36 }]}
                  onPress={() =>
                    setLogDraft((d) => (d && d.sets.length > 1 ? { ...d, sets: d.sets.filter((_, j) => j !== i) } : d))
                  }
                  accessibilityLabel="הסר סט"
                >
                  <Text style={styles.iconBtnText}>✕</Text>
                </TouchableOpacity>
              </View>
            ))}
            <TouchableOpacity
              style={[styles.grayBtn, { marginBottom: 10 }]}
              onPress={() =>
                setLogDraft((d) => (d ? { ...d, sets: [...d.sets, { ...(d.sets[d.sets.length - 1] ?? { reps: '', weight: '' }) }] } : d))
              }
            >
              <Text style={styles.grayBtnText}>➕ הוסף סט</Text>
            </TouchableOpacity>
            <Text style={styles.hintText}>בלי משקל (משקל גוף)? השאר ריק.</Text>
            <TextInput
              style={styles.input}
              value={logDraft.note}
              onChangeText={(t) => setLogDraft((d) => (d ? { ...d, note: t } : d))}
              placeholder="הערה (לא חובה)"
              placeholderTextColor={c.muted}
            />
          </>
        ) : null}
      </PopupShell>
    );
  };

  const exercisePopup = () => {
    const linked = exDraft?.videoId ? videos.get(exDraft.videoId) : undefined;
    const q = videoQuery.trim();
    const list = [...videos.values()].filter(({ v, where }) => !q || v.title.includes(q) || where.includes(q)).slice(0, 40);
    return (
      <PopupShell
        visible={!!exDraft}
        title="עריכת תרגיל"
        onClose={() => {
          setExDraft(null);
          setPickVideo(false);
        }}
        yellow={false}
        footer={
          <View style={[styles.row, { marginBottom: 0 }]}>
            <TouchableOpacity style={[styles.greenBtnWide, styles.flex1]} onPress={saveExercise}>
              <Text style={styles.whiteBtnText}>שמור</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.redBtn} onPress={deleteExercise}>
              <Text style={styles.dangerBtnText}>מחק</Text>
            </TouchableOpacity>
          </View>
        }
      >
        {exDraft ? (
          <>
            <Text style={styles.label}>שם התרגיל</Text>
            <TextInput
              style={styles.input}
              value={exDraft.name}
              onChangeText={(t) => setExDraft({ ...exDraft, name: t })}
              placeholderTextColor={c.muted}
            />
            <Text style={styles.label}>סרטון שמראה איך עושים</Text>
            {exDraft.videoId ? (
              <View style={s.linkedRow}>
                <TouchableOpacity style={styles.flex1} onPress={() => openVideo(exDraft.videoId)}>
                  <Text style={styles.itemTitle} numberOfLines={2}>
                    🎬 {linked?.v.title ?? 'הסרטון נמחק'}
                  </Text>
                  {linked ? <Text style={styles.itemSub}>{linked.where}</Text> : null}
                </TouchableOpacity>
                <TouchableOpacity style={styles.iconBtn} onPress={() => setExDraft({ ...exDraft, videoId: undefined })} accessibilityLabel="נתק סרטון">
                  <Text style={styles.iconBtnText}>✕</Text>
                </TouchableOpacity>
              </View>
            ) : null}
            {!pickVideo ? (
              <TouchableOpacity style={styles.grayBtn} onPress={() => setPickVideo(true)}>
                <Text style={styles.grayBtnText}>{exDraft.videoId ? 'החלף סרטון' : '🎬 חבר סרטון מהסרטונים שלי'}</Text>
              </TouchableOpacity>
            ) : videos.size === 0 ? (
              <Text style={styles.emptyText}>עדיין אין סרטונים. אפשר להוסיף בלשונית "סרטונים".</Text>
            ) : (
              <>
                <TextInput
                  style={styles.input}
                  value={videoQuery}
                  onChangeText={setVideoQuery}
                  placeholder="חיפוש סרטון…"
                  placeholderTextColor={c.muted}
                />
                {list.map(({ v, where }) => (
                  <TouchableOpacity
                    key={v.id}
                    style={[s.histRow, v.id === exDraft.videoId && { backgroundColor: c.subtle }]}
                    onPress={() => {
                      setExDraft({ ...exDraft, videoId: v.id });
                      setPickVideo(false);
                      setVideoQuery('');
                    }}
                  >
                    <View style={styles.flex1}>
                      <Text style={styles.itemTitle} numberOfLines={2}>
                        {v.title}
                      </Text>
                      <Text style={styles.itemSub}>{where}</Text>
                    </View>
                  </TouchableOpacity>
                ))}
                {list.length === 0 ? <Text style={styles.emptyText}>לא נמצא סרטון.</Text> : null}
              </>
            )}
          </>
        ) : null}
      </PopupShell>
    );
  };

  // ---------- render ----------

  const doneToday = new Set(dayEntries.map((e) => e.exerciseId));

  return (
    <View style={styles.flex1}>
      <ScrollView contentContainerStyle={styles.deskContent} keyboardShouldPersistTaps="handled">
        <RestTimer active={active} dataVersion={dataVersion} />
        {plan ? (
          <View style={styles.card}>
            <View style={[styles.row, { alignItems: 'center', marginBottom: 4 }]}>
              <Text style={[styles.subTitle, styles.flex1, { marginBottom: 0 }]}>📋 התוכנית שלי</Text>
              <TouchableOpacity onPress={() => setPlanAsk(true)} hitSlop={8} style={{ paddingHorizontal: 6 }}>
                <Text style={styles.linkText}>✨ חדשה</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={() => confirm('📋 התוכנית שלי', 'למחוק את התוכנית? (התרגילים נשארים)', 'מחק', () => savePlan(null))} hitSlop={8} style={{ paddingHorizontal: 6 }}>
                <Text style={{ fontSize: 16 }}>🗑</Text>
              </TouchableOpacity>
            </View>
            {plan.map((d, i) => (
              <View key={i} style={{ marginTop: 6 }}>
                <Text style={styles.itemTitle}>{d.name}</Text>
                {d.exercises.map((e, k) => (
                  <Text key={k} style={styles.itemSub}>
                    • {e.name} – {e.sets}×{e.reps}
                  </Text>
                ))}
              </View>
            ))}
          </View>
        ) : (
          <TouchableOpacity style={[styles.grayBtn, { marginBottom: 10 }]} onPress={() => setPlanAsk(true)}>
            <Text style={styles.grayBtnText}>✨ בנה לי תוכנית אימון</Text>
          </TouchableOpacity>
        )}
        {calendar()}

        <View style={styles.card}>
          <Text style={styles.subTitle}>האימון של {dayTitle(date)}</Text>
          {dayEntries.length === 0 ? (
            <Text style={styles.itemSub}>
              {exercises.length ? 'אין רישומים ביום הזה. לחץ ➕ ליד תרגיל כדי לרשום.' : 'הוסף תרגיל למטה, ואז רשום מה עשית.'}
            </Text>
          ) : (
            dayEntries.map((e) => (
              <TouchableOpacity key={e.id} style={s.histRow} onPress={() => openLog(e.exerciseId, e.date)}>
                <View style={styles.flex1}>
                  <Text style={styles.itemTitle}>{exName(e.exerciseId)}</Text>
                  <Text style={styles.itemSub}>
                    {setsSummary(e.sets)}
                    {e.note ? ` · ${e.note}` : ''}
                  </Text>
                </View>
                <Text style={styles.iconBtnText}>✏️</Text>
              </TouchableOpacity>
            ))
          )}
          {date !== localDateString() ? (
            <TouchableOpacity onPress={() => setDate(localDateString())} style={{ marginTop: 8 }}>
              <Text style={styles.linkText}>חזרה להיום</Text>
            </TouchableOpacity>
          ) : null}
        </View>

        <Text style={styles.sectionTitle}>התרגילים שלי</Text>
        <View style={styles.row}>
          <TextInput
            style={[styles.input, styles.flex1, styles.noMargin]}
            placeholder="תרגיל חדש (למשל: לחיצת חזה)"
            placeholderTextColor={c.muted}
            value={newName}
            onChangeText={setNewName}
            onSubmitEditing={addExercise}
          />
          <TouchableOpacity style={styles.darkBtn} onPress={addExercise}>
            <Text style={styles.whiteBtnText}>הוסף</Text>
          </TouchableOpacity>
        </View>
        {exercises.map((ex) => {
          const entries = byExercise.get(ex.id) ?? [];
          const last = entries[entries.length - 1];
          return (
            <View key={ex.id} style={styles.videoItem}>
              <TouchableOpacity
                style={styles.flex1}
                onPress={() => {
                  setExDraft({ id: ex.id, name: ex.name, videoId: ex.videoId });
                  setPickVideo(false);
                  setVideoQuery('');
                }}
              >
                <Text style={styles.itemTitle}>
                  {doneToday.has(ex.id) ? '✅ ' : ''}
                  {ex.name}
                </Text>
                <Text style={styles.itemSub}>
                  {last ? `פעם אחרונה (${shortDate(last.date)}): ${setsSummary(last.sets)}` : 'עוד לא נרשם'}
                </Text>
              </TouchableOpacity>
              {ex.videoId ? (
                <TouchableOpacity style={styles.iconBtn} onPress={() => openVideo(ex.videoId)} accessibilityLabel="צפה בסרטון">
                  <Text style={styles.iconBtnText}>🎬</Text>
                </TouchableOpacity>
              ) : null}
              {entries.length ? (
                <TouchableOpacity style={styles.iconBtn} onPress={() => setGraphId(ex.id)} accessibilityLabel="גרף התקדמות">
                  <Text style={styles.iconBtnText}>📈</Text>
                </TouchableOpacity>
              ) : null}
              <TouchableOpacity style={styles.smallDarkBtn} onPress={() => openLog(ex.id, date)}>
                <Text style={styles.whiteBtnText}>{doneToday.has(ex.id) ? '✏️' : '➕'}</Text>
              </TouchableOpacity>
            </View>
          );
        })}
        {exercises.length ? <Text style={styles.hintText}>לחיצה על שם התרגיל: שינוי שם, חיבור סרטון או מחיקה.</Text> : null}
      </ScrollView>
      {logPopup()}
      {exercisePopup()}
      {graphPopup()}
      <AiAnswerPopup
        visible={planAsk}
        title="✨ תוכנית אימון"
        placeholder="למשל: 3 ימים בשבוע בחדר כושר, לבנות שריר, שעה כל אימון"
        hint="התרגילים מהתוכנית נוספים ל״התרגילים שלי״ (מה שעוד אין), והתוכנית נשמרת בראש המסך."
        onClose={() => setPlanAsk(false)}
        run={async (q) => {
          const days = await aiWorkoutPlan(q, exercises.map((x) => x.name));
          const have = new Set(exercises.map((x) => x.name));
          const added: Exercise[] = [];
          for (const d of days)
            for (const e of d.exercises)
              if (!have.has(e.name)) {
                have.add(e.name);
                added.push({ id: newId(), name: e.name, group: e.group, createdAt: Date.now() });
              }
          if (added.length) persistEx([...exercises, ...added]);
          savePlan(days);
          return `✓ התוכנית נשמרה בראש המסך${added.length ? `, ונוספו ${added.length} תרגילים חדשים לרשימה` : ''}.\n\n` + planText(days);
        }}
      />
      <AiAnswerPopup
        visible={!!progressOf}
        title={`✨ ניתוח התקדמות · ${exName(progressOf ?? '')}`}
        onClose={() => setProgressOf(null)}
        run={() =>
          aiProgress(
            exName(progressOf!),
            (byExercise.get(progressOf!) ?? []).slice(-40).map((e) => `${e.date}: ${e.sets.map((x) => `${x.reps}${x.weight ? `@${x.weight}` : ''}`).join(', ')}`)
          )
        }
      />
    </View>
  );
}

const AI_PLAN_KEY = '@avi_ai_workout_plan_v1';
const planText = (days: AiPlanDay[]) =>
  days.map((d) => `${d.name}\n` + d.exercises.map((e) => `• ${e.name} – ${e.sets}×${e.reps}`).join('\n')).join('\n\n');

function makeStyles(c: ReturnType<typeof useTheme>) {
  return StyleSheet.create({
    monthRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
    monthBtn: { width: 44, height: 40, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: c.subtle },
    monthBtnText: { fontSize: 22, fontWeight: '700', color: c.text },
    weekRow: { flexDirection: 'row' },
    weekLetter: { flex: 1, textAlign: 'center', color: c.muted, fontWeight: '700', fontSize: 12.5, paddingVertical: 4 },
    cell: { flex: 1, alignItems: 'center', paddingVertical: 2 },
    dayDot: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: 'transparent' },
    dayTrained: { backgroundColor: c.accent },
    daySelected: { borderColor: c.primary },
    dayText: { color: c.text, fontSize: 14 },
    dayTextTrained: { color: c.onAccent, fontWeight: '700' },
    dayToday: { fontWeight: '800', textDecorationLine: 'underline' },
    chart: { alignItems: 'flex-end', paddingVertical: 8, gap: 6, minHeight: 170 },
    barCol: { alignItems: 'center', width: 38 },
    barValue: { fontSize: 11, color: c.text2, marginBottom: 2 },
    bar: { width: 22, borderRadius: 6, backgroundColor: c.accent },
    barDate: { fontSize: 10.5, color: c.muted, marginTop: 4 },
    histRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingVertical: 10,
      paddingHorizontal: 4,
      borderRadius: 10,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: c.border,
    },
    linkedRow: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: c.subtle, borderRadius: 12, padding: 10, marginBottom: 8 },
  });
}
