import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Image, Text, TouchableOpacity, View, useWindowDimensions } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { PaneModal as Modal } from './perf';
import { DocEntry, GeoAlarm, PreviewPic } from '../modules/geo-alarm';
import { Palette, useThemedStyles } from './theme';
import DragGrid from './DragGrid';

/** Pages shown (and editable) – a longer file is edited in its first pages only. */
const MAX_PAGES = 60;

/**
 * 📑 Pages of a PDF (1.51.0): tap marks a page, long-press + drag changes the order.
 * "🗑 מחק מסומנים" takes the marked pages out, "📤 הוצא לקובץ חדש" sends the marked pages to a new file,
 * "✓ שמור" writes the new order into the file. The parent does the writing (onSave / onExtract).
 */
export default function DocPages({
  entry,
  onClose,
  onSave,
  onExtract,
}: {
  entry: DocEntry | null;
  onClose: () => void;
  /** the pages to keep, 0-based, in the new order */
  onSave: (e: DocEntry, order: number[]) => Promise<void>;
  /** the marked pages, in the shown order */
  onExtract: (e: DocEntry, pages: number[]) => Promise<void>;
}) {
  const styles = useThemedStyles(makeStyles);
  const { width } = useWindowDimensions();
  const [count, setCount] = useState(0);
  const [pics, setPics] = useState<(PreviewPic | null)[]>([]);
  const [order, setOrder] = useState<number[]>([]);
  const [sel, setSel] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!entry) return;
    let alive = true;
    setCount(0);
    setPics([]);
    setOrder([]);
    setSel(new Set());
    setLoading(true);
    (async () => {
      const n = await GeoAlarm.pdfPageCount(entry.uri);
      if (!alive) return;
      if (n <= 0) {
        setLoading(false);
        Alert.alert('📑 עמודים', 'לא הצלחתי לפתוח את הקובץ (אולי הוא מוגן בסיסמה).');
        onClose();
        return;
      }
      const shown = Math.min(n, MAX_PAGES);
      setCount(n);
      setOrder(Array.from({ length: shown }, (_, i) => i));
      const list: (PreviewPic | null)[] = Array(shown).fill(null);
      setLoading(false);
      for (let i = 0; i < shown; i++) {
        const p = await GeoAlarm.renderPdfPage(entry.uri, i, 300, Date.now());
        if (!alive) return;
        list[i] = p;
        if (i % 3 === 2 || i === shown - 1) setPics([...list]);
      }
    })();
    return () => {
      alive = false;
    };
  }, [entry?.uri]);

  const cols = 3;
  const cell = Math.floor((width - 24 - (cols - 1) * 10) / cols);
  const items = useMemo(() => order.map((i) => ({ id: String(i) })), [order]);

  const toggle = useCallback((i: number) => {
    setSel((s) => {
      const n = new Set(s);
      if (n.has(i)) n.delete(i);
      else n.add(i);
      return n;
    });
  }, []);

  const renderItem = useCallback(
    (t: { id: string }) => {
      const i = Number(t.id);
      const p = pics[i];
      const on = sel.has(i);
      const pos = order.indexOf(i) + 1;
      const h = p ? Math.round(((cell - 12) * p.height) / p.width) : Math.round((cell - 12) * 1.41);
      return (
        <TouchableOpacity style={[styles.page, on && styles.pageOn]} onPress={() => toggle(i)} activeOpacity={0.8}>
          {p ? (
            <Image source={{ uri: p.uri }} style={{ width: cell - 12, height: Math.min(h, (cell - 12) * 1.6) }} resizeMode="contain" />
          ) : (
            <View style={[styles.pageEmpty, { width: cell - 12, height: (cell - 12) * 1.41 }]}>
              <ActivityIndicator />
            </View>
          )}
          <Text style={[styles.pageNum, on && styles.pageNumOn]}>
            {on ? '✓ ' : ''}
            {pos}
            {pos !== i + 1 ? ` (היה ${i + 1})` : ''}
          </Text>
        </TouchableOpacity>
      );
    },
    [pics, sel, order, cell, styles]
  );

  if (!entry) return null;

  const onMove = (fromId: string, toId: string) =>
    setOrder((o) => {
      const from = o.indexOf(Number(fromId));
      const to = o.indexOf(Number(toId));
      if (from < 0 || to < 0 || from === to) return o;
      const next = o.slice();
      const [it] = next.splice(from, 1);
      next.splice(to, 0, it);
      return next;
    });

  const marked = order.filter((i) => sel.has(i));
  const changed = order.length !== Math.min(count, MAX_PAGES) || order.some((v, k) => v !== k);

  const removeMarked = () => {
    if (!marked.length) return;
    if (marked.length >= order.length) {
      Alert.alert('📑 עמודים', 'אי אפשר למחוק את כל העמודים. כדי למחוק את כל הקובץ: ⋮ ← מחיקה.');
      return;
    }
    setOrder((o) => o.filter((i) => !sel.has(i)));
    setSel(new Set());
  };

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };

  const save = () =>
    run(async () => {
      // pages after the first MAX_PAGES (not shown) stay at the end, as they were
      const rest = Array.from({ length: Math.max(0, count - MAX_PAGES) }, (_, k) => MAX_PAGES + k);
      await onSave(entry, [...order, ...rest]);
    });

  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <GestureHandlerRootView style={styles.root}>
        <View style={styles.header}>
          <TouchableOpacity onPress={onClose} hitSlop={12}>
            <Text style={styles.hBtn}>✕</Text>
          </TouchableOpacity>
          <Text style={styles.title} numberOfLines={1}>
            📑 עמודים · {entry.name}
          </Text>
        </View>
        <Text style={styles.hint}>
          לחיצה על עמוד מסמנת אותו. לחיצה ארוכה וגרירה על עמוד אחר משנה את הסדר.
          {count > MAX_PAGES ? `\nמוצגים ${MAX_PAGES} העמודים הראשונים מתוך ${count}.` : ''}
        </Text>
        {loading ? (
          <ActivityIndicator style={{ marginTop: 30 }} />
        ) : (
          <DragGrid
            items={items}
            group={() => 'all'}
            renderItem={renderItem}
            onMove={onMove}
            contentStyle={styles.content}
            gridStyle={styles.grid}
            cellStyle={{ width: cell }}
          />
        )}
        <View style={styles.footer}>
          <View style={styles.row}>
            <TouchableOpacity
              style={[styles.btn, (!marked.length || busy) && styles.off]}
              disabled={!marked.length || busy}
              onPress={removeMarked}
            >
              <Text style={[styles.btnText, styles.danger]}>🗑 מחק מסומנים{marked.length ? ` (${marked.length})` : ''}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.btn, (!marked.length || busy) && styles.off]}
              disabled={!marked.length || busy}
              onPress={() => run(() => onExtract(entry, marked))}
            >
              <Text style={styles.btnText}>📤 הוצא לקובץ חדש{marked.length ? ` (${marked.length})` : ''}</Text>
            </TouchableOpacity>
          </View>
          <TouchableOpacity style={[styles.bigBtn, (!changed || busy) && styles.off]} disabled={!changed || busy} onPress={save}>
            {busy ? <ActivityIndicator color={styles.bigBtnText.color} /> : <Text style={styles.bigBtnText}>✓ שמור</Text>}
          </TouchableOpacity>
        </View>
      </GestureHandlerRootView>
    </Modal>
  );
}

const makeStyles = (c: Palette) => ({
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
  title: { flex: 1, fontSize: 16, fontWeight: '800' as const, color: c.text },
  hint: { fontSize: 13, color: c.muted, paddingHorizontal: 14, paddingTop: 10, lineHeight: 19 },
  content: { padding: 12, paddingBottom: 30 },
  grid: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: 10 },
  page: {
    alignItems: 'center' as const,
    padding: 5,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: c.border,
    backgroundColor: c.card,
  },
  pageOn: { borderColor: c.accent, backgroundColor: c.subtle },
  pageEmpty: { alignItems: 'center' as const, justifyContent: 'center' as const, backgroundColor: c.subtle },
  pageNum: { fontSize: 13, color: c.text, fontWeight: '700' as const, marginTop: 4 },
  pageNumOn: { color: c.accent },
  footer: { padding: 12, gap: 8, backgroundColor: c.card, borderTopWidth: 0.5, borderTopColor: c.border },
  row: { flexDirection: 'row' as const, gap: 8 },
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
  danger: { color: c.danger },
  off: { opacity: 0.45 },
  bigBtn: {
    backgroundColor: c.accent,
    minHeight: 48,
    borderRadius: 14,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  bigBtnText: { color: c.onAccent, fontSize: 16, fontWeight: '800' as const },
});
