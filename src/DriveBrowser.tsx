import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, SafeAreaView, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { PaneModal as Modal } from './perf';
import * as FileSystem from 'expo-file-system';
import { DocEntry, GeoAlarm } from '../modules/geo-alarm';
import { useAppStyles } from './appStyles';
import { useTheme } from './theme';
import { API, api, hasReadScope, requestReadScope, token } from './driveBackup';
import { DocFolder, isDriveUri } from './storage';
import DocPreview from './DocPreview';

/**
 * "My Drive" inside the documents tab: browse, search and open the files that are already in Google Drive
 * (read only), and save a copy into a folder on the phone. Needs the extra "see all of Drive" permission,
 * asked the first time this screen opens.
 */

interface DriveItem {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  modifiedTime?: string;
}

type View_ = 'my' | 'shared' | 'recent';
const FOLDER = 'application/vnd.google-apps.folder';

/** Google's own formats can't be downloaded as they are: they're exported. */
const EXPORT: Record<string, { mime: string; ext: string }> = {
  'application/vnd.google-apps.document': { mime: 'application/pdf', ext: 'pdf' },
  'application/vnd.google-apps.spreadsheet': { mime: 'application/pdf', ext: 'pdf' },
  'application/vnd.google-apps.presentation': { mime: 'application/pdf', ext: 'pdf' },
  'application/vnd.google-apps.drawing': { mime: 'application/pdf', ext: 'pdf' },
};

const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/'/g, "\\'");

function icon(m: string) {
  if (m === FOLDER) return '📁';
  if (m.includes('pdf')) return '📕';
  if (m.startsWith('image/')) return '🖼️';
  if (m.includes('spreadsheet') || m.includes('excel') || m.includes('csv')) return '📊';
  if (m.includes('presentation') || m.includes('powerpoint')) return '📽️';
  if (m.includes('document') || m.includes('word') || m.startsWith('text/')) return '📄';
  if (m.startsWith('video/')) return '🎬';
  if (m.startsWith('audio/')) return '🎵';
  return '📎';
}

function sizeText(s?: string) {
  const n = Number(s ?? 0);
  if (!n) return '';
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

function dateText(iso?: string) {
  if (!iso) return '';
  const d = new Date(iso);
  return `${d.getDate()}.${d.getMonth() + 1}.${String(d.getFullYear()).slice(2)}`;
}

export default function DriveBrowser({
  visible,
  onClose,
  folders,
  onSaved,
}: {
  visible: boolean;
  onClose: () => void;
  /** the phone folders a copy can be saved into */
  folders: DocFolder[];
  onSaved: () => void;
}) {
  const styles = useAppStyles();
  const c = useTheme();
  const [allowed, setAllowed] = useState<boolean | null>(null);
  const [view, setView] = useState<View_>('my');
  const [path, setPath] = useState<{ id: string; name: string }[]>([{ id: 'root', name: 'הדרייב שלי' }]);
  const [q, setQ] = useState('');
  const [items, setItems] = useState<DriveItem[]>([]);
  const [next, setNext] = useState<string | undefined>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [preview, setPreview] = useState<DocEntry | null>(null);
  const [saveItem, setSaveItem] = useState<DriveItem | null>(null);
  const req = useRef(0);

  useEffect(() => {
    if (visible) setAllowed(hasReadScope());
  }, [visible]);

  const query = useCallback(() => {
    const search = q.trim();
    if (search.length >= 2) return { q: `name contains '${esc(search)}' and trashed=false`, order: 'folder,modifiedTime desc' };
    if (view === 'shared') return { q: 'sharedWithMe and trashed=false', order: 'folder,modifiedTime desc' };
    if (view === 'recent') return { q: `trashed=false and mimeType != '${FOLDER}'`, order: 'viewedByMeTime desc' };
    const here = path[path.length - 1].id;
    return { q: `'${here}' in parents and trashed=false`, order: 'folder,name' };
  }, [q, view, path]);

  const load = useCallback(
    async (more = false) => {
      const my = ++req.current;
      setLoading(true);
      setError('');
      try {
        const t = await token();
        const { q: qq, order } = query();
        const fields = 'nextPageToken,files(id,name,mimeType,size,modifiedTime)';
        const page = more && next ? `&pageToken=${encodeURIComponent(next)}` : '';
        const r = await api(
          `/files?q=${encodeURIComponent(qq)}&orderBy=${encodeURIComponent(order)}&pageSize=100&fields=${encodeURIComponent(fields)}&supportsAllDrives=true&includeItemsFromAllDrives=true${page}`,
          t
        );
        const j = await r.json();
        if (my !== req.current) return;
        const list = ((j.files ?? []) as DriveItem[]).filter((f) => !f.mimeType.startsWith('application/vnd.google-apps.') || f.mimeType === FOLDER || EXPORT[f.mimeType]);
        setItems((cur) => (more ? [...cur, ...list] : list));
        setNext(j.nextPageToken);
      } catch (e: any) {
        if (my === req.current) setError(e?.message ?? 'לא הצלחתי לקרוא מהדרייב.');
      } finally {
        if (my === req.current) setLoading(false);
      }
    },
    [query, next]
  );

  // reload when the place or the search changes (search waits for typing to stop)
  useEffect(() => {
    if (!visible || !allowed) return;
    const t = setTimeout(() => load(false), q.trim().length >= 2 ? 450 : 0);
    return () => clearTimeout(t);
  }, [visible, allowed, view, path, q]); // eslint-disable-line react-hooks/exhaustive-deps

  const allow = async () => {
    try {
      await requestReadScope();
      setAllowed(true);
    } catch (e: any) {
      Alert.alert('הדרייב לא חובר', e?.message ?? '');
    }
  };

  /** Downloads (or exports) a file into the cache. Returns its local uri and type. */
  const download = async (f: DriveItem): Promise<{ uri: string; mime: string; name: string } | null> => {
    const exp = EXPORT[f.mimeType];
    const name = exp ? `${f.name}.${exp.ext}` : f.name;
    const clean = name.replace(/[\\/:*?"<>|]/g, '_');
    const dir = `${FileSystem.cacheDirectory}drive/`;
    await FileSystem.makeDirectoryAsync(dir, { intermediates: true }).catch(() => {});
    const dest = `${dir}${f.id}-${clean}`;
    const url = exp
      ? `${API}/files/${f.id}/export?mimeType=${encodeURIComponent(exp.mime)}`
      : `${API}/files/${f.id}?alt=media&supportsAllDrives=true`;
    setBusy(`⬇️ מוריד את "${f.name}"…`);
    try {
      const t = await token();
      const r = await FileSystem.downloadAsync(url, dest, { headers: { Authorization: `Bearer ${t}` } });
      if (r.status < 200 || r.status >= 300) {
        await FileSystem.deleteAsync(dest, { idempotent: true }).catch(() => {});
        throw new Error(r.status === 403 && exp ? 'הקובץ גדול מדי לייצוא מגוגל.' : `שגיאה מגוגל דרייב (${r.status}).`);
      }
      return { uri: r.uri, mime: exp ? exp.mime : f.mimeType || 'application/octet-stream', name: clean };
    } catch (e: any) {
      Alert.alert('ההורדה נכשלה', e?.message ?? '');
      return null;
    } finally {
      setBusy('');
    }
  };

  const openFile = async (f: DriveItem) => {
    const d = await download(f);
    if (!d) return;
    if (d.mime.includes('pdf') || d.mime.startsWith('image/')) {
      setPreview({ uri: d.uri, name: d.name, mime: d.mime, isDir: false, size: Number(f.size ?? 0), modified: Date.parse(f.modifiedTime ?? '') || Date.now() });
      return;
    }
    openExternal(d.uri, d.mime);
  };

  const openExternal = async (uri: string, mime: string) => {
    try {
      const cu = await FileSystem.getContentUriAsync(uri);
      if (!GeoAlarm.openDocument(cu, mime)) Alert.alert('אין אפליקציה שפותחת את הקובץ הזה');
    } catch {
      Alert.alert('לא הצלחתי לפתוח את הקובץ');
    }
  };

  const shareLocal = async (uri: string, mime: string) => {
    try {
      GeoAlarm.shareDocument(await FileSystem.getContentUriAsync(uri), mime);
    } catch {}
  };

  const saveTo = async (f: DriveItem, folder: DocFolder) => {
    setSaveItem(null);
    const d = await download(f);
    if (!d) return;
    setBusy('💾 שומר…');
    const out = await GeoAlarm.copyIntoFolder(d.uri, folder.uri, d.name, d.mime);
    setBusy('');
    if (out) {
      onSaved();
      Alert.alert('נשמר ✓', `"${d.name}" נשמר בתיקייה "${folder.name}" בטלפון.`);
    } else Alert.alert('השמירה נכשלה', 'לא הצלחתי לשמור בתיקייה הזו.');
  };

  const openFolder = (f: DriveItem) => {
    const inside = q.trim().length < 2 && view === 'my';
    setQ('');
    setView('my');
    setPath(inside ? [...path, { id: f.id, name: f.name }] : [{ id: 'root', name: 'הדרייב שלי' }, { id: f.id, name: f.name }]);
  };

  const phoneFolders = folders.filter((f) => !isDriveUri(f.uri));
  const searching = q.trim().length >= 2;

  const tab = (key: View_, label: string) => (
    <TouchableOpacity
      key={key}
      style={[styles.chip, styles.chipSpaced, view === key && !searching && styles.chipActive]}
      onPress={() => {
        setQ('');
        setView(key);
        if (key === 'my') setPath([{ id: 'root', name: 'הדרייב שלי' }]);
      }}
    >
      <Text style={[styles.chipText, view === key && !searching && styles.chipTextActive]}>{label}</Text>
    </TouchableOpacity>
  );

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={[styles.safe, { paddingTop: 8 }]}>
        <View style={[styles.cardHeaderRow, { paddingHorizontal: 16 }]}>
          <Text style={styles.sectionTitle}>☁️ גוגל דרייב</Text>
          <TouchableOpacity onPress={onClose} hitSlop={12}>
            <Text style={styles.closeX}>✕</Text>
          </TouchableOpacity>
        </View>

        {allowed === false ? (
          <View style={{ padding: 16 }}>
            <Text style={styles.label}>לראות ולפתוח את הקבצים שכבר יש לך בדרייב</Text>
            <Text style={styles.hintText}>
              כדי להציג כאן את כל הקבצים והתיקיות שלך בגוגל דרייב, צריך לאשר לאפליקציה גישה לקריאה בלבד. האפליקציה לא משנה ולא מוחקת שום דבר בדרייב. גוגל עשויה להציג אזהרה שהאפליקציה לא אומתה: לחץ "מתקדם" ← "המשך".
            </Text>
            <TouchableOpacity style={[styles.greenBtnWide, { marginTop: 12 }]} onPress={allow}>
              <Text style={styles.whiteBtnText}>אשר גישה לדרייב</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <View style={{ flex: 1, paddingHorizontal: 16 }}>
            <View style={[styles.chipsWrapRow, { marginBottom: 6 }]}>
              {tab('my', 'הדרייב שלי')}
              {tab('shared', 'שותפו איתי')}
              {tab('recent', 'אחרונים')}
            </View>
            <TextInput
              style={styles.input}
              placeholder="🔍 חיפוש בכל הדרייב"
              placeholderTextColor={c.muted}
              value={q}
              onChangeText={setQ}
            />
            {view === 'my' && !searching && path.length > 1 ? (
              <View style={[styles.crumbRow, { flexWrap: 'wrap' }]}>
                {path.map((p, i) => (
                  <React.Fragment key={p.id}>
                    {i > 0 ? <Text style={styles.crumbSep}> › </Text> : null}
                    {i < path.length - 1 ? (
                      <TouchableOpacity onPress={() => setPath(path.slice(0, i + 1))}>
                        <Text style={styles.crumbLink}>{p.name}</Text>
                      </TouchableOpacity>
                    ) : (
                      <Text style={styles.crumbCurrent}>{p.name}</Text>
                    )}
                  </React.Fragment>
                ))}
              </View>
            ) : null}
            {busy ? <Text style={styles.hintText}>{busy}</Text> : null}
            {error ? (
              <View style={styles.warnBox}>
                <Text style={styles.warnText}>{error}</Text>
              </View>
            ) : null}
            <FlatList
              data={items}
              keyExtractor={(f) => f.id}
              onEndReachedThreshold={0.4}
              onEndReached={() => next && !loading && load(true)}
              ListEmptyComponent={
                loading ? <ActivityIndicator style={styles.spinner} color={c.accent} /> : !error ? <Text style={styles.emptyText}>אין כאן קבצים.</Text> : null
              }
              ListFooterComponent={loading && items.length ? <ActivityIndicator style={styles.spinner} color={c.accent} /> : null}
              renderItem={({ item: f }) => {
                const isFolder = f.mimeType === FOLDER;
                return (
                  <TouchableOpacity
                    style={styles.videoItem}
                    onPress={() => (isFolder ? openFolder(f) : openFile(f))}
                    onLongPress={() => !isFolder && setSaveItem(f)}
                  >
                    <Text style={{ fontSize: 24 }}>{icon(f.mimeType)}</Text>
                    <View style={styles.flex1}>
                      <Text style={styles.itemTitle} numberOfLines={2}>
                        {f.name}
                      </Text>
                      <Text style={styles.itemSub}>{[dateText(f.modifiedTime), sizeText(f.size)].filter(Boolean).join(' · ')}</Text>
                    </View>
                    {!isFolder ? (
                      <TouchableOpacity onPress={() => setSaveItem(f)} hitSlop={10} style={styles.iconBtn}>
                        <Text style={styles.iconBtnText}>💾</Text>
                      </TouchableOpacity>
                    ) : (
                      <Text style={styles.chevron}>‹</Text>
                    )}
                  </TouchableOpacity>
                );
              }}
            />
            <Text style={styles.hintText}>לחיצה על קובץ פותחת אותו. 💾 שומר עותק בתיקייה בטלפון. קבצי Google Docs, Sheets ו-Slides נפתחים כ-PDF.</Text>
          </View>
        )}

        {/* choose a phone folder for the copy */}
        <Modal visible={!!saveItem} transparent animationType="fade" onRequestClose={() => setSaveItem(null)}>
          <TouchableOpacity activeOpacity={1} style={styles.backdrop} onPress={() => setSaveItem(null)}>
            <View style={[styles.popup, styles.popupWhite]}>
              <Text style={styles.popupTitle}>💾 לשמור את "{saveItem?.name}" ב…</Text>
              {phoneFolders.length ? (
                phoneFolders.map((fo) => (
                  <TouchableOpacity key={fo.uri} style={styles.menuItem} onPress={() => saveItem && saveTo(saveItem, fo)}>
                    <Text style={styles.menuItemText}>📁 {fo.name}</Text>
                  </TouchableOpacity>
                ))
              ) : (
                <Text style={styles.hintText}>עוד אין תיקייה בטלפון. צור אחת במסך המסמכים ("📁 צור תיקייה") ונסה שוב.</Text>
              )}
              {saveItem ? (
                <TouchableOpacity style={styles.menuItem} onPress={() => { const f = saveItem; setSaveItem(null); openFile(f); }}>
                  <Text style={styles.menuItemText}>👁️ רק לפתוח</Text>
                </TouchableOpacity>
              ) : null}
            </View>
          </TouchableOpacity>
        </Modal>

        <DocPreview
          entry={preview}
          onClose={() => setPreview(null)}
          onOpenExternal={(e) => openExternal(e.uri, e.mime)}
          onShare={(e) => shareLocal(e.uri, e.mime)}
          onMenu={() => {
            const p = preview;
            setPreview(null);
            const f = items.find((x) => p && p.uri.includes(x.id));
            if (f) setSaveItem(f);
          }}
        />
      </SafeAreaView>
    </Modal>
  );
}
