// 🏆 Posing camera screen (1.48.0): one pose to practise, or the stage routine – the voice calls each
// pose, counts 3-2-1 and the hold seconds, then moves on. Red joints + a spoken hint for what to fix,
// "my best pose" can be saved and is then drawn faintly on the body (ghost) and compared with.

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { PaneModal as Modal } from '../perf';
import { GeoAlarm } from '../../modules/geo-alarm';
import { newId } from '../storage';
import { useTheme, withFonts } from '../theme';
import { RepResult, SetAnalyzer, Snap, TRACE_POINTS, VideoTrace } from './analyzer';
import { countWord } from './feedback';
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

type Phase = 'prep' | 'hold' | 'end';

export default function PosingLive({
  defs,
  routine,
  prefs,
  refs,
  holdSec,
  prepSec,
  tapAt,
  onPrefs,
  onSaveRef,
  onClose,
  onDone,
}: {
  defs: PoseDef[];
  routine: boolean;
  prefs: CoachPrefs;
  refs: Record<string, PoseRef>;
  holdSec: number;
  prepSec: number;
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
    if (p.voice === 'off' && !force) return;
    const now = Date.now();
    if (!force && lastSaid.current.text === t && now - lastSaid.current.at < 6000) return;
    lastSaid.current = { text: t, at: now };
    GeoAlarm.coachSpeak(t, p.volume / 100, p.rate, p.pitch, p.voiceName);
  }, []);

  const [i, setI] = useState(0);
  const def = defs[Math.min(i, defs.length - 1)];
  const [phase, setPhase] = useState<Phase>(routine ? 'prep' : 'hold');
  const phaseRef = useRef<Phase>(phase);
  phaseRef.current = phase;
  const [left, setLeft] = useState(prepSec); // routine: seconds left of the prep / the hold
  const [ghostOn, setGhostOn] = useState(true);
  const [localRefs, setLocalRefs] = useState(refs);
  const an = useRef<SetAnalyzer | null>(null);
  const makeAn = (d: PoseDef) => new SetAnalyzer(poseProfile(d, prefsRef.current.front, localRefsRef.current[d.id]));
  const localRefsRef = useRef(localRefs);
  localRefsRef.current = localRefs;
  if (!an.current) an.current = makeAn(def);
  const [snap, setSnap] = useState<Snap>({ ...an.current.snap });
  const [labels, setLabels] = useState('[]');
  const [bad, setBad] = useState<number[]>([]);
  const [status, setStatus] = useState<PoseStatus | null>(null);
  const results = useRef<PoseResult[]>([]);
  const recent = useRef<{ t: number; m: Measure; raw: Pt[] }[]>([]);
  const lastUi = useRef(0);
  const holdStart = useRef(0); // phone clock (uptime) of this pose's hold
  const lastT = useRef(0);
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
  const spans = useRef<RepResult[]>([]);

  // ------------------------------------------------------------ the routine's clock
  useEffect(() => {
    speak(routine ? `פוזה ${i + 1}: ${def.he}` : def.he, true);
    if (!routine) return;
    setPhase('prep');
    setLeft(prepSec);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [i]);

  const leftRef = useRef(prepSec);
  useEffect(() => {
    if (!routine || doneRef.current) return;
    leftRef.current = prepSec;
    const id = setInterval(() => {
      if (doneRef.current) return;
      const n = leftRef.current - 1;
      leftRef.current = n;
      if (phaseRef.current === 'prep') {
        if (n >= 1 && n <= 3) speak(countWord(n), true);
        if (n <= 0) {
          speak('החזק!', true);
          startHold();
          leftRef.current = holdSec;
        }
      } else if (phaseRef.current === 'hold' && n <= 0) {
        leftRef.current = 0;
        endPose();
      }
      setLeft(leftRef.current);
    }, 1000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routine, i, holdSec, prepSec]);

  const startHold = () => {
    an.current = makeAn(defs[iRef.current]);
    holdStart.current = lastT.current;
    phaseRef.current = 'hold';
    setPhase('hold');
  };
  const iRef = useRef(i);
  iRef.current = i;

  /** the pose's result + the video span; then the next pose or the end */
  const endPose = () => {
    const a = an.current;
    const d = defs[iRef.current];
    if (a && d && phaseRef.current === 'hold') {
      const r = a.finish(newId(), Date.now());
      const ms = r.hold?.ms ?? 0;
      if (ms >= 1000) {
        results.current.push({ id: newId(), at: Date.now(), pose: d.id, name: d.he, ms, goodMs: r.hold?.goodMs ?? 0, routine: routine ? runId : undefined });
        if (wantVideo && vt.current.T0 && holdStart.current) {
          const good = (r.hold?.goodMs ?? 0) / ms;
          spans.current.push({ n: spans.current.length + 1, full: true, peak: 0, rom: 0, maxP: 1, outMs: Math.max(500, lastT.current - holdStart.current), backMs: 0, holdMs: 0, conf: 1, issues: good < 0.7 ? ['form'] : [], unsure: [], at: holdStart.current - vt.current.T0 });
          poseNames.current[spans.current.length] = d.he;
        }
      }
    }
    if (routine && iRef.current < defs.length - 1) {
      phaseRef.current = 'prep';
      setPhase('prep');
      setI(iRef.current + 1);
      return;
    }
    finishAll();
  };
  const poseNames = useRef<Record<number, string>>({});

  const finishAll = () => {
    if (doneRef.current) return;
    doneRef.current = true;
    phaseRef.current = 'end';
    setPhase('end');
    const res = results.current;
    if (routine && res.length) {
      const avg = Math.round((res.reduce((s, r) => s + r.goodMs / r.ms, 0) / res.length) * 100);
      speak(`סיימת את השגרה. ${avg} אחוז מהזמן בלי הערות`, true);
    }
    let vid: string | null = null;
    if (recRef.current) {
      if (res.length) {
        vid = runId;
        addVideo(
          { id: runId, at: Date.now(), title: routine ? '🏆 שגרת במה' : `🏆 ${def.he}`, ex: 'posing' },
          { trace: vt.current, reps: spans.current, hold: false, lo: 0, hi: 100, names: poseNames.current }
        ).catch(() => {});
      } else discardVideo(runId);
    }
    onDone(res, vid);
  };

  // ------------------------------------------------------------ frames
  const onPose = useCallback(
    (e: { nativeEvent: PoseEvent }) => {
      if (doneRef.current) return;
      const f = toFrame(e.nativeEvent);
      lastT.current = f.t;
      if (!holdStart.current && phaseRef.current === 'hold') holdStart.current = f.t;
      const a = an.current!;
      let sn = a.snap;
      if (phaseRef.current === 'hold') {
        a.push(f);
        sn = a.snap;
        // the last second, for "my best pose"
        if (f.pts && sn.ready && !sn.quality && !sn.posture) {
          const m = a.prof.measure(upright(f.pts, f.rot), 'R');
          if (m) {
            recent.current.push({ t: f.t, m, raw: f.pts });
            while (recent.current.length && f.t - recent.current[0].t > 1200) recent.current.shift();
          }
        } else recent.current = [];
        // the voice: what to fix (not more than once in 2.5 s)
        const cue = sn.quality ?? sn.posture ?? (sn.bad.length ? a.holdCue : null);
        if (cue && f.t - lastSpokeAt.current > 2500) {
          lastSpokeAt.current = f.t;
          speak(cue);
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
        const inPose = phaseRef.current === 'hold' && sn.ready && !sn.quality && !sn.posture;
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
  const lastSpokeAt = useRef(0);

  const saveBest = () => {
    const ref = makeRef(recent.current);
    if (!ref) {
      Alert.alert('⭐ הפוזה הכי טובה שלי', 'קודם קח את הפוזה ותחזיק שנייה – ואז לחץ שוב.');
      return;
    }
    const next = { ...localRefsRef.current, [def.id]: ref };
    setLocalRefs(next);
    localRefsRef.current = next;
    onSaveRef(def.id, ref);
    // from now on this pose is compared with it
    an.current = makeAn(def);
    speak('נשמר. מעכשיו אני משווה לפוזה הזאת', true);
  };

  const close = () => {
    if (phaseRef.current === 'hold' && !routine && (an.current?.snap.holdMs ?? 0) > 2000) {
      Alert.alert('סיום', 'לשמור את התוצאה?', [
        { text: 'המשך', style: 'cancel' },
        {
          text: 'בלי לשמור',
          style: 'destructive',
          onPress: () => {
            doneRef.current = true;
            if (recRef.current) discardVideo(runId);
            onClose();
          },
        },
        { text: '✓ שמור', onPress: endPose },
      ]);
      return;
    }
    if (routine && results.current.length) {
      finishAll();
      return;
    }
    doneRef.current = true;
    if (recRef.current) discardVideo(runId);
    onClose();
  };

  const ref = localRefs[def.id];
  const ghost = ghostOn && ref && phase !== 'end' ? JSON.stringify(ref.ghost) : '';
  const banner = (() => {
    if (status?.state === 'error') return { text: status.msg, warn: true };
    if (!status || status.camMs < 0) return { text: '⏳ פותח את המצלמה…', warn: true };
    if (phase === 'prep') return { text: def.how, warn: false };
    if (snap.quality) return { text: snap.quality, warn: true };
    if (snap.posture) return { text: snap.posture, warn: true };
    if (snap.bad.length && snap.cue) return { text: snap.cue, warn: true };
    return { text: 'מצוין – החזק!', warn: false };
  })();

  return (
    <Modal visible animationType="slide" statusBarTranslucent onRequestClose={close}>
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
          <TouchableOpacity style={st.chip} onPress={close} hitSlop={10}>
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
                    פוזה {i + 1} מתוך {defs.length}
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
                <View style={[st.small, { backgroundColor: 'rgba(0,0,0,0.62)' }]}>
                  <Text style={st.smallText}>⭐ משווה לפוזה שלך</Text>
                </View>
              ) : null}
            </View>
          </View>
          <TouchableOpacity style={st.chip} onPress={() => onPrefs({ front: !prefs.front })} hitSlop={10}>
            <Text style={st.chipText}>🔄</Text>
          </TouchableOpacity>
        </View>

        <View style={st.counter}>
          {phase === 'prep' ? (
            <>
              <Text style={[st.count, { color: c.accent }]}>{left}</Text>
              <Text style={st.countSub}>היכון</Text>
            </>
          ) : (
            <>
              <Text style={[st.count, st.countSmall, { color: c.accent }]}>{mmss(snap.goodMs)}</Text>
              <Text style={st.countSub}>נכון</Text>
              <Text style={st.countSub}>{mmss(snap.holdMs)} בפוזה</Text>
              {routine && phase === 'hold' ? <Text style={[st.countSub, st.bold]}>⏱ עוד {left}</Text> : null}
            </>
          )}
        </View>

        <View style={[st.banner, { backgroundColor: banner.warn ? 'rgba(20,20,22,0.88)' : c.accent }]}>
          <Text style={[st.bannerText, { color: banner.warn ? '#FFFFFF' : c.onAccent }]}>{banner.text}</Text>
        </View>

        <View style={st.bar}>
          <TouchableOpacity style={st.barBtn} onPress={() => onPrefs({ voice: prefs.voice === 'off' ? 'rep' : 'off' })}>
            <Text style={st.barText}>{prefs.voice === 'off' ? '🔇' : '🔊'}</Text>
          </TouchableOpacity>
          {ref ? (
            <TouchableOpacity style={st.barBtn} onPress={() => setGhostOn(!ghostOn)}>
              <Text style={st.barText}>👻</Text>
              <Text style={st.barSmall}>{ghostOn ? 'מוצג' : 'מוסתר'}</Text>
            </TouchableOpacity>
          ) : null}
          {!routine ? (
            <TouchableOpacity style={st.barBtn} onPress={saveBest}>
              <Text style={st.barText}>⭐</Text>
              <Text style={st.barSmall}>שמור כהכי טובה</Text>
            </TouchableOpacity>
          ) : null}
          <TouchableOpacity style={[st.barBtn, st.barMain, { backgroundColor: c.accent }]} onPress={routine ? endPose : () => endPose()}>
            <Text style={[st.barText, { color: c.onAccent }]}>{routine ? (i < defs.length - 1 ? '⏭ הבא' : '✓ סיים') : '✓ סיים'}</Text>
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
}));
