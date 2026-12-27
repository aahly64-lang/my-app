import { requestCoach } from './coach/store';
import { profileForName } from './coach/workout';
import React, { useEffect, useMemo, useState } from 'react';
import { Alert, Linking, ScrollView, Share, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { useAppStyles } from './appStyles';
import { useTheme } from './theme';
import { PopupShell, confirm } from './ui';
import { AiAnswerPopup } from './AiUI';
import { AiPlanDay, aiProgress, aiWorkoutPlan } from './aiTools';
import RestCard, { useRestState } from './RestCard';
import StepsCard from './StepsCard';
import { GeoAlarm } from '../modules/geo-alarm';
import {
  GOAL_REST,
  RestMeta,
  WorkoutSession,
  loadRestSettings,
  loadSession,
  hmmss,
  mmss,
  restLabel,
  restRunning,
  restStop,
  restAdjust,
  restSkip,
  restMeta,
  restLeft,
  saveSession,
  startRest,
  warmupSets,
} from './restTimer';
import { DAY_LETTERS, displayYMD, parseYMD, pickDate } from './pickers';
import { loadStepsSettings, sureDays } from './steps';
import { PlanSchedule, WorkoutPlan, loadActivePlanId, loadPlans, plannedInAll, saveActivePlanId, savePlans, suggestWeekdays } from './workoutPlan';
import { refreshMorning } from './morning';
import {
  Exercise,
  WorkoutEntry,
  WorkoutGroup,
  WorkoutLink,
  WorkoutSet,
  loadExercises,
  loadGroups,
  loadWorkoutLog,
  localDateString,
  newId,
  saveExercises,
  saveWorkoutLog,
} from './storage';

const MONTHS = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'];

/** "12.5" / "12,5" → 12.5; empty or bad → undefined */
function num(s: string): number | undefined {
  const v = parseFloat(s.replace(',', '.'));
  return Number.isFinite(v) && v > 0 ? v : undefined;
}
const fmtNum = (n: number) => (Math.round(n * 10) / 10).toString();

/** "3×10 · 12 ק״ג" when all sets match, otherwise each set. */
export function setsSummary(all: WorkoutSet[]): string {
  const sets = all.filter((x) => !x.warmup);
  const warm = all.length - sets.length;
  const core = workSummary(sets);
  return warm ? `${core}${core ? ' ' : ''}(+${warm} חימום)` : core;
}
function workSummary(sets: WorkoutSet[]): string {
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

type SetDraft = { reps: string; weight: string; warmup?: boolean; done?: boolean; doneAt?: number; feel?: 1 | 2 | 3; rest?: number };
type LogDraft = {
  exerciseId: string;
  date: string;
  sets: SetDraft[];
  note: string;
  entryId?: string;
  fromLast: boolean;
  feelHint?: string;
  pr?: string;
  supersetTo?: string; // superset: go to this exercise now (no rest in between)
};
type ExDraft = { id?: string; name: string; videoId?: string; restSec?: number; pairWith?: string; group?: string };

// "התרגילים שלי" folded by muscle group (1.42.0) – the usual groups first, then any other, "אחר" (no group) last
const MUSCLE_GROUPS = ['חזה', 'גב', 'כתפיים', 'ידיים', 'רגליים', 'בטן', 'אירובי'];
const OTHER_GROUP = 'אחר';
const groupOf = (x: { group?: string }) => x.group?.trim() || OTHER_GROUP;
const groupRank = (g: string) => (g === OTHER_GROUP ? 999 : MUSCLE_GROUPS.indexOf(g) >= 0 ? MUSCLE_GROUPS.indexOf(g) : 500);
/** Plan day shown first: today's in the calendar, else the next scheduled one this week, else the first. */
function defaultPlanDay(days: AiPlanDay[] | null, sched: PlanSchedule | null): number {
  if (!days || !sched) return 0;
  const d = new Date();
  for (let k = 0; k < 7; k++) {
    const ymd = localDateString(d);
    if (ymd >= sched.from && (!sched.until || ymd <= sched.until)) {
      const i = days.findIndex((_, j) => sched.weekdays[j] === d.getDay());
      if (i >= 0) return i;
    }
    d.setDate(d.getDate() + 1);
  }
  return 0;
}

// ---------------------------------------------------------------- rest (1.29.0)

const REST_CHOICES = [30, 45, 60, 90, 120, 150, 180, 240, 300];
/** seconds of work in a set, roughly (3 seconds a rep), to measure the rest before it */
const workSec = (reps: number) => Math.max(10, Math.min(60, reps * 3));

/** Average rest after sets (seconds) of some entries; null when nothing was measured. */
function avgRest(entries: WorkoutEntry[]): number | null {
  const r = entries.flatMap((e) => e.sets.filter((x) => !x.warmup && x.rest).map((x) => x.rest as number));
  return r.length ? r.reduce((a, b) => a + b, 0) / r.length : null;
}

/** The live rest inside the log window: time left, or "next set" after the end. */
function RestMini({ visible }: { visible: boolean }) {
  const styles = useAppStyles();
  const c = useTheme();
  const { st, now } = useRestState(visible);
  if (!st || !st.segs?.length) return null;
  if (restRunning(st)) {
    const { left } = restLeft(st, now);
    return (
      <View style={[styles.row, { alignItems: 'center', backgroundColor: c.subtle, borderRadius: 12, padding: 8, marginBottom: 8 }]}>
        <Text style={[styles.itemTitle, styles.flex1]}>
          ⏱ מנוחה {mmss(Math.ceil(left))}
          {st.pausedLeft ? ' (מושהה)' : ''}
        </Text>
        <TouchableOpacity onPress={() => restAdjust(15)} hitSlop={8} style={{ paddingHorizontal: 8 }}>
          <Text style={styles.linkText}>+15</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={restSkip} hitSlop={8} style={{ paddingHorizontal: 8 }}>
          <Text style={styles.linkText}>⏭ דלג</Text>
        </TouchableOpacity>
      </View>
    );
  }
  if (st.endedAt && !st.skipped && now - st.endedAt < 10 * 60_000 && !restMeta(st).intervals) {
    return (
      <View style={{ backgroundColor: c.okBg, borderRadius: 12, padding: 8, marginBottom: 8 }}>
        <Text style={[styles.itemTitle, { color: c.okText }]}>✅ לסט הבא! (עברו {mmss((now - st.endedAt) / 1000)})</Text>
      </View>
    );
  }
  return null;
}

function Stat({ label, value, styles, c }: { label: string; value: string; styles: ReturnType<typeof useAppStyles>; c: ReturnType<typeof useTheme> }) {
  return (
    <View style={{ backgroundColor: c.subtle, borderRadius: 12, paddingVertical: 8, paddingHorizontal: 12, minWidth: 92, alignItems: 'center' }}>
      <Text style={[styles.itemTitle, { fontSize: 17 }]}>{value}</Text>
      <Text style={styles.itemSub}>{label}</Text>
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
  const [exQuery, setExQuery] = useState(''); // 🔍 in "התרגילים שלי"
  const [openGroups, setOpenGroups] = useState<Set<string>>(new Set()); // all folded at first
  const [planDay, setPlanDay] = useState<{ plan: string; i: number } | null>(null); // the day picked in the plan card
  const [logDraft, setLogDraft] = useState<LogDraft | null>(null);
  const [exDraft, setExDraft] = useState<ExDraft | null>(null);
  const [pickVideo, setPickVideo] = useState(false);
  const [videoQuery, setVideoQuery] = useState('');
  const [graphId, setGraphId] = useState<string | null>(null);
  // ✨ AI: workout plans (kept on the phone, one tab each – 1.38.0) and progress analysis of one exercise
  const [plans, setPlans] = useState<WorkoutPlan[]>([]);
  const [activePlanId, setActivePlanId] = useState<string | null>(null);
  const cur = plans.find((p) => p.id === activePlanId) ?? plans[0] ?? null; // the open tab
  const plan = cur?.days ?? null;
  const sched = cur?.schedule ?? null;
  const [planAsk, setPlanAsk] = useState(false);
  // naming a plan: a new one from ✨ (save as a new tab / instead of the open one), or renaming a tab
  const [naming, setNaming] = useState<{ id?: string; days?: AiPlanDay[]; ex?: Exercise[] | null; added?: number } | null>(null);
  const [nameText, setNameText] = useState('');
  const [tabMenu, setTabMenu] = useState<string | null>(null); // long press on a tab
  const [progressOf, setProgressOf] = useState<string | null>(null);
  // rest between sets: today's workout (time, sets, rests, records)
  const [session, setSession] = useState<WorkoutSession | null>(null);
  const [summaryOpen, setSummaryOpen] = useState(false);
  useEffect(() => {
    loadSession().then(setSession);
  }, [dataVersion, active]);
  const persistSession = (x: WorkoutSession | null) => {
    setSession(x);
    saveSession(x);
  };
  // 📅 the plan in the calendar (1.33.0): a weekday per plan day, from / until
  const [schedDraft, setSchedDraft] = useState<PlanSchedule | null>(null);
  useEffect(() => {
    Promise.all([loadPlans(), loadActivePlanId()]).then(([l, a]) => {
      setPlans(l);
      setActivePlanId(a);
    });
  }, [dataVersion]);
  const openPlan = (id: string | null) => {
    setActivePlanId(id);
    saveActivePlanId(id);
  };
  /** Saves all the plans; show = the tab to open (undefined = stay). */
  const persistPlans = (l: WorkoutPlan[], show?: string | null) => {
    setPlans(l);
    if (show !== undefined) openPlan(show);
    savePlans(l).then(() => refreshMorning());
  };
  const persistSched = (x: PlanSchedule | null) => {
    if (cur) persistPlans(plans.map((p) => (p.id === cur.id ? { ...p, schedule: x } : p)));
  };
  /** Deleting a tab opens the one next to it. */
  const removePlan = (id: string) => {
    const i = plans.findIndex((p) => p.id === id);
    const l = plans.filter((p) => p.id !== id);
    persistPlans(l, l[Math.min(Math.max(i, 0), l.length - 1)]?.id ?? null);
  };
  /** ✓ in the name window: a new plan (as a new tab, or instead of the open one), or a new name for a tab. */
  const saveNaming = (replace: boolean) => {
    if (!naming) return;
    const name = nameText.trim().slice(0, 40) || `תוכנית ${plans.length + 1}`;
    if (!naming.days) {
      persistPlans(plans.map((p) => (p.id === naming.id ? { ...p, name } : p)));
      setNaming(null);
      return;
    }
    if (naming.ex) persistEx(naming.ex);
    // a new plan starts out of the calendar (like before)
    if (replace && cur) persistPlans(plans.map((p) => (p.id === cur.id ? { ...p, name, days: naming.days!, schedule: null } : p)), cur.id);
    else {
      const id = newId();
      persistPlans([...plans, { id, name, days: naming.days, schedule: null }], id);
    }
    if (naming.added) Alert.alert(`📋 ${name}`, `✓ התוכנית נשמרה, ונוספו ${naming.added} תרגילים חדשים ל״התרגילים שלי״.`);
    setNaming(null);
  };
  const moveTab = (id: string, by: number) => {
    const i = plans.findIndex((p) => p.id === id);
    const j = i + by;
    if (i < 0 || j < 0 || j >= plans.length) return;
    const l = [...plans];
    [l[i], l[j]] = [l[j], l[i]];
    persistPlans(l);
  };

  useEffect(() => {
    (async () => {
      setExercises(await loadExercises());
      setLog(await loadWorkoutLog());
    })();
  }, [dataVersion]);

  // 🚗 rides not marked → every step counts (as in the step counter)
  const [ridesOff, setRidesOff] = useState(false);
  useEffect(() => {
    if (active) loadStepsSettings().then((x) => setRidesOff(x.vehicle === false));
  }, [active, dataVersion]);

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

  // ▶️ YouTube search for an exercise (free, no key): English name from the ✨ plan if we have it.
  const youtubeSearchUrl = (name: string, en?: string) => {
    const known = en || exercises.find((x) => x.name === name)?.en;
    const q = known ? `${known} exercise how to` : `${name} תרגיל איך לבצע`;
    return `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`;
  };
  const searchYoutube = async (name: string, en?: string) => {
    try {
      await Linking.openURL(youtubeSearchUrl(name, en));
    } catch {
      Alert.alert('יוטיוב', 'לא ניתן לפתוח את יוטיוב.');
    }
  };

  // 📤 share the plan (WhatsApp, else the share sheet): each exercise with its own video or the ▶️ YouTube search
  const sharePlan = async () => {
    if (!plan) return;
    const lines = [plans.length > 1 && cur ? `🏋️ ${cur.name}` : '🏋️ תוכנית האימון שלי'];
    plan.forEach((d, i) => {
      const day = sched && sched.weekdays[i] != null ? ` (יום ${DAY_LETTERS[sched.weekdays[i]!]}׳)` : '';
      lines.push('', `*${d.name}*${day}`);
      d.exercises.forEach((e) => {
        const own = exercises.find((x) => x.name === e.name)?.videoId;
        const url = (own && videos.get(own)?.v.url) || youtubeSearchUrl(e.name, e.en);
        lines.push(`• ${e.name} – ${e.sets}×${e.reps}`, `▶️ ${url}`);
      });
    });
    const text = lines.join('\n');
    try {
      await Linking.openURL(`whatsapp://send?text=${encodeURIComponent(text)}`);
    } catch {
      try {
        await Share.share({ message: text });
      } catch {}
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
    setOpenGroups((g) => new Set(g).add(OTHER_GROUP)); // show where it went
  };

  const saveExercise = () => {
    if (!exDraft?.id) return;
    const name = exDraft.name.trim();
    if (!name) {
      Alert.alert('חסר שם', 'כתוב שם לתרגיל.');
      return;
    }
    const id = exDraft.id;
    const pair = exDraft.pairWith && exDraft.pairWith !== id ? exDraft.pairWith : undefined;
    const before = exercises.find((x) => x.id === id)?.pairWith;
    persistEx(
      exercises.map((x) => {
        if (x.id === id) return { ...x, name, videoId: exDraft.videoId, restSec: exDraft.restSec, pairWith: pair, group: exDraft.group };
        // a superset goes both ways
        if (pair && x.id === pair) return { ...x, pairWith: id };
        if (x.pairWith === id && x.id !== pair) return { ...x, pairWith: undefined };
        if (before && x.id === before && before !== pair) return { ...x, pairWith: undefined };
        return x;
      })
    );
    setExDraft(null);
    setPickVideo(false);
  };

  // Removes exercises (and their journal entries); clears superset links to them.
  const removeExercises = (ids: Set<string>) => {
    persistEx(
      exercises
        .filter((x) => !ids.has(x.id))
        .map((x) => (x.pairWith && ids.has(x.pairWith) ? { ...x, pairWith: undefined } : x))
    );
    if (log.some((e) => ids.has(e.exerciseId))) persistLog(log.filter((e) => !ids.has(e.exerciseId)));
  };

  // 🗑 on a plan (the open tab, or from the tab's long press): offer to delete its exercises too –
  // only those with nothing in the journal and not in another plan.
  const deletePlan = (target: WorkoutPlan | null = cur) => {
    if (!target) return;
    const inOthers = new Set(plans.filter((p) => p.id !== target.id).flatMap((p) => p.days.flatMap((d) => d.exercises.map((e) => e.name))));
    const names = new Set(target.days.flatMap((d) => d.exercises.map((e) => e.name)));
    const unused = exercises.filter((x) => names.has(x.name) && !inOthers.has(x.name) && !(byExercise.get(x.id)?.length));
    const title = `📋 ${target.name}`;
    const inCal = !!target.schedule;
    if (!unused.length) {
      confirm(title, inCal ? 'למחוק את התוכנית? היא תוסר גם מלוח השנה.' : 'למחוק את התוכנית?', 'מחק', () => removePlan(target.id));
      return;
    }
    Alert.alert(
      title,
      `${inCal ? 'התוכנית תוסר גם מלוח השנה.\n\n' : ''}למחוק גם את ${unused.length} התרגילים מהתוכנית שעוד לא רשמת עליהם כלום ביומן?\n(תרגיל שיש לו רישום ביומן נשאר)`,
      [
        { text: 'ביטול', style: 'cancel' },
        { text: 'רק את התוכנית', onPress: () => removePlan(target.id) },
        {
          text: 'מחק הכול',
          style: 'destructive',
          onPress: () => {
            removePlan(target.id);
            removeExercises(new Set(unused.map((x) => x.id)));
          },
        },
      ]
    );
  };

  // Multi-select: long press on an exercise → ☐ next to each, delete several at once.
  const [selected, setSelected] = useState<Set<string> | null>(null);
  const toggleSel = (id: string) =>
    setSelected((cur) => {
      const n = new Set(cur ?? []);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });
  const deleteSelected = () => {
    if (!selected?.size) return;
    const ids = selected;
    const n = log.filter((e) => ids.has(e.exerciseId)).length;
    confirm(
      'מחיקת תרגילים',
      `למחוק ${ids.size} תרגילים${n ? ` ואת ${n} הרישומים שלהם ביומן` : ''}?`,
      'מחק',
      () => {
        removeExercises(ids);
        setSelected(null);
      }
    );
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
    const toDraft = (sets: WorkoutSet[]): SetDraft[] =>
      sets.map((x) => ({ reps: String(x.reps), weight: x.weight ? fmtNum(x.weight) : '', warmup: x.warmup }));
    const prev = (byExercise.get(exerciseId) ?? []).filter((e) => e.date < forDate).pop();
    // how the last time felt → a hint for today's weight
    let feelHint: string | undefined;
    const rated = (prev?.sets ?? []).filter((x) => !x.warmup && x.feel);
    if (rated.length >= 2) {
      if (rated.every((x) => x.feel === 1)) feelHint = '😊 בפעם הקודמת כל הסטים היו קלים – אולי להוסיף משקל (2.5 ק״ג) או חזרות.';
      else if (rated.filter((x) => x.feel === 3).length * 2 >= rated.length) feelHint = '😵 בפעם הקודמת היה קשה – כדאי להישאר באותו משקל.';
    }
    if (existing) {
      setLogDraft({
        exerciseId,
        date: forDate,
        sets: existing.sets.map((x) => ({
          reps: String(x.reps),
          weight: x.weight ? fmtNum(x.weight) : '',
          warmup: x.warmup,
          done: !!x.doneAt,
          doneAt: x.doneAt,
          feel: x.feel,
          rest: x.rest,
        })),
        note: existing.note ?? '',
        entryId: existing.id,
        fromLast: false,
        feelHint,
      });
      return;
    }
    setLogDraft({
      exerciseId,
      date: forDate,
      sets: prev ? toDraft(prev.sets) : [{ reps: '', weight: '' }],
      note: '',
      fromLast: !!prev,
      feelHint,
    });
  };

  const updateSet = (i: number, patch: Partial<SetDraft>) =>
    setLogDraft((d) => (d ? { ...d, sets: d.sets.map((x, j) => (j === i ? { ...x, ...patch } : x)) } : d));

  const draftSets = (list: SetDraft[]): WorkoutSet[] => {
    const sets: WorkoutSet[] = [];
    for (const x of list) {
      const reps = num(x.reps);
      if (!reps) continue;
      const weight = num(x.weight);
      const out: WorkoutSet = { reps: Math.round(reps) };
      if (weight) out.weight = weight;
      if (x.warmup) out.warmup = true;
      if (x.done && x.doneAt) out.doneAt = x.doneAt;
      if (x.feel) out.feel = x.feel;
      if (x.rest) out.rest = x.rest;
      sets.push(out);
    }
    return sets;
  };

  const saveLog = () => {
    if (!logDraft) return;
    const sets = draftSets(logDraft.sets);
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

  // ---------- "✓ התאמנתי" (1.68.0): a whole plan day into the journal in one tap ----------

  /** What is written for a planned exercise: the sets of the last time, or the plan's own numbers. */
  const quickSets = (exerciseId: string | undefined, sets: number, reps: string, forDate: string): { sets: WorkoutSet[]; note?: string } => {
    const prev = exerciseId ? (byExercise.get(exerciseId) ?? []).filter((e) => e.date < forDate).pop() : undefined;
    if (prev) return { sets: prev.sets.map(({ reps: r, weight, warmup }) => ({ reps: r, ...(weight ? { weight } : {}), ...(warmup ? { warmup } : {}) })) };
    const n = Number(/\d+/.exec(reps)?.[0]) || 1;
    // "30 שניות", "עד כשל": the number alone doesn't tell, so the plan's words are kept as a note
    const note = /^[\d\s\-–]+$/.test(reps) ? undefined : `לפי התוכנית: ${sets}×${reps}`;
    return { sets: Array.from({ length: Math.max(1, Math.min(10, Math.round(sets) || 1)) }, () => ({ reps: n })), note };
  };

  const logPlanDay = (d: AiPlanDay, forDate: string) => {
    const has = new Set(log.filter((e) => e.date === forDate).map((e) => e.exerciseId));
    const todo = d.exercises.filter((e, i) => {
      const x = exercises.find((y) => y.name === e.name);
      return !(x && has.has(x.id)) && d.exercises.findIndex((y) => y.name === e.name) === i;
    });
    if (!todo.length) {
      Alert.alert('כבר רשום ✓', 'כל התרגילים של האימון הזה כבר נמצאים ביומן של אותו יום.');
      return;
    }
    const save = () => {
      const added: Exercise[] = [];
      const entries: WorkoutEntry[] = todo.map((e, i) => {
        let x = exercises.find((y) => y.name === e.name);
        const q = quickSets(x?.id, e.sets, e.reps, forDate);
        if (!x) {
          x = { id: newId(), name: e.name, group: e.group, en: e.en, createdAt: Date.now() };
          added.push(x);
        }
        return { id: newId(), date: forDate, exerciseId: x.id, sets: q.sets, note: q.note, at: Date.now() + i };
      });
      if (added.length) persistEx([...exercises, ...added]);
      persistLog([...log, ...entries]);
      const undo = async () => {
        const ids = new Set(entries.map((e) => e.id));
        const left = (await loadWorkoutLog()).filter((e) => !ids.has(e.id));
        persistLog(left);
        const mine = new Set(added.map((x) => x.id));
        if (mine.size) persistEx((await loadExercises()).filter((x) => !mine.has(x.id) || left.some((e) => e.exerciseId === x.id)));
      };
      Alert.alert('כל הכבוד! 💪', `${entries.length === 1 ? 'תרגיל אחד נרשם' : `${entries.length} תרגילים נרשמו`} ביומן. לחיצה על תרגיל ביומן מאפשרת לתקן.`, [
        { text: '↩ בטל', style: 'destructive', onPress: undo },
        { text: 'אישור' },
      ]);
    };
    Alert.alert(
      '✓ התאמנתי',
      `לרשום את "${d.name}" ביומן של ${dayTitle(forDate)}?\n\nכל תרגיל יירשם כמו בפעם האחרונה שעשית אותו. תרגיל שעוד לא רשמת – לפי המספרים בתוכנית.`,
      [
        { text: 'ביטול', style: 'cancel' },
        { text: '✓ רשום', onPress: save },
      ]
    );
  };

  // ---------- ✓ a set → rest (1.29.0) ----------

  const doneSet = async (i: number) => {
    const d = logDraft;
    if (!d) return;
    const x = d.sets[i];
    if (x.done) {
      // un-tick
      setLogDraft({ ...d, sets: d.sets.map((y, j) => (j === i ? { ...y, done: false, doneAt: undefined } : y)), pr: undefined });
      return;
    }
    const reps = num(x.reps);
    if (!reps) {
      Alert.alert('חסרות חזרות', 'כתוב כמה חזרות עשית בסט הזה.');
      return;
    }
    const settings = await loadRestSettings();
    const now = Date.now();
    const today = localDateString();
    const ex = exercises.find((e) => e.id === d.exerciseId);
    const exNm = ex?.name ?? '';
    const entryId = d.entryId ?? newId();
    let sets: SetDraft[] = d.sets.map((y, j) => (j === i ? { ...y, done: true, doneAt: now } : y));
    let nextLog = [...log];

    // the session, and how long the previous rest really was
    let sess: WorkoutSession = (await loadSession()) ?? { date: today, startAt: now, lastAt: now, sets: 0, restSec: 0, rests: 0, prs: [] };
    const pend = sess.pending;
    if (pend) {
      const taken = Math.round((now - workSec(Math.round(reps)) * 1000 - pend.startAt) / 1000);
      if (taken > 0 && taken < 15 * 60) {
        sess = { ...sess, restSec: sess.restSec + taken, rests: sess.rests + 1 };
        if (pend.entryId === entryId) sets = sets.map((y) => (y.doneAt === pend.doneAt ? { ...y, rest: taken } : y));
        else
          nextLog = nextLog.map((e) =>
            e.id === pend.entryId ? { ...e, sets: e.sets.map((y) => (y.doneAt === pend.doneAt ? { ...y, rest: taken } : y)) } : e
          );
      }
    }
    sess = { ...sess, pending: undefined, lastAt: now, sets: sess.sets + 1 };

    // personal record?
    let pr: string | undefined;
    if (!x.warmup) {
      const history = nextLog.filter((e) => e.exerciseId === d.exerciseId && e.id !== entryId);
      const earlier = [...history.flatMap((e) => e.sets), ...draftSets(sets.filter((y, j) => j !== i && y.done))].filter((y) => !y.warmup);
      const w = num(x.weight);
      if (history.length && earlier.length) {
        if (w) {
          const best = Math.max(0, ...earlier.map((y) => y.weight ?? 0));
          if (best > 0 && w > best) pr = `שיא חדש: ${fmtNum(w)} ק״ג!`;
        } else {
          const best = Math.max(0, ...earlier.filter((y) => !y.weight).map((y) => y.reps));
          if (best > 0 && reps > best) pr = `שיא חדש: ${Math.round(reps)} חזרות!`;
        }
      }
    }
    if (pr) sess = { ...sess, prs: [...sess.prs, `${exNm} – ${pr.replace('שיא חדש: ', '').replace('!', '')}`] };
    const water = settings.waterEvery > 0 && sess.sets % settings.waterEvery === 0;

    // save now (the window stays open)
    const entrySets = draftSets(sets);
    const old = nextLog.find((e) => e.id === entryId);
    nextLog = [
      ...nextLog.filter((e) => e.id !== entryId),
      { id: entryId, date: d.date, exerciseId: d.exerciseId, sets: entrySets, note: d.note.trim() || undefined, at: old?.at ?? now },
    ];
    persistLog(nextLog);

    // superset: straight to the partner while it's behind in this round
    const partner = ex?.pairWith ? exercises.find((e) => e.id === ex.pairWith) : undefined;
    const doneCount = (list: WorkoutSet[] | SetDraft[]) => (list as { doneAt?: number; warmup?: boolean }[]).filter((y) => y.doneAt && !y.warmup).length;
    const partnerDone = partner ? doneCount(nextLog.find((e) => e.exerciseId === partner.id && e.date === d.date)?.sets ?? []) : 0;
    if (partner && !x.warmup && partnerDone < doneCount(entrySets)) {
      persistSession(sess);
      setLogDraft({ ...d, sets, entryId, pr, supersetTo: partner.id });
      return;
    }

    // the rest
    let sec = ex?.restSec ?? GOAL_REST[settings.goal];
    if (partner) sec = Math.max(sec, partner.restSec ?? GOAL_REST[settings.goal]);
    if (x.warmup) sec = Math.min(sec, 60);
    const nextIdx = sets.findIndex((y, j) => j > i && !y.done && num(y.reps));
    const firstOpen = nextIdx >= 0 ? nextIdx : sets.findIndex((y) => !y.done && num(y.reps));
    const isLast = firstOpen < 0;
    if (isLast) sec += settings.transitionExtra;
    let next: string;
    let nextWeight: number | undefined;
    let sayEnd: string;
    if (isLast && !partner) {
      next = `סיימת את ${exNm} – לתרגיל הבא`;
      sayEnd = 'קדימה, לתרגיל הבא';
    } else if (partner) {
      next = `סופרסט – חוזרים ל${partner.name}`;
      sayEnd = `קדימה, ${partner.name}`;
    } else {
      const ny = sets[firstOpen];
      nextWeight = num(ny.weight);
      const prevEntry = (byExercise.get(d.exerciseId) ?? []).filter((e) => e.date < d.date).pop();
      const py = prevEntry?.sets[firstOpen];
      next =
        `סט ${firstOpen + 1} מתוך ${sets.length}${ny.warmup ? ' (חימום)' : ''} · ${nextWeight ? `${fmtNum(nextWeight)} ק״ג × ` : ''}${ny.reps}` +
        (py ? ` (בפעם הקודמת: ${py.weight ? `${fmtNum(py.weight)} × ` : ''}${py.reps})` : '');
      sayEnd = ny.warmup ? `קדימה, סט חימום של ${exNm}` : `קדימה! סט ${firstOpen + 1} של ${exNm}`;
    }
    const meta: RestMeta = {
      exerciseId: d.exerciseId,
      entryId,
      date: d.date,
      setIdx: now, // the set's "doneAt": identifies it for "how was it?"
      next,
      nextWeight,
      nextExerciseId: partner?.id,
      water,
      pr,
      feelAsked: !x.warmup,
    };
    if (settings.autoStart) {
      await startRest({
        sec,
        title: `⏱ מנוחה · ${exNm}`,
        sub: next,
        sayStart: [pr ? 'שיא אישי חדש!' : '', water ? 'זמן לשתות מים' : ''].filter(Boolean).join('. '),
        sayEnd,
        meta,
      });
      sess = { ...sess, pending: { entryId, doneAt: now, startAt: now } };
    }
    persistSession(sess);
    setLogDraft({ ...d, sets, entryId, pr, supersetTo: undefined });
  };

  /** "how was it?" on the rest card → saved on that set. */
  const onFeel = (meta: RestMeta, feel: 1 | 2 | 3) => {
    if (!meta.entryId || !meta.setIdx) return;
    const at = meta.setIdx;
    persistLog(log.map((e) => (e.id === meta.entryId ? { ...e, sets: e.sets.map((y) => (y.doneAt === at ? { ...y, feel } : y)) } : e)));
    setLogDraft((d) => (d && d.entryId === meta.entryId ? { ...d, sets: d.sets.map((y) => (y.doneAt === at ? { ...y, feel } : y)) } : d));
  };

  const addWarmup = async () => {
    const d = logDraft;
    if (!d) return;
    const w = Math.max(0, ...d.sets.filter((y) => !y.warmup).map((y) => num(y.weight) ?? 0));
    const { barKg } = await loadRestSettings();
    const warm = warmupSets(w, barKg || 0);
    if (!warm.length) {
      Alert.alert('🔥 חימום', 'כדי להציע סטי חימום צריך משקל בסטים (לפחות 20 ק״ג מעל המוט).');
      return;
    }
    setLogDraft({ ...d, sets: [...warm.map((x) => ({ reps: String(x.reps), weight: fmtNum(x.weight), warmup: true })), ...d.sets] });
  };

  /** Superset: keep what's in the window, then open the partner for the same day. */
  const openExerciseNow = (exerciseId: string) => {
    const d = logDraft;
    if (!d) return;
    const sets = draftSets(d.sets);
    if (sets.length) {
      const id = d.entryId ?? newId();
      const old = log.find((e) => e.id === id);
      persistLog([
        ...log.filter((e) => e.id !== id),
        { id, date: d.date, exerciseId: d.exerciseId, sets, note: d.note.trim() || undefined, at: old?.at ?? Date.now() },
      ]);
    }
    setLogDraft(null);
    setTimeout(() => openLog(exerciseId, d.date), 50);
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
    // 👣 steps of each day under the number (1.43.0); nothing when the step counter was never used
    const stepDays = GeoAlarm.available ? sureDays(GeoAlarm.stepsState(), { vehicle: ridesOff ? false : undefined }) : {};
    const stepsOf = (ymd: string) => (stepDays[ymd] ?? []).reduce((a, b) => a + (b || 0), 0);
    const hasSteps = Object.keys(stepDays).some((k) => k.startsWith(monthPrefix));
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
              const planned = !trained && plannedInAll(ymd, plans).length > 0;
              const sel = ymd === date;
              return (
                <TouchableOpacity key={di} style={s.cell} onPress={() => setDate(ymd)}>
                  <View style={[s.dayDot, planned && s.dayPlanned, sel && s.daySelected, trained && s.dayTrained]}>
                    <Text style={[s.dayText, trained && s.dayTextTrained, ymd === today && s.dayToday]}>{d}</Text>
                  </View>
                  {hasSteps ? (
                    <Text style={s.daySteps} numberOfLines={1}>
                      {stepsOf(ymd) ? (stepsOf(ymd) >= 1000 ? `${(stepsOf(ymd) / 1000).toFixed(1)}k` : stepsOf(ymd)) : ' '}
                    </Text>
                  ) : null}
                </TouchableOpacity>
              );
            })}
          </View>
        ))}
        <Text style={[styles.itemSub, { marginTop: 8, textAlign: 'center' }]}>
          השבוע: {weekCount} ימי אימון · ב{MONTHS[month.m]}: {monthCount}
        </Text>
        {plans.some((p) => p.schedule) ? (
          <Text style={[styles.itemSub, { marginTop: 2, textAlign: 'center' }]}>צבוע = התאמנת · עיגול = אימון מתוכנן</Text>
        ) : null}
        {hasSteps ? <Text style={[styles.itemSub, { marginTop: 2, textAlign: 'center' }]}>המספר הקטן = צעדים באותו יום 👣</Text> : null}
      </View>
    );
  };

  // ---------- graph ----------

  const graphPopup = () => {
    const ex = exercises.find((x) => x.id === graphId);
    const entries = graphId ? byExercise.get(graphId) ?? [] : [];
    const byWeight = entries.some((e) => e.sets.some((x) => x.weight));
    const work = (e: WorkoutEntry) => e.sets.filter((x) => !x.warmup);
    const value = (e: WorkoutEntry) =>
      byWeight ? Math.max(0, ...work(e).map((x) => x.weight ?? 0)) : work(e).reduce((a, x) => a + x.reps, 0);
    // rest: average, and how the next set went after a long vs a short rest
    const restAvg = avgRest(entries);
    const pairs: { rest: number; reps: number }[] = [];
    for (const e of entries) {
      const w = work(e);
      for (let k = 1; k < w.length; k++) if (w[k - 1].rest) pairs.push({ rest: w[k - 1].rest as number, reps: w[k].reps });
    }
    let restInsight = '';
    if (pairs.length >= 6) {
      const sorted = [...pairs].sort((a, b) => a.rest - b.rest);
      const mid = sorted[Math.floor(sorted.length / 2)].rest;
      const avg = (l: typeof pairs) => (l.length ? l.reduce((a, x) => a + x.reps, 0) / l.length : 0);
      const long = pairs.filter((x) => x.rest > mid);
      const short = pairs.filter((x) => x.rest <= mid);
      if (long.length >= 2 && short.length >= 2)
        restInsight = `אחרי מנוחה של יותר מ-${mmss(mid)} עשית בממוצע ${fmtNum(avg(long))} חזרות בסט הבא, ואחרי מנוחה קצרה יותר ${fmtNum(avg(short))}.`;
    }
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
            {restAvg ? <Text style={styles.itemSub}>⏱ מנוחה ממוצעת בין סטים: {mmss(restAvg)}</Text> : null}
            {restInsight ? <Text style={styles.itemSub}>💡 {restInsight}</Text> : null}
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
            <RestMini visible={!!logDraft} />
            {logDraft.pr ? (
              <View style={{ backgroundColor: c.okBg, borderRadius: 12, padding: 8, marginBottom: 8 }}>
                <Text style={[styles.itemTitle, { color: c.okText }]}>🏆 {logDraft.pr}</Text>
              </View>
            ) : null}
            {logDraft.supersetTo ? (
              <TouchableOpacity style={[styles.greenBtnWide, { marginBottom: 8 }]} onPress={() => openExerciseNow(logDraft.supersetTo!)}>
                <Text style={styles.whiteBtnText}>➡️ סופרסט: עכשיו {exName(logDraft.supersetTo)}</Text>
              </TouchableOpacity>
            ) : null}
            {logDraft.fromLast ? <Text style={styles.hintText}>מולא לפי הפעם הקודמת – שנה מה שצריך.</Text> : null}
            {logDraft.feelHint ? <Text style={styles.hintText}>{logDraft.feelHint}</Text> : null}
            {ex?.videoId ? (
              <TouchableOpacity onPress={() => openVideo(ex.videoId)} style={{ marginBottom: 8 }}>
                <Text style={styles.linkText}>🎬 איך עושים את התרגיל</Text>
              </TouchableOpacity>
            ) : ex ? (
              <TouchableOpacity onPress={() => searchYoutube(ex.name, ex.en)} style={{ marginBottom: 8 }}>
                <Text style={styles.linkText}>▶️ איך עושים את התרגיל (יוטיוב)</Text>
              </TouchableOpacity>
            ) : null}
            <View style={[styles.row, { marginBottom: 2 }]}>
              <Text style={[styles.label, { width: 44 }]}>סט</Text>
              <Text style={[styles.label, styles.flex1]}>חזרות</Text>
              <Text style={[styles.label, styles.flex1]}>משקל (ק״ג)</Text>
              <Text style={[styles.label, { width: 44, textAlign: 'center' }]}>בוצע</Text>
              <View style={{ width: 36 }} />
            </View>
            {logDraft.sets.map((x, i) => (
              <View key={i} style={styles.row}>
                <Text style={[styles.itemTitle, { width: 44, textAlign: 'center' }, x.warmup && { color: c.muted }]}>
                  {x.warmup ? '🔥' : i + 1}
                  {x.feel ? (x.feel === 1 ? '😊' : x.feel === 2 ? '😐' : '😵') : ''}
                </Text>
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
                  style={[s.doneBtn, x.done && { backgroundColor: c.success, borderColor: c.success }]}
                  onPress={() => doneSet(i)}
                  accessibilityLabel={x.done ? 'בטל סימון' : 'סיימתי את הסט'}
                >
                  <Text style={[s.doneText, x.done && { color: c.card }]}>✓</Text>
                </TouchableOpacity>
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
            {!logDraft.sets.some((y) => y.warmup) && logDraft.sets.some((y) => (num(y.weight) ?? 0) >= 30) ? (
              <TouchableOpacity onPress={addWarmup} style={{ marginBottom: 6 }}>
                <Text style={styles.linkText}>🔥 הוסף סטי חימום (50% · 70% · 85%)</Text>
              </TouchableOpacity>
            ) : null}
            <Text style={styles.hintText}>
              ✓ כשסיימת סט – הוא נשמר והמנוחה מתחילה. בלי משקל (משקל גוף)? השאר ריק.
            </Text>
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
            <Text style={styles.label}>💪 קבוצת שריר (לסידור ברשימה)</Text>
            <View style={[styles.row, { flexWrap: 'wrap', marginBottom: 8 }]}>
              {[...new Set([...MUSCLE_GROUPS, ...exercises.map((x) => x.group?.trim()).filter((g): g is string => !!g)])].map((g) => (
                <TouchableOpacity
                  key={g}
                  style={[styles.chip, exDraft.group === g && styles.chipActive]}
                  onPress={() => setExDraft({ ...exDraft, group: exDraft.group === g ? undefined : g })}
                >
                  <Text style={[styles.chipText, exDraft.group === g && styles.chipTextActive]}>{g}</Text>
                </TouchableOpacity>
              ))}
            </View>
            <Text style={styles.label}>⏱ מנוחה בין הסטים בתרגיל הזה</Text>
            <View style={[styles.row, { flexWrap: 'wrap', marginBottom: 8 }]}>
              <TouchableOpacity
                style={[styles.chip, exDraft.restSec === undefined && styles.chipActive]}
                onPress={() => setExDraft({ ...exDraft, restSec: undefined })}
              >
                <Text style={[styles.chipText, exDraft.restSec === undefined && styles.chipTextActive]}>לפי המטרה</Text>
              </TouchableOpacity>
              {REST_CHOICES.map((sec) => (
                <TouchableOpacity
                  key={sec}
                  style={[styles.chip, exDraft.restSec === sec && styles.chipActive]}
                  onPress={() => setExDraft({ ...exDraft, restSec: sec })}
                >
                  <Text style={[styles.chipText, exDraft.restSec === sec && styles.chipTextActive]}>{restLabel(sec)}</Text>
                </TouchableOpacity>
              ))}
            </View>
            <Text style={styles.label}>🔗 סופרסט עם (בלי מנוחה ביניהם, מנוחה אחרי שניהם)</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 10 }} contentContainerStyle={{ gap: 6 }}>
              <TouchableOpacity style={[styles.chip, !exDraft.pairWith && styles.chipActive]} onPress={() => setExDraft({ ...exDraft, pairWith: undefined })}>
                <Text style={[styles.chipText, !exDraft.pairWith && styles.chipTextActive]}>בלי</Text>
              </TouchableOpacity>
              {exercises
                .filter((x) => x.id !== exDraft.id)
                .map((x) => (
                  <TouchableOpacity
                    key={x.id}
                    style={[styles.chip, exDraft.pairWith === x.id && styles.chipActive]}
                    onPress={() => setExDraft({ ...exDraft, pairWith: x.id })}
                  >
                    <Text style={[styles.chipText, exDraft.pairWith === x.id && styles.chipTextActive]}>{x.name}</Text>
                  </TouchableOpacity>
                ))}
            </ScrollView>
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

  // ---------- workout summary (🏁) ----------

  const summaryPopup = () => {
    if (!summaryOpen) return null;
    const today = localDateString();
    const entries = log.filter((e) => e.date === today).sort((a, b) => a.at - b.at);
    const work = entries.flatMap((e) => e.sets.filter((x) => !x.warmup));
    const volume = work.reduce((a, x) => a + x.reps * (x.weight ?? 0), 0);
    const times = entries.flatMap((e) => e.sets.map((x) => x.doneAt ?? 0)).filter(Boolean);
    const start = session?.startAt ?? (times.length ? Math.min(...times) : 0);
    const end = times.length ? Math.max(...times) : Date.now();
    const restAll = avgRest(entries);
    const finish = () => {
      persistSession(null);
      restStop();
      setSummaryOpen(false);
    };
    return (
      <PopupShell
        visible
        title="🏁 סיכום האימון"
        onClose={() => setSummaryOpen(false)}
        yellow={false}
        footer={
          <View style={[styles.row, { marginBottom: 0 }]}>
            <TouchableOpacity style={[styles.greenBtnWide, styles.flex1]} onPress={finish}>
              <Text style={styles.whiteBtnText}>🏁 סיים אימון</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.grayBtn, styles.flex1, { alignItems: 'center' }]} onPress={() => setSummaryOpen(false)}>
              <Text style={styles.grayBtnText}>עוד לא</Text>
            </TouchableOpacity>
          </View>
        }
      >
        {entries.length === 0 ? (
          <Text style={styles.emptyText}>עוד לא נרשם היום אף סט.</Text>
        ) : (
          <>
            <View style={[styles.row, { flexWrap: 'wrap' }]}>
              {start ? <Stat label="זמן אימון" value={hmmss((end - start) / 1000)} styles={styles} c={c} /> : null}
              <Stat label="תרגילים" value={String(entries.length)} styles={styles} c={c} />
              <Stat label="סטים" value={String(work.length)} styles={styles} c={c} />
              {volume ? <Stat label="נפח (ק״ג × חזרות)" value={Math.round(volume).toLocaleString('he-IL')} styles={styles} c={c} /> : null}
              {restAll ? <Stat label="מנוחה ממוצעת" value={mmss(restAll)} styles={styles} c={c} /> : null}
            </View>
            {session?.prs.length ? (
              <View style={{ backgroundColor: c.okBg, borderRadius: 12, padding: 10, marginVertical: 8 }}>
                <Text style={[styles.itemTitle, { color: c.okText }]}>🏆 שיאים חדשים היום</Text>
                {session.prs.map((x, i) => (
                  <Text key={i} style={[styles.itemSub, { color: c.okText }]}>
                    • {x}
                  </Text>
                ))}
              </View>
            ) : null}
            <Text style={[styles.label, { marginTop: 8 }]}>התרגילים</Text>
            {entries.map((e) => {
              const r = avgRest([e]);
              const usual = avgRest((byExercise.get(e.exerciseId) ?? []).filter((x) => x.date !== today));
              const diff = r && usual ? Math.round(((r - usual) / usual) * 100) : 0;
              return (
                <View key={e.id} style={s.histRow}>
                  <View style={styles.flex1}>
                    <Text style={styles.itemTitle}>{exName(e.exerciseId)}</Text>
                    <Text style={styles.itemSub}>{setsSummary(e.sets)}</Text>
                    {r ? (
                      <Text style={styles.itemSub}>
                        ⏱ מנוחה {mmss(r)}
                        {usual && Math.abs(diff) >= 15 ? ` · ${diff > 0 ? `${diff}% יותר` : `${-diff}% פחות`} מהרגיל (${mmss(usual)})` : ''}
                      </Text>
                    ) : null}
                  </View>
                </View>
              );
            })}
          </>
        )}
      </PopupShell>
    );
  };

  // 📅 put the plan in the calendar: weekday per plan day, from / until
  const schedPopup = () => {
    const d = schedDraft;
    const today = localDateString();
    const addMonths = (n: number) => {
      const x = parseYMD(d?.from) ?? new Date();
      return localDateString(new Date(x.getFullYear(), x.getMonth() + n, x.getDate()));
    };
    return (
      <PopupShell
        visible={!!d && !!plan}
        title="📅 הכנס ללוח השנה"
        onClose={() => setSchedDraft(null)}
        yellow={false}
        footer={
          <TouchableOpacity
            style={styles.darkBtn}
            onPress={() => {
              if (!d) return;
              if (!d.weekdays.some((w) => w != null)) {
                Alert.alert('📅 לוח השנה', 'בחר יום בשבוע לפחות לאימון אחד.');
                return;
              }
              if (d.until && d.until < d.from) {
                Alert.alert('📅 לוח השנה', 'תאריך הסיום לפני תאריך ההתחלה.');
                return;
              }
              persistSched(d);
              setSchedDraft(null);
            }}
          >
            <Text style={styles.whiteBtnTextBig}>✓ שמור</Text>
          </TouchableOpacity>
        }
      >
        {d && plan ? (
          <>
            {plan.map((day, i) => (
              <View key={i} style={{ marginBottom: 10 }}>
                <Text style={styles.itemTitle}>{day.name}</Text>
                <View style={[styles.row, { flexWrap: 'wrap', gap: 4, marginTop: 4 }]}>
                  {DAY_LETTERS.map((l, wd) => {
                    const on = d.weekdays[i] === wd;
                    return (
                      <TouchableOpacity
                        key={wd}
                        style={[styles.segment, { flex: 0, minHeight: 36, width: 38, paddingVertical: 6 }, on && styles.segmentOn]}
                        onPress={() => {
                          const w = [...d.weekdays];
                          w[i] = on ? null : wd;
                          setSchedDraft({ ...d, weekdays: w });
                        }}
                      >
                        <Text style={[styles.segmentText, on && styles.segmentTextOn]}>{l}</Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </View>
            ))}
            <Text style={[styles.label, { marginTop: 4 }]}>מתאריך</Text>
            <TouchableOpacity style={styles.grayBtn} onPress={() => pickDate(d.from, (x) => setSchedDraft({ ...d, from: x }), false)}>
              <Text style={styles.grayBtnText}>📆 {d.from === today ? 'היום' : displayYMD(d.from)}</Text>
            </TouchableOpacity>
            <Text style={[styles.label, { marginTop: 10 }]}>עד תאריך</Text>
            <View style={[styles.row, { flexWrap: 'wrap', gap: 6 }]}>
              {(
                [
                  ['בלי סוף', undefined],
                  ['חודש', addMonths(1)],
                  ['חודשיים', addMonths(2)],
                  ['3 חודשים', addMonths(3)],
                ] as [string, string | undefined][]
              ).map(([label, v]) => {
                const on = d.until === v;
                return (
                  <TouchableOpacity key={label} style={[styles.chip, on && styles.segmentOn]} onPress={() => setSchedDraft({ ...d, until: v })}>
                    <Text style={[styles.segmentText, on && styles.segmentTextOn]}>{label}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>
            <TouchableOpacity
              style={[styles.grayBtn, { marginTop: 8 }]}
              onPress={() => pickDate(d.until ?? addMonths(1), (x) => setSchedDraft({ ...d, until: x }), false)}
            >
              <Text style={styles.grayBtnText}>📆 {d.until ? displayYMD(d.until) : 'בחר תאריך'}</Text>
            </TouchableOpacity>
            <Text style={[styles.hintText, { marginTop: 8 }]}>חוזר כל שבוע בימים שבחרת. ימים מתוכננים מסומנים בלוח השנה בעיגול.</Text>
          </>
        ) : null}
      </PopupShell>
    );
  };

  // 📋 name of a plan: after ✨ (new tab / instead of the open one) or ✏️ renaming a tab
  const namingPopup = () => {
    const isNew = !!naming?.days;
    return (
      <PopupShell
        visible={!!naming}
        title={isNew ? '📋 שם לתוכנית' : '✏️ שם התוכנית'}
        onClose={() => setNaming(null)}
        yellow={false}
        footer={
          isNew && cur ? (
            <View style={styles.row}>
              <TouchableOpacity style={[styles.darkBtn, styles.flex1]} onPress={() => saveNaming(false)}>
                <Text style={[styles.whiteBtnText, styles.centerText]}>שמור כטאב חדש</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.grayBtn, styles.flex1, { justifyContent: 'center' }]} onPress={() => saveNaming(true)}>
                <Text style={[styles.grayBtnText, styles.centerText]} numberOfLines={2}>{`החלף את "${cur.name}"`}</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <TouchableOpacity style={styles.darkBtn} onPress={() => saveNaming(false)}>
              <Text style={styles.whiteBtnTextBig}>✓ שמור</Text>
            </TouchableOpacity>
          )
        }
      >
        <TextInput
          style={styles.input}
          value={nameText}
          onChangeText={setNameText}
          placeholder="למשל: חדר כושר, בבית, ריצה"
          placeholderTextColor={c.muted}
          maxLength={40}
          selectTextOnFocus
        />
        {isNew ? (
          <Text style={[styles.hintText, { marginTop: 8 }]}>
            {naming?.days?.length} ימים: {naming?.days?.map((d) => d.name).join(' · ')}
          </Text>
        ) : null}
      </PopupShell>
    );
  };

  // long press on a tab: rename, move, delete
  const tabMenuPopup = () => {
    const i = plans.findIndex((p) => p.id === tabMenu);
    const p = plans[i];
    const item = (label: string, onPress: () => void) => (
      <TouchableOpacity key={label} style={[styles.grayBtn, { marginBottom: 8 }]} onPress={onPress}>
        <Text style={styles.grayBtnText}>{label}</Text>
      </TouchableOpacity>
    );
    return (
      <PopupShell visible={!!p} title={p ? `📋 ${p.name}` : ''} onClose={() => setTabMenu(null)} yellow={false}>
        {p ? (
          <>
            {item('✏️ שנה שם', () => {
              setTabMenu(null);
              setNameText(p.name);
              setNaming({ id: p.id });
            })}
            {/* the tabs run right to left: right = earlier */}
            {i > 0 ? item('➡️ הזז ימינה', () => moveTab(p.id, -1)) : null}
            {i < plans.length - 1 ? item('⬅️ הזז שמאלה', () => moveTab(p.id, 1)) : null}
            {item('🗑 מחק תוכנית', () => {
              setTabMenu(null);
              deletePlan(p);
            })}
          </>
        ) : null}
      </PopupShell>
    );
  };

  // ---------- render ----------

  const doneToday = new Set(dayEntries.map((e) => e.exerciseId));

  // plan card: one day at a time (1.42.0)
  const shownDay =
    plan && cur ? (planDay?.plan === cur.id && planDay.i < plan.length ? planDay.i : Math.min(defaultPlanDay(plan, sched), plan.length - 1)) : 0;
  // "התרגילים שלי": folded groups, or a flat list of matches while searching
  const q = exQuery.trim();
  const exGroups = (() => {
    const m = new Map<string, Exercise[]>();
    for (const x of exercises) {
      const g = groupOf(x);
      m.set(g, [...(m.get(g) ?? []), x]);
    }
    return [...m.entries()].sort((a, b) => groupRank(a[0]) - groupRank(b[0]) || a[0].localeCompare(b[0], 'he'));
  })();
  const toggleGroup = (g: string) =>
    setOpenGroups((o) => {
      const n = new Set(o);
      if (n.has(g)) n.delete(g);
      else n.add(g);
      return n;
    });

  return (
    <View style={styles.flex1}>
      <ScrollView contentContainerStyle={styles.deskContent} keyboardShouldPersistTaps="handled">
        <RestCard
          active={active}
          dataVersion={dataVersion}
          session={session}
          exName={exName}
          onFeel={onFeel}
          onOpenExercise={(id) => openLog(id, localDateString())}
          onFinish={() => setSummaryOpen(true)}
        />
        <StepsCard active={active} />
        <TouchableOpacity style={[styles.darkBtn, { marginBottom: 10 }]} onPress={() => setPlanAsk(true)}>
          <Text style={styles.whiteBtnTextBig}>{plan ? '✨ בנה תוכנית נוספת' : '✨ בנה לי תוכנית אימון'}</Text>
        </TouchableOpacity>
        {plan && cur ? (
          <View style={styles.card}>
            <View style={[styles.row, { alignItems: 'center', marginBottom: 4 }]}>
              <Text style={[styles.subTitle, styles.flex1, { marginBottom: 0 }]} onLongPress={() => setTabMenu(cur.id)}>
                {plans.length > 1 ? '📋 התוכניות שלי' : `📋 ${cur.name}`}
              </Text>
              <TouchableOpacity onPress={sharePlan} hitSlop={8} style={{ paddingHorizontal: 6 }} accessibilityLabel="שתף בוואטסאפ">
                <Text style={{ fontSize: 16 }}>📤</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={() => deletePlan()} hitSlop={8} style={{ paddingHorizontal: 6 }}>
                <Text style={{ fontSize: 16 }}>🗑</Text>
              </TouchableOpacity>
            </View>
            {plans.length > 1 ? (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 6, paddingVertical: 6 }}>
                {plans.map((p) => {
                  const on = p.id === cur.id;
                  return (
                    <TouchableOpacity
                      key={p.id}
                      style={[styles.chip, { marginBottom: 0 }, on && styles.segmentOn]}
                      onPress={() => openPlan(p.id)}
                      onLongPress={() => setTabMenu(p.id)}
                      accessibilityLabel={`תוכנית ${p.name}`}
                    >
                      <Text style={[styles.segmentText, on && styles.segmentTextOn]}>{p.name}</Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
            ) : null}
            {plan.length > 1 ? (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 6, paddingVertical: 6 }}>
                {plan.map((d, i) => {
                  const wd = sched ? sched.weekdays[i] : null;
                  const on = i === shownDay;
                  const isToday = wd != null && wd === new Date().getDay();
                  return (
                    <TouchableOpacity
                      key={i}
                      style={[styles.chip, { marginBottom: 0 }, on && styles.segmentOn]}
                      onPress={() => setPlanDay({ plan: cur.id, i })}
                      accessibilityLabel={d.name}
                    >
                      <Text style={[styles.segmentText, on && styles.segmentTextOn]}>
                        {wd != null ? `${DAY_LETTERS[wd]}׳` : `יום ${i + 1}`}
                        {isToday ? ' · היום' : ''}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
            ) : null}
            {plan.map((d, i) => (i !== shownDay ? null :
              <View key={i} style={{ marginTop: 6 }}>
                <Text style={styles.itemTitle}>
                  {d.name}
                  {sched && sched.weekdays[i] != null ? <Text style={styles.itemSub}>{`  · 📅 יום ${DAY_LETTERS[sched.weekdays[i]!]}׳`}</Text> : null}
                </Text>
                {d.exercises.map((e, k) => {
                  const own = exercises.find((x) => x.name === e.name)?.videoId;
                  return (
                    <View key={k} style={[styles.row, { alignItems: 'center' }]}>
                      <Text style={[styles.itemSub, styles.flex1]}>
                        • {e.name} – {e.sets}×{e.reps}
                      </Text>
                      <TouchableOpacity
                        onPress={() => (own ? openVideo(own) : searchYoutube(e.name, e.en))}
                        hitSlop={6}
                        style={{ paddingHorizontal: 8, paddingVertical: 4 }}
                        accessibilityLabel={own ? 'צפה בסרטון' : 'סרטון ביוטיוב'}
                      >
                        <Text style={{ fontSize: 16 }}>{own ? '🎬' : '▶️'}</Text>
                      </TouchableOpacity>
                      {profileForName(e.name, e.en) ? (
                        <TouchableOpacity onPress={() => requestCoach(profileForName(e.name, e.en)!.id)} hitSlop={6} style={{ paddingHorizontal: 6, paddingVertical: 4 }} accessibilityLabel="מאמן AI">
                          <Text style={{ fontSize: 16 }}>🎯</Text>
                        </TouchableOpacity>
                      ) : null}
                    </View>
                  );
                })}
                <TouchableOpacity style={[styles.grayBtn, { marginTop: 8 }]} onPress={() => logPlanDay(d, localDateString())}>
                  <Text style={[styles.grayBtnText, styles.centerText]}>✓ התאמנתי היום</Text>
                </TouchableOpacity>
              </View>
            ))}
            {sched ? (
              <>
                <Text style={[styles.itemSub, { marginTop: 10 }]}>
                  📅 בלוח השנה מ-{displayYMD(sched.from)}
                  {sched.until ? ` עד ${displayYMD(sched.until)}` : ' (בלי סוף)'}
                </Text>
                <View style={[styles.row, { marginTop: 6 }]}>
                  <TouchableOpacity style={[styles.grayBtn, styles.flex1]} onPress={() => setSchedDraft({ ...sched, weekdays: plan.map((_, i) => sched.weekdays[i] ?? null) })}>
                    <Text style={[styles.grayBtnText, styles.centerText]}>✏️ שנה ימים ותאריכים</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.grayBtn, styles.flex1]}
                    onPress={() => confirm('📅 לוח השנה', 'להסיר את התוכנית מלוח השנה? (ימים שהתאמנת בהם נשארים)', 'הסר', () => persistSched(null))}
                  >
                    <Text style={[styles.grayBtnText, styles.centerText]}>📅 הסר מלוח השנה</Text>
                  </TouchableOpacity>
                </View>
              </>
            ) : (
              <TouchableOpacity
                style={[styles.grayBtn, { marginTop: 10 }]}
                onPress={() => setSchedDraft({ weekdays: suggestWeekdays(plan.length), from: localDateString() })}
              >
                <Text style={[styles.grayBtnText, styles.centerText]}>📅 הכנס ללוח השנה</Text>
              </TouchableOpacity>
            )}
          </View>
        ) : null}
        {calendar()}

        <View style={styles.card}>
          <Text style={styles.subTitle}>האימון של {dayTitle(date)}</Text>
          {plannedInAll(date, plans).map(({ day: d, plan: from }, i) => (
            <View key={i} style={{ marginBottom: 8 }}>
              <Text style={styles.itemTitle}>
                📅 מתוכנן: {d.name}
                {plans.length > 1 ? <Text style={styles.itemSub}>{`  (${from.name})`}</Text> : null}
              </Text>
              {d.exercises.map((e, k) => {
                const exo = exercises.find((x) => x.name === e.name);
                const done = !!exo && doneToday.has(exo.id);
                return (
                  <View key={k} style={[styles.row, { alignItems: 'center' }]}>
                    <Text style={[styles.itemSub, styles.flex1]}>
                      {done ? '✅' : '•'} {e.name} – {e.sets}×{e.reps}
                    </Text>
                    <TouchableOpacity
                      onPress={() => (exo?.videoId ? openVideo(exo.videoId) : searchYoutube(e.name, e.en))}
                      hitSlop={6}
                      style={{ paddingHorizontal: 8, paddingVertical: 4 }}
                      accessibilityLabel="סרטון"
                    >
                      <Text style={{ fontSize: 16 }}>{exo?.videoId ? '🎬' : '▶️'}</Text>
                    </TouchableOpacity>
                    {profileForName(e.name, e.en) ? (
                      <TouchableOpacity onPress={() => requestCoach(profileForName(e.name, e.en)!.id)} hitSlop={6} style={{ paddingHorizontal: 6, paddingVertical: 4 }} accessibilityLabel="מאמן AI">
                        <Text style={{ fontSize: 16 }}>🎯</Text>
                      </TouchableOpacity>
                    ) : null}
                    {exo ? (
                      <TouchableOpacity onPress={() => openLog(exo.id, date)} hitSlop={6} style={{ paddingHorizontal: 8, paddingVertical: 4 }} accessibilityLabel="רשום">
                        <Text style={{ fontSize: 16 }}>{done ? '✏️' : '➕'}</Text>
                      </TouchableOpacity>
                    ) : null}
                  </View>
                );
              })}
              {date <= localDateString() && d.exercises.some((e) => !doneToday.has(exercises.find((x) => x.name === e.name)?.id ?? '')) ? (
                <TouchableOpacity style={[styles.grayBtn, { marginTop: 8 }]} onPress={() => logPlanDay(d, date)}>
                  <Text style={[styles.grayBtnText, styles.centerText]}>✓ התאמנתי</Text>
                </TouchableOpacity>
              ) : null}
            </View>
          ))}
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

        <Text style={styles.sectionTitle}>התרגילים שלי{exercises.length ? ` (${exercises.length})` : ''}</Text>
        {exercises.length > 5 ? (
          <View style={[styles.row, { alignItems: 'center', marginBottom: 8 }]}>
            <TextInput
              style={[styles.input, styles.flex1, styles.noMargin]}
              placeholder="🔍 חפש תרגיל…"
              placeholderTextColor={c.muted}
              value={exQuery}
              onChangeText={setExQuery}
            />
            {exQuery ? (
              <TouchableOpacity style={styles.iconBtn} onPress={() => setExQuery('')} accessibilityLabel="נקה חיפוש">
                <Text style={styles.iconBtnText}>✕</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        ) : null}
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
        {selected ? (
          <View style={[styles.row, { alignItems: 'center', marginTop: 8 }]}>
            <TouchableOpacity
              onPress={() => setSelected(selected.size === exercises.length ? new Set() : new Set(exercises.map((x) => x.id)))}
              hitSlop={8}
              style={{ paddingHorizontal: 6 }}
            >
              <Text style={styles.linkText}>{selected.size === exercises.length ? 'נקה בחירה' : 'בחר הכול'}</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => setSelected(null)} hitSlop={8} style={{ paddingHorizontal: 6 }}>
              <Text style={styles.linkText}>ביטול</Text>
            </TouchableOpacity>
            <View style={styles.flex1} />
            <TouchableOpacity style={[styles.redBtn, { flex: 0, paddingHorizontal: 16 }, !selected.size && { opacity: 0.5 }]} onPress={deleteSelected} disabled={!selected.size}>
              <Text style={styles.dangerBtnText}>🗑 מחק ({selected.size})</Text>
            </TouchableOpacity>
          </View>
        ) : null}
        {(() => {
        const row = (ex: Exercise) => {
          const entries = byExercise.get(ex.id) ?? [];
          const last = entries[entries.length - 1];
          const sel = selected?.has(ex.id);
          return (
            <View key={ex.id} style={styles.videoItem}>
              <TouchableOpacity
                style={styles.flex1}
                onLongPress={() => (selected ? toggleSel(ex.id) : setSelected(new Set([ex.id])))}
                onPress={() => {
                  if (selected) return toggleSel(ex.id);
                  setExDraft({ id: ex.id, name: ex.name, videoId: ex.videoId, restSec: ex.restSec, pairWith: ex.pairWith, group: ex.group });
                  setPickVideo(false);
                  setVideoQuery('');
                }}
              >
                <Text style={styles.itemTitle}>
                  {selected ? (sel ? '☑ ' : '☐ ') : ''}
                  {doneToday.has(ex.id) ? '✅ ' : ''}
                  {ex.name}
                </Text>
                <Text style={styles.itemSub}>
                  {last ? `פעם אחרונה (${shortDate(last.date)}): ${setsSummary(last.sets)}` : 'עוד לא נרשם'}
                </Text>
              </TouchableOpacity>
              {!selected && ex.videoId ? (
                <TouchableOpacity style={styles.iconBtn} onPress={() => openVideo(ex.videoId)} accessibilityLabel="צפה בסרטון">
                  <Text style={styles.iconBtnText}>🎬</Text>
                </TouchableOpacity>
              ) : !selected ? (
                <TouchableOpacity style={styles.iconBtn} onPress={() => searchYoutube(ex.name, ex.en)} accessibilityLabel="סרטון ביוטיוב">
                  <Text style={styles.iconBtnText}>▶️</Text>
                </TouchableOpacity>
              ) : null}
              {!selected && entries.length ? (
                <TouchableOpacity style={styles.iconBtn} onPress={() => setGraphId(ex.id)} accessibilityLabel="גרף התקדמות">
                  <Text style={styles.iconBtnText}>📈</Text>
                </TouchableOpacity>
              ) : null}
              {!selected ? (
                <TouchableOpacity style={styles.smallDarkBtn} onPress={() => openLog(ex.id, date)}>
                  <Text style={styles.whiteBtnText}>{doneToday.has(ex.id) ? '✏️' : '➕'}</Text>
                </TouchableOpacity>
              ) : null}
            </View>
          );
        };
        if (q) {
          const hits = exercises.filter((x) => x.name.includes(q) || (x.en ?? '').toLowerCase().includes(q.toLowerCase()) || groupOf(x).includes(q));
          return hits.length ? hits.map(row) : <Text style={[styles.emptyText, { marginTop: 8 }]}>לא נמצא תרגיל.</Text>;
        }
        // 5 or fewer: no need to fold
        if (exercises.length <= 5) return exercises.map(row);
        return exGroups.map(([g, list]) => {
          const open = openGroups.has(g);
          const picked = selected ? list.filter((x) => selected.has(x.id)).length : 0;
          const today = list.filter((x) => doneToday.has(x.id)).length;
          return (
            <View key={g}>
              <TouchableOpacity
                style={[s.groupHead, open && { backgroundColor: c.subtle }]}
                onPress={() => toggleGroup(g)}
                accessibilityLabel={`${g}, ${list.length} תרגילים`}
              >
                <Text style={[styles.itemTitle, styles.flex1]}>
                  {g}
                  {today ? '  ✅' : ''}
                </Text>
                <Text style={styles.itemSub}>
                  {picked ? `☑ ${picked} · ` : ''}
                  {list.length} {open ? '⌄' : '‹'}
                </Text>
              </TouchableOpacity>
              {open ? list.map(row) : null}
            </View>
          );
        });
        })()}
        {exercises.length ? <Text style={styles.hintText}>{selected ? 'הקש על תרגילים כדי לסמן אותם.' : 'לחיצה על קבוצה פותחת או סוגרת אותה. לחיצה על שם התרגיל: שינוי שם, קבוצה, סרטון או מחיקה. לחיצה ארוכה: בחירה של כמה תרגילים ומחיקה ביחד.'}</Text> : null}
      </ScrollView>
      {logPopup()}
      {schedPopup()}
      {namingPopup()}
      {tabMenuPopup()}
      {exercisePopup()}
      {graphPopup()}
      {summaryPopup()}
      <AiAnswerPopup
        visible={planAsk}
        title="✨ תוכנית אימון"
        placeholder="למשל: 3 ימים בשבוע בחדר כושר, לבנות שריר, שעה כל אימון"
        hint={plan ? 'בסוף תבחר שם, והתוכנית תישמר כטאב נוסף (או במקום התוכנית הפתוחה). תרגילים שעוד אין נוספים ל״התרגילים שלי״.' : 'התרגילים מהתוכנית נוספים ל״התרגילים שלי״ (מה שעוד אין), והתוכנית נשמרת בראש המסך.'}
        onClose={() => setPlanAsk(false)}
        run={async (q) => {
          const days = await aiWorkoutPlan(q, exercises.map((x) => x.name));
          const have = new Set(exercises.map((x) => x.name));
          const enOf = new Map<string, string>();
          const added: Exercise[] = [];
          for (const d of days)
            for (const e of d.exercises) {
              if (e.en && !enOf.has(e.name)) enOf.set(e.name, e.en);
              if (!have.has(e.name)) {
                have.add(e.name);
                added.push({ id: newId(), name: e.name, en: e.en, group: e.group, createdAt: Date.now() });
              }
            }
          // Existing exercises from the plan get the English name too (better ▶️ YouTube results).
          const withEn = exercises.map((x) => (!x.en && enOf.has(x.name) ? { ...x, en: enOf.get(x.name) } : x));
          const ex = added.length || withEn.some((x, i) => x !== exercises[i]) ? [...withEn, ...added] : null;
          // next: the name window (saved there as a tab)
          setNameText(suggestPlanName(q, plans.length));
          setNaming({ days, ex, added: added.length });
          setPlanAsk(false);
          return '';
        }}
      />
      <AiAnswerPopup
        visible={!!progressOf}
        title={`✨ ניתוח התקדמות · ${exName(progressOf ?? '')}`}
        onClose={() => setProgressOf(null)}
        run={() =>
          aiProgress(
            exName(progressOf!),
            (byExercise.get(progressOf!) ?? []).slice(-40).map((e) => {
              const w = e.sets.filter((x) => !x.warmup);
              const r = avgRest([e]);
              const hard = w.filter((x) => x.feel === 3).length;
              const easy = w.filter((x) => x.feel === 1).length;
              return (
                `${e.date}: ${w.map((x) => `${x.reps}${x.weight ? `@${x.weight}` : ''}`).join(', ')}` +
                (r ? ` · מנוחה ~${mmss(r)}` : '') +
                (hard ? ` · קשה×${hard}` : '') +
                (easy ? ` · קל×${easy}` : '')
              );
            })
          )
        }
      />
    </View>
  );
}

/** A first name for a new plan's tab, from what was asked (the user can change it). */
function suggestPlanName(q: string, count: number): string {
  const words: [RegExp, string][] = [
    [/בית|ביתי/, 'בבית'],
    [/חדר כושר|מכון/, 'חדר כושר'],
    [/ריצ/, 'ריצה'],
    [/גומי/, 'גומיות'],
    [/משקל גוף|קליסטניקס/, 'משקל גוף'],
    [/הליכ/, 'הליכה'],
    [/שחי/, 'שחייה'],
    [/אופני/, 'אופניים'],
    [/בטן/, 'בטן'],
    [/רגליים/, 'רגליים'],
  ];
  const hit = words.find(([re]) => re.test(q));
  return hit ? hit[1] : `תוכנית ${count + 1}`;
}

function makeStyles(c: ReturnType<typeof useTheme>) {
  return StyleSheet.create({
    monthRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
    monthBtn: { width: 44, height: 40, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: c.subtle },
    monthBtnText: { fontSize: 22, fontWeight: '700', color: c.text },
    weekRow: { flexDirection: 'row' },
    weekLetter: { flex: 1, textAlign: 'center', color: c.muted, fontWeight: '700', fontSize: 12.5, paddingVertical: 4 },
    cell: { flex: 1, alignItems: 'center', paddingVertical: 2 },
    daySteps: { fontSize: 9.5, color: c.muted, marginTop: -1 },
    dayDot: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: 'transparent' },
    dayTrained: { backgroundColor: c.accent },
    dayPlanned: { borderColor: c.accent },
    daySelected: { borderColor: c.primary, backgroundColor: c.subtle },
    dayText: { color: c.text, fontSize: 14 },
    dayTextTrained: { color: c.onAccent, fontWeight: '700' },
    dayToday: { fontWeight: '800', textDecorationLine: 'underline' },
    chart: { alignItems: 'flex-end', paddingVertical: 8, gap: 6, minHeight: 170 },
    barCol: { alignItems: 'center', width: 38 },
    barValue: { fontSize: 11, color: c.text2, marginBottom: 2 },
    bar: { width: 22, borderRadius: 6, backgroundColor: c.accent },
    barDate: { fontSize: 10.5, color: c.muted, marginTop: 4 },
    groupHead: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      borderWidth: 1,
      borderColor: c.border,
      borderRadius: 12,
      paddingHorizontal: 14,
      paddingVertical: 12,
      marginTop: 8,
      backgroundColor: c.card,
    },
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
    doneBtn: {
      width: 44,
      height: 40,
      borderRadius: 12,
      borderWidth: 2,
      borderColor: c.border,
      alignItems: 'center',
      justifyContent: 'center',
    },
    doneText: { fontSize: 18, fontWeight: '800', color: c.muted },
    linkedRow: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: c.subtle, borderRadius: 12, padding: 10, marginBottom: 8 },
  });
}
