// "🎯 מאמן" sub-tab of the fitness tab (1.44.0): pick an exercise, start the live camera, see recent sets.
// 1.45.0: 8 more exercises + "my own exercise", set goals (reps / time), metronome, feedback level and voice,
// automatic rest, a full workout from the plan, technique score + progress, personal calibration,
// slow-motion replay and analysis of a gallery video.

import * as ImagePicker from 'expo-image-picker';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Linking, ScrollView, Switch, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { PaneModal as Modal } from '../perf';
import { GeoAlarm } from '../../modules/geo-alarm';
import { useAppStyles } from '../appStyles';
import { GOAL_REST, loadRestSettings, startRest } from '../restTimer';
import { localDateString, newId } from '../storage';
import { Palette, useTheme, useThemedStyles } from '../theme';
import { confirm } from '../ui';
import { WorkoutPlan, loadActivePlanId, loadPlans, plannedInAll } from '../workoutPlan';
import { CoachSetResult } from './analyzer';
import CoachLive from './CoachLive';
import CoachSummary from './CoachSummary';
import { CustomEx, customProfile, learnCustom } from './custom';
import { CoachLevel, VoiceMode } from './feedback';
import { analyzeVideo, cancelVideoAnalysis, poseCameraAvailable, poseRelease, poseWarmup, videoAnalysisAvailable, videoSaveAvailable } from './PoseCamera';
import CoachVideo from './CoachVideo';
import RehabPane from './RehabPane';
import PosingPane from './PosingPane';
import { CoachVideo as SavedVideo, MAX_VIDEOS, loadVideos } from './videos';
import { COACH_GROUPS, MY_GROUP, searchProfiles } from './catalog';
import { COMMON, howTo, youtubeUrl } from './howto';
import { ExerciseProfile, allProfiles, profileOf, registerProfiles, withCalib } from './profiles';
import { amountText, bestSet } from './score';
import {
  CoachCalib,
  CoachGoal,
  CoachPrefs,
  DEFAULT_COACH_PREFS,
  addCoachSet,
  deleteCoachSet,
  loadCoachPrefs,
  loadCoachSets,
  onCoachRequest,
  saveCoachPrefs,
  saveToJournal,
  saveTrace,
  takePendingCoach,
  updateCoachSet,
} from './store';
import { analyzeVideoPoses } from './video';
import { WorkoutStep, stepLabel, workoutSteps } from './workout';
import { LM, PoseFrame } from './types';

const VOICE: [VoiceMode, string][] = [
  ['rep', 'בכל חזרה'],
  ['end', 'בסוף הסט'],
  ['off', 'כבוי'],
];
const LEVELS: [CoachLevel, string][] = [
  ['basic', 'מתחיל'],
  ['normal', 'רגיל'],
  ['pro', 'מקצועי'],
];
const GOALS: [CoachGoal, string][] = [
  ['free', 'חופשי'],
  ['reps', 'מספר חזרות'],
  ['time', 'זמן'],
];
const TEMPOS: [string, string][] = [
  ['off', 'כבוי'],
  ['2-2', '2–2'],
  ['3-1', '3–1'],
  ['1-3', '1–3'],
  ['1-1', '1–1'],
];
const RATES: [number, string][] = [
  [0.8, 'איטי'],
  [1, 'רגיל'],
  [1.25, 'מהיר'],
];
const PITCHES: [number, string][] = [
  [0.8, 'נמוך'],
  [1, 'רגיל'],
  [1.25, 'גבוה'],
];

function whenText(at: number): string {
  const d = new Date(at);
  const now = new Date();
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const days = Math.round((new Date(now.toDateString()).getTime() - new Date(d.toDateString()).getTime()) / 86400000);
  if (days === 0) return `היום ${hm}`;
  if (days === 1) return 'אתמול';
  return `${d.getDate()}/${d.getMonth() + 1}`;
}

/** Ask for the camera; if the phone holds the answer back (see start()), check again after 2.5 s. */
async function askCamera(): Promise<ImagePicker.PermissionResponse> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (r: ImagePicker.PermissionResponse) => {
      if (done) return;
      done = true;
      resolve(r);
    };
    ImagePicker.requestCameraPermissionsAsync().then(finish, () => ImagePicker.getCameraPermissionsAsync().then(finish));
    const poll = (n: number) =>
      setTimeout(() => {
        if (done) return;
        ImagePicker.getCameraPermissionsAsync().then((r) => {
          if (r.granted || n >= 60) finish(r);
          else poll(n + 1);
        });
      }, n === 0 ? 2500 : 1000);
    poll(0);
  });
}

/** while teaching "my own exercise": only "is a person in the picture" – nothing is counted */
function learnProfile(name: string, view: 'side' | 'front'): ExerciseProfile {
  return {
    ...profileOf('pushup'),
    id: 'learn',
    he: `לומד: ${name}`,
    view,
    sides: 'both',
    required: () => [LM.lShoulder, LM.rShoulder, LM.lHip, LM.rHip],
    measure: () => null,
    posture: () => null,
    rules: [],
    kind: 'reps',
  };
}

type LiveOpts = { learn?: { name: string; view: 'side' | 'front' }; step?: WorkoutStep };

export default function CoachPane({ active, dataVersion, onLogChanged }: { active: boolean; dataVersion: number; onLogChanged: () => void }) {
  const styles = useAppStyles();
  const c = useTheme();
  const s = useThemedStyles(makeStyles);
  const [prefs, setPrefs] = useState<CoachPrefs>(DEFAULT_COACH_PREFS);
  const [sets, setSets] = useState<CoachSetResult[]>([]);
  const [live, setLive] = useState<LiveOpts | null>(null);
  const [shown, setShown] = useState<CoachSetResult | null>(null);
  const [tapAt, setTapAt] = useState(0);
  const [restNote, setRestNote] = useState<string | null>(null);
  const [voices, setVoices] = useState<string[]>([]);
  const [teach, setTeach] = useState<{ name: string; view: 'side' | 'front' } | null>(null);
  const [video, setVideo] = useState<{ p: number; msg: string } | null>(null);
  const [plans, setPlans] = useState<WorkoutPlan[]>([]);
  const [planId, setPlanId] = useState<string | null>(null);
  const [dayIdx, setDayIdx] = useState<number | null>(null);
  const [wk, setWk] = useState<{ steps: WorkoutStep[]; i: number } | null>(null);
  const [q, setQ] = useState('');
  const [openG, setOpenG] = useState<string | null>(null);
  const [more, setMore] = useState<Set<string>>(() => new Set());
  const [info, setInfo] = useState<string | null>(null);
  const [vids, setVids] = useState<SavedVideo[]>([]);
  const [watchVid, setWatchVid] = useState<SavedVideo | null>(null);
  const [mode, setMode] = useState<'ex' | 'posing' | 'rehab'>('ex');
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;

  // The body model takes a few seconds to get ready: prepare it as soon as this tab is shown,
  // and free its memory a minute after leaving the tab.
  useEffect(() => {
    if (active) {
      poseWarmup();
      return;
    }
    const t = setTimeout(poseRelease, 60000);
    return () => clearTimeout(t);
  }, [active]);

  const reload = useCallback(() => {
    loadCoachSets().then(setSets);
    loadVideos().then(setVids);
  }, []);
  useEffect(() => {
    loadCoachPrefs().then((p) => {
      registerProfiles(p.custom.map(customProfile));
      setPrefs(p);
    });
    reload();
    loadPlans().then(setPlans);
    loadActivePlanId().then(setPlanId);
  }, [dataVersion, reload]);

  // Hebrew voices of the phone (the engine starts on the first call, so ask again a moment later)
  useEffect(() => {
    if (!active) return;
    setVoices(GeoAlarm.coachVoices());
    const t = setTimeout(() => setVoices(GeoAlarm.coachVoices()), 2500);
    return () => clearTimeout(t);
  }, [active]);

  const setP = (p: Partial<CoachPrefs>) => {
    const next = { ...prefsRef.current, ...p };
    prefsRef.current = next;
    setPrefs(next);
    saveCoachPrefs(next);
    if (p.custom) registerProfiles(next.custom.map(customProfile));
  };

  const cameraOk = async () => {
    if (!poseCameraAvailable) {
      Alert.alert('🎯 מאמן', 'צריך להתקין את הגרסה החדשה של האפליקציה כדי להשתמש במצלמה.');
      return false;
    }
    // 1.44.6: only check when it was already allowed. Asking again every time made some phones (HONOR)
    // hold the answer until the app was left and reopened – that was the "camera opens only after leaving".
    let perm = await ImagePicker.getCameraPermissionsAsync();
    if (!perm.granted) perm = await askCamera();
    if (!perm.granted) {
      Alert.alert('🎯 מאמן', 'בלי הרשאת מצלמה אי אפשר לנתח את התנועה. אפשר לאשר בהגדרות הטלפון.', [
        { text: 'סגור', style: 'cancel' },
        { text: 'להגדרות', onPress: () => Linking.openSettings() },
      ]);
      return false;
    }
    return true;
  };

  const start = async (opts: LiveOpts = {}) => {
    const t0 = Date.now();
    if (!(await cameraOk())) return;
    setTapAt(t0);
    setRestNote(null);
    setLive(opts);
  };

  // "🎯" on a plan exercise / video card: open here with that exercise
  useEffect(() => {
    const first = takePendingCoach();
    if (first) loadCoachPrefs().then(() => setP({ ex: first }));
    return onCoachRequest((ex) => {
      takePendingCoach();
      setP({ ex });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const restAfter = async (name: string) => {
    const rs = await loadRestSettings();
    const sec = GOAL_REST[rs.goal] ?? 90;
    await startRest({ sec, title: `⏱ מנוחה – ${name}`, sayEnd: 'קדימה, לסט הבא' });
    setRestNote(`⏱ המנוחה התחילה – ${sec} שנ'`);
  };

  const onSetDone = async (r: CoachSetResult) => {
    const step = live?.step;
    setLive(null);
    if (step) {
      // full workout: saved in the log at once, the rest starts, the summary offers the next set
      const j = await saveToJournal(r);
      r = { ...r, entryId: j.entryId };
      await updateCoachSet(r);
      onLogChanged();
      if (wk && wk.i < wk.steps.length - 1) await restAfter(r.name || profileOf(r.ex).he);
    } else if (prefsRef.current.autoRest) await restAfter(r.name || profileOf(r.ex).he);
    reload();
    setShown(r);
  };

  // ---------------------------------------------------------------- my own exercise
  const onLearned = (frames: PoseFrame[]) => {
    const t = live?.learn;
    setLive(null);
    if (!t) return;
    const res = learnCustom(frames, t.name, t.view, 'custom_' + newId());
    if (!res.ok || !res.ex) {
      Alert.alert('⭐ תרגיל משלי', res.msg, [
        { text: 'סגור', style: 'cancel' },
        { text: '🔁 נסה שוב', onPress: () => start({ learn: t }) },
      ]);
      return;
    }
    const ex = res.ex;
    setP({ custom: [...prefsRef.current.custom, ex as CustomEx], ex: ex.id });
    setTeach(null);
    Alert.alert('⭐ תרגיל משלי', `${res.msg}\n\nהתרגיל "${ex.name}" נוסף לרשימה ונבחר.`);
  };

  const deleteCustom = (id: string) =>
    confirm('🗑 תרגיל משלי', 'למחוק את התרגיל מהמאמן? (הסטים שנשמרו ביומן נשארים)', 'מחק', () =>
      setP({ custom: prefsRef.current.custom.filter((x) => x.id !== id), ex: prefsRef.current.ex === id ? 'pushup' : prefsRef.current.ex })
    );

  // ---------------------------------------------------------------- gallery video
  const fromVideo = async () => {
    if (!videoAnalysisAvailable) {
      Alert.alert('🎞 סרטון', 'צריך להתקין את הגרסה החדשה של האפליקציה.');
      return;
    }
    const pick = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['videos'], quality: 1 });
    if (pick.canceled || !pick.assets?.[0]?.uri) return;
    const prof = withCalib(profileOf(prefsRef.current.ex), prefsRef.current.calib[prefsRef.current.ex]);
    setVideo({ p: 0, msg: 'מנתח את הסרטון…' });
    try {
      const poses = await analyzeVideo(pick.assets[0].uri, (p) => setVideo({ p, msg: 'מנתח את הסרטון…' }));
      if (poses.cancelled) {
        setVideo(null);
        return;
      }
      const { set, trace, found } = analyzeVideoPoses(poses, prof);
      setVideo(null);
      const empty = set.hold ? set.hold.ms < 2000 : !set.reps.length;
      if (empty) {
        Alert.alert(
          '🎞 סרטון',
          found < poses.frames.length * 0.3
            ? 'כמעט לא זיהיתי גוף בסרטון. צריך שכל הגוף ייראה, באור טוב.'
            : `לא זיהיתי חזרות של "${prof.he}". בדוק שבחרת את התרגיל הנכון ושהצילום ${prof.view === 'side' ? 'מהצד' : 'מלפנים'}.`
        );
        return;
      }
      if (prefsRef.current.calib[prof.id]) set.calibrated = true;
      if (poses.durMs >= 89000) set.notes.push('נותחו 90 השניות הראשונות של הסרטון');
      await addCoachSet(set);
      await saveTrace(set.id, trace);
      reload();
      setShown(set);
    } catch (e: any) {
      setVideo(null);
      Alert.alert('🎞 סרטון', `לא הצלחתי לנתח את הסרטון: ${e?.message ?? e}`);
    }
  };

  // ---------------------------------------------------------------- full workout
  const today = localDateString();
  const planned = useMemo(() => plannedInAll(today, plans), [today, plans]);
  const plan = plans.find((p) => p.id === planId) ?? plans[0];
  const day = dayIdx != null && plan ? plan.days[dayIdx] : planned[0]?.day ?? null;
  const dayPlan = useMemo(() => (day ? workoutSteps(day) : null), [day, prefs.custom]); // eslint-disable-line react-hooks/exhaustive-deps

  const startWorkout = () => {
    if (!dayPlan?.steps.length) return;
    setWk({ steps: dayPlan.steps, i: 0 });
    setP({ ex: dayPlan.steps[0].ex });
    start({ step: dayPlan.steps[0] });
  };
  const nextStep = () => {
    if (!wk) return null;
    const i = wk.i + 1;
    if (i >= wk.steps.length) return { label: '🏁 סיום האימון', onPress: () => { setWk(null); setShown(null); } };
    const st = wk.steps[i];
    return {
      label: `הבא: ${stepLabel(st)}`,
      onPress: () => {
        setWk({ ...wk, i });
        setShown(null);
        setP({ ex: st.ex });
        start({ step: st });
      },
    };
  };

  // ---------------------------------------------------------------- what is shown
  const profs = allProfiles();
  const builtIn = profs.filter((p) => !p.custom);
  const customs = profs.filter((p) => p.custom);
  const found = q.trim() ? searchProfiles(profs, q) : [];
  const exRow = (p: ExerciseProfile, i: number, top = false) => {
    const on = p.id === prefs.ex;
    const key = (top ? 'top_' : '') + p.id;
    const how = p.custom ? null : howTo(p.id);
    return (
      <View key={key}>
        <TouchableOpacity
          style={[s.exRow, i > 0 && !on && s.exSep, on && s.exOn]}
          onPress={() => setP({ ex: p.id })}
          onLongPress={p.custom ? () => deleteCustom(p.id) : undefined}
          activeOpacity={0.7}
        >
          <View style={s.exIcon}>
            <Text style={s.exIconText}>{p.icon}</Text>
          </View>
          <View style={styles.flex1}>
            <Text style={s.exName}>{p.he}</Text>
            <Text style={s.exFocus} numberOfLines={top ? undefined : 1}>
              {p.focus}
              {p.equipment ? ` · ${p.equipment}` : ''}
            </Text>
          </View>
          <View style={{ alignItems: 'flex-end', gap: 3 }}>
            <Text style={s.viewPill}>📷 {p.view === 'side' ? 'מהצד' : 'מלפנים'}</Text>
            {p.basic || p.custom ? <Text style={s.basicPill}>ספירה</Text> : null}
          </View>
          {how ? (
            <TouchableOpacity onPress={() => setInfo(info === key ? null : key)} hitSlop={8} style={s.infoBtn} accessibilityLabel="איך עושים">
              <Text style={s.infoText}>{info === key ? '✕' : 'ℹ️'}</Text>
            </TouchableOpacity>
          ) : null}
        </TouchableOpacity>
        {how && info === key ? (
          <View style={s.howBox}>
            <Text style={s.howTitle}>איך עושים – {p.he}</Text>
            <Text style={s.howText}>{how}</Text>
            <Text style={s.howPlace}>📷 {p.placeHint}</Text>
            <TouchableOpacity style={[styles.grayBtn, { marginTop: 8 }]} onPress={() => Linking.openURL(youtubeUrl(p.en, p.he)).catch(() => {})}>
              <Text style={[styles.grayBtnText, styles.centerText]}>▶️ סרטון ביוטיוב</Text>
            </TouchableOpacity>
          </View>
        ) : null}
      </View>
    );
  };
  const calib = prefs.calib[prefs.ex];
  const prof = withCalib(profileOf(prefs.ex), calib);
  const recent = sets.slice(0, 8);
  const mine = sets.filter((x) => x.ex === prefs.ex && x.score != null).slice(0, 15).reverse();
  const best = bestSet(sets, prefs.ex);
  const step = live?.step;
  const liveProf: ExerciseProfile = step ? withCalib(profileOf(step.ex), prefs.calib[step.ex]) : live?.learn ? learnProfile(live.learn.name, live.learn.view) : prof;
  const liveCalibrated = step ? !!prefs.calib[step.ex] : !!calib;
  const liveGoalPrefs: CoachPrefs = step?.sec ? { ...prefs, goal: 'time', goalSec: step.sec } : prefs;

  return (
    <ScrollView contentContainerStyle={styles.deskContent} keyboardShouldPersistTaps="handled">
      <View style={[styles.row, { marginBottom: 10 }]}>
        {(
          [
            ['ex', '🏋️ תרגילים'],
            ['posing', '🏆 פוזינג'],
            ['rehab', '🩹 שיקום'],
          ] as const
        ).map(([m, label]) => (
          <TouchableOpacity key={m} style={[styles.segment, styles.flex1, mode === m && styles.segmentOn]} onPress={() => setMode(m)}>
            <Text style={[styles.segmentText, styles.centerText, mode === m && styles.segmentTextOn]}>{label}</Text>
          </TouchableOpacity>
        ))}
      </View>
      {mode === 'posing' ? <PosingPane prefs={prefs} onPrefs={setP} cameraOk={cameraOk} dataVersion={dataVersion} /> : null}
      {mode === 'rehab' ? (
        <RehabPane
          prefs={prefs}
          onPrefs={setP}
          dataVersion={dataVersion}
          onCamera={(ex) => {
            setP({ ex });
            start();
          }}
        />
      ) : null}
      {mode === 'ex' ? (
      <>
      <View style={styles.card}>
        <Text style={styles.subTitle}>איזה תרגיל?</Text>
        <Text style={s.selLabel}>נבחר:</Text>
        {exRow(prof, 0, true)}
        <TextInput
          style={[styles.input, { marginTop: 10 }]}
          value={q}
          onChangeText={setQ}
          placeholder={`🔍 חפש מתוך ${builtIn.length} תרגילים`}
          placeholderTextColor={c.muted}
          returnKeyType="search"
        />
        {q.trim() ? (
          found.length ? (
            <View style={{ marginTop: 4 }}>
              {found.slice(0, 40).map((p, i) => exRow(p, i))}
              {found.length > 40 ? <Text style={styles.hintText}>ועוד {found.length - 40} – כתוב מילה נוספת כדי לצמצם.</Text> : null}
            </View>
          ) : (
            <Text style={[styles.hintText, { marginTop: 8 }]}>לא מצאתי „{q.trim()}”. אפשר ללמד את המאמן תרגיל משלך – „➕ תרגיל משלי” למטה.</Text>
          )
        ) : (
          <View style={{ marginTop: 6 }}>
            {[...COACH_GROUPS, ...(customs.length ? [MY_GROUP] : [])].map((g) => {
              const all = g === MY_GROUP ? customs : builtIn.filter((p) => p.group === g);
              const open = openG === g;
              const common = g === MY_GROUP ? all : all.filter((p) => COMMON.has(p.id));
              const rest = all.length - common.length;
              const list = more.has(g) || !common.length ? all : common;
              const here = list.some((p) => p.id === prefs.ex);
              return (
                <View key={g}>
                  <TouchableOpacity style={s.groupHead} onPress={() => setOpenG(open ? null : g)} activeOpacity={0.7}>
                    <Text style={s.groupName}>
                      {g}
                      {here ? ' •' : ''}
                    </Text>
                    <Text style={s.groupCount}>{all.length}</Text>
                    <Text style={s.groupArrow}>{open ? '▴' : '▾'}</Text>
                  </TouchableOpacity>
                  {open ? list.map((p, i) => exRow(p, i)) : null}
                  {open && rest > 0 ? (
                    <TouchableOpacity
                      style={s.moreRow}
                      onPress={() =>
                        setMore((m) => {
                          const n = new Set(m);
                          if (n.has(g)) n.delete(g);
                          else n.add(g);
                          return n;
                        })
                      }
                    >
                      <Text style={s.moreText}>{more.has(g) ? '▴ רק הנפוצים' : `▾ הצג עוד ${rest} תרגילים`}</Text>
                    </TouchableOpacity>
                  ) : null}
                </View>
              );
            })}
          </View>
        )}
        <Text style={[styles.hintText, { marginTop: 6 }]}>ℹ️ = איך עושים + סרטון. „ספירה” = רק ספירה, טווח וקצב; בשאר יש גם הערות טכניקה.</Text>
        {teach ? (
          <View style={s.teachBox}>
            <Text style={s.exName}>⭐ תרגיל משלי</Text>
            <Text style={styles.hintText}>תן שם, בחר מאיפה הטלפון מצלם, ועשה מול המצלמה 3 חזרות טובות ולאט. אני אלמד לספור את התרגיל (בלי הערות טכניקה).</Text>
            <TextInput
              style={[styles.input, { marginTop: 8 }]}
              value={teach.name}
              onChangeText={(name) => setTeach({ ...teach, name })}
              placeholder="שם התרגיל, למשל: הרמת ברכיים"
              placeholderTextColor={c.muted}
            />
            <View style={s.segRow}>
              {(['side', 'front'] as const).map((v) => (
                <TouchableOpacity key={v} style={[styles.segment, teach.view === v && styles.segmentOn]} onPress={() => setTeach({ ...teach, view: v })}>
                  <Text style={[styles.segmentText, teach.view === v && styles.segmentTextOn]}>📷 {v === 'side' ? 'מהצד' : 'מלפנים'}</Text>
                </TouchableOpacity>
              ))}
            </View>
            <View style={[styles.row, { marginTop: 10 }]}>
              <TouchableOpacity style={[styles.grayBtn, styles.flex1]} onPress={() => setTeach(null)}>
                <Text style={[styles.grayBtnText, styles.centerText]}>ביטול</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[s.smallMain, styles.flex1]}
                onPress={() => (teach.name.trim() ? start({ learn: { name: teach.name.trim(), view: teach.view } }) : Alert.alert('⭐ תרגיל משלי', 'כתוב שם לתרגיל.'))}
              >
                <Text style={s.smallMainText}>▶️ למד אותי</Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : (
          <TouchableOpacity style={[s.exRow, s.exSep]} onPress={() => setTeach({ name: '', view: 'side' })}>
            <View style={s.exIcon}>
              <Text style={s.exIconText}>➕</Text>
            </View>
            <View style={styles.flex1}>
              <Text style={s.exName}>תרגיל משלי</Text>
              <Text style={s.exFocus}>מראים 3 חזרות – והמאמן לומד לספור</Text>
            </View>
          </TouchableOpacity>
        )}
        {prefs.custom.length ? <Text style={styles.hintText}>לחיצה ארוכה על תרגיל משלי – מחיקה.</Text> : null}
      </View>

      <TouchableOpacity style={s.startBtn} onPress={() => start()} activeOpacity={0.8}>
        <Text style={s.startText}>▶️ התחל – מצלמה חיה</Text>
      </TouchableOpacity>
      <TouchableOpacity style={[styles.grayBtn, { marginTop: 8 }]} onPress={fromVideo}>
        <Text style={[styles.grayBtnText, styles.centerText]}>🎞 נתח סרטון מהגלריה</Text>
      </TouchableOpacity>
      <Text style={s.placeHint}>{prof.placeHint}</Text>
      {calib ? <Text style={s.calibNote}>📐 מכויל לגוף שלך: {calib.start}° → {calib.target}°</Text> : null}
      <Text style={s.privacy}>הכול בטלפון, בלי אינטרנט. הסרטון לא נשמר.</Text>

      <View style={styles.card}>
        <Text style={styles.subTitle}>🎯 מטרת הסט</Text>
        <View style={s.segRow}>
          {GOALS.map(([g, label]) => (
            <TouchableOpacity key={g} style={[styles.segment, prefs.goal === g && styles.segmentOn]} onPress={() => setP({ goal: g })}>
              <Text style={[styles.segmentText, prefs.goal === g && styles.segmentTextOn]}>{label}</Text>
            </TouchableOpacity>
          ))}
        </View>
        {prefs.goal === 'reps' ? (
          <View style={s.stepper}>
            <TouchableOpacity style={s.stepBtn} onPress={() => setP({ goalReps: Math.max(1, prefs.goalReps - 1) })}>
              <Text style={s.stepText}>−</Text>
            </TouchableOpacity>
            <Text style={s.stepVal}>{prefs.goalReps} חזרות</Text>
            <TouchableOpacity style={s.stepBtn} onPress={() => setP({ goalReps: Math.min(50, prefs.goalReps + 1) })}>
              <Text style={s.stepText}>+</Text>
            </TouchableOpacity>
          </View>
        ) : prefs.goal === 'time' ? (
          <View style={s.stepper}>
            <TouchableOpacity style={s.stepBtn} onPress={() => setP({ goalSec: Math.max(10, prefs.goalSec - (prefs.goalSec > 60 ? 15 : 5)) })}>
              <Text style={s.stepText}>−</Text>
            </TouchableOpacity>
            <Text style={s.stepVal}>
              {Math.floor(prefs.goalSec / 60)}:{String(prefs.goalSec % 60).padStart(2, '0')}
            </Text>
            <TouchableOpacity style={s.stepBtn} onPress={() => setP({ goalSec: Math.min(600, prefs.goalSec + (prefs.goalSec >= 60 ? 15 : 5)) })}>
              <Text style={s.stepText}>+</Text>
            </TouchableOpacity>
          </View>
        ) : null}
        <Text style={styles.hintText}>
          {prefs.goal === 'free'
            ? 'הסט נגמר כשלוחצים "✓ סיים סט".'
            : prefs.goal === 'reps'
              ? 'הסט נגמר לבד כשמגיעים למספר. בפלאנק – לפי זמן.'
              : 'השעון מתחיל כשאתה בתנוחת ההתחלה, עם ספירה לאחור בקול.'}
        </Text>
        <View style={[styles.row, { marginTop: 10, alignItems: 'center' }]}>
          <Text style={[s.exName, styles.flex1, { fontSize: 14.5 }]}>⏱ מנוחה אוטומטית אחרי כל סט</Text>
          <Switch trackColor={{ false: c.switchOff, true: c.accent }} thumbColor="#FFFFFF" value={prefs.autoRest} onValueChange={(v) => setP({ autoRest: v })} />
        </View>
        {videoSaveAvailable ? (
          <>
            <View style={[styles.row, { marginTop: 10, alignItems: 'center' }]}>
              <Text style={[s.exName, styles.flex1, { fontSize: 14.5 }]}>🎥 שמור וידאו של כל סט</Text>
              <Switch trackColor={{ false: c.switchOff, true: c.accent }} thumbColor="#FFFFFF" value={prefs.saveVideo} onValueChange={(v) => setP({ saveVideo: v })} />
            </View>
            {prefs.saveVideo || vids.length ? (
              <Text style={styles.hintText}>
                רק בטלפון, בלי קול. נשמרים {MAX_VIDEOS} האחרונים – חדש מוחק את הישן ביותר. בצפייה: השלד על הווידאו, גרף הזווית וקפיצה לכל חזרה.
              </Text>
            ) : null}
            {vids.length ? (
              <View style={s.vidList}>
                {vids.map((v) => (
                  <TouchableOpacity key={v.id} style={styles.chip} onPress={() => setWatchVid(v)}>
                    <Text style={styles.chipText} numberOfLines={1}>
                      🎥 {v.title} · {new Date(v.at).getDate()}/{new Date(v.at).getMonth() + 1} {String(new Date(v.at).getHours()).padStart(2, '0')}:{String(new Date(v.at).getMinutes()).padStart(2, '0')}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            ) : null}
          </>
        ) : null}
      </View>

      {plans.length ? (
        <View style={styles.card}>
          <Text style={styles.subTitle}>🏋️ אימון שלם מהתוכנית</Text>
          {plan && plan.days.length ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" style={{ marginBottom: 6 }}>
              {plans.length > 1
                ? plans.map((p) => (
                    <TouchableOpacity key={p.id} style={[styles.chip, styles.chipSpaced, plan.id === p.id && styles.chipActive]} onPress={() => { setPlanId(p.id); setDayIdx(0); }}>
                      <Text style={[styles.chipText, plan.id === p.id && styles.chipTextActive]}>📋 {p.name}</Text>
                    </TouchableOpacity>
                  ))
                : null}
              {plan.days.map((d, i) => {
                const on = day === d;
                return (
                  <TouchableOpacity key={i} style={[styles.chip, styles.chipSpaced, on && styles.chipActive]} onPress={() => setDayIdx(i)}>
                    <Text style={[styles.chipText, on && styles.chipTextActive]} numberOfLines={1}>
                      {d.name}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          ) : null}
          {day && dayPlan ? (
            <>
              <Text style={styles.itemSub}>{dayIdx == null && planned.length ? `📅 מתוכנן להיום: ${day.name}` : day.name}</Text>
              {Array.from(new Set(dayPlan.steps.map((x) => x.name))).map((n) => {
                const st = dayPlan.steps.find((x) => x.name === n)!;
                return (
                  <Text key={n} style={s.wkLine}>
                    ✓ {n} – {st.sets}×{st.reps ?? (st.sec ? `${st.sec} שנ'` : 'חופשי')}
                  </Text>
                );
              })}
              {dayPlan.skipped.map((n) => (
                <Text key={n} style={[s.wkLine, { color: c.muted }]}>
                  – {n} (המצלמה עוד לא יודעת)
                </Text>
              ))}
              {dayPlan.steps.length ? (
                <TouchableOpacity style={[s.smallMain, { marginTop: 10 }]} onPress={startWorkout}>
                  <Text style={s.smallMainText}>▶️ התחל אימון ({dayPlan.steps.length} סטים)</Text>
                </TouchableOpacity>
              ) : (
                <Text style={styles.hintText}>אף תרגיל ביום הזה לא נתמך במצלמה עדיין.</Text>
              )}
              <Text style={styles.hintText}>סט אחרי סט: ספירה עד המספר שבתוכנית, שמירה ביומן ומנוחה – לבד.</Text>
            </>
          ) : (
            <Text style={styles.hintText}>בחר יום מהתוכנית.</Text>
          )}
        </View>
      ) : null}

      <View style={styles.card}>
        <Text style={styles.subTitle}>🔊 הערות קוליות</Text>
        <View style={s.segRow}>
          {VOICE.map(([m, label]) => (
            <TouchableOpacity key={m} style={[styles.segment, prefs.voice === m && styles.segmentOn]} onPress={() => setP({ voice: m })}>
              <Text style={[styles.segmentText, prefs.voice === m && styles.segmentTextOn]}>{label}</Text>
            </TouchableOpacity>
          ))}
        </View>
        <Text style={s.optLabel}>כמה הערות</Text>
        <View style={s.segRow}>
          {LEVELS.map(([m, label]) => (
            <TouchableOpacity key={m} style={[styles.segment, prefs.level === m && styles.segmentOn]} onPress={() => setP({ level: m })}>
              <Text style={[styles.segmentText, prefs.level === m && styles.segmentTextOn]}>{label}</Text>
            </TouchableOpacity>
          ))}
        </View>
        <Text style={styles.hintText}>
          {prefs.level === 'basic' ? 'רק ההערה החשובה, לעיתים רחוקות.' : prefs.level === 'pro' ? 'יותר הערות, לעיתים קרובות, ומספרים טכניים על המסך.' : 'הערה אחת כשיש צורך.'}
        </Text>
        <Text style={s.optLabel}>🎵 מטרונום (שניות לכל שלב)</Text>
        <View style={s.segRow}>
          {TEMPOS.map(([m, label]) => (
            <TouchableOpacity key={m} style={[styles.segment, prefs.tempo === m && styles.segmentOn]} onPress={() => setP({ tempo: m })}>
              <Text style={[styles.segmentText, prefs.tempo === m && styles.segmentTextOn]}>{label}</Text>
            </TouchableOpacity>
          ))}
        </View>
        <Text style={styles.hintText}>
          {prefs.tempo === 'off' ? 'בלי קצב קבוע.' : `אומר "${prof.words?.[0] ?? (prof.rep.outPhase === 'ecc' ? 'למטה' : 'למעלה')}" ו"${prof.words?.[1] ?? (prof.rep.outPhase === 'ecc' ? 'למעלה' : 'למטה')}" בקצב ${prefs.tempo.replace('-', '–')} שניות. מספרי החזרות לא נאמרים.`}
        </Text>
        <Text style={s.optLabel}>🗣 מהירות דיבור</Text>
        <View style={s.segRow}>
          {RATES.map(([v, label]) => (
            <TouchableOpacity key={v} style={[styles.segment, prefs.rate === v && styles.segmentOn]} onPress={() => setP({ rate: v })}>
              <Text style={[styles.segmentText, prefs.rate === v && styles.segmentTextOn]}>{label}</Text>
            </TouchableOpacity>
          ))}
        </View>
        <Text style={s.optLabel}>גובה הקול</Text>
        <View style={s.segRow}>
          {PITCHES.map(([v, label]) => (
            <TouchableOpacity key={v} style={[styles.segment, prefs.pitch === v && styles.segmentOn]} onPress={() => setP({ pitch: v })}>
              <Text style={[styles.segmentText, prefs.pitch === v && styles.segmentTextOn]}>{label}</Text>
            </TouchableOpacity>
          ))}
        </View>
        {voices.length > 1 ? (
          <>
            <Text style={s.optLabel}>קול</Text>
            <View style={s.wrapRow}>
              {['', ...voices].map((v, i) => (
                <TouchableOpacity key={v || 'def'} style={[styles.chip, prefs.voiceName === v && styles.chipActive]} onPress={() => setP({ voiceName: v })}>
                  <Text style={[styles.chipText, prefs.voiceName === v && styles.chipTextActive]}>{i === 0 ? 'ברירת מחדל' : `קול ${i}`}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </>
        ) : null}
        <TouchableOpacity
          style={[styles.grayBtn, { marginTop: 10 }]}
          onPress={() => GeoAlarm.coachSpeak('שלוש. רד עוד קצת, חזה לרצפה', prefs.volume / 100, prefs.rate, prefs.pitch, prefs.voiceName)}
        >
          <Text style={[styles.grayBtnText, styles.centerText]}>🔈 נסה את הקול</Text>
        </TouchableOpacity>
        {voices.length <= 1 ? <Text style={styles.hintText}>קולות נוספים בעברית אפשר להתקין בהגדרות הטלפון ← המרת טקסט לדיבור.</Text> : null}
      </View>

      <View style={styles.card}>
        <Text style={styles.subTitle}>📈 הטכניקה שלי – {prof.he}</Text>
        {mine.length === 0 ? (
          <Text style={styles.hintText}>אחרי כמה סטים יופיע כאן גרף של ציון הטכניקה.</Text>
        ) : (
          <>
            <View style={s.chart}>
              {mine.map((x) => (
                <TouchableOpacity key={x.id} style={s.chartCol} onPress={() => setShown(x)}>
                  <Text style={s.chartVal}>{x.score}</Text>
                  <View style={[s.chartBar, { height: `${Math.max(6, x.score!)}%` }, best?.id === x.id && { backgroundColor: c.success }]} />
                  <Text style={s.chartDay}>{new Date(x.at).getDate()}/{new Date(x.at).getMonth() + 1}</Text>
                </TouchableOpacity>
              ))}
            </View>
            {best ? (
              <Text style={styles.hintText}>
                🏆 השיא: ציון {best.score} · {amountText(best)} ({whenText(best.at)}). ירוק = השיא. לחיצה על עמודה – הסיכום.
              </Text>
            ) : null}
          </>
        )}
      </View>

      <View style={styles.card}>
        <Text style={styles.subTitle}>אחרונים</Text>
        {recent.length === 0 ? (
          <Text style={styles.hintText}>עוד אין סטים. אחרי סט מופיע כאן סיכום.</Text>
        ) : (
          recent.map((x) => (
            <TouchableOpacity
              key={x.id}
              style={s.recentRow}
              onPress={() => setShown(x)}
              onLongPress={() =>
                confirm('🗑 מחיקה', 'למחוק את הניתוח הזה? (מה שנשמר ביומן האימונים נשאר)', 'מחק', async () => {
                  await deleteCoachSet(x.id);
                  reload();
                })
              }
            >
              <Text style={s.recentText} numberOfLines={1}>
                {x.source === 'video' ? '🎞 ' : ''}
                {x.name || profileOf(x.ex).he} · {x.hold ? amountText(x) : `${x.reps.length} חזרות${x.partial ? ` (${x.full} מלאות)` : ''}`}
                {x.score != null ? ` · ⭐${x.score}` : ''} · {whenText(x.at)}
              </Text>
              {x.entryId ? <Text style={s.savedMark}>✓ ביומן</Text> : null}
            </TouchableOpacity>
          ))
        )}
        {recent.length ? <Text style={styles.hintText}>לחיצה – הסיכום. לחיצה ארוכה – מחיקה.</Text> : null}
      </View>

      </>
      ) : null}

      {live ? (
        <CoachLive
          key={tapAt}
          prof={liveProf}
          prefs={liveGoalPrefs}
          tapAt={tapAt}
          onPrefs={setP}
          onClose={() => {
            setLive(null);
            if (step) setWk(null);
          }}
          onDone={onSetDone}
          learn={!!live.learn}
          onLearned={onLearned}
          workout={step ? stepLabel(step) : undefined}
          goalReps={step?.reps}
          calibrated={liveCalibrated}
        />
      ) : null}
      {watchVid ? <CoachVideo id={watchVid.id} title={watchVid.title} onClose={() => setWatchVid(null)} onDeleted={reload} /> : null}
      {shown ? (
        <CoachSummary
          set={shown}
          allSets={sets}
          calib={prefs.calib[shown.ex]}
          onCalibrate={(cl: CoachCalib | null) => {
            const next = { ...prefsRef.current.calib };
            if (cl) next[shown.ex] = cl;
            else delete next[shown.ex];
            setP({ calib: next });
          }}
          next={wk ? nextStep() : null}
          restNote={restNote}
          onClose={() => {
            setShown(null);
            setWk(null);
            setRestNote(null);
          }}
          onChanged={(r) => {
            setShown(r);
            reload();
          }}
          onLogChanged={onLogChanged}
          onAgain={() => {
            setShown(null);
            setWk(null);
            setP({ ex: shown.ex });
            start();
          }}
          active={active}
        />
      ) : null}
      {video ? (
        <Modal transparent visible animationType="fade" onRequestClose={() => cancelVideoAnalysis()}>
          <View style={s.dim}>
            <View style={s.progressBox}>
              <ActivityIndicator color={c.accent} size="large" />
              <Text style={s.exName}>{video.msg}</Text>
              <Text style={s.exFocus}>
                {Math.round(video.p * 100)}% · {prof.he}
              </Text>
              <View style={s.progressTrack}>
                <View style={[s.progressFill, { width: `${Math.round(video.p * 100)}%` }]} />
              </View>
              <TouchableOpacity style={[styles.grayBtn, { marginTop: 12, alignSelf: 'stretch' }]} onPress={() => cancelVideoAnalysis()}>
                <Text style={[styles.grayBtnText, styles.centerText]}>ביטול</Text>
              </TouchableOpacity>
            </View>
          </View>
        </Modal>
      ) : null}
    </ScrollView>
  );
}

const makeStyles = (c: Palette) => ({
  vidList: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: 6, marginTop: 8 },
  exRow: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 10, paddingVertical: 10, paddingHorizontal: 8, marginHorizontal: -8, borderRadius: 14, borderWidth: 2, borderColor: 'transparent' },
  exSep: { borderTopWidth: 1, borderTopColor: c.borderSoft },
  selLabel: { fontSize: 12.5, color: c.muted, marginBottom: 2 },
  groupHead: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 8, paddingVertical: 12, borderTopWidth: 1, borderTopColor: c.borderSoft },
  groupName: { flex: 1, fontSize: 16, fontWeight: '700' as const, color: c.text },
  groupCount: { fontSize: 13, color: c.muted, backgroundColor: c.subtle, borderRadius: 10, paddingHorizontal: 8, paddingVertical: 2, overflow: 'hidden' as const },
  groupArrow: { fontSize: 16, color: c.muted, width: 18, textAlign: 'center' as const },
  infoBtn: { width: 34, height: 34, borderRadius: 17, backgroundColor: c.subtle, alignItems: 'center' as const, justifyContent: 'center' as const },
  infoText: { fontSize: 16, color: c.text },
  howBox: { backgroundColor: c.subtle, borderRadius: 14, padding: 12, marginTop: 4, marginBottom: 6 },
  howTitle: { fontSize: 15, fontWeight: '800' as const, color: c.text, marginBottom: 4 },
  howText: { fontSize: 14.5, lineHeight: 21, color: c.text },
  howPlace: { fontSize: 13, lineHeight: 18, color: c.text2, marginTop: 8 },
  moreRow: { paddingVertical: 10, alignItems: 'center' as const },
  moreText: { fontSize: 14, fontWeight: '700' as const, color: c.accent },
  basicPill: { fontSize: 11, color: c.muted, backgroundColor: c.subtle, borderRadius: 8, paddingHorizontal: 7, paddingVertical: 2, overflow: 'hidden' as const },
  exOn: { borderColor: c.accent },
  exIcon: { width: 44, height: 44, borderRadius: 12, backgroundColor: c.subtle, alignItems: 'center' as const, justifyContent: 'center' as const },
  exIconText: { fontSize: 22 },
  exName: { fontSize: 16, fontWeight: '700' as const, color: c.text },
  exFocus: { fontSize: 12.5, color: c.muted, marginTop: 2 },
  viewPill: { fontSize: 11.5, color: c.onAccentSoft, backgroundColor: c.accentSoft, borderRadius: 8, paddingHorizontal: 7, paddingVertical: 3, overflow: 'hidden' as const },
  startBtn: { backgroundColor: c.accent, borderRadius: 18, minHeight: 64, alignItems: 'center' as const, justifyContent: 'center' as const, paddingVertical: 16 },
  startText: { color: c.onAccent, fontSize: 20, fontWeight: '800' as const },
  smallMain: { backgroundColor: c.accent, borderRadius: 14, minHeight: 48, alignItems: 'center' as const, justifyContent: 'center' as const, paddingHorizontal: 12 },
  smallMainText: { color: c.onAccent, fontSize: 16, fontWeight: '800' as const },
  placeHint: { textAlign: 'center' as const, color: c.text2, fontSize: 13.5, lineHeight: 19, marginTop: 10, marginHorizontal: 8 },
  calibNote: { textAlign: 'center' as const, color: c.success, fontSize: 13, marginTop: 4, fontWeight: '700' as const },
  privacy: { textAlign: 'center' as const, color: c.muted, fontSize: 12.5, marginTop: 4, marginBottom: 14 },
  segRow: { flexDirection: 'row' as const, gap: 6 },
  wrapRow: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: 6 },
  optLabel: { fontSize: 13.5, color: c.text2, fontWeight: '700' as const, marginTop: 12, marginBottom: 6 },
  stepper: { flexDirection: 'row' as const, alignItems: 'center' as const, justifyContent: 'center' as const, gap: 18, marginTop: 10 },
  stepBtn: { width: 46, height: 46, borderRadius: 23, backgroundColor: c.subtle, alignItems: 'center' as const, justifyContent: 'center' as const },
  stepText: { fontSize: 24, fontWeight: '800' as const, color: c.text },
  stepVal: { fontSize: 20, fontWeight: '800' as const, color: c.text, minWidth: 110, textAlign: 'center' as const },
  teachBox: { borderTopWidth: 1, borderTopColor: c.borderSoft, paddingTop: 10, marginTop: 4 },
  wkLine: { fontSize: 14, color: c.text2, marginTop: 3 },
  chart: { flexDirection: 'row' as const, alignItems: 'flex-end' as const, gap: 4, height: 130, marginTop: 4 },
  chartCol: { flex: 1, alignItems: 'center' as const, justifyContent: 'flex-end' as const, height: '100%' as const },
  chartBar: { width: '100%' as const, backgroundColor: c.accent, borderTopLeftRadius: 4, borderTopRightRadius: 4 },
  chartVal: { fontSize: 9.5, color: c.muted, marginBottom: 2 },
  chartDay: { fontSize: 9, color: c.muted, marginTop: 2 },
  recentRow: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 8, paddingVertical: 8, borderTopWidth: 1, borderTopColor: c.borderSoft },
  recentText: { flex: 1, color: c.text2, fontSize: 14 },
  savedMark: { color: c.success, fontSize: 12, fontWeight: '700' as const },
  dim: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center' as const, justifyContent: 'center' as const, padding: 24 },
  progressBox: { backgroundColor: c.card, borderRadius: 20, padding: 20, alignItems: 'center' as const, gap: 8, alignSelf: 'stretch' as const },
  progressTrack: { height: 8, alignSelf: 'stretch' as const, backgroundColor: c.subtle, borderRadius: 4, overflow: 'hidden' as const, marginTop: 6 },
  progressFill: { height: 8, backgroundColor: c.accent },
});
