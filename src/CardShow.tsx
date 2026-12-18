import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Image, PixelRatio, ScrollView, Text, TouchableOpacity, View, useWindowDimensions } from 'react-native';
import { PaneModal as Modal } from './perf';
import { DocEntry, GeoAlarm, PreviewPic } from '../modules/geo-alarm';
import { Palette, useThemedStyles } from './theme';

const MAX_PAGES = 6;

/**
 * 📱 Showing a card at a counter / to a police officer (1.51.0): full screen, full brightness, the screen
 * stays on, swipe between the sides / pages, 🔄 turns it sideways to show it bigger.
 */
export default function CardShow({ entry, onClose }: { entry: DocEntry | null; onClose: () => void }) {
  const styles = useThemedStyles(makeStyles);
  const { width, height } = useWindowDimensions();
  const [pics, setPics] = useState<(PreviewPic | null)[] | null>(null);
  const [page, setPage] = useState(0);
  const [turned, setTurned] = useState(false);

  useEffect(() => {
    if (!entry) return;
    let alive = true;
    setPics(null);
    setPage(0);
    setTurned(false);
    GeoAlarm.setFullBrightness(true);
    GeoAlarm.keepScreenOn(true);
    (async () => {
      const px = Math.min(2200, Math.max(width, height) * PixelRatio.get());
      if (entry.mime.includes('pdf')) {
        const n = Math.min(MAX_PAGES, await GeoAlarm.pdfPageCount(entry.uri));
        const list: (PreviewPic | null)[] = [];
        for (let i = 0; i < n; i++) list.push(await GeoAlarm.renderPdfPage(entry.uri, i, px, entry.modified || 0));
        if (alive) setPics(list);
      } else {
        const p = await GeoAlarm.previewImage(entry.uri, px, entry.modified || 0);
        if (alive) setPics([p]);
      }
    })();
    return () => {
      alive = false;
      GeoAlarm.setFullBrightness(false);
      GeoAlarm.keepScreenOn(false);
    };
  }, [entry?.uri]);

  if (!entry) return null;

  const boxW = width;
  const boxH = height - 130;
  const fit = (p: PreviewPic) => {
    // turned: the picture's width runs along the screen's height
    const pw = turned ? p.height : p.width;
    const ph = turned ? p.width : p.height;
    const s = Math.min((boxW - 16) / pw, (boxH - 16) / ph);
    const w = (turned ? ph : pw) * s;
    const h = (turned ? pw : ph) * s;
    return { width: w, height: h };
  };
  const shown = (pics ?? []).filter(Boolean) as PreviewPic[];

  return (
    <Modal visible animationType="fade" onRequestClose={onClose}>
      <View style={styles.root}>
        <View style={styles.header}>
          <TouchableOpacity onPress={onClose} hitSlop={14}>
            <Text style={styles.hBtn}>✕</Text>
          </TouchableOpacity>
          <Text style={styles.title} numberOfLines={1}>
            {entry.name.replace(/\.[^.]+$/, '')}
          </Text>
          <TouchableOpacity onPress={() => setTurned((t) => !t)} hitSlop={14} style={styles.turnBtn}>
            <Text style={styles.turnText}>🔄 סובב</Text>
          </TouchableOpacity>
        </View>
        {pics === null ? (
          <ActivityIndicator size="large" style={{ marginTop: 80 }} />
        ) : !shown.length ? (
          <Text style={styles.msg}>לא ניתן להציג את הקובץ.</Text>
        ) : (
          <ScrollView
            horizontal
            pagingEnabled
            showsHorizontalScrollIndicator={false}
            onMomentumScrollEnd={(e) => setPage(Math.round(Math.abs(e.nativeEvent.contentOffset.x) / boxW))}
          >
            {shown.map((p, i) => {
              const sz = fit(p);
              return (
                <View key={i} style={[styles.slide, { width: boxW, height: boxH }]}>
                  <Image
                    source={{ uri: p.uri }}
                    style={{
                      width: sz.width,
                      height: sz.height,
                      transform: turned ? [{ rotate: '90deg' }] : [],
                    }}
                    resizeMode="contain"
                  />
                </View>
              );
            })}
          </ScrollView>
        )}
        {shown.length > 1 ? (
          <Text style={styles.pager}>
            {page + 1} / {shown.length} · החלק לצד השני
          </Text>
        ) : null}
      </View>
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
  hBtn: { fontSize: 24, color: c.text, fontWeight: '800' as const },
  title: { flex: 1, fontSize: 17, fontWeight: '800' as const, color: c.text },
  turnBtn: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, backgroundColor: c.subtle },
  turnText: { fontSize: 14, fontWeight: '700' as const, color: c.text },
  slide: { alignItems: 'center' as const, justifyContent: 'center' as const },
  msg: { fontSize: 15, color: c.muted, textAlign: 'center' as const, marginTop: 60 },
  pager: { fontSize: 14, color: c.muted, textAlign: 'center' as const, paddingVertical: 10 },
});
