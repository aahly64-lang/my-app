// 🏆 Posing camera screen (1.48.0): one pose to practise, or the stage routine – the voice calls each
// pose and counts the seconds really held in it (1.49.1: never runs ahead; ⏸ ⏮ ⏭ ⏹ at any time). Red joints + a spoken hint for what to fix,
// "my best pose" can be saved and is then drawn faintly on the body (ghost) and compared with.

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { PaneModal as Modal } from '../perf';
import { GeoAlarm } from '../../modules/geo-alarm';
import { newId } from '../storage';
import { useTheme, withFonts } from '../theme';
import { RepResult, SetAnalyzer, Snap, TRACE_POINTS, VideoTrace } from './analyzer';
import PoseCamera, { PoseEvent, PoseStatus, videoSaveAvailable } from './PoseCamera';
import { PoseDef, PoseRef, makeRef, poseProfile } from './posing';
import { PoseResult } from './posingStore';
import { CoachPrefs } from './store';
import { Measure } from './base';
import { PoseFrame, Pt, upright } from './types';
import { addVideo, discardVideo, plainPath, videoFile } from './videos';

function toFrame(e: PoseEvent): PoseFrame {
  let pts: Pt[] | null = null;
  if (e.lm && e.lm.length >= 33 * 4) {
    pts = new Array(33);
    for (let i = 0; i < 33; i++) pts[i] = { x: e.lm[i * 4], y: e.lm[i * 4 + 1], z: e.lm[i * 4 + 2], v: e.lm[i * 4 + 3] };
  }
  return { t: e.t, pts, w: e.w, h: e.h, lum: e.lum, rot: e.rot };
}
const mmss = (ms: number) => {
  const t = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
};

type Phase = 'hold' | 'end';

/** one pose of the run: its result and its part of the video */
interface Done {
  res: PoseResult;
  span: RepResult | null;
  name: string;
}

export default function PosingLive({
  defs,
  routine,
  auto,
  prefs,
  refs,
  holdSec,
  tapAt,
  onPrefs,
  onSaveRef,
  onClose,
  onDone,
}: {
  defs: PoseDef[];
  routine: boolean;
  /** routine: move on by itself after holdSec in the pose (false = only with ⏭) */
  auto: boolean;
  prefs: CoachPrefs;
  refs: Record<string, PoseRef>;
  holdSec: number;
  tapAt: number;
  onPrefs: (p: Partial<CoachPrefs>) => void;
  onSaveRef: (poseId: string, ref: PoseRef) => void;
  onClose: () => void;
  onDone: (results: PoseResult[], videoId: string | null) => void;
}) {
  const c = useTheme();
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const lastSaid = useRef({ text: '', at: 0 });
  const speak = useCallback((t: string, force = false) => {
    const p = prefsRef.current;
    if (p.voice === 'off') return;
    const now = Date.now();
    if (!force && lastSaid.current.text === t && now - lastSaid.current.at < 6000) return;
    lastSaid.current = { text: t, at: now };
    GeoAlarm.coachSpeak(t, p.volume / 100, p.rate, p.pitch, p.voiceName);
  }, []);

  const [i, setI] = useState(0);
  const iRef = useRef(0);
  iRef.current = i;
  const def = defs[Math.min(i, defs.length - 1)];
  const [phase, setPhase] = useState<Phase>('hold');
  const phaseRef = useRef<Phase>('hold');
  const [paused, setPaused] = useState(false);
  const pausedRef = useRef(false);
  const [ghostOn, setGhostOn] = useState(true);
  const [localRefs, setLocalRefs] = useState(refs);
  const localRefsRef = useRef(localRefs);
  localRefsRef.current = localRefs;
  const an = useRef<SetAnalyzer | null>(null);
  const makeAn = (d: PoseDef) => new SetAnalyzer(poseProfile(d, prefsRef.current.front, localRefsRef.current[d.id]));
  if (!an.current) an.current = makeAn(def);
  const [snap, setSnap] = useState<Snap>({ ...an.current.snap });
  const [labels, setLabels] = useState('[]');
  const [bad, setBad] = useState<number[]>([]);
  const [status, setStatus] = useState<PoseStatus | null>(null);
  const done = useRef(new Map<number, Done>()); // by the pose's place in the routine
  const recent = useRef<{ t: number; m: Measure; raw: Pt[] }[]>([]);
  const lastUi = useRef(0);
  const firstIn = useRef(0); // phone clock when this pose was first taken
  const lastT = useRef(0);
  const saidHold = useRef(false);
  const saidDone = useRef(false);
  const lastSpokeAt = useRef(0);
  const doneRef = useRef(false);
  const runId = useRef(newId()).current;
  const [camOn, setCamOn] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setCamOn(true), 350);
    return () => clearTimeout(t);
  }, []);

  // 🎥 the whole session as one video (one "rep" per pose, so the playback can jump to each)
  const wantVideo = !!prefs.saveVideo && videoSaveAvailable;
  const recRef = useRef(false);
  const [rec, setRec] = useState<'off' | 'on' | 'no'>('off');
  const vt = useRef<VideoTrace>({ T0: 0, w: 0, h: 0, t: [], xy: [], a: [], b: [], r: [] });
  const vtLast = useRef(-1e9);

  // a new pose: a fresh analyzer and its name – the clock waits until the pose is taken (1.48.1)
  const goTo = (k: number) => {
    an.current = makeAn(defs[k]);
    firstIn.current = 0;
    saidHold.current = false;
    saidDone.current = false;
    recent.current = [];
    setSnap({ ...an.current.snap });
    setI(k);
    iRef.current = k;
    speak(routine ? `פוזה ${k + 1}: ${defs[k].he}` : defs[k].he, true);
  };
  useEffect(() => {
    speak(routine ? `פוזה 1: ${defs[0].he}` : defs[0].he, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** keeps the current pose's result (if it was held at least a second) */
  const keepCurrent = () => {
    const a = an.current;
    const k = iRef.current;
    const d = defs[k];
    if (!a || !d) return;
    const r = a.finish(newId(), Date.now());
    const ms = r.hold?.ms ?? 0;
    if (ms < 1000) return;
    const goodMs = r.hold?.goodMs ?? 0;
    let span: RepResult | null = null;
    if (recRef.current && vt.current.T0 && firstIn.current) {
      span = { n: k + 1, full: true, peak: 0, rom: 0, maxP: 1, outMs: Math.max(500, lastT.current - firstIn.current), backMs: 0, holdMs: 0, conf: 1, issues: goodMs / ms < 0.7 ? ['form'] : [], unsure: [], at: firstIn.current - vt.current.T0 };
    }
    done.current.set(k, { res: { id: newId(), at: Date.now(), pose: d.id, name: d.he, ms, goodMs, routine: routine ? runId : undefined }, span, name: d.he });
  };

  const next = () => {
    if (doneRef.current) return;
    keepCurrent();
    if (routine && iRef.current < defs.length - 1) goTo(iRef.current + 1);
    else finishAll(true);
  };
  const prev = () => {
    if (doneRef.current || iRef.current === 0) return;
    const k = iRef.current - 1;
    done.current.delete(k); // the pose is done again
    goTo(k);
  };
  const togglePause = () => {
    pausedRef.current = !pausedRef.current;
    setPaused(pausedRef.current);
    speak(pausedRef.current ? 'הפסקה' : 'ממשיכים', true);
  };

  const finishAll = (save: boolean) => {
    if (doneRef.current) return;
    doneRef.current = true;
    phaseRef.current = 'end';
    setPhase('end');
    const list = [...done.current.entries()].sort((a, b) => a[0] - b[0]).map((x) => x[1]);
    const res = save ? list.map((x) => x.res) : [];
    if (routine && res.length) {
      const avg = Math.round((res.reduce((s0, r) => s0 + r.goodMs / r.ms, 0) / res.length) * 100);
      speak(`סיימת. ${avg} אחוז מהזמן בלי הערות`, true);
    }
    let vid: string | null = null;
    if (recRef.current) {
      const spans = list.map((x) => x.span).filter((x): x is RepResult => !!x);
      if (res.length && spans.length) {
        vid = runId;
        const names: Record<number, string> = {};
        list.forEach((x) => {
          if (x.span) names[x.span.n] = x.name;
        });
        addVideo(
          { id: runId, at: Date.now(), title: routine ? '🏆 שגרת במה' : `🏆 ${defs[0].he}`, ex: 'posing' },
          { trace: vt.current, reps: spans, hold: false, lo: 0, hi: 100, names }
        ).catch(() => {});
      } else discardVideo(runId);
    }
    if (save) onDone(res, vid);
    else onClose();
  };

  /** ⏹ / ✕ / back: stop at any moment */
  const stop = () => {
    const a = an.current;
    const hasAny = done.current.size > 0 || (a?.snap.holdMs ?? 0) >= 1000;
    if (!hasAny) {
      finishAll(false);
      return;
    }
    const wasPaused = pausedRef.current;
    pausedRef.current = true;
    setPaused(true);
    Alert.alert('⏹ לעצור?', routine ? 'לשמור את הפוזות שנעשו עד עכשיו?' : 'לשמור את התוצאה?', [
      {
        text: 'המשך',
        style: 'cancel',
        onPress: () => {
          pausedRef.current = wasPaused;
          setPaused(wasPaused);
        },
      },
      { text: 'בלי לשמור', style: 'destructive', onPress: () => finishAll(false) },
      {
        text: '✓ עצור ושמור',
        onPress: () => {
          keepCurrent();
          finishAll(true);
        },
      },
    ]);
  };

  // ------------------------------------------------------------ frames
  const onPose = useCallback(
    (e: { nativeEvent: PoseEvent }) => {
      if (doneRef.current) return;
      const f = toFrame(e.nativeEvent);
      lastT.current = f.t;
      const a = an.current!;
      let sn = a.snap;
      if (!pausedRef.current) {
        a.push(f);
        sn = a.snap;
        const inPose = sn.ready && !sn.quality && !sn.posture;
        if (inPose && !firstIn.current) firstIn.current = f.t;
        if (inPose && !saidHold.current) {
          saidHold.current = true;
          speak('החזק', true);
        }
        // the last second, for "my best pose"
        if (f.pts && inPose) {
          const m = a.prof.measure(upright(f.pts, f.rot), 'R');
          if (m) {
            recent.current.push({ t: f.t, m, raw: f.pts });
            while (recent.current.length && f.t - recent.current[0].t > 1200) recent.current.shift();
          }
        } else recent.current = [];
        // what to fix (not more than once in 2.5 s)
        const cue = sn.quality ?? sn.posture ?? (sn.bad.length ? a.holdCue : null);
        if (cue && f.t - lastSpokeAt.current > 2500 && f.t - lastSaid.current.at > 1500) {
          lastSpokeAt.current = f.t;
          speak(cue);
        }
        // routine: enough seconds really in the pose
        if (routine && sn.holdMs >= holdSec * 1000 && !saidDone.current) {
          saidDone.current = true;
          if (auto) {
            speak('יפה', true);
            setTimeout(() => {
              if (!doneRef.current && !pausedRef.current) next();
            }, 700);
          } else speak('יפה. ⏭ לפוזה הבאה כשתרצה', true);
        }
      }
      // video trace
      if (recRef.current && f.t - vtLast.current >= 70 && vt.current.t.length < 6000) {
        vtLast.current = f.t;
        const v = vt.current;
        if (!v.T0) v.T0 = f.t;
        if (f.w && f.h) {
          v.w = f.w;
          v.h = f.h;
        }
        v.t.push(f.t - v.T0);
        for (const k of TRACE_POINTS) {
          const p = f.pts?.[k];
          if (p && p.v >= 0.5 && f.w && f.h) v.xy.push(Math.round((p.x / f.w) * 1000) / 1000, Math.round((p.y / f.h) * 1000) / 1000);
          else v.xy.push(-1, -1);
        }
        const inPose = sn.ready && !sn.quality && !sn.posture && !pausedRef.current;
        v.a.push(inPose ? (sn.bad.length ? 50 : 100) : null);
        v.b.push(inPose && sn.bad.length ? 1 : 0);
        v.r.push(f.rot ?? 0);
      }
      if (f.t - lastUi.current > 120) {
        lastUi.current = f.t;
        setSnap({ ...sn });
        const lj = JSON.stringify(sn.labels.slice(1));
        setLabels((old) => (old === lj ? old : lj));
        setBad((old) => (old.length === sn.bad.length && old.every((x, k) => x === sn.bad[k]) ? old : sn.bad));
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const saveBest = () => {
    const ref = makeRef(recent.current);
    if (!ref) {
      Alert.alert('⭐ הפוזה הכי טובה שלי', 'קודם קח את הפוזה ותחזיק שנייה – ואז לחץ שוב.');
      return;
    }
    const nextRefs = { ...localRefsRef.current, [def.id]: ref };
    setLocalRefs(nextRefs);
    localRefsRef.current = nextRefs;
    onSaveRef(def.id, ref);
    an.current = makeAn(def); // from now on this pose is compared with it
    speak('נשמר. מעכשיו אני משווה לפוזה הזאת', true);
  };

  const ref = localRefs[def.id];
  const ghost = ghostOn && ref && phase !== 'end' ? JSON.stringify(ref.ghost) : '';
  const heldEnough = routine && snap.holdMs >= holdSec * 1000;
  const banner = (() => {
    if (status?.state === 'error') return { text: status.msg, warn: true };
    if (!status || status.camMs < 0) return { text: '⏳ פותח את המצלמה…', warn: true };
    if (paused) return { text: '⏸ הפסקה – לחץ ▶️ כדי להמשיך', warn: false };
    if (snap.quality) return { text: snap.quality, warn: true };
    if (snap.posture) return { text: snap.holdMs > 0 ? snap.posture : `${def.how}`, warn: true };
    if (snap.bad.length && snap.cue) return { text: snap.cue, warn: true };
    if (heldEnough && !auto) return { text: 'יפה! ⏭ לפוזה הבאה כשתרצה', warn: false };
    return { text: 'מצוין – החזק!', warn: false };
  })();

  return (
    <Modal visible animationType="slide" statusBarTranslucent onRequestClose={stop}>
      <View style={st.root}>
        <PoseCamera
          style={StyleSheet.absoluteFillObject}
          active={camOn && phase !== 'end'}
          front={prefs.front}
          color={c.accent}
          labels={labels}
          bad={bad}
          ghost={ghost}
          video={wantVideo}
          recordTo={wantVideo && camOn && phase !== 'end' ? plainPath(videoFile(runId)) : ''}
          onPose={onPose}
          onStatus={(e) => {
            const s0 = e.nativeEvent;
            if (s0.state === 'recording') {
              recRef.current = true;
              setRec('on');
            } else if (s0.state === 'novideo') setRec('no');
            else setStatus(s0);
          }}
        />
        <View style={st.top}>
          <TouchableOpacity style={st.chip} onPress={stop} hitSlop={10}>
            <Text style={st.chipText}>✕</Text>
          </TouchableOpacity>
          <View style={st.topMid}>
            <View style={st.chip}>
              <Text style={st.chipText} numberOfLines={1}>
                🏆 {def.he}
              </Text>
            </View>
            <View style={st.row}>
              {routine ? (
                <View style={[st.small, { backgroundColor: 'rgba(0,0,0,0.62)' }]}>
                  <Text style={st.smallText}>
                    פוזה {i + 1} מתוך {defs.length} · {auto ? 'עובר לבד' : 'בקצב שלי'}
                  </Text>
                </View>
              ) : null}
              {rec === 'on' ? (
                <View style={[st.small, { backgroundColor: 'rgba(0,0,0,0.62)' }]}>
                  <Text style={st.smallText}>🔴 מקליט</Text>
                </View>
              ) : rec === 'no' && wantVideo ? (
                <View style={[st.small, { backgroundColor: 'rgba(0,0,0,0.62)' }]}>
                  <Text style={st.smallText}>🎥 הטלפון לא מקליט יחד עם הזיהוי</Text>
                </View>
              ) : null}
              {ref ? (
                <TouchableOpacity style={[st.small, { backgroundColor: 'rgba(0,0,0,0.62)' }]} onPress={() => setGhostOn(!ghostOn)}>
                  <Text style={st.smallText}>⭐ משווה לפוזה שלך · 👻 {ghostOn ? 'מוצג' : 'מוסתר'}</Text>
                </TouchableOpacity>
              ) : null}
            </View>
          </View>
          <View style={{ gap: 6 }}>
            <TouchableOpacity style={st.chip} onPress={() => onPrefs({ front: !prefs.front })} hitSlop={10}>
              <Text style={st.chipText}>🔄</Text>
            </TouchableOpacity>
            <TouchableOpacity style={st.chip} onPress={() => onPrefs({ voice: prefs.voice === 'off' ? 'rep' : 'off' })} hitSlop={10}>
              <Text style={st.chipText}>{prefs.voice === 'off' ? '🔇' : '🔊'}</Text>
            </TouchableOpacity>
          </View>
        </View>

        <View style={st.counter}>
          <Text style={[st.count, st.countSmall, { color: c.accent }]}>{mmss(snap.goodMs)}</Text>
          <Text style={st.countSub}>נכון</Text>
          <Text style={st.countSub}>{mmss(snap.holdMs)} בפוזה</Text>
          {routine ? <Text style={[st.countSub, st.bold]}>{heldEnough ? '✓ הוחזק' : `⏱ ${Math.max(0, Math.ceil(holdSec - snap.holdMs / 1000))} שנ' להחזיק`}</Text> : null}
        </View>

        <View style={[st.banner, { backgroundColor: banner.warn ? 'rgba(20,20,22,0.88)' : c.accent }]}>
          <Text style={[st.bannerText, { color: banner.warn ? '#FFFFFF' : c.onAccent }]}>{banner.text}</Text>
        </View>

        <View style={st.bar}>
          <TouchableOpacity style={st.barBtn} onPress={togglePause}>
            <Text style={st.barText}>{paused ? '▶️' : '⏸'}</Text>
            <Text style={st.barSmall}>{paused ? 'המשך' : 'הפסקה'}</Text>
          </TouchableOpacity>
          {routine ? (
            <TouchableOpacity style={[st.barBtn, i === 0 && st.dim]} onPress={prev} disabled={i === 0}>
              <Text style={st.barText}>⏮</Text>
              <Text style={st.barSmall}>הקודמת</Text>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity style={st.barBtn} onPress={saveBest}>
              <Text style={st.barText}>⭐</Text>
              <Text style={st.barSmall}>שמור כהכי טובה</Text>
            </TouchableOpacity>
          )}
          {routine ? (
            <TouchableOpacity style={[st.barBtn, heldEnough && { backgroundColor: c.accent }]} onPress={next}>
              <Text style={[st.barText, heldEnough && { color: c.onAccent }]}>{i < defs.length - 1 ? '⏭' : '✓'}</Text>
              <Text style={[st.barSmall, heldEnough && { color: c.onAccent }]}>{i < defs.length - 1 ? 'הבאה' : 'סיים'}</Text>
            </TouchableOpacity>
          ) : null}
          <TouchableOpacity style={[st.barBtn, !routine && st.barMain, !routine && { backgroundColor: c.accent }]} onPress={routine ? stop : next}>
            <Text style={[st.barText, !routine && { color: c.onAccent }]}>{routine ? '⏹' : '✓ סיים'}</Text>
            {routine ? <Text style={st.barSmall}>עצור</Text> : null}
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
}

const st = StyleSheet.create(withFonts({
  root: { flex: 1, backgroundColor: '#000000' },
  top: { position: 'absolute', top: 44, start: 12, end: 12, flexDirection: 'row', gap: 8, alignItems: 'flex-start' },
  topMid: { flex: 1, minWidth: 0, alignItems: 'center', gap: 4 },
  row: { flexDirection: 'row', gap: 6, flexWrap: 'wrap', justifyContent: 'center' },
  chip: { backgroundColor: 'rgba(0,0,0,0.62)', borderRadius: 14, paddingHorizontal: 12, paddingVertical: 8, maxWidth: '100%' },
  chipText: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
  small: { borderRadius: 10, paddingHorizontal: 9, paddingVertical: 3 },
  smallText: { color: '#FFFFFF', fontSize: 12, fontWeight: '700' },
  counter: { position: 'absolute', top: 130, start: 16, backgroundColor: 'rgba(0,0,0,0.62)', borderRadius: 20, paddingHorizontal: 18, paddingVertical: 8, alignItems: 'center', minWidth: 110 },
  count: { fontSize: 64, fontWeight: '800', lineHeight: 72 },
  countSmall: { fontSize: 40, lineHeight: 50 },
  countSub: { color: '#FFFFFF', fontSize: 12.5 },
  bold: { fontSize: 15, fontWeight: '800', marginTop: 2 },
  banner: { position: 'absolute', bottom: 128, start: 16, end: 16, borderRadius: 16, paddingVertical: 13, paddingHorizontal: 14 },
  bannerText: { fontSize: 18, fontWeight: '800', textAlign: 'center' },
  bar: { position: 'absolute', bottom: 36, start: 12, end: 12, flexDirection: 'row', gap: 8 },
  barBtn: { flex: 1, minHeight: 68, borderRadius: 18, backgroundColor: 'rgba(255,255,255,0.16)', alignItems: 'center', justifyContent: 'center' },
  barMain: { flex: 1.6 },
  barText: { color: '#FFFFFF', fontSize: 18, fontWeight: '800' },
  barSmall: { color: '#FFFFFF', fontSize: 11, marginTop: 2 },
  dim: { opacity: 0.4 },
}));
