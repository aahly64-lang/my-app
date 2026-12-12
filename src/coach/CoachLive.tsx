// Live camera screen of the AI coach: skeleton, angles, rep counter, hints, voice.

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, BackHandler, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { GeoAlarm } from '../../modules/geo-alarm';
import { RootOverlay } from '../rootOverlay';
import { newId } from '../storage';
import { useTheme, withFonts } from '../theme';
import { CoachSetResult, SetAnalyzer, Snap } from './analyzer';
import { Voice, VoiceMode } from './feedback';
import PoseCamera, { PoseEvent, PoseStatus } from './PoseCamera';
import { ExerciseProfile } from './profiles';
import { CoachPrefs, addCoachSet } from './store';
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

function toFrame(e: PoseEvent): PoseFrame {
  let pts: Pt[] | null = null;
  if (e.lm && e.lm.length >= 33 * 4) {
    pts = new Array(33);
    for (let i = 0; i < 33; i++) pts[i] = { x: e.lm[i * 4], y: e.lm[i * 4 + 1], z: e.lm[i * 4 + 2], v: e.lm[i * 4 + 3] };
  }
  return { t: e.t, pts, w: e.w, h: e.h, lum: e.lum, rot: e.rot };
}

export default function CoachLive({
  prof,
  prefs,
  tapAt,
  onPrefs,
  onClose,
  onDone,
}: {
  prof: ExerciseProfile;
  prefs: CoachPrefs;
  tapAt: number;
  onPrefs: (p: Partial<CoachPrefs>) => void;
  onClose: () => void;
  onDone: (r: CoachSetResult) => void;
}) {
  const c = useTheme();
  const an = useRef(new SetAnalyzer(prof)).current;
  const voice = useRef(new Voice(prefs.voice, (t) => GeoAlarm.restSpeak(t, prefs.volume / 100, false))).current;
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
    setShownMs(Date.now() - tapAt);
    const t = setTimeout(() => setCamOn(true), 150);
    return () => clearTimeout(t);
  }, [tapAt]);
  // the phone's back button closes the camera screen (as the pop-up window did)
  const closeRef = useRef<() => void>(() => {});
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      closeRef.current();
      return true;
    });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    voice.mode = prefs.voice;
  }, [prefs.voice, voice]);

  const onPose = useCallback(
    (e: { nativeEvent: PoseEvent }) => {
      if (pausedRef.current || doneRef.current) return;
      const f = toFrame(e.nativeEvent);
      const ev = an.push(f);
      const sn = an.snap;
      if (ev) voice.onRep(ev.rep.n, ev.cues, f.t);
      voice.onQuality(sn.quality ?? sn.posture, f.t);
      // the screen is redrawn ~8 times a second (and right away on a new rep)
      if (ev || f.t - lastUi.current > 120) {
        lastUi.current = f.t;
        setSnap({ ...sn, labels: sn.labels, bad: sn.bad });
        const lj = JSON.stringify(sn.labels);
        setLabels((old) => (old === lj ? old : lj));
        setBad((old) => (old.length === sn.bad.length && old.every((x, i) => x === sn.bad[i]) ? old : sn.bad));
      }
    },
    [an, voice]
  );

  const finish = () => {
    if (doneRef.current) return;
    doneRef.current = true;
    const r = an.finish(newId(), Date.now());
    if (!r.reps.length) {
      onClose();
      return;
    }
    voice.onEnd(r.reps.length, r.full, r.issues.length ? prof.rules.find((x) => x.id === r.issues[0].id)?.cue ?? null : null, Date.now());
    addCoachSet(r).then(() => onDone(r));
  };

  const close = () => {
    if (an.snap.count > 0)
      Alert.alert('סיום', 'לשמור את הסט שנספר?', [
        { text: 'המשך', style: 'cancel' },
        { text: 'בלי לשמור', style: 'destructive', onPress: onClose },
        { text: '✓ שמור', onPress: finish },
      ]);
    else onClose();
  };

  closeRef.current = close;

  const togglePause = () => {
    pausedRef.current = !pausedRef.current;
    setPaused(pausedRef.current);
  };

  const banner = useMemo(() => {
    if (status?.state === 'error') return { text: status.msg, warn: true };
    if (!status || status.camMs < 0) return { text: '⏳ פותח את המצלמה…', warn: true };
    if (status.modelMs < 0) return { text: '⏳ מכין את זיהוי הגוף…', warn: true };
    if (paused) return { text: '⏸ מושהה – הספירה עוצרת', warn: false };
    if (snap.quality) return { text: snap.quality, warn: true };
    if (snap.posture) return { text: snap.posture, warn: true };
    if (!snap.ready) return { text: 'עמוד בתנוחת ההתחלה – הספירה תתחיל לבד', warn: false };
    if (snap.stalled) return { text: 'עצירה באמצע החזרה', warn: false };
    if (snap.cue && snap.count > 0 && lastUi.current - snap.cueAt < 4000) return { text: snap.cue, warn: false };
    if (snap.count === 0) return { text: 'מוכן! אפשר להתחיל', warn: false };
    return null;
  }, [snap, status, paused]);

  const seen = !snap.quality;
  return (
    <RootOverlay>
      <View style={st.root}>
        <PoseCamera
          style={StyleSheet.absoluteFillObject}
          active={camOn && !doneRef.current}
          front={prefs.front}
          color={c.accent}
          labels={labels}
          bad={bad}
          onPose={onPose}
          onStatus={(e) => setStatus(e.nativeEvent)}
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
            <View style={[st.statusChip, { backgroundColor: seen ? 'rgba(31,122,58,0.85)' : 'rgba(200,40,30,0.85)' }]}>
              <Text style={st.statusText}>{seen ? '✓ רואה אותך' : '⚠️ לא רואה'}</Text>
            </View>
          </View>
          <TouchableOpacity style={st.chip} onPress={() => onPrefs({ front: !prefs.front })} hitSlop={10}>
            <Text style={st.chipText}>🔄</Text>
          </TouchableOpacity>
        </View>

        <View style={st.counter}>
          <Text style={[st.count, { color: c.accent }]}>{snap.count}</Text>
          <Text style={st.countSub}>חזרות</Text>
          {snap.count ? (
            <Text style={st.countSub}>
              {snap.full} מלאות{snap.partial ? ` · ${snap.partial} חלקיות` : ''}
            </Text>
          ) : null}
        </View>

        {status && status.state !== 'error' ? (
          <View style={st.perfBox}>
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
            <Text style={[st.barText, { color: c.onAccent }]}>✓ סיים סט</Text>
          </TouchableOpacity>
        </View>
      </View>
    </RootOverlay>
  );
}

// The camera screen is dark in both themes (a picture behind the controls); only the accent follows the theme.
const st = StyleSheet.create(withFonts({
  root: { flex: 1, backgroundColor: '#000000' },
  top: { position: 'absolute', top: 14, start: 12, end: 12, flexDirection: 'row', gap: 8, alignItems: 'flex-start' },
  topMid: { flex: 1, minWidth: 0, alignItems: 'center', gap: 4 },
  nameChip: { maxWidth: '100%' },
  statusChip: { borderRadius: 10, paddingHorizontal: 9, paddingVertical: 3 },
  statusText: { color: '#FFFFFF', fontSize: 12, fontWeight: '700' },
  chip: { backgroundColor: 'rgba(0,0,0,0.62)', borderRadius: 14, paddingHorizontal: 12, paddingVertical: 8 },
  chipText: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
  counter: { position: 'absolute', top: 86, start: 16, backgroundColor: 'rgba(0,0,0,0.62)', borderRadius: 20, paddingHorizontal: 18, paddingVertical: 8, alignItems: 'center', minWidth: 110 },
  count: { fontSize: 64, fontWeight: '800', lineHeight: 72 },
  countSub: { color: '#FFFFFF', fontSize: 12.5 },
  perfBox: { position: 'absolute', top: 90, end: 16, start: 140, alignItems: 'flex-end', backgroundColor: 'rgba(0,0,0,0.45)', borderRadius: 8, paddingHorizontal: 6, paddingVertical: 3 },
  perf: { color: 'rgba(255,255,255,0.8)', fontSize: 11, textAlign: 'left' },
  banner: { position: 'absolute', bottom: 128, start: 16, end: 16, borderRadius: 16, paddingVertical: 13, paddingHorizontal: 14 },
  bannerText: { fontSize: 19, fontWeight: '800', textAlign: 'center' },
  bar: { position: 'absolute', bottom: 36, start: 12, end: 12, flexDirection: 'row', gap: 8 },
  barBtn: { flex: 1, minHeight: 68, borderRadius: 18, backgroundColor: 'rgba(255,255,255,0.16)', alignItems: 'center', justifyContent: 'center' },
  barMain: { flex: 1.7 },
  barText: { color: '#FFFFFF', fontSize: 18, fontWeight: '800' },
  barSmall: { color: '#FFFFFF', fontSize: 11, marginTop: 2 },
}));
