import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { setShortcutGroup } from './shortcuts';
import {
  ActivityIndicator,
  Alert,
  AppState,
  FlatList,
  Image,
  ScrollView,
  Share,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import * as FileSystem from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';
import * as Sharing from 'expo-sharing';
import * as Clipboard from 'expo-clipboard';
import {
  TRASH_DAYS,
  TRASH_WARN_BYTES,
  TrashItem,
  daysLeft,
  deleteForever,
  emptyTrash,
  loadTrash,
  moveToTrash,
  purgeTrash,
  restoreFromTrash,
  trashSize,
} from './trash';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { DocEntry, GeoAlarm, PreviewPic, SharedFile } from '../modules/geo-alarm';
import DocPages from './DocPages';
import CardShow from './CardShow';
import { rememberDocText } from './docText';
import { Palette, cardShadow, useTheme, useThemedStyles } from './theme';
import { PopupShell, confirm } from './ui';
import { docIcon } from './docLinks';
import { displayYMD, pickDate } from './pickers';
import { canLock, ensureUnlocked } from './lock';
import { cancelRing, scheduleReminder } from './rings';
import { refreshMorning } from './morning';
import { PendingFile, SavedDoc, scanAndSave, scanName, useSaveDocs } from './SaveDocs';
import DocSign from './DocSign';
import { connectDrive, loadDriveBackup, saveDriveBackup } from './driveBackup';
import DriveBrowser from './DriveBrowser';
import { BackupFolder, docsDriveFolderName, listBackupFolders, restoreBackupFolder, syncDocFiles } from './driveFiles';
import { OcrSuggestion, suggestFromText } from './ocrSuggest';
import { AI_SETUP_MSG, AiDocSummary, aiAvailable, aiDocAsk, aiDocName, aiDocSummary, aiTranslate } from './aiTools';
import DocPreview from './DocPreview';
import CleanPane from './clean/CleanPane';
import {
  DATE_FILTERS,
  DateFilter,
  ME,
  PersonalSlot,
  addMonths,
  addYear,
  allTags,
  fullKey,
  moneyText,
  passesDate,
  personName,
  setFamilyInfo,
  slotOf,
  slotsFor,
  splitKey,
} from './docInfo';
import {
  DocFolder,
  DocLink,
  DocMeta,
  DocBill,
  DocFamily,
  DocWarranty,
  RecentDoc,
  loadDocFamily,
  saveDocFamily,
  localDateString,
  Task,
  loadDocFolders,
  loadDocMeta,
  loadDocRecent,
  loadDocView,
  isDriveUri,
  loadDocBase,
  saveDocBase,
  loadDriveAsked,
  saveDriveAsked,
  loadPersonalHidden,
  metaEmpty,
  savePersonalHidden,
  loadScanQuality,
  loadDocOrder,
  saveDocOrder,
  ScanQuality,
  saveScanQuality,
  loadTasks,
  newId,
  saveDocFolders,
  saveDocMeta,
  saveDocRecent,
  saveDocView,
  saveTasks,
} from './storage';

// ---------------------------------------------------------------- helpers

/** The phone's "Documents" folder: the folder picker opens there (not on the last place, e.g. Google Drive). */
const DOCUMENTS_URI = 'content://com.android.externalstorage.documents/tree/primary%3ADocuments';
const DRIVE_PICK_TEXT =
  'בתיקייה בגוגל דרייב הטלפון לא מרשה לאפליקציה לשמור או ליצור תיקיות.\n\nבחר תיקייה בטלפון. כדי שהקבצים יהיו גם בדרייב: "📁 צור תיקייה" ← "בטלפון + גם בגוגל דרייב".';

type TypeFilter = 'all' | 'pdf' | 'image' | 'word' | 'excel' | 'other';
const FILTERS: [TypeFilter, string][] = [
  ['all', 'הכל'],
  ['pdf', '📕 PDF'],
  ['image', '🖼️ תמונות'],
  ['word', '📄 Word'],
  ['excel', '📊 Excel'],
  ['other', '📎 אחר'],
];

function typeOf(mime: string): Exclude<TypeFilter, 'all'> {
  const m = mime || '';
  if (m.includes('pdf')) return 'pdf';
  if (m.startsWith('image/')) return 'image';
  if (m.includes('sheet') || m.includes('excel') || m.includes('csv')) return 'excel';
  if (m.includes('word') || m.includes('wordprocessing') || m.includes('msword') || m.includes('opendocument.text') || m.startsWith('text/'))
    return 'word';
  return 'other';
}

const TYPE_COLORS: Record<Exclude<TypeFilter, 'all'>, string> = {
  pdf: '#E5484D',
  image: '#3E8EF7',
  word: '#2B5FD9',
  excel: '#1F9D55',
  other: '#8E8E93',
};

function passes(f: TypeFilter, mime: string, isDir: boolean) {
  if (f === 'all') return true;
  if (isDir) return false;
  return typeOf(mime) === f;
}

/** PDFs and pictures open in the app's own quick preview; other files in another app. */
const canPreview = (mime: string) => mime.includes('pdf') || mime.startsWith('image/');

function sizeText(n: number): string {
  if (!n) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

function hash(s: string) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(16);
}
const QUALITY_LABEL: Record<ScanQuality, string> = {
  small: 'קטן (לוואטסאפ ומייל)',
  normal: 'רגיל',
  high: 'גבוה (כתב קטן)',
  original: 'מקורי, בלי שיפור',
};

type Rect = { x: number; y: number; w: number; h: number };
const inRect = (r: Rect, x: number, y: number) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;

const docRingId = (uri: string) => `doc:${hash(uri)}`;

function daysUntil(ymd: string) {
  const [y, m, d] = ymd.split('-').map(Number);
  const target = new Date(y, m - 1, d).getTime();
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.round((target - today.getTime()) / 86_400_000);
}

function expiryText(ymd: string) {
  const n = daysUntil(ymd);
  if (n < 0) return { text: `פג תוקף לפני ${-n} ימים`, bad: true };
  if (n === 0) return { text: 'פג תוקף היום', bad: true };
  if (n <= 30) return { text: `בתוקף עוד ${n} ימים`, bad: true };
  return { text: `בתוקף עד ${displayYMD(ymd)}`, bad: false };
}

async function scheduleExpiry(uri: string, meta: DocMeta) {
  const id = docRingId(uri);
  cancelRing(id);
  if (!meta.expiry || !meta.remindDays || meta.archived) return false;
  const [y, m, d] = meta.expiry.split('-').map(Number);
  const at = new Date(y, m - 1, d - meta.remindDays, 9, 0, 0).getTime();
  return scheduleReminder({
    id,
    title: meta.renewYearly ? `🔁 חידוש שנתי: ${meta.name}` : `⏰ תוקף מסמך: ${meta.name}`,
    body: `התוקף מסתיים ב-${displayYMD(meta.expiry)} (בעוד ${meta.remindDays} ימים)`,
    silent: false,
    once: { at },
  });
}

/** 1.51.0: a bill's reminder – the day before at 9:00 (or the day itself, when the day before passed). */
const billRingId = (uri: string) => `${docRingId(uri)}:bill`;
async function scheduleBill(uri: string, meta: DocMeta | undefined) {
  const id = billRingId(uri);
  cancelRing(id);
  const b = meta?.bill;
  if (!meta || !b?.due || b.paid || meta.archived) return false;
  const [y, m, d] = b.due.split('-').map(Number);
  const spec = (day: number) => ({
    id,
    title: `💳 לתשלום: ${meta.name.replace(/\.[^.]+$/, '')}`,
    body: `${b.amount ? `${moneyText(b.amount)} ` : ''}עד ${displayYMD(b.due!)}`,
    silent: false,
    once: { at: new Date(y, m - 1, day, 9, 0, 0).getTime() },
  });
  return (await scheduleReminder(spec(d - 1))) || (await scheduleReminder(spec(d)));
}

/** Thumbnails are cached for the whole session. */
const thumbCache = new Map<string, string | null>();

function Thumb({ e, size, styles, locked }: { e: DocEntry; size: number; styles: ReturnType<typeof makeStyles>; locked?: boolean }) {
  const key = `${e.uri}|${e.modified}`;
  const [uri, setUri] = useState<string | null | undefined>(thumbCache.get(key));
  const t = typeOf(e.mime);
  useEffect(() => {
    if (locked || e.isDir || (t !== 'image' && t !== 'pdf') || thumbCache.has(key)) return;
    let alive = true;
    GeoAlarm.documentThumbnail(e.uri, e.mime, 320, e.modified || 0).then((r) => {
      thumbCache.set(key, r);
      if (alive) setUri(r);
    });
    return () => {
      alive = false;
    };
  }, [key, locked]);
  if (locked)
    return (
      <View style={[styles.thumbIcon, { width: size, height: size }]}>
        <Text style={{ fontSize: size * 0.42 }}>🔒</Text>
      </View>
    );
  if (uri) return <Image source={{ uri }} style={[styles.thumbImg, { width: size, height: size }]} resizeMode="cover" />;
  return (
    <View style={[styles.thumbIcon, { width: size, height: size }]}>
      <Text style={{ fontSize: size * 0.42 }}>{docIcon(e.mime, e.isDir)}</Text>
    </View>
  );
}

// ---------------------------------------------------------------- component

interface Props {
  dataVersion: number;
  notes: { id: string; title: string }[];
  onAttachToNote: (noteId: string, link: DocLink) => void;
  /** files shared into the app from WhatsApp / mail…, waiting to be saved */
  incoming?: SharedFile[] | null;
  onIncomingDone?: () => void;
  /** the tab is on screen (it stays mounted in the background after the first visit) */
  active?: boolean;
  /** 1.51.0: long-press on the app icon → scan / personal file / show the ID card */
  shortcut?: { id: string; at: number } | null;
}

function DocsTab({ dataVersion, notes, onAttachToNote, incoming, onIncomingDone, active = true, shortcut }: Props) {
  const c = useTheme();
  const styles = useThemedStyles(makeStyles);
  const [folders, setFolders] = useState<DocFolder[]>([]);
  const [driveOpen, setDriveOpen] = useState(false);
  const [path, setPath] = useState<DocFolder[]>([]); // browsing stack
  const [entries, setEntries] = useState<DocEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [broken, setBroken] = useState(false);
  const [search, setSearch] = useState('');
  // 1.56.0: "🧹 ניקוי" side of the tab (phone + Gmail). Mounted on first visit, then kept (scan results stay).
  const [cleanMode, setCleanMode] = useState(false);
  const [cleanSeen, setCleanSeen] = useState(false);
  const [results, setResults] = useState<DocEntry[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [sortBy, setSortBy] = useState<'name' | 'date' | 'size' | 'manual'>('name');
  const [dateFilter, setDateFilter] = useState<DateFilter>('all');
  // documents stage C
  const [preview, setPreview] = useState<DocEntry | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [listView, setListView] = useState<
    { kind: 'archive' } | { kind: 'tag'; tag: string } | { kind: 'warranty' } | null
  >(null);
  const [personalOpen, setPersonalOpen] = useState(false);
  const [personalHidden, setPersonalHidden] = useState<string[]>([]);
  const [dupes, setDupes] = useState<DocEntry[][] | null>(null);
  const [noteText, setNoteText] = useState('');
  const [newTag, setNewTag] = useState('');
  const [order, setOrder] = useState<Record<string, string[]>>({});
  const [filter, setFilter] = useState<TypeFilter>('all');
  const [view, setView] = useState<'list' | 'grid'>('list');
  const [meta, setMeta] = useState<Record<string, DocMeta>>({});
  const [recent, setRecent] = useState<RecentDoc[]>([]);
  const [menu, setMenu] = useState<DocEntry | null>(null);
  const [panel, setPanel] = useState<
    | 'menu'
    | 'rename'
    | 'expiry'
    | 'link'
    | 'rotate'
    | 'pages'
    | 'protect'
    | 'note'
    | 'tags'
    | 'personal'
    | 'ocr'
    | 'ai'
    | 'text'
    | 'mark'
    | 'bill'
    | 'warranty'
  >('menu');
  // ---------- 1.51.0 ----------
  const [pagesDoc, setPagesDoc] = useState<DocEntry | null>(null); // 📑 page editor
  const [showDoc, setShowDoc] = useState<DocEntry | null>(null); // 📱 full screen at a counter
  const [family, setFamily] = useState<DocFamily>({ people: [], custom: [] });
  setFamilyInfo(family);
  const [who, setWho] = useState<string>(ME); // whose personal file is shown
  const [newSlot, setNewSlot] = useState<{ label: string; expires: boolean } | null>(null);
  const [newPerson, setNewPerson] = useState<string | null>(null);
  const [pickWho, setPickWho] = useState<string>(ME); // menu → "add to the personal file": for whom
  const [docTextView, setDocTextView] = useState<string | null | undefined>(undefined);
  const [markFor, setMarkFor] = useState('');
  const [marked, setMarked] = useState<{ uri: string; mime: string; pic: PreviewPic | null } | null>(null);
  const [billAmount, setBillAmount] = useState('');
  const [billDue, setBillDue] = useState<string | undefined>(undefined);
  const [warProduct, setWarProduct] = useState('');
  const [warMonths, setWarMonths] = useState(12);
  const [warBought, setWarBought] = useState(localDateString());
  const [restore, setRestore] = useState<{ list?: BackupFolder[]; err?: string; busy?: string } | null>(null);
  const [password, setPassword] = useState('');
  // recycle bin
  const [trash, setTrash] = useState<TrashItem[]>([]);
  const [trashOpen, setTrashOpen] = useState(false);
  // locked documents are hidden until the user asks to see them (fingerprint)
  const [showLocked, setShowLocked] = useState(false);
  const saver = useSaveDocs();
  const [renameText, setRenameText] = useState('');
  const [selected, setSelected] = useState<Set<string> | null>(null); // multi-select
  const [newFolder, setNewFolder] = useState<string | null>(null); // name being typed
  const [newFolderDrive, setNewFolderDrive] = useState(true); // home: also copy the new folder to Google Drive
  const [scanBusy, setScanBusy] = useState(false);
  const [quality, setQuality] = useState<ScanQuality>('normal');
  const [qualityPick, setQualityPick] = useState(false);
  // move to…
  const [moveItems, setMoveItems] = useState<DocEntry[] | null>(null);
  const [movePath, setMovePath] = useState<DocFolder[]>([]);
  const [moveDirs, setMoveDirs] = useState<DocEntry[] | null>(null);
  // drag & drop
  const [drag, setDrag] = useState<{ e: DocEntry; x: number; y: number } | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const rootRef = useRef<View>(null);
  const rootPos = useRef({ x: 0, y: 0 });
  const targetRefs = useRef<Record<string, View | null>>({});
  const targetRects = useRef<Record<string, Rect>>({});
  const busyMove = useRef(false);
  const [width, setWidth] = useState(360);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    loadDocFolders().then(setFolders);
    loadDocMeta().then(setMeta);
    loadDocRecent().then(setRecent);
    loadDocView().then(setView);
    loadScanQuality().then(setQuality);
    loadDocOrder().then(setOrder);
    purgeTrash().then(setTrash);
    loadPersonalHidden().then(setPersonalHidden);
    loadDocFamily().then(setFamily);
    setPath([]);
  }, [dataVersion]);

  // hide the locked documents again when the app goes to the background
  useEffect(() => {
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'background') setShowLocked(false);
    });
    return () => sub.remove();
  }, []);

  const hidden = (uri: string) => (!showLocked && !!meta[uri]?.locked) || (!showArchived && !!meta[uri]?.archived);
  const revealLocked = async () => {
    if (await ensureUnlocked('הצגת מסמכים נעולים')) setShowLocked(true);
  };

  const current = path[path.length - 1];

  const refresh = useCallback(async () => {
    if (!current) return;
    setLoading(true);
    const list = await GeoAlarm.listDocuments(current.uri);
    setLoading(false);
    if (list === null) {
      setBroken(true);
      setEntries([]);
    } else {
      setBroken(false);
      setEntries(list);
    }
  }, [current]);

  useEffect(() => {
    setSearch('');
    setResults(null);
    setSelected(null);
    refresh();
  }, [refresh]);

  // Coming back to the tab: pick up folders added from a task/note scan and changes made to the files
  // outside the app – quietly, without a loading spinner.
  const wasActive = useRef(active);
  useEffect(() => {
    if (active && !wasActive.current) {
      loadDocFolders().then(setFolders);
      loadDocRecent().then(setRecent);
      if (current)
        GeoAlarm.listDocuments(current.uri).then((list) => {
          if (list) setEntries(list);
        });
    }
    wasActive.current = active;
  }, [active]);

  // Global search (home screen): all connected folders, including sub-folders.
  useEffect(() => {
    if (current) return;
    if (searchTimer.current) clearTimeout(searchTimer.current);
    const q = search.trim();
    if (q.length < 2) {
      setResults(null);
      setSearching(false);
      return;
    }
    setSearching(true);
    searchTimer.current = setTimeout(async () => {
      const r = await GeoAlarm.searchDocuments(
        folders.map((f) => f.uri),
        q,
        300
      );
      setResults(r);
      setSearching(false);
    }, 450);
  }, [search, current, folders]);

  // the latest meta, so that quick changes in a row (tags…) don't overwrite each other
  const metaRef = useRef(meta);
  metaRef.current = meta;
  const updateMeta = async (uri: string, patch: Partial<DocMeta> | null, base?: { name: string; mime: string; size?: number }) => {
    const next = { ...metaRef.current };
    let out: DocMeta | undefined;
    if (patch !== null) {
      out = { ...(next[uri] ?? { name: base?.name ?? '', mime: base?.mime ?? '' }), ...patch };
      if (base?.size) out.size = base.size;
    }
    if (!out || metaEmpty(out)) delete next[uri];
    else next[uri] = out;
    metaRef.current = next;
    setMeta(next);
    await saveDocMeta(next);
    return out;
  };

  const rememberOpen = async (e: DocEntry) => {
    const next = [{ uri: e.uri, name: e.name, mime: e.mime, at: Date.now() }, ...recent.filter((r) => r.uri !== e.uri)].slice(0, 20);
    setRecent(next);
    await saveDocRecent(next);
  };

  const openEntry = async (e: DocEntry) => {
    if (selected && !e.isDir) {
      const s = new Set(selected);
      if (s.has(e.uri)) s.delete(e.uri);
      else s.add(e.uri);
      setSelected(s);
      return;
    }
    if (e.isDir) {
      setPath([...path, { uri: e.uri, name: e.name }]);
      return;
    }
    if (meta[e.uri]?.locked && !(await ensureUnlocked('פתיחת מסמך נעול'))) return;
    if (canPreview(e.mime)) {
      setPreview(e);
      rememberOpen(e);
      return;
    }
    openExternal(e);
  };

  const openExternal = (e: DocEntry) => {
    if (!GeoAlarm.openDocument(e.uri, e.mime)) {
      Alert.alert('לא ניתן לפתוח', 'הקובץ לא נמצא (אולי הוזז או נמחק), או שאין אפליקציה שפותחת אותו.');
      return;
    }
    rememberOpen(e);
  };

  // ---------- folders ----------
  const connectFolder = async () => {
    try {
      const r = await FileSystem.StorageAccessFramework.requestDirectoryPermissionsAsync(DOCUMENTS_URI);
      if (!r.granted) return;
      if (isDriveUri(r.directoryUri)) {
        GeoAlarm.releaseFolder(r.directoryUri);
        Alert.alert('☁️ תיקייה בגוגל דרייב', DRIVE_PICK_TEXT);
        return;
      }
      if (folders.some((f) => f.uri === r.directoryUri)) {
        Alert.alert('כבר מחוברת', 'התיקייה הזו כבר מופיעה ברשימה.');
        return;
      }
      const next = [...folders, { uri: r.directoryUri, name: GeoAlarm.documentFolderName(r.directoryUri) }];
      setFolders(next);
      saveDocFolders(next);
    } catch {
      Alert.alert('שגיאה', 'לא הצלחתי לחבר את התיקייה.');
    }
  };

  /** The phone folder that "📁 צור תיקייה" creates folders in. First time: the phone's picker, opened on "Documents". */
  const phoneBase = async (): Promise<string | null> => {
    const saved = await loadDocBase();
    if (saved && !isDriveUri(saved)) return saved;
    // a phone folder the user connected himself (not one created here: those have "/document/" in the address)
    const own = folders.find((f) => !isDriveUri(f.uri) && !f.uri.includes('/document/'));
    if (own) {
      saveDocBase(own.uri);
      return own.uri;
    }
    const go = await new Promise<boolean>((resolve) =>
      Alert.alert(
        '📁 פעם ראשונה בלבד',
        'הטלפון יפתח עכשיו את התיקייה "Documents" (מסמכים).\n\nלחץ למטה על "שימוש בתיקייה הזו" ואז על "אישור".\n\nמאז כל תיקייה חדשה נוצרת בלחיצה אחת.',
        [
          { text: 'ביטול', style: 'cancel', onPress: () => resolve(false) },
          { text: 'המשך', onPress: () => resolve(true) },
        ],
        { cancelable: true, onDismiss: () => resolve(false) }
      )
    );
    if (!go) return null;
    try {
      const r = await FileSystem.StorageAccessFramework.requestDirectoryPermissionsAsync(DOCUMENTS_URI);
      if (!r.granted) return null;
      if (isDriveUri(r.directoryUri)) {
        GeoAlarm.releaseFolder(r.directoryUri);
        Alert.alert('☁️ תיקייה בגוגל דרייב', DRIVE_PICK_TEXT);
        return null;
      }
      saveDocBase(r.directoryUri);
      return r.directoryUri;
    } catch {
      Alert.alert('שגיאה', 'לא הצלחתי לפתוח את התיקיות של הטלפון.');
      return null;
    }
  };

  const createFolder = async () => {
    const name = (newFolder ?? '').trim().replace(/[\\/:*?"<>|]/g, '');
    if (!name) return;
    if (current && entries.some((e) => e.isDir && e.name === name)) {
      Alert.alert('תיקייה חדשה', `כבר יש כאן תיקייה בשם "${name}".`);
      return;
    }
    if (!current && folders.some((f) => f.name === name)) {
      Alert.alert('תיקייה חדשה', `כבר יש תיקייה בשם "${name}".`);
      return;
    }
    const wantDrive = !current && newFolderDrive;
    setNewFolder(null);
    const parent = current ? current.uri : await phoneBase();
    if (!parent) return;
    const uri = await GeoAlarm.createFolder(parent, name);
    if (!uri) {
      Alert.alert('תיקייה חדשה', 'לא הצלחתי ליצור את התיקייה. נסה שוב, ואם זה חוזר – ספר לי.');
      return;
    }
    if (current) {
      refresh();
      return;
    }
    // home: the new folder is shown in the main list as a folder of its own
    const next = [...folders, { uri, name, drive: wantDrive }];
    setFolders(next);
    saveDocFolders(next);
    if (!wantDrive) {
      Alert.alert('נוצרה ✓', `התיקייה "${name}" נוצרה בטלפון.`);
      return;
    }
    let cfg = await loadDriveBackup();
    if (!cfg.enabled) {
      try {
        cfg = await connectDrive();
      } catch (e: any) {
        Alert.alert(
          'נוצרה ✓ (בטלפון)',
          `התיקייה "${name}" נוצרה בטלפון, אבל החיבור לגוגל דרייב לא הצליח: ${e?.message ?? ''}\n\nאפשר להתחבר אחר כך בהגדרות ← גיבוי לגוגל דרייב, והתיקייה תועתק לבד.`
        );
        return;
      }
    }
    if (cfg.files === false) await saveDriveBackup({ ...cfg, files: true });
    syncDocFiles(true).catch(() => {});
    Alert.alert(
      'נוצרה ✓',
      `התיקייה "${name}" נוצרה בטלפון, וכל מה שתשים בה יועתק לבד לגוגל דרייב, לתיקייה "${docsDriveFolderName}/${name}".`
    );
  };

  const startNewFolder = () => {
    setNewFolderDrive(true);
    setNewFolder('');
  };

  // a folder picked inside Google Drive: the phone lets apps only read there – say so once and offer to remove it
  useEffect(() => {
    const drive = folders.filter((f) => isDriveUri(f.uri));
    if (!drive.length) return;
    let gone = false;
    loadDriveAsked().then((asked) => {
      const f = drive.find((x) => !asked.includes(x.uri));
      if (!f || gone) return;
      saveDriveAsked([...asked, f.uri]);
      Alert.alert(
        '☁️ תיקייה מהדרייב',
        `התיקייה "${f.name}" נמצאת בגוגל דרייב. משם הטלפון מרשה רק להסתכל על קבצים, ולא לשמור או ליצור תיקיות.\n\nבמקומה: לחץ "📁 צור תיקייה" ובחר "בטלפון וגם בגוגל דרייב".\n\nלהסיר אותה מהרשימה? (שום קובץ לא יימחק.)`,
        [
          { text: 'השאר לצפייה', style: 'cancel' },
          {
            text: 'הסר מהרשימה',
            onPress: () => {
              GeoAlarm.releaseFolder(f.uri);
              setFolders((cur) => {
                const next = cur.filter((x) => x.uri !== f.uri);
                saveDocFolders(next);
                return next;
              });
            },
          },
        ]
      );
    });
    return () => {
      gone = true;
    };
  }, [folders]);

  const disconnect = (f: DocFolder) => {
    confirm('ניתוק תיקייה', `לנתק את "${f.name}"? הקבצים עצמם לא יימחקו.`, 'נתק', () => {
      GeoAlarm.releaseFolder(f.uri);
      const next = folders.filter((x) => x.uri !== f.uri);
      setFolders(next);
      saveDocFolders(next);
      setPath([]);
    });
  };

  // ---------- scanning / new PDFs ----------
  const afterSaved = (saved: SavedDoc[] | null, what: string, quiet = false) => {
    if (!saved || !saved.length) return;
    // 🧾 marked "receipt with a warranty" in the save window
    saved.forEach((d) => d.warranty && setWarranty(d, d.warranty));
    refresh();
    const rec = [
      ...saved.map((d, i) => ({ ...d, at: Date.now() - i })),
      ...recent.filter((r) => !saved.some((d) => d.uri === r.uri)),
    ].slice(0, 20);
    setRecent(rec);
    saveDocRecent(rec);
    if (quiet) return;
    if (saved.length > 1) {
      Alert.alert('נשמר ✓', `${saved.length} קבצים נשמרו.`);
      return;
    }
    const d = saved[0];
    const entry: DocEntry = { uri: d.uri, name: d.name, mime: d.mime, isDir: false, size: 0, modified: Date.now() };
    Alert.alert('נשמר ✓', `${what} "${d.name}" נשמר.`, [
      { text: 'סגור', style: 'cancel' },
      { text: 'פעולות נוספות', onPress: () => openMenu(entry) },
      { text: 'פתח', onPress: () => GeoAlarm.openDocument(d.uri, d.mime) },
    ]);
  };

  const scan = async (card = false) => {
    const d = await scanAndSave(saver, current, undefined, { card, receipt: !card });
    if (!d) return;
    if (offerSuggest(d, d.suggest, 'נשמר ✓')) afterSaved([d], 'הסריקה', true);
    else afterSaved([d], card ? 'הכרטיס' : 'הסריקה');
  };

  /** Photos from the gallery, in the order picked, into one PDF. */
  const pickImages = async (): Promise<PendingFile[] | null> => {
    const r = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsMultipleSelection: true,
      orderedSelection: true,
      selectionLimit: 30,
      quality: 1,
    });
    if (r.canceled || !r.assets?.length) return null;
    return r.assets.map((a, i) => ({ src: a.uri, name: a.fileName || `תמונה ${i + 1}.jpg`, mime: a.mimeType || 'image/jpeg' }));
  };

  const imagesToPdf = async () => {
    const imgs = await pickImages();
    if (!imgs) return;
    const pdf = await saver.busy('⏳ בונה PDF מהתמונות…', () =>
      GeoAlarm.combinePdf(imgs.map((f) => f.src), imgs.map((f) => f.mime), quality === 'original' ? 'normal' : quality)
    );
    if (!pdf) {
      Alert.alert('תמונות ל-PDF', 'לא הצלחתי לבנות את הקובץ.');
      return;
    }
    const saved = await saver.ask({
      title: `🖼️ ${imgs.length === 1 ? 'תמונה' : `${imgs.length} תמונות`} ל-PDF`,
      files: [{ src: pdf, name: scanName().replace('סריקה', 'תמונות') + '.pdf', mime: 'application/pdf' }],
      folder: current,
      receipt: true,
    });
    afterSaved(saved, 'הקובץ');
  };

  /** Adds scanned pages / photos at the end of an existing PDF (the file itself is rewritten). */
  const addPages = async (e: DocEntry, from: 'scan' | 'gallery') => {
    closeMenu();
    let extra: PendingFile[] | null = null;
    if (from === 'scan') {
      try {
        const r = await saver.busy('⏳ משפר את הדפים הסרוקים…', () => GeoAlarm.scanDocument(quality));
        if (r) extra = [{ src: r.uri, name: 'scan.pdf', mime: 'application/pdf' }];
      } catch (err: any) {
        Alert.alert('סריקת מסמך', 'הסורק לא זמין בטלפון: ' + (err?.message ?? ''));
        return;
      }
    } else extra = await pickImages();
    if (!extra) return;
    const ok = await saver.busy('⏳ מוסיף את העמודים…', () =>
      GeoAlarm.combinePdf(
        [e.uri, ...extra!.map((f) => f.src)],
        [e.mime, ...extra!.map((f) => f.mime)],
        quality === 'original' ? 'normal' : quality,
        e.uri
      )
    );
    if (!ok) {
      Alert.alert('הוספת עמודים', 'לא הצלחתי לעדכן את הקובץ. ייתכן שאין הרשאת כתיבה לתיקייה.');
      return;
    }
    refresh();
    Alert.alert('עודכן ✓', `העמודים נוספו בסוף "${e.name}".`, [
      { text: 'סגור', style: 'cancel' },
      { text: 'פתח', onPress: () => GeoAlarm.openDocument(e.uri, e.mime) },
    ]);
  };

  // files shared into the app ("Share" → our app, from WhatsApp, mail, gallery…)
  useEffect(() => {
    if (!incoming || !incoming.length) return;
    let alive = true;
    (async () => {
      const saved = await saver.ask({
        title: incoming.length === 1 ? '📥 שמירת קובץ שהתקבל' : `📥 שמירת ${incoming.length} קבצים שהתקבלו`,
        files: incoming.map((f) => ({ src: f.uri, name: f.name, mime: f.mime })),
        folder: current,
        mergeable: true,
        receipt: true,
      });
      if (!alive) return;
      onIncomingDone?.();
      afterSaved(saved, 'הקובץ');
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incoming]);

  // ---------- 1.51.0: app-icon shortcuts ----------
  useEffect(() => {
    setShortcutGroup('docs', [
      ['scan', '📷 סרוק מסמך'],
      ['show-id', '🪪 הצג תעודה'],
      ['personal', '🗂️ תיק אישי'],
    ]);
  }, []);
  useEffect(() => {
    if (!shortcut) return;
    const t = setTimeout(async () => {
      if (shortcut.id === 'scan') scan();
      else if (shortcut.id === 'clean') {
        // 🧹 1.60.0: the cleaning widget on the home screen
        setCleanMode(true);
        setCleanSeen(true);
      } else if (shortcut.id === 'personal') {
        setWho(ME);
        setPersonalOpen(true);
      } else if (shortcut.id === 'show-id') {
        const all = await loadDocMeta();
        const hit = ['id', 'license', 'passport'].map((k) => Object.entries(all).find(([, m]) => m.personal === k)).find(Boolean);
        if (!hit) {
          Alert.alert('🪪 הצג תעודה', 'עוד אין תעודה בתיק האישי. סרוק אותה בתיק האישי (🗂️) והיא תופיע כאן.');
          setWho(ME);
          setPersonalOpen(true);
          return;
        }
        showFull(metaEntry(hit[0], hit[1]));
      }
    }, 400);
    return () => clearTimeout(t);
  }, [shortcut?.at]);

  // ---------- item menu ----------
  const openMenu = (e: DocEntry) => {
    if (e.isDir) return;
    setMenu(e);
    setPanel('menu');
  };
  const closeMenu = () => setMenu(null);

  const toggleFav = async (e: DocEntry) => {
    const fav = !meta[e.uri]?.fav;
    await updateMeta(e.uri, { fav, name: e.name, mime: e.mime }, e);
  };

  const toggleLock = async (e: DocEntry) => {
    const locked = !!meta[e.uri]?.locked;
    if (locked) {
      if (!(await ensureUnlocked('ביטול נעילת מסמך'))) return;
      await updateMeta(e.uri, { locked: false }, e);
    } else {
      if (!(await canLock())) return;
      await updateMeta(e.uri, { locked: true, name: e.name, mime: e.mime }, e);
      if (!showLocked)
        Alert.alert('🔒 המסמך ננעל', 'מעכשיו הוא מוסתר מהרשימות. כדי לראות אותו לחץ "הצג נעולים" (עם טביעת אצבע).');
    }
    closeMenu();
  };

  const doRename = async () => {
    if (!menu) return;
    let name = renameText.trim();
    if (!name) return;
    const ext = menu.name.includes('.') ? menu.name.slice(menu.name.lastIndexOf('.')) : '';
    if (ext && !name.toLowerCase().endsWith(ext.toLowerCase())) name += ext;
    const newUri = GeoAlarm.renameDocument(menu.uri, name);
    if (!newUri) {
      Alert.alert('שינוי שם', 'לא הצלחתי לשנות את השם. ייתכן שאין הרשאת כתיבה לתיקייה.');
      return;
    }
    // move meta / recent to the new uri
    if (meta[menu.uri]) {
      const next = { ...meta, [newUri]: { ...meta[menu.uri], name } };
      if (newUri !== menu.uri) delete next[menu.uri];
      relink(next, menu.uri, newUri);
      setMeta(next);
      await saveDocMeta(next);
    }
    const rec = recent.map((r) => (r.uri === menu.uri ? { ...r, uri: newUri, name } : r));
    setRecent(rec);
    await saveDocRecent(rec);
    closeMenu();
    if (preview?.uri === menu.uri) setPreview({ ...preview, uri: newUri, name });
    refresh();
    if (results) setResults(results.map((r) => (r.uri === menu.uri ? { ...r, uri: newUri, name } : r)));
  };

  /** 🕘 previous / newer version links follow a renamed or moved file */
  const relink = (m: Record<string, DocMeta>, from: string, to: string) => {
    if (from === to) return;
    for (const [u, x] of Object.entries(m)) {
      if (x.prev === from) m[u] = { ...m[u], prev: to };
      if (x.newer === from) m[u] = { ...m[u], newer: to };
    }
  };

  const forget = async (uris: string[]) => {
    const m = { ...meta };
    uris.forEach((u) => {
      cancelRing(docRingId(u));
      cancelRing(billRingId(u));
      delete m[u];
    });
    setMeta(m);
    await saveDocMeta(m);
    const rec = recent.filter((r) => !uris.includes(r.uri));
    setRecent(rec);
    await saveDocRecent(rec);
  };

  // ---------- moving ----------
  const relocate = async (pairs: [string, string][]) => {
    const m = { ...meta };
    let metaChanged = false;
    for (const [from, to] of pairs) {
      if (m[from]) {
        m[to] = m[from];
        delete m[from];
        metaChanged = true;
        cancelRing(docRingId(from));
        cancelRing(billRingId(from));
        if (m[to].expiry) await scheduleExpiry(to, m[to]);
        if (m[to].bill) await scheduleBill(to, m[to]);
        relink(m, from, to);
      }
    }
    if (metaChanged) {
      setMeta(m);
      await saveDocMeta(m);
    }
    const map = new Map(pairs);
    const rec = recent.map((r) => (map.has(r.uri) ? { ...r, uri: map.get(r.uri)! } : r));
    setRecent(rec);
    await saveDocRecent(rec);
  };

  const moveTo = async (list: DocEntry[], dest: DocFolder) => {
    if (busyMove.current) return;
    busyMove.current = true;
    const pairs: [string, string][] = [];
    const copied: string[] = [];
    const errors: string[] = [];
    for (const e of list) {
      if (e.uri === dest.uri) continue;
      const r = await GeoAlarm.moveDocument(e.uri, current?.uri ?? '', dest.uri);
      if (r.status === 'moved' && r.uri) pairs.push([e.uri, r.uri]);
      else if (r.status === 'copied') copied.push(e.name);
      else errors.push(`• ${e.name}: ${r.error ?? 'שגיאה לא ידועה'}`);
    }
    await relocate(pairs);
    busyMove.current = false;
    setSelected(null);
    setMoveItems(null);
    if (current) refresh();
    if (results) setResults(results.filter((r) => !pairs.some(([from]) => from === r.uri)));
    if (copied.length)
      Alert.alert(
        'הועתק, אבל המקור נשאר',
        `${copied.join(', ')} הועתק ל"${dest.name}", אבל לא הצלחתי למחוק את הקובץ המקורי.\n\nכדי לתת הרשאה מלאה: נתק את תיקיית המקור (לחיצה ארוכה עליה במסך הראשי) וחבר אותה שוב.`
      );
    if (errors.length) Alert.alert('ההעברה נכשלה', errors.join('\n'));
  };

  const openMoveTo = (list: DocEntry[]) => {
    closeMenu();
    setMoveItems(list);
    setMovePath([]);
    setMoveDirs(null);
  };

  useEffect(() => {
    const f = movePath[movePath.length - 1];
    if (!f) {
      setMoveDirs(null);
      return;
    }
    setMoveDirs(null);
    GeoAlarm.listDocuments(f.uri).then((l) => setMoveDirs((l ?? []).filter((x) => x.isDir)));
  }, [movePath]);

  // ---------- drag & drop (inside a folder) ----------
  const measureTargets = () => {
    targetRects.current = {};
    rootRef.current?.measureInWindow((x, y) => (rootPos.current = { x, y }));
    for (const [key, v] of Object.entries(targetRefs.current)) {
      v?.measureInWindow((x, y, w, h) => {
        targetRects.current[key] = { x, y, w, h };
      });
    }
  };
  const targetAt = (x: number, y: number) => {
    // measure anything that was not measured yet (refs can attach after the drag started)
    for (const [key, v] of Object.entries(targetRefs.current)) {
      if (v && !targetRects.current[key])
        v.measureInWindow((mx, my, w, h) => {
          targetRects.current[key] = { x: mx, y: my, w, h };
        });
    }
    for (const [key, r] of Object.entries(targetRects.current)) if (inRect(r, x, y)) return key;
    return null;
  };
  const reorder = (e: DocEntry, before: DocEntry) => {
    if (!current) return;
    const names = shownEntries.filter((x) => !x.isDir).map((x) => x.name).filter((n) => n !== e.name);
    const at = names.indexOf(before.name);
    names.splice(at < 0 ? names.length : at, 0, e.name);
    const next = { ...order, [current.uri]: names };
    setOrder(next);
    saveDocOrder(next);
    setSortBy('manual');
  };
  const dropOn = (e: DocEntry, key: string | null) => {
    if (!key || key === e.uri) return;
    if (key.startsWith('root:')) {
      const f = folders.find((x) => 'root:' + x.uri === key);
      if (f) moveTo([e], f);
      return;
    }
    if (!current) return;
    if (key === '__up') {
      const parent = path[path.length - 2];
      if (parent) moveTo([e], parent);
      return;
    }
    const target = entries.find((x) => x.uri === key);
    if (target?.isDir) moveTo([e], { uri: target.uri, name: target.name });
    else if (target) reorder(e, target);
  };
  const dragGesture = (e: DocEntry) =>
    Gesture.Pan()
      .runOnJS(true)
      .activateAfterLongPress(350)
      .onStart((ev) => {
        measureTargets();
        setDrag({ e, x: ev.absoluteX, y: ev.absoluteY });
      })
      .onUpdate((ev) => {
        setDrag({ e, x: ev.absoluteX, y: ev.absoluteY });
        setHover(targetAt(ev.absoluteX, ev.absoluteY));
      })
      .onEnd((ev) => dropOn(e, targetAt(ev.absoluteX, ev.absoluteY)))
      .onFinalize(() => {
        setDrag(null);
        setHover(null);
        delete targetRects.current.__up;
        delete targetRefs.current.__up;
      });
  const draggable = (e: DocEntry, node: React.ReactElement) =>
    !selected ? (
      <GestureDetector key={e.uri} gesture={dragGesture(e)}>
        {node}
      </GestureDetector>
    ) : (
      node
    );

  const inFolder = (uri: string) => (current && entries.some((x) => x.uri === uri) ? current.uri : undefined);

  /** Moves documents to the recycle bin. Returns the ones that were removed from their folder. */
  const trashDocs = async (list: DocEntry[]) => {
    const gone: string[] = [];
    const noCopy: DocEntry[] = [];
    let failed = 0;
    for (const e of list) {
      const r = await moveToTrash(e, inFolder(e.uri), meta[e.uri]);
      if (r === 'ok') gone.push(e.uri);
      else if (r === 'nocopy') noCopy.push(e);
      else failed++;
    }
    await forget(gone);
    const t = await loadTrash();
    setTrash(t);
    if (preview && gone.includes(preview.uri)) setPreview(null);
    if (dupes) setDupes(dupes.map((g) => g.filter((x) => !gone.includes(x.uri))).filter((g) => g.length > 1));
    if (failed) Alert.alert('מחיקה', `${failed} קבצים לא נמחקו. ייתכן שאין הרשאת כתיבה לתיקייה.`);
    if (noCopy.length)
      confirm(
        'מחיקה',
        `לא הצלחתי לשמור עותק בסל המחזור של ${noCopy.length === 1 ? `"${noCopy[0].name}"` : `${noCopy.length} קבצים`} (אולי אין מספיק מקום). למחוק לצמיתות בלי סל?`,
        'מחק לצמיתות',
        async () => {
          const ok = noCopy.filter((e) => GeoAlarm.deleteDocument(e.uri)).map((e) => e.uri);
          await forget(ok);
          refresh();
          if (results) setResults(results.filter((r) => !ok.includes(r.uri)));
        }
      );
    else if (gone.length && trashSize(t) > TRASH_WARN_BYTES)
      Alert.alert('🗑️ סל המחזור מתמלא', `בסל יש ${t.length} מסמכים שתופסים ${sizeText(trashSize(t))}. כדאי לרוקן אותו (כפתור "סל מחזור" במסך המסמכים).`);
    refresh();
    if (results) setResults(results.filter((r) => !gone.includes(r.uri)));
    return gone;
  };

  const doDelete = (e: DocEntry) => {
    confirm('מחיקת קובץ', `להעביר את "${e.name}" לסל המחזור? אפשר לשחזר אותו במשך ${TRASH_DAYS} יום.`, 'מחק', async () => {
      closeMenu();
      await trashDocs([e]);
    });
  };

  // ---------- recycle bin ----------
  const restoreItem = async (t: TrashItem) => {
    if (t.meta?.locked && !showLocked && !(await ensureUnlocked('שחזור מסמך נעול'))) return;
    const uri = await restoreFromTrash(t, folders.map((f) => f.uri));
    if (!uri) {
      Alert.alert('שחזור', 'לא הצלחתי להחזיר את הקובץ לתיקייה. ייתכן שהתיקייה נותקה או נמחקה – חבר אותה שוב ונסה.');
      return;
    }
    if (t.meta) {
      const m = await updateMeta(uri, { ...t.meta, name: t.name, mime: t.mime });
      if (m?.expiry) await scheduleExpiry(uri, m);
      await scheduleBill(uri, m);
      refreshMorning();
    }
    setTrash(await loadTrash());
    refresh();
    Alert.alert('שוחזר ✓', `"${t.name}" חזר לתיקייה.`);
  };
  const deleteItemForever = (t: TrashItem) =>
    confirm('מחיקה לצמיתות', `למחוק את "${t.name}" לצמיתות? אי אפשר לבטל את זה.`, 'מחק לצמיתות', async () =>
      setTrash(await deleteForever([t.id]))
    );
  const doEmptyTrash = () =>
    confirm(
      'ריקון סל המחזור',
      `למחוק לצמיתות ${trash.length === 1 ? 'מסמך אחד' : `${trash.length} מסמכים`} (${sizeText(trashSize(trash))})? אי אפשר לבטל את זה.`,
      'רוקן סל',
      async () => {
        await emptyTrash();
        setTrash([]);
      }
    );

  // ---------- password-protected PDF (only when the user picks it) ----------
  const shareProtected = async (e: DocEntry) => {
    const pw = password.trim();
    if (pw.length < 4) {
      Alert.alert('PDF עם סיסמה', 'הסיסמה צריכה להיות לפחות 4 תווים.');
      return;
    }
    if (meta[e.uri]?.locked && !(await ensureUnlocked('שיתוף מסמך נעול'))) return;
    const base = e.name.replace(/\.[^.]+$/, '');
    const out = await saver.busy('⏳ מכין PDF עם סיסמה…', async () => {
      let src: string | null = e.uri;
      if (!e.mime.includes('pdf')) src = await GeoAlarm.combinePdf([e.uri], [e.mime], 'normal');
      return src ? GeoAlarm.protectPdf(src, pw, base + '.pdf') : null;
    });
    if (!out) {
      Alert.alert('PDF עם סיסמה', 'לא הצלחתי להכין את הקובץ.');
      return;
    }
    closeMenu();
    setPassword('');
    try {
      await Sharing.shareAsync(out, { mimeType: 'application/pdf', dialogTitle: 'שיתוף PDF עם סיסמה' });
    } catch {
      Alert.alert('PDF עם סיסמה', 'השיתוף נכשל.');
    }
  };

  const setExpiry = (e: DocEntry) => {
    pickDate(meta[e.uri]?.expiry, async (ymd) => {
      const m = await updateMeta(e.uri, { expiry: ymd, remindDays: meta[e.uri]?.remindDays ?? 30, name: e.name, mime: e.mime }, e);
      if (m) await scheduleExpiry(e.uri, m);
      refreshMorning();
    }, false);
  };

  const setRemindDays = async (e: DocEntry, days: number) => {
    const m = await updateMeta(e.uri, { remindDays: days }, e);
    if (m && m.expiry) {
      const ok = await scheduleExpiry(e.uri, m);
      if (days && !ok) Alert.alert('תזכורת', 'מועד התזכורת כבר עבר, ולכן לא נקבעה תזכורת.');
    }
  };

  const clearExpiry = async (e: DocEntry) => {
    cancelRing(docRingId(e.uri));
    await updateMeta(e.uri, { expiry: undefined, remindDays: undefined, renewYearly: undefined }, e);
    refreshMorning();
  };

  // ---------- documents stage C: note, tags, archive, personal file, yearly renewal, duplicates ----------
  const saveNote = async (e: DocEntry) => {
    await updateMeta(e.uri, { note: noteText.trim() || undefined, name: e.name, mime: e.mime }, e);
    setPanel('menu');
  };

  const toggleTag = async (e: DocEntry, tag: string) => {
    const cur = metaRef.current[e.uri]?.tags ?? [];
    const tags = cur.includes(tag) ? cur.filter((t) => t !== tag) : [...cur, tag];
    await updateMeta(e.uri, { tags: tags.length ? tags : undefined, name: e.name, mime: e.mime }, e);
  };
  const addTag = async (e: DocEntry) => {
    const t = newTag.trim().replace(/^#/, '').slice(0, 24);
    if (!t) return;
    setNewTag('');
    if (!(metaRef.current[e.uri]?.tags ?? []).includes(t)) await toggleTag(e, t);
  };

  const toggleArchive = async (e: DocEntry) => {
    const archived = !meta[e.uri]?.archived;
    const m = await updateMeta(e.uri, { archived: archived || undefined, name: e.name, mime: e.mime }, e);
    if (archived) cancelRing(docRingId(e.uri));
    else if (m?.expiry) await scheduleExpiry(e.uri, m);
    await scheduleBill(e.uri, m);
    refreshMorning();
    closeMenu();
    if (archived) {
      if (preview?.uri === e.uri) setPreview(null);
      if (!showArchived)
        Alert.alert('🗄️ הועבר לארכיון', 'הקובץ נשאר במקומו, אבל לא יופיע ברשימות ולא יזכיר תוקף. אפשר למצוא אותו ב"ארכיון" במסך הראשי של המסמכים.');
    }
  };

  const toggleRenew = async (e: DocEntry) => {
    const m = await updateMeta(e.uri, { renewYearly: !meta[e.uri]?.renewYearly || undefined }, e);
    if (m?.expiry) await scheduleExpiry(e.uri, m);
  };
  /** "I renewed it": the expiry moves on by a year (or more, until it is in the future). */
  const renewNow = async (e: DocEntry) => {
    const old = meta[e.uri]?.expiry;
    if (!old) return;
    let next = addYear(old);
    while (daysUntil(next) < 0) next = addYear(next);
    const m = await updateMeta(e.uri, { expiry: next }, e);
    if (m) await scheduleExpiry(e.uri, m);
    refreshMorning();
    Alert.alert('🔁 חודש ✓', `התוקף עודכן ל-${displayYMD(next)}.\n\nכדאי לסרוק את המסמך החדש. הישן יעבור לארכיון כ"גרסה קודמת", ותמיד אפשר לפתוח אותו מהחדש.`, [
      { text: 'אחר כך', style: 'cancel' },
      { text: '📷 סרוק את החדש', onPress: () => scanNewVersion(e, old) },
    ]);
  };

  /** 🕘 A new version of a renewed document: the new scan takes the old one's place, the old one goes to the archive. */
  const scanNewVersion = async (old: DocEntry, oldExpiry?: string) => {
    const om = metaRef.current[old.uri];
    const slot = slotOf(om?.personal);
    const d = await scanAndSave(saver, current, old.name.replace(/\.[^.]+$/, ''), { card: slot?.card });
    if (!d) return;
    await makeNewVersion(old, d, oldExpiry);
    afterSaved([d], 'המסמך החדש', true);
    Alert.alert('🕘 נשמר ✓', `"${d.name}" נשמר במקום הישן. הישן עבר לארכיון, ואפשר לפתוח אותו: ⋮ ← "🕘 גרסה קודמת".`);
  };
  /** Moves the old document's place (personal file, tags, expiry…) to the new one and archives the old one. */
  const makeNewVersion = async (old: { uri: string; name: string; mime: string }, nu: DocLink, oldExpiry?: string) => {
    const om = metaRef.current[old.uri];
    if (!om) return;
    await updateMeta(
      nu.uri,
      {
        name: nu.name,
        mime: nu.mime,
        personal: om.personal,
        tags: om.tags,
        note: om.note,
        locked: om.locked,
        fav: om.fav,
        renewYearly: om.renewYearly,
        expiry: om.expiry,
        remindDays: om.remindDays,
        prev: old.uri,
      },
      nu
    );
    const nm = metaRef.current[nu.uri];
    if (nm?.expiry) await scheduleExpiry(nu.uri, nm);
    const am = await updateMeta(old.uri, { personal: undefined, fav: undefined, archived: true, newer: nu.uri, expiry: oldExpiry ?? om.expiry }, old);
    if (am) await scheduleExpiry(old.uri, am); // archived → its reminder is cancelled
    refreshMorning();
  };

  const assignSlot = async (e: { uri: string; name: string; mime: string; size?: number }, key: string | null) => {
    const next = { ...metaRef.current };
    let replaced: [string, DocMeta] | undefined;
    if (key)
      for (const [u, x] of Object.entries(next))
        if (x.personal === key && u !== e.uri) {
          replaced = [u, x];
          const y = { ...x, personal: undefined };
          if (metaEmpty(y)) delete next[u];
          else next[u] = y;
        }
    metaRef.current = next;
    // 🕘 the document that was in this place: keep it as the previous version?
    if (replaced) {
      const [ou, om] = replaced;
      setTimeout(
        () =>
          Alert.alert('🕘 גרסה קודמת', `"${om.name}" היה בתיק במקום הזה. להעביר אותו לארכיון כגרסה הקודמת של המסמך החדש?`, [
            { text: 'לא, רק להוציא מהתיק', style: 'cancel' },
            {
              text: 'כן, לארכיון',
              onPress: async () => {
                await updateMeta(e.uri, { prev: ou }, e);
                const am = await updateMeta(ou, { archived: true, fav: undefined, newer: e.uri }, { name: om.name, mime: om.mime });
                if (am) await scheduleExpiry(ou, am);
                refreshMorning();
              },
            },
          ]),
        300
      );
    }
    const slot = slotOf(key ?? undefined);
    const cur = next[e.uri];
    await updateMeta(
      e.uri,
      {
        personal: key ?? undefined,
        name: e.name,
        mime: e.mime,
        ...(slot?.yearly && cur?.renewYearly === undefined ? { renewYearly: true } : {}),
      },
      e
    );
  };

  const scanToSlot = async (slot: PersonalSlot) => {
    const d = await scanAndSave(saver, current, slot.label + (who === ME ? '' : ` - ${personName(who)}`), { card: slot.card });
    if (!d) return;
    await assignSlot(d, fullKey(who, slot.key));
    const sg = { ...d.suggest, slot: undefined };
    if (offerSuggest(d, sg, 'נשמר בתיק ✓')) afterSaved([d], 'המסמך', true);
    else afterSaved([d], 'המסמך');
  };

  // ---------- 1.51.0: 📑 pages ----------
  const dropThumbs = (uri: string) => {
    for (const k of [...thumbCache.keys()]) if (k.startsWith(uri + '|')) thumbCache.delete(k);
  };
  const openPages = async (e: DocEntry) => {
    if (meta[e.uri]?.locked && !(await ensureUnlocked('עריכת מסמך נעול'))) return;
    closeMenu();
    setPagesDoc(e);
  };
  const savePages = async (e: DocEntry, order: number[]) => {
    const n = await GeoAlarm.pdfPageCount(e.uri);
    const all = Array.from({ length: n }, (_, i) => i);
    const backup = await GeoAlarm.pdfKeepPages(e.uri, all, null); // for "↩ בטל"
    const ok = await GeoAlarm.pdfKeepPages(e.uri, order, e.uri);
    if (!ok) {
      Alert.alert('📑 עמודים', 'לא הצלחתי לשמור את השינויים. ייתכן שאין הרשאת כתיבה לתיקייה.');
      return;
    }
    dropThumbs(e.uri);
    setPagesDoc(null);
    refresh();
    Alert.alert('📑 נשמר ✓', order.length === 1 ? 'בקובץ נשאר עמוד אחד.' : `בקובץ עכשיו ${order.length} עמודים.`, [
      { text: 'סגור', style: 'cancel' },
      ...(backup
        ? [
            {
              text: '↩ בטל',
              onPress: async () => {
                const back = await GeoAlarm.pdfKeepPages(backup, all, e.uri);
                dropThumbs(e.uri);
                refresh();
                if (!back) Alert.alert('📑 עמודים', 'לא הצלחתי להחזיר את הקובץ למצב הקודם.');
              },
            },
          ]
        : []),
    ]);
  };
  const extractPages = async (e: DocEntry, pages: number[]) => {
    const out = await GeoAlarm.pdfKeepPages(e.uri, pages, null);
    if (!out) {
      Alert.alert('📑 עמודים', 'לא הצלחתי להכין את הקובץ החדש.');
      return;
    }
    setPagesDoc(null);
    const base = e.name.replace(/\.[^.]+$/, '');
    const saved = await saver.ask({
      title: '📤 עמודים לקובץ חדש',
      files: [{ src: out, name: `${base} - ${pages.length === 1 ? `עמוד ${pages[0] + 1}` : `${pages.length} עמודים`}.pdf`, mime: 'application/pdf' }],
      folder: current,
    });
    afterSaved(saved, 'הקובץ');
  };

  // ---------- 1.51.0: 🛡️ copy watermark ----------
  const markText = () => {
    const p = markFor.trim();
    return `העתק${p ? ` – לשימוש ${p} בלבד` : ''} – ${displayYMD(localDateString())}`;
  };
  const makeMarked = async (e: DocEntry) => {
    if (meta[e.uri]?.locked && !(await ensureUnlocked('שיתוף מסמך נעול'))) return;
    setMarked(null);
    const r = await saver.busy('⏳ מוסיף את הסימן לכל העמודים…', () => GeoAlarm.watermarkDoc(e.uri, e.mime, markText(), e.name));
    if (!r) {
      Alert.alert('🛡️ סימן העתק', 'לא הצלחתי להכין את הקובץ (אולי הוא מוגן בסיסמה).');
      return;
    }
    const pic = r.mime.includes('pdf')
      ? await GeoAlarm.renderPdfPage(r.uri, 0, 700, Date.now())
      : await GeoAlarm.previewImage(r.uri, 700, Date.now());
    setMarked({ ...r, pic });
  };
  const shareMarked = async () => {
    if (!marked) return;
    try {
      await Sharing.shareAsync(marked.uri, { mimeType: marked.mime, dialogTitle: 'שיתוף עם סימן העתק' });
    } catch {
      Alert.alert('🛡️ סימן העתק', 'השיתוף נכשל.');
    }
  };
  const saveMarked = async (e: DocEntry) => {
    if (!marked) return;
    const name = decodeURIComponent(marked.uri.split('/').pop() ?? '') || e.name;
    const saved = await saver.ask({ title: '💾 שמירת העותק', files: [{ src: marked.uri, name, mime: marked.mime }], folder: current });
    if (saved?.length) closeMenu();
    afterSaved(saved, 'העותק');
  };

  // ---------- 1.51.0: 📋 the text in the document ----------
  const showDocText = async (e: DocEntry) => {
    if (meta[e.uri]?.locked && !(await ensureUnlocked('פתיחת מסמך נעול'))) return;
    setDocTextView(undefined);
    setPanel('text');
    const t = await GeoAlarm.readText(e.uri, e.mime, 10);
    setDocTextView(t ?? '');
    if (t && !meta[e.uri]?.locked) rememberDocText(e.uri, t, e.name, e.mime).catch(() => {});
  };

  // ---------- 1.51.0: 💳 bills ----------
  const openBill = (e: DocEntry) => {
    const b = meta[e.uri]?.bill;
    setBillAmount(b?.amount ? String(b.amount) : '');
    setBillDue(b?.due);
    setPanel('bill');
  };
  const setBill = async (e: { uri: string; name: string; mime: string }, bill: DocBill | undefined) => {
    const m = await updateMeta(e.uri, { bill, name: e.name, mime: e.mime }, e);
    await scheduleBill(e.uri, m);
    refreshMorning();
  };
  const saveBill = async (e: DocEntry) => {
    const amount = parseFloat(billAmount.replace(/[^\d.]/g, ''));
    if (!billDue && !(amount > 0)) {
      Alert.alert('💳 לתשלום', 'כתוב סכום או בחר עד מתי לשלם.');
      return;
    }
    await setBill(e, { amount: amount > 0 ? amount : undefined, due: billDue, paid: false });
    setPanel('menu');
  };
  const markPaid = async (e: { uri: string; name: string; mime: string }, paid = true) => {
    const b = metaRef.current[e.uri]?.bill;
    if (!b) return;
    await setBill(e, { ...b, paid });
  };

  // ---------- 1.51.0: 🧾 receipt with a warranty ----------
  const openWarranty = (e: DocEntry) => {
    const w = meta[e.uri]?.warranty;
    setWarProduct(w?.product ?? e.name.replace(/\.[^.]+$/, '').replace(/^(קבלה|חשבונית)\s*/, ''));
    setWarMonths(w?.months ?? 12);
    setWarBought(w?.bought ?? (e.modified ? localDateString(new Date(e.modified)) : localDateString()));
    setPanel('warranty');
  };
  const setWarranty = async (e: { uri: string; name: string; mime: string }, w: DocWarranty | undefined) => {
    const cur = metaRef.current[e.uri];
    const patch: Partial<DocMeta> = { warranty: w, name: e.name, mime: e.mime };
    if (w) {
      patch.expiry = addMonths(w.bought, w.months);
      patch.remindDays = cur?.remindDays ?? 30;
      patch.tags = [...new Set([...(cur?.tags ?? []), 'אחריות'])];
    } else if (cur?.warranty && cur.expiry === addMonths(cur.warranty.bought, cur.warranty.months)) {
      patch.expiry = undefined;
      cancelRing(docRingId(e.uri));
    }
    const m = await updateMeta(e.uri, patch, e);
    if (m?.expiry) await scheduleExpiry(e.uri, m);
    refreshMorning();
  };
  const saveWarranty = async (e: DocEntry) => {
    const product = warProduct.trim();
    if (!product) {
      Alert.alert('🧾 אחריות', 'כתוב מה קנית (למשל: מקרר).');
      return;
    }
    await setWarranty(e, { product, months: warMonths, bought: warBought });
    setPanel('menu');
  };

  // ---------- 1.51.0: 📱 show at a counter ----------
  const showFull = async (e: DocEntry) => {
    if (meta[e.uri]?.locked && !(await ensureUnlocked('הצגת מסמך נעול'))) return;
    closeMenu();
    setShowDoc(e);
    rememberOpen(e);
  };

  // ---------- 1.51.0: 👨‍👩‍👧 family + documents of my own ----------
  const saveFamily = async (f: DocFamily) => {
    setFamily(f);
    setFamilyInfo(f);
    await saveDocFamily(f);
  };
  const addPerson = async () => {
    const name = (newPerson ?? '').trim();
    if (!name) return;
    const id = 'p' + Date.now().toString(36);
    await saveFamily({ ...family, people: [...family.people, { id, name }] });
    setNewPerson(null);
    setWho(id);
  };
  const personMenu = (id: string) => {
    const p = family.people.find((x) => x.id === id);
    if (!p) return;
    const docs = Object.values(metaRef.current).filter((m) => m.personal && splitKey(m.personal).who === id).length;
    Alert.alert(p.name, docs ? `בתיק של ${p.name} יש ${docs} מסמכים.` : 'התיק ריק.', [
      { text: 'סגור', style: 'cancel' },
      {
        text: '🗑 הסר מהתיק',
        style: 'destructive',
        onPress: () =>
          confirm('הסרת אדם', `להסיר את ${p.name} מהתיק האישי? המסמכים עצמם לא יימחקו, רק יוצאו מהתיק.`, 'הסר', async () => {
            const next = { ...metaRef.current };
            for (const [u, m] of Object.entries(next))
              if (m.personal && splitKey(m.personal).who === id) {
                const y = { ...m, personal: undefined };
                if (metaEmpty(y)) delete next[u];
                else next[u] = y;
              }
            metaRef.current = next;
            setMeta(next);
            await saveDocMeta(next);
            await saveFamily({ people: family.people.filter((x) => x.id !== id), custom: family.custom.filter((c) => c.who !== id) });
            setWho(ME);
          }),
      },
    ]);
  };
  const addCustomSlot = async () => {
    const label = (newSlot?.label ?? '').trim();
    if (!label || !newSlot) return;
    const key = 'c' + Date.now().toString(36);
    await saveFamily({ ...family, custom: [...family.custom, { key, label, expires: newSlot.expires, who }] });
    setNewSlot(null);
  };
  const removeCustomSlot = (slot: PersonalSlot) =>
    confirm('הסרה מהתיק', `להסיר את "${slot.label}" מהתיק? (המסמך עצמו, אם יש, לא יימחק.)`, 'הסר', async () => {
      const k = fullKey(who, slot.key);
      const d = personalState.bySlot.get(k);
      if (d) await updateMeta(d[0], { personal: undefined });
      await saveFamily({ ...family, custom: family.custom.filter((c) => !(c.key === slot.key && c.who === who)) });
    });

  // ---------- 1.51.0: ♻️ restore from the Drive backup ----------
  const openRestore = async () => {
    setRestore({ busy: '⏳ מחפש גיבויים בגוגל דרייב…' });
    try {
      setRestore({ list: await listBackupFolders() });
    } catch (e: any) {
      setRestore({ err: e?.message ?? 'לא הצלחתי להתחבר לגוגל דרייב.' });
    }
  };
  const doRestore = async (b: BackupFolder) => {
    // the phone folder with the same name, or a new one
    let target = folders.find((f) => f.name === b.name && !isDriveUri(f.uri));
    if (!target) {
      const parent = await phoneBase();
      if (!parent) return;
      const uri = await GeoAlarm.createFolder(parent, b.name);
      if (!uri) {
        Alert.alert('♻️ שחזור', `לא הצלחתי ליצור את התיקייה "${b.name}" בטלפון.`);
        return;
      }
      target = { uri, name: b.name, drive: true };
      const next = [...folders, target];
      setFolders(next);
      saveDocFolders(next);
    }
    const list = restore?.list;
    setRestore({ list, busy: `⏳ משחזר את "${b.name}"…` });
    const r = await restoreBackupFolder(b.id, target, (p) =>
      setRestore({ list, busy: `⏳ משחזר את "${b.name}"… ${p.done}/${p.total}` })
    );
    setRestore({ list });
    refresh();
    const lines = [
      `✅ שוחזרו ${r.restored} קבצים לתיקייה "${target.name}".`,
      r.skipped ? `↪️ ${r.skipped} כבר היו בטלפון ולא שוכפלו.` : '',
      r.failed ? `⚠️ ${r.failed} לא שוחזרו.` : '',
      r.error ? `⚠️ ${r.error}` : '',
    ].filter(Boolean);
    Alert.alert('♻️ שחזור', lines.join('\n'));
  };

  // ---------- suggestions from the scan's text (read on the phone) ----------
  /** Offers the expiry / personal-file slot / tag found in the text. Returns false when there is nothing to offer. */
  const offerSuggest = (e: DocLink, sg: OcrSuggestion, title: string) => {
    const cur = metaRef.current[e.uri];
    const parts: string[] = [];
    const exp = sg.expiry && !cur?.expiry && (sg.expiryByKeyword || daysUntil(sg.expiry) >= 0) ? sg.expiry : undefined;
    if (exp) parts.push(`📅 תוקף עד ${displayYMD(exp)}${sg.expiryByKeyword ? '' : ' (ניחוש)'}, עם תזכורת חודש לפני`);
    const slot = slotOf(sg.slot);
    const slotOk = !!slot && !cur?.personal && !personalState.bySlot.has(slot.key);
    if (slotOk) parts.push(`🗂️ לתיק האישי: ${slot!.label}`);
    const tag = sg.tag && !(cur?.tags ?? []).includes(sg.tag) ? sg.tag : undefined;
    if (tag) parts.push(`🏷️ תגית: ${tag}`);
    const bill = sg.bill && !cur?.bill && (!sg.bill.due || daysUntil(sg.bill.due) >= -3) ? sg.bill : undefined;
    if (bill)
      parts.push(
        `💳 לתשלום${bill.amount ? ` ${moneyText(bill.amount)}` : ''}${bill.due ? ` עד ${displayYMD(bill.due)}, עם תזכורת יום לפני` : ''}`
      );
    if (!parts.length) return false;
    Alert.alert(title, `"${e.name}"\n\nמהטקסט שבסריקה זיהיתי:\n${parts.join('\n')}\n\nלהוסיף?`, [
      { text: 'לא תודה', style: 'cancel' },
      { text: 'הוסף', onPress: () => applySuggest(e, exp, slotOk ? slot!.key : undefined, tag, bill) },
    ]);
    return true;
  };
  const applySuggest = async (e: DocLink, expiry?: string, slotKey?: string, tag?: string, bill?: OcrSuggestion['bill']) => {
    if (slotKey) await assignSlot(e, slotKey);
    const cur = metaRef.current[e.uri];
    const patch: Partial<DocMeta> = { name: e.name, mime: e.mime };
    if (expiry) {
      patch.expiry = expiry;
      patch.remindDays = cur?.remindDays ?? 30;
    }
    if (tag) patch.tags = [...new Set([...(cur?.tags ?? []), tag])];
    if (bill) patch.bill = { amount: bill.amount, due: bill.due, paid: false };
    const m = await updateMeta(e.uri, patch, e);
    if (m?.expiry) await scheduleExpiry(e.uri, m);
    if (m?.bill) await scheduleBill(e.uri, m);
    refreshMorning();
  };

  const [ocr, setOcr] = useState<{ text: string | null; sg: OcrSuggestion } | null>(null);
  const readDocText = async (e: DocEntry) => {
    setOcr(null);
    setAiSmart(null);
    setPanel('ocr');
    const text = await GeoAlarm.readText(e.uri, e.mime, 2);
    setOcr({ text, sg: suggestFromText(text) });
  };

  // ---------- ✨ AI summary (the text is read on the phone, then only the text goes to Gemini) ----------
  const [aiSum, setAiSum] = useState<{
    step: string;
    res?: AiDocSummary;
    err?: string;
    added: string[];
    text?: string;
    answer?: string;
    translation?: string;
    busy?: string;
  } | null>(null);
  const [aiQ, setAiQ] = useState('');
  const askDoc = async () => {
    const q = aiQ.trim();
    if (!q || !aiSum?.text) return;
    setAiSum((s) => (s ? { ...s, busy: '✨ מחפש תשובה…', answer: undefined } : s));
    try {
      const answer = await aiDocAsk(aiSum.text, q);
      setAiSum((s) => (s ? { ...s, busy: undefined, answer } : s));
    } catch (err: any) {
      setAiSum((s) => (s ? { ...s, busy: undefined, answer: '⚠️ ' + (err?.message ?? 'משהו השתבש.') } : s));
    }
  };
  const translateDoc = async () => {
    if (!aiSum?.text) return;
    setAiSum((s) => (s ? { ...s, busy: '✨ מתרגם…' } : s));
    try {
      const translation = await aiTranslate(aiSum.text);
      setAiSum((s) => (s ? { ...s, busy: undefined, translation } : s));
    } catch (err: any) {
      setAiSum((s) => (s ? { ...s, busy: undefined, translation: '⚠️ ' + (err?.message ?? 'משהו השתבש.') } : s));
    }
  };
  // ✨ smarter name / expiry in the "🔎 זהה טקסט" panel
  const [aiSmart, setAiSmart] = useState<{ busy?: boolean; name?: string; expiry?: string; err?: string } | null>(null);
  const smartSuggest = async () => {
    const text = ocr?.text;
    if (!text || !menu) return;
    if (meta[menu.uri]?.locked) {
      Alert.alert('✨', 'מסמך נעול לא נשלח לבינה המלאכותית.');
      return;
    }
    if (!(await aiAvailable())) {
      Alert.alert('✨ בינה מלאכותית', AI_SETUP_MSG);
      return;
    }
    setAiSmart({ busy: true });
    try {
      setAiSmart(await aiDocName(text));
    } catch (err: any) {
      setAiSmart({ err: err?.message ?? 'משהו השתבש.' });
    }
  };
  const summarizeDoc = async (e: DocEntry) => {
    if (meta[e.uri]?.locked) {
      Alert.alert('✨ סיכום', 'מסמך נעול לא נשלח לבינה המלאכותית. אפשר לבטל את הנעילה אם אתה רוצה לסכם אותו.');
      return;
    }
    if (!(await aiAvailable())) {
      Alert.alert('✨ בינה מלאכותית', AI_SETUP_MSG);
      return;
    }
    setPanel('ai');
    setAiQ('');
    setAiSum({ step: '⏳ קורא את הטקסט (בתוך הטלפון)…', added: [] });
    try {
      const text = await GeoAlarm.readText(e.uri, e.mime, 4);
      if (!text || text.trim().length < 15) {
        setAiSum({ step: '', err: 'לא הצלחתי לקרוא טקסט מהקובץ (אולי הסריקה לא חדה, או שהקובץ מוגן).', added: [] });
        return;
      }
      setAiSum({ step: '✨ מסכם…', added: [] });
      const res = await aiDocSummary(text, e.name);
      setAiSum({ step: '', res, added: [], text });
    } catch (err: any) {
      setAiSum({ step: '', err: err?.message ?? 'משהו השתבש. נסה שוב.', added: [] });
    }
  };
  /** a date from the summary → a task (with the document attached) */
  const taskFromDate = async (e: DocEntry, d: { date: string; what: string }) => {
    const tasks = await loadTasks();
    const minOrder = tasks.reduce((m, t) => Math.min(m, t.order ?? 0), 0);
    const t: Task = {
      id: newId(),
      title: d.what,
      done: false,
      createdAt: Date.now(),
      order: minOrder - 1,
      due: d.date,
      subtasks: [],
      docs: [{ uri: e.uri, name: e.name, mime: e.mime }],
    };
    await saveTasks([t, ...tasks]);
    setAiSum((s) => (s ? { ...s, added: [...s.added, d.date + d.what] } : s));
  };

  // ---------- shrink before sending ----------
  const shareSmall = async (e: DocEntry) => {
    if (meta[e.uri]?.locked && !(await ensureUnlocked('שיתוף מסמך נעול'))) return;
    const r = await saver.busy('⏳ מכווץ את הקובץ…', () => GeoAlarm.compressForShare(e.uri, e.mime, e.name));
    if (!r) {
      Alert.alert('שיתוף מכווץ', 'לא הצלחתי לכווץ את הקובץ.');
      return;
    }
    const orig = e.size || meta[e.uri]?.size || 0;
    const share = () => Sharing.shareAsync(r.uri, { mimeType: r.mime, dialogTitle: 'שיתוף מכווץ' }).catch(() => {});
    if (orig && r.size >= orig * 0.95) {
      Alert.alert('שיתוף מכווץ', `הקובץ כבר קטן (${sizeText(orig)}), הכיווץ לא חוסך.`, [
        { text: 'ביטול', style: 'cancel' },
        { text: 'שתף את המקורי', onPress: () => GeoAlarm.shareDocument(e.uri, e.mime) },
      ]);
      return;
    }
    closeMenu();
    Alert.alert('📦 כווץ ✓', orig ? `${sizeText(orig)} ← ${sizeText(r.size)}` : `גודל: ${sizeText(r.size)}`, [
      { text: 'ביטול', style: 'cancel' },
      { text: 'שתף', onPress: share },
    ]);
  };

  // ---------- signing ----------
  const [signing, setSigning] = useState<DocEntry | null>(null);
  const startSign = async (e: DocEntry) => {
    if (meta[e.uri]?.locked && !(await ensureUnlocked('חתימה על מסמך נעול'))) return;
    closeMenu();
    setPreview(null);
    setSigning(e);
  };
  const onSigned = async (file: string, e: DocEntry) => {
    setSigning(null);
    const saved = await saver.ask({
      title: '✍️ שמירת המסמך החתום',
      files: [{ src: file, name: e.name.replace(/\.[^.]+$/, '') + ' - חתום.pdf', mime: 'application/pdf' }],
      folder: current,
    });
    afterSaved(saved, 'המסמך החתום');
  };

  const toggleSlotHidden = (key: string) => {
    const next = personalHidden.includes(key) ? personalHidden.filter((k) => k !== key) : [...personalHidden, key];
    setPersonalHidden(next);
    savePersonalHidden(next);
  };

  const findDupes = async () => {
    if (!folders.length) {
      Alert.alert('קבצים כפולים', 'קודם צריך לחבר תיקייה.');
      return;
    }
    const g = await saver.busy('⏳ מחפש קבצים כפולים בכל התיקיות…', () => GeoAlarm.findDuplicates(folders.map((f) => f.uri)));
    if (g === null) {
      Alert.alert('קבצים כפולים', 'החיפוש נכשל.');
      return;
    }
    // keep first: the copy with a star / tag / note…, otherwise the oldest
    setDupes(g.map((grp) => [...grp].sort((a, b) => Number(!!meta[b.uri]) - Number(!!meta[a.uri]))));
  };
  const dupeKeepFirst = (g: DocEntry[]) => {
    const extra = g.slice(1);
    confirm(
      'מחיקת כפולים',
      `להשאיר את "${g[0].name}" (📂 ${g[0].folder ?? ''}) ולהעביר ${extra.length === 1 ? 'עותק אחד' : `${extra.length} עותקים`} לסל המחזור?`,
      'מחק עותקים',
      () => trashDocs(extra)
    );
  };

  const linkToTask = async (e: DocEntry, taskId: string | null) => {
    const link: DocLink = { uri: e.uri, name: e.name, mime: e.mime };
    const tasks = await loadTasks();
    let next: Task[];
    if (taskId) {
      next = tasks.map((t) =>
        t.id === taskId ? { ...t, docs: [...(t.docs ?? []).filter((d) => d.uri !== e.uri), link] } : t
      );
    } else {
      const minOrder = tasks.reduce((m, t) => Math.min(m, t.order ?? 0), 0);
      next = [
        {
          id: newId(),
          title: e.name.replace(/\.[^.]+$/, ''),
          done: false,
          createdAt: Date.now(),
          order: minOrder - 1,
          docs: [link],
        },
        ...tasks,
      ];
    }
    await saveTasks(next);
    closeMenu();
    Alert.alert('קושר ✓', taskId ? 'המסמך צורף למשימה.' : 'נוצרה משימה חדשה עם המסמך.');
  };

  const linkToNote = (e: DocEntry, noteId: string) => {
    onAttachToNote(noteId, { uri: e.uri, name: e.name, mime: e.mime });
    closeMenu();
    Alert.alert('קושר ✓', 'המסמך צורף לפתק.');
  };

  // ---------- multi select ----------
  const shareSelected = async () => {
    if (!selected || selected.size === 0) return;
    const list = (current ? entries : results ?? []).filter((e) => selected.has(e.uri));
    if (list.some((e) => meta[e.uri]?.locked) && !(await ensureUnlocked('שיתוף מסמך נעול'))) return;
    GeoAlarm.shareDocuments(
      list.map((e) => e.uri),
      list.map((e) => e.mime)
    );
  };
  /** Selected PDFs / images (in the order they were picked) into one new PDF. */
  const mergeSelected = async () => {
    if (!selected || selected.size === 0) return;
    const pool = new Map<string, DocEntry>();
    [...recentShown, ...favs, ...(results ?? []), ...entries].forEach((e) => pool.set(e.uri, e));
    const list = [...selected].map((u) => pool.get(u)).filter((e): e is DocEntry => !!e);
    if (!list.length) return;
    if (list.some((e) => !(e.mime.includes('pdf') || e.mime.startsWith('image/')))) {
      Alert.alert('איחוד ל-PDF', 'אפשר לאחד רק קבצי PDF ותמונות.');
      return;
    }
    if (list.some((e) => meta[e.uri]?.locked) && !(await ensureUnlocked('איחוד מסמך נעול'))) return;
    const pdf = await saver.busy('⏳ מאחד לקובץ אחד…', () =>
      GeoAlarm.combinePdf(list.map((e) => e.uri), list.map((e) => e.mime), quality === 'original' ? 'normal' : quality)
    );
    if (!pdf) {
      Alert.alert('איחוד ל-PDF', 'לא הצלחתי לאחד את הקבצים.');
      return;
    }
    const first = list[0].name.replace(/\.[^.]+$/, '');
    const saved = await saver.ask({
      title: `📕 איחוד ${list.length} קבצים ל-PDF`,
      files: [{ src: pdf, name: (list.length > 1 ? `${first} - מאוחד` : first) + '.pdf', mime: 'application/pdf' }],
      folder: current,
    });
    if (saved?.length) setSelected(null);
    afterSaved(saved, 'הקובץ');
  };

  const deleteSelected = () => {
    if (!selected || selected.size === 0) return;
    confirm('מחיקת קבצים', `להעביר ${selected.size} קבצים לסל המחזור? אפשר לשחזר אותם במשך ${TRASH_DAYS} יום.`, 'מחק', async () => {
      const pool = new Map<string, DocEntry>();
      [...recentShown, ...favs, ...(results ?? []), ...entries].forEach((e) => pool.set(e.uri, e));
      const list = [...selected].map((u) => pool.get(u)).filter((e): e is DocEntry => !!e);
      setSelected(null);
      await trashDocs(list);
    });
  };

  const switchView = (v: 'list' | 'grid') => {
    setView(v);
    saveDocView(v);
  };

  // ---------- data for the lists ----------
  const metaText = (uri: string) => {
    const m = meta[uri];
    return m ? `${m.note ?? ''} ${(m.tags ?? []).join(' ')}`.toLowerCase() : '';
  };
  const metaEntry = (uri: string, m: DocMeta): DocEntry => ({ uri, name: m.name, mime: m.mime, isDir: false, size: m.size ?? 0, modified: 0 });

  const archived = useMemo(
    () =>
      Object.entries(meta)
        .filter(([, m]) => m.archived && (showLocked || !m.locked))
        .sort((a, b) => a[1].name.localeCompare(b[1].name, 'he'))
        .map(([uri, m]) => metaEntry(uri, m)),
    [meta, showLocked]
  );
  const tagList = useMemo(() => allTags(meta).filter((t) => t.count > 0), [meta]);
  const warranties = useMemo(
    () =>
      Object.entries(meta)
        .filter(([, m]) => m.warranty && m.expiry && daysUntil(m.expiry) >= 0 && (showLocked || !m.locked))
        .sort((a, b) => (a[1].expiry! < b[1].expiry! ? -1 : 1))
        .map(([uri, m]) => metaEntry(uri, m)),
    [meta, showLocked]
  );
  const bills = useMemo(
    () =>
      Object.entries(meta)
        .filter(([, m]) => m.bill && !m.bill.paid && !m.archived && (showLocked || !m.locked))
        .sort((a, b) => ((a[1].bill!.due ?? '9999') < (b[1].bill!.due ?? '9999') ? -1 : 1))
        .map(([uri, m]) => metaEntry(uri, m)),
    [meta, showLocked]
  );
  const listItems = useMemo(() => {
    if (!listView) return [];
    if (listView.kind === 'archive') return archived;
    if (listView.kind === 'warranty') return warranties;
    return Object.entries(meta)
      .filter(([, m]) => (m.tags ?? []).includes(listView.tag) && (showLocked || !m.locked) && (showArchived || !m.archived))
      .sort((a, b) => a[1].name.localeCompare(b[1].name, 'he'))
      .map(([uri, m]) => metaEntry(uri, m));
  }, [listView, meta, archived, warranties, showLocked, showArchived]);
  /** bySlot: full key ("id", "<person>/license", "c123") → document. Counts: everyone together, and per person. */
  const personalState = useMemo(() => {
    const bySlot = new Map<string, [string, DocMeta]>();
    Object.entries(meta).forEach(([u, m]) => m.personal && bySlot.set(m.personal, [u, m]));
    let missing = 0;
    let bad = 0;
    let ok = 0;
    const perWho: Record<string, { missing: number; bad: number }> = {};
    for (const w of [ME, ...family.people.map((p) => p.id)]) {
      perWho[w] = { missing: 0, bad: 0 };
      for (const slot of slotsFor(w)) {
        const k = fullKey(w, slot.key);
        if (personalHidden.includes(k)) continue;
        const d = bySlot.get(k);
        if (!d) {
          // a family member's file counts only the documents that were added for them
          if (w === ME) {
            missing++;
            perWho[w].missing++;
          }
        } else if (d[1].expiry && daysUntil(d[1].expiry) <= 30) {
          bad++;
          perWho[w].bad++;
        } else ok++;
      }
    }
    return { bySlot, missing, bad, ok, perWho };
  }, [meta, personalHidden, family]);
  const shownEntries = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = entries.filter(
      (e) =>
        !e.name.startsWith('.') &&
        !hidden(e.uri) &&
        (!q || e.name.toLowerCase().includes(q) || metaText(e.uri).includes(q)) &&
        passes(filter, e.mime, e.isDir) &&
        (e.isDir ? dateFilter === 'all' : passesDate(dateFilter, e.modified))
    );
    return list.sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      if (sortBy === 'date') return b.modified - a.modified;
      if (sortBy === 'size') return b.size - a.size;
      if (sortBy === 'manual' && current) {
        const o = order[current.uri] ?? [];
        const ia = o.indexOf(a.name);
        const ib = o.indexOf(b.name);
        if (ia !== ib) return (ia < 0 ? 1e9 : ia) - (ib < 0 ? 1e9 : ib);
      }
      return a.name.localeCompare(b.name, 'he');
    });
  }, [entries, search, sortBy, filter, order, current, meta, showLocked, showArchived, dateFilter]);

  /** Home search: file names (in the folders) + the notes and tags the user wrote. */
  const shownResults = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = [...(results ?? [])];
    if (q.length >= 2) {
      const have = new Set(list.map((e) => e.uri));
      for (const [uri, m] of Object.entries(meta))
        if (!have.has(uri) && (m.name.toLowerCase().includes(q) || metaText(uri).includes(q)))
          list.push({ uri, name: m.name, mime: m.mime, isDir: false, size: m.size ?? 0, modified: 0 });
    }
    return list.filter((e) => !hidden(e.uri) && passes(filter, e.mime, e.isDir) && passesDate(dateFilter, e.modified));
  }, [results, filter, meta, showLocked, showArchived, dateFilter, search]);

  const favs = useMemo(
    () =>
      Object.entries(meta)
        .filter(([, m]) => m.fav && !m.archived && (showLocked || !m.locked) && passes(filter, m.mime, false))
        .map(([uri, m]) => metaEntry(uri, m)),
    [meta, filter, showLocked]
  );
  const expiring = useMemo(
    () =>
      Object.entries(meta)
        .filter(([, m]) => m.expiry && !m.archived && (showLocked || !m.locked) && daysUntil(m.expiry) <= 60)
        .sort((a, b) => (a[1].expiry! < b[1].expiry! ? -1 : 1))
        .map(([uri, m]) => metaEntry(uri, m)),
    [meta, showLocked]
  );
  const recentShown = useMemo(
    () =>
      recent
        .filter((r) => !hidden(r.uri) && passes(filter, r.mime, false))
        .slice(0, 6)
        .map((r) => ({ uri: r.uri, name: r.name, mime: r.mime, isDir: false, size: 0, modified: 0 } as DocEntry)),
    [recent, filter, meta, showLocked]
  );

  // ---------- rendering ----------
  const cols = 3;
  const cell = Math.floor((width - 32 - (cols - 1) * 10) / cols);

  const subLine = (e: DocEntry) => {
    const parts: string[] = [];
    if (e.folder) parts.push('📂 ' + e.folder);
    if (e.size) parts.push(sizeText(e.size));
    if (e.modified) parts.push(new Date(e.modified).toLocaleDateString('he-IL'));
    return parts.join(' · ');
  };

  const badges = (e: DocEntry) => {
    const m = meta[e.uri];
    if (!m) return null;
    const ex = m.expiry ? expiryText(m.expiry) : null;
    const renewDue = m.renewYearly && m.expiry && daysUntil(m.expiry) < 0;
    const slot = slotOf(m.personal);
    return (
      <>
        <View style={styles.badgeRow}>
          {m.fav ? <Text style={styles.favMark}>⭐</Text> : null}
          {m.locked ? <Text style={styles.favMark}>🔒</Text> : null}
          {m.archived ? <Text style={styles.tagBadge}>🗄️ בארכיון</Text> : null}
          {slot ? <Text style={styles.tagBadge}>🗂️ {slot.label}</Text> : null}
          {m.bill && !m.bill.paid ? (
            <Text style={[styles.expiryBadge, !!m.bill.due && daysUntil(m.bill.due) <= 3 && styles.expiryBad]}>
              💳 {m.bill.amount ? moneyText(m.bill.amount) : 'לתשלום'}
              {m.bill.due ? ` · עד ${displayYMD(m.bill.due)}` : ''}
            </Text>
          ) : null}
          {m.bill && !m.bill.paid ? (
            <TouchableOpacity onPress={() => markPaid(metaEntry(e.uri, m))} hitSlop={6}>
              <Text style={styles.tagBadge}>✓ שולם</Text>
            </TouchableOpacity>
          ) : null}
          {m.bill?.paid ? <Text style={styles.tagBadge}>💳 ✓ שולם</Text> : null}
          {m.warranty ? <Text style={styles.tagBadge}>🧾 {m.warranty.product}</Text> : null}
          {m.prev ? <Text style={styles.tagBadge}>🕘 יש גרסה קודמת</Text> : null}
          {ex ? (
            <Text style={[styles.expiryBadge, ex.bad && styles.expiryBad]}>
              {renewDue ? '🔁 הגיע זמן החידוש' : `${m.renewYearly ? '🔁' : '⏰'} ${ex.text}`}
            </Text>
          ) : null}
          {(m.tags ?? []).map((t) => (
            <Text key={t} style={styles.tagBadge}>
              🏷️ {t}
            </Text>
          ))}
        </View>
        {m.note ? (
          <Text style={styles.noteLine} numberOfLines={1}>
            📝 {m.note}
          </Text>
        ) : null}
      </>
    );
  };

  const row = (e: DocEntry) => {
    const sel = selected?.has(e.uri);
    const t = e.isDir ? null : typeOf(e.mime);
    return (
      <View
        key={e.uri}
        ref={(v) => {
          if (!v) delete targetRefs.current[e.uri];
          else if (e.isDir || current) targetRefs.current[e.uri] = v;
        }}
        collapsable={false}
      >
      <TouchableOpacity
        style={[styles.row, sel && styles.rowSel, hover === e.uri && styles.dropHover, drag?.e.uri === e.uri && styles.dragSource]}
        onPress={() => openEntry(e)}
        onLongPress={undefined}
        delayLongPress={300}
      >
        {selected && !e.isDir ? <View style={[styles.check, sel && styles.checkOn]}>{sel ? <Text style={styles.checkMark}>✓</Text> : null}</View> : null}
        <View style={[styles.typeStripe, { backgroundColor: t ? TYPE_COLORS[t] : 'transparent' }]} />
        <Thumb e={e} size={44} styles={styles} locked={!!meta[e.uri]?.locked} />
        <View style={styles.flex1}>
          <Text style={styles.rowTitle} numberOfLines={2}>
            {e.name}
          </Text>
          {subLine(e) ? <Text style={styles.rowSub} numberOfLines={1}>{subLine(e)}</Text> : null}
          {badges(e)}
        </View>
        {e.isDir ? (
          <Text style={styles.chev}>‹</Text>
        ) : !selected ? (
          <TouchableOpacity onPress={() => openMenu(e)} hitSlop={12} style={styles.moreBtn}>
            <Text style={styles.moreText}>⋮</Text>
          </TouchableOpacity>
        ) : null}
      </TouchableOpacity>
      </View>
    );
  };

  const tile = (e: DocEntry) => {
    const sel = selected?.has(e.uri);
    return (
      <View
        key={e.uri}
        ref={(v) => {
          if (!v) delete targetRefs.current[e.uri];
          else if (e.isDir || current) targetRefs.current[e.uri] = v;
        }}
        collapsable={false}
      >
      <TouchableOpacity
        style={[styles.tile, { width: cell }, sel && styles.rowSel, hover === e.uri && styles.dropHover, drag?.e.uri === e.uri && styles.dragSource]}
        onPress={() => openEntry(e)}
        onLongPress={undefined}
        delayLongPress={300}
      >
        <Thumb e={e} size={cell - 12} styles={styles} locked={!!meta[e.uri]?.locked} />
        {meta[e.uri]?.fav ? <Text style={styles.tileFav}>⭐</Text> : null}
        {sel ? (
          <View style={[styles.check, styles.checkOn, styles.tileCheck]}>
            <Text style={styles.checkMark}>✓</Text>
          </View>
        ) : null}
        <Text style={styles.tileName} numberOfLines={2}>
          {e.name}
        </Text>
        {!e.isDir && !selected ? (
          <TouchableOpacity onPress={() => openMenu(e)} hitSlop={10} style={styles.tileMore}>
            <Text style={styles.moreText}>⋮</Text>
          </TouchableOpacity>
        ) : null}
      </TouchableOpacity>
      </View>
    );
  };

  const items = (list: DocEntry[]) =>
    view === 'grid' ? (
      <View style={styles.grid}>{list.map((e) => (e.isDir ? tile(e) : draggable(e, tile(e))))}</View>
    ) : (
      <View>{list.map((e) => (e.isDir ? row(e) : draggable(e, row(e))))}</View>
    );

  const filterBar = (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipsScroll} keyboardShouldPersistTaps="handled">
      {FILTERS.map(([k, label]) => (
        <TouchableOpacity key={k} style={[styles.chip, filter === k && styles.chipOn]} onPress={() => setFilter(k)}>
          <Text style={[styles.chipText, filter === k && styles.chipTextOn]}>{label}</Text>
        </TouchableOpacity>
      ))}
    </ScrollView>
  );

  const viewToggle = (
    <View style={styles.viewToggle}>
      {(
        [
          ['list', '☰'],
          ['grid', '▦'],
        ] as ['list' | 'grid', string][]
      ).map(([k, icon]) => (
        <TouchableOpacity key={k} style={[styles.viewBtn, view === k && styles.viewBtnOn]} onPress={() => switchView(k)}>
          <Text style={[styles.viewBtnText, view === k && styles.chipTextOn]}>{icon}</Text>
        </TouchableOpacity>
      ))}
    </View>
  );

  const selectBar = selected ? (
    <View style={styles.selectBar}>
      <Text style={styles.selectText}>נבחרו {selected.size}</Text>
      <TouchableOpacity style={styles.selectBtn} onPress={shareSelected}>
        <Text style={styles.selectBtnText}>📤 שתף</Text>
      </TouchableOpacity>
      {current ? (
        <TouchableOpacity
          style={styles.selectBtn}
          onPress={() => selected.size && openMoveTo(entries.filter((e) => selected.has(e.uri)))}
        >
          <Text style={styles.selectBtnText}>📂 העבר</Text>
        </TouchableOpacity>
      ) : null}
      <TouchableOpacity style={styles.selectBtn} onPress={mergeSelected}>
        <Text style={styles.selectBtnText}>📕 ל-PDF</Text>
      </TouchableOpacity>
      <TouchableOpacity style={styles.selectBtn} onPress={deleteSelected}>
        <Text style={[styles.selectBtnText, styles.danger]}>🗑️ מחק</Text>
      </TouchableOpacity>
      <TouchableOpacity style={styles.selectBtn} onPress={() => setSelected(null)}>
        <Text style={styles.selectBtnText}>ביטול</Text>
      </TouchableOpacity>
    </View>
  ) : null;

  const m = menu ? meta[menu.uri] : undefined;
  const menuPopup = (
    <PopupShell visible={!!menu} title={menu?.name ?? ''} onClose={closeMenu} yellow={false}>
      {menu && panel === 'menu' ? (
        <>
          {canPreview(menu.mime) ? (
            <>
              {preview?.uri !== menu.uri ? (
                <MenuItem styles={styles} label="👁️  הצג" onPress={() => { const e = menu; closeMenu(); openEntry(e); }} />
              ) : null}
              <MenuItem
                styles={styles}
                label="↗️  פתח באפליקציה אחרת"
                onPress={async () => {
                  const e = menu;
                  if (m?.locked && !(await ensureUnlocked('פתיחת מסמך נעול'))) return;
                  closeMenu();
                  openExternal(e);
                }}
              />
            </>
          ) : (
            <MenuItem styles={styles} label="📂  פתח" onPress={() => { const e = menu; closeMenu(); openEntry(e); }} />
          )}
          {canPreview(menu.mime) ? <MenuItem styles={styles} label="📱  הצג במסך מלא (בקופה)" onPress={() => showFull(menu)} /> : null}
          {m?.prev ? (
            <MenuItem
              styles={styles}
              label="🕘  גרסה קודמת"
              onPress={() => {
                const pm = meta[m.prev!];
                closeMenu();
                openEntry(pm ? metaEntry(m.prev!, pm) : { uri: m.prev!, name: 'גרסה קודמת', mime: menu.mime, isDir: false, size: 0, modified: 0 });
              }}
            />
          ) : null}
          {m?.newer ? (
            <MenuItem
              styles={styles}
              label="🆕  הגרסה החדשה"
              onPress={() => {
                const nm = meta[m.newer!];
                closeMenu();
                openEntry(nm ? metaEntry(m.newer!, nm) : { uri: m.newer!, name: 'הגרסה החדשה', mime: menu.mime, isDir: false, size: 0, modified: 0 });
              }}
            />
          ) : null}
          <MenuItem styles={styles} label={m?.fav ? '☆  הסר ממועדפים' : '⭐  הוסף למועדפים'} onPress={() => toggleFav(menu)} />
          <MenuItem
            styles={styles}
            label={m?.expiry ? `⏰  תוקף: ${displayYMD(m.expiry)}` : '⏰  קבע תוקף ותזכורת'}
            onPress={() => setPanel('expiry')}
          />
          {m?.renewYearly && m.expiry && daysUntil(m.expiry) <= 30 ? (
            <MenuItem styles={styles} label={`🔁  חידשתי – העבר ל-${displayYMD(addYear(m.expiry))}`} onPress={() => renewNow(menu)} />
          ) : null}
          <MenuItem
            styles={styles}
            label={
              m?.bill
                ? `💳  לתשלום${m.bill.amount ? ` ${moneyText(m.bill.amount)}` : ''}${m.bill.due ? ` עד ${displayYMD(m.bill.due)}` : ''}${m.bill.paid ? ' · ✓ שולם' : ''}`
                : '💳  חשבון לתשלום'
            }
            onPress={() => openBill(menu)}
          />
          <MenuItem
            styles={styles}
            label={m?.warranty ? `🧾  אחריות: ${m.warranty.product} עד ${displayYMD(addMonths(m.warranty.bought, m.warranty.months))}` : '🧾  קבלה עם אחריות'}
            onPress={() => openWarranty(menu)}
          />
          <MenuItem
            styles={styles}
            label={m?.note ? '📝  ערוך הערה' : '📝  הוסף הערה'}
            onPress={() => {
              setNoteText(m?.note ?? '');
              setPanel('note');
            }}
          />
          <MenuItem
            styles={styles}
            label={m?.tags?.length ? `🏷️  תגיות: ${m.tags.join(', ')}` : '🏷️  תגיות'}
            onPress={() => {
              setNewTag('');
              setPanel('tags');
            }}
          />
          <MenuItem
            styles={styles}
            label={slotOf(m?.personal) ? `🗂️  בתיק האישי: ${slotOf(m?.personal)!.label}` : '🗂️  הוסף לתיק האישי'}
            onPress={() => {
              setPickWho(m?.personal ? splitKey(m.personal).who : ME);
              setPanel('personal');
            }}
          />
          <MenuItem styles={styles} label="🔗  צרף למשימה או לפתק" onPress={() => setPanel('link')} />
          <MenuItem
            styles={styles}
            label="📤  שיתוף"
            onPress={async () => {
              if (m?.locked && !(await ensureUnlocked('שיתוף מסמך נעול'))) return;
              GeoAlarm.shareDocument(menu.uri, menu.mime);
            }}
          />
          {canPreview(menu.mime) ? (
            <MenuItem styles={styles} label="📦  שיתוף מכווץ (קובץ קטן לוואטסאפ ומייל)" onPress={() => shareSmall(menu)} />
          ) : null}
          {canPreview(menu.mime) ? (
            <MenuItem
              styles={styles}
              label="🛡️  שתף עם סימן ״העתק״"
              onPress={() => {
                setMarked(null);
                setPanel('mark');
              }}
            />
          ) : null}
          {canPreview(menu.mime) ? <MenuItem styles={styles} label="✍️  חתימה על המסמך" onPress={() => startSign(menu)} /> : null}
          {canPreview(menu.mime) ? (
            <MenuItem styles={styles} label="✨  סכם, שאל או תרגם (בינה מלאכותית)" onPress={() => summarizeDoc(menu)} />
          ) : null}
          {canPreview(menu.mime) ? (
            <MenuItem styles={styles} label="🔎  זהה טקסט (הצעת שם ותוקף)" onPress={() => readDocText(menu)} />
          ) : null}
          {canPreview(menu.mime) ? <MenuItem styles={styles} label="📋  הטקסט שבמסמך (להעתקה)" onPress={() => showDocText(menu)} /> : null}
          {menu.mime.includes('pdf') || menu.mime.startsWith('image/') ? (
            <MenuItem
              styles={styles}
              label="🔐  שיתוף כ-PDF עם סיסמה"
              onPress={() => {
                setPassword('');
                setPanel('protect');
              }}
            />
          ) : null}
          <MenuItem styles={styles} label={m?.locked ? '🔓  בטל נעילה' : '🔒  נעל (טביעת אצבע)'} onPress={() => toggleLock(menu)} />
          <MenuItem
            styles={styles}
            label="✏️  שינוי שם"
            onPress={() => {
              setRenameText(menu.name.replace(/\.[^.]+$/, ''));
              setPanel('rename');
            }}
          />
          <MenuItem
            styles={styles}
            label="☑️  בחירה מרובה"
            onPress={() => {
              setSelected(new Set([menu.uri]));
              closeMenu();
            }}
          />
          {current ? <MenuItem styles={styles} label="📂  העבר אל…" onPress={() => openMoveTo([menu])} /> : null}
          {menu.mime === 'application/pdf' ? (
            <MenuItem styles={styles} label="📑  עמודים: מחק / סדר / הוצא" onPress={() => openPages(menu)} />
          ) : null}
          {menu.mime === 'application/pdf' ? (
            <MenuItem styles={styles} label="➕  הוסף עמודים" onPress={() => setPanel('pages')} />
          ) : null}
          {menu.mime === 'application/pdf' ? (
            <MenuItem styles={styles} label="🔄  סובב עמודים" onPress={() => setPanel('rotate')} />
          ) : null}
          <MenuItem styles={styles} label={m?.archived ? '📤  הוצא מהארכיון' : '🗄️  העבר לארכיון'} onPress={() => toggleArchive(menu)} />
          <MenuItem styles={styles} label="🗑️  מחיקה" danger onPress={() => doDelete(menu)} />
        </>
      ) : null}

      {menu && panel === 'text' ? (
        docTextView === undefined ? (
          <View style={{ paddingVertical: 20 }}>
            <ActivityIndicator />
            <Text style={[styles.hint, { textAlign: 'center' }]}>⏳ קורא את הטקסט (בתוך הטלפון)…</Text>
          </View>
        ) : !docTextView || !docTextView.trim() ? (
          <Text style={styles.hint}>לא הצלחתי לקרוא טקסט מהקובץ (אולי הסריקה לא חדה, או שהקובץ מוגן).</Text>
        ) : (
          <>
            <Text style={styles.popupHint}>לחיצה ארוכה על מילה מסמנת אותה. גוררים את הסימון ולוחצים "העתק".</Text>
            <TextInput
              style={styles.textBox}
              value={docTextView}
              onChangeText={() => {}}
              multiline
              showSoftInputOnFocus={false}
              scrollEnabled
              textAlignVertical="top"
            />
            <View style={styles.trashBtns}>
              <TouchableOpacity
                style={styles.trashBtn}
                onPress={async () => {
                  await Clipboard.setStringAsync(docTextView);
                  Alert.alert('📋 הועתק ✓', 'כל הטקסט הועתק. אפשר להדביק אותו בכל מקום.');
                }}
              >
                <Text style={styles.actionText}>📋 העתק הכול</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.trashBtn} onPress={() => Share.share({ message: docTextView }).catch(() => {})}>
                <Text style={styles.actionText}>📤 שתף טקסט</Text>
              </TouchableOpacity>
            </View>
          </>
        )
      ) : null}

      {menu && panel === 'mark' ? (
        <>
          <Text style={styles.hint}>
            על כל עמוד יופיע באלכסון "העתק", למי זה מיועד והתאריך. כך אי אפשר להשתמש בצילום למשהו אחר. הקובץ שלך נשאר כמו שהוא.
          </Text>
          <Text style={styles.label}>לשימוש של מי?</Text>
          <TextInput
            style={styles.input}
            value={markFor}
            onChangeText={(t) => {
              setMarkFor(t);
              setMarked(null);
            }}
            placeholder="למשל: הבנק"
            placeholderTextColor={c.muted}
          />
          <View style={styles.chipsWrap}>
            {['הבנק', 'חברת הביטוח', 'משרד הפנים', 'העבודה', 'רשות המסים', 'המשכיר'].map((q) => (
              <TouchableOpacity
                key={q}
                style={[styles.chip, markFor === q && styles.chipOn]}
                onPress={() => {
                  setMarkFor(q);
                  setMarked(null);
                }}
              >
                <Text style={[styles.chipText, markFor === q && styles.chipTextOn]}>{q}</Text>
              </TouchableOpacity>
            ))}
          </View>
          <Text style={styles.markPreview}>{markText()}</Text>
          {!marked ? (
            <TouchableOpacity style={styles.bigBtn} onPress={() => makeMarked(menu)}>
              <Text style={styles.bigBtnText}>🛡️ הכן העתק</Text>
            </TouchableOpacity>
          ) : (
            <>
              {marked.pic ? (
                <Image
                  source={{ uri: marked.pic.uri }}
                  style={{ width: '100%', aspectRatio: marked.pic.width / marked.pic.height, marginTop: 10, borderRadius: 8 }}
                  resizeMode="contain"
                />
              ) : null}
              <TouchableOpacity style={styles.bigBtn} onPress={shareMarked}>
                <Text style={styles.bigBtnText}>📤 שתף</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.trashBtn, { marginTop: 8 }]} onPress={() => saveMarked(menu)}>
                <Text style={styles.actionText}>💾 שמור עותק בתיקייה</Text>
              </TouchableOpacity>
            </>
          )}
        </>
      ) : null}

      {menu && panel === 'bill' ? (
        <>
          <Text style={styles.hint}>חשבון שצריך לשלם (חשמל, מים, ארנונה…). יופיע במסך המסמכים תחת "💳 לתשלום", עם תזכורת יום לפני.</Text>
          <Text style={styles.label}>כמה לשלם (₪)</Text>
          <TextInput
            style={styles.input}
            value={billAmount}
            onChangeText={setBillAmount}
            keyboardType="decimal-pad"
            placeholder="למשל: 345.60"
            placeholderTextColor={c.muted}
          />
          <Text style={styles.label}>עד מתי</Text>
          <TouchableOpacity style={styles.trashBtn} onPress={() => pickDate(billDue, (ymd) => setBillDue(ymd), false)}>
            <Text style={styles.actionText}>📅 {billDue ? displayYMD(billDue) : 'בחר תאריך'}</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.bigBtn} onPress={() => saveBill(menu)}>
            <Text style={styles.bigBtnText}>💾 שמור</Text>
          </TouchableOpacity>
          {m?.bill ? (
            <View style={styles.trashBtns}>
              <TouchableOpacity
                style={styles.trashBtn}
                onPress={async () => {
                  await markPaid(menu, !m.bill!.paid);
                  setPanel('menu');
                }}
              >
                <Text style={styles.actionText}>{m.bill.paid ? '↩ עוד לא שולם' : '✓ שולם'}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.trashBtn}
                onPress={async () => {
                  await setBill(menu, undefined);
                  setPanel('menu');
                }}
              >
                <Text style={[styles.actionText, styles.danger]}>🗑 זה לא חשבון</Text>
              </TouchableOpacity>
            </View>
          ) : null}
        </>
      ) : null}

      {menu && panel === 'warranty' ? (
        <>
          <Text style={styles.hint}>קבלה על מוצר עם אחריות. התוקף נקבע לבד מתאריך הקנייה, ותקבל תזכורת חודש לפני שהאחריות נגמרת.</Text>
          <Text style={styles.label}>מה קנית</Text>
          <TextInput
            style={styles.input}
            value={warProduct}
            onChangeText={setWarProduct}
            placeholder="למשל: מקרר"
            placeholderTextColor={c.muted}
          />
          <Text style={styles.label}>אחריות של</Text>
          <View style={styles.chipsWrap}>
            {[6, 12, 24, 36, 60].map((n) => (
              <TouchableOpacity key={n} style={[styles.chip, warMonths === n && styles.chipOn]} onPress={() => setWarMonths(n)}>
                <Text style={[styles.chipText, warMonths === n && styles.chipTextOn]}>
                  {n === 6 ? 'חצי שנה' : n === 12 ? 'שנה' : n === 24 ? 'שנתיים' : n === 36 ? '3 שנים' : '5 שנים'}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
          <Text style={styles.label}>תאריך הקנייה</Text>
          <TouchableOpacity style={styles.trashBtn} onPress={() => pickDate(warBought, (ymd) => setWarBought(ymd), false)}>
            <Text style={styles.actionText}>📅 {displayYMD(warBought)}</Text>
          </TouchableOpacity>
          <Text style={styles.popupHint}>האחריות בתוקף עד {displayYMD(addMonths(warBought, warMonths))}</Text>
          <TouchableOpacity style={styles.bigBtn} onPress={() => saveWarranty(menu)}>
            <Text style={styles.bigBtnText}>💾 שמור</Text>
          </TouchableOpacity>
          {m?.warranty ? (
            <TouchableOpacity
              style={[styles.trashBtn, { marginTop: 8 }]}
              onPress={async () => {
                await setWarranty(menu, undefined);
                setPanel('menu');
              }}
            >
              <Text style={[styles.actionText, styles.danger]}>🗑 הסר את האחריות</Text>
            </TouchableOpacity>
          ) : null}
        </>
      ) : null}

      {menu && panel === 'ocr' ? (
        !ocr ? (
          <View style={{ paddingVertical: 20 }}>
            <ActivityIndicator />
            <Text style={[styles.hint, { textAlign: 'center' }]}>⏳ קורא את הטקסט (בתוך הטלפון)…</Text>
          </View>
        ) : (
          <>
            {!ocr.text || !ocr.text.trim() ? (
              <Text style={styles.hint}>לא הצלחתי לקרוא טקסט מהקובץ (אולי הסריקה לא חדה, או שהקובץ מוגן).</Text>
            ) : null}
            {ocr.sg.name ? (
              <MenuItem
                styles={styles}
                label={`✏️  שנה שם ל"${ocr.sg.name}"`}
                onPress={() => {
                  setRenameText(ocr.sg.name!);
                  setPanel('rename');
                }}
              />
            ) : null}
            {ocr.sg.expiry ? (
              <MenuItem
                styles={styles}
                label={`📅  קבע תוקף ${displayYMD(ocr.sg.expiry)}${ocr.sg.expiryByKeyword ? '' : ' (ניחוש)'}`}
                onPress={async () => {
                  await applySuggest(menu, ocr.sg.expiry);
                  setPanel('expiry');
                }}
              />
            ) : null}
            {slotOf(ocr.sg.slot) && m?.personal !== ocr.sg.slot ? (
              <MenuItem
                styles={styles}
                label={`🗂️  הוסף לתיק האישי: ${slotOf(ocr.sg.slot)!.label}`}
                onPress={async () => {
                  await applySuggest(menu, undefined, ocr.sg.slot);
                  setPanel('menu');
                }}
              />
            ) : null}
            {ocr.sg.tag && !(m?.tags ?? []).includes(ocr.sg.tag) ? (
              <MenuItem
                styles={styles}
                label={`🏷️  הוסף תגית: ${ocr.sg.tag}`}
                onPress={() => applySuggest(menu, undefined, undefined, ocr.sg.tag)}
              />
            ) : null}
            {ocr.text && ocr.text.trim().length >= 15 ? (
              aiSmart?.name ? (
                <>
                  <MenuItem
                    styles={styles}
                    label={`✨  שנה שם ל"${aiSmart.name}"`}
                    onPress={() => {
                      setRenameText(aiSmart.name!);
                      setPanel('rename');
                    }}
                  />
                  {aiSmart.expiry ? (
                    <MenuItem
                      styles={styles}
                      label={`✨  קבע תוקף ${displayYMD(aiSmart.expiry)}`}
                      onPress={async () => {
                        await applySuggest(menu, aiSmart.expiry);
                        setPanel('expiry');
                      }}
                    />
                  ) : null}
                </>
              ) : (
                <MenuItem
                  styles={styles}
                  label={aiSmart?.busy ? '✨ חושב…' : aiSmart?.err ? `⚠️ ${aiSmart.err}` : '✨  הצעה חכמה (שם ותוקף)'}
                  onPress={() => (aiSmart?.busy ? undefined : smartSuggest())}
                />
              )
            ) : null}
            {ocr.text && ocr.text.trim() && !ocr.sg.name && !ocr.sg.expiry ? (
              <Text style={styles.hint}>לא מצאתי שם או תאריך תוקף בטקסט.</Text>
            ) : null}
            {ocr.text && ocr.text.trim() ? (
              <>
                <Text style={styles.label}>הטקסט שזוהה</Text>
                <Text style={styles.ocrText} selectable>
                  {ocr.text.trim().slice(0, 1500)}
                </Text>
              </>
            ) : null}
          </>
        )
      ) : null}

      {menu && panel === 'ai' && aiSum ? (
        aiSum.step ? (
          <View style={{ paddingVertical: 20 }}>
            <ActivityIndicator />
            <Text style={[styles.hint, { textAlign: 'center' }]}>{aiSum.step}</Text>
          </View>
        ) : aiSum.err ? (
          <Text style={styles.hint}>{aiSum.err}</Text>
        ) : aiSum.res ? (
          <>
            <Text style={styles.label}>✨ סיכום</Text>
            <Text style={styles.ocrText} selectable>
              {aiSum.res.summary}
            </Text>
            {aiSum.res.dates.length ? <Text style={styles.label}>תאריכים חשובים</Text> : null}
            {aiSum.res.dates.map((d) => {
              const done = aiSum.added.includes(d.date + d.what);
              return (
                <React.Fragment key={d.date + d.what}>
                  <MenuItem
                    styles={styles}
                    label={done ? `✓  נוספה משימה: ${d.what} · ${displayYMD(d.date)}` : `➕  משימה: ${d.what} · ${displayYMD(d.date)}`}
                    onPress={() => (done ? undefined : taskFromDate(menu, d))}
                  />
                  {d.expiry && m?.expiry !== d.date ? (
                    <MenuItem
                      styles={styles}
                      label={`📅  קבע תוקף למסמך: ${displayYMD(d.date)}`}
                      onPress={async () => {
                        await applySuggest(menu, d.date);
                        setPanel('expiry');
                      }}
                    />
                  ) : null}
                </React.Fragment>
              );
            })}
            <Text style={styles.label}>✨ שאל על המסמך</Text>
            <TextInput
              style={styles.input}
              value={aiQ}
              onChangeText={setAiQ}
              placeholder="למשל: כמה צריך לשלם ועד מתי?"
              placeholderTextColor={c.muted}
              onSubmitEditing={askDoc}
              returnKeyType="send"
            />
            <MenuItem styles={styles} label={aiSum.busy === '✨ מחפש תשובה…' ? aiSum.busy : '✨  שאל'} onPress={() => (aiSum.busy ? undefined : askDoc())} />
            {aiSum.answer ? (
              <Text style={styles.ocrText} selectable>
                {aiSum.answer}
              </Text>
            ) : null}
            <MenuItem
              styles={styles}
              label={aiSum.busy === '✨ מתרגם…' ? aiSum.busy : '🌐  ✨ תרגם לעברית'}
              onPress={() => (aiSum.busy ? undefined : translateDoc())}
            />
            {aiSum.translation ? (
              <Text style={styles.ocrText} selectable>
                {aiSum.translation}
              </Text>
            ) : null}
            <Text style={styles.hint}>נעשה ע"י בינה מלאכותית ועלול לטעות – בדוק מול המסמך לפני שמסתמכים עליו.</Text>
          </>
        ) : null
      ) : null}

      {menu && panel === 'note' ? (
        <>
          <Text style={styles.hint}>הערה חופשית למסמך (למשל מספר פוליסה, טלפון של הסוכן, איפה המקור). אפשר לחפש לפי ההערה.</Text>
          <TextInput
            style={[styles.input, styles.noteInput]}
            value={noteText}
            onChangeText={setNoteText}
            placeholder="כתוב הערה…"
            placeholderTextColor={c.muted}
            multiline
            autoFocus
            textAlignVertical="top"
          />
          <TouchableOpacity style={styles.bigBtn} onPress={() => saveNote(menu)}>
            <Text style={styles.bigBtnText}>שמור</Text>
          </TouchableOpacity>
        </>
      ) : null}

      {menu && panel === 'tags' ? (
        <>
          <Text style={styles.hint}>לחץ על תגית כדי לסמן או להסיר. במסך הראשי של המסמכים אפשר לראות את כל המסמכים של תגית.</Text>
          <View style={styles.chipsWrap}>
            {allTags(meta).map(({ tag }) => {
              const on = (m?.tags ?? []).includes(tag);
              return (
                <TouchableOpacity key={tag} style={[styles.chip, on && styles.chipOn]} onPress={() => toggleTag(menu, tag)}>
                  <Text style={[styles.chipText, on && styles.chipTextOn]}>{on ? '✓ ' : ''}{tag}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
          <View style={styles.tagAddRow}>
            <TextInput
              style={[styles.input, styles.flex1]}
              value={newTag}
              onChangeText={setNewTag}
              placeholder="תגית חדשה"
              placeholderTextColor={c.muted}
              onSubmitEditing={() => addTag(menu)}
            />
            <TouchableOpacity style={styles.tagAddBtn} onPress={() => addTag(menu)}>
              <Text style={styles.bigBtnText}>הוסף</Text>
            </TouchableOpacity>
          </View>
          <TouchableOpacity style={styles.bigBtn} onPress={() => setPanel('menu')}>
            <Text style={styles.bigBtnText}>סיום</Text>
          </TouchableOpacity>
        </>
      ) : null}

      {menu && panel === 'personal' ? (
        <>
          <Text style={styles.hint}>איזה מסמך זה? הוא יופיע ב"תיק האישי" ותוכל לראות שם מה חסר ומה פג תוקף.</Text>
          {family.people.length ? (
            <View style={styles.chipsWrap}>
              {[ME, ...family.people.map((p) => p.id)].map((w) => (
                <TouchableOpacity key={w} style={[styles.chip, pickWho === w && styles.chipOn]} onPress={() => setPickWho(w)}>
                  <Text style={[styles.chipText, pickWho === w && styles.chipTextOn]}>{w === ME ? '👤 אני' : `👤 ${personName(w)}`}</Text>
                </TouchableOpacity>
              ))}
            </View>
          ) : null}
          {slotsFor(pickWho).map((slot) => {
            const k = fullKey(pickWho, slot.key);
            const on = m?.personal === k;
            const other = !on ? personalState.bySlot.get(k) : undefined;
            return (
              <MenuItem
                key={k}
                styles={styles}
                label={`${on ? '●' : '○'}  ${slot.icon} ${slot.label}${other ? '  (יחליף את הקיים)' : ''}`}
                onPress={async () => {
                  await assignSlot(menu, on ? null : k);
                  setPanel('menu');
                }}
              />
            );
          })}
        </>
      ) : null}

      {menu && panel === 'pages' ? (
        <>
          <Text style={styles.popupHint}>העמודים החדשים יתווספו בסוף הקובץ.</Text>
          <MenuItem styles={styles} label="📷  סרוק עמודים" onPress={() => addPages(menu, 'scan')} />
          <MenuItem styles={styles} label="🖼️  תמונות מהגלריה" onPress={() => addPages(menu, 'gallery')} />
        </>
      ) : null}

      {menu && panel === 'rotate' ? (
        <>
          <Text style={styles.popupHint}>כל העמודים בקובץ יסתובבו.</Text>
          {(
            [
              [90, '↻  90° ימינה'],
              [180, '🔃  180° (דף הפוך)'],
              [270, '↺  90° שמאלה'],
            ] as [number, string][]
          ).map(([deg, label]) => (
            <MenuItem
              key={deg}
              styles={styles}
              label={label}
              onPress={async () => {
                const e = menu;
                closeMenu();
                setScanBusy(true);
                const ok = await GeoAlarm.rotatePdf(e.uri, deg);
                setScanBusy(false);
                if (!ok) Alert.alert('סיבוב', 'לא הצלחתי לסובב את הקובץ.');
                refresh();
              }}
            />
          ))}
        </>
      ) : null}

      {menu && panel === 'protect' ? (
        <>
          <Text style={styles.hint}>
            ישותף עותק של הקובץ שנפתח רק עם הסיסמה. הקובץ אצלך נשאר בלי סיסמה. את הסיסמה כדאי לשלוח בנפרד (למשל בהודעה אחרת).
          </Text>
          <TextInput
            style={styles.input}
            value={password}
            onChangeText={setPassword}
            placeholder="סיסמה (לפחות 4 תווים)"
            placeholderTextColor={c.muted}
            autoFocus
            autoCapitalize="none"
            autoCorrect={false}
            onSubmitEditing={() => shareProtected(menu)}
          />
          <TouchableOpacity style={styles.bigBtn} onPress={() => shareProtected(menu)}>
            <Text style={styles.bigBtnText}>🔐 שתף עם סיסמה</Text>
          </TouchableOpacity>
        </>
      ) : null}

      {menu && panel === 'rename' ? (
        <>
          <TextInput style={styles.input} value={renameText} onChangeText={setRenameText} autoFocus placeholderTextColor={c.muted} />
          <TouchableOpacity style={styles.bigBtn} onPress={doRename}>
            <Text style={styles.bigBtnText}>שמור</Text>
          </TouchableOpacity>
        </>
      ) : null}

      {menu && panel === 'expiry' ? (
        <>
          <Text style={styles.hint}>מתי המסמך מפסיק להיות בתוקף? (ביטוח, רישיון, אחריות...)</Text>
          <TouchableOpacity style={styles.dateBtn} onPress={() => setExpiry(menu)}>
            <Text style={styles.dateBtnText}>📅 {m?.expiry ? displayYMD(m.expiry) : 'בחר תאריך'}</Text>
          </TouchableOpacity>
          {m?.expiry ? (
            <>
              <Text style={styles.label}>תזכורת לפני</Text>
              <View style={styles.chipsWrap}>
                {[0, 7, 14, 30, 60].map((d) => (
                  <TouchableOpacity
                    key={d}
                    style={[styles.chip, (m.remindDays ?? 0) === d && styles.chipOn]}
                    onPress={() => setRemindDays(menu, d)}
                  >
                    <Text style={[styles.chipText, (m.remindDays ?? 0) === d && styles.chipTextOn]}>
                      {d === 0 ? 'בלי' : `${d} ימים`}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
              <Text style={styles.hint}>התזכורת תצלצל ב-9:00 בבוקר.</Text>
              <MenuItem
                styles={styles}
                label={`${m.renewYearly ? '☑' : '☐'}  🔁 מסמך שמתחדש כל שנה (רישיון רכב, ביטוח…)`}
                onPress={() => toggleRenew(menu)}
              />
              {m.renewYearly ? (
                <>
                  <Text style={styles.hint}>
                    כשתחדש, לחץ "חידשתי" והתוקף והתזכורת יעברו לשנה הבאה ({displayYMD(addYear(m.expiry))}).
                  </Text>
                  <MenuItem styles={styles} label="🔁  חידשתי – העבר לשנה הבאה" onPress={() => renewNow(menu)} />
                </>
              ) : null}
              <MenuItem styles={styles} label="🗑️  הסר תוקף" danger onPress={() => clearExpiry(menu)} />
            </>
          ) : null}
          <TouchableOpacity style={styles.bigBtn} onPress={() => setPanel('menu')}>
            <Text style={styles.bigBtnText}>סיום</Text>
          </TouchableOpacity>
        </>
      ) : null}

      {menu && panel === 'link' ? <LinkPanel e={menu} notes={notes} styles={styles} onTask={linkToTask} onNote={linkToNote} /> : null}
    </PopupShell>
  );

  const moveFolder = movePath[movePath.length - 1];
  const moveToPopup = (
    <PopupShell
      visible={!!moveItems}
      title={moveItems && moveItems.length > 1 ? `העברת ${moveItems.length} קבצים` : `העברת "${moveItems?.[0]?.name ?? ''}"`}
      onClose={() => setMoveItems(null)}
      yellow={false}
    >
      {movePath.length ? (
        <TouchableOpacity onPress={() => setMovePath(movePath.slice(0, -1))} style={styles.back}>
          <Text style={styles.backText}>› {movePath.length > 1 ? movePath[movePath.length - 2].name : 'כל התיקיות'}</Text>
        </TouchableOpacity>
      ) : null}
      <Text style={styles.section}>{moveFolder ? `📂 ${moveFolder.name}` : 'בחר תיקייה'}</Text>
      {!moveFolder
        ? folders.map((f) => (
            <MenuItem key={f.uri} styles={styles} label={`📁  ${f.name}`} onPress={() => setMovePath([f])} />
          ))
        : moveDirs === null
          ? <ActivityIndicator style={styles.spinner} />
          : moveDirs.map((d) => (
              <MenuItem
                key={d.uri}
                styles={styles}
                label={`📁  ${d.name}  ‹`}
                onPress={() => setMovePath([...movePath, { uri: d.uri, name: d.name }])}
              />
            ))}
      {moveFolder && moveDirs && moveDirs.length === 0 ? <Text style={styles.popupHint}>אין כאן תת-תיקיות.</Text> : null}
      {moveFolder ? (
        <TouchableOpacity
          style={[styles.actionBtn, styles.actionPrimary, { marginTop: 12 }]}
          onPress={() => moveItems && moveTo(moveItems, moveFolder)}
        >
          <Text style={styles.actionPrimaryText}>📥 העבר לכאן</Text>
        </TouchableOpacity>
      ) : null}
    </PopupShell>
  );

  const qualityPopup = (
    <PopupShell visible={qualityPick} title="איכות סריקה" onClose={() => setQualityPick(false)} yellow={false}>
      {(Object.keys(QUALITY_LABEL) as ScanQuality[]).map((q) => (
        <MenuItem
          key={q}
          styles={styles}
          label={`${quality === q ? '●' : '○'}  ${QUALITY_LABEL[q]}`}
          onPress={() => {
            setQuality(q);
            saveScanQuality(q);
            setQualityPick(false);
          }}
        />
      ))}
      <Text style={styles.popupHint}>"מקורי" שומר את ה-PDF של הסורק בלי הניקוי שלי.</Text>
    </PopupShell>
  );

  const qualityLine = (
    <TouchableOpacity onPress={() => setQualityPick(true)} hitSlop={6}>
      <Text style={styles.popupHint}>📷 איכות סריקה: {QUALITY_LABEL[quality]} ▾</Text>
    </TouchableOpacity>
  );

  const ghost = drag ? (
    <View
      pointerEvents="none"
      style={[styles.ghost, { left: Math.max(4, drag.x - rootPos.current.x - 110), top: drag.y - rootPos.current.y - 70 }]}
    >
      <Text style={styles.ghostText} numberOfLines={1}>
        {docIcon(drag.e.mime)} {drag.e.name}
      </Text>
      <Text style={styles.ghostSub}>
        {!hover ? 'גרור אל תיקייה או בין קבצים' : entries.some((x) => x.uri === hover && !x.isDir) ? 'שחרר כדי לסדר כאן' : 'שחרר כדי להעביר'}
      </Text>
    </View>
  ) : null;

  const newFolderPopup = (
    <PopupShell visible={newFolder !== null} title="📁 תיקייה חדשה" onClose={() => setNewFolder(null)} yellow={false}>
      <TextInput
        style={[styles.input, { marginBottom: 12 }]}
        placeholder="שם התיקייה"
        placeholderTextColor={c.muted}
        value={newFolder ?? ''}
        onChangeText={setNewFolder}
        autoFocus
        onSubmitEditing={createFolder}
      />
      {!current ? (
        <>
          <Text style={styles.popupHint}>איפה לשמור?</Text>
          <TouchableOpacity style={[styles.folderChoice, !newFolderDrive && styles.folderChoiceOn]} onPress={() => setNewFolderDrive(false)}>
            <Text style={styles.folderChoiceTitle}>{!newFolderDrive ? '🔘' : '⚪'} 📱 בטלפון</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.folderChoice, newFolderDrive && styles.folderChoiceOn]} onPress={() => setNewFolderDrive(true)}>
            <Text style={styles.folderChoiceTitle}>{newFolderDrive ? '🔘' : '⚪'} 📱 בטלפון + ☁️ גם בגוגל דרייב</Text>
            <Text style={styles.rowSub}>עובד גם בלי אינטרנט, ומועתק לבד לדרייב.</Text>
          </TouchableOpacity>
        </>
      ) : null}
      <TouchableOpacity
        style={[styles.actionBtn, styles.actionPrimary, { marginTop: 12 }, !(newFolder ?? '').trim() && { opacity: 0.5 }]}
        disabled={!(newFolder ?? '').trim()}
        onPress={createFolder}
      >
        <Text style={styles.actionPrimaryText}>צור</Text>
      </TouchableOpacity>
      {!current ? (
        <TouchableOpacity
          onPress={() => {
            setNewFolder(null);
            connectFolder();
          }}
          hitSlop={8}
        >
          <Text style={styles.helpLink}>יש לך כבר תיקייה בטלפון? לחץ כאן כדי להוסיף אותה</Text>
        </TouchableOpacity>
      ) : null}
    </PopupShell>
  );

  const trashBytes = trashSize(trash);
  const trashFull = trashBytes > TRASH_WARN_BYTES;
  const trashSummary = trash.length
    ? `${trash.length === 1 ? 'מסמך אחד' : `${trash.length} מסמכים`}, ${sizeText(trashBytes) || '0 KB'}`
    : 'ריק';
  const trashRow = (
    <TouchableOpacity style={[styles.row, trashFull && styles.trashFull]} onPress={() => setTrashOpen(true)}>
      <Text style={styles.folderIcon}>🗑️</Text>
      <View style={styles.flex1}>
        <Text style={styles.rowTitle}>סל מחזור · {trashSummary}</Text>
        <Text style={[styles.rowSub, trashFull && styles.danger]}>
          {trashFull ? '⚠️ הסל תופס הרבה מקום – כדאי לרוקן אותו' : `מסמכים שנמחקו נשמרים כאן ${TRASH_DAYS} יום`}
        </Text>
      </View>
      <Text style={styles.chev}>‹</Text>
    </TouchableOpacity>
  );

  const lockedBar = (count: number) =>
    showLocked ? (
      <TouchableOpacity onPress={() => setShowLocked(false)} hitSlop={6}>
        <Text style={styles.popupHint}>🔓 מוצגים גם המסמכים הנעולים · הסתר אותם</Text>
      </TouchableOpacity>
    ) : count ? (
      <TouchableOpacity onPress={revealLocked} hitSlop={6}>
        <Text style={styles.popupHint}>
          🔒 {count === 1 ? 'מסמך נעול אחד מוסתר' : `${count} מסמכים נעולים מוסתרים`} · הצג (טביעת אצבע)
        </Text>
      </TouchableOpacity>
    ) : null;

  const trashPopup = (
    <PopupShell
      visible={trashOpen}
      title={`🗑️ סל מחזור · ${trashSummary}`}
      onClose={() => setTrashOpen(false)}
      yellow={false}
      footer={
        trash.length ? (
          <TouchableOpacity style={[styles.bigBtn, styles.dangerBtn]} onPress={doEmptyTrash}>
            <Text style={styles.bigBtnText}>🗑️ רוקן סל</Text>
          </TouchableOpacity>
        ) : undefined
      }
    >
      {trashFull ? (
        <View style={styles.warnBox}>
          <Text style={styles.warnText}>הסל עבר 100MB. כדאי לרוקן אותו כדי לפנות מקום בטלפון.</Text>
        </View>
      ) : null}
      {trash.length === 0 ? (
        <Text style={styles.empty}>הסל ריק. מסמך שתמחק יישמר כאן {TRASH_DAYS} יום, ואז יימחק לבד.</Text>
      ) : (
        <Text style={styles.popupHint}>מסמכים נמחקים מכאן לבד אחרי {TRASH_DAYS} יום.</Text>
      )}
      {trash.map((t) => {
        const secret = !!t.meta?.locked && !showLocked;
        const left = daysLeft(t);
        return (
          <View key={t.id} style={styles.trashItem}>
            <Text style={styles.rowTitle} numberOfLines={2}>
              {secret ? '🔒 מסמך נעול' : `${docIcon(t.mime)} ${t.name}`}
            </Text>
            <Text style={styles.rowSub}>
              {sizeText(t.size)} · נמחק {new Date(t.deletedAt).toLocaleDateString('he-IL')} ·{' '}
              {left === 0 ? 'יימחק היום' : `יימחק סופית בעוד ${left} ימים`}
            </Text>
            <View style={styles.trashBtns}>
              <TouchableOpacity style={styles.trashBtn} onPress={() => restoreItem(t)}>
                <Text style={styles.actionText}>↩️ שחזר</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.trashBtn} onPress={() => deleteItemForever(t)}>
                <Text style={[styles.actionText, styles.danger]}>✖ מחק לצמיתות</Text>
              </TouchableOpacity>
            </View>
          </View>
        );
      })}
    </PopupShell>
  );

  // ---------- documents stage C popups ----------
  const previewEl = (
    <DocPreview
      entry={preview}
      meta={preview ? meta[preview.uri] : undefined}
      onClose={() => setPreview(null)}
      onOpenExternal={openExternal}
      onShare={(e) => GeoAlarm.shareDocument(e.uri, e.mime)}
      onMenu={openMenu}
    />
  );

  const listPopup = (
    <PopupShell
      visible={!!listView}
      title={
        listView?.kind === 'archive'
          ? `🗄️ ארכיון · ${listItems.length}`
          : listView?.kind === 'warranty'
          ? `🧾 אחריות פעילה · ${listItems.length}`
          : `🏷️ ${listView?.kind === 'tag' ? listView.tag : ''} · ${listItems.length}`
      }
      onClose={() => setListView(null)}
      yellow={false}
    >
      {listView?.kind === 'archive' ? (
        <Text style={styles.popupHint}>
          מסמכים ישנים שלא צריך לראות כל יום. הקבצים נשארים במקומם, רק מוסתרים מהרשימות ובלי תזכורות תוקף. ⋮ ← "הוצא מהארכיון" כדי להחזיר.
        </Text>
      ) : null}
      {listView?.kind === 'warranty' ? (
        <Text style={styles.popupHint}>
          כדי להוסיף: ⋮ ליד הקבלה ← "🧾 קבלה עם אחריות". תקבל תזכורת חודש לפני שהאחריות נגמרת.
        </Text>
      ) : null}
      {listItems.length === 0 ? <Text style={styles.empty}>אין כאן מסמכים.</Text> : null}
      <View>{listItems.map(row)}</View>
    </PopupShell>
  );

  const personalPopup = (
    <PopupShell visible={personalOpen} title="🗂️ תיק אישי" onClose={() => setPersonalOpen(false)} yellow={false}>
      <View style={styles.chipsWrap}>
        {[ME, ...family.people.map((p) => p.id)].map((w) => {
          const st = personalState.perWho[w];
          const warn = st && (st.bad > 0 || (w === ME && st.missing > 0));
          return (
            <TouchableOpacity
              key={w}
              style={[styles.chip, who === w && styles.chipOn]}
              onPress={() => {
                setWho(w);
                setNewSlot(null);
              }}
              onLongPress={() => w !== ME && personMenu(w)}
            >
              <Text style={[styles.chipText, who === w && styles.chipTextOn]}>
                {w === ME ? '👤 אני' : `👤 ${personName(w)}`}
                {warn ? ' ⚠️' : ''}
              </Text>
            </TouchableOpacity>
          );
        })}
        <TouchableOpacity style={styles.chip} onPress={() => setNewPerson('')}>
          <Text style={styles.chipText}>➕ אדם</Text>
        </TouchableOpacity>
      </View>
      {newPerson !== null ? (
        <View style={styles.tagAddRow}>
          <TextInput
            style={[styles.input, styles.flex1]}
            value={newPerson}
            onChangeText={setNewPerson}
            placeholder="שם (למשל: נועה)"
            placeholderTextColor={c.muted}
            autoFocus
            onSubmitEditing={addPerson}
          />
          <TouchableOpacity style={styles.tagAddBtn} onPress={addPerson}>
            <Text style={styles.bigBtnText}>הוסף</Text>
          </TouchableOpacity>
        </View>
      ) : null}
      <Text style={styles.popupHint}>
        {who === ME
          ? 'המסמכים החשובים במקום אחד. מסמך שכבר שמור: ⋮ ליד המסמך ← "הוסף לתיק האישי". מסמך חדש: "📷 סרוק".'
          : `התיק של ${personName(who)}. לחיצה ארוכה על השם: הסרה.`}
      </Text>
      {slotsFor(who)
        .filter((sl) => !personalHidden.includes(fullKey(who, sl.key)))
        .map((slot) => {
          const k = fullKey(who, slot.key);
          const d = personalState.bySlot.get(k);
          const dm = d?.[1];
          const secret = !!dm?.locked && !showLocked;
          const ex = dm?.expiry ? expiryText(dm.expiry) : null;
          const renewDue = dm?.renewYearly && dm.expiry && daysUntil(dm.expiry) < 0;
          return (
            <View key={k} style={[styles.slot, !d && styles.slotMissing, ex?.bad && styles.slotBad]}>
              <View style={styles.slotHead}>
                <Text style={styles.slotIcon}>{slot.icon}</Text>
                <View style={styles.flex1}>
                  <Text style={styles.rowTitle}>{slot.label}</Text>
                  {!d ? (
                    <Text style={[styles.rowSub, styles.danger]}>❌ חסר</Text>
                  ) : (
                    <>
                      <Text style={styles.rowSub} numberOfLines={1}>
                        ✅ {secret ? '🔒 מסמך נעול' : dm!.name}
                      </Text>
                      {ex ? (
                        <Text style={[styles.rowSub, ex.bad && styles.danger]}>
                          {renewDue ? '🔁 הגיע זמן החידוש' : `${dm!.renewYearly ? '🔁' : '⏰'} ${ex.text}`}
                        </Text>
                      ) : slot.expires ? (
                        <Text style={styles.rowSub}>⏰ לא הוגדר תוקף (⋮ ← קבע תוקף)</Text>
                      ) : null}
                    </>
                  )}
                </View>
                {d ? (
                  <TouchableOpacity onPress={() => openMenu(metaEntry(d[0], d[1]))} hitSlop={12} style={styles.moreBtn}>
                    <Text style={styles.moreText}>⋮</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
              <View style={styles.trashBtns}>
                {d ? (
                  <>
                    <TouchableOpacity style={styles.trashBtn} onPress={() => openEntry(metaEntry(d[0], d[1]))}>
                      <Text style={styles.actionText}>👁️ הצג</Text>
                    </TouchableOpacity>
                    {canPreview(d[1].mime) ? (
                      <TouchableOpacity style={styles.trashBtn} onPress={() => showFull(metaEntry(d[0], d[1]))}>
                        <Text style={styles.actionText}>📱 הצג בקופה</Text>
                      </TouchableOpacity>
                    ) : null}
                  </>
                ) : (
                  <>
                    <TouchableOpacity style={styles.trashBtn} onPress={() => scanToSlot(slot)}>
                      <Text style={styles.actionText}>{slot.card ? '🪪 סרוק 2 צדדים' : '📷 סרוק'}</Text>
                    </TouchableOpacity>
                    {slot.custom ? (
                      <TouchableOpacity style={styles.trashBtn} onPress={() => removeCustomSlot(slot)}>
                        <Text style={styles.actionText}>🗑 הסר מהתיק</Text>
                      </TouchableOpacity>
                    ) : (
                      <TouchableOpacity style={styles.trashBtn} onPress={() => toggleSlotHidden(k)}>
                        <Text style={styles.actionText}>לא רלוונטי</Text>
                      </TouchableOpacity>
                    )}
                  </>
                )}
              </View>
            </View>
          );
        })}
      {newSlot ? (
        <View style={styles.slot}>
          <Text style={styles.rowTitle}>➕ מסמך משלי לתיק</Text>
          <TextInput
            style={[styles.input, { marginTop: 8 }]}
            value={newSlot.label}
            onChangeText={(t) => setNewSlot({ ...newSlot, label: t })}
            placeholder="למשל: תעודת שחרור"
            placeholderTextColor={c.muted}
            autoFocus
          />
          <View style={styles.chipsWrap}>
            {(
              [
                [false, 'בלי תוקף'],
                [true, '⏰ יש לו תוקף'],
              ] as [boolean, string][]
            ).map(([v, label]) => (
              <TouchableOpacity key={label} style={[styles.chip, newSlot.expires === v && styles.chipOn]} onPress={() => setNewSlot({ ...newSlot, expires: v })}>
                <Text style={[styles.chipText, newSlot.expires === v && styles.chipTextOn]}>{label}</Text>
              </TouchableOpacity>
            ))}
          </View>
          <View style={styles.trashBtns}>
            <TouchableOpacity style={styles.trashBtn} onPress={addCustomSlot}>
              <Text style={styles.actionText}>✓ הוסף</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.trashBtn} onPress={() => setNewSlot(null)}>
              <Text style={styles.actionText}>ביטול</Text>
            </TouchableOpacity>
          </View>
        </View>
      ) : (
        <TouchableOpacity style={[styles.trashBtn, { marginTop: 10 }]} onPress={() => setNewSlot({ label: '', expires: false })}>
          <Text style={styles.actionText}>➕ מסמך משלי לתיק</Text>
        </TouchableOpacity>
      )}
      {(() => {
        const hiddenHere = slotsFor(who).filter((sl) => personalHidden.includes(fullKey(who, sl.key)));
        return hiddenHere.length ? (
          <>
            <Text style={styles.label}>לא רלוונטי</Text>
            <View style={styles.chipsWrap}>
              {hiddenHere.map((sl) => (
                <TouchableOpacity key={sl.key} style={styles.chip} onPress={() => toggleSlotHidden(fullKey(who, sl.key))}>
                  <Text style={styles.chipText}>
                    ↩️ {sl.icon} {sl.label}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          </>
        ) : null;
      })()}
    </PopupShell>
  );

  const dupesCount = (dupes ?? []).reduce((n, g) => n + g.length - 1, 0);
  const dupesBytes = (dupes ?? []).reduce((n, g) => n + (g[0]?.size ?? 0) * (g.length - 1), 0);
  const dupesPopup = (
    <PopupShell
      visible={!!dupes}
      title={dupes && dupes.length ? `🧹 קבצים כפולים · ${dupesCount}` : '🧹 קבצים כפולים'}
      onClose={() => setDupes(null)}
      yellow={false}
    >
      {dupes && dupes.length === 0 ? (
        <Text style={styles.empty}>✓ לא נמצאו קבצים כפולים בתיקיות המחוברות.</Text>
      ) : (
        <Text style={styles.popupHint}>
          קבצים עם תוכן זהה לגמרי (גם אם השם שונה). מחיקה מעבירה לסל המחזור. אפשר לפנות {sizeText(dupesBytes)}.
        </Text>
      )}
      {(dupes ?? []).map((g) => (
        <View key={g[0].uri} style={styles.slot}>
          <Text style={styles.rowTitle}>
            📑 {g.length} עותקים זהים · {sizeText(g[0].size)}
          </Text>
          {g.map((e, i) => {
            const secret = !!meta[e.uri]?.locked && !showLocked;
            return (
              <View key={e.uri} style={styles.dupeItem}>
                <View style={styles.flex1}>
                  <Text style={styles.dupeName} numberOfLines={2}>
                    {i === 0 ? '✅ ' : ''}
                    {secret ? '🔒 מסמך נעול' : `${docIcon(e.mime)} ${e.name}`}
                  </Text>
                  <Text style={styles.rowSub} numberOfLines={1}>
                    📂 {e.folder}
                    {e.modified ? ` · ${new Date(e.modified).toLocaleDateString('he-IL')}` : ''}
                  </Text>
                </View>
                <TouchableOpacity onPress={() => openEntry(e)} hitSlop={8} style={styles.moreBtn}>
                  <Text style={styles.dupeBtn}>👁️</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() =>
                    confirm('מחיקה', `להעביר את "${e.name}" לסל המחזור?`, 'מחק', () => trashDocs([e]))
                  }
                  hitSlop={8}
                  style={styles.moreBtn}
                >
                  <Text style={styles.dupeBtn}>🗑️</Text>
                </TouchableOpacity>
              </View>
            );
          })}
          <TouchableOpacity style={[styles.trashBtn, { marginTop: 8 }]} onPress={() => dupeKeepFirst(g)}>
            <Text style={styles.actionText}>🧹 השאר את המסומן ✅ ומחק את השאר</Text>
          </TouchableOpacity>
        </View>
      ))}
    </PopupShell>
  );

  const dateBar = (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipsScroll} keyboardShouldPersistTaps="handled">
      {DATE_FILTERS.map(([k, label]) => (
        <TouchableOpacity key={k} style={[styles.chip, dateFilter === k && styles.chipOn]} onPress={() => setDateFilter(k)}>
          <Text style={[styles.chipText, dateFilter === k && styles.chipTextOn]}>📅 {label}</Text>
        </TouchableOpacity>
      ))}
    </ScrollView>
  );

  const archivedBar = (count: number) =>
    showArchived ? (
      <TouchableOpacity onPress={() => setShowArchived(false)} hitSlop={6}>
        <Text style={styles.popupHint}>🗄️ מוצגים גם מסמכים מהארכיון · הסתר אותם</Text>
      </TouchableOpacity>
    ) : count ? (
      <TouchableOpacity onPress={() => setShowArchived(true)} hitSlop={6}>
        <Text style={styles.popupHint}>🗄️ {count === 1 ? 'מסמך אחד בארכיון מוסתר' : `${count} מסמכים בארכיון מוסתרים`} · הצג</Text>
      </TouchableOpacity>
    ) : null;

  const restorePopup = (
    <PopupShell visible={!!restore} title="♻️ שחזור מהגיבוי" onClose={() => !restore?.busy && setRestore(null)} yellow={false}>
      <Text style={styles.hint}>
        התיקיות שגובו לגוגל דרייב. "שחזר" מעתיק לטלפון את הקבצים שחסרים בו. קבצים שכבר בטלפון לא משוכפלים, ושום דבר לא נמחק.
      </Text>
      {restore?.busy ? (
        <View style={{ paddingVertical: 16 }}>
          <ActivityIndicator />
          <Text style={[styles.hint, { textAlign: 'center' }]}>{restore.busy}</Text>
        </View>
      ) : null}
      {restore?.err ? <Text style={[styles.hint, styles.danger]}>⚠️ {restore.err}</Text> : null}
      {restore?.list && !restore.list.length && !restore.busy ? <Text style={styles.empty}>לא נמצאו תיקיות בגיבוי.</Text> : null}
      {!restore?.busy
        ? (restore?.list ?? []).map((b) => {
            const here = folders.some((f) => f.name === b.name && !isDriveUri(f.uri));
            return (
              <View key={b.id} style={styles.slot}>
                <View style={styles.slotHead}>
                  <Text style={styles.slotIcon}>☁️</Text>
                  <View style={styles.flex1}>
                    <Text style={styles.rowTitle}>{b.name}</Text>
                    <Text style={styles.rowSub}>{here ? `יחזור לתיקייה "${b.name}" שבטלפון` : 'תיווצר תיקייה חדשה בטלפון'}</Text>
                  </View>
                </View>
                <TouchableOpacity style={[styles.trashBtn, { marginTop: 8 }]} onPress={() => doRestore(b)}>
                  <Text style={styles.actionText}>♻️ שחזר</Text>
                </TouchableOpacity>
              </View>
            );
          })
        : null}
    </PopupShell>
  );

  const stageCPopups = (
    <>
      {listPopup}
      {personalPopup}
      {dupesPopup}
      {previewEl}
      <DocSign entry={signing} onClose={() => setSigning(null)} onSigned={onSigned} />
      <DocPages entry={pagesDoc} onClose={() => setPagesDoc(null)} onSave={savePages} onExtract={extractPages} />
      <CardShow entry={showDoc} onClose={() => setShowDoc(null)} />
      {restorePopup}
    </>
  );

  // ---------- home ----------
  if (!current) {
    const showingSearch = search.trim().length >= 2;
    return (
      <View style={styles.flex1} ref={rootRef} collapsable={false} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
        <View style={styles.modeBar}>
          {(
            [
              [false, '📁 מסמכים'],
              [true, '🧹 ניקוי'],
            ] as [boolean, string][]
          ).map(([k, label]) => (
            <TouchableOpacity
              key={label}
              style={[styles.modeBtn, cleanMode === k && styles.modeBtnOn]}
              onPress={() => {
                setCleanMode(k);
                if (k) setCleanSeen(true);
              }}
            >
              <Text style={[styles.modeText, cleanMode === k && styles.chipTextOn]}>{label}</Text>
            </TouchableOpacity>
          ))}
        </View>
        {cleanSeen ? (
          <View style={cleanMode ? styles.flex1 : styles.hidden}>
            <CleanPane
              onToDocs={async (files) => {
                const saved = await saver.ask({
                  title: `🧾 ${files.length === 1 ? 'תמונה' : `${files.length} תמונות`} מהגלריה למסמכים`,
                  files,
                  folder: current,
                  mergeable: true,
                  receipt: true,
                });
                afterSaved(saved, 'הקובץ');
                return !!saved?.length;
              }}
            />
          </View>
        ) : null}
        <ScrollView
          style={cleanMode ? styles.hidden : undefined}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          scrollEnabled={!drag}
        >
          <View style={styles.headerRow}>
            <Text style={styles.title}>מסמכים</Text>
            {viewToggle}
          </View>
          <View style={styles.actionsRow}>
            <TouchableOpacity style={[styles.actionBtn, styles.actionPrimary]} onPress={() => scan()}>
              <Text style={styles.actionPrimaryText}>📷 סרוק מסמך</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.actionBtn} onPress={startNewFolder}>
              <Text style={styles.actionText}>📁 צור תיקייה</Text>
            </TouchableOpacity>
          </View>
          <View style={styles.actionsRow2}>
            <TouchableOpacity style={styles.actionBtn} onPress={imagesToPdf}>
              <Text style={styles.actionText}>🖼️ תמונות ל-PDF</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.actionBtn} onPress={() => scan(true)}>
              <Text style={styles.actionText}>🪪 כרטיס (2 צדדים)</Text>
            </TouchableOpacity>
          </View>
          <View style={styles.actionsRow2}>
            <TouchableOpacity style={styles.actionBtn} onPress={() => setDriveOpen(true)}>
              <Text style={styles.actionText}>☁️ הקבצים שלי בגוגל דרייב</Text>
            </TouchableOpacity>
          </View>
          <DriveBrowser visible={driveOpen} onClose={() => setDriveOpen(false)} folders={folders} onSaved={() => {}} />
          {scanBusy ? <Text style={styles.popupHint}>⏳ משפר את הדפים הסרוקים…</Text> : qualityLine}
          <TextInput
            style={styles.input}
            placeholder="🔍 חיפוש בכל התיקיות"
            placeholderTextColor={c.muted}
            value={search}
            onChangeText={setSearch}
          />
          {filterBar}
          {showingSearch ? dateBar : null}
          {lockedBar(Object.values(meta).filter((x) => x.locked).length)}

          {showingSearch ? (
            <>
              <Text style={styles.section}>
                תוצאות חיפוש {searching ? '' : `(${shownResults.length})`}
              </Text>
              {searching ? <ActivityIndicator style={styles.spinner} /> : null}
              {!searching && shownResults.length === 0 ? <Text style={styles.empty}>לא נמצאו קבצים.</Text> : null}
              {!searching ? items(shownResults) : null}
            </>
          ) : (
            <>
              <TouchableOpacity style={styles.row} onPress={() => setPersonalOpen(true)}>
                <Text style={styles.folderIcon}>🗂️</Text>
                <View style={styles.flex1}>
                  <Text style={styles.rowTitle}>תיק אישי</Text>
                  <Text style={[styles.rowSub, (personalState.missing > 0 || personalState.bad > 0) && styles.danger]}>
                    {[
                      personalState.ok ? `✅ ${personalState.ok} תקינים` : '',
                      personalState.bad ? `⚠️ ${personalState.bad} פג/פג בקרוב` : '',
                      personalState.missing ? `❌ ${personalState.missing} חסרים` : '',
                    ]
                      .filter(Boolean)
                      .join(' · ') || 'תעודת זהות, רישיון, דרכון…'}
                  </Text>
                </View>
                <Text style={styles.chev}>‹</Text>
              </TouchableOpacity>
              {tagList.length ? (
                <>
                  <Text style={styles.section}>🏷️ תגיות</Text>
                  <View style={styles.chipsWrap}>
                    {tagList.map(({ tag, count }) => (
                      <TouchableOpacity key={tag} style={styles.chip} onPress={() => setListView({ kind: 'tag', tag })}>
                        <Text style={styles.chipText}>
                          {tag} · {count}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </>
              ) : null}
              {expiring.length ? (
                <>
                  <Text style={styles.section}>⏰ תוקף מתקרב</Text>
                  <View>{expiring.map(row)}</View>
                </>
              ) : null}
              {bills.length ? (
                <>
                  <Text style={styles.section}>
                    💳 לתשלום
                    {bills.some((b) => meta[b.uri]?.bill?.amount)
                      ? ` · ${moneyText(bills.reduce((n, b) => n + (meta[b.uri]?.bill?.amount ?? 0), 0))}`
                      : ''}
                  </Text>
                  <View>{bills.map(row)}</View>
                </>
              ) : null}
              {favs.length ? (
                <>
                  <Text style={styles.section}>⭐ מועדפים</Text>
                  {items(favs)}
                </>
              ) : null}
              {recentShown.length ? (
                <>
                  <Text style={styles.section}>🕘 נפתחו לאחרונה</Text>
                  {items(recentShown)}
                </>
              ) : null}
              <Text style={styles.section}>📂 תיקיות</Text>
              {folders.length === 0 ? (
                <Text style={styles.empty}>
                  עוד אין תיקיות. לחץ על "📁 צור תיקייה" למעלה.
                </Text>
              ) : null}
              {folders.map((f) => (
                <View
                  key={f.uri}
                  collapsable={false}
                  ref={(v) => {
                    if (v) targetRefs.current['root:' + f.uri] = v;
                    else delete targetRefs.current['root:' + f.uri];
                  }}
                >
                <TouchableOpacity style={[styles.row, hover === 'root:' + f.uri && styles.dropHover]} onPress={() => setPath([f])} onLongPress={() => disconnect(f)}>
                  <Text style={styles.folderIcon}>📂</Text>
                  <View style={styles.flex1}>
                    <Text style={styles.rowTitle}>{f.name}</Text>
                    <Text style={styles.rowSub}>לחיצה ארוכה לניתוק</Text>
                  </View>
                  <Text style={styles.chev}>‹</Text>
                </TouchableOpacity>
                </View>
              ))}
              <Text style={styles.section}>🧰 כלים</Text>
              <TouchableOpacity style={styles.row} onPress={() => setListView({ kind: 'archive' })}>
                <Text style={styles.folderIcon}>🗄️</Text>
                <View style={styles.flex1}>
                  <Text style={styles.rowTitle}>ארכיון · {archived.length ? `${archived.length} מסמכים` : 'ריק'}</Text>
                  <Text style={styles.rowSub}>מסמכים ישנים, מוסתרים מהרשימות</Text>
                </View>
                <Text style={styles.chev}>‹</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.row} onPress={() => setListView({ kind: 'warranty' })}>
                <Text style={styles.folderIcon}>🧾</Text>
                <View style={styles.flex1}>
                  <Text style={styles.rowTitle}>אחריות פעילה · {warranties.length ? warranties.length : 'אין'}</Text>
                  <Text style={styles.rowSub}>קבלות על מוצרים שהאחריות שלהם עוד בתוקף</Text>
                </View>
                <Text style={styles.chev}>‹</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.row} onPress={openRestore}>
                <Text style={styles.folderIcon}>♻️</Text>
                <View style={styles.flex1}>
                  <Text style={styles.rowTitle}>שחזור מהגיבוי בגוגל דרייב</Text>
                  <Text style={styles.rowSub}>מחזיר לטלפון מסמכים שגובו (למשל בטלפון חדש)</Text>
                </View>
                <Text style={styles.chev}>‹</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.row} onPress={findDupes}>
                <Text style={styles.folderIcon}>🧹</Text>
                <View style={styles.flex1}>
                  <Text style={styles.rowTitle}>חיפוש קבצים כפולים</Text>
                  <Text style={styles.rowSub}>מוצא קבצים זהים בכל התיקיות המחוברות</Text>
                </View>
                <Text style={styles.chev}>‹</Text>
              </TouchableOpacity>
              {trashRow}
            </>
          )}
        </ScrollView>
        {selectBar}
        {ghost}
        {menuPopup}
        {saver.element}
        {qualityPopup}
        {newFolderPopup}
        {trashPopup}
        {stageCPopups}
      </View>
    );
  }

  // ---------- browsing a folder ----------
  return (
    <View style={styles.flex1} ref={rootRef} collapsable={false} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
      {drag && path.length > 1 ? (
        <View
          ref={(v) => {
            targetRefs.current.__up = v;
          }}
          collapsable={false}
          onLayout={() =>
            targetRefs.current.__up?.measureInWindow((x, y, w, h) => {
              targetRects.current.__up = { x, y, w, h };
            })
          }
          style={[styles.upBar, hover === '__up' && styles.dropHover]}
        >
          <Text style={styles.upBarText}>⬆ שחרר כאן להעברה ל"{path[path.length - 2].name}"</Text>
        </View>
      ) : null}
      <FlatList
        scrollEnabled={!drag}
        data={[0]}
        keyExtractor={() => 'x'}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        onRefresh={refresh}
        refreshing={false}
        renderItem={() => (
          <View>
            <TouchableOpacity onPress={() => setPath(path.slice(0, -1))} style={styles.back}>
              <Text style={styles.backText}>› {path.length > 1 ? path[path.length - 2].name : 'מסמכים'}</Text>
            </TouchableOpacity>
            <View style={styles.headerRow}>
              <Text style={styles.title} numberOfLines={1}>
                📂 {current.name}
              </Text>
              {viewToggle}
            </View>
            {isDriveUri(path[0].uri) ? (
              <Text style={[styles.popupHint, styles.danger]}>
                ☁️ תיקייה מגוגל דרייב: אפשר רק להסתכל על הקבצים. כדי לשמור לדרייב – "📁 צור תיקייה" במסך הראשי ← "גם בגוגל דרייב".
              </Text>
            ) : null}
            <View style={styles.actionsRow}>
              {!isDriveUri(path[0].uri) ? (
                <>
                  <TouchableOpacity style={[styles.actionBtn, styles.actionPrimary]} onPress={() => scan()}>
                    <Text style={styles.actionPrimaryText}>📷 סרוק לכאן</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={styles.actionBtn} onPress={() => setNewFolder('')}>
                    <Text style={styles.actionText}>📁 תיקייה חדשה</Text>
                  </TouchableOpacity>
                </>
              ) : null}
              {path.length === 1 ? (
                <TouchableOpacity style={styles.actionBtn} onPress={() => disconnect(current)}>
                  <Text style={styles.actionText}>נתק תיקייה</Text>
                </TouchableOpacity>
              ) : null}
            </View>
            <View style={styles.actionsRow2}>
              <TouchableOpacity style={styles.actionBtn} onPress={imagesToPdf}>
                <Text style={styles.actionText}>🖼️ תמונות ל-PDF</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.actionBtn} onPress={() => scan(true)}>
                <Text style={styles.actionText}>🪪 כרטיס (2 צדדים)</Text>
              </TouchableOpacity>
            </View>
            {scanBusy ? <Text style={styles.popupHint}>⏳ מעבד את הקובץ…</Text> : qualityLine}
            {entries.some((e) => !e.isDir) ? (
              <Text style={styles.popupHint}>טיפ: לחיצה ארוכה על קובץ וגרירה: אל תיקייה כדי להעביר, או על קובץ אחר כדי לשנות סדר. ⋮ לתפריט.</Text>
            ) : null}
            <TextInput
              style={styles.input}
              placeholder="🔍 חיפוש בתיקייה"
              placeholderTextColor={c.muted}
              value={search}
              onChangeText={setSearch}
            />
            {filterBar}
            {dateBar}
            {lockedBar(entries.filter((e) => meta[e.uri]?.locked).length)}
            {archivedBar(entries.filter((e) => meta[e.uri]?.archived && (showLocked || !meta[e.uri]?.locked)).length)}
            <View style={styles.chipsWrap}>
              {(
                [
                  ['name', 'לפי שם'],
                  ['date', 'לפי תאריך'],
                  ['size', 'לפי גודל'],
                  ['manual', 'ידני'],
                ] as ['name' | 'date' | 'size' | 'manual', string][]
              ).map(([k, label]) => (
                <TouchableOpacity key={k} style={[styles.chip, sortBy === k && styles.chipOn]} onPress={() => setSortBy(k)}>
                  <Text style={[styles.chipText, sortBy === k && styles.chipTextOn]}>{label}</Text>
                </TouchableOpacity>
              ))}
            </View>
            {loading ? <ActivityIndicator style={styles.spinner} /> : null}
            {broken ? (
              <View style={styles.warnBox}>
                <Text style={styles.warnText}>אין גישה לתיקייה. ייתכן שהיא הוזזה או ששמה שונה. נתק אותה וחבר שוב.</Text>
              </View>
            ) : null}
            {!loading && !broken && shownEntries.length === 0 ? <Text style={styles.empty}>אין קבצים כאן.</Text> : null}
            {items(shownEntries)}
          </View>
        )}
      />
      {selectBar}
      {ghost}
      {menuPopup}
      {saver.element}
      {newFolderPopup}
      {moveToPopup}
      {qualityPopup}
      {trashPopup}
      {stageCPopups}
    </View>
  );
}

function MenuItem({
  styles,
  label,
  onPress,
  danger,
}: {
  styles: ReturnType<typeof makeStyles>;
  label: string;
  onPress: () => void;
  danger?: boolean;
}) {
  return (
    <TouchableOpacity style={styles.menuItem} onPress={onPress}>
      <Text style={[styles.menuText, danger && styles.danger]}>{label}</Text>
    </TouchableOpacity>
  );
}

function LinkPanel({
  e,
  notes,
  styles,
  onTask,
  onNote,
}: {
  e: DocEntry;
  notes: { id: string; title: string }[];
  styles: ReturnType<typeof makeStyles>;
  onTask: (e: DocEntry, taskId: string | null) => void;
  onNote: (e: DocEntry, noteId: string) => void;
}) {
  const [tasks, setTasks] = useState<Task[]>([]);
  useEffect(() => {
    loadTasks().then((t) => setTasks(t.filter((x) => !x.done)));
  }, []);
  return (
    <View>
      <MenuItem styles={styles} label="➕  משימה חדשה עם המסמך" onPress={() => onTask(e, null)} />
      <Text style={styles.label}>✅ משימות</Text>
      {tasks.length === 0 ? <Text style={styles.hint}>אין משימות פתוחות.</Text> : null}
      {tasks.slice(0, 30).map((t) => (
        <MenuItem key={t.id} styles={styles} label={`☐  ${t.title}`} onPress={() => onTask(e, t.id)} />
      ))}
      <Text style={styles.label}>📝 פתקים</Text>
      {notes.length === 0 ? <Text style={styles.hint}>אין פתקים.</Text> : null}
      {notes.slice(0, 30).map((n) => (
        <MenuItem key={n.id} styles={styles} label={`📝  ${n.title || 'פתק ללא כותרת'}`} onPress={() => onNote(e, n.id)} />
      ))}
    </View>
  );
}

// ---------------------------------------------------------------- styles

const makeStyles = (c: Palette) => ({
  flex1: { flex: 1 },
  content: { padding: 16, paddingBottom: 90 },
  headerRow: { flexDirection: 'row' as const, alignItems: 'center' as const, justifyContent: 'space-between' as const, gap: 10 },
  title: { fontSize: 22, fontWeight: '800' as const, color: c.text, flexShrink: 1 },
  actionsRow: { flexDirection: 'row' as const, gap: 8, marginTop: 10, marginBottom: 10 },
  galleryBtn: { flex: 0, marginBottom: 8 },
  actionsRow2: { flexDirection: 'row' as const, gap: 8, marginBottom: 8 },
  ocrText: { fontSize: 13, color: c.text2, lineHeight: 19, backgroundColor: c.subtle, borderRadius: 10, padding: 10 },
  actionBtn: {
    flex: 1,
    minHeight: 46,
    borderRadius: 14,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    backgroundColor: c.card,
    borderWidth: 1,
    borderColor: c.border,
  },
  actionText: { fontSize: 14.5, fontWeight: '700' as const, color: c.text },
  actionPrimary: { backgroundColor: c.accent, borderColor: c.accent },
  dropHover: { backgroundColor: c.accentSoft, borderColor: c.accent, borderWidth: 2 },
  dragSource: { opacity: 0.35 },
  tileMore: { position: 'absolute' as const, top: 4, left: 4, padding: 4 },
  ghost: {
    position: 'absolute' as const,
    width: 220,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 14,
    backgroundColor: c.card,
    borderWidth: 2,
    borderColor: c.accent,
    elevation: 8,
  },
  ghostText: { fontSize: 15, fontWeight: '700' as const, color: c.text },
  ghostSub: { fontSize: 12, color: c.muted, marginTop: 2 },
  upBar: { position: 'absolute' as const, top: 8, left: 12, right: 12, zIndex: 10, elevation: 10, padding: 18, borderRadius: 14, borderWidth: 2, borderStyle: 'dashed' as const, borderColor: c.accent, backgroundColor: c.subtle },
  upBarText: { color: c.text, fontWeight: '700' as const, textAlign: 'center' as const },
  helpHead: { fontSize: 16, fontWeight: '800' as const, color: c.text, marginTop: 14, marginBottom: 4 },
  helpText: { fontSize: 15, color: c.text, lineHeight: 23, marginBottom: 4 },
  helpLink: { fontSize: 15, color: c.accent, fontWeight: '700' as const, marginTop: 14, textAlign: 'center' as const },
  folderChoice: { padding: 14, borderRadius: 14, backgroundColor: c.card, borderWidth: 1, borderColor: c.border, marginTop: 10 },
  folderChoiceOn: { borderColor: c.accent, borderWidth: 2 },
  folderChoiceTitle: { fontSize: 16, fontWeight: '800' as const, color: c.text, marginBottom: 2 },
  popupHint: { fontSize: 12.5, color: c.muted, marginTop: 10, lineHeight: 18 },
  actionPrimaryText: { fontSize: 15, fontWeight: '800' as const, color: c.onAccent },
  input: {
    backgroundColor: c.card,
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15.5,
    color: c.text,
    textAlign: 'right' as const,
  },
  chipsScroll: { flexGrow: 0, marginTop: 10 },
  chipsWrap: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: 6, marginTop: 8 },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: c.card,
    borderWidth: 1,
    borderColor: c.border,
    marginEnd: 6,
  },
  chipOn: { backgroundColor: c.accent, borderColor: c.accent },
  chipText: { fontSize: 13.5, color: c.text, fontWeight: '600' as const },
  chipTextOn: { color: c.onAccent, fontWeight: '800' as const },
  modeBar: { flexDirection: 'row' as const, backgroundColor: c.subtle, borderRadius: 12, padding: 3, marginHorizontal: 16, marginTop: 10 },
  modeBtn: { flex: 1, height: 38, borderRadius: 10, alignItems: 'center' as const, justifyContent: 'center' as const },
  modeBtnOn: { backgroundColor: c.accent },
  modeText: { fontSize: 15, color: c.text, fontWeight: '700' as const },
  hidden: { display: 'none' as const },
  viewToggle: { flexDirection: 'row' as const, backgroundColor: c.subtle, borderRadius: 10, padding: 3 },
  viewBtn: { width: 38, height: 32, borderRadius: 8, alignItems: 'center' as const, justifyContent: 'center' as const },
  viewBtnOn: { backgroundColor: c.accent },
  viewBtnText: { fontSize: 17, color: c.text, fontWeight: '700' as const },
  section: { fontSize: 15.5, fontWeight: '800' as const, color: c.text, marginTop: 18, marginBottom: 6 },
  empty: { fontSize: 14, color: c.muted, marginVertical: 10, lineHeight: 20 },
  spinner: { marginVertical: 14 },
  row: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 12,
    backgroundColor: c.card,
    borderWidth: 1,
    borderColor: c.cardEdge,
    borderRadius: 14,
    padding: 10,
    marginTop: 8,
    overflow: 'hidden' as const,
    ...cardShadow(c),
  },
  rowSel: { borderWidth: 2, borderColor: c.accent },
  typeStripe: { position: 'absolute' as const, top: 0, bottom: 0, start: 0, width: 4 },
  rowTitle: { fontSize: 15, fontWeight: '700' as const, color: c.text },
  rowSub: { fontSize: 12, color: c.muted, marginTop: 2 },
  chev: { fontSize: 22, color: c.muted },
  moreBtn: { paddingHorizontal: 6, paddingVertical: 4 },
  moreText: { fontSize: 22, color: c.muted, fontWeight: '800' as const },
  folderIcon: { fontSize: 30 },
  badgeRow: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 6, marginTop: 4, flexWrap: 'wrap' as const },
  favMark: { fontSize: 13 },
  expiryBadge: {
    fontSize: 12,
    fontWeight: '700' as const,
    color: c.text2,
    backgroundColor: c.subtle,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    overflow: 'hidden' as const,
  },
  expiryBad: { color: c.danger, backgroundColor: c.dangerSoft },
  tagBadge: {
    fontSize: 12,
    fontWeight: '600' as const,
    color: c.text2,
    backgroundColor: c.subtle,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    overflow: 'hidden' as const,
  },
  noteLine: { fontSize: 12.5, color: c.text2, marginTop: 4 },
  noteInput: { minHeight: 110, textAlignVertical: 'top' as const },
  tagAddRow: { flexDirection: 'row' as const, gap: 8, marginTop: 12, alignItems: 'center' as const },
  tagAddBtn: { backgroundColor: c.accent, borderRadius: 12, paddingHorizontal: 16, minHeight: 44, justifyContent: 'center' as const },
  slot: { paddingVertical: 10, paddingHorizontal: 10, borderRadius: 14, backgroundColor: c.card, borderWidth: 1, borderColor: c.border, marginTop: 10 },
  slotMissing: { borderStyle: 'dashed' as const },
  slotBad: { borderColor: c.danger },
  slotHead: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 10 },
  slotIcon: { fontSize: 28 },
  dupeItem: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 4, paddingVertical: 8, borderBottomWidth: 0.5, borderBottomColor: c.border },
  dupeName: { fontSize: 14, fontWeight: '700' as const, color: c.text },
  dupeBtn: { fontSize: 20 },
  thumbImg: { borderRadius: 8, backgroundColor: c.subtle },
  thumbIcon: { borderRadius: 8, backgroundColor: c.subtle, alignItems: 'center' as const, justifyContent: 'center' as const },
  grid: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: 10, marginTop: 8 },
  tile: { backgroundColor: c.card, borderWidth: 1, borderColor: c.cardEdge, borderRadius: 14, padding: 6, alignItems: 'center' as const, ...cardShadow(c) },
  tileName: { fontSize: 12, color: c.text, marginTop: 6, textAlign: 'center' as const, minHeight: 30 },
  tileFav: { position: 'absolute' as const, top: 8, end: 8, fontSize: 14 },
  tileCheck: { position: 'absolute' as const, top: 8, start: 8 },
  check: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: c.border,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    backgroundColor: c.card,
  },
  checkOn: { backgroundColor: c.accent, borderColor: c.accent },
  checkMark: { color: c.onAccent, fontWeight: '900' as const, fontSize: 13 },
  selectBar: {
    position: 'absolute' as const,
    start: 12,
    end: 12,
    bottom: 14,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 6,
    padding: 10,
    borderRadius: 16,
    backgroundColor: c.primary,
  },
  selectText: { flex: 1, color: c.onPrimary, fontWeight: '800' as const, fontSize: 14 },
  selectBtn: { paddingHorizontal: 10, paddingVertical: 8, borderRadius: 10, backgroundColor: c.card, borderWidth: 1, borderColor: c.cardEdge },
  selectBtnText: { color: c.text, fontWeight: '700' as const, fontSize: 13.5 },
  danger: { color: c.danger },
  back: { paddingVertical: 6, alignSelf: 'flex-start' as const },
  backText: { fontSize: 15, color: c.link, fontWeight: '700' as const },
  warnBox: { backgroundColor: c.dangerSoft, borderRadius: 10, padding: 10, marginTop: 8 },
  warnText: { color: c.danger, fontWeight: '700' as const, fontSize: 13.5 },
  menuItem: { paddingVertical: 13, paddingHorizontal: 6, borderBottomWidth: 0.5, borderBottomColor: c.border },
  menuText: { fontSize: 15.5, color: c.text, fontWeight: '500' as const },
  hint: { fontSize: 13, color: c.muted, lineHeight: 19, marginVertical: 6 },
  label: { fontSize: 14, fontWeight: '800' as const, color: c.text, marginTop: 14, marginBottom: 4 },
  dateBtn: {
    minHeight: 48,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: c.border,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    backgroundColor: c.card,
    marginTop: 6,
  },
  dateBtnText: { fontSize: 16, fontWeight: '700' as const, color: c.text },
  bigBtn: {
    backgroundColor: c.accent,
    minHeight: 48,
    borderRadius: 14,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    marginTop: 14,
  },
  bigBtnText: { color: c.onAccent, fontWeight: '800' as const, fontSize: 16 },
  dangerBtn: { backgroundColor: c.danger, marginTop: 0 },
  trashFull: { borderWidth: 1.5, borderColor: c.danger },
  trashItem: { paddingVertical: 10, borderBottomWidth: 0.5, borderBottomColor: c.border },
  trashBtns: { flexDirection: 'row' as const, gap: 8, marginTop: 8 },
  textBox: {
    maxHeight: 320,
    minHeight: 160,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.card,
    padding: 10,
    fontSize: 15,
    lineHeight: 22,
    color: c.text,
    textAlign: 'right' as const,
    marginTop: 8,
  },
  markPreview: {
    fontSize: 14,
    fontWeight: '800' as const,
    color: c.danger,
    textAlign: 'center' as const,
    marginTop: 12,
    padding: 8,
    borderRadius: 10,
    borderWidth: 1,
    borderStyle: 'dashed' as const,
    borderColor: c.danger,
  },
  whoChip: { flexDirection: 'row' as const, alignItems: 'center' as const },
  trashBtn: {
    flex: 1,
    minHeight: 40,
    borderRadius: 12,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    backgroundColor: c.subtle,
  },
});

export default React.memo(DocsTab);
