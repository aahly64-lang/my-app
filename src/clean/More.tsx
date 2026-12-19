// 🧹 1.60.0: 📲 apps (size, last used, uninstall) and ✂️ trimming a video.
import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, AppState, FlatList, Image, ScrollView, Text, TouchableOpacity, View, useWindowDimensions } from 'react-native';
import { VideoView, useVideoPlayer } from 'expo-video';
import { PaneModal as Modal } from '../perf';
import { CleanApp, CleanFile, CleanMedia, GeoAlarm } from '../../modules/geo-alarm';
import { Palette, useThemedStyles } from '../theme';
import { useNavBarPad, useScreenFrame } from '../ui';
import { sizeText } from './phone';
import * as AC from './aiClean';

const DAY = 86_400_000;
const sec = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

function Frame({ title, onClose, children, footer }: { title: string; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode }) {
  const styles = useThemedStyles(makeStyles);
  const frame = useScreenFrame();
  const navPad = useNavBarPad();
  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <View style={[styles.root, frame.root]}>
        <View style={styles.header}>
          <TouchableOpacity onPress={onClose} hitSlop={12}>
            <Text style={styles.hBtn}>✕</Text>
          </TouchableOpacity>
          <Text style={styles.hTitle} numberOfLines={1}>
            {title}
          </Text>
        </View>
        <View style={{ flex: 1 }}>{children}</View>
        {footer ? <View style={[styles.footer, { paddingBottom: 12 + navPad }]}>{footer}</View> : null}
      </View>
    </Modal>
  );
}

// ---------------------------------------------------------------- 📲 apps (18 + 19)

export function AppsScreen({ onClose }: { onClose: () => void }) {
  const styles = useThemedStyles(makeStyles);
  const [apps, setApps] = useState<CleanApp[] | null>(null);
  const [access, setAccess] = useState(() => GeoAlarm.hasUsageAccess());
  const [filter, setFilter] = useState<'size' | 'unused'>('size');
  const load = () => GeoAlarm.cleanApps().then(setApps);
  useEffect(() => {
    load();
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') {
        setAccess(GeoAlarm.hasUsageAccess());
        load(); // after an uninstall or after turning on usage access
      }
    });
    return () => sub.remove();
  }, []);
  const now = Date.now();
  const unusedDays = (a: CleanApp) => (a.u ? Math.floor((now - a.u) / DAY) : a.t ? Math.floor((now - a.t) / DAY) : 0);
  const list = useMemo(() => {
    if (!apps) return [];
    if (filter === 'unused') return apps.filter((a) => access && unusedDays(a) >= 60).sort((a, b) => unusedDays(b) - unusedDays(a));
    return [...apps].sort((a, b) => b.s - a.s || a.n.localeCompare(b.n));
  }, [apps, filter, access]);
  const uninstall = (a: CleanApp) =>
    Alert.alert(`להסיר את ${a.n}?`, 'אנדרואיד ישאל שוב לאישור.', [
      { text: 'ביטול', style: 'cancel' },
      { text: 'הסר', style: 'destructive', onPress: () => GeoAlarm.uninstallApp(a.p) },
    ]);
  return (
    <Frame title="📲 אפליקציות" onClose={onClose}>
      {!access ? (
        <TouchableOpacity style={styles.warn} onPress={() => GeoAlarm.openUsageAccess()}>
          <Text style={styles.warnText}>
            ⚠️ כדי לראות כמה מקום כל אפליקציה תופסת ומתי פתחת אותה, צריך להדליק פעם אחת "גישה לנתוני שימוש" ל"יומן ושולחן עבודה". לחץ כאן, בחר את
            האפליקציה, הדלק וחזור.
          </Text>
        </TouchableOpacity>
      ) : null}
      <View style={styles.chipsWrap}>
        {(
          [
            ['size', '📦 לפי גודל'],
            ['unused', `😴 לא נפתחו 60 יום${apps && access ? ` (${apps.filter((a) => unusedDays(a) >= 60).length})` : ''}`],
          ] as ['size' | 'unused', string][]
        ).map(([k, l]) => (
          <TouchableOpacity key={k} style={[styles.chip, filter === k && styles.chipOn]} onPress={() => setFilter(k)}>
            <Text style={[styles.chipText, filter === k && styles.chipTextOn]}>{l}</Text>
          </TouchableOpacity>
        ))}
      </View>
      <Text style={styles.hint}>לחיצה על אפליקציה מסירה אותה (אנדרואיד שואל לאישור).</Text>
      {!apps ? (
        <ActivityIndicator style={{ marginTop: 30 }} />
      ) : (
        <FlatList
          data={list}
          keyExtractor={(a) => a.p}
          contentContainerStyle={styles.content}
          initialNumToRender={15}
          ListEmptyComponent={<Text style={styles.empty}>{filter === 'unused' && !access ? 'צריך קודם "גישה לנתוני שימוש" (למעלה).' : '✨ אין'}</Text>}
          renderItem={({ item: a }) => (
            <TouchableOpacity style={styles.row} onPress={() => uninstall(a)}>
              {a.ic ? <Image source={{ uri: a.ic }} style={styles.icon} /> : <View style={[styles.icon, styles.iconEmpty]} />}
              <View style={{ flex: 1 }}>
                <Text style={styles.name} numberOfLines={1}>
                  {a.n}
                </Text>
                <Text style={styles.sub}>
                  {a.s ? sizeText(a.s) : access ? '' : 'גודל לא ידוע'}
                  {access && a.u ? ` · נפתחה לפני ${unusedDays(a)} ימים` : access ? ' · לא נפתחה מאז שהותקנה' : ''}
                </Text>
              </View>
              <Text style={styles.danger}>🗑</Text>
            </TouchableOpacity>
          )}
        />
      )}
    </Frame>
  );
}

// ---------------------------------------------------------------- ✂️ trim / 🗜️ shrink one video (9 + 10)

export function TrimScreen({ video, onClose, onDone }: { video: CleanMedia; onClose: () => void; onDone: (savedBytes: number) => void }) {
  const styles = useThemedStyles(makeStyles);
  const { width, height } = useWindowDimensions();
  const player = useVideoPlayer(video.u, (p) => {
    p.loop = true;
    p.play();
  });
  const dur = video.d ?? 0;
  const [start, setStart] = useState(0);
  const [end, setEnd] = useState(dur);
  const [busy, setBusy] = useState<string | null>(null);
  const here = () => Math.round((player.currentTime ?? 0) * 1000);

  const run = async (shrink: boolean, trim: boolean) => {
    player.pause();
    if (!(await GeoAlarm.cleanRequestWrite([video.u]))) return;
    setBusy(trim ? '✂️ חותך… (יכול לקחת דקה)' : '🗜️ מכווץ… (סרטון ארוך יכול לקחת כמה דקות)');
    const saved = await GeoAlarm.cleanVideo(video.u, trim ? start : 0, trim ? end : 0, shrink);
    setBusy(null);
    if (saved < 0) {
      Alert.alert('🎬 סרטון', 'לא הצלחתי. הסרטון המקורי לא השתנה.');
      return;
    }
    Alert.alert('🎬 סרטון', saved > 0 ? `✓ נשמר. פינית ${sizeText(saved)}.` : '✓ נשמר (הקובץ לא קטן יותר).');
    onDone(Math.max(0, saved));
    onClose();
  };

  return (
    <Frame
      title="🎬 חיתוך וכיווץ"
      onClose={onClose}
      footer={
        busy ? (
          <View style={styles.busyRow}>
            <ActivityIndicator />
            <Text style={styles.sub}>{busy}</Text>
          </View>
        ) : (
          <>
            <TouchableOpacity style={[styles.bigBtn, !(end > start + 500 && (start > 0 || end < dur - 300)) && styles.off]} disabled={!(end > start + 500)} onPress={() => run(false, true)}>
              <Text style={styles.bigBtnText}>✂️ שמור רק {sec(start)}–{sec(end)}</Text>
            </TouchableOpacity>
            <View style={styles.rowBtns}>
              <TouchableOpacity style={styles.btn} onPress={() => run(true, false)}>
                <Text style={styles.btnText}>🗜️ כווץ ל-720p</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.btn} onPress={() => GeoAlarm.openDocument(video.u, 'video/*')}>
                <Text style={styles.btnText}>▶ פתח בנגן</Text>
              </TouchableOpacity>
            </View>
          </>
        )
      }
    >
      <VideoView player={player} style={{ width, height: height * 0.42 }} contentFit="contain" nativeControls />
      <Text style={styles.hint}>
        נגן עד הרגע הרצוי ולחץ "⏮ התחלה כאן" / "⏭ סוף כאן". אנדרואיד ישאל פעם אחת אם מותר לשנות את הסרטון. {video.s ? `גודל: ${sizeText(video.s)}.` : ''}
      </Text>
      <View style={styles.rowBtns}>
        <TouchableOpacity style={styles.btn} onPress={() => setStart(Math.min(here(), end - 500))}>
          <Text style={styles.btnText}>⏮ התחלה כאן ({sec(start)})</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.btn} onPress={() => setEnd(Math.max(here(), start + 500))}>
          <Text style={styles.btnText}>⏭ סוף כאן ({sec(end)})</Text>
        </TouchableOpacity>
      </View>
      <TouchableOpacity style={styles.linkBtn} onPress={() => (setStart(0), setEnd(dur))}>
        <Text style={styles.link}>↩ כל הסרטון</Text>
      </TouchableOpacity>
    </Frame>
  );
}

// ---------------------------------------------------------------- 🗑 1.61.0: the app's own trash (30 days)

export function TrashScreen({ onClose, onChanged }: { onClose: () => void; onChanged: () => void }) {
  const styles = useThemedStyles(makeStyles);
  const [list, setList] = useState<AC.TrashEntry[] | null>(null);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const load = () => AC.loadTrash().then((l) => setList([...l].sort((a, b) => b.t - a.t)));
  useEffect(() => {
    load();
  }, []);
  const chosen = (list ?? []).filter((e) => sel.has(e.id));
  const size = chosen.reduce((n, e) => n + e.s, 0);
  const restore = async () => {
    setBusy(true);
    const n = await AC.restoreTrash(chosen.map((e) => e.id));
    setBusy(false);
    setSel(new Set());
    await load();
    onChanged();
    Alert.alert('↩ שוחזרו', `${n} קבצים חזרו למקום שלהם.`);
  };
  const del = () =>
    Alert.alert('🗑 למחוק לצמיתות?', `${chosen.length} קבצים (${sizeText(size)}). אי אפשר להחזיר אותם.`, [
      { text: 'ביטול', style: 'cancel' },
      {
        text: 'מחק',
        style: 'destructive',
        onPress: async () => {
          setBusy(true);
          await AC.purgeTrash(chosen.map((e) => e.id));
          setBusy(false);
          setSel(new Set());
          await load();
          onChanged();
        },
      },
    ]);
  const daysLeft = (t: number) => Math.max(0, AC.TRASH_DAYS - Math.floor((Date.now() - t) / DAY));
  return (
    <Frame
      title="🗑 הסל של האפליקציה"
      onClose={onClose}
      footer={
        list?.length ? (
          <>
            <View style={styles.rowBtns0}>
              <TouchableOpacity style={styles.btn} onPress={() => setSel(sel.size === list.length ? new Set() : new Set(list.map((e) => e.id)))}>
                <Text style={styles.btnText}>{sel.size === list.length ? '☐ נקה בחירה' : '☑ בחר הכול'}</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.btn, (!chosen.length || busy) && styles.off]} disabled={!chosen.length || busy} onPress={restore}>
                <Text style={styles.btnText}>↩ שחזר ({chosen.length})</Text>
              </TouchableOpacity>
            </View>
            <TouchableOpacity style={[styles.dangerBtn, (!chosen.length || busy) && styles.off]} disabled={!chosen.length || busy} onPress={del}>
              {busy ? <ActivityIndicator /> : <Text style={styles.dangerBtnText}>🗑 מחק לצמיתות ({chosen.length} · {sizeText(size)})</Text>}
            </TouchableOpacity>
          </>
        ) : undefined
      }
    >
      <Text style={styles.hint}>
        מה ש-Claude, ChatGPT או כלל קבוע ניקו. כל קובץ נשמר כאן {AC.TRASH_DAYS} יום ואז נמחק לבד. לחיצה מסמנת.
      </Text>
      {list === null ? (
        <ActivityIndicator style={{ marginTop: 30 }} />
      ) : !list.length ? (
        <Text style={styles.empty}>✨ הסל ריק</Text>
      ) : (
        <FlatList
          data={list}
          keyExtractor={(e) => e.id}
          contentContainerStyle={styles.content}
          renderItem={({ item: e }) => {
            const on = sel.has(e.id);
            return (
              <TouchableOpacity
                style={[styles.row, on && styles.btnOn]}
                onPress={() =>
                  setSel((s0) => {
                    const x = new Set(s0);
                    if (x.has(e.id)) x.delete(e.id);
                    else x.add(e.id);
                    return x;
                  })
                }
              >
                <Text style={styles.btnText}>{on ? '☑' : '☐'}</Text>
                <View style={{ flex: 1 }}>
                  <Text style={styles.name} numberOfLines={1}>
                    {e.n}
                  </Text>
                  <Text style={styles.sub} numberOfLines={1}>
                    {sizeText(e.s)} · {e.by} · עוד {daysLeft(e.t)} ימים · {e.from.replace('/storage/emulated/0/', '')}
                  </Text>
                </View>
              </TouchableOpacity>
            );
          }}
        />
      )}
    </Frame>
  );
}

// ---------------------------------------------------------------- 👀 1.60.1: look at a file without leaving the app

const fileUri = (path: string) => 'file://' + path.split('/').map(encodeURIComponent).join('/');

function FilePlayer({ uri, height }: { uri: string; height: number }) {
  const { width } = useWindowDimensions();
  const player = useVideoPlayer(uri, (p) => p.play());
  return <VideoView player={player} style={{ width, height }} contentFit="contain" nativeControls />;
}

/**
 * The file (video / photo / voice / audio) opens here, over the list – Android never leaves the cleaning
 * screen (an outside player could make the phone close the app in the background). ‹ › go through the list.
 */
export function FileViewer({
  list,
  start,
  selected,
  onToggle,
  onDelete,
  onClose,
}: {
  list: CleanFile[];
  start: number;
  selected: Set<string>;
  onToggle: (path: string) => void;
  /** deletes for good; resolves true when deleted */
  onDelete: (f: CleanFile) => Promise<boolean>;
  onClose: () => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const { width, height } = useWindowDimensions();
  const [i, setI] = useState(start);
  const f = list[Math.min(i, list.length - 1)];
  useEffect(() => {
    if (!list.length) onClose();
  }, [list.length]);
  if (!f) return null;
  const on = selected.has(f.f);
  const media = f.k === 'video' || f.k === 'voice' || f.k === 'audio';
  const del = () =>
    Alert.alert('🗑 למחוק לצמיתות?', `${f.n}\n${sizeText(f.s)} – קבצים מחוץ לגלריה נמחקים לגמרי.`, [
      { text: 'ביטול', style: 'cancel' },
      {
        text: 'מחק',
        style: 'destructive',
        onPress: async () => {
          if (await onDelete(f)) setI((x) => Math.min(x, list.length - 2));
        },
      },
    ]);
  return (
    <Frame
      title={`${i + 1} / ${list.length} · ${f.n}`}
      onClose={onClose}
      footer={
        <>
          <View style={styles.rowBtns0}>
            <TouchableOpacity style={[styles.btn, i <= 0 && styles.off]} disabled={i <= 0} onPress={() => setI(i - 1)}>
              <Text style={styles.btnText}>› הקודם</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.btn, on && styles.btnOn]} onPress={() => onToggle(f.f)}>
              <Text style={styles.btnText}>{on ? '☑ מסומן' : '☐ סמן'}</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.btn, i >= list.length - 1 && styles.off]} disabled={i >= list.length - 1} onPress={() => setI(i + 1)}>
              <Text style={styles.btnText}>הבא ‹</Text>
            </TouchableOpacity>
          </View>
          <TouchableOpacity style={styles.dangerBtn} onPress={del}>
            <Text style={styles.dangerBtnText}>🗑 מחק את הקובץ הזה ({sizeText(f.s)})</Text>
          </TouchableOpacity>
        </>
      }
    >
      <View style={styles.viewerBox}>
        {media ? (
          <FilePlayer key={f.f} uri={fileUri(f.f)} height={f.k === 'video' ? height * 0.5 : 120} />
        ) : (
          <Image key={f.f} source={{ uri: fileUri(f.f) }} style={{ width, height: height * 0.5 }} resizeMode="contain" />
        )}
      </View>
      <Text style={styles.hint}>{sizeText(f.s)} · {new Date(f.m).toLocaleDateString('he-IL')}</Text>
      <TouchableOpacity style={styles.linkBtn} onPress={() => GeoAlarm.cleanOpenFile(f.f)}>
        <Text style={styles.link}>↗ פתח באפליקציה אחרת</Text>
      </TouchableOpacity>
    </Frame>
  );
}

const makeStyles = (c: Palette) => ({
  rowBtns0: { flexDirection: 'row' as const, gap: 8 },
  btnOn: { borderColor: c.accent, borderWidth: 2 },
  viewerBox: { backgroundColor: c.dark ? c.bg : c.text, alignItems: 'center' as const, justifyContent: 'center' as const, minHeight: 120 },
  dangerBtn: { backgroundColor: c.danger, minHeight: 48, borderRadius: 14, alignItems: 'center' as const, justifyContent: 'center' as const },
  dangerBtnText: { color: c.dark ? c.text : c.card, fontSize: 15.5, fontWeight: '800' as const },
  root: { flex: 1, backgroundColor: c.bg },
  header: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 12,
    padding: 12,
    backgroundColor: c.card,
    borderBottomWidth: 0.5,
    borderBottomColor: c.border,
  },
  hBtn: { fontSize: 22, color: c.text, fontWeight: '800' as const },
  hTitle: { flex: 1, fontSize: 16, fontWeight: '800' as const, color: c.text },
  footer: { padding: 12, gap: 8, backgroundColor: c.card, borderTopWidth: 0.5, borderTopColor: c.border },
  hint: { fontSize: 13, color: c.muted, paddingHorizontal: 14, paddingTop: 10, lineHeight: 19 },
  empty: { fontSize: 15, color: c.muted, textAlign: 'center' as const, marginTop: 30 },
  content: { padding: 12, paddingBottom: 30 },
  warn: { backgroundColor: c.warnBg, borderRadius: 12, padding: 10, margin: 12 },
  warnText: { color: c.warnText, fontSize: 13.5, lineHeight: 19 },
  chips: { flexGrow: 0, marginTop: 8 },
  chipsIn: { paddingHorizontal: 12, gap: 8 },
  chipsWrap: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: 8, paddingHorizontal: 12, marginTop: 8 },
  chip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 16, backgroundColor: c.subtle, borderWidth: 1, borderColor: c.border },
  chipOn: { backgroundColor: c.accent, borderColor: c.accent },
  chipText: { fontSize: 13.5, color: c.text, fontWeight: '600' as const },
  chipTextOn: { color: c.onAccent },
  row: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 10,
    padding: 10,
    borderRadius: 12,
    backgroundColor: c.card,
    borderWidth: 1,
    borderColor: c.cardEdge,
    marginBottom: 6,
  },
  icon: { width: 40, height: 40, borderRadius: 10 },
  iconEmpty: { backgroundColor: c.subtle2 },
  name: { fontSize: 15, fontWeight: '700' as const, color: c.text },
  sub: { fontSize: 12.5, color: c.muted, marginTop: 2 },
  danger: { fontSize: 18, color: c.danger },
  rowBtns: { flexDirection: 'row' as const, gap: 8, paddingHorizontal: 12, marginTop: 10 },
  btn: {
    flex: 1,
    minHeight: 44,
    paddingHorizontal: 8,
    borderRadius: 12,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    backgroundColor: c.bg,
    borderWidth: 1,
    borderColor: c.border,
  },
  btnText: { fontSize: 13.5, fontWeight: '700' as const, color: c.text, textAlign: 'center' as const },
  bigBtn: { backgroundColor: c.accent, minHeight: 48, borderRadius: 14, alignItems: 'center' as const, justifyContent: 'center' as const },
  bigBtnText: { color: c.onAccent, fontSize: 16, fontWeight: '800' as const },
  off: { opacity: 0.45 },
  busyRow: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 10, padding: 6 },
  linkBtn: { alignSelf: 'center' as const, padding: 8 },
  link: { color: c.link, fontSize: 14, fontWeight: '700' as const },
});
