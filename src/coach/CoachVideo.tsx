// 🎥 Playback of a saved set video (1.48.0): the video with the skeleton drawn over it, the angle
// graph of the whole set (tap a rep to jump to it), speed 1 / ½ / ¼, share, delete.

import * as FileSystem from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { VideoView, useVideoPlayer } from 'expo-video';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, I18nManager, ScrollView, Text, TouchableOpacity, View, useWindowDimensions } from 'react-native';
import { PaneModal as Modal } from '../perf';
import { useAppStyles } from '../appStyles';
import { Palette, useTheme, useThemedStyles } from '../theme';
import { useScreenFrame } from '../ui';
import { cancelExport, exportVideo } from './PoseCamera';
import { VideoData, VideoMeta, deleteVideo, exportOverlay, loadVideoData, loadVideoMeta, toVideo, videoFile, videoOffset } from './videos';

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
const N = 13;
const SPEEDS = [1, 0.5, 0.25];
const COLS = 90; // graph columns
const RED = '#E5484D';
/** The app is forced RTL, where "left" means the right edge: a physical x → the style's left. */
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

export default function CoachVideo({ id, title, onClose, onDeleted }: { id: string; title: string; onClose: () => void; onDeleted?: () => void }) {
  const [meta, setMeta] = useState<VideoMeta | null | 'wait'>('wait');
  const [data, setData] = useState<VideoData | null>(null);
  useEffect(() => {
    let live = true;
    Promise.all([loadVideoMeta(id), loadVideoData(id)]).then(([m, d]) => {
      if (!live) return;
      setMeta(m && m.ok ? m : null);
      setData(d);
    });
    return () => {
      live = false;
    };
  }, [id]);
  const s = useThemedStyles(makeStyles);
  const frame = useScreenFrame();
  const c = useTheme();

  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <View style={[s.root, frame.root]}>
        <View style={s.header}>
          <Text style={s.title} numberOfLines={1}>
            🎥 {title}
          </Text>
          <TouchableOpacity onPress={onClose} hitSlop={12}>
            <Text style={s.close}>✕</Text>
          </TouchableOpacity>
        </View>
        {meta === 'wait' ? (
          <View style={s.center}>
            <ActivityIndicator color={c.accent} />
            <Text style={s.muted}>מכין את הסרטון…</Text>
          </View>
        ) : !meta || !data ? (
          <View style={s.center}>
            <Text style={s.muted}>הסרטון לא נשמר (ייתכן שההקלטה נעצרה מוקדם מדי).</Text>
          </View>
        ) : (
          <Player id={id} title={title} meta={meta} data={data} onClose={onClose} onDeleted={onDeleted} />
        )}
      </View>
    </Modal>
  );
}

function Player({ id, title, meta, data, onClose, onDeleted }: { id: string; title: string; meta: VideoMeta; data: VideoData; onClose: () => void; onDeleted?: () => void }) {
  const c = useTheme();
  const styles = useAppStyles();
  const s = useThemedStyles(makeStyles);
  const frame = useScreenFrame();
  const win = useWindowDimensions();
  const tr = data.trace;
  const off = videoOffset(tr, meta);
  const uri = videoFile(id);
  const player = useVideoPlayer(uri, (p) => {
    p.loop = true;
    p.muted = true;
    p.play();
  });
  const [ms, setMs] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState(1);
  const [exp, setExp] = useState<number | null>(null);
  const durMs = Math.max(1, meta.durMs);

  // the box has the video's own shape, so 0..1 of the video = 0..1 of the box
  const maxW = Math.min(win.width - 32, 520);
  const maxH = win.height * 0.52;
  const k = Math.min(maxW / meta.w, maxH / meta.h);
  const boxW = Math.round(meta.w * k);
  const boxH = Math.round(meta.h * k);

  useEffect(() => {
    const t = setInterval(() => {
      try {
        setMs(player.currentTime * 1000);
      } catch {}
    }, 50);
    return () => clearInterval(t);
  }, [player]);
  useEffect(() => {
    try {
      player.playbackRate = speed;
    } catch {}
  }, [player, speed]);

  const seek = (v: number) => {
    try {
      player.currentTime = Math.max(0, v) / 1000;
      setMs(v);
    } catch {}
  };
  const toggle = () => {
    if (playing) player.pause();
    else player.play();
    setPlaying(!playing);
  };

  // skeleton of the moment (trace time = video time − offset)
  const tt = ms - off;
  const fi = tr.t.length ? frameAt(tr.t, tt) : -1;
  const near = fi >= 0 && Math.abs(tr.t[fi] - tt) < 400;
  const rep = data.reps.find((r) => tt >= r.at && tt <= r.at + r.outMs + r.backMs);
  const badRep = !!rep && (rep.issues.length > 0 || !rep.full);
  const color = badRep || (near && tr.b[fi] === 1) ? RED : c.accent;
  const P = (j: number) => {
    if (!near) return null;
    const x = tr.xy[(fi * N + j) * 2];
    const y = tr.xy[(fi * N + j) * 2 + 1];
    if (x < 0 && y < 0) return null;
    const [X, Y] = toVideo(x, y, tr, meta, tr.r[fi] ?? 0);
    return { x: X * boxW, y: Y * boxH };
  };

  // the angle graph: COLS columns over the whole video, coloured by rep
  const graph = useMemo(() => {
    const out: { h: number; col: 'in' | 'bad' | 'out' | 'none' }[] = [];
    const span = Math.max(1, data.hi - data.lo);
    for (let i = 0; i < COLS; i++) {
      const a = ((i + 0.5) / COLS) * durMs - off;
      const f = tr.t.length ? frameAt(tr.t, a) : -1;
      const v = f >= 0 && Math.abs(tr.t[f] - a) < 400 ? tr.a[f] : null;
      const r = data.reps.find((x) => a >= x.at && a <= x.at + x.outMs + x.backMs);
      out.push({
        h: v == null ? 0 : Math.max(0.04, Math.min(1, (v - data.lo) / span)),
        col: v == null ? 'none' : r ? (r.issues.length || !r.full ? 'bad' : 'in') : 'out',
      });
    }
    return out;
  }, [data, tr, durMs, off]);
  const graphW = Math.min(win.width - 32, 520);

  const share = () => {
    Alert.alert('📤 שיתוף הסרטון', 'איך לשתף?', [
      { text: 'ביטול', style: 'cancel' },
      { text: 'רק וידאו', onPress: () => Sharing.shareAsync(uri, { mimeType: 'video/mp4', dialogTitle: title }).catch(() => {}) },
      { text: 'עם השלד והגרף', onPress: burnIn },
    ]);
  };
  const burnIn = async () => {
    const dst = (FileSystem.cacheDirectory ?? '') + `coach_share_${id}.mp4`;
    setExp(0);
    try {
      await FileSystem.deleteAsync(dst, { idempotent: true }).catch(() => {});
      const ok = await exportVideo(uri, dst, exportOverlay(title, c.accent, data, meta), (p) => setExp(p));
      setExp(null);
      if (ok) await Sharing.shareAsync(dst, { mimeType: 'video/mp4', dialogTitle: title });
    } catch (e) {
      setExp(null);
      Alert.alert('שיתוף', 'לא הצלחתי להכין את הסרטון עם השלד. אפשר לשתף "רק וידאו".');
    }
  };
  const del = () =>
    Alert.alert('מחיקה', 'למחוק את הסרטון של הסט? (הסיכום והציון נשארים)', [
      { text: 'ביטול', style: 'cancel' },
      {
        text: '🗑 מחק',
        style: 'destructive',
        onPress: async () => {
          player.pause();
          await deleteVideo(id);
          onDeleted?.();
          onClose();
        },
      },
    ]);

  return (
    <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: frame.bottomSpace, alignItems: 'center' }}>
      <View style={[s.box, { width: boxW, height: boxH }]}>
        <VideoView player={player} style={{ width: boxW, height: boxH }} contentFit="fill" nativeControls={false} />
        <View style={[s.over, { width: boxW, height: boxH }]} pointerEvents="none">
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
                  top: (p.y + q.y) / 2 - 2.5,
                  width: len,
                  height: 5,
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
            const r = j === 0 ? 11 : 5;
            return <View key={'j' + j} style={{ position: 'absolute', left: phys(p.x - r, r * 2, boxW), top: p.y - r, width: r * 2, height: r * 2, borderRadius: r, backgroundColor: j === 0 ? 'transparent' : '#FFFFFF', borderWidth: 2, borderColor: color }} />;
          })}
          {rep ? (
            <Text style={[s.repTag, badRep && { backgroundColor: RED }]}>
              {data.hold ? '' : data.names?.[rep.n] ? `${data.names[rep.n]}${rep.issues.length ? ' ⚠️' : ''}` : `חזרה ${rep.n}${rep.full ? '' : ' (חלקית)'}${rep.issues.length ? ' ⚠️' : ''}`}
            </Text>
          ) : null}
          <Text style={s.timeTag}>
            {(ms / 1000).toFixed(1)} / {(durMs / 1000).toFixed(1)} שנ' · ×{speed}
          </Text>
        </View>
      </View>

      <Text style={[styles.hintText, { marginTop: 10, alignSelf: 'stretch' }]}>📈 זווית לאורך הסט – לחיצה על הגרף קופצת לרגע הזה. אדום = חזרה חלקית או עם הערה.</Text>
      <TouchableOpacity
        activeOpacity={0.8}
        style={[s.graph, { width: graphW }]}
        onPress={(e) => seek((e.nativeEvent.locationX / graphW) * durMs)}
      >
        {graph.map((g, i) => (
          <View
            key={i}
            style={{
              flex: 1,
              height: `${Math.round(g.h * 100)}%`,
              backgroundColor: g.col === 'bad' ? RED : g.col === 'in' ? c.accent : c.subtle2,
              opacity: g.col === 'out' ? 0.6 : 1,
            }}
          />
        ))}
        <View style={[s.cursor, { left: phys((Math.min(ms, durMs) / durMs) * graphW, 2, graphW) }]} />
      </TouchableOpacity>

      {data.reps.length && !data.hold ? (
        <View style={s.chips}>
          {data.reps.map((r) => (
            <TouchableOpacity
              key={r.n}
              style={[styles.chip, rep?.n === r.n && styles.chipActive, (r.issues.length > 0 || !r.full) && rep?.n !== r.n && s.badChip]}
              onPress={() => seek(r.at + off - 150)}
            >
              <Text style={[styles.chipText, rep?.n === r.n && styles.chipTextActive]}>{r.n}</Text>
            </TouchableOpacity>
          ))}
        </View>
      ) : null}

      <View style={[styles.row, { marginTop: 12, alignSelf: 'stretch' }]}>
        <TouchableOpacity style={[styles.grayBtn, styles.flex1]} onPress={toggle}>
          <Text style={[styles.grayBtnText, styles.centerText]}>{playing ? '⏸ עצור' : '▶️ נגן'}</Text>
        </TouchableOpacity>
        {SPEEDS.map((v) => (
          <TouchableOpacity key={v} style={[styles.segment, speed === v && styles.segmentOn]} onPress={() => setSpeed(v)}>
            <Text style={[styles.segmentText, speed === v && styles.segmentTextOn]}>{v === 1 ? 'רגיל' : v === 0.5 ? '½' : '¼'}</Text>
          </TouchableOpacity>
        ))}
      </View>

      {exp != null ? (
        <View style={[styles.card, { marginTop: 12, alignSelf: 'stretch' }]}>
          <Text style={styles.subTitle}>⏳ מכין סרטון עם השלד והגרף… {Math.round(exp * 100)}%</Text>
          <View style={s.progress}>
            <View style={[s.progressFill, { width: `${Math.round(exp * 100)}%`, backgroundColor: c.accent }]} />
          </View>
          <Text style={styles.hintText}>בערך דקה לכל דקה של סרטון. אפשר להמשיך לחכות כאן.</Text>
          <TouchableOpacity style={[styles.grayBtn, { marginTop: 8 }]} onPress={cancelExport}>
            <Text style={[styles.grayBtnText, styles.centerText]}>✕ בטל</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <View style={[styles.row, { marginTop: 10, alignSelf: 'stretch' }]}>
          <TouchableOpacity style={[styles.grayBtn, styles.flex1]} onPress={share}>
            <Text style={[styles.grayBtnText, styles.centerText]}>📤 שתף</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.grayBtn, styles.flex1]} onPress={del}>
            <Text style={[styles.grayBtnText, styles.centerText]}>🗑 מחק</Text>
          </TouchableOpacity>
        </View>
      )}
      <Text style={[styles.hintText, { marginTop: 10, alignSelf: 'stretch' }]}>
        הסרטון שמור רק בטלפון (בלי קול). נשמרים 10 הסרטונים האחרונים – סרטון חדש מוחק את הישן ביותר.
      </Text>
    </ScrollView>
  );
}

const makeStyles = (c: Palette) => ({
  root: { flex: 1, backgroundColor: c.bg },
  header: { flexDirection: 'row' as const, alignItems: 'center' as const, paddingHorizontal: 18, paddingTop: 16, paddingBottom: 4 },
  title: { flex: 1, fontSize: 20, fontWeight: '800' as const, color: c.text },
  close: { fontSize: 22, color: c.muted, paddingHorizontal: 4 },
  center: { flex: 1, alignItems: 'center' as const, justifyContent: 'center' as const, gap: 10, padding: 24 },
  muted: { color: c.muted, fontSize: 15, textAlign: 'center' as const },
  box: { backgroundColor: '#000000', borderRadius: 14, overflow: 'hidden' as const },
  over: { position: 'absolute' as const, left: 0, top: 0 },
  repTag: { position: 'absolute' as const, top: 8, right: 8, color: '#FFFFFF', fontSize: 14, fontWeight: '800' as const, backgroundColor: 'rgba(0,0,0,0.6)', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8, overflow: 'hidden' as const },
  timeTag: { position: 'absolute' as const, bottom: 6, left: 8, color: 'rgba(255,255,255,0.85)', fontSize: 12, backgroundColor: 'rgba(0,0,0,0.45)', paddingHorizontal: 6, borderRadius: 6, overflow: 'hidden' as const },
  graph: { height: 84, flexDirection: (I18nManager.isRTL ? 'row-reverse' : 'row') as 'row' | 'row-reverse', alignItems: 'flex-end' as const, gap: 1, marginTop: 6, backgroundColor: c.card, borderRadius: 10, overflow: 'hidden' as const, paddingTop: 6 },
  cursor: { position: 'absolute' as const, top: 0, bottom: 0, width: 2, backgroundColor: c.text },
  chips: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: 6, marginTop: 10, alignSelf: 'stretch' as const },
  badChip: { borderColor: RED, borderWidth: 1.5 },
  progress: { height: 10, borderRadius: 5, backgroundColor: c.subtle2, overflow: 'hidden' as const, marginVertical: 8 },
  progressFill: { height: 10 },
});
