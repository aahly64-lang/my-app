// 🧹 ניקוי (1.56.0): the "🧹 ניקוי" side of the Documents tab – cleaning the phone (gallery, Downloads /
// WhatsApp files) and the Gmail inbox. Everything is analysed on the phone; photos/videos go to the phone's
// trash (Android asks once per batch), files outside the gallery are deleted for good (after a confirm),
// mails go to Gmail's trash.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  AppState,
  FlatList,
  Image,
  Linking,
  PanResponder,
  ScrollView,
  Text,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import { PaneModal as Modal } from '../perf';
import { CleanFile, CleanMedia, GeoAlarm } from '../../modules/geo-alarm';
import { Palette, useThemedStyles } from '../theme';
import { useNavBarPad, useScreenFrame } from '../ui';
import * as P from './phone';
import * as G from './gmail';
import * as D from './drive';
import * as S from './stats';
import { aiCleanAdvice } from '../aiTools';
import { PopupShell } from '../ui';
import { AppsScreen, FileViewer, TrashScreen, TrimScreen } from './More';
import * as AC from './aiClean';
import { syncAiLink } from '../aiLink';
import { readJson, writeJson } from '../storage';

type Styles = ReturnType<typeof useCleanStyles>;
const useCleanStyles = () => useThemedStyles(makeStyles);

const BIG_VIDEO = 30 * 1024 * 1024;
const API_PAGE = {
  gmail: 'https://console.cloud.google.com/apis/library/gmail.googleapis.com?project=fine-iterator-515618-b2',
  drive: 'https://console.cloud.google.com/apis/library/drive.googleapis.com?project=fine-iterator-515618-b2',
};
const dateText = (t: number) => {
  if (!t) return '';
  const d = new Date(t);
  return `${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()}`;
};
const durText = (ms?: number) => {
  if (!ms) return '';
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
const errText = (e: any) => String(e?.message ?? e ?? 'שגיאה');

// ---------------------------------------------------------------- thumbnails (4 at a time, cached)

const thumbs = new Map<string, string | null>();
let running = 0;
const waiting: (() => void)[] = [];
async function getThumb(uri: string): Promise<string | null> {
  if (thumbs.has(uri)) return thumbs.get(uri)!;
  if (running >= 4) await new Promise<void>((r) => waiting.push(r));
  running++;
  try {
    const t = await GeoAlarm.cleanThumb(uri, 256);
    thumbs.set(uri, t);
    return t;
  } finally {
    running--;
    waiting.shift()?.();
  }
}

// thumbnails of files outside the gallery (by path)
const fileThumbs = new Map<string, string | null>();
function FileThumb({ f, size, styles, onOpen }: { f: CleanFile; size: number; styles: Styles; onOpen?: () => void }) {
  const media = f.k === 'image' || f.k === 'video';
  const [src, setSrc] = useState<string | null>(fileThumbs.get(f.f) ?? null);
  useEffect(() => {
    if (!media) return;
    let alive = true;
    if (fileThumbs.has(f.f)) setSrc(fileThumbs.get(f.f) ?? null);
    else
      GeoAlarm.cleanFileThumb(f.f, 160).then((t) => {
        fileThumbs.set(f.f, t);
        if (alive) setSrc(t);
      });
    return () => {
      alive = false;
    };
  }, [f.f]);
  const box = { width: size, height: size, borderRadius: 8 };
  return (
    <TouchableOpacity
      hitSlop={6}
      onPress={async () => {
        // 1.60.1: photos, videos and voice open inside the app (the outside player made the app lose its place)
        if (onOpen && (media || f.k === 'voice' || f.k === 'audio')) return onOpen();
        if (!(await GeoAlarm.cleanOpenFile(f.f))) Alert.alert('פתיחה', 'לא מצאתי אפליקציה שפותחת את הקובץ הזה.');
      }}
    >
      {src ? <Image source={{ uri: src }} style={box} /> : <View style={[box, styles.thumbEmpty, styles.center]}><Text style={styles.fileIcon}>{KIND[f.k].split(' ')[0]}</Text></View>}
      {f.k === 'video' || f.k === 'voice' || f.k === 'audio' ? <Text style={styles.playBadge}>▶</Text> : null}
    </TouchableOpacity>
  );
}

function Thumb({ uri, size, styles }: { uri: string; size: number; styles: Styles }) {
  const [src, setSrc] = useState<string | null>(thumbs.get(uri) ?? null);
  useEffect(() => {
    let alive = true;
    if (!thumbs.has(uri)) getThumb(uri).then((t) => alive && setSrc(t));
    else setSrc(thumbs.get(uri) ?? null);
    return () => {
      alive = false;
    };
  }, [uri]);
  const box = { width: size, height: size, borderRadius: 8 };
  return src ? <Image source={{ uri: src }} style={box} /> : <View style={[box, styles.thumbEmpty]} />;
}

// ---------------------------------------------------------------- full-screen frame

function Screen({
  title,
  onClose,
  children,
  footer,
  styles,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  footer?: React.ReactNode;
  styles: Styles;
}) {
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

// ---------------------------------------------------------------- one category of photos / videos

interface Cat {
  key: string;
  title: string;
  hint: string;
  groups?: CleanMedia[][];
  items?: CleanMedia[];
  /** selected when the screen opens */
  pre: (all: CleanMedia[][]) => string[];
  best?: (g: CleanMedia[]) => string;
  bestLabel?: string;
  groupLabel?: (g: CleanMedia[]) => string;
  /** an extra button besides delete (1.60.0): e.g. compress the chosen videos, move receipts to documents */
  action?: { label: string; run: (chosen: CleanMedia[]) => Promise<string[] | void> };
}

function MediaScreen({
  cat,
  onClose,
  onDeleted,
  onKeep,
}: {
  cat: Cat;
  onClose: () => void;
  onDeleted: (uris: string[]) => void;
  onKeep: (uris: string[]) => void;
}) {
  const styles = useCleanStyles();
  const { width } = useWindowDimensions();
  const cols = 3;
  const cell = Math.floor((width - 24 - (cols - 1) * 8) / cols);
  const all = useMemo(() => cat.groups ?? (cat.items ?? []).map((x) => [x]), [cat]);
  const flat = useMemo(() => all.flat(), [all]);
  const [sel, setSel] = useState<Set<string>>(() => new Set(cat.pre(all)));
  const [shown, setShown] = useState(25);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<CleanMedia | null>(null);
  const [trim, setTrim] = useState<CleanMedia | null>(null);
  const [gone, setGone] = useState<Set<string>>(new Set());

  const toggle = (u: string) =>
    setSel((s) => {
      const n = new Set(s);
      if (n.has(u)) n.delete(u);
      else n.add(u);
      return n;
    });
  const chosen = flat.filter((x) => sel.has(x.u) && !gone.has(x.u));
  const size = P.sumSize(chosen);

  const runAction = async () => {
    if (!cat.action || !chosen.length || busy) return;
    setBusy(true);
    try {
      const removed = await cat.action.run(chosen);
      setSel(new Set());
      if (removed?.length) {
        setGone((g) => new Set([...g, ...removed]));
        onDeleted(removed);
      }
    } catch (e) {
      Alert.alert('לא הצליח', errText(e));
    } finally {
      setBusy(false);
    }
  };

  const del = async () => {
    if (!chosen.length || busy) return;
    setBusy(true);
    const done: string[] = [];
    try {
      for (let k = 0; k < chosen.length; k += 1000) {
        const part = chosen.slice(k, k + 1000).map((x) => x.u);
        if (!(await GeoAlarm.cleanTrashMedia(part))) break;
        done.push(...part);
      }
    } finally {
      setBusy(false);
    }
    if (!done.length) return; // the user said no in Android's window
    setSel(new Set());
    onDeleted(done);
    Alert.alert('🗑 נמחקו', `${done.length} פריטים (${P.sizeText(size)}).\nהם בסל של הטלפון 30 יום, אם תתחרט.`);
  };

  const cellView = (x: CleanMedia, best: boolean) => {
    const on = sel.has(x.u);
    return (
      <TouchableOpacity
        key={x.u}
        style={[styles.cell, { width: cell }, on && styles.cellOn]}
        onPress={() => toggle(x.u)}
        onLongPress={() => (x.d ? setTrim(x) : setPreview(x))}
        activeOpacity={0.8}
      >
        <Thumb uri={x.u} size={cell - 6} styles={styles} />
        <View style={styles.badgeRow}>
          <Text style={styles.cellSize}>{P.sizeText(x.s)}</Text>
          {x.d ? <Text style={styles.cellSize}>▶ {durText(x.d)}</Text> : null}
        </View>
        {best ? <Text style={styles.bestTag}>{cat.bestLabel ?? '⭐ הכי טובה'}</Text> : null}
        <View style={[styles.check, on && styles.checkOn]}>
          <Text style={styles.checkText}>{on ? '✓' : ''}</Text>
        </View>
      </TouchableOpacity>
    );
  };

  const footer = (
    <>
      <View style={styles.row}>
        <TouchableOpacity style={styles.btn} onPress={() => setSel(sel.size === flat.length ? new Set() : new Set(flat.map((x) => x.u)))}>
          <Text style={styles.btnText}>{sel.size === flat.length ? '☐ נקה בחירה' : '☑ בחר הכול'}</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.btn}
          onPress={() =>
            Alert.alert('✓ להשאיר הכול?', 'הפריטים כאן לא יוצעו שוב למחיקה.', [
              { text: 'ביטול', style: 'cancel' },
              {
                text: 'השאר',
                onPress: () => {
                  onKeep(flat.map((x) => x.u));
                  onClose();
                },
              },
            ])
          }
        >
          <Text style={styles.btnText}>✓ השאר הכול</Text>
        </TouchableOpacity>
      </View>
      {cat.action ? (
        <TouchableOpacity style={[styles.btn, (!chosen.length || busy) && styles.off]} disabled={!chosen.length || busy} onPress={runAction}>
          <Text style={styles.btnText}>{cat.action.label} ({chosen.length})</Text>
        </TouchableOpacity>
      ) : null}
      <TouchableOpacity style={[styles.dangerBtn, (!chosen.length || busy) && styles.off]} disabled={!chosen.length || busy} onPress={del}>
        {busy ? (
          <ActivityIndicator color={styles.dangerBtnText.color} />
        ) : (
          <Text style={styles.dangerBtnText}>🗑 מחק נבחרים ({chosen.length} · {P.sizeText(size)})</Text>
        )}
      </TouchableOpacity>
    </>
  );

  return (
    <Screen title={cat.title} onClose={onClose} footer={flat.length ? footer : undefined} styles={styles}>
      <Text style={styles.hint}>{cat.hint}</Text>
      {!flat.length ? (
        <Text style={styles.empty}>✨ אין כאן כלום יותר</Text>
      ) : cat.groups ? (
        <ScrollView contentContainerStyle={styles.content}>
          {all.slice(0, shown).map((g, gi) => {
            const best = cat.best?.(g);
            return (
              <View key={g[0].u + gi} style={styles.group}>
                <Text style={styles.groupHead}>
                  {g.length} · {dateText(g[0].t)} · {P.sizeText(P.sumSize(g))}
                  {cat.groupLabel ? ` · ${cat.groupLabel(g)}` : ''}
                </Text>
                <View style={styles.grid}>{g.map((x) => cellView(x, x.u === best))}</View>
              </View>
            );
          })}
          {all.length > shown ? (
            <TouchableOpacity style={styles.moreBtn} onPress={() => setShown(shown + 25)}>
              <Text style={styles.btnText}>הצג עוד ({all.length - shown} קבוצות)</Text>
            </TouchableOpacity>
          ) : null}
        </ScrollView>
      ) : (
        <FlatList
          data={flat}
          key={cols}
          numColumns={cols}
          keyExtractor={(x) => x.u}
          columnWrapperStyle={{ gap: 8 }}
          contentContainerStyle={[styles.content, { gap: 8 }]}
          renderItem={({ item }) => cellView(item, false)}
          initialNumToRender={18}
          windowSize={7}
        />
      )}
      {preview ? <Preview item={preview} onClose={() => setPreview(null)} styles={styles} /> : null}
      {trim ? (
        <TrimScreen
          video={trim}
          onClose={() => setTrim(null)}
          onDone={(saved) => {
            setTrim(null);
            if (saved > 0) S.addSaved(saved);
          }}
        />
      ) : null}
    </Screen>
  );
}

function Preview({ item, onClose, styles }: { item: CleanMedia; onClose: () => void; styles: Styles }) {
  const { width, height } = useWindowDimensions();
  const [src, setSrc] = useState<string | null>(item.d ? null : item.u);
  useEffect(() => {
    if (item.d) GeoAlarm.cleanThumb(item.u, 900).then(setSrc);
  }, [item.u]);
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <TouchableOpacity style={styles.previewBg} activeOpacity={1} onPress={onClose}>
        {src ? (
          <Image source={{ uri: src }} resizeMethod="resize" resizeMode="contain" style={{ width: width - 24, height: height * 0.7 }} />
        ) : (
          <ActivityIndicator />
        )}
        <Text style={styles.previewText}>
          {item.n} · {P.sizeText(item.s)} · {dateText(item.t)}
          {item.d ? ` · ▶ ${durText(item.d)}` : ''}
        </Text>
      </TouchableOpacity>
    </Modal>
  );
}

// ---------------------------------------------------------------- 👆 swipe through photos one by one

function SwipeScreen({
  list,
  title = '👆 אחת-אחת',
  onClose,
  onDeleted,
  onKeep,
}: {
  list: CleanMedia[];
  title?: string;
  onClose: () => void;
  onDeleted: (uris: string[]) => void;
  onKeep: (uris: string[]) => void;
}) {
  const styles = useCleanStyles();
  const { width, height } = useWindowDimensions();
  const [idx, setIdx] = useState(0);
  const [marks, setMarks] = useState<{ u: string; del: boolean; s: number }[]>([]);
  const [busy, setBusy] = useState(false);
  const pan = useRef(new Animated.Value(0)).current;
  const [stats, setStats] = useState<S.CleanStats | null>(null);
  useEffect(() => {
    S.loadStats().then(setStats);
  }, []);
  const doneBefore = stats ? S.swipedToday(stats) : 0;
  const counted = useRef(false);
  const countSwipes = () => {
    if (counted.current || !marks.length) return;
    counted.current = true;
    S.addSwiped(marks.length);
  };
  const cur = list[idx];
  const toDelete = marks.filter((m) => m.del);
  const delSize = P.sumSize(toDelete);

  const decide = useCallback(
    (del: boolean) => {
      const x = list[idx];
      if (!x) return;
      Animated.timing(pan, { toValue: del ? -width : width, duration: 160, useNativeDriver: true }).start(() => {
        pan.setValue(0);
        setMarks((m) => [...m, { u: x.u, del, s: x.s }]);
        setIdx((i) => i + 1);
      });
    },
    [idx, list, width]
  );
  const undo = () => {
    if (!marks.length) return;
    setMarks((m) => m.slice(0, -1));
    setIdx((i) => Math.max(0, i - 1));
  };

  const decideRef = useRef(decide);
  decideRef.current = decide;
  const responder = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dx) > 10 && Math.abs(g.dx) > Math.abs(g.dy),
      onPanResponderMove: (_, g) => pan.setValue(g.dx),
      onPanResponderRelease: (_, g) => {
        if (g.dx < -90) decideRef.current(true);
        else if (g.dx > 90) decideRef.current(false);
        else Animated.spring(pan, { toValue: 0, useNativeDriver: true }).start();
      },
      onPanResponderTerminate: () => Animated.spring(pan, { toValue: 0, useNativeDriver: true }).start(),
    })
  ).current;

  const finish = async () => {
    countSwipes();
    const keeps = marks.filter((m) => !m.del).map((m) => m.u);
    if (keeps.length) onKeep(keeps);
    if (!toDelete.length) return onClose();
    setBusy(true);
    let ok = false;
    try {
      ok = await GeoAlarm.cleanTrashMedia(toDelete.map((m) => m.u));
    } finally {
      setBusy(false);
    }
    if (!ok) return; // the user said no in Android's window – stay here
    onDeleted(toDelete.map((m) => m.u));
    Alert.alert('🗑 נמחקו', `${toDelete.length} תמונות (${P.sizeText(delSize)}).\nהן בסל של הטלפון 30 יום.`);
    onClose();
  };
  const close = () => {
    countSwipes();
    if (!toDelete.length) {
      const keeps = marks.filter((m) => !m.del).map((m) => m.u);
      if (keeps.length) onKeep(keeps);
      return onClose();
    }
    Alert.alert('לצאת?', `סימנת ${toDelete.length} למחיקה.`, [
      { text: 'ביטול', style: 'cancel' },
      { text: 'צא בלי למחוק', style: 'destructive', onPress: onClose },
      { text: '🗑 מחק וצא', onPress: finish },
    ]);
  };

  const rotate = pan.interpolate({ inputRange: [-width, 0, width], outputRange: ['-12deg', '0deg', '12deg'] });
  const delOpacity = pan.interpolate({ inputRange: [-120, -20, 0], outputRange: [1, 0, 0], extrapolate: 'clamp' });
  const keepOpacity = pan.interpolate({ inputRange: [0, 20, 120], outputRange: [0, 0, 1], extrapolate: 'clamp' });

  return (
    <Screen
      title={`${title} · ${Math.min(idx + 1, list.length)}/${list.length}`}
      onClose={close}
      styles={styles}
      footer={
        <TouchableOpacity style={[styles.dangerBtn, (!marks.length || busy) && styles.off]} disabled={!marks.length || busy} onPress={finish}>
          {busy ? (
            <ActivityIndicator color={styles.dangerBtnText.color} />
          ) : (
            <Text style={styles.dangerBtnText}>
              {toDelete.length ? `סיים ומחק (${toDelete.length} · ${P.sizeText(delSize)})` : '✓ סיים'}
            </Text>
          )}
        </TouchableOpacity>
      }
    >
      <Text style={styles.hint}>החלק שמאלה = מחק, ימינה = השאר. המחיקה קורית רק כשתלחץ "סיים".</Text>
      {stats ? (
        <Text style={styles.goalLine}>
          🎯 היום {doneBefore + marks.length}/{S.SWIPE_GOAL}
          {doneBefore + marks.length >= S.SWIPE_GOAL ? ' ✓' : ''}
          {S.liveStreak(stats) ? ` · 🔥 רצף ${S.liveStreak(stats)} ימים` : ''}
        </Text>
      ) : null}
      {cur ? (
        <View style={styles.swipeArea}>
          <Animated.View {...responder.panHandlers} style={[styles.swipeCard, { transform: [{ translateX: pan }, { rotate }] }]}>
            <Image
              key={cur.u}
              source={{ uri: cur.u }}
              resizeMethod="resize"
              resizeMode="contain"
              style={{ width: width - 40, height: height * 0.5 }}
            />
            <Text style={styles.swipeInfo}>
              {dateText(cur.t)} · {P.sizeText(cur.s)}
            </Text>
            <Animated.Text style={[styles.stamp, styles.stampDel, { opacity: delOpacity }]}>🗑 מחק</Animated.Text>
            <Animated.Text style={[styles.stamp, styles.stampKeep, { opacity: keepOpacity }]}>✓ השאר</Animated.Text>
          </Animated.View>
          <View style={styles.swipeBtns}>
            <TouchableOpacity style={[styles.roundBtn, styles.roundDel]} onPress={() => decide(true)}>
              <Text style={styles.roundText}>🗑</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.roundBtn, !marks.length && styles.off]} disabled={!marks.length} onPress={undo}>
              <Text style={styles.roundText}>↩</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.roundBtn, styles.roundKeep]} onPress={() => decide(false)}>
              <Text style={styles.roundText}>✓</Text>
            </TouchableOpacity>
          </View>
        </View>
      ) : (
        <Text style={styles.empty}>🎉 עברת על הכול</Text>
      )}
    </Screen>
  );
}

// ---------------------------------------------------------------- 📥 Downloads / WhatsApp files

const KIND: Record<CleanFile['k'], string> = {
  apk: '📦 התקנות',
  doc: '📄 מסמכים',
  voice: '🎤 הקלטות',
  video: '🎬 סרטונים',
  image: '🖼️ תמונות',
  audio: '🎵 שמע',
  other: '🗂️ אחר',
};
const AREA: Record<CleanFile['a'], string> = { downloads: '📥 הורדות', whatsapp: '💬 וואטסאפ', telegram: '✈️ טלגרם', recordings: '📞 הקלטות', junk: '🗑️ זמני' };

function FilesScreen({
  files,
  title = '📥 הורדות ווואטסאפ',
  hint,
  pre,
  onClose,
  onDeleted,
}: {
  files: CleanFile[];
  title?: string;
  hint?: string;
  pre?: string[];
  onClose: () => void;
  onDeleted: (bytes: number) => void;
}) {
  const styles = useCleanStyles();
  const [area, setArea] = useState<CleanFile['a'] | ''>('');
  const [kind, setKind] = useState<CleanFile['k'] | ''>('');
  const [sel, setSel] = useState<Set<string>>(() => new Set(pre ?? []));
  const [busy, setBusy] = useState(false);
  const [gone, setGone] = useState<Set<string>>(new Set()); // deleted one by one in the viewer
  const [goneBytes, setGoneBytes] = useState(0);
  const [viewAt, setViewAt] = useState<number | null>(null);
  const list = useMemo(
    () => files.filter((f) => !gone.has(f.f) && (!area || f.a === area) && (!kind || f.k === kind)).sort((a, b) => b.s - a.s),
    [files, area, kind, gone]
  );
  const close = () => {
    if (goneBytes) onDeleted(goneBytes);
    onClose();
  };
  const viewable = useMemo(() => list.filter((f) => ['image', 'video', 'voice', 'audio'].includes(f.k)), [list]);
  const deleteOne = async (f: CleanFile) => {
    const n = await GeoAlarm.cleanDeleteFiles([f.f]);
    if (!n) {
      Alert.alert('🗑', 'לא הצלחתי למחוק את הקובץ.');
      return false;
    }
    setGone((g) => new Set(g).add(f.f));
    setGoneBytes((b) => b + f.s);
    setSel((s) => {
      const x = new Set(s);
      x.delete(f.f);
      return x;
    });
    return true;
  };
  const areas = [...new Set(files.map((f) => f.a))];
  const kinds = [...new Set(files.map((f) => f.k))];
  const chosen = files.filter((f) => sel.has(f.f) && !gone.has(f.f));
  const size = P.sumSize(chosen);
  const toggle = (p: string) =>
    setSel((s) => {
      const n = new Set(s);
      if (n.has(p)) n.delete(p);
      else n.add(p);
      return n;
    });
  const del = () =>
    Alert.alert('🗑 למחוק לצמיתות?', `${chosen.length} קבצים (${P.sizeText(size)}).\nקבצים מחוץ לגלריה לא עוברים לסל – הם נמחקים לגמרי.`, [
      { text: 'ביטול', style: 'cancel' },
      {
        text: 'מחק',
        style: 'destructive',
        onPress: async () => {
          setBusy(true);
          const n = await GeoAlarm.cleanDeleteFiles(chosen.map((f) => f.f));
          setBusy(false);
          setSel(new Set());
          onDeleted(size + goneBytes);
          setGoneBytes(0);
          Alert.alert('🗑 נמחקו', `${n} קבצים.`);
        },
      },
    ]);
  const chip = (on: boolean, label: string, press: () => void) => (
    <TouchableOpacity key={label} style={[styles.chip, on && styles.chipOn]} onPress={press}>
      <Text style={[styles.chipText, on && styles.chipTextOn]}>{label}</Text>
    </TouchableOpacity>
  );
  const allShown = list.length > 0 && list.every((f) => sel.has(f.f));
  return (
    <Screen
      title={title}
      onClose={close}
      styles={styles}
      footer={
        <>
          <TouchableOpacity
            style={styles.btn}
            onPress={() =>
              setSel((s) => {
                const n = new Set(s);
                list.forEach((f) => (allShown ? n.delete(f.f) : n.add(f.f)));
                return n;
              })
            }
          >
            <Text style={styles.btnText}>{allShown ? '☐ נקה את המוצגים' : '☑ בחר את כל המוצגים'}</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.dangerBtn, (!chosen.length || busy) && styles.off]} disabled={!chosen.length || busy} onPress={del}>
            {busy ? (
              <ActivityIndicator color={styles.dangerBtnText.color} />
            ) : (
              <Text style={styles.dangerBtnText}>🗑 מחק נבחרים ({chosen.length} · {P.sizeText(size)})</Text>
            )}
          </TouchableOpacity>
        </>
      }
    >
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chips} contentContainerStyle={styles.chipsIn}>
        {chip(!area, 'הכול', () => setArea(''))}
        {areas.map((a) => chip(area === a, AREA[a], () => setArea(area === a ? '' : a)))}
      </ScrollView>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chips} contentContainerStyle={styles.chipsIn}>
        {chip(!kind, 'כל הסוגים', () => setKind(''))}
        {kinds.map((k) => chip(kind === k, KIND[k], () => setKind(kind === k ? '' : k)))}
      </ScrollView>
      <Text style={styles.hint}>
        {hint ? hint + '\n' : ''}
        {list.length} קבצים · {P.sizeText(P.sumSize(list))} · הגדולים למעלה. לחיצה על השורה מסמנת, לחיצה על התמונה הקטנה פותחת כאן (‹ › עוברים לקובץ הבא).
      </Text>
      <FlatList
        data={list}
        keyExtractor={(f) => f.f}
        contentContainerStyle={styles.content}
        initialNumToRender={20}
        renderItem={({ item: f }) => {
          const on = sel.has(f.f);
          return (
            <TouchableOpacity style={[styles.fileRow, on && styles.cellOn]} onPress={() => toggle(f.f)}>
              <Text style={styles.fileCheck}>{on ? '☑' : '☐'}</Text>
              <View style={{ flex: 1 }}>
                <Text style={styles.fileName} numberOfLines={1}>
                  {f.n}
                </Text>
                <Text style={styles.fileSub}>
                  {KIND[f.k].split(' ')[0]} {P.sizeText(f.s)} · {dateText(f.m)} · {AREA[f.a]}
                </Text>
              </View>
              <FileThumb f={f} size={52} styles={styles} onOpen={() => setViewAt(Math.max(0, viewable.findIndex((x) => x.f === f.f)))} />
            </TouchableOpacity>
          );
        }}
      />
      {viewAt !== null && viewable.length ? (
        <FileViewer list={viewable} start={viewAt} selected={sel} onToggle={toggle} onDelete={deleteOne} onClose={() => setViewAt(null)} />
      ) : null}
    </Screen>
  );
}

// ---------------------------------------------------------------- ✉️ Gmail screens

function SendersScreen({
  senders,
  onClose,
  mode = 'all',
}: {
  senders: G.Sender[];
  onClose: () => void;
  /** 'unsub' = 23: bulk unsubscribe (only senders with a link, multi-select) */
  mode?: 'all' | 'unsub';
}) {
  const styles = useCleanStyles();
  const [all, setList] = useState(senders);
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const [rules, setRules] = useState<G.MailRule[]>([]);
  const [pick, setPick] = useState<Set<string>>(new Set());
  const [links, setLinks] = useState<{ s: G.Sender; url: string }[]>([]);
  useEffect(() => {
    G.loadRules().then(setRules);
  }, []);
  // 27: senders you (almost) never open
  const isIgnored = (s: G.Sender) => s.count >= 3 && s.unread / s.count >= 0.8;
  const list = all.filter((s) => (mode === 'unsub' ? !!s.unsub : true) && (filter === 'all' || isIgnored(s)));
  const toggleRule = (s: G.Sender) => {
    const has = rules.some((r) => r.email === s.email);
    const next = has ? rules.filter((r) => r.email !== s.email) : [...rules, { email: s.email, name: s.name, days: 30 }];
    setRules(next);
    G.saveRules(next);
    if (!has) Alert.alert('⏰ מחיקה אוטומטית', `מעכשיו, פעם ביום כשהאפליקציה נפתחת, מיילים מ-${s.name} שישנים מ-30 יום יעברו לאשפה (חוץ ממיילים עם כוכב).`);
  };
  const bulkUnsub = async () => {
    const chosen = list.filter((s) => pick.has(s.email));
    setBusy('bulk');
    try {
      const r = await G.unsubscribeMany(chosen);
      setUnsubbed((u) => new Set([...u, ...r.done, ...r.links.map((l) => l.s.email)]));
      setLinks(r.links);
      setPick(new Set());
      Alert.alert(
        '🚫 ביטול הרשמה',
        `${r.done.length} בוטלו אוטומטית.${r.links.length ? `\n${r.links.length} צריכים לחיצה אחת שלך באתר שלהם – הם מופיעים למעלה עם "פתח".` : ''}`
      );
    } finally {
      setBusy(null);
    }
  };
  const [busy, setBusy] = useState<string | null>(null);
  const [unsubbed, setUnsubbed] = useState<Set<string>>(new Set());
  const delAll = (s: G.Sender) =>
    Alert.alert('🗑 למחוק הכול?', `כל המיילים מ-${s.name} (${s.email}), גם ישנים.\nהם עוברים לאשפה של ג׳ימייל (30 יום).`, [
      { text: 'ביטול', style: 'cancel' },
      {
        text: 'מחק',
        style: 'destructive',
        onPress: async () => {
          setBusy(s.email);
          try {
            const n = await G.trashFrom(s.email);
            setList((l) => l.filter((x) => x.email !== s.email));
            Alert.alert('🗑 נמחקו', `${n} מיילים מ-${s.name}.`);
          } catch (e) {
            Alert.alert('ג׳ימייל', errText(e));
          } finally {
            setBusy(null);
          }
        },
      },
    ]);
  const unsub = async (s: G.Sender) => {
    setBusy(s.email);
    try {
      const r = await G.unsubscribe(s);
      if (r === 'done') {
        setUnsubbed((u) => new Set(u).add(s.email));
        Alert.alert('🚫 הוסרת', `ביקשתי מ-${s.name} להסיר אותך מהרשימה. זה יכול לקחת כמה ימים.`);
      } else if (r) {
        setUnsubbed((u) => new Set(u).add(s.email));
        await Linking.openURL(r).catch(() => Alert.alert('ג׳ימייל', 'לא הצלחתי לפתוח את קישור ההסרה.'));
      } else Alert.alert('🚫 הסרה', 'לשולח הזה אין קישור הסרה. אפשר למחוק את כל המיילים שלו.');
    } finally {
      setBusy(null);
    }
  };
  return (
    <Screen
      title={mode === 'unsub' ? '🚫 ביטול הרשמה מרוכז' : '📮 מי ממלא לי את התיבה'}
      onClose={onClose}
      styles={styles}
      footer={
        mode === 'unsub' ? (
          <TouchableOpacity style={[styles.dangerBtn, (!pick.size || !!busy) && styles.off]} disabled={!pick.size || !!busy} onPress={bulkUnsub}>
            {busy === 'bulk' ? <ActivityIndicator color={styles.dangerBtnText.color} /> : <Text style={styles.dangerBtnText}>🚫 בטל הרשמה ל-{pick.size} נבחרים</Text>}
          </TouchableOpacity>
        ) : undefined
      }
    >
      <Text style={styles.hint}>
        {mode === 'unsub'
          ? 'ניוזלטרים ורשימות דיוור מ-1,000 המיילים האחרונים. סמן ולחץ למטה – רובם מתבטלים לבד, את השאר פותחים בלחיצה.'
          : 'לפי 1,000 המיילים האחרונים. "מחק הכול" מוחק גם ישנים יותר מאותו שולח. ⏰ = מחיקה אוטומטית של ישנים מ-30 יום.'}
      </Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chips} contentContainerStyle={styles.chipsIn}>
        {(
          [
            ['all', 'הכול'],
            ['unread', `😴 אף פעם לא פותח (${all.filter(isIgnored).length})`],
          ] as ['all' | 'unread', string][]
        ).map(([k, l]) => (
          <TouchableOpacity key={k} style={[styles.chip, filter === k && styles.chipOn]} onPress={() => setFilter(k)}>
            <Text style={[styles.chipText, filter === k && styles.chipTextOn]}>{l}</Text>
          </TouchableOpacity>
        ))}
        {mode === 'unsub' ? (
          <TouchableOpacity style={styles.chip} onPress={() => setPick(pick.size === list.length ? new Set() : new Set(list.map((s) => s.email)))}>
            <Text style={styles.chipText}>{pick.size === list.length ? '☐ נקה' : '☑ בחר הכול'}</Text>
          </TouchableOpacity>
        ) : null}
      </ScrollView>
      {links.length ? (
        <View style={[styles.card, { margin: 12 }]}>
          <Text style={styles.catTitle}>צריך לחיצה שלך:</Text>
          {links.map((l) => (
            <TouchableOpacity key={l.s.email} onPress={() => Linking.openURL(l.url).catch(() => null)}>
              <Text style={styles.linkText}>🔗 פתח – {l.s.name}</Text>
            </TouchableOpacity>
          ))}
        </View>
      ) : null}
      <FlatList
        data={list}
        keyExtractor={(s) => s.email}
        contentContainerStyle={styles.content}
        initialNumToRender={15}
        ListEmptyComponent={<Text style={styles.empty}>✨ אין שולחים עם יותר ממייל אחד</Text>}
        renderItem={({ item: s }) =>
          mode === 'unsub' ? (
            <TouchableOpacity
              style={[styles.fileRow, pick.has(s.email) && styles.cellOn, unsubbed.has(s.email) && styles.off]}
              disabled={unsubbed.has(s.email)}
              onPress={() =>
                setPick((p) => {
                  const n = new Set(p);
                  if (n.has(s.email)) n.delete(s.email);
                  else n.add(s.email);
                  return n;
                })
              }
            >
              <Text style={styles.fileCheck}>{unsubbed.has(s.email) ? '✓' : pick.has(s.email) ? '☑' : '☐'}</Text>
              <View style={{ flex: 1 }}>
                <Text style={styles.fileName} numberOfLines={1}>
                  {s.name}
                </Text>
                <Text style={styles.fileSub} numberOfLines={1}>
                  {s.count} מיילים{s.unread ? ` · ${s.unread} לא נפתחו` : ''} · {s.email}
                </Text>
              </View>
            </TouchableOpacity>
          ) : (
          <View style={styles.senderRow}>
            <Text style={styles.fileName} numberOfLines={1}>
              {s.name}
            </Text>
            <Text style={styles.fileSub} numberOfLines={1}>
              {s.count} מיילים{s.unread ? ` (${s.unread} לא נפתחו)` : ''} · {P.sizeText(s.size)} · {s.email}
            </Text>
            <TouchableOpacity onPress={() => toggleRule(s)}>
              <Text style={styles.fileSub}>{rules.some((r) => r.email === s.email) ? '☑' : '☐'} ⏰ למחוק אוטומטית מיילים שלו שישנים מ-30 יום</Text>
            </TouchableOpacity>
            <View style={styles.row}>
              <TouchableOpacity style={[styles.btn, busy === s.email && styles.off]} disabled={!!busy} onPress={() => delAll(s)}>
                <Text style={[styles.btnText, styles.dangerText]}>🗑 מחק הכול</Text>
              </TouchableOpacity>
              {s.unsub ? (
                <TouchableOpacity
                  style={[styles.btn, (busy === s.email || unsubbed.has(s.email)) && styles.off]}
                  disabled={!!busy || unsubbed.has(s.email)}
                  onPress={() => unsub(s)}
                >
                  <Text style={styles.btnText}>{unsubbed.has(s.email) ? '✓ הוסר' : '🚫 הסר מרשימה'}</Text>
                </TouchableOpacity>
              ) : null}
            </View>
            {busy === s.email ? <ActivityIndicator style={{ marginTop: 6 }} /> : null}
          </View>
          )
        }
      />
    </Screen>
  );
}

function BigMailsScreen({ mails, onClose, canDrive }: { mails: G.MailMeta[]; onClose: () => void; canDrive: boolean }) {
  const styles = useCleanStyles();
  const [list, setList] = useState(mails);
  const [saving, setSaving] = useState<string | null>(null);
  // 26: keep the attachments in Drive ("📎 קבצים ממיילים"), then delete the mail
  const saveAndTrash = (m: G.MailMeta) =>
    Alert.alert('💾 לשמור ולמחוק?', `הקבצים המצורפים יישמרו בדרייב בתיקייה "📎 קבצים ממיילים", והמייל יעבור לאשפה.`, [
      { text: 'ביטול', style: 'cancel' },
      {
        text: 'שמור ומחק',
        onPress: async () => {
          setSaving(m.id);
          try {
            const n = await G.saveAttachmentsAndTrash(m.id, D.uploadFromMail);
            setList((l) => l.filter((x) => x.id !== m.id));
            Alert.alert('💾 נשמר', `${n} קבצים נשמרו בדרייב, והמייל באשפה.`);
          } catch (e) {
            Alert.alert('ג׳ימייל', errText(e));
          } finally {
            setSaving(null);
          }
        },
      },
    ]);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const chosen = list.filter((m) => sel.has(m.id));
  const size = chosen.reduce((n, m) => n + m.size, 0);
  const del = async () => {
    setBusy(true);
    try {
      const n = await G.trashIds(chosen.map((m) => m.id));
      setList((l) => l.filter((m) => !sel.has(m.id)));
      setSel(new Set());
      Alert.alert('🗑 נמחקו', `${n} מיילים (${P.sizeText(size)}). הם באשפה של ג׳ימייל 30 יום.`);
    } catch (e) {
      Alert.alert('ג׳ימייל', errText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Screen
      title="📎 מיילים עם קבצים כבדים"
      onClose={onClose}
      styles={styles}
      footer={
        <TouchableOpacity style={[styles.dangerBtn, (!chosen.length || busy) && styles.off]} disabled={!chosen.length || busy} onPress={del}>
          {busy ? (
            <ActivityIndicator color={styles.dangerBtnText.color} />
          ) : (
            <Text style={styles.dangerBtnText}>🗑 מחק נבחרים ({chosen.length} · {P.sizeText(size)})</Text>
          )}
        </TouchableOpacity>
      }
    >
      <Text style={styles.hint}>מיילים מעל 5 MB, הגדולים למעלה.{canDrive ? ' "💾 לדרייב" = שומר את הקבצים בדרייב ומוחק את המייל.' : ''}</Text>
      <FlatList
        data={list}
        keyExtractor={(m) => m.id}
        contentContainerStyle={styles.content}
        ListEmptyComponent={<Text style={styles.empty}>✨ אין מיילים כבדים</Text>}
        renderItem={({ item: m }) => {
          const on = sel.has(m.id);
          return (
            <TouchableOpacity
              style={[styles.fileRow, on && styles.cellOn]}
              onPress={() =>
                setSel((s) => {
                  const n = new Set(s);
                  if (n.has(m.id)) n.delete(m.id);
                  else n.add(m.id);
                  return n;
                })
              }
            >
              <Text style={styles.fileCheck}>{on ? '☑' : '☐'}</Text>
              <View style={{ flex: 1 }}>
                <Text style={styles.fileName} numberOfLines={1}>
                  {m.subject || '(בלי נושא)'}
                </Text>
                <Text style={styles.fileSub} numberOfLines={1}>
                  {P.sizeText(m.size)} · {dateText(m.date)} · {m.name}
                </Text>
              </View>
              {canDrive ? (
                <TouchableOpacity style={[styles.smallBtn, !!saving && styles.off]} disabled={!!saving} onPress={() => saveAndTrash(m)}>
                  {saving === m.id ? <ActivityIndicator /> : <Text style={styles.btnText}>💾 לדרייב</Text>}
                </TouchableOpacity>
              ) : null}
            </TouchableOpacity>
          );
        }}
      />
    </Screen>
  );
}

function DriveFilesScreen({
  files,
  title = '📦 הקבצים הכי גדולים בדרייב',
  hint = 'הגדולים למעלה. לחיצה על השורה מסמנת, לחיצה על התמונה הקטנה פותחת בדרייב.',
  pre,
  onClose,
  onTrashed,
}: {
  title?: string;
  hint?: string;
  pre?: string[];
  files: D.DriveItem[];
  onClose: () => void;
  onTrashed: (ids: string[]) => void;
}) {
  const styles = useCleanStyles();
  const [sel, setSel] = useState<Set<string>>(() => new Set(pre ?? []));
  const [busy, setBusy] = useState<string | null>(null);
  const [token, setToken] = useState('');
  useEffect(() => {
    G.googleToken().then(setToken).catch(() => null);
  }, []);
  const chosen = files.filter((f) => sel.has(f.id));
  const size = P.sumSize(chosen.map((f) => ({ s: f.size })));
  const del = () =>
    Alert.alert('🗑 להעביר לסל של דרייב?', `${chosen.length} קבצים (${P.sizeText(size)}).\nהם נשארים בסל 30 יום. כדי לפנות את המקום מיד – "רוקן את הסל" אחר כך.`, [
      { text: 'ביטול', style: 'cancel' },
      {
        text: 'העבר לסל',
        style: 'destructive',
        onPress: async () => {
          const ids = chosen.map((f) => f.id);
          setBusy('מעביר לסל… 0');
          try {
            const n = await D.trashFiles(ids, (d) => setBusy(`מעביר לסל… ${d} / ${ids.length}`));
            setSel(new Set());
            onTrashed(ids);
            Alert.alert('🗑 בסל של דרייב', `${n} קבצים.`);
          } catch (e) {
            Alert.alert('דרייב', errText(e));
          } finally {
            setBusy(null);
          }
        },
      },
    ]);
  const icon = (m: string) =>
    m.startsWith('image/') ? '🖼️' : m.startsWith('video/') ? '🎬' : m.includes('pdf') ? '📕' : m.includes('zip') || m.includes('compressed') ? '🗜️' : m.startsWith('audio/') ? '🎵' : '📄';
  return (
    <Screen
      title={title}
      onClose={onClose}
      styles={styles}
      footer={
        <TouchableOpacity style={[styles.dangerBtn, (!chosen.length || !!busy) && styles.off]} disabled={!chosen.length || !!busy} onPress={del}>
          {busy ? (
            <Text style={styles.dangerBtnText}>{busy}</Text>
          ) : (
            <Text style={styles.dangerBtnText}>🗑 לסל ({chosen.length} · {P.sizeText(size)})</Text>
          )}
        </TouchableOpacity>
      }
    >
      <Text style={styles.hint}>{hint}</Text>
      <FlatList
        data={files}
        keyExtractor={(f) => f.id}
        contentContainerStyle={styles.content}
        initialNumToRender={15}
        ListEmptyComponent={<Text style={styles.empty}>✨ אין קבצים</Text>}
        renderItem={({ item: f }) => {
          const on = sel.has(f.id);
          return (
            <TouchableOpacity
              style={[styles.fileRow, on && styles.cellOn]}
              onPress={() =>
                setSel((s) => {
                  const n = new Set(s);
                  if (n.has(f.id)) n.delete(f.id);
                  else n.add(f.id);
                  return n;
                })
              }
            >
              <Text style={styles.fileCheck}>{on ? '☑' : '☐'}</Text>
              <View style={{ flex: 1 }}>
                <Text style={styles.fileName} numberOfLines={1}>
                  {f.name}
                </Text>
                <Text style={styles.fileSub}>
                  {P.sizeText(f.size)} · {dateText(f.modified)}
                </Text>
              </View>
              <TouchableOpacity hitSlop={6} onPress={() => f.link && Linking.openURL(f.link)}>
                {f.thumb && token ? (
                  <Image source={{ uri: f.thumb, headers: { Authorization: 'Bearer ' + token } }} style={styles.driveThumb} />
                ) : (
                  <View style={[styles.driveThumb, styles.thumbEmpty, styles.center]}>
                    <Text style={styles.fileIcon}>{icon(f.mime)}</Text>
                  </View>
                )}
                {f.mime.startsWith('video/') ? <Text style={styles.playBadge}>▶</Text> : null}
              </TouchableOpacity>
            </TouchableOpacity>
          );
        }}
      />
    </Screen>
  );
}

// ---------------------------------------------------------------- the pane

const FACES_KEY = '@avi_clean_faces_v1';
const TEXT_KEY = '@avi_clean_text_v1';
const SHRUNK_KEY = '@avi_clean_shrunk_v1';
const YEAR = 365 * 24 * 3600_000;
const imgMime = (n: string) => (/\.png$/i.test(n) ? 'image/png' : /\.webp$/i.test(n) ? 'image/webp' : 'image/jpeg');

export default function CleanPane({
  onToDocs,
}: {
  /** 🧾 1.60.0: photos of receipts / pages → the documents tab's save window. true = saved. */
  onToDocs?: (files: { src: string; name: string; mime: string }[]) => Promise<boolean>;
} = {}) {
  const styles = useCleanStyles();
  const [storage, setStorage] = useState(() => GeoAlarm.phoneStorage());
  const refreshStorage = () => {
    setStorage(GeoAlarm.phoneStorage());
    GeoAlarm.cleanWidgetUpdate(); // 41: the home-screen widget
  };

  // phone
  const [perm, setPerm] = useState<'all' | 'partial' | 'denied' | null>(null);
  const [photos, setPhotos] = useState<P.Photo[] | null>(null);
  const [videos, setVideos] = useState<CleanMedia[]>([]);
  const [dupes, setDupes] = useState<CleanMedia[][]>([]);
  const [kept, setKept] = useState<Set<string>>(new Set());
  const [prog, setProg] = useState<string | null>(null);
  const stopRef = useRef(false);
  const [open, setOpen] = useState<string | null>(null);
  const [swipeList, setSwipeList] = useState<CleanMedia[] | null>(null);
  const [allFiles, setAllFiles] = useState(() => GeoAlarm.hasAllFilesAccess());
  const [files, setFiles] = useState<CleanFile[] | null>(null);
  const [filesOpen, setFilesOpen] = useState(false);
  // 1.58.0
  const [fileDupes, setFileDupes] = useState<CleanFile[][]>([]);
  const [fileView, setFileView] = useState<{ title: string; hint?: string; list: CleanFile[]; pre?: string[] } | null>(null);
  const [swipeTitle, setSwipeTitle] = useState<string | undefined>(undefined);
  const [stats, setStats] = useState<S.CleanStats | null>(null);
  const [prot, setProt] = useState<string[]>([]);
  const [protOpen, setProtOpen] = useState(false);
  const reloadStats = () => S.loadStats().then(setStats);
  // 1.60.0
  const [faces, setFaces] = useState<Record<string, number>>({});
  const [texts, setTexts] = useState<Record<string, number>>({});
  const [shrunk, setShrunk] = useState<Set<string>>(new Set());
  const [motion, setMotion] = useState<{ u: string; v: number }[] | null>(null);
  const [appsOpen, setAppsOpen] = useState(false);
  const [junk, setJunk] = useState<CleanFile[] | null>(null);
  // 1.61.0: ✨ Claude / ChatGPT
  const [pending, setPending] = useState<AC.PendingClean[]>([]);
  const [trash, setTrash] = useState<AC.TrashEntry[]>([]);
  const [aiLog, setAiLog] = useState<AC.LogEntry[]>([]);
  const [aiRules, setAiRules] = useState<AC.CleanRule[]>([]);
  const [trashOpen, setTrashOpen] = useState(false);
  const [logOpen, setLogOpen] = useState(false);
  const [approving, setApproving] = useState<number | null>(null);
  const reloadAi = useCallback(async () => {
    setPending(await AC.loadPending());
    setTrash(await AC.loadTrash());
    setAiLog(await AC.loadLog());
    setAiRules(await AC.loadCleanRules());
  }, []);

  // gmail
  const [gOn, setGOn] = useState(() => G.gmailConnected());
  const [dOn, setDOn] = useState(() => G.driveConnected());
  const [guide, setGuide] = useState(false); // the explanation before Google's window
  const [apiOff, setApiOff] = useState<'gmail' | 'drive' | null>(null);
  const [dq, setDq] = useState<D.Quota | null>(null);
  const [dFiles, setDFiles] = useState<D.DriveItem[] | null>(null);
  // 1.59.0
  const [junkMail, setJunkMail] = useState<{ spam: number; trash: number } | null>(null);
  const [dDupes, setDDupes] = useState<D.DriveItem[][] | null>(null);
  const [rulesN, setRulesN] = useState(0);
  const [aiText, setAiText] = useState<string | null>(null);
  const [gProg, setGProg] = useState<string | null>(null);
  const [senders, setSenders] = useState<G.Sender[] | null>(null);
  const [big, setBig] = useState<G.MailMeta[] | null>(null);
  const [oldCounts, setOldCounts] = useState<Record<string, number>>({});

  useEffect(() => {
    P.loadKept().then(setKept);
    readJson<Record<string, number>>(FACES_KEY).then((x) => x && setFaces(x));
    readJson<Record<string, number>>(TEXT_KEY).then((x) => x && setTexts(x));
    readJson<string[]>(SHRUNK_KEY).then((x) => x && setShrunk(new Set(x)));
    GeoAlarm.cleanWidgetUpdate();
    S.loadProtected().then(setProt);
    reloadStats();
    AC.purgeOld().then(reloadAi);
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') {
        reloadAi();
        setAllFiles(GeoAlarm.hasAllFilesAccess());
        refreshStorage();
      }
    });
    return () => sub.remove();
  }, []);

  const loadOld = useCallback(async () => {
    const out: Record<string, number> = {};
    try {
      for (const g of G.OLD_GROUPS) out[g.key] = await G.countEstimate(g.q);
      setOldCounts(out);
      setJunkMail({ spam: await G.countLabel('SPAM'), trash: await G.countLabel('TRASH') });
      setRulesN((await G.loadRules()).length);
      setApiOff((a) => (a === 'gmail' ? null : a));
    } catch (e) {
      if (e instanceof G.ApiOffError) setApiOff(e.api);
      else Alert.alert('ג׳ימייל', errText(e));
    }
  }, []);
  useEffect(() => {
    if (gOn) loadOld();
  }, [gOn]);
  const loadQuota = useCallback(async () => {
    try {
      setDq(await D.quota());
      setApiOff((a) => (a === 'drive' ? null : a));
    } catch (e) {
      if (e instanceof G.ApiOffError) setApiOff(e.api);
    }
  }, []);
  useEffect(() => {
    if (dOn) loadQuota();
  }, [dOn]);

  const scan = async () => {
    const p = await P.askMediaPermission();
    setPerm(p);
    if (p === 'denied') {
      Alert.alert('📱 גישה לתמונות', 'בלי גישה לתמונות ולסרטונים אי אפשר לבדוק את הגלריה.', [
        { text: 'סגור', style: 'cancel' },
        { text: 'פתח הגדרות', onPress: () => Linking.openSettings() },
      ]);
      return;
    }
    stopRef.current = false;
    setProg('קורא את הגלריה…');
    try {
      const [imgs, vids] = await Promise.all([GeoAlarm.cleanMedia('image'), GeoAlarm.cleanMedia('video')]);
      setVideos(vids);
      const analysed = await P.analysePhotos(
        imgs,
        (d, t) => setProg(t ? `בודק תמונות… ${d} / ${t}` : 'בודק תמונות…'),
        () => stopRef.current
      );
      setPhotos(analysed);
      setProg('מחפש כפולים…');
      setDupes(await P.duplicateGroups([...imgs, ...vids], kept));
      if (GeoAlarm.hasAllFilesAccess()) await loadFiles();
    } catch (e) {
      Alert.alert('🧹 ניקוי', errText(e));
    } finally {
      setProg(null);
    }
  };

  const removeMedia = (uris: string[]) => {
    const s = new Set(uris);
    const bytes = [...(photos ?? []), ...videos].filter((x) => s.has(x.u)).reduce((n, x) => n + x.s, 0);
    S.addSaved(bytes).then(setStats);
    setPhotos((l) => l && l.filter((x) => !s.has(x.u)));
    setVideos((l) => l.filter((x) => !s.has(x.u)));
    setDupes((d) => d.map((g) => g.filter((x) => !s.has(x.u))).filter((g) => g.length > 1));
    refreshStorage();
  };
  const keep = (uris: string[]) => {
    P.addKept(uris);
    setKept((k) => new Set([...k, ...uris]));
  };

  // categories (recomputed after every delete / keep)
  const cats = useMemo<Cat[]>(() => {
    if (!photos) return [];
    const ph = prot.length ? photos.filter((x) => !S.isProtected(x, prot)) : photos;
    const vd = prot.length ? videos.filter((x) => !S.isProtected(x, prot)) : videos;
    const similar = P.similarGroups(ph, kept);
    const dup = dupes
      .map((g) => g.filter((x) => !kept.has(x.u) && !S.isProtected(x, prot)))
      .filter((g) => g.length > 1);
    // 4: "by accident" – almost no detail (floor, ceiling, pocket, finger on the lens), black or white
    const isAccident = (x: P.Photo) => !!x.hash && !P.isScreenshot(x) && ((x.sharp ?? 999) < 8 || (x.bright ?? 128) < 18 || (x.bright ?? 128) > 245);
    const accidents = ph.filter((x) => isAccident(x) && !kept.has(x.u)).sort((a, b) => b.t - a.t);
    const accSet = new Set(accidents.map((x) => x.u));
    const blurry = P.blurryPhotos(ph, kept).filter((x) => !accSet.has(x.u));
    const shots = ph.filter((x) => P.isScreenshot(x) && !kept.has(x.u)).sort((a, b) => a.t - b.t);
    const vids = vd.filter((x) => x.s >= BIG_VIDEO && !kept.has(x.u)).sort((a, b) => b.s - a.s);
    const shortV = vd.filter((x) => !!x.d && x.d < 2500 && !kept.has(x.u)).sort((a, b) => b.t - a.t);
    // 1: when faces were checked – the one with open eyes and a smile, then the sharpest
    const bestU = (g: CleanMedia[]) => {
      const withFace = g.filter((x) => (faces[x.u] ?? -1) >= 0);
      if (!withFace.length) return P.bestOf(g as P.Photo[])?.u;
      const top = Math.max(...withFace.map((x) => faces[x.u]));
      return P.bestOf(withFace.filter((x) => faces[x.u] >= top - 0.15) as P.Photo[])?.u;
    };
    // 2 + 5: text in photos (after "🔍 חפש")
    const receipts = ph.filter((x) => (texts[x.u] ?? 0) >= 8 && !P.isScreenshot(x) && !kept.has(x.u)).sort((a, b) => b.t - a.t);
    const recSet = new Set(receipts.map((x) => x.u));
    const memes = ph
      .filter((x) => /whatsapp/i.test(x.p) && !/sent/i.test(x.p) && (texts[x.u] ?? 0) >= 1 && !recSet.has(x.u) && !kept.has(x.u))
      .sort((a, b) => a.t - b.t);
    // 7: of exact copies keep the camera's one (then the oldest)
    const keepCopy = (g: CleanMedia[]) => (g.find((x) => /dcim/i.test(x.p)) ?? g[0]).u;
    const monthAgo = Date.now() - S.MONTH;
    return [
      {
        key: 'similar',
        title: '👯 תמונות דומות',
        hint: 'תמונות שצולמו כמעט אותו דבר. מסומנות כולן חוץ מהטובה (⭐). לחיצה מסמנת/מבטלת, לחיצה ארוכה מגדילה.',
        groups: similar,
        pre: (all) => all.flatMap((g) => g.filter((x) => x.u !== bestU(g)).map((x) => x.u)),
        best: bestU,
      },
      {
        key: 'dupes',
        title: '📑 כפולים',
        hint: 'אותה תמונה או סרטון בדיוק, פעמיים ויותר – גם ממקומות שונים (מצלמה, וואטסאפ, הורדות). מסומנים כולם חוץ מהעותק שנשאר (⭐).',
        groups: dup,
        pre: (all) => all.flatMap((g) => g.filter((x) => x.u !== keepCopy(g)).map((x) => x.u)),
        best: keepCopy,
        bestLabel: '⭐ נשאר',
        groupLabel: (g) => [...new Set(g.map((x) => S.folderLabel(S.folderOf(x))))].join(' · '),
      },
      {
        key: 'accident',
        title: '🤳 צולמו בטעות',
        hint: 'תמונות כמעט בלי פרטים – רצפה, תקרה, כיס, אצבע על העדשה, שחור או לבן. כדאי להציץ (לחיצה ארוכה).',
        items: accidents,
        pre: () => [],
      },
      {
        key: 'blurry',
        title: '🌫️ מטושטשות וכהות',
        hint: 'תמונות מטושטשות או כמעט שחורות. כדאי להציץ לפני שמוחקים (לחיצה ארוכה).',
        items: blurry,
        pre: () => [],
      },
      {
        key: 'shots',
        title: '📸 צילומי מסך',
        hint: 'הישנים למעלה. צילומי מסך מלפני יותר מחודש (קודי אימות, מפות, קבלות) כבר מסומנים.',
        items: shots,
        pre: (all) => all.flat().filter((x) => x.t < monthAgo).map((x) => x.u),
      },
      {
        key: 'videos',
        title: '🎬 סרטונים כבדים',
        hint: 'סרטונים מעל 30 MB, הכבדים למעלה. לחיצה ארוכה פותחת: צפייה, ✂️ חיתוך או 🗜️ כיווץ. אפשר גם לסמן כמה ולכווץ ביחד ל-720p.',
        items: vids,
        pre: () => [],
        action: { label: '🗜️ כווץ ל-720p', run: (l) => shrinkVideos(l) },
      },
      {
        key: 'short',
        title: '⏱️ סרטונים קצרים מדי',
        hint: 'סרטונים של פחות מ-2.5 שניות – בדרך כלל צולמו בטעות. לחיצה ארוכה מפעילה.',
        items: shortV,
        pre: () => [],
      },
      ...(receipts.length
        ? [
            {
              key: 'receipts',
              title: '🧾 צילומי קבלות ומסמכים',
              hint: 'תמונות עם הרבה טקסט – קבלות, דפים, לוחות מודעות. "📁 העבר למסמכים" שומר אותן בלשונית המסמכים ומוחק מהגלריה.',
              items: receipts,
              pre: () => [],
              action: onToDocs
                ? {
                    label: '📁 העבר למסמכים',
                    run: async (l: CleanMedia[]) => {
                      if (!(await onToDocs(l.map((x) => ({ src: x.u, name: x.n, mime: imgMime(x.n) }))))) return;
                      const u = l.map((x) => x.u);
                      return (await GeoAlarm.cleanTrashMedia(u)) ? u : [];
                    },
                  }
                : undefined,
            } as Cat,
          ]
        : []),
      ...(memes.length
        ? [
            {
              key: 'memes',
              title: '💌 ברכות ותמונות עם כיתוב',
              hint: 'תמונות עם טקסט שקיבלת בוואטסאפ – "בוקר טוב", "שבת שלום", בדיחות. הישנות למעלה. כדאי להציץ (לחיצה ארוכה).',
              items: memes,
              pre: () => [],
            } as Cat,
          ]
        : []),
    ];
  }, [photos, videos, dupes, kept, prot, faces, texts]);

  const freeable = (c: Cat) =>
    c.key === 'similar'
      ? (c.groups ?? []).reduce((n, g) => n + P.sumSize(g) - (g.find((x) => x.u === c.best?.(g))?.s ?? 0), 0)
      : c.key === 'dupes'
      ? (c.groups ?? []).reduce((n, g) => n + P.sumSize(g) - (g.find((x) => x.u === c.best?.(g))?.s ?? 0), 0)
      : P.sumSize(c.items ?? []);
  const countOf = (c: Cat) => (c.groups ? c.groups.reduce((n, g) => n + g.length, 0) : c.items?.length ?? 0);
  // files outside the gallery (1.58.0): protected folders left out
  const filesV = useMemo(() => (files ? files.filter((f) => !S.isProtected(f, prot)) : null), [files, prot]);
  const installedApks = useMemo(() => (filesV ?? []).filter((f) => f.i), [filesV]);
  const fileDupesV = useMemo(
    () => fileDupes.map((g) => g.filter((f) => !S.isProtected(f, prot))).filter((g) => g.length > 1),
    [fileDupes, prot]
  );
  // the copy that stays: a received one before a "Sent" one, then the oldest
  const fileKeep = (g: CleanFile[]) => [...g].sort((a, b) => Number(S.isSent(a)) - Number(S.isSent(b)) || a.m - b.m)[0].f;
  const fileDupeExtras = fileDupesV.flatMap((g) => g.filter((f) => f.f !== fileKeep(g)));
  const mediaDupeExtras = useMemo(() => {
    const c = cats.find((x) => x.key === 'dupes');
    return (c?.groups ?? []).flatMap((g) => g.filter((x) => x.u !== c?.best?.(g)));
  }, [cats]);
  const safeBytes = P.sumSize(mediaDupeExtras) + P.sumSize(fileDupeExtras) + P.sumSize(installedApks);
  const totalFree =
    cats.filter((c) => ['similar', 'dupes', 'accident'].includes(c.key)).reduce((n, c) => n + freeable(c), 0) +
    P.sumSize(fileDupeExtras) +
    P.sumSize(installedApks);

  // 34: cleanliness score, recorded once the scan is done
  const score = S.cleanScore(storage.total, storage.free, totalFree);
  useEffect(() => {
    if (photos && storage.total) S.recordScore(score, totalFree).then(setStats);
    if (storage.free) S.recordFree(storage.free);
  }, [photos ? 1 : 0, score]);

  // 8: this month
  const monthInfo = useMemo(() => {
    if (!photos) return null;
    const start = new Date();
    start.setDate(1);
    start.setHours(0, 0, 0, 0);
    const t0 = start.getTime();
    const ph = photos.filter((x) => x.t >= t0);
    const vd = videos.filter((x) => x.t >= t0);
    const extra = new Set<string>();
    for (const c of cats) {
      if (c.key === 'videos') continue;
      const items = c.groups ? c.groups.flatMap((g) => g.filter((x) => x.u !== c.best?.(g))) : c.items ?? [];
      items.forEach((x) => x.t >= t0 && extra.add(x.u));
    }
    return { photos: ph.length, videos: vd.length, size: P.sumSize(ph) + P.sumSize(vd), extra: extra.size };
  }, [photos, videos, cats]);

  // 40: on this day, in earlier years
  const onThisDay = useMemo(() => {
    if (!photos) return [];
    const now = new Date();
    return photos
      .filter((x) => {
        const d = new Date(x.t);
        return d.getDate() === now.getDate() && d.getMonth() === now.getMonth() && d.getFullYear() < now.getFullYear() && !kept.has(x.u);
      })
      .sort((a, b) => b.t - a.t);
  }, [photos, kept]);

  // 32: one tap – only things that are safe to delete
  const safeClean = () => {
    const parts = [
      mediaDupeExtras.length ? `📑 ${mediaDupeExtras.length} עותקים כפולים של תמונות/סרטונים (${P.sizeText(P.sumSize(mediaDupeExtras))})` : '',
      fileDupeExtras.length ? `📑 ${fileDupeExtras.length} קבצים כפולים (${P.sizeText(P.sumSize(fileDupeExtras))})` : '',
      installedApks.length ? `📦 ${installedApks.length} קבצי התקנה של אפליקציות שכבר מותקנות (${P.sizeText(P.sumSize(installedApks))})` : '',
    ].filter(Boolean);
    if (!parts.length) return;
    Alert.alert(
      '✨ נקה הכול בבטחה',
      `רק דברים שבטוח למחוק – תמיד נשאר עותק אחד:\n\n${parts.join('\n')}\n\nתמונות וסרטונים עוברים לסל של הטלפון. קבצים נמחקים לגמרי.`,
      [
        { text: 'ביטול', style: 'cancel' },
        {
          text: `נקה ${P.sizeText(safeBytes)}`,
          onPress: async () => {
            setProg('מנקה…');
            try {
              let freed = 0;
              if (mediaDupeExtras.length && (await GeoAlarm.cleanTrashMedia(mediaDupeExtras.map((x) => x.u)))) {
                removeMedia(mediaDupeExtras.map((x) => x.u));
                freed += P.sumSize(mediaDupeExtras);
              }
              const fl = [...fileDupeExtras, ...installedApks];
              if (fl.length) {
                await GeoAlarm.cleanDeleteFiles(fl.map((f) => f.f));
                S.addSaved(P.sumSize(fl)).then(setStats);
                freed += P.sumSize(fl);
                await loadFiles();
              }
              Alert.alert('✨ נוקה', `פינית ${P.sizeText(freed)}.`);
            } finally {
              setProg(null);
            }
          },
        },
      ]
    );
  };

  // ---------------------------------------------------------------- 1.60.0 actions

  /** runs fn on the list in parts, with progress and ⏹ */
  const inParts = async <T,>(list: T[], size: number, label: string, fn: (part: T[]) => Promise<void>) => {
    stopRef.current = false;
    for (let k = 0; k < list.length && !stopRef.current; k += size) {
      setProg(`${label} ${Math.min(k + size, list.length)} / ${list.length}`);
      await fn(list.slice(k, k + size));
    }
  };

  // 9: videos → 720p, written over the original (Android asks once)
  const shrinkVideos = async (list: CleanMedia[]) => {
    if (!(await GeoAlarm.cleanRequestWrite(list.map((x) => x.u)))) return;
    let saved = 0;
    let fail = 0;
    for (const x of list) {
      const r = await GeoAlarm.cleanVideo(x.u, 0, 0, true);
      if (r < 0) fail++;
      else saved += r;
    }
    S.addSaved(saved).then(setStats);
    setVideos(await GeoAlarm.cleanMedia('video'));
    refreshStorage();
    Alert.alert(
      '🗜️ כווץ',
      `${list.length - fail} סרטונים, נחסכו ${P.sizeText(saved)}. הם באותו מקום, באיכות 720p.${fail ? `\n${fail} לא הצליחו.` : ''}`
    );
  };

  // 3: old big photos → JPEG 82%, same place, EXIF kept
  const oldBig = useMemo(
    () =>
      (photos ?? []).filter(
        (x) => /\.jpe?g$/i.test(x.n) && x.s > 1.5 * 1024 * 1024 && x.t < Date.now() - YEAR && !shrunk.has(x.u) && !S.isProtected(x, prot)
      ),
    [photos, shrunk, prot]
  );
  const compressPhotos = () =>
    Alert.alert(
      '🗜️ כיווץ תמונות ישנות',
      `${oldBig.length} תמונות מעל שנה (${P.sizeText(P.sumSize(oldBig))}) יישמרו באותו מקום באיכות קצת נמוכה – בעין כמעט אין הבדל, וחוסכים בערך שליש.\n\n⚠️ אי אפשר להחזיר את המקור (אם יש גיבוי בגוגל תמונות – שם הוא נשאר). אנדרואיד ישאל פעם אחת אם לאפשר שינוי.`,
      [
        { text: 'ביטול', style: 'cancel' },
        {
          text: 'כווץ',
          onPress: async () => {
            let saved = 0;
            const done = new Set(shrunk);
            try {
              for (let k = 0; k < oldBig.length; k += 500) {
                const part = oldBig.slice(k, k + 500);
                if (!(await GeoAlarm.cleanRequestWrite(part.map((x) => x.u)))) break;
                await inParts(part, 6, `מכווץ… (${k + 1}+)`, async (p) => {
                  saved += await GeoAlarm.cleanCompressPhotos(p.map((x) => x.u));
                  p.forEach((x) => done.add(x.u));
                });
                if (stopRef.current) break;
              }
            } catch (e) {
              Alert.alert('🗜️', errText(e));
            } finally {
              setProg(null);
              setShrunk(done);
              writeJson(SHRUNK_KEY, [...done].slice(-30000));
              S.addSaved(saved).then(setStats);
              refreshStorage();
            }
            Alert.alert('🗜️ כווץ', `נחסכו ${P.sizeText(saved)}.`);
          },
        },
      ]
    );

  // 12: motion photos – the short video inside the photo
  const motionPhotos = async () => {
    if (!motion) {
      const cand = (photos ?? []).filter((x) => /\.jpe?g$/i.test(x.n) && /dcim/i.test(x.p) && !S.isProtected(x, prot));
      const found: { u: string; v: number }[] = [];
      try {
        await inParts(cand, 60, 'מחפש תמונות חיות…', async (p) => {
          found.push(...(await GeoAlarm.cleanMotionScan(p.map((x) => x.u))));
        });
      } finally {
        setProg(null);
      }
      setMotion(found);
      if (!found.length) Alert.alert('🎞️ תמונות חיות', '✨ אין תמונות חיות בטלפון.');
      return;
    }
    if (!motion.length) return;
    const bytes = motion.reduce((n, x) => n + x.v, 0);
    Alert.alert(
      '🎞️ להשאיר רק את התמונה?',
      `ב-${motion.length} תמונות יש סרטון קטן של 1–3 שניות (${P.sizeText(bytes)} ביחד). הסרטונים יימחקו – התמונה עצמה לא משתנה. אנדרואיד ישאל פעם אחת.`,
      [
        { text: 'ביטול', style: 'cancel' },
        {
          text: `פנה ${P.sizeText(bytes)}`,
          onPress: async () => {
            let saved = 0;
            try {
              for (let k = 0; k < motion.length; k += 500) {
                const part = motion.slice(k, k + 500);
                if (!(await GeoAlarm.cleanRequestWrite(part.map((x) => x.u)))) break;
                await inParts(part, 20, 'מנקה…', async (p) => {
                  saved += await GeoAlarm.cleanMotionStrip(p.map((x) => x.u));
                });
              }
            } finally {
              setProg(null);
              setMotion(null);
              S.addSaved(saved).then(setStats);
              refreshStorage();
            }
            Alert.alert('🎞️ נוקה', `נחסכו ${P.sizeText(saved)}.`);
          },
        },
      ]
    );
  };

  // 1: eyes open + smile in the similar groups
  const simGroups = cats.find((c) => c.key === 'similar')?.groups ?? [];
  const facesTodo = simGroups.flat().filter((x) => faces[x.u] === undefined);
  const checkFaces = async () => {
    const out = { ...faces };
    try {
      await inParts(facesTodo, 12, 'מחפש עיניים פתוחות וחיוכים…', async (p) => {
        const r = await GeoAlarm.cleanFaceScores(p.map((x) => x.u));
        p.forEach((x) => (out[x.u] = r[x.u] ?? -1));
      });
    } finally {
      setProg(null);
      setFaces(out);
      writeJson(FACES_KEY, out);
    }
  };

  // 2 + 5: text in photos
  const textTodo = useMemo(() => (photos ?? []).filter((x) => texts[x.u] === undefined && !P.isScreenshot(x)), [photos, texts]);
  const checkTexts = async () => {
    const out = { ...texts };
    try {
      await inParts(textTodo, 20, 'מחפש טקסט בתמונות…', async (p) => {
        const r = await GeoAlarm.cleanTextLines(p.map((x) => x.u));
        p.forEach((x) => (out[x.u] = r[x.u] ?? 0));
      });
    } finally {
      setProg(null);
      setTexts(out);
      writeJson(TEXT_KEY, out);
    }
  };

  // 22: temporary files and leftovers
  const openJunk = async () => {
    setProg('מחפש קבצים זמניים ושאריות…');
    try {
      const j = await GeoAlarm.cleanJunk();
      setJunk(j);
      if (!j.length) Alert.alert('🗑️ קבצים זמניים', '✨ אין כלום למחוק.');
      else
        setFileView({
          title: '🗑️ קבצים זמניים ושאריות',
          hint: 'תמונות ממוזערות ישנות, שאריות של אפליקציות שכבר הוסרו, קבצים זמניים ותיקיות ריקות. בטוח למחוק – מה שצריך נוצר מחדש לבד.',
          list: j,
          pre: j.filter((f) => f.s > 0).map((f) => f.f),
        });
    } finally {
      setProg(null);
    }
  };

  // ✨ requests that wait for "✓ אשר"
  const approve = async (p: AC.PendingClean) => {
    setApproving(p.id);
    try {
      const line = await AC.approvePending(p.id);
      if (line) Alert.alert('✓ בוצע', line);
    } catch (e) {
      Alert.alert('לא הצליח', errText(e));
    } finally {
      setApproving(null);
      reloadAi();
      refreshStorage();
      reloadStats();
      syncAiLink().catch(() => {});
    }
  };
  const reject = async (p: AC.PendingClean) => {
    await AC.rejectPending(p.id);
    reloadAi();
    syncAiLink().catch(() => {});
  };
  const deleteRule = (r: AC.CleanRule) =>
    Alert.alert('📅 למחוק את הכלל?', r.label || r.what, [
      { text: 'ביטול', style: 'cancel' },
      {
        text: 'מחק',
        style: 'destructive',
        onPress: async () => {
          await AC.saveCleanRules(aiRules.filter((x) => x.id !== r.id));
          AC.markCleanDirty();
          reloadAi();
          syncAiLink().catch(() => {});
        },
      },
    ]);
  const restoreLog = async (e: AC.LogEntry) => {
    const n = await AC.restoreTrash(e.trash ?? []);
    AC.markCleanDirty();
    reloadAi();
    refreshStorage();
    Alert.alert('↩ שוחזרו', `${n} קבצים חזרו למקום שלהם.`);
  };
  const trashBytes = trash.reduce((n, e) => n + e.s, 0);

  const folders = useMemo(() => {
    const m = new Map<string, number>();
    for (const x of [...(photos ?? []), ...videos, ...(files ?? [])]) {
      const f = S.folderOf(x);
      if (f) m.set(f, (m.get(f) ?? 0) + 1);
    }
    return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 60);
  }, [photos, videos, files]);
  const toggleProt = (f: string) => {
    const next = prot.includes(f) ? prot.filter((x) => x !== f) : [...prot, f];
    setProt(next);
    S.saveProtected(next);
  };

  const openSwipe = () => {
    if (!photos) return;
    const first: CleanMedia[] = [];
    const seen = new Set<string>();
    const add = (x: CleanMedia) => {
      if (!seen.has(x.u) && !kept.has(x.u)) {
        seen.add(x.u);
        first.push(x);
      }
    };
    const sim = cats.find((c) => c.key === 'similar');
    sim?.groups?.forEach((g) => g.forEach((x) => x.u !== sim.best?.(g) && add(x)));
    cats.find((c) => c.key === 'blurry')?.items?.forEach(add);
    cats.find((c) => c.key === 'shots')?.items?.forEach(add);
    [...photos].sort((a, b) => b.t - a.t).forEach(add);
    setSwipeTitle(undefined);
    setSwipeList(first.filter((x) => !S.isProtected(x, prot)));
  };

  const loadFiles = async () => {
    setProg('קורא קבצים…');
    try {
      const fl = await GeoAlarm.cleanFiles();
      setFiles(fl);
      // 16 + 21: the same file more than once (same size, then same content)
      setProg('מחפש קבצים כפולים…');
      const bySize = new Map<number, CleanFile[]>();
      for (const f of fl) if (f.s > 4096) bySize.set(f.s, [...(bySize.get(f.s) ?? []), f]);
      const cand = [...bySize.values()].filter((g) => g.length > 1).flat();
      const prints: Record<string, string> = {};
      for (let k = 0; k < cand.length; k += 50) Object.assign(prints, await GeoAlarm.cleanFingerprints(cand.slice(k, k + 50).map((f) => f.f)));
      const byPrint = new Map<string, CleanFile[]>();
      for (const f of cand) if (prints[f.f]) byPrint.set(prints[f.f], [...(byPrint.get(prints[f.f]) ?? []), f]);
      setFileDupes([...byPrint.values()].filter((g) => g.length > 1));
    } finally {
      setProg(null);
    }
  };
  const openFiles = async () => {
    if (!allFiles) {
      Alert.alert(
        '📥 הורדות ווואטסאפ',
        'כדי לראות קבצים מחוץ לגלריה (הורדות, הקלטות ומסמכים מוואטסאפ) אנדרואיד דורש "גישה לכל הקבצים". במסך שייפתח – הדלק את המתג לאפליקציה וחזור.',
        [
          { text: 'ביטול', style: 'cancel' },
          { text: 'פתח הגדרה', onPress: () => GeoAlarm.openAllFilesAccess() },
        ]
      );
      return;
    }
    await loadFiles();
    setFilesOpen(true);
  };

  // gmail actions
  const gRun = async (label: string, fn: (p: (t: string) => void) => Promise<void>) => {
    setGProg(label);
    try {
      await fn(setGProg);
    } catch (e) {
      if (e instanceof G.ApiOffError) setApiOff(e.api);
      else Alert.alert('גוגל', errText(e));
    } finally {
      setGProg(null);
    }
  };
  const connect = () => {
    setGuide(false);
    gRun('מתחבר לגוגל…', async () => {
      try {
        await G.connectGoogle();
      } finally {
        setGOn(G.gmailConnected());
        setDOn(G.driveConnected());
      }
    });
  };
  const retryApi = () => {
    if (apiOff === 'drive') loadQuota();
    else loadOld();
  };
  const scanDriveDupes = () => gRun('מחפש קבצים כפולים בדרייב…', async () => setDDupes(await D.duplicateFiles()));
  const emptyMail = (label: 'SPAM' | 'TRASH') =>
    Alert.alert(
      label === 'SPAM' ? '🗑 לרוקן את הספאם?' : '🗑 לרוקן את האשפה של ג׳ימייל?',
      `${label === 'SPAM' ? junkMail?.spam : junkMail?.trash} מיילים יימחקו לגמרי ולא יהיה אפשר להחזיר אותם.\nבפעם הראשונה גוגל תבקש הרשאה מלאה לג׳ימייל (בלעדיה אי אפשר למחוק לגמרי).`,
      [
        { text: 'ביטול', style: 'cancel' },
        {
          text: 'רוקן',
          style: 'destructive',
          onPress: () =>
            gRun('מוחק…', async (p) => {
              const n = await G.emptyLabel(label, (d) => p(`מוחק… ${d}`));
              setJunkMail((j) => j && { ...j, [label === 'SPAM' ? 'spam' : 'trash']: 0 });
              Alert.alert('🗑 נמחקו', `${n} מיילים.`);
            }),
        },
      ]
    );
  // 36: only numbers go to the AI – no photos, no names
  const askAiAdvice = async () => {
    const lines: string[] = [
      `אחסון בטלפון: ${P.sizeText(storage.total)}, פנוי ${P.sizeText(storage.free)}`,
      ...cats.map((c) => `${c.title}: ${countOf(c)} פריטים, אפשר לפנות ${P.sizeText(freeable(c))}`),
    ];
    if (filesV) {
      lines.push(`קבצים בהורדות/וואטסאפ/טלגרם: ${filesV.length}, ${P.sizeText(P.sumSize(filesV))}`);
      lines.push(`קבצים כפולים: ${fileDupeExtras.length}, ${P.sizeText(P.sumSize(fileDupeExtras))}; קבצי התקנה מיותרים: ${installedApks.length}, ${P.sizeText(P.sumSize(installedApks))}`);
      for (const t of S.WA_TYPES) {
        const l = filesV.filter((f) => f.a === 'whatsapp' && t.test(f));
        if (l.length) lines.push(`וואטסאפ ${t.label}: ${l.length}, ${P.sizeText(P.sumSize(l))}`);
      }
    }
    if (dq) lines.push(`חשבון גוגל: ${P.sizeText(dq.usage)} מתוך ${P.sizeText(dq.limit)}, דרייב ${P.sizeText(dq.drive)}, בסל של דרייב ${P.sizeText(dq.trash)}`);
    if (junkMail) lines.push(`ג׳ימייל: ספאם ${junkMail.spam}, אשפה ${junkMail.trash}`);
    for (const g of G.OLD_GROUPS) if (oldCounts[g.key]) lines.push(`ג׳ימייל ${g.label}: ${oldCounts[g.key]}`);
    if (senders) lines.push(`שולחים עם ביטול הרשמה: ${senders.filter((x) => x.unsub).length}; שולחים שלא נפתחים: ${senders.filter((x) => x.count >= 3 && x.unread / x.count >= 0.8).length}`);
    setAiText('⏳ חושב…');
    try {
      setAiText(await aiCleanAdvice(lines));
    } catch (e) {
      setAiText(errText(e));
    }
  };
  const scanDrive = () => gRun('קורא את הקבצים בדרייב…', async () => setDFiles(await D.bigFiles(200)));
  const emptyDriveTrash = () =>
    Alert.alert('🗑 לרוקן את הסל של דרייב?', `${P.sizeText(dq?.trash ?? 0)} יימחקו לגמרי ולא יהיה אפשר להחזיר אותם.`, [
      { text: 'ביטול', style: 'cancel' },
      {
        text: 'רוקן',
        style: 'destructive',
        onPress: () =>
          gRun('מרוקן את הסל…', async () => {
            await D.emptyTrash();
            await loadQuota();
            Alert.alert('🗑 הסל רוקן', 'המקום יתפנה תוך כמה דקות.');
          }),
      },
    ]);
  const scanSenders = () =>
    gRun('קורא מיילים…', async (p) => setSenders(await G.topSenders(1000, (d, t) => p(`קורא מיילים… ${d} / ${t}`))));
  const scanBig = () => gRun('מחפש מיילים כבדים…', async (p) => setBig(await G.bigMails(5, (d, t) => p(`קורא… ${d} / ${t}`))));
  const delOld = (g: (typeof G.OLD_GROUPS)[number]) =>
    Alert.alert(`🗑 ${g.label}`, `למחוק את כל המיילים הישנים בקטגוריה (≈${oldCounts[g.key] ?? 0})?\nמיילים עם כוכב לא נמחקים. הכול עובר לאשפה של ג׳ימייל (30 יום).`, [
      { text: 'ביטול', style: 'cancel' },
      {
        text: 'מחק',
        style: 'destructive',
        onPress: () =>
          gRun('מוצא מיילים…', async (p) => {
            const ids = await G.listIds(g.q, 50000);
            const n = await G.trashIds(ids, (d) => p(`מוחק… ${d} / ${ids.length}`));
            setOldCounts((c) => ({ ...c, [g.key]: 0 }));
            Alert.alert('🗑 נמחקו', `${n} מיילים.`);
          }),
      },
    ]);

  const used = storage.total - storage.free;
  const frac = storage.total ? Math.min(1, used / storage.total) : 0;
  const openCat = cats.find((c) => c.key === open);

  const row = (icon: string, title: string, sub: string, onPress: () => void, disabled = false) => (
    <TouchableOpacity key={title} style={[styles.catRow, disabled && styles.off]} disabled={disabled} onPress={onPress}>
      <Text style={styles.catIcon}>{icon}</Text>
      <View style={{ flex: 1 }}>
        <Text style={styles.catTitle}>{title}</Text>
        <Text style={styles.catSub}>{sub}</Text>
      </View>
      <Text style={styles.chev}>‹</Text>
    </TouchableOpacity>
  );

  return (
    <ScrollView contentContainerStyle={styles.pane} keyboardShouldPersistTaps="handled">
      {/* ✨ 1.61.0: Claude / ChatGPT requests that can't be taken back */}
      {pending.length ? (
        <View style={[styles.card, styles.guideCard]}>
          <Text style={styles.cardTitle}>✨ מחכה לאישור שלך</Text>
          {pending.map((p) => (
            <View key={p.id} style={{ gap: 6 }}>
              <Text style={styles.catTitle}>{p.line}</Text>
              <Text style={styles.catSub}>
                ביקש: {p.by} · {dateText(p.at)} · אי אפשר להחזיר אחרי ביצוע
              </Text>
              <View style={styles.row}>
                <TouchableOpacity style={[styles.btn, approving !== null && styles.off]} disabled={approving !== null} onPress={() => approve(p)}>
                  {approving === p.id ? <ActivityIndicator /> : <Text style={styles.btnText}>✓ אשר</Text>}
                </TouchableOpacity>
                <TouchableOpacity style={[styles.btn, approving !== null && styles.off]} disabled={approving !== null} onPress={() => reject(p)}>
                  <Text style={styles.btnText}>✕ דחה</Text>
                </TouchableOpacity>
              </View>
            </View>
          ))}
        </View>
      ) : null}
      {/* storage */}
      <View style={styles.card}>
        <Text style={styles.cardTitle}>💾 אחסון בטלפון</Text>
        <View style={styles.bar}>
          <View style={[styles.barFill, { width: `${Math.round(frac * 100)}%` }]} />
        </View>
        <Text style={styles.catSub}>
          תפוס {P.sizeText(used)} מתוך {P.sizeText(storage.total)} · פנוי {P.sizeText(storage.free)}
        </Text>
        {totalFree > 0 ? <Text style={styles.freeText}>✨ אפשר לפנות בערך {P.sizeText(totalFree)}</Text> : null}
        {photos ? (
          <View style={{ gap: 6 }}>
            <Text style={styles.scoreBig}>🧽 ציון ניקיון {score}/100</Text>
            {stats && stats.scores.length > 1 ? (
              <View style={styles.scoreRow}>
                {stats.scores.slice(-14).map((x) => (
                  <View key={x.d} style={[styles.scoreBar, { height: Math.max(3, (x.s / 100) * 34) }]} />
                ))}
              </View>
            ) : null}
          </View>
        ) : null}
        {stats?.saved ? <Text style={styles.catSub}>💪 פינית עד היום {P.sizeText(stats.saved)}</Text> : null}
      </View>
      {photos && safeBytes > 0 && !prog ? (
        <TouchableOpacity style={styles.bigBtn} onPress={safeClean}>
          <Text style={styles.bigBtnText}>✨ נקה הכול בבטחה ({P.sizeText(safeBytes)})</Text>
        </TouchableOpacity>
      ) : null}
      {monthInfo && monthInfo.photos + monthInfo.videos > 0 ? (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>📆 החודש</Text>
          <Text style={styles.catSub}>
            צילמת {monthInfo.photos} תמונות{monthInfo.videos ? ` ו-${monthInfo.videos} סרטונים` : ''} ({P.sizeText(monthInfo.size)})
            {monthInfo.extra ? `, ומתוכם ${monthInfo.extra} מיותרים (דומות, כפולות, בטעות, מטושטשות, צילומי מסך, קצרים).` : '. אין כמעט מיותרים 👏'}
          </Text>
        </View>
      ) : null}

      {/* phone */}
      <Text style={styles.section}>📱 הטלפון</Text>
      {prog ? (
        <View style={styles.card}>
          <View style={styles.progRow}>
            <ActivityIndicator />
            <Text style={styles.catSub}>{prog}</Text>
          </View>
          <TouchableOpacity style={styles.btn} onPress={() => (stopRef.current = true)}>
            <Text style={styles.btnText}>⏹ עצור</Text>
          </TouchableOpacity>
        </View>
      ) : !photos ? (
        <View style={styles.card}>
          <TouchableOpacity style={styles.bigBtn} onPress={scan}>
            <Text style={styles.bigBtnText}>🔍 סרוק תמונות וסרטונים</Text>
          </TouchableOpacity>
          <Text style={styles.catSub}>הכול נבדק בטלפון עצמו, שום דבר לא נשלח. סריקה ראשונה יכולה לקחת כמה דקות, אחר כך מהירה.</Text>
        </View>
      ) : (
        <>
          {perm === 'partial' ? (
            <TouchableOpacity style={styles.warn} onPress={() => Linking.openSettings()}>
              <Text style={styles.warnText}>⚠️ נתת גישה רק לחלק מהתמונות. לחץ כאן ובחר "אפשר הכול" כדי לבדוק את כולן.</Text>
            </TouchableOpacity>
          ) : null}
          {cats.map((c) => {
            const n = countOf(c);
            const groups = c.groups ? ` ב-${c.groups.length} קבוצות` : '';
            return row(
              c.title.split(' ')[0],
              c.title.split(' ').slice(1).join(' '),
              n ? `${n}${groups} · אפשר לפנות ${P.sizeText(freeable(c))}` : '✨ אין',
              () => setOpen(c.key),
              !n
            );
          })}
          <TouchableOpacity style={styles.bigBtn} onPress={openSwipe}>
            <Text style={styles.bigBtnText}>👆 עבור על התמונות אחת-אחת</Text>
          </TouchableOpacity>
          {stats ? (
            <Text style={styles.goalLine}>
              🎯 היום {S.swipedToday(stats)}/{S.SWIPE_GOAL}
              {S.liveStreak(stats) ? ` · 🔥 רצף ${S.liveStreak(stats)} ימים` : ''}
            </Text>
          ) : null}
          {onThisDay.length ? (
            <TouchableOpacity
              style={styles.btn}
              onPress={() => {
                setSwipeTitle('📅 היום לפני שנה');
                setSwipeList(onThisDay.filter((x) => !S.isProtected(x, prot)));
              }}
            >
              <Text style={styles.btnText}>📅 היום בשנים קודמות ({onThisDay.length}) – לשמור או למחוק?</Text>
            </TouchableOpacity>
          ) : null}
          {facesTodo.length ? (
            <TouchableOpacity style={styles.btn} onPress={checkFaces}>
              <Text style={styles.btnText}>😊 בדומות: בחר את הטובה לפי עיניים פתוחות וחיוך</Text>
            </TouchableOpacity>
          ) : null}
          {textTodo.length
            ? row('🔍', 'קבלות, מסמכים וברכות', `לחץ לחיפוש טקסט ב-${textTodo.length} תמונות (בטלפון עצמו, אפשר לעצור)`, checkTexts)
            : null}
          {oldBig.length
            ? row('🗜️', 'כיווץ תמונות ישנות', `${oldBig.length} תמונות מעל שנה · חוסך בערך ${P.sizeText(P.sumSize(oldBig) * 0.35)}`, compressPhotos)
            : null}
          {row(
            '🎞️',
            'תמונות חיות',
            motion
              ? motion.length
                ? `${motion.length} · סרטון קטן בתוך התמונה · ${P.sizeText(motion.reduce((n, x) => n + x.v, 0))}`
                : '✨ אין'
              : 'תמונות עם סרטון קצר בפנים – לחץ לבדיקה',
            motionPhotos,
            !!motion && !motion.length
          )}
          <TouchableOpacity style={styles.linkBtn} onPress={scan}>
            <Text style={styles.linkText}>🔄 סרוק שוב</Text>
          </TouchableOpacity>
        </>
      )}
      {row(
        '📥',
        'הורדות ווואטסאפ',
        !allFiles
          ? 'צריך "גישה לכל הקבצים" – לחץ להסבר'
          : files
          ? `${files.length} קבצים · ${P.sizeText(P.sumSize(files))}`
          : 'קבצים שהורדת, הקלטות ומסמכים מוואטסאפ וטלגרם',
        openFiles,
        !!prog
      )}
      {allFiles
        ? row('🗑️', 'קבצים זמניים ושאריות', junk ? `${junk.length} · ${P.sizeText(P.sumSize(junk))}` : 'שאריות של אפליקציות שהוסרו, קבצים זמניים, תיקיות ריקות', openJunk, !!prog)
        : null}
      {row('📲', 'אפליקציות', 'הכי כבדות, ואלה שלא פתחת חודשיים – הסרה בלחיצה', () => setAppsOpen(true))}
      {filesV ? (
        <>
          {installedApks.length
            ? row('📦', 'קבצי התקנה שכבר מותקנים', `${installedApks.length} · ${P.sizeText(P.sumSize(installedApks))} · אפשר למחוק בבטחה`, () =>
                setFileView({ title: '📦 קבצי התקנה שכבר מותקנים', hint: 'האפליקציות כבר מותקנות בטלפון – הקבצים האלה מיותרים.', list: installedApks, pre: installedApks.map((f) => f.f) })
              )
            : null}
          {fileDupesV.length
            ? row('📑', 'קבצים כפולים', `${fileDupeExtras.length} עותקים מיותרים · ${P.sizeText(P.sumSize(fileDupeExtras))}`, () =>
                setFileView({
                  title: '📑 קבצים כפולים',
                  hint: 'אותו קובץ שהגיע כמה פעמים (מכמה קבוצות, או גם בהורדות). מסומנים כולם חוץ מעותק אחד.',
                  list: fileDupesV.flat(),
                  pre: fileDupeExtras.map((f) => f.f),
                })
              )
            : null}
          {(() => {
            const rec = filesV.filter((f) => f.a === 'recordings');
            return rec.length
              ? row('📞', 'הקלטות שיחה', `${rec.length} · ${P.sizeText(P.sumSize(rec))}`, () =>
                  setFileView({ title: '📞 הקלטות שיחה', hint: 'הישנות למטה. לחיצה על ▶ משמיעה.', list: rec })
                )
              : null;
          })()}
          {(() => {
            const wa = filesV.filter((f) => f.a === 'whatsapp');
            if (!wa.length) return null;
            const oldVoice = wa.filter((f) => /WhatsApp Voice Notes/i.test(f.f) && f.m < Date.now() - S.MONTH);
            const stick = wa.filter(S.isStickerOrGif);
            return (
              <>
                <Text style={styles.subSection}>💬 וואטסאפ · {P.sizeText(P.sumSize(wa))}</Text>
                {S.WA_TYPES.map((t) => {
                  const l = wa.filter(t.test);
                  if (!l.length) return null;
                  const sent = l.filter(S.isSent);
                  return row(t.label.split(' ')[0], t.label.split(' ').slice(1).join(' '), `${l.length} · ${P.sizeText(P.sumSize(l))}${sent.length ? ` · מתוכם ששלחת ${sent.length}` : ''}`, () =>
                    setFileView({ title: '💬 ' + t.label, list: l })
                  );
                })}
                {oldVoice.length
                  ? row('🎤', 'הודעות קוליות ישנות', `מעל חודש · ${oldVoice.length} · ${P.sizeText(P.sumSize(oldVoice))}`, () =>
                      setFileView({ title: '🎤 הודעות קוליות מעל חודש', hint: 'כבר מסומנות. לחיצה על ▶ משמיעה.', list: oldVoice, pre: oldVoice.map((f) => f.f) })
                    )
                  : null}
                {stick.length
                  ? row('😀', 'סטיקרים ו-GIF שנשמרו', `${stick.length} · ${P.sizeText(P.sumSize(stick))}`, () => setFileView({ title: '😀 סטיקרים ו-GIF', list: stick }))
                  : null}
              </>
            );
          })()}
        </>
      ) : null}
      {photos ? (
        <TouchableOpacity style={styles.linkBtn} onPress={() => Linking.openURL('https://photos.google.com/settings')}>
          <Text style={styles.linkText}>☁️ לפני שמוחקים: לבדוק שהגיבוי של גוגל תמונות פעיל</Text>
        </TouchableOpacity>
      ) : null}
      {trash.length ? row('🗑', 'הסל של האפליקציה', `${trash.length} קבצים · ${P.sizeText(trashBytes)} · נמחקים לבד אחרי ${AC.TRASH_DAYS} יום`, () => setTrashOpen(true)) : null}
      {aiLog.length || aiRules.length
        ? row('📊', 'מה Claude ו-ChatGPT ניקו', `${aiLog.length} פעולות${aiRules.length ? ` · ${aiRules.length} כללים קבועים` : ''}`, () => setLogOpen(true))
        : null}
      {row('🛡️', 'תיקיות מוגנות', prot.length ? `${prot.length} תיקיות שלא יוצעו אף פעם` : 'תיקיות שאף פעם לא יוצעו למחיקה', () => setProtOpen(true))}

      {/* google: gmail + drive */}
      <Text style={styles.section}>✉️ ג׳ימייל ו-☁️ דרייב</Text>
      {gProg ? (
        <View style={[styles.card, styles.progRow]}>
          <ActivityIndicator />
          <Text style={styles.catSub}>{gProg}</Text>
        </View>
      ) : null}
      {!gOn || !dOn ? (
        <View style={styles.card}>
          <TouchableOpacity style={[styles.bigBtn, !!gProg && styles.off]} disabled={!!gProg} onPress={() => setGuide(true)}>
            <Text style={styles.bigBtnText}>🔗 חבר את ג׳ימייל ודרייב</Text>
          </TouchableOpacity>
          <Text style={styles.catSub}>חיבור אחד לשניהם. הכול נקרא רק בטלפון, ומחיקה עוברת לאשפה של גוגל (30 יום).</Text>
        </View>
      ) : null}
      {apiOff ? (
        <View style={[styles.card, styles.guideCard]}>
          <Text style={styles.cardTitle}>🔧 צריך הפעלה אחת בגוגל ({apiOff === 'gmail' ? 'Gmail' : 'Google Drive'})</Text>
          <Text style={styles.guideStep}>1. לחץ על הכפתור למטה. ייפתח עמוד של גוגל קלאוד (אם מבקשים – התחבר עם החשבון שלך).</Text>
          <Text style={styles.guideStep}>2. בדוק שלמעלה כתוב My Maps Project.</Text>
          <Text style={styles.guideStep}>3. לחץ על הכפתור הכחול "הפעל" (Enable). זה בחינם.</Text>
          <Text style={styles.guideStep}>4. חכה דקה, חזור לכאן ולחץ "✓ הפעלתי, נסה שוב".</Text>
          <TouchableOpacity style={styles.bigBtn} onPress={() => Linking.openURL(API_PAGE[apiOff])}>
            <Text style={styles.bigBtnText}>🔧 פתח את עמוד ההפעלה</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.btn} onPress={retryApi}>
            <Text style={styles.btnText}>✓ הפעלתי, נסה שוב</Text>
          </TouchableOpacity>
        </View>
      ) : null}
      {gOn ? (
        <>
          <Text style={styles.subSection}>✉️ ג׳ימייל</Text>
          {row('📮', 'מי ממלא לי את התיבה', senders ? `${senders.length} שולחים · לחץ לרשימה` : 'השולחים הכי תכופים, מחיקה של הכול והסרה מרשימות', () =>
            senders ? setOpen('senders') : scanSenders().then(() => setOpen('senders')), !!gProg
          )}
          {row('📎', 'מיילים עם קבצים כבדים', big ? `${big.length} מיילים מעל 5 MB` : 'מיילים מעל 5 MB', () =>
            big ? setOpen('big') : scanBig().then(() => setOpen('big')), !!gProg
          )}
          {row('🚫', 'ביטול הרשמה מרוכז', senders ? `${senders.filter((x) => x.unsub).length} ניוזלטרים ורשימות דיוור` : 'כל הניוזלטרים ברשימה אחת, ביטול של כמה ביחד', () =>
            senders ? setOpen('unsub') : scanSenders().then(() => setOpen('unsub')), !!gProg
          )}
          {rulesN ? row('⏰', 'מחיקה אוטומטית', `${rulesN} שולחים · ישנים מ-30 יום נמחקים פעם ביום (משנים ב-📮)`, () => G.runRules(true).then((n) => Alert.alert('⏰ מחיקה אוטומטית', `רץ עכשיו: ${n} מיילים עברו לאשפה.`))) : null}
          {junkMail ? (
            <>
              {(['SPAM', 'TRASH'] as const).map((l) => {
                const n = l === 'SPAM' ? junkMail.spam : junkMail.trash;
                return (
                  <View key={l} style={styles.oldRow}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.catTitle}>{l === 'SPAM' ? '🚯 ספאם' : '🗑 אשפה של ג׳ימייל'}</Text>
                      <Text style={styles.catSub}>{n ? `${n} מיילים · מחיקה לגמרי` : '✨ ריק'}</Text>
                    </View>
                    <TouchableOpacity style={[styles.smallBtn, (!n || !!gProg) && styles.off]} disabled={!n || !!gProg} onPress={() => emptyMail(l)}>
                      <Text style={[styles.btnText, styles.dangerText]}>🗑 רוקן</Text>
                    </TouchableOpacity>
                  </View>
                );
              })}
            </>
          ) : null}
          <Text style={styles.subSection}>🗓️ מיילים ישנים</Text>
          {G.OLD_GROUPS.map((g) => (
            <View key={g.key} style={styles.oldRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.catTitle}>{g.label}</Text>
                <Text style={styles.catSub}>
                  {oldCounts[g.key] === undefined ? '…' : oldCounts[g.key] ? `≈ ${oldCounts[g.key]} מיילים` : '✨ אין'} ·{' '}
                  {({ updates: 'מעל שנתיים', codes: 'מעל חודש', shipping: 'מעל חצי שנה' } as Record<string, string>)[g.key] ?? 'מעל שנה'}
                </Text>
              </View>
              <TouchableOpacity style={[styles.smallBtn, (!oldCounts[g.key] || !!gProg) && styles.off]} disabled={!oldCounts[g.key] || !!gProg} onPress={() => delOld(g)}>
                <Text style={[styles.btnText, styles.dangerText]}>🗑 מחק</Text>
              </TouchableOpacity>
            </View>
          ))}
        </>
      ) : null}
      {dOn ? (
        <>
          <Text style={styles.subSection}>☁️ גוגל דרייב</Text>
          {dq ? (
            <View style={styles.card}>
              <Text style={styles.catTitle}>
                {P.sizeText(dq.usage)} מתוך {dq.limit ? P.sizeText(dq.limit) : 'ללא הגבלה'}
              </Text>
              <View style={[styles.bar, styles.barRow]}>
                <View style={[styles.barFill, { flex: dq.drive - dq.trash > 0 ? dq.drive - dq.trash : 0.0001 }]} />
                <View style={[styles.barOther, { flex: Math.max(0.0001, dq.usage - dq.drive) }]} />
                <View style={[styles.barTrash, { flex: Math.max(0.0001, dq.trash) }]} />
                <View style={{ flex: Math.max(0.0001, (dq.limit || dq.usage) - dq.usage) }} />
              </View>
              <View style={styles.legend}>
                <View style={[styles.barFill, styles.dot]} />
                <Text style={styles.catSub}>דרייב {P.sizeText(Math.max(0, dq.drive - dq.trash))}</Text>
                <View style={[styles.barOther, styles.dot]} />
                <Text style={styles.catSub}>ג׳ימייל ותמונות {P.sizeText(Math.max(0, dq.usage - dq.drive))}</Text>
                <View style={[styles.barTrash, styles.dot]} />
                <Text style={styles.catSub}>בסל {P.sizeText(dq.trash)}</Text>
              </View>
            </View>
          ) : null}
          {row('📦', 'הקבצים הכי גדולים בדרייב', dFiles ? `${dFiles.length} קבצים · לחץ לרשימה` : 'רשימה לפי גודל, בחירה ומחיקה', () =>
            dFiles ? setOpen('drive') : scanDrive().then(() => setOpen('drive')), !!gProg
          )}
          {row('📑', 'קבצים כפולים בדרייב', dDupes ? `${dDupes.reduce((n, g) => n + g.length - 1, 0)} עותקים מיותרים · ${P.sizeText(dDupes.reduce((n, g) => n + g[0].size * (g.length - 1), 0))}` : 'קבצים עם אותו תוכן בדיוק', () =>
            dDupes ? setOpen('ddupes') : scanDriveDupes().then(() => setOpen('ddupes')), !!gProg
          )}
          {row('💻', 'גיבויים של מכשירים ישנים', 'גוגל לא מראה אותם לאפליקציות – פותח את העמוד של גוגל שבו מוחקים', () => Linking.openURL('https://drive.google.com/drive/backups'))}
          {row('🗑', 'רוקן את הסל של דרייב', dq ? (dq.trash ? `${P.sizeText(dq.trash)} בסל · מפנה מקום מיד` : '✨ הסל ריק') : 'מפנה מקום מיד', emptyDriveTrash, !!gProg || !dq?.trash)}
          <View style={[styles.card, styles.guideCard]}>
            <Text style={styles.cardTitle}>💬 גיבוי הוואטסאפ</Text>
            <Text style={styles.catSub}>
              מאז 2024 הגיבוי של וואטסאפ נספר ב-15GB של גוגל. הוא מוסתר – אף אפליקציה אחרת לא יכולה לראות או למחוק אותו. כדי להקטין אותו:
            </Text>
            <Text style={styles.guideStep}>1. בוואטסאפ: ⋮ ← הגדרות ← צ׳אטים ← גיבוי צ׳אטים.</Text>
            <Text style={styles.guideStep}>2. כבה את "כלול סרטונים" (הסרטונים הם רוב הנפח).</Text>
            <Text style={styles.guideStep}>3. לחץ "גיבוי" – הגיבוי החדש והקטן מחליף את הישן.</Text>
            <TouchableOpacity style={styles.btn} onPress={() => Linking.openURL('https://one.google.com/storage')}>
              <Text style={styles.btnText}>📊 מה תופס הכי הרבה בחשבון גוגל</Text>
            </TouchableOpacity>
          </View>
        </>
      ) : null}

      <PopupShell visible={guide} title="🔗 חיבור לג׳ימייל ודרייב" onClose={() => setGuide(false)}
        footer={
          <TouchableOpacity style={[styles.bigBtn, { margin: 12 }]} onPress={connect}>
            <Text style={styles.bigBtnText}>הבנתי, המשך ←</Text>
          </TouchableOpacity>
        }
      >
        <View style={{ gap: 10, padding: 4 }}>
          <Text style={styles.catSub}>ככה זה ייראה – זה לוקח חצי דקה:</Text>
          <Text style={styles.guideStep}>1. ייפתח חלון של גוגל – בחר את החשבון שלך.</Text>
          <Text style={styles.guideStep}>
            2. אם כתוב "האפליקציה לא אומתה" (Google hasn׳t verified this app) – זה בסדר, זו האפליקציה שלך. לחץ למטה על "מתקדם" (Advanced), ואז על "המשך אל יומן ושולחן עבודה".
          </Text>
          <Text style={styles.guideStep}>3. סמן את כל ה-✓ (ג׳ימייל ודרייב) ולחץ "המשך" (Continue).</Text>
          <Text style={styles.guideStep}>4. אם אחרי זה מופיע "צריך הפעלה אחת בגוגל" – יופיע כאן כרטיס עם כפתור והסבר.</Text>
          <Text style={styles.catSub}>שום דבר לא נשלח לשום מקום חוץ מגוגל עצמה. אפשר לבטל בכל רגע ב-myaccount.google.com ← אבטחה ← חיבורים.</Text>
        </View>
      </PopupShell>

      {photos || gOn ? (
        <TouchableOpacity style={[styles.btn, { marginTop: 14 }]} onPress={askAiAdvice}>
          <Text style={styles.btnText}>✨ שאל את ה-AI: מה הכי כדאי למחוק?</Text>
        </TouchableOpacity>
      ) : null}
      {openCat ? <MediaScreen cat={openCat} onClose={() => setOpen(null)} onDeleted={removeMedia} onKeep={keep} /> : null}
      {swipeList ? (
        <SwipeScreen
          list={swipeList}
          title={swipeTitle}
          onClose={() => {
            setSwipeList(null);
            setTimeout(reloadStats, 300);
          }}
          onDeleted={removeMedia}
          onKeep={keep}
        />
      ) : null}
      {filesOpen && filesV ? (
        <FilesScreen
          files={filesV}
          onClose={() => setFilesOpen(false)}
          onDeleted={(b) => {
            S.addSaved(b).then(setStats);
            loadFiles();
          }}
        />
      ) : null}
      {fileView ? (
        <FilesScreen
          files={fileView.list}
          title={fileView.title}
          hint={fileView.hint}
          pre={fileView.pre}
          onClose={() => setFileView(null)}
          onDeleted={(b) => {
            S.addSaved(b).then(setStats);
            setFileView(null);
            setJunk(null);
            refreshStorage();
            loadFiles();
          }}
        />
      ) : null}
      {appsOpen ? <AppsScreen onClose={() => setAppsOpen(false)} /> : null}
      {trashOpen ? (
        <TrashScreen
          onClose={() => setTrashOpen(false)}
          onChanged={() => {
            AC.markCleanDirty();
            reloadAi();
            refreshStorage();
            syncAiLink().catch(() => {});
          }}
        />
      ) : null}
      <PopupShell visible={logOpen} title="📊 מה Claude ו-ChatGPT ניקו" onClose={() => setLogOpen(false)}>
        {aiRules.length ? <Text style={styles.subSection}>📅 כללים קבועים</Text> : null}
        {aiRules.map((r) => (
          <View key={r.id} style={styles.oldRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.catTitle}>{r.label || r.what}</Text>
              <Text style={styles.catSub}>
                מעל {r.older_than_days} ימים · {r.every === 'daily' ? 'כל יום' : 'כל שבוע'} · ביקש: {r.by}
                {r.last ? ` · רץ ${dateText(r.last)}` : ''}
              </Text>
            </View>
            <TouchableOpacity style={styles.smallBtn} onPress={() => deleteRule(r)}>
              <Text style={[styles.btnText, styles.dangerText]}>🗑</Text>
            </TouchableOpacity>
          </View>
        ))}
        {aiLog.length ? <Text style={styles.subSection}>🕘 מה נעשה</Text> : null}
        {[...aiLog]
          .reverse()
          .slice(0, 60)
          .map((e, i) => (
            <View key={e.at + '_' + i} style={styles.oldRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.catTitle}>{e.line}</Text>
                <Text style={styles.catSub}>
                  {e.by} · {dateText(e.at)}
                </Text>
              </View>
              {e.trash?.some((id) => trash.some((t) => t.id === id)) ? (
                <TouchableOpacity style={styles.smallBtn} onPress={() => restoreLog(e)}>
                  <Text style={styles.btnText}>↩ שחזר</Text>
                </TouchableOpacity>
              ) : null}
            </View>
          ))}
      </PopupShell>
      <PopupShell visible={protOpen} title="🛡️ תיקיות מוגנות" onClose={() => setProtOpen(false)}>
        <Text style={styles.catSub}>מה שמסומן לא יוצע אף פעם למחיקה – לא בקטגוריות, לא באחת-אחת ולא בניקוי בלחיצה.</Text>
        {folders.map(([f, n]) => (
          <TouchableOpacity key={f} onPress={() => toggleProt(f)}>
            <Text style={styles.checkLine}>
              {prot.includes(f) ? '☑' : '☐'} {S.folderLabel(f)} · {f} ({n})
            </Text>
          </TouchableOpacity>
        ))}
        {!folders.length ? <Text style={styles.catSub}>קודם סרוק את הטלפון.</Text> : null}
      </PopupShell>
      {open === 'senders' && senders ? <SendersScreen senders={senders} onClose={() => setOpen(null)} /> : null}
      {open === 'big' && big ? <BigMailsScreen mails={big} canDrive={dOn} onClose={() => setOpen(null)} /> : null}
      {open === 'unsub' && senders ? <SendersScreen senders={senders} mode="unsub" onClose={() => setOpen(null)} /> : null}
      {open === 'ddupes' && dDupes ? (
        <DriveFilesScreen
          files={dDupes.flat()}
          title="📑 קבצים כפולים בדרייב"
          hint="אותו תוכן בדיוק. מסומנים כולם חוץ מהעותק הראשון (הישן) בכל קבוצה."
          pre={dDupes.flatMap((g) => g.slice(1).map((f) => f.id))}
          onClose={() => setOpen(null)}
          onTrashed={(ids) => {
            setDDupes((d) => d && d.map((g) => g.filter((f) => !ids.includes(f.id))).filter((g) => g.length > 1));
            loadQuota();
          }}
        />
      ) : null}
      <PopupShell visible={aiText !== null} title="✨ מה הכי כדאי לנקות" onClose={() => setAiText(null)}>
        <Text style={styles.guideStep}>{aiText}</Text>
        <Text style={styles.catSub}>{'\n'}נשלחו רק מספרים – בלי תמונות, שמות קבצים או מיילים.</Text>
      </PopupShell>
      {open === 'drive' && dFiles ? (
        <DriveFilesScreen
          files={dFiles}
          onClose={() => setOpen(null)}
          onTrashed={(ids) => {
            setDFiles((l) => l && l.filter((f) => !ids.includes(f.id)));
            loadQuota();
          }}
        />
      ) : null}
    </ScrollView>
  );
}

// ---------------------------------------------------------------- styles

const makeStyles = (c: Palette) => {
  const white = c.dark ? c.text : c.card; // text on red / dark overlay
  return {
  pane: { padding: 16, paddingTop: 4, paddingBottom: 90, gap: 8 },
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
  hint: { fontSize: 13, color: c.muted, paddingHorizontal: 14, paddingTop: 10, lineHeight: 19 },
  empty: { fontSize: 16, color: c.muted, textAlign: 'center' as const, marginTop: 40 },
  content: { padding: 12, paddingBottom: 30 },
  footer: { padding: 12, gap: 8, backgroundColor: c.card, borderTopWidth: 0.5, borderTopColor: c.border },
  row: { flexDirection: 'row' as const, gap: 8 },
  btn: {
    flex: 1,
    minHeight: 42,
    paddingHorizontal: 8,
    borderRadius: 12,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    backgroundColor: c.bg,
    borderWidth: 1,
    borderColor: c.border,
  },
  smallBtn: {
    minHeight: 38,
    paddingHorizontal: 12,
    borderRadius: 10,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.bg,
  },
  btnText: { fontSize: 13.5, fontWeight: '700' as const, color: c.text, textAlign: 'center' as const },
  dangerText: { color: c.danger },
  off: { opacity: 0.45 },
  bigBtn: {
    backgroundColor: c.accent,
    minHeight: 48,
    borderRadius: 14,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    paddingHorizontal: 10,
  },
  bigBtnText: { color: c.onAccent, fontSize: 16, fontWeight: '800' as const },
  dangerBtn: {
    backgroundColor: c.danger,
    minHeight: 48,
    borderRadius: 14,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    paddingHorizontal: 10,
  },
  dangerBtnText: { color: white, fontSize: 15.5, fontWeight: '800' as const },
  linkBtn: { alignSelf: 'center' as const, padding: 6 },
  linkText: { color: c.link, fontSize: 14, fontWeight: '700' as const },
  card: { backgroundColor: c.card, borderRadius: 16, borderWidth: 1, borderColor: c.cardEdge, padding: 14, gap: 10 },
  cardTitle: { fontSize: 16, fontWeight: '800' as const, color: c.text },
  bar: { height: 12, borderRadius: 6, backgroundColor: c.subtle2, overflow: 'hidden' as const },
  barFill: { height: 12, borderRadius: 6, backgroundColor: c.accent },
  freeText: { fontSize: 14, fontWeight: '700' as const, color: c.okText },
  section: { fontSize: 18, fontWeight: '800' as const, color: c.text, marginTop: 12 },
  subSection: { fontSize: 15, fontWeight: '800' as const, color: c.text2, marginTop: 6 },
  catRow: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 12,
    backgroundColor: c.card,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: c.cardEdge,
    padding: 12,
  },
  oldRow: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 10,
    backgroundColor: c.card,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: c.cardEdge,
    padding: 12,
  },
  catIcon: { fontSize: 26 },
  catTitle: { fontSize: 15.5, fontWeight: '700' as const, color: c.text },
  catSub: { fontSize: 13, color: c.muted, lineHeight: 18 },
  chev: { fontSize: 22, color: c.muted },
  progRow: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 10 },
  warn: { backgroundColor: c.warnBg, borderRadius: 12, padding: 10 },
  warnText: { color: c.warnText, fontSize: 13.5, lineHeight: 19 },
  group: { marginBottom: 16 },
  groupHead: { fontSize: 13, color: c.text2, fontWeight: '700' as const, marginBottom: 6 },
  grid: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: 8 },
  cell: { padding: 3, borderRadius: 10, borderWidth: 2, borderColor: 'transparent', backgroundColor: c.card },
  cellOn: { borderColor: c.danger, backgroundColor: c.dangerSoft },
  thumbEmpty: { backgroundColor: c.subtle2 },
  badgeRow: { flexDirection: 'row' as const, justifyContent: 'space-between' as const, marginTop: 2 },
  cellSize: { fontSize: 11, color: c.text2 },
  bestTag: { fontSize: 11, color: c.okText, fontWeight: '800' as const },
  check: {
    position: 'absolute' as const,
    top: 6,
    left: 6,
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: c.card,
    backgroundColor: c.overlay,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  checkOn: { backgroundColor: c.danger },
  checkText: { color: white, fontWeight: '900' as const, fontSize: 13 },
  moreBtn: { padding: 12, alignItems: 'center' as const },
  previewBg: { flex: 1, backgroundColor: c.overlay, alignItems: 'center' as const, justifyContent: 'center' as const, gap: 12 },
  previewText: { color: white, fontSize: 13, paddingHorizontal: 16, textAlign: 'center' as const },
  swipeArea: { flex: 1, alignItems: 'center' as const, justifyContent: 'center' as const, gap: 18 },
  swipeCard: { backgroundColor: c.card, borderRadius: 18, borderWidth: 1, borderColor: c.cardEdge, padding: 10, alignItems: 'center' as const },
  swipeInfo: { fontSize: 13, color: c.text2, marginTop: 6 },
  stamp: {
    position: 'absolute' as const,
    top: 24,
    fontSize: 24,
    fontWeight: '900' as const,
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 10,
    borderWidth: 3,
    overflow: 'hidden' as const,
  },
  stampDel: { right: 20, color: c.danger, borderColor: c.danger, backgroundColor: c.card },
  stampKeep: { left: 20, color: c.success, borderColor: c.success, backgroundColor: c.card },
  swipeBtns: { flexDirection: 'row' as const, gap: 28 },
  roundBtn: {
    width: 62,
    height: 62,
    borderRadius: 31,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    backgroundColor: c.card,
    borderWidth: 2,
    borderColor: c.border,
  },
  roundDel: { borderColor: c.danger },
  roundKeep: { borderColor: c.success },
  roundText: { fontSize: 26, color: c.text },
  chips: { flexGrow: 0, marginTop: 8 },
  chipsIn: { paddingHorizontal: 12, gap: 8 },
  chip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 16, backgroundColor: c.subtle, borderWidth: 1, borderColor: c.border },
  chipOn: { backgroundColor: c.accent, borderColor: c.accent },
  chipText: { fontSize: 13.5, color: c.text, fontWeight: '600' as const },
  chipTextOn: { color: c.onAccent },
  fileRow: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 10,
    padding: 10,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: 'transparent',
    backgroundColor: c.card,
    marginBottom: 6,
  },
  fileCheck: { fontSize: 20, color: c.text },
  fileName: { fontSize: 14.5, fontWeight: '700' as const, color: c.text },
  fileSub: { fontSize: 12.5, color: c.muted, marginTop: 2 },
  center: { alignItems: 'center' as const, justifyContent: 'center' as const },
  fileIcon: { fontSize: 24 },
  playBadge: {
    position: 'absolute' as const,
    bottom: 3,
    left: 3,
    fontSize: 12,
    color: white,
    backgroundColor: c.overlay,
    borderRadius: 8,
    paddingHorizontal: 5,
    overflow: 'hidden' as const,
  },
  driveThumb: { width: 52, height: 52, borderRadius: 8 },
  guideCard: { borderColor: c.accent, borderWidth: 2 },
  guideStep: { fontSize: 14, color: c.text, lineHeight: 21 },
  barRow: { flexDirection: 'row' as const },
  legend: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, alignItems: 'center' as const, gap: 6 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  barOther: { height: 12, backgroundColor: c.primary },
  barTrash: { height: 12, backgroundColor: c.danger },
  goalLine: { fontSize: 15, fontWeight: '800' as const, color: c.text, textAlign: 'center' as const, marginTop: 8 },
  scoreRow: { flexDirection: 'row' as const, alignItems: 'flex-end' as const, gap: 3, height: 34 },
  scoreBar: { flex: 1, borderRadius: 3, backgroundColor: c.accent },
  scoreBig: { fontSize: 22, fontWeight: '900' as const, color: c.text },
  checkLine: { fontSize: 15, color: c.text, paddingVertical: 8 },
  senderRow: { backgroundColor: c.card, borderRadius: 14, borderWidth: 1, borderColor: c.cardEdge, padding: 12, marginBottom: 8, gap: 6 },
};
};
