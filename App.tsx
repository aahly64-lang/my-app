import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  AppState,
  DeviceEventEmitter,
  Keyboard,
  Linking,
  SafeAreaView,
  ScrollView,
  Share,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  useColorScheme,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { Feather, MaterialCommunityIcons } from '@expo/vector-icons';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';
import { GeoAlarm, SharedFile } from './modules/geo-alarm';
import MapPicker, { MapSelection } from './src/MapPicker';
import GeoLogMap from './src/GeoLogMap';
import RingtonesScreen from './src/RingtonesScreen';
import { DocChips } from './src/docLinks';
import { scanAndSave, useSaveDocs } from './src/SaveDocs';
import { refreshMorning } from './src/morning';
import { syncCalendarNow } from './src/calendarSync';
import SetupScreen, { allAlarmPermissionsOk } from './src/SetupScreen';
import WorkoutsTab, { SharedLink, extractUrl } from './src/WorkoutsTab';
import { applyRemindersDone, restoreTaskReminders, upgradeRepeatReminders } from './src/repeat';
import TasksTab, { countDueToday } from './src/TasksTab';
import { AlarmWhen, NextAlarmLine } from './src/AlarmBits';
import AlarmHealthBanner from './src/AlarmHealth';
import { backupCaveats, pendingBackups, syncBackup } from './src/alarmBackup';
import ReliabilityWizard, { wizardOnStart } from './src/ReliabilityWizard';
import OffDaysCalendar from './src/OffDaysCalendar';
import SearchScreen from './src/SearchScreen';
import { openDoc } from './src/docLinks';
import { Pane, WhenOpen, markTabPress } from './src/perf';
import TimerCard from './src/TimerCard';
import { applyTimerShortcut, loadTimers, saveTimers } from './src/timers';
import { DurationWheels } from './src/Wheels';
import ToolsTab from './src/ToolsTab';
import { loadRules as loadMailRules, runRules as runMailRules, saveRules as saveMailRules } from './src/clean/gmail';
import { loadCleanRules, saveCleanRules } from './src/clean/aiClean';
import { loadProtected, saveProtected } from './src/clean/stats';
import DragGrid from './src/DragGrid';
import { syncGeofences, MIN_RADIUS_M, quietSetup } from './src/geoTask';
import {
  AutoBackupConfig,
  BackupData,
  chooseAutoBackupFolder,
  disableAutoBackup,
  exportBackup,
  loadAutoBackup,
  pickBackup,
  readAutoBackup,
  runAutoBackup,
  buildPayload,
  parseBackup,
  keepBeforeRestore,
  readBeforeRestore,
} from './src/backup';
import {
  DriveBackupConfig,
  connectDrive,
  disconnectDrive,
  downloadDriveBackup,
  loadDriveBackup,
  runDriveBackup,
  saveDriveBackup,
} from './src/driveBackup';
import { resetDocFilesIndex, syncDocFiles } from './src/driveFiles';
import { purgeTrash } from './src/trash';
import { runDocTextIndex } from './src/docText';
import { AiChanged, AiNotice, syncAiLink, takeBackgroundChanges, takeNewNotices, undoNotices } from './src/aiLink';
import { AI_POKE, setupAiLinkBackground } from './src/aiLinkTask';

/** Everything that goes into a backup, read from storage (safe to call from any listener). */
async function gatherBackup(): Promise<BackupData> {
  const board = await loadBoard();
  const data: BackupData = {
    notes: board?.notes ?? [],
    deletedNotes: board?.deletedNotes ?? [],
    morning: await loadMorning(),
    docOrder: await loadDocOrder(),
    activePlan: (await loadActivePlanId()) ?? undefined,
    cleanRules: await loadCleanRules(),
    mailRules: await loadMailRules(),
    cleanProtected: await loadProtected(),
    categories: [],
    groups: (await loadGroups()) ?? [],
    tasks: await loadTasks(),
    areas: await loadAreas(),
    alarms: await loadAlarmClocks(),
    docFolders: await loadDocFolders(),
    docMeta: await loadDocMeta(),
    personalHidden: await loadPersonalHidden(),
    docFamily: await loadDocFamily(),
    sounds: await loadSounds(),
    themeMode: await loadThemeMode(),
    accent: await loadAccent(),
    bg: await loadBg(),
    journals: await loadJournals(),
    taskLists: await loadTaskLists(),
    taskTemplates: await loadTaskTemplates(),
    exercises: await loadExercises(),
    workoutLog: await loadWorkoutLog(),
    restPresets: await loadRestPresets(),
    restSettings: await loadRestSettings(),
    nutrition: await loadNutrition(),
    steps: stepsBackup(),
    walks: walksBackup(),
    stepsSettings: await loadStepsSettings(),
    workoutPlans: await loadPlans(),
    coachSets: await loadCoachSets(),
    coachPrefs: await loadCoachPrefs(),
    coachPosing: await loadPosing(),
    coachRehab: await loadRehab(),
    transit: await loadTransit(),
    timers: await (async () => {
      const t = await loadTimers();
      return { favorites: t.favorites, settings: t.settings, history: t.history };
    })(),
  };
  // a backup made from half-read data would replace a good one
  if (storageReadFailed()) throw new Error('חלק מהמידע לא נקרא, ולכן לא נוצר גיבוי חדש. סגור ופתח את האפליקציה.');
  return data;
}
import { loadCoachPrefs, loadCoachSets, saveCoachPrefs, saveCoachSets } from './src/coach/store';
import { loadPosing, savePosing } from './src/coach/posingStore';
import { loadRehab, saveRehab } from './src/coach/rehabStore';
import { cancelAllButTrips, loadTransit, restoreTransit } from './src/transitStore';
import { useAppStyles } from './src/appStyles';
import { loadActivePlanId, loadPlans, saveActivePlanId, savePlans } from './src/workoutPlan';
import { ThemeContext, ThemeMode, paletteFor, useTheme } from './src/theme';
import StopwatchCard from './src/Stopwatch';
import { loadRestSettings, saveRestSettings } from './src/restTimer';
import { setupStepsBackground } from './src/stepsTask';
import { refreshTransit, setupTransitBackground } from './src/transitTask';
import { scheduleTaskReminder } from './src/repeat';
import type { Outside } from './transit/src/Outside';
import { loadStepsSettings, saveStepsSettings, stepsBackup, stepsRestore, walksBackup, walksRestore } from './src/steps';
import { RichText, htmlToPlain, noteBg, plainToHtml } from './src/richNote';
import NoteScreen from './src/NoteScreen';
import { canLock, ensureUnlocked, relock } from './src/lock';
import { nameOldNotes, noteTitle, titleFields } from './src/noteTitle';
import { ErrorGuard } from './src/ErrorGuard';
import { installCrashLog, showLastCrash } from './src/crashLog';

installCrashLog();
// step counter: the ~15-minute reading of the step chip (does nothing without the permission)
GeoAlarm.stepsSchedule();
setupStepsBackground();
setupTransitBackground();
import { PopupShell, ReminderEditor, ReminderValue, confirm, emptyReminder } from './src/ui';
import { AiAskPopup } from './src/AiUI';
import { aiAlarm } from './src/aiTools';
import { parseDuration } from './src/duration';
import { DAY_LETTERS, daysSummary, displayYMD, endOfDay, hhmm, parseHHMM, parseYMD, pickDate, pickTimeWheels } from './src/pickers';
import {
  alarmRingId,
  alarmNextAt,
  alarmPlainNext,
  cancelRing,
  nextAlarmTime,
  noteRingId,
  ringDayText,
  weekSunday,
  scheduleAlarmClock,
  scheduleReminder,
  scheduledRingIds,
  untilText,
} from './src/rings';
import {
  GeoLogEntry,
  clearGeoLog,
  loadGeoLog,
  AlarmArea,
  AlarmClock,
  AreaMode,
  StickyNote,
  Task,
  WELCOME_NOTE,
  formatHebrewDate,
  loadAlarmClocks,
  loadAreas,
  migrateCategories,
  loadBoard,
  loadDocOrder,
  loadMorning,
  saveDocOrder,
  saveMorning,
  storageReadFailed,
  allowOverwrite,
  loadDocFolders,
  loadDocMeta,
  saveDocMeta,
  loadPersonalHidden,
  savePersonalHidden,
  loadDocFamily,
  saveDocFamily,
  loadGroups,
  loadSounds,
  loadTasks,
  loadThemeMode,
  loadBg,
  saveBg,
  loadAccent,
  saveAccent,
  loadJournals,
  saveJournals,
  loadTaskLists,
  saveTaskLists,
  loadTaskTemplates,
  loadExercises,
  loadWorkoutLog,
  saveExercises,
  saveWorkoutLog,
  loadRestPresets,
  saveRestPresets,
  loadNutrition,
  saveNutrition,
  saveTaskTemplates,
  localDateString,
  markSetupSeen,
  newId,
  saveAlarmClocks,
  saveAreas,
  saveBoard,
  saveDocFolders,
  saveGroups,
  saveSounds,
  saveTasks,
  saveThemeMode,
  wasSetupSeen,
  type DocLink,
} from './src/storage';

const NOTE_BIN_DAYS = 30;

type MainTab = 'notes' | 'tasks' | 'workouts' | 'alarms' | 'docs';

const TABS: [MainTab, string, string][] = [
  ['tasks', 'check-square', 'משימות'],
  ['notes', 'file-text', 'פתקים'],
  ['workouts', 'dumbbell', 'כושר'],
  ['alarms', 'clock', 'שעונים'],
  ['docs', 'tool', 'כלים'], // 1.65.0: documents, cleaning and transit
];

/** The tab bar lights up the pressed tab at once; the page itself follows right after. */
function TabBar({ active, onSelect, tasksBadge }: { active: MainTab; onSelect: (t: MainTab) => void; tasksBadge: number }) {
  const styles = useAppStyles();
  const c = useTheme();
  const [sel, setSel] = useState<MainTab>(active);
  useEffect(() => setSel(active), [active]);
  const press = (key: MainTab) => {
    if (key === active) return;
    setSel(key);
    markTabPress(key);
    // let the phone draw the lit tab first, then build/show the page
    requestAnimationFrame(() => setTimeout(() => onSelect(key), 0));
  };
  return (
    <View style={styles.tabBar}>
      {TABS.map(([key, icon, label]) => (
        <TouchableOpacity key={key} style={[styles.tabBtn, sel === key && styles.tabBtnActive]} onPress={() => press(key)}>
          <View>
            <TabIcon name={icon} color={sel === key ? c.onAccent : c.muted} />
            {key === 'tasks' && tasksBadge > 0 ? (
              <View style={styles.tabBadge}>
                <Text style={styles.tabBadgeText}>{tasksBadge}</Text>
              </View>
            ) : null}
          </View>
          <Text style={[styles.tabText, sel === key && styles.tabTextActive]}>{label}</Text>
        </TouchableOpacity>
      ))}
    </View>
  );
}

function TabIcon({ name, color }: { name: string; color: string }) {
  if (name === 'dumbbell') return <MaterialCommunityIcons name="dumbbell" size={21} color={color} />;
  return <Feather name={name as any} size={19} color={color} />;
}

const HEB_DAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
const HEB_MONTHS = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'];
function todayLabel(): string {
  const d = new Date();
  const day = d.getDay() === 6 ? 'שבת' : `יום ${HEB_DAYS[d.getDay()]}`;
  return `${day}, ${d.getDate()} ב${HEB_MONTHS[d.getMonth()]}`;
}

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

function formatRadius(r: number): string {
  return r >= 1000 ? `${Math.round(r / 10) / 100} ק"מ` : `${r} מ'`;
}

// ---------- note reminders ----------

function reminderFromNote(n: StickyNote): ReminderValue {
  const base = emptyReminder();
  return {
    ...base,
    enabled: !!n.scheduleEnabled,
    type: n.reminderType ?? 'once',
    date: n.scheduleDate ?? base.date,
    time: n.scheduleTime ?? base.time,
    days: n.repeatDays ?? [],
    endDate: n.repeatEnd ?? base.endDate,
    mode: n.reminderMode ?? 'ring',
  };
}

function noteReminderFields(r: ReminderValue): Partial<StickyNote> {
  return {
    scheduleEnabled: r.enabled,
    reminderType: r.type,
    reminderMode: r.mode,
    scheduleDate: r.enabled && r.type === 'once' ? r.date : undefined,
    scheduleTime: r.enabled ? r.time : undefined,
    repeatDays: r.enabled && r.type === 'repeat' ? r.days : undefined,
    repeatEnd: r.enabled && r.type === 'repeat' ? r.endDate : undefined,
    notificationId: null,
  };
}

/**
 * (Re)schedules the reminder of a note. Cancels any previous one first.
 * Returns false when the date/time is invalid (and tells the user unless silent).
 */
async function scheduleNoteReminder(
  noteId: string,
  title: string,
  body: string,
  r: ReminderValue,
  previousNotificationId?: string | null,
  quiet = false
): Promise<boolean> {
  cancelRing(noteRingId(noteId));
  if (previousNotificationId) {
    await Notifications.cancelScheduledNotificationAsync(previousNotificationId).catch(() => {});
  }
  if (!r.enabled) return true;
  const [h, m] = parseHHMM(r.time);
  const t = title || 'תזכורת';
  const b = body || 'הגיע הזמן לבצע את המטלה.';
  if (r.type === 'repeat') {
    if (r.days.length === 0) {
      if (!quiet) Alert.alert('חסרים ימים', 'בחר לפחות יום אחד בשבוע.');
      return false;
    }
    const ok = await scheduleReminder({
      id: noteRingId(noteId),
      title: t,
      body: b,
      silent: r.mode === 'silent',
      repeat: { days: r.days, hour: h, minute: m, endAt: endOfDay(r.endDate) },
    });
    if (!ok && !quiet) Alert.alert('אין מועד עתידי', 'אין אף מועד לפני תאריך הסיום. בדוק את הימים ותאריך הסיום.');
    return ok;
  }
  const d = parseYMD(r.date);
  if (!d) {
    if (!quiet) Alert.alert('תזמון לא תקין', 'בחר תאריך ושעה.');
    return false;
  }
  d.setHours(h, m, 0, 0);
  if (d.getTime() <= Date.now()) {
    if (!quiet) Alert.alert('הזמן כבר עבר', 'בחר תאריך ושעה עתידיים כדי לתזמן תזכורת.');
    return false;
  }
  await scheduleReminder({ id: noteRingId(noteId), title: t, body: b, silent: r.mode === 'silent', once: { at: d.getTime() } });
  return true;
}

async function cancelNoteReminder(note: StickyNote) {
  cancelRing(noteRingId(note.id));
  if (note.notificationId) {
    await Notifications.cancelScheduledNotificationAsync(note.notificationId).catch(() => {});
  }
}

function reminderTag(n: StickyNote): string | null {
  if (!n.scheduleEnabled || !n.scheduleTime) return null;
  const icon = n.reminderMode === 'silent' ? '🔕' : '🔔';
  if (n.reminderType === 'repeat') return `${icon} ${daysSummary(n.repeatDays ?? [])} ${n.scheduleTime}`;
  return n.scheduleDate ? `${icon} ${displayYMD(n.scheduleDate)} ${n.scheduleTime}` : null;
}

// ---------- App ----------

const LIST_PREVIEW = 3;

function ExpandToggle({ count, open, onToggle }: { count: number; open: boolean; onToggle: () => void }) {
  const c = useTheme();
  if (count <= LIST_PREVIEW) return null;
  return (
    <TouchableOpacity onPress={onToggle} style={{ paddingVertical: 10, alignItems: 'center' }} hitSlop={6}>
      <Text style={{ color: c.link, fontFamily: 'Heebo_600SemiBold', fontSize: 14 }}>
        {open ? '▴ הצג פחות' : `▾ הצג הכל (${count})`}
      </Text>
    </TouchableOpacity>
  );
}

export default function App() {
  const system = useColorScheme();
  const [themeMode, setThemeModeState] = useState<ThemeMode>('auto');
  // 🧹 1.59.0: automatic Gmail rules ("older than N days from this sender → trash"), once a day, a bit after start
  useEffect(() => {
    const t = setTimeout(() => runMailRules().catch(() => 0), 20000);
    return () => clearTimeout(t);
  }, []);
  useEffect(() => {
    loadThemeMode().then((m) => setThemeModeState(m as ThemeMode));
  }, []);
  const setThemeMode = (m: ThemeMode) => {
    setThemeModeState(m);
    saveThemeMode(m);
  };
  const [accent, setAccentState] = useState('yellow');
  useEffect(() => {
    loadAccent().then(setAccentState);
  }, []);
  useEffect(() => {
    setTimeout(showLastCrash, 1500);
    // Only task reminders and alarms notify; no tracking icon or number on the app icon (1.10.3).
    quietSetup().catch(() => {});
    Notifications.setBadgeCountAsync(0).catch(() => {});
  }, []);
  const setAccent = (k: string) => {
    setAccentState(k);
    saveAccent(k);
  };
  const [bg, setBgState] = useState('default');
  useEffect(() => {
    loadBg().then(setBgState);
  }, []);
  const setBg = (k: string) => {
    setBgState(k);
    saveBg(k);
  };
  const modeDark = themeMode === 'dark' || (themeMode === 'auto' && system === 'dark');
  const palette = paletteFor(modeDark, accent, bg);
  const dark = palette.dark; // a custom background decides light/dark by itself
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <ThemeContext.Provider value={palette}>
        <ErrorGuard where="app" whole>
        <AppInner
          themeMode={themeMode}
          setThemeMode={setThemeMode}
          dark={dark}
          accent={accent}
          setAccent={setAccent}
          bg={bg}
          setBg={setBg}
        />
        </ErrorGuard>
      </ThemeContext.Provider>
    </GestureHandlerRootView>
  );
}

function AppInner({
  themeMode,
  setThemeMode,
  dark,
  accent,
  setAccent,
  bg,
  setBg,
}: {
  themeMode: ThemeMode;
  setThemeMode: (m: ThemeMode) => void;
  dark: boolean;
  accent: string;
  setAccent: (k: string) => void;
  bg: string;
  setBg: (k: string) => void;
}) {
  const styles = useAppStyles();
  const c = useTheme();
  const [activeTab, setActiveTab] = useState<MainTab>('tasks');
  const [searchVisible, setSearchVisible] = useState(false);
  const [openTaskId, setOpenTaskId] = useState<string | null>(null);
  const [dataVersion, setDataVersion] = useState(0);
  const [tasksBadge, setTasksBadge] = useState(0);
  const [shared, setShared] = useState<SharedLink | null>(null);
  const [incomingFiles, setIncomingFiles] = useState<SharedFile[] | null>(null);
  const [docShortcut, setDocShortcut] = useState<{ id: string; at: number } | null>(null);
  const noteSaver = useSaveDocs();
  const [loaded, setLoaded] = useState(false);
  const [setupVisible, setSetupVisible] = useState(false);
  const [wizard, setWizard] = useState<null | 'update' | 'test' | 'manual'>(null);
  const [permissionsOk, setPermissionsOk] = useState(true);
  const [bgLocationOk, setBgLocationOk] = useState(true);
  const [geoLog, setGeoLog] = useState<GeoLogEntry[] | null>(null);
  const [logMapVisible, setLogMapVisible] = useState(false);
  const [ringtonesVisible, setRingtonesVisible] = useState(false);
  const [showAllAlarms, setShowAllAlarms] = useState(false);
  const [showAllAreas, setShowAllAreas] = useState(false);

  // --- notes ---
  const [notes, setNotes] = useState<StickyNote[]>([WELCOME_NOTE]);
  const [deletedNotes, setDeletedNotes] = useState<StickyNote[]>([]);
  const [noteBinOpen, setNoteBinOpen] = useState(false);
  const [noteUndo, setNoteUndo] = useState<StickyNote | null>(null);
  const noteUndoTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [createVisible, setCreateVisible] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newBody, setNewBody] = useState('');
  const [newHtml, setNewHtml] = useState('');
  const [newColor, setNewColor] = useState('default');
  const [editorKey, setEditorKey] = useState(0);
  const [newReminder, setNewReminder] = useState<ReminderValue>(emptyReminder());

  const [selectedNote, setSelectedNote] = useState<StickyNote | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editBody, setEditBody] = useState('');
  const [editHtml, setEditHtml] = useState('');
  const [editColor, setEditColor] = useState('default');
  const [editReminder, setEditReminder] = useState<ReminderValue>(emptyReminder());

  // --- alarm clocks ---
  const [alarms, setAlarms] = useState<AlarmClock[]>([]);
  const [alarmForm, setAlarmForm] = useState<AlarmClock | null>(null);
  const [alarmFormIsNew, setAlarmFormIsNew] = useState(false);
  const [aiAlarmOpen, setAiAlarmOpen] = useState(false);
  const [offCalOpen, setOffCalOpen] = useState(false);
  const alarmFormOpen = !!alarmForm;
  useEffect(() => {
    if (!alarmFormOpen) setOffCalOpen(false);
  }, [alarmFormOpen]);

  // --- timer (1.53.0: TimerCard) ---
  const [timerCmd, setTimerCmd] = useState<{ id: string; at: number } | null>(null);

  // --- location areas ---
  const [areas, setAreas] = useState<AlarmArea[]>([]);
  /** Areas shown in the clocks tab (task-only places live inside their task). */
  const clockAreas = useMemo(() => areas.filter((a) => !a.taskOnly), [areas]);
  const [mapVisible, setMapVisible] = useState(false);
  const [mapInitial, setMapInitial] = useState<MapSelection | null>(null);
  const [mapFallback, setMapFallback] = useState<{ lat: number; lon: number } | null>(null);
  const [areaForm, setAreaForm] = useState<{
    id: string | null;
    sel: MapSelection;
    label: string;
    mode: AreaMode;
    note: string;
    precise: boolean;
    moved: boolean;
  } | null>(null);
  const pendingFormRef = useRef<typeof areaForm>(null);

  // ---------- load & persist ----------

  const reconcileAlarms = useCallback(async (list: AlarmClock[]) => {
    // One-time alarms that already rang are switched off.
    const ids = scheduledRingIds();
    let changed = false;
    const rang = (a: AlarmClock) =>
      a.enabled && a.days.length === 0 && !ids.has(alarmRingId(a.id)) && !ids.has(`${alarmRingId(a.id)}:snooze`);
    // Quick nap alarms are removed once they rang.
    const kept = list.filter((a) => !(a.nap && (rang(a) || !a.enabled)));
    if (kept.length !== list.length) changed = true;
    const next = kept.map((a) => {
      let b = a;
      if (rang(b)) b = { ...b, enabled: false };
      // A skipped ring that already passed is forgotten.
      if (b.skipNext && b.skipNext < Date.now()) b = { ...b, skipNext: undefined };
      if (b !== a) changed = true;
      return b;
    });
    if (changed) await saveAlarmClocks(next);
    return next;
  }, []);

  const refreshPermissions = useCallback(async () => {
    setPermissionsOk(await allAlarmPermissionsOk());
    try {
      setBgLocationOk((await Location.getBackgroundPermissionsAsync()).granted);
    } catch {
      setBgLocationOk(false);
    }
  }, []);

  const openGeoLog = async () => setGeoLog(await loadGeoLog());

  useEffect(() => {
    (async () => {
      const board = await loadBoard();
      if (board) {
        if (Array.isArray(board.notes)) setNotes(nameOldNotes(board.notes));
        if (Array.isArray(board.deletedNotes)) {
          const cutoff = Date.now() - NOTE_BIN_DAYS * 86400000;
          setDeletedNotes(board.deletedNotes.filter((n) => (n.deletedAt ?? 0) > cutoff));
        }
      }
      // One-time move of the old flat workout categories into groups/sub-groups.
      if (!(await loadGroups())) await saveGroups(migrateCategories(board?.categories));
      setTasksBadge(countDueToday(await loadTasks()));

      let storedAreas = await loadAreas();
      // Migrate coordinate-based alarms from the first version.
      const legacy = (board as { locationAlarms?: Array<Record<string, unknown>> } | null)?.locationAlarms;
      if (storedAreas.length === 0 && Array.isArray(legacy) && legacy.length) {
        storedAreas = legacy.map((a) => ({
          id: String(a.id ?? newId()),
          label: String(a.label ?? 'אזור'),
          latitude: Number(a.latitude),
          longitude: Number(a.longitude),
          radiusMeters: Math.max(MIN_RADIUS_M, Number(a.radiusMeters) || MIN_RADIUS_M),
          enabled: Boolean(a.enabled),
          mode: 'every' as AreaMode,
        }));
        await saveAreas(storedAreas);
      }
      setAreas(storedAreas);
      // Re-register areas on every launch (Android drops them after a restart)
      // and resolve any unknown inside/outside state.
      syncGeofences(storedAreas);

      // 1.49.2: re-register every ring first (HONOR can drop them silently); missed ones get a notification.
      GeoAlarm.rescheduleRings();
      let storedAlarms = await reconcileAlarms(await loadAlarmClocks());
      // 🛡️ 1.62.0: one-time alarms whose phone-clock backup waited for the day before
      const withBackups = pendingBackups(storedAlarms);
      if (withBackups) {
        storedAlarms = withBackups;
        await saveAlarmClocks(storedAlarms);
      }
      setAlarms(storedAlarms);
      for (const a of storedAlarms) if (a.enabled) await scheduleAlarmClock(a);
      // 🩺 1.62.0: after a system update / a "clear recents" test the reliability wizard opens by itself
      wizardOnStart(storedAlarms.some((a) => a.enabled)).then((r) => r && setWizard(r)).catch(() => {});

      loadTimers().then(applyTimerShortcut); // ⏱️ the app-icon shortcut, also before the alarms tab is opened

      setLoaded(true);

      if (!(await wasSetupSeen())) {
        setSetupVisible(true);
        markSetupSeen();
      }
      refreshPermissions();
      setTimeout(refreshTransit, 15000); // 🚌 1.66.0: timetable + "צא ב-" lines
      setTimeout(() => runDocTextIndex(), 30000); // 🔍 text inside scans, read slowly in the background
    })();
  }, [refreshPermissions, reconcileAlarms]);

  useEffect(() => {
    if (loaded) saveBoard({ notes, deletedNotes });
  }, [notes, deletedNotes, loaded]);

  // Reload areas when returning to the app (the background task may switch off "once" areas).
  useEffect(() => {
    const sub = AppState.addEventListener('change', async (s) => {
      if (s === 'background') {
        relock();
        // Daily automatic backup (only when a folder was chosen; at most once a day).
        runAutoBackup(gatherBackup).then(setAutoBackup).catch(() => {});
        runDriveBackup(async () => buildPayload(await gatherBackup()))
          .then(setDriveBackup)
          .then(() => syncDocFiles())
          .then(setDriveBackup)
          .catch(() => {});
      }
      if (s === 'active') {
        GeoAlarm.rescheduleRings();
        setAreas(await loadAreas());
        {
          let al = await reconcileAlarms(await loadAlarmClocks());
          const wb = pendingBackups(al);
          if (wb) {
            al = wb;
            await saveAlarmClocks(al);
            for (const a of al) if (a.enabled && a.backupSig) await scheduleAlarmClock(a);
          }
          setAlarms(al);
        }
        // "✓ בוצע הפעם" pressed on a task reminder while away (1.29.3)
        if (await applyRemindersDone()) setDataVersion((v) => v + 1);
        setTasksBadge(countDueToday(await loadTasks()));
        refreshPermissions();
        refreshMorning();
        syncCalendarNow().catch(() => {});
        purgeTrash().catch(() => {});
        setTimeout(() => runDocTextIndex(), 20000);
        setTimeout(refreshTransit, 8000); // 🚌 1.66.0: timetable + "צא ב-" lines
      }
    });
    return () => sub.remove();
  }, [refreshPermissions, reconcileAlarms]);

  // ✨ Claude / ChatGPT link (1.31.0): take the AI's waiting changes on start, on return, every minute while open,
  // and when a push arrives; the screens re-read what changed; every change is shown with "↩ בטל".
  const aiReload = useCallback(
    async (ch: AiChanged) => {
      if (ch.notes) {
        const b = await loadBoard();
        if (b && Array.isArray(b.notes)) setNotes(b.notes);
      }
      if (ch.alarms) setAlarms(await reconcileAlarms(await loadAlarmClocks()));
      if (ch.tasks) {
        setDataVersion((v) => v + 1);
        setTasksBadge(countDueToday(await loadTasks()));
      } else if (ch.fitness || ch.docs) setDataVersion((v) => v + 1);
    },
    [reconcileAlarms]
  );
  const aiRun = useCallback(async () => {
    const bg = await takeBackgroundChanges();
    const ch = await syncAiLink();
    await aiReload({ tasks: bg.tasks || ch.tasks, notes: bg.notes || ch.notes, alarms: bg.alarms || ch.alarms, fitness: bg.fitness || ch.fitness, docs: bg.docs || ch.docs });
    const fresh: AiNotice[] = await takeNewNotices();
    if (!fresh.length) return;
    const who = [...new Set(fresh.map((n) => n.source))].join(' ו-');
    Alert.alert(`✨ שינויים מ-${who}`, fresh.flatMap((n) => n.lines).join('\n'), [
      {
        text: '↩ בטל',
        style: 'destructive',
        onPress: async () => {
          await aiReload(await undoNotices(fresh.map((n) => n.batch)));
          syncAiLink().catch(() => {});
        },
      },
      { text: 'אישור' },
    ]);
  }, [aiReload]);
  useEffect(() => {
    if (!loaded) return;
    setupAiLinkBackground().catch(() => {});
    aiRun().catch(() => {});
    let tick: ReturnType<typeof setInterval> | null = setInterval(() => aiRun().catch(() => {}), 60000);
    const poke = DeviceEventEmitter.addListener(AI_POKE, () => aiRun().catch(() => {}));
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') {
        aiRun().catch(() => {});
        if (!tick) tick = setInterval(() => aiRun().catch(() => {}), 60000);
      } else if (tick) {
        clearInterval(tick);
        tick = null;
      }
    });
    return () => {
      if (tick) clearInterval(tick);
      poke.remove();
      sub.remove();
    };
  }, [loaded, aiRun]);

  // Google Calendar: bring the phone calendar in line once at start (later: whenever tasks change, and on return).
  useEffect(() => {
    syncCalendarNow().catch(() => {});
  }, []);

  // Recurring tasks: "✓ בוצע הפעם" pressed on a reminder while the app was closed; give older reminders the button.
  useEffect(() => {
    (async () => {
      if (await applyRemindersDone()) setDataVersion((v) => v + 1);
      await upgradeRepeatReminders();
    })().catch(() => {});
  }, []);

  // ---------- shared links from YouTube / Facebook ----------

  const handleSharedText = useCallback((text: string) => {
    const url = extractUrl(text) ?? text.trim();
    if (!url) return;
    setActiveTab('workouts');
    const withoutUrl = text.replace(url, '').trim();
    setShared({ url, title: withoutUrl.length > 0 && withoutUrl.length < 80 ? withoutUrl : '' });
  }, []);
  const onSharedUsed = useCallback(() => setShared(null), []);

  useEffect(() => {
    const initial = GeoAlarm.getInitialSharedText();
    if (initial) handleSharedText(initial);
    const sub = GeoAlarm.addSharedTextListener(handleSharedText);
    return () => sub.remove();
  }, [handleSharedText]);

  // ---------- files shared into the app (WhatsApp, mail, gallery…) → documents tab ----------

  useEffect(() => {
    const take = (files: SharedFile[]) => {
      if (!files.length) return;
      setActiveTab('docs');
      setIncomingFiles(files);
    };
    GeoAlarm.getInitialSharedFiles().then(take);
    const sub = GeoAlarm.addSharedFilesListener(take);
    return () => sub.remove();
  }, []);

  // ---------- long-press on the app icon → documents (1.51.0) ----------
  useEffect(() => {
    const go = (id: string | null) => {
      if (!id) return;
      if (id.startsWith('timer:')) {
        // ⏱️ 1.53.0: long-press on the icon → a timer starts
        setActiveTab('alarms');
        setTimerCmd({ id, at: Date.now() });
        return;
      }
      setActiveTab('docs');
      setDocShortcut({ id, at: Date.now() });
    };
    go(GeoAlarm.getInitialDocShortcut());
    const sub = GeoAlarm.addDocShortcutListener(go);
    return () => sub.remove();
  }, []);

  // ---------- notes ----------

  /** drag & drop: put a note in the place of another one of the same group (moving down → after it) */
  const moveNote = useCallback((fromId: string, toId: string) => {
    setNotes((prev) => {
      const from = prev.findIndex((n) => n.id === fromId);
      const to = prev.findIndex((n) => n.id === toId);
      if (from < 0 || to < 0 || from === to) return prev;
      const next = prev.slice();
      const [item] = next.splice(from, 1);
      next.splice(to, 0, item); // after removal, index `to` is right after the target when moving down
      return next;
    });
  }, []);

  const sortedNotes = useMemo(
    () => [
      ...notes.filter((n) => !n.done && n.pinned),
      ...notes.filter((n) => !n.done && !n.pinned),
      ...notes.filter((n) => n.done),
    ],
    [notes]
  );

  const openCreateNote = () => {
    setNewTitle('');
    setNewBody('');
    setNewHtml('');
    setNewColor('default');
    setEditorKey((k) => k + 1);
    setNewReminder(emptyReminder());
    setCreateVisible(true);
  };

  const createNote = async () => {
    if (!newTitle.trim() && !newBody.trim()) {
      Alert.alert('פתק ריק', 'הזן כותרת או תוכן לפתק.');
      return;
    }
    const id = newId();
    Keyboard.dismiss();
    if (!newReminder.enabled) setCreateVisible(false); // close right away; saving continues behind
    const ok = await scheduleNoteReminder(id, titleFields(newTitle, newBody).title, newBody.trim(), newReminder, null);
    if (!ok) return;
    const item: StickyNote = {
      id,
      ...titleFields(newTitle, newBody),
      body: newBody.trim(),
      html: newBody.trim() ? newHtml : undefined,
      color: newColor === 'default' ? undefined : newColor,
      updatedAt: new Date().toISOString(),
      ...noteReminderFields(newReminder),
    };
    setNotes((prev) => [item, ...prev]);
    setCreateVisible(false);
  };

  const openNote = async (note: StickyNote) => {
    if (note.locked && !(await ensureUnlocked('פתיחת פתק נעול'))) return;
    setSelectedNote(note);
    setEditTitle(note.autoTitle ? '' : note.title); // an automatic title is shown in grey and follows the text
    setEditBody(note.body);
    setEditHtml(note.html ?? plainToHtml(note.body));
    setEditColor(note.color ?? 'default');
    setEditorKey((k) => k + 1);
    setEditReminder(reminderFromNote(note));
  };

  const saveNote = async () => {
    if (!selectedNote) return;
    Keyboard.dismiss();
    const ok = await scheduleNoteReminder(
      selectedNote.id,
      titleFields(editTitle, editBody, selectedNote.locked).title,
      editBody.trim(),
      editReminder,
      selectedNote.notificationId
    );
    if (!ok) return;
    setNotes((prev) =>
      prev.map((n) =>
        n.id === selectedNote.id
          ? {
              ...n,
              ...titleFields(editTitle, editBody, n.locked),
              body: editBody.trim(),
              html: editBody.trim() ? editHtml : undefined,
              color: editColor === 'default' ? undefined : editColor,
              updatedAt: new Date().toISOString(),
              ...noteReminderFields(editReminder),
            }
          : n
      )
    );
    setSelectedNote(null);
  };

  const askSave = (onSave: () => void, onDiscard: () => void) =>
    Alert.alert('לשמור את השינויים?', undefined, [
      { text: 'המשך לערוך', style: 'cancel' },
      { text: 'אל תשמור', style: 'destructive', onPress: onDiscard },
      { text: 'שמור', onPress: onSave },
    ], { cancelable: true });

  const closeCreate = () => {
    if (newTitle.trim() || newBody.trim()) askSave(createNote, () => setCreateVisible(false));
    else setCreateVisible(false);
  };

  const closeEdit = () => {
    const n = selectedNote;
    if (!n) return;
    const dirty =
      editTitle !== (n.autoTitle ? '' : n.title) ||
      editBody.trim() !== (n.body ?? '').trim() ||
      (editColor === 'default' ? undefined : editColor) !== n.color ||
      JSON.stringify(editReminder) !== JSON.stringify(reminderFromNote(n));
    if (dirty) askSave(saveNote, () => setSelectedNote(null));
    else setSelectedNote(null);
  };

  const toggleDone = async (note: StickyNote) => {
    const done = !note.done;
    if (done) await cancelNoteReminder(note);
    setNotes((prev) =>
      prev.map((n) =>
        n.id === note.id
          ? {
              ...n,
              done,
              ...(done ? { notificationId: null, scheduleEnabled: false } : {}),
            }
          : n
      )
    );
  };

  const deleteNote = (note: StickyNote) => {
    confirm('מחיקת פתק', `למחוק את "${note.title}"?`, 'מחק', async () => {
      await cancelNoteReminder(note);
      const current = notes.find((n) => n.id === note.id) ?? note;
      const binned: StickyNote = { ...current, notificationId: null, deletedAt: Date.now() };
      setNotes((prev) => prev.filter((n) => n.id !== note.id));
      setDeletedNotes((prev) => [binned, ...prev.filter((n) => n.id !== note.id)]);
      setSelectedNote(null);
      if (noteUndoTimer.current) clearTimeout(noteUndoTimer.current);
      setNoteUndo(binned);
      noteUndoTimer.current = setTimeout(() => setNoteUndo(null), 5000);
    });
  };

  // Back from the recycle bin (the reminder is set again if it is still ahead).
  const restoreNote = async (note: StickyNote) => {
    const { deletedAt, ...rest } = note;
    let ok = false;
    if (rest.scheduleEnabled && !rest.done) {
      ok = await scheduleNoteReminder(rest.id, rest.title, rest.body, reminderFromNote(rest as StickyNote), null, true);
    }
    const back: StickyNote = { ...rest, notificationId: null, scheduleEnabled: ok };
    setDeletedNotes((prev) => prev.filter((n) => n.id !== note.id));
    setNotes((prev) => [back, ...prev.filter((n) => n.id !== note.id)]);
  };

  const undoNoteDelete = () => {
    if (!noteUndo) return;
    if (noteUndoTimer.current) clearTimeout(noteUndoTimer.current);
    restoreNote(noteUndo);
    setNoteUndo(null);
  };

  const deleteNoteForever = (note: StickyNote) => {
    confirm('מחיקה לתמיד', `למחוק את "${note.title}" לתמיד? אי אפשר יהיה לשחזר.`, 'מחק לתמיד', () =>
      setDeletedNotes((prev) => prev.filter((n) => n.id !== note.id))
    );
  };

  const emptyNoteBin = () => {
    confirm('ריקון הסל', `למחוק לתמיד ${deletedNotes.length === 1 ? 'פתק אחד' : `${deletedNotes.length} פתקים`}?`, 'רוקן סל', () => {
      setDeletedNotes([]);
      setNoteBinOpen(false);
    });
  };

  const togglePin = (note: StickyNote) => {
    const pinned = !note.pinned;
    setNotes((prev) => prev.map((n) => (n.id === note.id ? { ...n, pinned } : n)));
    setSelectedNote({ ...note, pinned });
  };

  const shareNote = async (note: StickyNote) => {
    const tag = reminderTag(note);
    await Share.share({
      message: `${editTitle || note.title}\n\n${editBody || note.body}${tag ? `\nתזכורת: ${tag}` : ''}`,
    });
  };

  // Note -> task (the note is removed).
  const noteToTask = (note: StickyNote) => {
    confirm('העברה למשימות', `להפוך את "${note.title}" למשימה? הפתק יוסר.`, 'העבר', async () => {
      await cancelNoteReminder(note);
      const tasks = await loadTasks();
      const task: Task = {
        id: newId(),
        title: note.title,
        notes: note.body || undefined,
        done: false,
        createdAt: Date.now(),
        order: tasks.reduce((m, t) => Math.min(m, t.order), 0) - 1,
        subtasks: [],
        docs: note.docs,
      };
      await saveTasks([task, ...tasks]);
      setNotes((prev) => prev.filter((n) => n.id !== note.id));
      setSelectedNote(null);
      setDataVersion((v) => v + 1);
      setActiveTab('tasks');
    });
  };

  // Task -> note (called by the tasks tab, which removes the task).
  // Tabs visited so far – they stay mounted (hidden) so switching back is instant.
  const visitedRef = useRef(new Set<MainTab>());
  visitedRef.current.add(activeTab);
  const visited = visitedRef.current;
  // Stable props, so the hidden tabs don't re-draw on every change here (e.g. the timer ticking).
  const onOpenedTask = useCallback(() => setOpenTaskId(null), []);
  const onIncomingDone = useCallback(() => setIncomingFiles(null), []);
  const onAttachToNote = useCallback(
    (noteId: string, link: DocLink) =>
      setNotes((prev) =>
        prev.map((n) =>
          n.id === noteId ? { ...n, docs: [...(n.docs ?? []).filter((d) => d.uri !== link.uri), link] } : n
        )
      ),
    []
  );
  const notesKey = notes.map((n) => n.id + '\u0001' + n.title).join('\u0002');
  const docNotes = useMemo(() => notes.map((n) => ({ id: n.id, title: n.title })), [notesKey]);

  const taskToNote = useCallback((t: Task) => {
    const item: StickyNote = {
      id: newId(),
      title: t.title,
      body: [t.notes ?? '', ...(t.subtasks ?? []).map((s) => `${s.done ? '☑' : '☐'} ${s.title}`)]
        .filter(Boolean)
        .join('\n'),
      updatedAt: new Date().toISOString(),
      docs: t.docs,
    };
    setNotes((prev) => [item, ...prev]);
    setActiveTab('notes');
  }, []);

  // 🚌 1.66.0: what the transit window "שתף או שמור" does in the rest of the app. The user stays in transit.
  const transitActions = useMemo<Outside>(
    () => ({
      addTask: async ({ title, notes: text, day, remindAt }) => {
        const tasks = await loadTasks();
        const at = remindAt ? new Date(remindAt * 1000) : undefined;
        const task: Task = {
          id: newId(),
          title,
          notes: text,
          done: false,
          createdAt: Date.now(),
          order: tasks.reduce((m, t) => Math.min(m, t.order), 0) - 1,
          subtasks: [],
          due: day,
          ...(at ? { reminder: true, reminderTime: hhmm(at.getHours(), at.getMinutes()), reminderMode: 'ring' as const } : {}),
        };
        await saveTasks([task, ...tasks]);
        await scheduleTaskReminder(task);
        setDataVersion((v) => v + 1);
        setTasksBadge(countDueToday([task, ...tasks]));
        refreshMorning();
      },
      addNote: async ({ title, body }) =>
        setNotes((prev) => [{ id: newId(), title, body, updatedAt: new Date().toISOString() }, ...prev]),
      addAlarm: async ({ label, at }) => {
        const d = new Date(at * 1000);
        const a: AlarmClock = {
          id: newId(),
          label,
          hour: d.getHours(),
          minute: d.getMinutes(),
          days: [],
          date: localDateString(d),
          enabled: true,
          snoozeEnabled: true,
          snoozeMin: 10,
          snoozeCount: 3,
        };
        if (!(await scheduleAlarmClock(a))) return false;
        const next = [...(await loadAlarmClocks()), a].sort((x, y) => x.hour * 60 + x.minute - (y.hour * 60 + y.minute));
        setAlarms(next);
        await saveAlarmClocks(next);
        return true;
      },
      changed: () => void refreshTransit(),
    }),
    []
  );

  // ---------- alarm clocks ----------

  const persistAlarms = async (next: AlarmClock[]) => {
    setAlarms(next);
    await saveAlarmClocks(next);
  };

  const openNewAlarm = () => {
    const d = new Date(Date.now() + 60 * 60 * 1000);
    setAlarmForm({
      id: newId(),
      label: '',
      hour: d.getHours(),
      minute: 0,
      days: [],
      enabled: true,
      snoozeEnabled: true,
      snoozeMin: 10,
      snoozeCount: 3,
    });
    setAlarmFormIsNew(true);
  };

  /** ✨ a sentence → the new-alarm form, filled in (the user checks and saves) */
  const runAiAlarm = async (text: string) => {
    const a = await aiAlarm(text);
    setAiAlarmOpen(false);
    setAlarmForm({
      id: newId(),
      label: a.label,
      hour: a.hour,
      minute: a.minute,
      days: a.days,
      date: a.date,
      everyOtherWeek: a.everyOtherWeek || undefined,
      weekAnchor: a.everyOtherWeek ? weekSunday(Date.now()) : undefined,
      enabled: true,
      snoozeEnabled: true,
      snoozeMin: 10,
      snoozeCount: 3,
    });
    setAlarmFormIsNew(true);
  };

  const sortAlarms = (list: AlarmClock[]) =>
    [...list].sort((x, y) => x.hour * 60 + x.minute - (y.hour * 60 + y.minute));

  /** Cleans fields that don't fit the alarm's kind (one-time / repeating). */
  const normalizeAlarm = (f: AlarmClock): AlarmClock => {
    let a: AlarmClock = { ...f, enabled: true };
    if (a.days.length) {
      a.date = undefined;
      if (a.everyOtherWeek && !a.weekAnchor) a.weekAnchor = weekSunday(Date.now());
    } else {
      a = { ...a, everyOtherWeek: false, skipHolidays: false, offDays: undefined, onDays: undefined, skipNext: undefined };
    }
    // A skip chosen for another time/day (the alarm was changed) no longer applies.
    if (a.skipNext && a.skipNext !== alarmPlainNext({ ...a, skipNext: undefined })) a.skipNext = undefined;
    return a;
  };

  const saveAlarmForm = async () => {
    if (!alarmForm) return;
    let a = normalizeAlarm(alarmForm);
    const at = await scheduleAlarmClock(a);
    if (!at) {
      Alert.alert('השעה כבר עברה', 'התאריך והשעה שבחרת כבר עברו. בחר מועד עתידי.');
      return;
    }
    // 🛡️ 1.62.0: the backup in the phone's clock follows the alarm
    const b = syncBackup(alarmFormIsNew ? undefined : alarms.find((x) => x.id === a.id), a);
    if (b.backupLabel !== a.backupLabel) await scheduleAlarmClock(b);
    a = b;
    const next = sortAlarms(alarmFormIsNew ? [...alarms, a] : alarms.map((x) => (x.id === a.id ? a : x)));
    await persistAlarms(next);
    setAlarmForm(null);
    Alert.alert('השעון נקבע', `השעון יצלצל ${ringDayText(at)}, ${untilText(at)}.`);
  };

  const toggleAlarm = async (a: AlarmClock) => {
    const updated = { ...a, enabled: !a.enabled };
    if (updated.enabled && !(await scheduleAlarmClock(updated))) {
      Alert.alert('השעה כבר עברה', 'התאריך של השעון הזה עבר. פתח אותו ובחר תאריך חדש.');
      return;
    }
    if (!updated.enabled) await scheduleAlarmClock(updated);
    const b = syncBackup(a, updated);
    if (b.enabled && b.backupLabel !== updated.backupLabel) await scheduleAlarmClock(b);
    await persistAlarms(alarms.map((x) => (x.id === a.id ? b : x)));
  };

  /** Skip only the next ring of a repeating alarm (or undo the skip). Takes effect at once. */
  const toggleSkipNext = async (a: AlarmClock) => {
    const skipping = !!a.skipNext && a.skipNext > Date.now();
    const updated: AlarmClock = { ...a, enabled: true, skipNext: skipping ? undefined : alarmPlainNext({ ...a, skipNext: undefined }) };
    const at = await scheduleAlarmClock(updated);
    await persistAlarms(alarms.map((x) => (x.id === a.id ? updated : x)));
    setAlarmForm(null);
    Alert.alert(
      skipping ? 'הדילוג בוטל' : 'מדלג פעם אחת',
      `השעון יצלצל ${ringDayText(at)}, ${untilText(at)}.` +
        (!skipping && a.backupSig ? '\n\n🛡️ בערב שלפני האפליקציה תנסה לבטל גם את הגיבוי בשעון של הטלפון. אם לא תצליח – תקבל התראה.' : '')
    );
  };

  const duplicateAlarm = (a: AlarmClock) => {
    setAlarmForm({ ...a, id: newId(), skipNext: undefined, nap: undefined, backupSig: undefined, backupLabel: undefined, label: a.label ? `${a.label} (עותק)` : '' });
    setAlarmFormIsNew(true);
  };

  /** Quick nap: a one-time alarm in N minutes; replaces an earlier nap and is removed after it rings. */
  const startNap = async (minutes: number) => {
    const t = new Date(Date.now() + minutes * 60_000);
    const a: AlarmClock = {
      id: newId(),
      label: `נמנום ${minutes} דק'`,
      hour: t.getHours(),
      minute: t.getMinutes(),
      days: [],
      date: localDateString(t),
      enabled: true,
      snoozeEnabled: true,
      snoozeMin: 5,
      snoozeCount: 3,
      nap: true,
    };
    for (const old of alarms.filter((x) => x.nap)) cancelRing(alarmRingId(old.id));
    const at = await scheduleAlarmClock(a);
    await persistAlarms(sortAlarms([...alarms.filter((x) => !x.nap), a]));
    Alert.alert('😴 נמנום', `השעון יצלצל ב-${hhmm(a.hour, a.minute)}, ${untilText(at)}.`);
  };

  const pickChallenge = (ch: 'none' | 'math' | 'shake') => {
    if (!alarmForm) return;
    if (ch === 'none') {
      setAlarmForm({ ...alarmForm, challenge: 'none' });
      return;
    }
    const what = ch === 'math' ? 'לפתור תרגיל חשבון קצר (חיבור)' : 'לנער את הטלפון חזק 15 פעמים';
    confirm(
      ch === 'math' ? 'תרגיל חשבון לכיבוי' : 'ניעור לכיבוי',
      `כדי לעצור את השעון יהיה צריך ${what}. אי אפשר יהיה לעצור אותו מההתראה, רק מהמסך שלו.\nהנודניק נשאר זמין כרגיל. אם לא עושים כלום, השעון חוזר אחרי 5 דקות (עד 3 פעמים).`,
      'הפעל',
      () => setAlarmForm((f) => (f ? { ...f, challenge: ch } : f))
    );
  };

  const deleteAlarm = (a: AlarmClock) => {
    confirm('מחיקת שעון', `למחוק את השעון ${hhmm(a.hour, a.minute)}?`, 'מחק', async () => {
      cancelRing(alarmRingId(a.id));
      syncBackup(a, null);
      await persistAlarms(alarms.filter((x) => x.id !== a.id));
      setAlarmForm(null);
    });
  };

  const pickAlarmTime = () => {
    if (!alarmForm) return;
    pickTimeWheels(alarmForm.hour, alarmForm.minute, (h, m) =>
      setAlarmForm((f) => (f ? { ...f, hour: h, minute: m } : f))
    );
  };

  // ---------- location areas ----------

  const persistAreas = async (next: AlarmArea[], resetIds: string[] = []) => {
    // Task-only places are made from the Tasks tab and may be newer than this list: keep them.
    const fresh = (await loadAreas()).filter((a) => a.taskOnly && !next.some((n) => n.id === a.id));
    if (fresh.length) next = [...next, ...fresh];
    setAreas(next);
    await saveAreas(next);
    const r = await syncGeofences(next, { resetIds });
    if (r === 'no-permission' && next.some((a) => a.enabled)) {
      Alert.alert(
        'חסרות הרשאות',
        'האזור נשמר, אבל כדי שהשעון יעבוד צריך לאשר הרשאות מיקום והתראות.',
        [
          { text: 'אחר כך', style: 'cancel' },
          { text: 'להגדרות', onPress: () => setSetupVisible(true) },
        ]
      );
    } else if (r === 'error') {
      Alert.alert('שגיאה', 'לא הצלחתי להפעיל את מעקב האזורים. בדוק שה-GPS דלוק ושההרשאות מאושרות.');
    }
  };

  const openMapForNew = async () => {
    setMapInitial(null);
    pendingFormRef.current = null;
    try {
      const last = await Location.getLastKnownPositionAsync();
      setMapFallback(last ? { lat: last.coords.latitude, lon: last.coords.longitude } : null);
    } catch {
      setMapFallback(null);
    }
    setMapVisible(true);
  };

  const startAddArea = async () => {
    const ok = await allAlarmPermissionsOk();
    if (!ok) {
      Alert.alert(
        'כדאי להשלים הרשאות',
        'כדי שהשעון יצלצל גם כשהאפליקציה סגורה, צריך לאשר כמה הרשאות. אפשר לעשות את זה גם אחרי שמוסיפים אזור.',
        [
          { text: 'להגדרות', onPress: () => setSetupVisible(true) },
          { text: 'המשך למפה', onPress: openMapForNew },
        ]
      );
      return;
    }
    openMapForNew();
  };

  const onMapSaved = (sel: MapSelection) => {
    setMapVisible(false);
    const pending = pendingFormRef.current;
    if (pending) {
      setAreaForm({ ...pending, sel, moved: true });
      pendingFormRef.current = null;
    } else {
      setAreaForm({ id: null, sel, label: '', mode: 'every', note: '', precise: false, moved: true });
    }
  };

  const onMapClosed = () => {
    setMapVisible(false);
    if (pendingFormRef.current) {
      setAreaForm(pendingFormRef.current);
      pendingFormRef.current = null;
    }
  };

  const editArea = (a: AlarmArea) => {
    setAreaForm({
      id: a.id,
      sel: { lat: a.latitude, lon: a.longitude, radius: a.radiusMeters },
      label: a.label,
      mode: a.mode,
      note: a.note ?? '',
      precise: !!a.precise,
      moved: false,
    });
  };

  const changeAreaLocation = () => {
    if (!areaForm) return;
    pendingFormRef.current = areaForm;
    setMapInitial(areaForm.sel);
    setAreaForm(null);
    setMapVisible(true);
  };

  const saveAreaForm = async () => {
    if (!areaForm) return;
    const label = areaForm.label.trim();
    if (!label) {
      Alert.alert('חסר שם', 'תן שם לאזור, למשל "בית" או "עבודה".');
      return;
    }
    const base = {
      label,
      latitude: areaForm.sel.lat,
      longitude: areaForm.sel.lon,
      radiusMeters: Math.max(MIN_RADIUS_M, areaForm.sel.radius),
      mode: areaForm.mode,
      note: areaForm.note.trim() || undefined,
      precise: areaForm.precise || undefined,
    };
    let next: AlarmArea[];
    let resetIds: string[] = [];
    if (areaForm.id) {
      next = areas.map((a) => (a.id === areaForm.id ? { ...a, ...base, enabled: true } : a));
      if (areaForm.moved) resetIds = [areaForm.id];
    } else {
      const id = newId();
      next = [{ id, enabled: true, ...base }, ...areas];
      resetIds = [id];
    }
    setAreaForm(null);
    await persistAreas(next, resetIds);
  };

  const toggleArea = async (a: AlarmArea) => {
    const next = areas.map((x) => (x.id === a.id ? { ...x, enabled: !x.enabled } : x));
    // Turning an area back on resets it, so it rings on the next real entry.
    await persistAreas(next, !a.enabled ? [a.id] : []);
  };

  const deleteArea = (a: AlarmArea) => {
    confirm('מחיקת אזור', `למחוק את האזור "${a.label}"?`, 'מחק', async () => {
      setAreaForm(null);
      await persistAreas(areas.filter((x) => x.id !== a.id), [a.id]);
    });
  };

  // ---------- backup ----------

  const doExport = async () => {
    try {
      await exportBackup(await gatherBackup());
    } catch {
      Alert.alert('הגיבוי נכשל', 'לא הצלחתי ליצור את קובץ הגיבוי.');
    }
  };

  // ---------- automatic backup ----------
  const [autoBackup, setAutoBackup] = useState<AutoBackupConfig>({ folderUri: null });
  useEffect(() => {
    loadAutoBackup().then(setAutoBackup);
  }, []);
  const chooseBackupFolder = async () => {
    const cfg = await chooseAutoBackupFolder();
    if (!cfg) return;
    const done = await runAutoBackup(gatherBackup, true);
    setAutoBackup(done);
    if (done.lastError) Alert.alert('גיבוי אוטומטי', done.lastError);
    else Alert.alert('גיבוי אוטומטי פעיל ✓', `נוצר גיבוי ראשון בתיקייה "${done.folderName}". מעכשיו יישמר גיבוי פעם ביום (7 האחרונים נשמרים).`);
  };
  const backupNow = async () => {
    const done = await runAutoBackup(gatherBackup, true);
    setAutoBackup(done);
    Alert.alert('גיבוי', done.lastError ?? 'הגיבוי נשמר ✓');
  };
  const stopAutoBackup = () =>
    confirm('גיבוי אוטומטי', 'לכבות את הגיבוי האוטומטי? הקבצים שכבר נשמרו נשארים בתיקייה.', 'כבה', async () => {
      await disableAutoBackup();
      setAutoBackup({ folderUri: null });
    });
  // ---------- Google Drive backup ----------
  const [driveBackup, setDriveBackup] = useState<DriveBackupConfig>({ enabled: false });
  useEffect(() => {
    loadDriveBackup().then(setDriveBackup);
  }, []);
  const drivePayload = async () => buildPayload(await gatherBackup());
  const connectGoogleDrive = async () => {
    try {
      await connectDrive();
    } catch (e: any) {
      Alert.alert('גוגל דרייב', e?.message ?? 'ההתחברות נכשלה.');
      return;
    }
    const done = await runDriveBackup(drivePayload, true);
    setDriveBackup(done);
    if (done.lastError) Alert.alert('גוגל דרייב', done.lastError);
    else {
      Alert.alert(
        'גיבוי לגוגל דרייב פעיל ✓',
        'נוצר גיבוי ראשון בתיקייה "גיבוי יומן ושולחן עבודה" בדרייב שלך. מעכשיו יישמר גיבוי פעם ביום.\n\nגם קבצי המסמכים עולים עכשיו לדרייב (בפעם הראשונה זה יכול לקחת זמן). אפשר לראות את ההתקדמות בהגדרות.'
      );
      syncFilesNow(false);
    }
  };
  const [driveFilesProgress, setDriveFilesProgress] = useState<{ done: number; total: number } | null>(null);
  const syncFilesNow = async (report: boolean) => {
    setDriveFilesProgress({ done: 0, total: 0 });
    const done = await syncDocFiles(true, setDriveFilesProgress).catch(() => null);
    setDriveFilesProgress(null);
    if (!done) return;
    setDriveBackup(done);
    if (report && done.filesError) Alert.alert('גיבוי קבצי המסמכים', done.filesError);
  };
  const driveBackupNow = async () => {
    const done = await runDriveBackup(drivePayload, true);
    setDriveBackup(done);
    Alert.alert('גוגל דרייב', done.lastError ?? 'הגיבוי נשמר בדרייב ✓' + (done.files !== false ? '\nקבצי המסמכים מתעדכנים עכשיו ברקע.' : ''));
    if (!done.lastError) syncFilesNow(true);
  };
  const setDriveOption = async (patch: { files?: boolean; wifiOnly?: boolean }) => {
    const next = { ...(await loadDriveBackup()), ...patch, filesError: undefined };
    await saveDriveBackup(next);
    setDriveBackup(next);
    if (patch.files || patch.wifiOnly === false) syncFilesNow(false);
  };
  const disconnectGoogleDrive = () =>
    confirm('גוגל דרייב', 'להפסיק לגבות לגוגל דרייב? הגיבויים שכבר נשמרו נשארים בדרייב.', 'הפסק', async () => {
      await disconnectDrive();
      await resetDocFilesIndex();
      setDriveBackup({ enabled: false });
    });
  const restoreFromDrive = async (id: string) => {
    try {
      const data = parseBackup(await downloadDriveBackup(id));
      if (data) restoreData(data);
    } catch (e: any) {
      Alert.alert('שחזור', e?.message ?? 'ההורדה מגוגל דרייב נכשלה.');
    }
  };

  const restoreFromAuto = async (uri: string) => {
    const data = await readAutoBackup(uri);
    if (data) restoreData(data);
  };

  const doImport = async () => {
    const data = await pickBackup();
    if (data) restoreData(data);
  };

  /** Replaces everything in the app with the backup. The way it was is kept first (1.68.0). */
  const applyBackup = async (data: BackupData, goingBack = false) => {
    const groups = data.groups.length ? data.groups : migrateCategories(data.categories);
    const kept = await gatherBackup()
      .then(keepBeforeRestore)
      .then(() => true)
      .catch(() => false);
    allowOverwrite();
    await cancelAllButTrips().catch(() => {});
    for (const id of scheduledRingIds()) cancelRing(id);
    const restoredNotes: StickyNote[] = [];
    for (const n of data.notes) {
      let ok = false;
      if (n.scheduleEnabled && !n.done) {
        ok = await scheduleNoteReminder(n.id, n.title, n.body, reminderFromNote(n), null, true);
      }
      restoredNotes.push({ ...n, notificationId: null, scheduleEnabled: ok });
    }
    for (const a of data.alarms) await scheduleAlarmClock(a);
    await persistAlarms(data.alarms);
    setNotes(restoredNotes);
    if (data.deletedNotes) setDeletedNotes(data.deletedNotes);
    await saveGroups(groups);
    await saveTasks(data.tasks);
    await restoreTaskReminders(data.tasks);
    await saveDocFolders(data.docFolders);
    if (data.docMeta) await saveDocMeta(data.docMeta);
    if (data.personalHidden) await savePersonalHidden(data.personalHidden);
    if (data.docFamily) await saveDocFamily(data.docFamily);
    await saveSounds(data.sounds);
    if (data.themeMode) setThemeMode(data.themeMode as ThemeMode);
    if (data.accent) setAccent(data.accent);
    if (data.bg) setBg(data.bg);
    if (data.journals) await saveJournals(data.journals);
    if (data.taskLists) await saveTaskLists(data.taskLists);
    if (data.taskTemplates) await saveTaskTemplates(data.taskTemplates);
    if (data.exercises) await saveExercises(data.exercises);
    if (data.workoutLog) await saveWorkoutLog(data.workoutLog);
    if (data.restPresets) await saveRestPresets(data.restPresets);
    if (data.restSettings) await saveRestSettings({ ...(await loadRestSettings()), ...data.restSettings });
    if (data.timers) {
      const cur = await loadTimers();
      await saveTimers({ ...cur, favorites: data.timers.favorites ?? cur.favorites, history: data.timers.history ?? cur.history, settings: { ...cur.settings, ...(data.timers.settings ?? {}) } });
    }
    if (data.nutrition) await saveNutrition(data.nutrition);
    if (data.steps) stepsRestore(data.steps);
    if (data.walks) walksRestore(data.walks);
    if (data.stepsSettings) await saveStepsSettings({ ...(await loadStepsSettings()), ...data.stepsSettings });
    if (data.workoutPlans) await savePlans(data.workoutPlans);
    if (data.coachSets) await saveCoachSets(data.coachSets);
    if (data.coachPrefs) await saveCoachPrefs({ ...(await loadCoachPrefs()), ...data.coachPrefs });
    if (data.coachPosing) await savePosing({ ...(await loadPosing()), ...data.coachPosing });
    if (data.coachRehab) await saveRehab({ ...(await loadRehab()), ...data.coachRehab });
    if (data.transit) await restoreTransit(data.transit).catch(() => {});
    await persistAreas(data.areas, data.areas.map((a) => a.id));
    if (data.activePlan) await saveActivePlanId(data.activePlan);
    if (data.docOrder) await saveDocOrder(data.docOrder);
    if (data.cleanRules) await saveCleanRules(data.cleanRules);
    if (data.mailRules) await saveMailRules(data.mailRules);
    if (data.cleanProtected) await saveProtected(data.cleanProtected);
    if (data.morning) await saveMorning(data.morning);
    refreshMorning();
    setDataVersion((v) => v + 1);
    setSetupVisible(false);
    Alert.alert(
      goingBack ? 'חזרנו למה שהיה ✓' : 'השחזור הושלם ✓',
      goingBack ? 'המידע שהיה לפני השחזור חזר, כולל התזכורות.' : 'כל המידע שוחזר מהגיבוי, וגם התזכורות של המשימות הופעלו מחדש.',
      kept && !goingBack ? [{ text: '↩ חזור למה שהיה', style: 'destructive', onPress: undoRestore }, { text: 'אישור' }] : [{ text: 'אישור' }]
    );
  };

  const undoRestore = async () => {
    const data = await readBeforeRestore();
    if (data) await applyBackup(data, true);
  };

  const restoreData = (data: BackupData) => {
    const groups = data.groups.length ? data.groups : migrateCategories(data.categories);
    confirm(
      'שחזור מגיבוי',
      `הגיבוי כולל ${data.notes.length} פתקים, ${data.tasks.length} משימות, ${groups.length} קבוצות שרירים, ${data.alarms.length} שעונים מעוררים ו-${data.areas.length} אזורים.\nהשחזור יחליף את כל המידע הנוכחי באפליקציה. אפשר יהיה לחזור למה שיש עכשיו.`,
      'שחזר',
      () => applyBackup(data)
    );
  };

  // ---------- render ----------

  return (
    <SafeAreaView style={styles.safe}>
      <StatusBar style={dark ? 'light' : 'dark'} />
      <View style={styles.appHeader}>
        <View>
          <Text style={styles.appEyebrow}>{todayLabel()}</Text>
          <Text style={styles.appTitle}>יומן ושולחן עבודה</Text>
        </View>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <TouchableOpacity
            onPress={() => setSearchVisible(true)}
            hitSlop={10}
            style={styles.gearBtn}
            accessibilityLabel="חיפוש"
          >
            <Feather name="search" size={20} color={c.text} />
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => setSetupVisible(true)}
            hitSlop={10}
            style={styles.gearBtn}
            accessibilityLabel="הגדרות"
          >
            <Feather name="settings" size={20} color={c.text} />
            {!permissionsOk ? <View style={styles.gearDot} /> : null}
          </TouchableOpacity>
        </View>
      </View>
      <WhenOpen open={searchVisible} close={() => setSearchVisible(false)}>
      <SearchScreen
        visible={searchVisible}
        notes={notes}
        onClose={() => setSearchVisible(false)}
        targets={{
          onTask: (t) => {
            setSearchVisible(false);
            setActiveTab('tasks');
            setOpenTaskId(t.id);
          },
          onNote: (n) => {
            setSearchVisible(false);
            setActiveTab('notes');
            openNote(n);
          },
          onDoc: (d) => openDoc({ uri: d.uri, name: d.name, mime: d.mime }),
          onAlarm: (a) => {
            setSearchVisible(false);
            setActiveTab('alarms');
            setAlarmForm(a);
            setAlarmFormIsNew(false);
          },
          onArea: () => {
            setSearchVisible(false);
            setActiveTab('alarms');
          },
        }}
      />
      </WhenOpen>

      <TabBar active={activeTab} onSelect={setActiveTab} tasksBadge={tasksBadge} />

      {/* A tab is built on its first visit and then stays ready in the background (hidden), so switching back is instant. */}
      {visited.has('tasks') ? (
        <Pane name="tasks" active={activeTab === 'tasks'}>
          <TasksTab
            dataVersion={dataVersion}
            onCountChange={setTasksBadge}
            onConvertToNote={taskToNote}
            openTaskId={openTaskId}
            onOpenedTask={onOpenedTask}
            active={activeTab === 'tasks'}
          />
        </Pane>
      ) : null}
      {visited.has('workouts') ? (
        <Pane name="workouts" active={activeTab === 'workouts'}>
          <WorkoutsTab
            dataVersion={dataVersion}
            shared={shared}
            onSharedUsed={onSharedUsed}
            active={activeTab === 'workouts'}
          />
        </Pane>
      ) : null}
      {visited.has('docs') ? (
        <Pane name="docs" active={activeTab === 'docs'}>
          <ToolsTab
            dataVersion={dataVersion}
            notes={docNotes}
            incoming={incomingFiles}
            onIncomingDone={onIncomingDone}
            onAttachToNote={onAttachToNote}
            active={activeTab === 'docs'}
            shortcut={docShortcut}
            outside={transitActions}
          />
        </Pane>
      ) : null}

      {visited.has('notes') ? (
      <Pane name="notes" active={activeTab === 'notes'}>
      <DragGrid
        items={sortedNotes}
        group={(n) => (n.done ? 'done' : n.pinned ? 'pinned' : 'open')}
        onMove={moveNote}
        style={styles.desk}
        contentStyle={styles.deskContent}
        gridStyle={styles.notesGrid}
        cellStyle={styles.noteCell}
        header={
          <View>
            <View style={styles.topActionBar}>
              <Text style={styles.sectionTitle}>שולחן עבודה</Text>
              <TouchableOpacity style={styles.stickNoteBtn} onPress={openCreateNote}>
                <Feather name="plus" size={18} color={c.onAccent} />
                <Text style={styles.stickNoteBtnText}>פתק חדש</Text>
              </TouchableOpacity>
            </View>

            {sortedNotes.length === 0 ? (
              <Text style={styles.emptyText}>אין פתקים. לחץ על "פתק חדש" כדי להוסיף.</Text>
            ) : null}
          </View>
        }
        renderItem={(note) => (
          <TouchableOpacity
            style={[
              styles.yellowNote,
              { width: '100%', flexGrow: 1 },
              noteBg(note.color, c) ? { backgroundColor: noteBg(note.color, c) } : null,
              note.done && styles.noteDone,
            ]}
            onPress={() => openNote(note)}
            activeOpacity={0.8}
          >
            <View style={styles.noteTop}>
              <Text style={[styles.noteTitle, note.done && styles.strike]} numberOfLines={1}>
                {note.pinned && !note.done ? '📌 ' : ''}
                {note.title}
              </Text>
              <TouchableOpacity
                onPress={() => toggleDone(note)}
                hitSlop={10}
                style={[styles.checkbox, note.done && styles.checkboxOn]}
              >
                {note.done ? <Feather name="check" size={16} color="#FFFFFF" /> : null}
              </TouchableOpacity>
            </View>
            {note.locked ? (
              <Text style={[styles.noteBody, styles.mutedText]}>🔒 פתק נעול</Text>
            ) : note.html ? (
              <RichText html={note.html} style={[styles.noteBody, note.done ? styles.mutedText : {}]} numberOfLines={6} />
            ) : (
              <Text style={[styles.noteBody, note.done && styles.mutedText]} numberOfLines={4}>
                {note.body}
              </Text>
            )}
            {reminderTag(note) ? <Text style={styles.scheduleTag}>{reminderTag(note)}</Text> : null}
            <DocChips
              docs={note.locked ? undefined : note.docs}
              onRemove={(d) =>
                setNotes((prev) =>
                  prev.map((n) => (n.id === note.id ? { ...n, docs: (n.docs ?? []).filter((x) => x.uri !== d.uri) } : n))
                )
              }
            />
            <Text style={styles.noteDate}>
              {note.done ? 'בוצע · ' : ''}
              {formatHebrewDate(note.updatedAt)}
            </Text>
          </TouchableOpacity>
        )}
        footer={
          deletedNotes.length ? (
            <TouchableOpacity onPress={() => setNoteBinOpen(true)} style={{ paddingVertical: 14, alignItems: 'center' }}>
              <Text style={styles.mutedText}>🗑 פתקים שנמחקו ({deletedNotes.length})</Text>
            </TouchableOpacity>
          ) : null
        }
      />
      {noteUndo ? (
        <View style={styles.snackbar}>
          <Text style={styles.snackbarText}>🗑️ הפתק נמחק</Text>
          <TouchableOpacity onPress={undoNoteDelete} hitSlop={10}>
            <Text style={styles.snackbarUndo}>בטל</Text>
          </TouchableOpacity>
        </View>
      ) : null}
      </Pane>
      ) : null}

      {visited.has('alarms') ? (
      <Pane name="alarms" active={activeTab === 'alarms'}>
      <ScrollView style={styles.desk} contentContainerStyle={styles.deskContent} keyboardShouldPersistTaps="handled">
        {(
          <View>
            <TouchableOpacity style={styles.ringtoneCta} onPress={() => setRingtonesVisible(true)}>
              <Text style={styles.ringtoneCtaIcon}>🎵</Text>
              <View style={styles.flex1}>
                <Text style={styles.ringtoneCtaTitle}>יצירת צלצול</Text>
                <Text style={styles.ringtoneCtaSub}>חתוך קטע משיר או מהקלטה, לשעונים ולטלפון</Text>
              </View>
              <Text style={styles.ringtoneCtaChev}>‹</Text>
            </TouchableOpacity>
            <AlarmHealthBanner
              active={activeTab === 'alarms'}
              hasAlarms={alarms.some((a) => a.enabled)}
              onFix={() => setWizard('manual')}
            />
            <View style={styles.card}>
              <View style={styles.cardHeaderRow}>
                <Text style={styles.subTitle}>⏰ שעון מעורר</Text>
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <TouchableOpacity style={styles.smallDarkBtn} onPress={() => setAiAlarmOpen(true)}>
                    <Text style={styles.whiteBtnText}>✨ במשפט</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={styles.smallDarkBtn} onPress={openNewAlarm}>
                    <Text style={styles.whiteBtnText}>+ הוסף</Text>
                  </TouchableOpacity>
                </View>
              </View>
              <NextAlarmLine alarms={alarms} />
              <View style={styles.chipsWrapRow}>
                <Text style={[styles.itemSub, { alignSelf: 'center', marginEnd: 8 }]}>😴 נמנום:</Text>
                {[20, 30, 45, 60].map((m) => (
                  <TouchableOpacity key={m} style={[styles.chip, styles.chipSpaced]} onPress={() => startNap(m)}>
                    <Text style={styles.chipText}>{m} דק'</Text>
                  </TouchableOpacity>
                ))}
              </View>
              {alarms.length === 0 ? <Text style={styles.emptyText}>עדיין אין שעונים מעוררים.</Text> : null}
              {(showAllAlarms ? alarms : alarms.slice(0, LIST_PREVIEW)).map((a) => (
                <View key={a.id} style={styles.alarmItem}>
                  <TouchableOpacity
                    style={styles.flex1}
                    onPress={() => {
                      setAlarmForm(a);
                      setAlarmFormIsNew(false);
                    }}
                  >
                    <Text style={[styles.alarmTime, !a.enabled && styles.mutedText]}>{hhmm(a.hour, a.minute)}</Text>
                    <Text style={styles.itemSub}>
                      {a.label ? `${a.label} · ` : ''}
                      {a.days.length === 0 && a.date ? displayYMD(a.date) : daysSummary(a.days)}
                      {a.days.length && a.everyOtherWeek ? ' · כל שבועיים' : ''}
                      {a.snoozeEnabled
                        ? ` · נודניק ${a.snoozeMin} דק' ${a.snoozeCount < 0 ? '(ללא הגבלה)' : `×${a.snoozeCount}`}`
                        : ' · בלי נודניק'}
                      {a.days.length && (a.skipHolidays || a.offDays?.length) ? ' · 📅 ימים בלי צלצול' : ''}
                      {a.challenge === 'math' ? ' · 🧮' : a.challenge === 'shake' ? ' · 📳' : ''}
                      {a.speak ? ' · 🔊' : ''}
                    </Text>
                    <AlarmWhen a={a} />
                  </TouchableOpacity>
                  <Switch
                trackColor={{ false: c.switchOff, true: c.accent }}
                thumbColor="#FFFFFF" value={a.enabled} onValueChange={() => toggleAlarm(a)} />
                </View>
              ))}
              <ExpandToggle count={alarms.length} open={showAllAlarms} onToggle={() => setShowAllAlarms((v) => !v)} />
            </View>

            <View style={styles.card}>
              <Text style={styles.subTitle}>📍 שעון מעורר לפי מיקום</Text>
              <Text style={styles.itemSub}>
                בחר אזור על המפה, והטלפון יצלצל כשתיכנס אליו, גם כשהאפליקציה סגורה.
              </Text>

              {!bgLocationOk ? (
                <TouchableOpacity style={styles.dangerBox} onPress={() => Linking.openSettings()}>
                  <Text style={styles.dangerText}>
                    ⛔ הרשאת המיקום אינה "אפשר כל הזמן", ולכן השעון לפי מיקום לא יעבוד כשהאפליקציה סגורה.
                  </Text>
                  <Text style={styles.dangerSub}>
                    לחץ כאן ← הרשאות ← מיקום ← בחר "אפשר כל הזמן"
                  </Text>
                </TouchableOpacity>
              ) : !permissionsOk ? (
                <TouchableOpacity style={styles.warnBox} onPress={() => setSetupVisible(true)}>
                  <Text style={styles.warnText}>
                    ⚠️ חסרות הרשאות, והשעון עלול לא לצלצל ברקע. לחץ כאן להשלמה.
                  </Text>
                </TouchableOpacity>
              ) : null}

              <TouchableOpacity style={[styles.darkBtn, styles.bigBtn]} onPress={startAddArea}>
                <Text style={styles.whiteBtnTextBig}>🗺️ הוסף אזור במפה</Text>
              </TouchableOpacity>

              {clockAreas.length === 0 ? (
                <Text style={styles.emptyText}>עדיין לא הוגדרו אזורים.</Text>
              ) : null}

              <TouchableOpacity style={[styles.grayBtn, styles.geoLogBtn]} onPress={openGeoLog}>
                <Text style={styles.grayBtnText}>📋 יומן מיקום</Text>
              </TouchableOpacity>

              {(showAllAreas ? clockAreas : clockAreas.slice(-LIST_PREVIEW)).map((a) => (
                <View key={a.id} style={styles.areaItem}>
                  <TouchableOpacity style={styles.flex1} onPress={() => editArea(a)}>
                    <Text style={[styles.itemTitle, !a.enabled && styles.mutedText]}>{a.label}</Text>
                    <Text style={styles.itemSub}>
                      {a.mode === 'once' ? 'חד-פעמי' : 'בכל כניסה'} · רדיוס {formatRadius(a.radiusMeters)}
                      {a.precise ? ' · 🎯 מדויק' : ''}
                      {a.mode === 'once' && !a.enabled ? ' · צלצל וכבה' : ''}
                    </Text>
                    {a.note ? (
                      <Text style={styles.areaNote} numberOfLines={1}>
                        📝 {a.note}
                      </Text>
                    ) : null}
                  </TouchableOpacity>
                  <Switch
                trackColor={{ false: c.switchOff, true: c.accent }}
                thumbColor="#FFFFFF" value={a.enabled} onValueChange={() => toggleArea(a)} />
                </View>
              ))}
              <ExpandToggle count={clockAreas.length} open={showAllAreas} onToggle={() => setShowAllAreas((v) => !v)} />
            </View>

            <TimerCard key={`timers-${dataVersion}`} active={activeTab === 'alarms'} command={timerCmd} />

            <StopwatchCard key={`sw-${dataVersion}`} />
          </View>
        )}
      </ScrollView>
      </Pane>
      ) : null}

      <WhenOpen open={aiAlarmOpen} close={() => setAiAlarmOpen(false)}>
        <AiAskPopup
          visible={aiAlarmOpen}
          title="✨ שעון מעורר במשפט"
          placeholder='למשל: "תעיר אותי בימי ראשון ורביעי ב-6:30"'
          hint="אחרי ההבנה ייפתח חלון השעון עם הכול ממולא – בודקים ולוחצים שמור."
          onClose={() => setAiAlarmOpen(false)}
          run={runAiAlarm}
        />
      </WhenOpen>

      {/* ---------- note screens (full screen) ---------- */}
      <WhenOpen open={createVisible} close={() => setCreateVisible(false)}>
      <NoteScreen
        visible={createVisible}
        isNew
        editorKey={`new-${editorKey}`}
        title={newTitle}
        autoTitle={newBody.trim() ? noteTitle(newBody) : ''}
        onTitle={setNewTitle}
        initialHtml=""
        onHtml={(h) => {
          setNewHtml(h);
          setNewBody(htmlToPlain(h));
        }}
        color={newColor}
        onColor={setNewColor}
        reminder={newReminder}
        onReminder={setNewReminder}
        onSave={createNote}
        onClose={closeCreate}
        onDelete={() =>
          confirm('מחיקת פתק', 'למחוק את הפתק? הוא לא יישמר.', 'מחק', () => setCreateVisible(false))
        }
      />
      </WhenOpen>

      <WhenOpen open={!!selectedNote} close={() => setSelectedNote(null)}>
      <NoteScreen
        visible={!!selectedNote}
        isNew={false}
        editorKey={`edit-${editorKey}`}
        title={editTitle}
        autoTitle={editBody.trim() && !selectedNote?.locked ? noteTitle(editBody) : ''}
        onTitle={setEditTitle}
        initialHtml={editHtml}
        onHtml={(h) => {
          setEditHtml(h);
          setEditBody(htmlToPlain(h));
        }}
        color={editColor}
        onColor={setEditColor}
        reminder={editReminder}
        onReminder={setEditReminder}
        onSave={saveNote}
        onClose={closeEdit}
        onShare={() => selectedNote && shareNote(selectedNote)}
        onDelete={() => selectedNote && deleteNote(selectedNote)}
        extra={
          selectedNote ? (
            <>
              <DocChips
                docs={selectedNote.locked ? undefined : notes.find((n) => n.id === selectedNote.id)?.docs}
                onRemove={(d) =>
                  setNotes((prev) =>
                    prev.map((n) => (n.id === selectedNote.id ? { ...n, docs: (n.docs ?? []).filter((x) => x.uri !== d.uri) } : n))
                  )
                }
              />
              <TouchableOpacity
                style={styles.doneBtn}
                onPress={async () => {
                  const id = selectedNote.id;
                  const r = await scanAndSave(noteSaver);
                  const d = r ? { uri: r.uri, name: r.name, mime: r.mime } : null;
                  if (d)
                    setNotes((prev) =>
                      prev.map((n) => (n.id === id ? { ...n, docs: [...(n.docs ?? []).filter((x) => x.uri !== d.uri), d] } : n))
                    );
                }}
              >
                <Text style={styles.doneBtnText}>📄 סרוק מסמך וצרף לפתק</Text>
              </TouchableOpacity>
              {!selectedNote.done ? (
                <TouchableOpacity style={styles.doneBtn} onPress={() => togglePin(selectedNote)}>
                  <Text style={styles.doneBtnText}>{selectedNote.pinned ? '📌 בטל הצמדה' : '📌 הצמד לראש הרשימה'}</Text>
                </TouchableOpacity>
              ) : null}
              <TouchableOpacity
                style={styles.doneBtn}
                onPress={async () => {
                  const n = selectedNote;
                  if (n.locked) {
                    if (!(await ensureUnlocked('ביטול נעילת פתק'))) return;
                  } else if (!(await canLock())) return;
                  const next = { ...n, locked: !n.locked };
                  setNotes((prev) => prev.map((x) => (x.id === n.id ? { ...x, locked: next.locked, ...(x.autoTitle ? titleFields('', x.body, next.locked) : {}) } : x)));
                  setSelectedNote(next);
                }}
              >
                <Text style={styles.doneBtnText}>{selectedNote.locked ? '🔓 בטל נעילה' : '🔒 נעל פתק (טביעת אצבע)'}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.doneBtn, selectedNote.done && styles.doneBtnOn]}
                onPress={() => {
                  toggleDone(selectedNote);
                  setSelectedNote(null);
                }}
              >
                <Text style={styles.doneBtnText}>{selectedNote.done ? '↩ החזר למטלות פתוחות' : '✓ סמן כבוצע'}</Text>
              </TouchableOpacity>
              <View style={styles.actionRow}>
                <TouchableOpacity style={styles.blueBtnFlex} onPress={() => noteToTask(selectedNote)}>
                  <Text style={styles.softBtnText}>✅ הפוך למשימה</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.redBtn} onPress={() => deleteNote(selectedNote)}>
                  <Text style={styles.dangerBtnText}>🗑️ מחק</Text>
                </TouchableOpacity>
              </View>
            </>
          ) : null
        }
      />
      </WhenOpen>

      {noteSaver.element}

      {/* ---------- popup: notes recycle bin (1.30.0) ---------- */}
      <WhenOpen open={noteBinOpen} close={() => setNoteBinOpen(false)}>
      <PopupShell
        visible={noteBinOpen}
        title="🗑 פתקים שנמחקו"
        onClose={() => setNoteBinOpen(false)}
        yellow={false}
        footer={
          deletedNotes.length ? (
            <TouchableOpacity style={styles.redBtn} onPress={emptyNoteBin}>
              <Text style={styles.dangerBtnText}>רוקן סל</Text>
            </TouchableOpacity>
          ) : null
        }
      >
        <Text style={[styles.mutedText, { textAlign: 'right', marginBottom: 10 }]}>
          פתק נשאר כאן {NOTE_BIN_DAYS} יום ואז נמחק לבד.
        </Text>
        {deletedNotes.length === 0 ? <Text style={styles.emptyText}>הסל ריק.</Text> : null}
        {deletedNotes.map((n) => {
          const left = Math.max(0, NOTE_BIN_DAYS - Math.floor((Date.now() - (n.deletedAt ?? 0)) / 86400000));
          return (
            <View key={n.id} style={[styles.card, { marginBottom: 10 }]}>
              <Text style={styles.noteTitle} numberOfLines={1}>
                {n.locked ? '🔒 ' : ''}
                {n.title}
              </Text>
              {!n.locked && n.body ? (
                <Text style={[styles.noteBody, styles.mutedText]} numberOfLines={2}>
                  {n.body}
                </Text>
              ) : null}
              <Text style={[styles.noteDate, { marginTop: 4 }]}>
                {left <= 1 ? 'נמחק לתמיד מחר' : `נמחק לתמיד בעוד ${left} ימים`}
              </Text>
              <View style={[styles.actionRow, { marginTop: 8 }]}>
                <TouchableOpacity style={styles.blueBtnFlex} onPress={() => restoreNote(n)}>
                  <Text style={styles.softBtnText}>↩ שחזר</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.redBtn} onPress={() => deleteNoteForever(n)}>
                  <Text style={styles.dangerBtnText}>מחק לתמיד</Text>
                </TouchableOpacity>
              </View>
            </View>
          );
        })}
      </PopupShell>
      </WhenOpen>

      {/* ---------- popup: area details ---------- */}
      <WhenOpen open={!!areaForm} close={() => setAreaForm(null)}>
      <PopupShell
        visible={!!areaForm}
        title={areaForm?.id ? 'עריכת אזור' : 'אזור חדש'}
        onClose={() => setAreaForm(null)}
        yellow={false}
      >
        {areaForm ? (
          <>
            <Text style={styles.label}>שם האזור *</Text>
            <TextInput placeholderTextColor={c.muted}
              style={styles.input}
              placeholder='למשל "בית", "עבודה", "סופר"'
              value={areaForm.label}
              onChangeText={(t) => setAreaForm({ ...areaForm, label: t })}
            />
            <Text style={styles.label}>מתי לצלצל?</Text>
            <View style={styles.row}>
              {(
                [
                  ['every', 'בכל כניסה'],
                  ['once', 'פעם אחת'],
                ] as [AreaMode, string][]
              ).map(([m, label]) => (
                <TouchableOpacity
                  key={m}
                  style={[styles.segment, areaForm.mode === m && styles.segmentOn]}
                  onPress={() => setAreaForm({ ...areaForm, mode: m })}
                >
                  <Text style={[styles.segmentText, areaForm.mode === m && styles.segmentTextOn]}>{label}</Text>
                </TouchableOpacity>
              ))}
            </View>
            <Text style={styles.hintText}>
              {areaForm.mode === 'every'
                ? 'יצלצל בכל כניסה לאזור (לכל היותר פעם ב-8 דקות).'
                : 'יצלצל בכניסה הבאה, ואז האזור ייכבה. אפשר להדליק אותו שוב במתג.'}
            </Text>
            <View style={styles.preciseRow}>
              <View style={styles.flex1}>
                <Text style={styles.preciseTitle}>🎯 מצב מדויק</Text>
                <Text style={styles.hintText}>
                  {areaForm.precise
                    ? 'יצלצל כמעט מיד בכניסה. כשתתקרב (כ-4 ק"מ) יופעל מעקב צמוד עם ההתראה "📍 מעקב אזורים פעיל", והוא נכבה כשתגיע.'
                    : 'כבוי: חוסך סוללה, אבל הצלצול יכול להתעכב כמה דקות.'}
                </Text>
              </View>
              <Switch value={areaForm.precise} onValueChange={(v) => setAreaForm({ ...areaForm, precise: v })} />
            </View>
            <Text style={styles.label}>הערה (לא חובה)</Text>
            <TextInput placeholderTextColor={c.muted}
              style={styles.input}
              placeholder='למשל "לקנות לחם"'
              value={areaForm.note}
              onChangeText={(t) => setAreaForm({ ...areaForm, note: t })}
            />
            <View style={styles.areaSummary}>
              <Text style={styles.itemSub}>
                רדיוס {formatRadius(areaForm.sel.radius)} · {areaForm.sel.lat.toFixed(4)}, {areaForm.sel.lon.toFixed(4)}
              </Text>
              <TouchableOpacity onPress={changeAreaLocation}>
                <Text style={styles.linkText}>🗺️ שנה מיקום במפה</Text>
              </TouchableOpacity>
            </View>
            <View style={styles.actionRow}>
              <TouchableOpacity style={styles.greenBtn} onPress={saveAreaForm}>
                <Text style={styles.whiteBtnText}>שמור אזור</Text>
              </TouchableOpacity>
              {areaForm.id ? (
                <TouchableOpacity
                  style={styles.redBtn}
                  onPress={() => {
                    const a = areas.find((x) => x.id === areaForm.id);
                    if (a) deleteArea(a);
                  }}
                >
                  <Text style={styles.dangerBtnText}>מחק</Text>
                </TouchableOpacity>
              ) : null}
            </View>
          </>
        ) : null}
      </PopupShell>
      </WhenOpen>

      {/* ---------- popup: alarm clock ---------- */}
      <WhenOpen open={!!alarmForm} close={() => setAlarmForm(null)}>
      <PopupShell
        visible={!!alarmForm}
        title={alarmFormIsNew ? 'שעון מעורר חדש' : 'עריכת שעון מעורר'}
        onClose={() => setAlarmForm(null)}
        yellow={false}
      >
        {alarmForm ? (
          <>
            <TouchableOpacity style={styles.bigTimeBtn} onPress={pickAlarmTime}>
              <Text style={styles.bigTimeText}>{hhmm(alarmForm.hour, alarmForm.minute)}</Text>
              <Text style={styles.itemSub}>לחץ לשינוי השעה</Text>
            </TouchableOpacity>

            <Text style={styles.label}>ימים (בלי בחירה = פעם אחת)</Text>
            <View style={styles.daysRow}>
              {DAY_LETTERS.map((letter, d) => {
                const on = alarmForm.days.includes(d);
                return (
                  <TouchableOpacity
                    key={d}
                    style={[styles.dayChip, on && styles.dayChipOn]}
                    onPress={() =>
                      setAlarmForm({
                        ...alarmForm,
                        days: on ? alarmForm.days.filter((x) => x !== d) : [...alarmForm.days, d].sort(),
                      })
                    }
                  >
                    <Text style={[styles.dayChipText, on && styles.dayChipTextOn]}>{letter}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>
            <View style={styles.chipsWrapRow}>
              {(
                [
                  ['כל יום', [0, 1, 2, 3, 4, 5, 6]],
                  ['ימי חול', [0, 1, 2, 3, 4]],
                  ['סוף שבוע', [5, 6]],
                  ['פעם אחת', []],
                ] as [string, number[]][]
              ).map(([name, days]) => {
                const on = alarmForm.days.join() === days.join();
                return (
                  <TouchableOpacity
                    key={name}
                    style={[styles.chip, styles.chipSpaced, on && styles.chipActive]}
                    onPress={() => setAlarmForm({ ...alarmForm, days })}
                  >
                    <Text style={[styles.chipText, on && styles.chipTextActive]}>{name}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            {alarmForm.days.length === 0 ? (
              <>
                <View style={styles.chipsWrapRow}>
                  <TouchableOpacity
                    style={[styles.chip, styles.chipSpaced, !!alarmForm.date && styles.chipActive]}
                    onPress={() => pickDate(alarmForm.date, (d) => setAlarmForm((f) => (f ? { ...f, date: d } : f)))}
                  >
                    <Text style={[styles.chipText, !!alarmForm.date && styles.chipTextActive]}>
                      📅 {alarmForm.date ? displayYMD(alarmForm.date) : 'בחר תאריך'}
                    </Text>
                  </TouchableOpacity>
                  {alarmForm.date ? (
                    <TouchableOpacity
                      style={[styles.chip, styles.chipSpaced]}
                      onPress={() => setAlarmForm({ ...alarmForm, date: undefined })}
                    >
                      <Text style={styles.chipText}>✕ בלי תאריך</Text>
                    </TouchableOpacity>
                  ) : null}
                </View>
                <Text style={styles.hintText}>
                  {alarmForm.date ? 'השעון יצלצל פעם אחת בתאריך הזה.' : 'בלי תאריך: השעון יצלצל בפעם הקרובה שהשעה מגיעה.'}
                </Text>
              </>
            ) : (
              <>
                <View style={styles.switchRowPlain}>
                  <Text style={styles.label}>כל שבועיים</Text>
                  <Switch
                    trackColor={{ false: c.switchOff, true: c.accent }}
                    thumbColor="#FFFFFF"
                    value={!!alarmForm.everyOtherWeek}
                    onValueChange={(v) =>
                      setAlarmForm({ ...alarmForm, everyOtherWeek: v, weekAnchor: v ? alarmForm.weekAnchor ?? weekSunday(Date.now()) : undefined })
                    }
                  />
                </View>
                {alarmForm.everyOtherWeek ? (
                  <View style={styles.chipsWrapRow}>
                    {([0, 1] as const).map((w) => {
                      const anchor = weekSunday(Date.now(), w);
                      const on =
                        alarmForm.weekAnchor !== undefined && (((alarmForm.weekAnchor - anchor) / 7) % 2 + 2) % 2 === 0;
                      return (
                        <TouchableOpacity
                          key={w}
                          style={[styles.chip, styles.chipSpaced, on && styles.chipActive]}
                          onPress={() => setAlarmForm({ ...alarmForm, weekAnchor: anchor })}
                        >
                          <Text style={[styles.chipText, on && styles.chipTextActive]}>{w === 0 ? 'מהשבוע' : 'משבוע הבא'}</Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                ) : null}

                <TouchableOpacity
                  style={[styles.grayBtn, { marginTop: 8, marginBottom: 8 }]}
                  onPress={() => {
                    // First time: the holidays come already marked (the user can un-mark them).
                    if (!offCalOpen && alarmForm.skipHolidays === undefined) setAlarmForm({ ...alarmForm, skipHolidays: true });
                    setOffCalOpen((v) => !v);
                  }}
                >
                  <Text style={styles.grayBtnText}>
                    📅 ימים בלי צלצול
                    {alarmForm.skipHolidays || alarmForm.offDays?.length
                      ? ` (${[alarmForm.skipHolidays ? 'חגים' : '', alarmForm.offDays?.length ? `${alarmForm.offDays.length} ימים שסימנת` : '']
                          .filter(Boolean)
                          .join(' + ')})`
                      : ''}
                    {offCalOpen ? '  ▲' : '  ▼'}
                  </Text>
                </TouchableOpacity>
                {offCalOpen ? (
                  <OffDaysCalendar alarm={alarmForm} onChange={(p) => setAlarmForm((f) => (f ? { ...f, ...p } : f))} />
                ) : null}
              </>
            )}

            <Text style={styles.label}>שם (לא חובה)</Text>
            <TextInput placeholderTextColor={c.muted}
              style={styles.input}
              placeholder='למשל "עבודה"'
              value={alarmForm.label}
              onChangeText={(t) => setAlarmForm({ ...alarmForm, label: t })}
            />

            <View style={styles.switchRowPlain}>
              <Text style={styles.label}>נודניק</Text>
              <Switch
                trackColor={{ false: c.switchOff, true: c.accent }}
                thumbColor="#FFFFFF"
                value={alarmForm.snoozeEnabled}
                onValueChange={(v) => setAlarmForm({ ...alarmForm, snoozeEnabled: v })}
              />
            </View>
            {alarmForm.snoozeEnabled ? (
              <>
                <Text style={styles.hintText}>כמה זמן כל נודניק:</Text>
                <View style={styles.chipsWrapRow}>
                  {[5, 10, 15, 20].map((m) => (
                    <TouchableOpacity
                      key={m}
                      style={[styles.chip, styles.chipSpaced, alarmForm.snoozeMin === m && styles.chipActive]}
                      onPress={() => setAlarmForm({ ...alarmForm, snoozeMin: m })}
                    >
                      <Text style={[styles.chipText, alarmForm.snoozeMin === m && styles.chipTextActive]}>{m} דק'</Text>
                    </TouchableOpacity>
                  ))}
                </View>
                <Text style={styles.hintText}>כמה פעמים:</Text>
                <View style={styles.chipsWrapRow}>
                  {[1, 2, 3, 5, -1].map((c) => (
                    <TouchableOpacity
                      key={c}
                      style={[styles.chip, styles.chipSpaced, alarmForm.snoozeCount === c && styles.chipActive]}
                      onPress={() => setAlarmForm({ ...alarmForm, snoozeCount: c })}
                    >
                      <Text style={[styles.chipText, alarmForm.snoozeCount === c && styles.chipTextActive]}>
                        {c < 0 ? 'בלי הגבלה' : `${c}`}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
                <Text style={styles.hintText}>
                  {alarmForm.snoozeCount < 0
                    ? 'הנודניק יחזור עד שתלחץ "עצור".'
                    : `אחרי ${alarmForm.snoozeCount} נודניקים השעון מפסיק ולא חוזר.`}
                </Text>
              </>
            ) : null}
            <Text style={styles.label}>איך עוצרים</Text>
            <View style={styles.chipsWrapRow}>
              {(
                [
                  ['none', 'לחיצה על עצור'],
                  ['math', '🧮 תרגיל חשבון'],
                  ['shake', '📳 ניעור'],
                ] as ['none' | 'math' | 'shake', string][]
              ).map(([ch, name]) => {
                const on = (alarmForm.challenge ?? 'none') === ch;
                return (
                  <TouchableOpacity
                    key={ch}
                    style={[styles.chip, styles.chipSpaced, on && styles.chipActive]}
                    onPress={() => pickChallenge(ch)}
                  >
                    <Text style={[styles.chipText, on && styles.chipTextActive]}>{name}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>
            {alarmForm.challenge && alarmForm.challenge !== 'none' ? (
              <Text style={styles.hintText}>
                {alarmForm.challenge === 'math'
                  ? 'כדי לעצור צריך לפתור תרגיל חיבור. הנודניק זמין בלי תרגיל.'
                  : 'כדי לעצור צריך לנער את הטלפון 15 פעמים. הנודניק זמין בלי ניעור.'}
              </Text>
            ) : null}

            <View style={styles.switchRowPlain}>
              <Text style={styles.label}>🔊 הקראה אחרי העצירה</Text>
              <Switch
                trackColor={{ false: c.switchOff, true: c.accent }}
                thumbColor="#FFFFFF"
                value={!!alarmForm.speak}
                onValueChange={(v) => setAlarmForm({ ...alarmForm, speak: v })}
              />
            </View>
            {alarmForm.speak ? (
              <Text style={styles.hintText}>
                אחרי שעוצרים, הטלפון אומר את היום, השעה והמשימות של היום. צריך קול בעברית בטלפון (בדרך כלל של גוגל).
              </Text>
            ) : null}

            <View style={styles.switchRowPlain}>
              <Text style={styles.label}>🛡️ גיבוי בשעון של הטלפון</Text>
              <Switch
                trackColor={{ false: c.switchOff, true: c.accent }}
                thumbColor="#FFFFFF"
                value={!!alarmForm.backup}
                onValueChange={(v) => setAlarmForm({ ...alarmForm, backup: v })}
              />
            </View>
            {alarmForm.backup ? (
              <Text style={styles.hintText}>
                {[
                  'השעון יירשם גם בשעון המובנה של הטלפון, 3 דקות אחרי – את השעון הזה הטלפון אף פעם לא עוצר. כשעוצרים את השעון שלנו, האפליקציה מבקשת מהשעון של הטלפון לדלג על הגיבוי (אם הוא לא מסכים – הגיבוי יצלצל 3 דקות אחרי, תעצור אותו בלחיצה). שינוי או מחיקה של הגיבוי – רק בשעון של הטלפון (האפליקציה תזכיר).',
                  ...backupCaveats(alarmForm).map((t) => `⚠️ ${t}`),
                ].join('\n')}
              </Text>
            ) : null}

            <Text style={styles.hintText}>אם לא לוחצים כלום, השעון חוזר אחרי 5 דקות (עד 3 פעמים).</Text>

            {!alarmFormIsNew && alarmForm.days.length > 0 && alarmForm.enabled ? (
              <TouchableOpacity style={[styles.grayBtn, { marginTop: 10 }]} onPress={() => toggleSkipNext(alarmForm)}>
                <Text style={styles.grayBtnText}>
                  {alarmForm.skipNext && alarmForm.skipNext > Date.now()
                    ? '↩️ בטל את הדילוג'
                    : `⏭️ דלג על הצלצול הקרוב (${ringDayText(alarmPlainNext({ ...alarmForm, skipNext: undefined }))})`}
                </Text>
              </TouchableOpacity>
            ) : null}
            {!alarmFormIsNew ? (
              <TouchableOpacity style={[styles.grayBtn, { marginTop: 10 }]} onPress={() => duplicateAlarm(alarmForm)}>
                <Text style={styles.grayBtnText}>📄 שכפל שעון</Text>
              </TouchableOpacity>
            ) : null}

            <View style={styles.actionRow}>
              <TouchableOpacity style={styles.greenBtn} onPress={saveAlarmForm}>
                <Text style={styles.whiteBtnText}>שמור</Text>
              </TouchableOpacity>
              {!alarmFormIsNew ? (
                <TouchableOpacity style={styles.redBtn} onPress={() => deleteAlarm(alarmForm)}>
                  <Text style={styles.dangerBtnText}>מחק</Text>
                </TouchableOpacity>
              ) : null}
            </View>
          </>
        ) : null}
      </PopupShell>
      </WhenOpen>

      <WhenOpen open={logMapVisible} close={() => setLogMapVisible(false)}>
      <GeoLogMap visible={logMapVisible} entries={geoLog ?? []} areas={areas} onClose={() => setLogMapVisible(false)} />
      </WhenOpen>

      <WhenOpen open={mapVisible} close={onMapClosed}>
      <MapPicker
        visible={mapVisible}
        initial={mapInitial}
        fallbackCenter={mapFallback}
        onClose={onMapClosed}
        onSave={onMapSaved}
      />
      </WhenOpen>

      <WhenOpen open={geoLog !== null} close={() => setGeoLog(null)}>
      <PopupShell visible={geoLog !== null} title="📋 יומן מיקום" onClose={() => setGeoLog(null)} yellow={false}>
        <Text style={styles.itemSub}>
          כאן רואים מתי הטלפון זיהה כניסה או יציאה מאזור, והאם צלצל. 50 האירועים האחרונים, החדש למעלה.
        </Text>
        {geoLog && geoLog.length === 0 ? (
          <Text style={styles.emptyText}>עדיין אין אירועים.</Text>
        ) : null}
        <TouchableOpacity style={[styles.grayBtn, { marginVertical: 8, alignItems: 'center' }]} onPress={() => setLogMapVisible(true)}>
          <Text style={styles.grayBtnText}>🗺️ הצג על המפה</Text>
        </TouchableOpacity>
        {(geoLog ?? []).map((e, i) => {
          const d = new Date(e.at);
          const when = `${d.getDate()}/${d.getMonth() + 1} ${hhmm(d.getHours(), d.getMinutes())}`;
          const icon =
            e.kind === 'problem' ? '⚠️' : e.kind === 'start' ? '▶️' : e.kind === 'exit' ? '⬅️' : e.ok ? '🔔' : '🔕';
          return (
            <View key={i} style={styles.geoLogRow}>
              <Text style={styles.geoLogTime}>{when}</Text>
              <Text style={styles.geoLogText}>
                {icon} <Text style={styles.geoLogLabel}>{e.label}</Text> · {e.text}
              </Text>
            </View>
          );
        })}
        {geoLog && geoLog.length > 0 ? (
          <TouchableOpacity
            style={[styles.grayBtn, styles.geoLogBtn]}
            onPress={() =>
              confirm('ניקוי היומן', 'למחוק את כל האירועים ביומן?', 'נקה', async () => {
                await clearGeoLog();
                setGeoLog([]);
              })
            }
          >
            <Text style={styles.grayBtnText}>🗑️ נקה יומן</Text>
          </TouchableOpacity>
        ) : null}
      </PopupShell>
      </WhenOpen>

      <WhenOpen open={ringtonesVisible} close={() => setRingtonesVisible(false)}>
      <RingtonesScreen visible={ringtonesVisible} onClose={() => setRingtonesVisible(false)} />
      </WhenOpen>

      <WhenOpen open={!!wizard} close={() => setWizard(null)}>
        <ReliabilityWizard visible={!!wizard} reason={wizard ?? 'manual'} onClose={() => setWizard(null)} />
      </WhenOpen>

      <WhenOpen open={setupVisible} close={() => setSetupVisible(false)}>
      <SetupScreen
        onWizard={() => {
          setSetupVisible(false);
          setWizard('manual');
        }}
        visible={setupVisible}
        onClose={() => {
          setSetupVisible(false);
          refreshPermissions();
          syncGeofences(areas);
        }}
        onExport={doExport}
        onImport={doImport}
        autoBackup={autoBackup}
        onChooseBackupFolder={chooseBackupFolder}
        onBackupNow={backupNow}
        onStopAutoBackup={stopAutoBackup}
        onRestoreAuto={restoreFromAuto}
        onUndoRestore={() => confirm('חזרה למה שהיה', 'להחזיר את כל המידע כמו שהיה לפני השחזור האחרון? כל מה ששינית מאז יוחלף.', 'החזר', undoRestore)}
        driveBackup={driveBackup}
        onConnectDrive={connectGoogleDrive}
        onDriveBackupNow={driveBackupNow}
        driveFilesProgress={driveFilesProgress}
        onDriveOption={setDriveOption}
        onDisconnectDrive={disconnectGoogleDrive}
        onRestoreDrive={restoreFromDrive}
        themeMode={themeMode}
        onThemeMode={setThemeMode}
        accent={accent}
        onAccent={setAccent}
        bg={bg}
        onBg={setBg}
      />
      </WhenOpen>
    </SafeAreaView>
  );
}
