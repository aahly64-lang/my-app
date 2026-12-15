// 🎞 Slow-motion replay of a set (1.45.0): the skeleton the camera saw, drawn again – not a video
// (no picture is ever saved). Play at ½ or ¼ speed, jump to a rep, loop one rep.

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { I18nManager, ScrollView, Text, TouchableOpacity, View, useWindowDimensions } from 'react-native';
import { PaneModal as Modal } from '../perf';
import { useAppStyles } from '../appStyles';
import { Palette, useTheme, useThemedStyles } from '../theme';
import { useScreenFrame } from '../ui';
import { RepResult, SetTrace, TRACE_POINTS } from './analyzer';

// bones between TRACE_POINTS positions: 0 nose, 1/2 shoulders, 3/4 elbows, 5/6 wrists, 7/8 hips, 9/10 knees, 11/12 ankles
const BONES: [number, number][] = [
  [1, 2],
  [1, 3],
  [3, 5],
  [2, 4],
  [4, 6],
  [1, 7],
  [2, 8],
  [7, 8],
  [7, 9],
  [9, 11],
  [8, 10],
  [10, 12],
];
const N = TRACE_POINTS.length;
const SPEEDS = [1, 0.5, 0.25];
/** 1.48.0: the app is forced RTL, where "left" is the right edge – without this the replay was mirrored */
const phys = (x: number, w: number, boxW: number) => (I18nManager.isRTL ? boxW - x - w : x);

function frameAt(t: number[], ms: number): number {
  let lo = 0;
  let hi = t.length - 1;
  while (lo < hi) {
    const m = (lo + hi + 1) >> 1;
    if (t[m] <= ms) lo = m;
    else hi = m - 1;
  }
  return lo;
}

export default function SkeletonReplay({ trace, reps, title, onClose }: { trace: SetTrace; reps: RepResult[]; title: string; onClose: () => void }) {
  const c = useTheme();
  const styles = useAppStyles();
  const s = useThemedStyles(makeStyles);
  const frame = useScreenFrame();
  const win = useWindowDimensions();
  const boxW = Math.min(win.width - 32, 520);
  const boxH = Math.round(Math.min(win.height * 0.48, boxW * 1.1));
  const [ms, setMs] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState(0.5);
  const [loop, setLoop] = useState<RepResult | null>(null);
  const end = trace.t.length ? trace.t[trace.t.length - 1] : 0;
  const msRef = useRef(0);
  msRef.current = ms;

  // fit every point of the set into the box (same scale on both axes)
  const fit = useMemo(() => {
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (let i = 0; i < trace.p.length; i += 2) {
      const x = trace.p[i];
      const y = trace.p[i + 1];
      if (x < 0 && y < 0) continue;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
    if (!Number.isFinite(x0)) return null;
    const pad = 24;
    const k = Math.min((boxW - pad * 2) / Math.max(1, x1 - x0), (boxH - pad * 2) / Math.max(1, y1 - y0));
    const ox = (boxW - (x1 - x0) * k) / 2;
    const oy = (boxH - (y1 - y0) * k) / 2;
    return { x: (x: number) => ox + (x - x0) * k, y: (y: number) => oy + (y - y0) * k };
  }, [trace, boxW, boxH]);

  useEffect(() => {
    if (!playing) return;
    const step = 40;
    const id = setInterval(() => {
      let next = msRef.current + step * speed;
      if (loop) {
        const a = loop.at;
        const b = loop.at + loop.outMs + loop.backMs + 300;
        if (next > b || next < a) next = a;
      } else if (next > end) next = 0;
      setMs(next);
    }, step);
    return () => clearInterval(id);
  }, [playing, speed, loop, end]);

  const fi = trace.t.length ? frameAt(trace.t, ms) : 0;
  const P = (j: number) => {
    const x = trace.p[(fi * N + j) * 2];
    const y = trace.p[(fi * N + j) * 2 + 1];
    return x < 0 && y < 0 || !fit ? null : { x: fit.x(x), y: fit.y(y) };
  };
  const rep = reps.find((r) => ms >= r.at && ms <= r.at + r.outMs + r.backMs);
  const bad = !!rep && rep.issues.length > 0;
  const color = bad ? '#E5484D' : c.accent;

  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <View style={[s.root, frame.root]}>
        <View style={s.header}>
          <Text style={s.title} numberOfLines={1}>
            🎞 {title}
          </Text>
          <TouchableOpacity onPress={onClose} hitSlop={12}>
            <Text style={s.close}>✕</Text>
          </TouchableOpacity>
        </View>
        <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: frame.bottomSpace, alignItems: 'center' }}>
          <View style={[s.box, { width: boxW, height: boxH }]}>
            {BONES.map(([a, b], i) => {
              const p = P(a);
              const q = P(b);
              if (!p || !q) return null;
              const len = Math.hypot(q.x - p.x, q.y - p.y);
              const ang = (Math.atan2(q.y - p.y, q.x - p.x) * 180) / Math.PI;
              return (
                <View
                  key={i}
                  style={{
                    position: 'absolute',
                    left: phys((p.x + q.x) / 2 - len / 2, len, boxW),
                    top: (p.y + q.y) / 2 - 3,
                    width: len,
                    height: 6,
                    borderRadius: 3,
                    backgroundColor: color,
                    transform: [{ rotate: `${ang}deg` }],
                  }}
                />
              );
            })}
            {Array.from({ length: N }, (_, j) => {
              const p = P(j);
              if (!p) return null;
              const r = j === 0 ? 13 : 6;
              return <View key={'j' + j} style={{ position: 'absolute', left: phys(p.x - r, r * 2, boxW), top: p.y - r, width: r * 2, height: r * 2, borderRadius: r, backgroundColor: j === 0 ? c.subtle2 : '#FFFFFF', borderWidth: 2, borderColor: color }} />;
            })}
            <Text style={s.repTag}>{rep ? `חזרה ${rep.n}${rep.full ? '' : ' (חלקית)'}${bad ? ' ⚠️' : ''}` : ''}</Text>
            <Text style={s.timeTag}>
              {(ms / 1000).toFixed(1)} / {(end / 1000).toFixed(1)} שנ' · ×{speed}
            </Text>
          </View>

          <View style={[styles.row, { marginTop: 12 }]}>
            <TouchableOpacity style={[styles.grayBtn, styles.flex1]} onPress={() => setPlaying(!playing)}>
              <Text style={[styles.grayBtnText, styles.centerText]}>{playing ? '⏸ עצור' : '▶️ נגן'}</Text>
            </TouchableOpacity>
            {SPEEDS.map((v) => (
              <TouchableOpacity key={v} style={[styles.segment, speed === v && styles.segmentOn]} onPress={() => setSpeed(v)}>
                <Text style={[styles.segmentText, speed === v && styles.segmentTextOn]}>{v === 1 ? 'רגיל' : v === 0.5 ? '½' : '¼'}</Text>
              </TouchableOpacity>
            ))}
          </View>

          {reps.length ? (
            <>
              <Text style={[styles.hintText, { marginTop: 12, alignSelf: 'stretch' }]}>לחיצה על חזרה – מנגן רק אותה שוב ושוב. אדום = חזרה עם הערה.</Text>
              <View style={s.chips}>
                <TouchableOpacity style={[styles.chip, !loop && styles.chipActive]} onPress={() => setLoop(null)}>
                  <Text style={[styles.chipText, !loop && styles.chipTextActive]}>כל הסט</Text>
                </TouchableOpacity>
                {reps.map((r) => (
                  <TouchableOpacity
                    key={r.n}
                    style={[styles.chip, loop?.n === r.n && styles.chipActive, r.issues.length > 0 && loop?.n !== r.n && s.badChip]}
                    onPress={() => {
                      setLoop(r);
                      setMs(r.at);
                      setPlaying(true);
                    }}
                  >
                    <Text style={[styles.chipText, loop?.n === r.n && styles.chipTextActive]}>{r.n}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </>
          ) : null}
          <Text style={[styles.hintText, { marginTop: 10, alignSelf: 'stretch' }]}>זה השלד שהמצלמה זיהתה, לא סרטון – תמונות לא נשמרות אף פעם.</Text>
        </ScrollView>
      </View>
    </Modal>
  );
}

const makeStyles = (c: Palette) => ({
  root: { flex: 1, backgroundColor: c.bg },
  header: { flexDirection: 'row' as const, alignItems: 'center' as const, paddingHorizontal: 18, paddingTop: 16, paddingBottom: 4 },
  title: { flex: 1, fontSize: 20, fontWeight: '800' as const, color: c.text },
  close: { fontSize: 22, color: c.muted, paddingHorizontal: 4 },
  box: { backgroundColor: '#15161A', borderRadius: 18, overflow: 'hidden' as const },
  repTag: { position: 'absolute' as const, top: 10, right: 12, color: '#FFFFFF', fontSize: 14, fontWeight: '800' as const },
  timeTag: { position: 'absolute' as const, bottom: 8, left: 12, color: 'rgba(255,255,255,0.75)', fontSize: 12 },
  chips: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: 6, marginTop: 8, alignSelf: 'stretch' as const },
  badChip: { borderColor: '#E5484D', borderWidth: 1.5 },
});
