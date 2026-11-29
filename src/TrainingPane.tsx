import React, { useEffect, useMemo, useState } from 'react';
import { Alert, Linking, ScrollView, StyleSheet, Switch, Text, TextInput, TouchableOpacity, Vibration, View } from 'react-native';
import { useAppStyles } from './appStyles';
import { useTheme } from './theme';
import { PopupShell, confirm } from './ui';
import { DAY_LETTERS, parseYMD } from './pickers';
import {
  Exercise,
  TrainingPrefs,
  WorkoutEntry,
  WorkoutGroup,
  WorkoutLink,
  WorkoutSet,
  loadExercises,
  loadGroups,
  loadRestPresets,
  loadTrainingPrefs,
  loadWorkoutLog,
  localDateString,
  newId,
  saveExercises,
  saveRestPresets,
  saveTrainingPrefs,
  saveWorkoutLog,
} from './storage';

const MONTHS = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'];
const OTHER = 'אחר';
const DEFAULT_GROUPS = ['חזה', 'גב', 'כתפיים', 'יד קדמית', 'יד אחורית', 'רגליים', 'בטן', 'כושר כללי'];
/** Ready-made exercises for a quick start (tap to add). */
const SUGGESTIONS: [string, string[]][] = [
  ['חזה', ['לחיצת חזה', 'לחיצת חזה בשיפוע', 'פרפר', 'שכיבות סמיכה']],
  ['גב', ['מתח', 'חתירה', 'פולי עליון', 'דדליפט']],
  ['כתפיים', ['לחיצת כתפיים', 'הרחקה לצדדים', 'פייס פול']],
  ['יד קדמית', ['כפיפת מרפקים', 'פטישים']],
  ['יד אחורית', ['פשיטת מרפקים בכבל', 'מקבילים']],
  ['רגליים', ['סקוואט', 'לחיצת רגליים', 'לאנג׳ים', 'דדליפט רומני', 'תאומים']],
  ['בטן', ['כפיפות בטן', 'פלאנק', 'הרמות רגליים']],
];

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

/** What a session is measured by: the heaviest weight, or total reps when there is no weight. */
const usesWeight = (entries: WorkoutEntry[]) => entries.some((e) => e.sets.some((x) => x.weight));
const entryValue = (e: WorkoutEntry, byWeight: boolean) =>
  byWeight ? Math.max(0, ...e.sets.map((x) => x.weight ?? 0)) : e.sets.reduce((a, x) => a + x.reps, 0);

/** "🏆 שיא חדש!" / "⬆️ +2.5 ק״ג" for the newest of these entries vs the one before. */
function progressNote(entries: WorkoutEntry[]): { text: string; good: boolean } | null {
  if (entries.length < 2) return null;
  const byW = usesWeight(entries);
  const unit = byW ? 'ק״ג' : 'חזרות';
  const last = entryValue(entries[entries.length - 1], byW);
  const prev = entryValue(entries[entries.length - 2], byW);
  const best = Math.max(...entries.slice(0, -1).map((e) => entryValue(e, byW)));
  if (last > best) return { text: '🏆 שיא חדש!', good: true };
  const d = last - prev;
  if (d > 0) return { text: `⬆️ +${fmtNum(d)} ${unit} מהפעם הקודמת`, good: true };
  if (d < 0) return { text: `⬇️ ${fmtNum(Math.abs(d))} ${unit} פחות מהפעם הקודמת`, good: false };
  return { text: '= כמו בפעם הקודמת', good: false };
}

type SetDraft = { reps: string; weight: string };
type LogDraft = { exerciseId: string; date: string; sets: SetDraft[]; note: string; entryId?: string; fromLast: boolean };
type ExDraft = { id?: string; name: string; videoId?: string; group?: string };

// ---------------------------------------------------------------- small pieces

/** The running rest countdown: a thin bar at the top. Only this redraws every tick. */
function RestBar({ endAt, total, active, onAdd, onStop }: { endAt: number; total: number; active: boolean; onAdd: () => void; onStop: () => void }) {
  const styles = useAppStyles();
  const c = useTheme();
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const i = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(i);
  }, [endAt, active]);
  const left = Math.max(0, Math.ceil((endAt - now) / 1000));
  const frac = total > 0 ? Math.min(1, Math.max(0, (endAt - now) / (total * 1000))) : 0;
  return (
    <View style={{ backgroundColor: c.subtle, borderRadius: 14, padding: 10, marginBottom: 10 }}>
      <View style={[styles.row, { marginBottom: 6 }]}>
        <Text style={[styles.itemTitle, styles.flex1, { fontSize: 18 }]}>
          ⏱ מנוחה {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}
        </Text>
        <TouchableOpacity style={[styles.chip, styles.chipSmall]} onPress={onAdd}>
          <Text style={styles.chipText}>+15</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[styles.chip, styles.chipSmall]} onPress={onStop}>
          <Text style={styles.chipText}>עצור</Text>
        </TouchableOpacity>
      </View>
      <View style={{ height: 6, borderRadius: 3, backgroundColor: c.border, overflow: 'hidden' }}>
        <View style={{ height: 6, width: `${frac * 100}%`, backgroundColor: c.accent }} />
      </View>
    </View>
  );
}

/** ➕ value ➖ – change a number without typing (the value can still be typed). */
function Stepper({ value, onChange, step, decimal }: { value: string; onChange: (v: string) => void; step: number; decimal?: boolean }) {
  const styles = useAppStyles();
  const c = useTheme();
  const bump = (d: number) => {
    const v = Math.max(0, (num(value) ?? 0) + d);
    onChange(v ? fmtNum(v) : '');
  };
  const btn = { width: 40, height: 44, borderRadius: 12, backgroundColor: c.card, borderWidth: 1, borderColor: c.border, alignItems: 'center' as const, justifyContent: 'center' as const };
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
      <TouchableOpacity style={btn} onPress={() => bump(step)} accessibilityLabel="הוסף">
        <Text style={[styles.itemTitle, { fontSize: 20 }]}>+</Text>
      </TouchableOpacity>
      <TextInput
        style={[styles.input, styles.noMargin, { flex: 1, textAlign: 'center', paddingHorizontal: 2, minWidth: 44 }]}
        keyboardType={decimal ? 'decimal-pad' : 'number-pad'}
        value={value}
        onChangeText={onChange}
        placeholder="—"
        placeholderTextColor={c.muted}
        selectTextOnFocus
      />
      <TouchableOpacity style={btn} onPress={() => bump(-step)} accessibilityLabel="הורד">
        <Text style={[styles.itemTitle, { fontSize: 20 }]}>−</Text>
      </TouchableOpacity>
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
  const [prefs, setPrefs] = useState<TrainingPrefs>({ autoRest: false, lastRest: 90, collapsed: [] });
  const [presets, setPresets] = useState<number[]>([]);
  const [date, setDate] = useState(localDateString());
  const [month, setMonth] = useState(() => {
    const d = new Date();
    return { y: d.getFullYear(), m: d.getMonth() };
  });
  const [showRest, setShowRest] = useState(false);
  const [showCal, setShowCal] = useState(false);
  const [showSuggest, setShowSuggest] = useState(false);
  const [newName, setNewName] = useState('');
  const [logDraft, setLogDraft] = useState<LogDraft | null>(null);
  const [exDraft, setExDraft] = useState<ExDraft | null>(null);
  const [pickVideo, setPickVideo] = useState(false);
  const [videoQuery, setVideoQuery] = useState('');
  const [graphId, setGraphId] = useState<string | null>(null);
  const [presetEdit, setPresetEdit] = useState<{ index: number | null; min: string; sec: string } | null>(null);
  // rest timer
  const [endAt, setEndAt] = useState<number | null>(null);
  const [restTotal, setRestTotal] = useState(0);
  const [restEnded, setRestEnded] = useState(false);

  useEffect(() => {
    (async () => {
      setExercises(await loadExercises());
      setLog(await loadWorkoutLog());
      setPrefs(await loadTrainingPrefs());
      setPresets(await loadRestPresets());
    })();
  }, [dataVersion]);

  // Videos can change in the other sub-tab: refresh when this one is shown.
  useEffect(() => {
    if (!active) return;
    loadGroups().then((g) => setGroups(g ?? []));
  }, [active, dataVersion]);

  // The end of the rest: vibrate (works while the tab is hidden; the app has to be open).
  useEffect(() => {
    if (!endAt) return;
    const t = setTimeout(() => {
      if (Date.now() - endAt < 5000) Vibration.vibrate([0, 600, 250, 600, 250, 600]); // not late, after coming back
      setEndAt(null);
      setRestEnded(true);
    }, Math.max(0, endAt - Date.now()));
    return () => clearTimeout(t);
  }, [endAt]);

  const persistEx = (next: Exercise[]) => {
    setExercises(next);
    saveExercises(next);
  };
  const persistLog = (next: WorkoutEntry[]) => {
    setLog(next);
    saveWorkoutLog(next);
  };
  const persistPrefs = (patch: Partial<TrainingPrefs>) =>
    setPrefs((p) => {
      const next = { ...p, ...patch };
      saveTrainingPrefs(next);
      return next;
    });
  const persistPresets = (next: number[]) => {
    setPresets(next);
    saveRestPresets(next);
  };

  const startRest = (sec: number) => {
    setRestEnded(false);
    setRestTotal(sec);
    setEndAt(Date.now() + sec * 1000);
    if (sec !== prefs.lastRest) persistPrefs({ lastRest: sec });
  };

  const videos = useMemo(() => {
    const m = new Map<string, { v: WorkoutLink; where: string }>();
    for (const g of groups) for (const sb of g.subs) for (const v of sb.videos) m.set(v.id, { v, where: `${g.name} › ${sb.name}` });
    return m;
  }, [groups]);

  /** Muscle groups in the order of the video library, then the usual ones, then any others. */
  const groupNames = useMemo(() => {
    const names = [...groups.map((g) => g.name), ...DEFAULT_GROUPS, ...exercises.map((x) => x.group ?? OTHER)];
    return [...new Set(names.filter((n) => n && n !== OTHER)), OTHER];
  }, [groups, exercises]);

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

  const addGroup = prefs.addGroup && groupNames.includes(prefs.addGroup) ? prefs.addGroup : groupNames[0];

  const addExercise = (raw: string, group: string) => {
    const name = raw.trim();
    if (!name) return false;
    if (exercises.some((x) => x.name === name)) {
      Alert.alert('כבר קיים', `התרגיל "${name}" כבר ברשימה.`);
      return false;
    }
    persistEx([...exercises, { id: newId(), name, group, createdAt: Date.now() }]);
    if (prefs.collapsed.includes(group)) persistPrefs({ collapsed: prefs.collapsed.filter((g) => g !== group) });
    return true;
  };

  const saveExercise = () => {
    if (!exDraft?.id) return;
    const name = exDraft.name.trim();
    if (!name) {
      Alert.alert('חסר שם', 'כתוב שם לתרגיל.');
      return;
    }
    persistEx(exercises.map((x) => (x.id === exDraft.id ? { ...x, name, videoId: exDraft.videoId, group: exDraft.group } : x)));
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

  /** The newest entry of this exercise before the given day. */
  const prevEntry = (exerciseId: string, forDate: string) => (byExercise.get(exerciseId) ?? []).filter((e) => e.date < forDate).pop();

  const afterDone = () => {
    if (prefs.autoRest) startRest(prefs.lastRest);
  };

  const quickDone = (ex: Exercise) => {
    const prev = prevEntry(ex.id, date);
    if (!prev) return openLog(ex.id, date);
    persistLog([...log, { id: newId(), date, exerciseId: ex.id, sets: prev.sets.map((x) => ({ ...x })), at: Date.now() }]);
    afterDone();
  };

  const openLog = (exerciseId: string, forDate: string) => {
    const existing = log.find((e) => e.exerciseId === exerciseId && e.date === forDate);
    const toDraft = (sets: WorkoutSet[]) => sets.map((x) => ({ reps: String(x.reps), weight: x.weight ? fmtNum(x.weight) : '' }));
    if (existing) {
      setLogDraft({ exerciseId, date: forDate, sets: toDraft(existing.sets), note: existing.note ?? '', entryId: existing.id, fromLast: false });
      return;
    }
    const prev = prevEntry(exerciseId, forDate);
    setLogDraft({
      exerciseId,
      date: forDate,
      sets: prev ? toDraft(prev.sets) : [{ reps: '10', weight: '' }],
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
    const isNew = !logDraft.entryId;
    setLogDraft(null);
    if (isNew) afterDone();
  };

  const deleteLog = () => {
    const id = logDraft?.entryId;
    if (!id) return;
    confirm('מחיקת רישום', 'למחוק את הרישום הזה מהיומן?', 'מחק', () => {
      persistLog(log.filter((e) => e.id !== id));
      setLogDraft(null);
    });
  };

  // ---------- rest presets ----------

  const openPresetEdit = (index: number | null) => {
    const v = index === null ? 0 : presets[index];
    setPresetEdit({ index, min: v ? String(Math.floor(v / 60)) : '', sec: v ? String(v % 60) : '' });
  };
  const presetMenu = (i: number) =>
    Alert.alert(restLabel(presets[i]), 'מה לעשות עם הזמן הזה?', [
      { text: 'ביטול', style: 'cancel' },
      { text: 'מחק', style: 'destructive', onPress: () => persistPresets(presets.filter((_, j) => j !== i)) },
      { text: 'שנה', onPress: () => openPresetEdit(i) },
    ]);
  const savePresetEdit = (andStart: boolean) => {
    if (!presetEdit) return;
    const total = (parseInt(presetEdit.min || '0', 10) || 0) * 60 + (parseInt(presetEdit.sec || '0', 10) || 0);
    if (total < 5 || total > 3600) {
      Alert.alert('זמן לא תקין', 'בחר זמן בין 5 שניות לשעה.');
      return;
    }
    const idx = presetEdit.index;
    const next = [...new Set(idx === null ? [...presets, total] : presets.map((x, j) => (j === idx ? total : x)))].sort((a, b) => a - b);
    persistPresets(next);
    setPresetEdit(null);
    if (andStart) startRest(total);
  };

  const groupChips = (value: string, onPick: (g: string) => void) => (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.navChips} keyboardShouldPersistTaps="handled">
      {groupNames.map((g) => (
        <TouchableOpacity key={g} style={[styles.chip, styles.chipSpaced, g === value && styles.chipActive]} onPress={() => onPick(g)}>
          <Text style={[styles.chipText, g === value && styles.chipTextActive]}>{g}</Text>
        </TouchableOpacity>
      ))}
    </ScrollView>
  );

  // ---------- panels ----------

  const restPanel = () => (
    <View style={styles.card}>
      <Text style={styles.subTitle}>⏱ מנוחה בין סטים</Text>
      {restEnded && !endAt ? <Text style={[styles.itemTitle, { marginBottom: 8 }]}>✅ המנוחה נגמרה – לסט הבא!</Text> : null}
      <View style={[styles.row, { flexWrap: 'wrap' }]}>
        {presets.map((sec, i) => (
          <TouchableOpacity
            key={`${sec}-${i}`}
            style={[styles.chip, { minWidth: 56, alignItems: 'center' }, sec === prefs.lastRest && styles.chipActive]}
            onPress={() => startRest(sec)}
            onLongPress={() => presetMenu(i)}
            delayLongPress={400}
          >
            <Text style={[styles.chipText, sec === prefs.lastRest && styles.chipTextActive]}>{restLabel(sec)}</Text>
          </TouchableOpacity>
        ))}
        <TouchableOpacity style={[styles.chip, { alignItems: 'center' }]} onPress={() => openPresetEdit(null)}>
          <Text style={styles.chipText}>➕ זמן משלי</Text>
        </TouchableOpacity>
      </View>
      <View style={[styles.row, { marginTop: 4 }]}>
        <Text style={[styles.itemTitle, styles.flex1]}>להתחיל לבד אחרי "עשיתי" ({restLabel(prefs.lastRest)})</Text>
        <Switch
          trackColor={{ false: c.switchOff, true: c.accent }}
          thumbColor="#FFFFFF"
          value={prefs.autoRest}
          onValueChange={(v) => persistPrefs({ autoRest: v })}
        />
      </View>
      <Text style={styles.hintText}>לחיצה על זמן מתחילה. לחיצה ארוכה: שינוי או מחיקה. בסוף המנוחה הטלפון ירטוט (כשהאפליקציה פתוחה).</Text>
    </View>
  );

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
          צבוע = יום שהתאמנת · ב{MONTHS[month.m]}: {monthCount} ימים
        </Text>
        <Text style={[styles.label, { marginTop: 12 }]}>מה עשית {dayTitle(date)}</Text>
        {dayEntries.length === 0 ? (
          <Text style={styles.itemSub}>אין רישומים ביום הזה.</Text>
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
        <Text style={styles.hintText}>לחיצה על יום בלוח: רואים מה עשית בו, ואפשר לרשום לו אימון שעבר.</Text>
      </View>
    );
  };

  const suggestions = (intro: boolean) => {
    const have = new Set(exercises.map((x) => x.name));
    return (
      <View style={styles.card}>
        {intro ? (
          <>
            <Text style={styles.subTitle}>איך זה עובד?</Text>
            <Text style={s.step}>1. בוחרים את התרגילים שאתה עושה – לחיצה על תרגיל מוכן למטה, או כותבים בעצמך.</Text>
            <Text style={s.step}>2. אחרי שעשית תרגיל לוחצים "רשום" ומסמנים כמה חזרות ובאיזה משקל.</Text>
            <Text style={s.step}>3. בפעם הבאה – "✅ עשיתי כמו פעם קודמת" בלחיצה אחת, ורואים אם התקדמת.</Text>
            <Text style={[styles.label, { marginTop: 10 }]}>תרגילים מוכנים – לחץ כדי להוסיף:</Text>
          </>
        ) : (
          <View style={[styles.row, { marginBottom: 2 }]}>
            <Text style={[styles.subTitle, styles.flex1, { marginBottom: 0 }]}>💡 תרגילים מוכנים</Text>
            <TouchableOpacity style={styles.iconBtn} onPress={() => setShowSuggest(false)} accessibilityLabel="סגור">
              <Text style={styles.iconBtnText}>✕</Text>
            </TouchableOpacity>
          </View>
        )}
        {SUGGESTIONS.map(([g, names]) => {
          const left = names.filter((n) => !have.has(n));
          if (!left.length) return null;
          return (
            <View key={g}>
              <Text style={styles.itemSub}>{g}</Text>
              <View style={[styles.row, { flexWrap: 'wrap', marginTop: 4 }]}>
                {left.map((n) => (
                  <TouchableOpacity key={n} style={styles.chip} onPress={() => addExercise(n, g)}>
                    <Text style={styles.chipText}>➕ {n}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>
          );
        })}
      </View>
    );
  };

  const exerciseCard = (ex: Exercise) => {
    const entries = byExercise.get(ex.id) ?? [];
    const todays = entries.find((e) => e.date === date);
    const prev = prevEntry(ex.id, date);
    const upTo = entries.filter((e) => e.date <= date);
    const note = todays ? progressNote(upTo) : progressNote(entries.filter((e) => e.date < date));
    return (
      <View key={ex.id} style={[styles.card, s.exCard, todays && { borderColor: c.accent, borderWidth: 1.5 }]}>
        <View style={[styles.row, { marginBottom: 2 }]}>
          <TouchableOpacity
            style={styles.flex1}
            onPress={() => {
              setExDraft({ id: ex.id, name: ex.name, videoId: ex.videoId, group: ex.group ?? OTHER });
              setPickVideo(false);
              setVideoQuery('');
            }}
          >
            <Text style={[styles.itemTitle, { fontSize: 16 }]}>{ex.name}</Text>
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
        </View>
        {todays ? (
          <Text style={[styles.itemTitle, { color: c.text }]}>
            ✅ {date === localDateString() ? 'עשית היום' : `נרשם ל${dayTitle(date)}`}: {setsSummary(todays.sets)}
          </Text>
        ) : (
          <Text style={styles.itemSub}>{prev ? `פעם קודמת (${shortDate(prev.date)}): ${setsSummary(prev.sets)}` : 'עוד לא נרשם'}</Text>
        )}
        {note ? <Text style={[s.progress, note.good ? { color: c.success } : { color: c.muted }]}>{note.text}</Text> : null}
        <View style={[styles.row, { marginTop: 8, marginBottom: 0 }]}>
          {todays ? (
            <TouchableOpacity style={[styles.grayBtn, styles.flex1]} onPress={() => openLog(ex.id, date)}>
              <Text style={styles.grayBtnText}>✏️ ערוך</Text>
            </TouchableOpacity>
          ) : prev ? (
            <>
              <TouchableOpacity style={[styles.darkBtn, { flex: 1.4 }]} onPress={() => quickDone(ex)}>
                <Text style={styles.whiteBtnText}>✅ עשיתי כמו פעם קודמת</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.grayBtn, styles.flex1]} onPress={() => openLog(ex.id, date)}>
                <Text style={styles.grayBtnText}>✏️ עם שינויים</Text>
              </TouchableOpacity>
            </>
          ) : (
            <TouchableOpacity style={[styles.darkBtn, styles.flex1]} onPress={() => openLog(ex.id, date)}>
              <Text style={styles.whiteBtnText}>➕ רשום</Text>
            </TouchableOpacity>
          )}
        </View>
      </View>
    );
  };

  // ---------- graph ----------

  const graphPopup = () => {
    const ex = exercises.find((x) => x.id === graphId);
    const entries = graphId ? byExercise.get(graphId) ?? [] : [];
    const byWeight = usesWeight(entries);
    const value = (e: WorkoutEntry) => entryValue(e, byWeight);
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
            {logDraft.fromLast ? <Text style={styles.hintText}>מולא לפי הפעם הקודמת – שנה רק מה שצריך.</Text> : null}
            {ex?.videoId ? (
              <TouchableOpacity onPress={() => openVideo(ex.videoId)} style={{ marginBottom: 8 }}>
                <Text style={styles.linkText}>🎬 איך עושים את התרגיל</Text>
              </TouchableOpacity>
            ) : null}
            {logDraft.sets.map((x, i) => (
              <View key={i} style={s.setBox}>
                <View style={[styles.row, { marginBottom: 4 }]}>
                  <Text style={[styles.itemTitle, styles.flex1]}>סט {i + 1}</Text>
                  {logDraft.sets.length > 1 ? (
                    <TouchableOpacity
                      style={styles.iconBtn}
                      onPress={() => setLogDraft((d) => (d ? { ...d, sets: d.sets.filter((_, j) => j !== i) } : d))}
                      accessibilityLabel="הסר סט"
                    >
                      <Text style={styles.iconBtnText}>✕</Text>
                    </TouchableOpacity>
                  ) : null}
                </View>
                <View style={[styles.row, { marginBottom: 0, alignItems: 'flex-start' }]}>
                  <View style={styles.flex1}>
                    <Text style={styles.label}>חזרות</Text>
                    <Stepper value={x.reps} step={1} onChange={(v) => updateSet(i, { reps: v })} />
                  </View>
                  <View style={styles.flex1}>
                    <Text style={styles.label}>משקל (ק״ג)</Text>
                    <Stepper value={x.weight} step={2.5} decimal onChange={(v) => updateSet(i, { weight: v })} />
                  </View>
                </View>
              </View>
            ))}
            <TouchableOpacity
              style={[styles.grayBtn, { marginBottom: 10 }]}
              onPress={() =>
                setLogDraft((d) => (d ? { ...d, sets: [...d.sets, { ...(d.sets[d.sets.length - 1] ?? { reps: '10', weight: '' }) }] } : d))
              }
            >
              <Text style={styles.grayBtnText}>➕ סט נוסף (כמו הקודם)</Text>
            </TouchableOpacity>
            <Text style={styles.hintText}>משקל גוף? השאר את המשקל ריק.</Text>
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

  const presetPopup = () => (
    <PopupShell
      visible={!!presetEdit}
      title={presetEdit?.index === null ? 'זמן מנוחה משלי' : 'שינוי זמן מנוחה'}
      onClose={() => setPresetEdit(null)}
      yellow={false}
    >
      {presetEdit ? (
        <>
          <View style={styles.row}>
            <View style={styles.flex1}>
              <Text style={styles.label}>דקות</Text>
              <TextInput
                style={[styles.input, { textAlign: 'center' }]}
                keyboardType="number-pad"
                value={presetEdit.min}
                onChangeText={(v) => setPresetEdit({ ...presetEdit, min: v.replace(/\D/g, '') })}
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
                value={presetEdit.sec}
                onChangeText={(v) => setPresetEdit({ ...presetEdit, sec: v.replace(/\D/g, '') })}
                placeholder="0"
                placeholderTextColor={c.muted}
              />
            </View>
          </View>
          <View style={styles.row}>
            <TouchableOpacity style={[styles.greenBtnWide, styles.flex1]} onPress={() => savePresetEdit(false)}>
              <Text style={styles.whiteBtnText}>שמור</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.grayBtn, styles.flex1]} onPress={() => savePresetEdit(true)}>
              <Text style={styles.grayBtnText}>שמור והתחל</Text>
            </TouchableOpacity>
          </View>
        </>
      ) : null}
    </PopupShell>
  );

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
            <Text style={styles.label}>קבוצת שרירים</Text>
            {groupChips(exDraft.group ?? OTHER, (g) => setExDraft({ ...exDraft, group: g }))}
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

  const byGroup = new Map<string, Exercise[]>();
  for (const ex of exercises) {
    const g = ex.group && groupNames.includes(ex.group) ? ex.group : OTHER;
    byGroup.set(g, [...(byGroup.get(g) ?? []), ex]);
  }
  const isToday = date === localDateString();

  return (
    <View style={styles.flex1}>
      <ScrollView contentContainerStyle={styles.deskContent} keyboardShouldPersistTaps="handled">
        <View style={[styles.row, { marginBottom: 10 }]}>
          <Text style={[styles.subTitle, styles.flex1, { marginBottom: 0 }]}>
            השבוע: {weekCount} {weekCount === 1 ? 'אימון' : 'אימונים'}
          </Text>
          <TouchableOpacity style={[styles.chip, showRest && styles.chipActive]} onPress={() => setShowRest((v) => !v)}>
            <Text style={[styles.chipText, showRest && styles.chipTextActive]}>⏱ מנוחה</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.chip, showCal && styles.chipActive]} onPress={() => setShowCal((v) => !v)}>
            <Text style={[styles.chipText, showCal && styles.chipTextActive]}>📅 לוח</Text>
          </TouchableOpacity>
        </View>

        {endAt ? (
          <RestBar
            endAt={endAt}
            total={restTotal}
            active={active}
            onAdd={() => {
              setEndAt((e) => (e ? e + 15000 : e));
              setRestTotal((t) => t + 15);
            }}
            onStop={() => setEndAt(null)}
          />
        ) : null}
        {showRest ? restPanel() : null}
        {showCal ? calendar() : null}

        {!isToday ? (
          <View style={[styles.sharedBanner, styles.row]}>
            <Text style={[styles.sharedBannerText, styles.flex1]}>📅 רושם ל{dayTitle(date)}</Text>
            <TouchableOpacity onPress={() => setDate(localDateString())}>
              <Text style={styles.linkText}>חזרה להיום</Text>
            </TouchableOpacity>
          </View>
        ) : null}

        {exercises.length === 0 ? suggestions(true) : null}

        {groupNames
          .filter((g) => byGroup.has(g))
          .map((g) => {
            const list = byGroup.get(g) ?? [];
            const folded = prefs.collapsed.includes(g);
            const done = list.filter((ex) => (byExercise.get(ex.id) ?? []).some((e) => e.date === date)).length;
            return (
              <View key={g}>
                <TouchableOpacity
                  style={s.groupHead}
                  onPress={() => persistPrefs({ collapsed: folded ? prefs.collapsed.filter((x) => x !== g) : [...prefs.collapsed, g] })}
                >
                  <Text style={[styles.sectionTitle, styles.flex1, { marginBottom: 0, fontSize: 18 }]}>{g}</Text>
                  <Text style={styles.itemSub}>
                    {done ? `✅ ${done}/` : ''}
                    {list.length} תרגילים
                  </Text>
                  <Text style={s.chev}>{folded ? '‹' : '⌄'}</Text>
                </TouchableOpacity>
                {folded ? null : list.map(exerciseCard)}
              </View>
            );
          })}

        <Text style={[styles.label, { marginTop: 12 }]}>תרגיל חדש</Text>
        {groupChips(addGroup, (g) => persistPrefs({ addGroup: g }))}
        <View style={styles.row}>
          <TextInput
            style={[styles.input, styles.flex1, styles.noMargin]}
            placeholder={`שם התרגיל (יתווסף ל${addGroup})`}
            placeholderTextColor={c.muted}
            value={newName}
            onChangeText={setNewName}
            onSubmitEditing={() => addExercise(newName, addGroup) && setNewName('')}
          />
          <TouchableOpacity style={styles.darkBtn} onPress={() => addExercise(newName, addGroup) && setNewName('')}>
            <Text style={styles.whiteBtnText}>הוסף</Text>
          </TouchableOpacity>
        </View>
        {exercises.length ? (
          showSuggest ? (
            suggestions(false)
          ) : (
            <TouchableOpacity onPress={() => setShowSuggest(true)} style={{ marginVertical: 6 }}>
              <Text style={styles.linkText}>💡 תרגילים מוכנים</Text>
            </TouchableOpacity>
          )
        ) : null}
        {exercises.length ? <Text style={styles.hintText}>לחיצה על שם התרגיל: שינוי שם, קבוצה, חיבור סרטון או מחיקה. לחיצה על שם קבוצה מקפלת אותה.</Text> : null}
      </ScrollView>
      {logPopup()}
      {exercisePopup()}
      {graphPopup()}
      {presetPopup()}
    </View>
  );
}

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
    groupHead: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 10, marginTop: 4 },
    chev: { fontSize: 20, color: c.muted, width: 20, textAlign: 'center' },
    exCard: { padding: 14, marginBottom: 10 },
    progress: { fontSize: 13, fontWeight: '700', marginTop: 3 },
    setBox: { backgroundColor: c.subtle, borderRadius: 14, padding: 10, marginBottom: 8 },
    step: { fontSize: 14, color: c.text, lineHeight: 21, marginBottom: 4 },
  });
}
