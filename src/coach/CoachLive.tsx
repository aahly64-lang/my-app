// Live camera screen of the AI coach: skeleton, angles, rep counter, hints, voice.

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { PaneModal as Modal } from '../perf';
import { GeoAlarm } from '../../modules/geo-alarm';
import { newId } from '../storage';
import { useTheme, withFonts } from '../theme';
import { CoachSetResult, SetAnalyzer, Snap } from './analyzer';
import { Voice, VoiceMode, countWord } from './feedback';
import PoseCamera, { PoseEvent, PoseStatus, videoSaveAvailable } from './PoseCamera';
import { addVideo, discardVideo, plainPath, videoFile } from './videos';
import { ExerciseProfile, phaseWords } from './profiles';
import { CoachPrefs, addCoachSet, saveTrace } from './store';
import { PoseFrame, Pt } from './types';

const VOICE_NEXT: Record<VoiceMode, VoiceMode> = { rep: 'end', end: 'off', off: 'rep' };
const VOICE_ICON: Record<VoiceMode, string> = { rep: '🔊', end: '🔉', off: '🔇' };
const VOICE_LABEL: Record<VoiceMode, string> = { rep: 'בכל חזרה', end: 'בסוף הסט', off: 'כבוי' };

const secs = (ms: number) => (ms < 0 ? '…' : (ms / 1000).toFixed(1));
/** How long each step of opening took – to find what is slow on this phone. */
function timingText(shownMs: number, s: PoseStatus): string {
  let t = `מסך ${secs(shownMs)} · מצלמה ${secs(s.camMs)} · זיהוי ${s.warm ? 'מוכן מראש' : secs(s.modelMs)} · גוף ${secs(s.firstMs)}`;
  if (!s.warm && s.createMs > 0) t += ` (טעינה ${secs(s.loadMs)}, הכנה ${secs(s.createMs)})`;
  return t;
}

const mmss = (ms: number) => {
  const t = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
};

function toFrame(e: PoseEvent): PoseFrame {
  let pts: Pt[] | null = null;
  if (e.lm && e.lm.length >= 33 * 4) {
    pts = new Array(33);
    for (let i = 0; i < 33; i++) pts[i] = { x: e.lm[i * 4], y: e.lm[i * 4 + 1], z: e.lm[i * 4 + 2], v: e.lm[i * 4 + 3] };
  }
  return { t: e.t, pts, w: e.w, h: e.h, lum: e.lum, rot: e.rot };
}

/** counting is on (the start position was seen) – read straight from the analyzer */
const snapReady = (an: SetAnalyzer) => an.snap.ready;

export default function CoachLive({
  prof,
  prefs,
  tapAt,
  onPrefs,
  onClose,
  onDone,
  learn,
  onLearned,
  workout,
  goalReps,
  calibrated,
}: {
  prof: ExerciseProfile;
  prefs: CoachPrefs;
  tapAt: number;
  onPrefs: (p: Partial<CoachPrefs>) => void;
  onClose: () => void;
  onDone: (r: CoachSetResult) => void;
  /** "תרגיל משלי": record 3 reps to learn the exercise (no counting) */
  learn?: boolean;
  onLearned?: (frames: PoseFrame[]) => void;
  /** full workout: "סט 2 מתוך 3" */
  workout?: string;
  /** the plan's reps for this set (overrides the goal setting) */
  goalReps?: number;
  calibrated?: boolean;
}) {
  const c = useTheme();
  const an = useRef(new SetAnalyzer(prof)).current;
  // 🎥 1.48.0: the set's id is known from the start, so the video file has the same name
  const setId = useRef(newId()).current;
  const wantVideo = !!prefs.saveVideo && videoSaveAvailable && !learn;
  an.keepVideo = wantVideo;
  const [rec, setRec] = useState<'off' | 'on' | 'no'>('off');
  const recRef = useRef(false);
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const speak = useCallback((t: string) => {
    const p = prefsRef.current;
    GeoAlarm.coachSpeak(t, p.volume / 100, p.rate, p.pitch, p.voiceName);
  }, []);
  const voice = useRef(new Voice(prefs.voice, speak)).current;
  const hold = prof.kind === 'hold';
  // the set's goal: plan reps (full workout) > the goal setting
  const goal: { kind: 'free' | 'reps' | 'time'; n: number } = learn
    ? { kind: 'free', n: 0 }
    : goalReps && !hold
      ? { kind: 'reps', n: goalReps }
      : prefs.goal === 'time'
        ? { kind: 'time', n: prefs.goalSec }
        : prefs.goal === 'reps' && !hold
          ? { kind: 'reps', n: prefs.goalReps }
          : { kind: 'free', n: 0 };
  const goalRef = useRef(goal);
  goalRef.current = goal;
  const learnFrames = useRef<PoseFrame[]>([]);
  const startedAt = useRef(0); // the set's clock (time goal): first time in the start position
  const [clock, setClock] = useState(0);
  const said = useRef(new Set<string>());
  const [snap, setSnap] = useState<Snap>({ ...an.snap });
  const [status, setStatus] = useState<PoseStatus | null>(null);
  const [paused, setPaused] = useState(false);
  const [labels, setLabels] = useState('[]');
  const [bad, setBad] = useState<number[]>([]);
  const lastUi = useRef(0);
  const pausedRef = useRef(false);
  const doneRef = useRef(false);
  // The screen opens first; the camera starts right after (so a tap always gets an answer at once).
  const [camOn, setCamOn] = useState(false);
  const [shownMs, setShownMs] = useState(-1);
  useEffect(() => {
    const t = setTimeout(() => setCamOn(true), 350);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    voice.mode = prefs.voice;
    voice.level = prefs.level;
    voice.quietCounts = prefs.tempo !== 'off' && !hold;
  }, [prefs.voice, prefs.level, prefs.tempo, hold, voice]);

  // ⏱ metronome (1.45.0): says the two phases of the rep in the chosen tempo while counting is on
  const metroOn = prefs.tempo !== 'off' && !hold && !learn && snapReady(an) && !paused;
  useEffect(() => {
    if (!metroOn) return;
    const [a, b] = prefs.tempo.split('-').map((x) => Math.max(0.5, Number(x) || 2));
    const [w1, w2] = phaseWords(prof);
    let first = true;
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      if (!pausedRef.current && !doneRef.current) speak(first ? w1 : w2);
      const wait = (first ? a : b) * 1000;
      first = !first;
      timer = setTimeout(tick, wait);
    };
    timer = setTimeout(tick, 600);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [metroOn, prefs.tempo]);

  const onPose = useCallback(
    (e: { nativeEvent: PoseEvent }) => {
      if (pausedRef.current || doneRef.current) return;
      const f = toFrame(e.nativeEvent);
      if (learn && f.pts && learnFrames.current.length < 1800) learnFrames.current.push(f);
      const ev = an.push(f);
      const sn = an.snap;
      if (ev && !learn) voice.onRep(ev.rep.n, ev.cues, f.t);
      if (hold && sn.holdMs > 0) voice.onHold(sn.holdMs / 1000, an.holdCue, f.t);
      voice.onQuality(sn.quality ?? sn.posture, f.t);
      // goals (1.45.0)
      const g = goalRef.current;
      if (g.kind === 'reps' && ev) {
        const left = g.n - sn.count;
        if (left === 3 && g.n >= 6) voice.say('עוד שלוש', f.t);
        if (left <= 0) {
          voice.say('יפה! סיימת', f.t);
          setTimeout(() => finishRef.current(), 900);
        }
      }
      if (g.kind === 'time') {
        if (!startedAt.current && (hold ? sn.holdMs > 0 : sn.ready)) startedAt.current = f.t;
        const used = hold ? sn.holdMs : startedAt.current ? f.t - startedAt.current : 0;
        const left = Math.ceil((g.n * 1000 - used) / 1000);
        const say = (k: string, text: string) => {
          if (said.current.has(k)) return;
          said.current.add(k);
          voice.say(text, f.t);
        };
        if (used > 0 && g.n > 15 && left === 10) say('10', 'עוד עשר שניות');
        if (used > 0 && left <= 3 && left >= 1) say(String(left), countWord(left));
        if (used >= g.n * 1000) {
          say('end', 'זמן!');
          finishRef.current();
        }
      }
      // the screen is redrawn ~8 times a second (and right away on a new rep)
      if (ev || f.t - lastUi.current > 120) {
        lastUi.current = f.t;
        setSnap({ ...sn, labels: sn.labels, bad: sn.bad });
        if (goalRef.current.kind === 'time' && startedAt.current) setClock(hold ? sn.holdMs : f.t - startedAt.current);
        const lj = JSON.stringify(sn.labels);
        setLabels((old) => (old === lj ? old : lj));
        setBad((old) => (old.length === sn.bad.length && old.every((x, i) => x === sn.bad[i]) ? old : sn.bad));
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [an, voice]
  );

  const finish = () => {
    if (doneRef.current) return;
    doneRef.current = true;
    if (learn) {
      onLearned?.(learnFrames.current);
      return;
    }
    const r = an.finish(setId, Date.now());
    if (hold ? !r.hold || r.hold.ms < 2000 : !r.reps.length) {
      if (recRef.current) discardVideo(setId);
      onClose();
      return;
    }
    const g = goalRef.current;
    if (g.kind === 'reps') r.goal = `${g.n} חזרות`;
    if (g.kind === 'time') r.goal = `${g.n} שנ'`;
    if (calibrated) r.calibrated = true;
    if (hold) voice.onHoldEnd(Math.round(r.hold!.ms / 1000), Date.now());
    else voice.onEnd(r.reps.length, r.full, r.issues.length ? prof.rules.find((x) => x.id === r.issues[0].id)?.cue ?? null : null, Date.now());
    const lo = Math.min(prof.rep.start, prof.rep.target) - 25;
    const hi = Math.max(prof.rep.start, prof.rep.target) + 25;
    const vid = recRef.current
      ? addVideo({ id: r.id, at: r.at, title: r.name || prof.he, ex: prof.id }, { trace: an.getVideoTrace(), reps: r.reps, hold, lo, hi }).catch(() => {})
      : Promise.resolve();
    Promise.all([addCoachSet(r), saveTrace(r.id, an.getTrace()), vid]).then(() => onDone(r));
  };
  const finishRef = useRef(finish);
  finishRef.current = finish;

  const close = () => {
    if (an.snap.count > 0)
      Alert.alert('סיום', 'לשמור את הסט שנספר?', [
        { text: 'המשך', style: 'cancel' },
        {
          text: 'בלי לשמור',
          style: 'destructive',
          onPress: () => {
            if (recRef.current) discardVideo(setId);
            onClose();
          },
        },
        { text: '✓ שמור', onPress: finish },
      ]);
    else {
      if (recRef.current) discardVideo(setId);
      onClose();
    }
  };

  const togglePause = () => {
    pausedRef.current = !pausedRef.current;
    setPaused(pausedRef.current);
  };

  const banner = useMemo(() => {
    if (status?.state === 'error') return { text: status.msg, warn: true };
    if (!status || status.camMs < 0) return { text: '⏳ פותח את המצלמה…', warn: true };
    if (status.modelMs < 0) return { text: '⏳ מכין את זיהוי הגוף…', warn: true };
    if (paused) return { text: '⏸ מושהה – הספירה עוצרת', warn: false };
    if (learn && !snap.quality) return { text: 'עשה 3 חזרות מלאות ולאט, ואז לחץ ✓', warn: false };
    if (snap.quality) return { text: snap.quality, warn: true };
    if (snap.posture) return { text: snap.posture, warn: true };
    if (learn) return { text: 'עשה 3 חזרות מלאות ולאט, ואז לחץ ✓', warn: false };
    if (hold) {
      if (snap.cue && snap.bad.length) return { text: snap.cue, warn: true };
      return { text: snap.holdMs > 0 ? 'מצוין – החזק!' : 'קח תנוחה – השעון יתחיל לבד', warn: false };
    }
    if (!snap.ready) return { text: 'עמוד בתנוחת ההתחלה – הספירה תתחיל לבד', warn: false };
    if (snap.stalled) return { text: 'עצירה באמצע החזרה', warn: false };
    if (snap.cue && snap.count > 0 && lastUi.current - snap.cueAt < 4000) return { text: snap.cue, warn: false };
    if (snap.count === 0) return { text: 'מוכן! אפשר להתחיל', warn: false };
    return null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snap, status, paused]);

  const seen = !snap.quality;
  return (
    <Modal visible animationType="slide" statusBarTranslucent onRequestClose={close} onShow={() => setShownMs(Date.now() - tapAt)}>
      <View style={st.root}>
        <PoseCamera
          style={StyleSheet.absoluteFillObject}
          active={camOn && !doneRef.current}
          front={prefs.front}
          color={c.accent}
          labels={labels}
          bad={bad}
          onPose={onPose}
          video={wantVideo}
          recordTo={wantVideo && camOn && !doneRef.current ? plainPath(videoFile(setId)) : ''}
          onStatus={(e) => {
            const st0 = e.nativeEvent;
            if (st0.state === 'recording') {
              recRef.current = true;
              setRec('on');
            } else if (st0.state === 'novideo') setRec('no');
            else setStatus(st0);
          }}
        />

        <View style={st.top}>
          <TouchableOpacity style={st.chip} onPress={close} hitSlop={10}>
            <Text style={st.chipText}>✕</Text>
          </TouchableOpacity>
          <View style={st.topMid}>
            <View style={[st.chip, st.nameChip]}>
              <Text style={st.chipText} numberOfLines={1} ellipsizeMode="tail">
                {prof.he}
              </Text>
            </View>
            <View style={st.statusRow}>
              <View style={[st.statusChip, { backgroundColor: seen ? 'rgba(31,122,58,0.85)' : 'rgba(200,40,30,0.85)' }]}>
                <Text style={st.statusText}>{seen ? '✓ רואה אותך' : '⚠️ לא רואה'}</Text>
              </View>
              {rec === 'on' ? (
                <View style={[st.statusChip, { backgroundColor: 'rgba(0,0,0,0.62)' }]}>
                  <Text style={st.statusText}>🔴 מקליט</Text>
                </View>
              ) : rec === 'no' && wantVideo ? (
                <View style={[st.statusChip, { backgroundColor: 'rgba(0,0,0,0.62)' }]}>
                  <Text style={st.statusText}>🎥 הטלפון לא מקליט יחד עם הזיהוי – רק שלד</Text>
                </View>
              ) : null}
            </View>
          </View>
          <TouchableOpacity style={st.chip} onPress={() => onPrefs({ front: !prefs.front })} hitSlop={10}>
            <Text style={st.chipText}>🔄</Text>
          </TouchableOpacity>
        </View>

        <View style={st.counter}>
          {learn ? (
            <>
              <Text style={[st.count, st.countSmall, { color: c.accent }]}>📚</Text>
              <Text style={st.countSub}>לומד את התרגיל</Text>
            </>
          ) : hold ? (
            <>
              <Text style={[st.count, st.countSmall, { color: c.accent }]}>{mmss(snap.holdMs)}</Text>
              <Text style={st.countSub}>בתנוחה</Text>
              {snap.holdMs > 2000 ? <Text style={st.countSub}>{mmss(snap.goodMs)} בקו ישר</Text> : null}
            </>
          ) : (
            <>
              <Text style={[st.count, { color: c.accent }]}>{snap.count}</Text>
              <Text style={st.countSub}>{goal.kind === 'reps' ? `מתוך ${goal.n}` : 'חזרות'}</Text>
              {snap.count ? (
                <Text style={st.countSub}>
                  {snap.full} מלאות{snap.partial ? ` · ${snap.partial} חלקיות` : ''}
                </Text>
              ) : null}
            </>
          )}
          {goal.kind === 'time' ? <Text style={[st.countSub, st.goalClock]}>⏱ {mmss(goal.n * 1000 - clock)}</Text> : null}
          {prefs.tempo !== 'off' && !hold && !learn ? <Text style={st.countSub}>🎵 {prefs.tempo.replace('-', '–')}</Text> : null}
        </View>

        {workout ? (
          <View style={st.workoutChip}>
            <Text style={st.workoutText} numberOfLines={2}>
              🏋️ {workout}
            </Text>
          </View>
        ) : null}

        {status && status.state !== 'error' && prefs.level === 'pro' ? (
          <View style={[st.perfBox, workout ? { top: 175 } : null]}>
            <Text style={st.perf}>
              {status.delegate} · {status.model === 'full' ? 'מודל מלא' : 'מודל מהיר'} · {Math.round(status.fps)} FPS{status.hot ? ' · 🌡️ חם' : ''}
            </Text>
            <Text style={st.perf}>{timingText(shownMs, status)}</Text>
          </View>
        ) : null}

        {banner ? (
          <View style={[st.banner, { backgroundColor: banner.warn ? 'rgba(20,20,22,0.88)' : c.accent }]}>
            <Text style={[st.bannerText, { color: banner.warn ? '#FFFFFF' : c.onAccent }]}>{banner.text}</Text>
          </View>
        ) : null}

        <View style={st.bar}>
          <TouchableOpacity style={st.barBtn} onPress={togglePause}>
            <Text style={st.barText}>{paused ? '▶️' : '⏸'}</Text>
          </TouchableOpacity>
          <TouchableOpacity style={st.barBtn} onPress={() => onPrefs({ voice: VOICE_NEXT[prefs.voice] })}>
            <Text style={st.barText}>{VOICE_ICON[prefs.voice]}</Text>
            <Text style={st.barSmall}>{VOICE_LABEL[prefs.voice]}</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[st.barBtn, st.barMain, { backgroundColor: c.accent }]} onPress={finish}>
            <Text style={[st.barText, { color: c.onAccent }]}>{learn ? '✓ סיימתי' : '✓ סיים סט'}</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
}

// The camera screen is dark in both themes (a picture behind the controls); only the accent follows the theme.
const st = StyleSheet.create(withFonts({
  root: { flex: 1, backgroundColor: '#000000' },
  top: { position: 'absolute', top: 44, start: 12, end: 12, flexDirection: 'row', gap: 8, alignItems: 'flex-start' },
  topMid: { flex: 1, minWidth: 0, alignItems: 'center', gap: 4 },
  nameChip: { maxWidth: '100%' },
  statusRow: { flexDirection: 'row', gap: 6, flexWrap: 'wrap', justifyContent: 'center' },
  statusChip: { borderRadius: 10, paddingHorizontal: 9, paddingVertical: 3 },
  statusText: { color: '#FFFFFF', fontSize: 12, fontWeight: '700' },
  chip: { backgroundColor: 'rgba(0,0,0,0.62)', borderRadius: 14, paddingHorizontal: 12, paddingVertical: 8 },
  chipText: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
  counter: { position: 'absolute', top: 116, start: 16, backgroundColor: 'rgba(0,0,0,0.62)', borderRadius: 20, paddingHorizontal: 18, paddingVertical: 8, alignItems: 'center', minWidth: 110 },
  count: { fontSize: 64, fontWeight: '800', lineHeight: 72 },
  countSmall: { fontSize: 40, lineHeight: 50 },
  goalClock: { fontSize: 15, fontWeight: '800', marginTop: 2 },
  workoutChip: { position: 'absolute', top: 120, end: 16, start: 150, alignItems: 'flex-end' },
  workoutText: { color: '#FFFFFF', fontSize: 13, fontWeight: '700', backgroundColor: 'rgba(0,0,0,0.62)', borderRadius: 10, paddingHorizontal: 8, paddingVertical: 4, overflow: 'hidden', textAlign: 'right' },
  countSub: { color: '#FFFFFF', fontSize: 12.5 },
  perfBox: { position: 'absolute', top: 120, end: 16, start: 140, alignItems: 'flex-end', backgroundColor: 'rgba(0,0,0,0.45)', borderRadius: 8, paddingHorizontal: 6, paddingVertical: 3 },
  perf: { color: 'rgba(255,255,255,0.8)', fontSize: 11, textAlign: 'left' },
  banner: { position: 'absolute', bottom: 128, start: 16, end: 16, borderRadius: 16, paddingVertical: 13, paddingHorizontal: 14 },
  bannerText: { fontSize: 19, fontWeight: '800', textAlign: 'center' },
  bar: { position: 'absolute', bottom: 36, start: 12, end: 12, flexDirection: 'row', gap: 8 },
  barBtn: { flex: 1, minHeight: 68, borderRadius: 18, backgroundColor: 'rgba(255,255,255,0.16)', alignItems: 'center', justifyContent: 'center' },
  barMain: { flex: 1.7 },
  barText: { color: '#FFFFFF', fontSize: 18, fontWeight: '800' },
  barSmall: { color: '#FFFFFF', fontSize: 11, marginTop: 2 },
}));
