import { Alert } from 'react-native';
import * as FileSystem from 'expo-file-system';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Sharing from 'expo-sharing';
import * as DocumentPicker from 'expo-document-picker';
import {
  AlarmArea,
  AlarmClock,
  DocFolder,
  MuscleCategory,
  SoundSettings,
  StickyNote,
  Task,
  WorkoutGroup,
  localDateString,
  DocMeta,
  DocFamily,
  Journal,
  TaskList,
  TaskTemplate,
  Exercise,
  WorkoutEntry,
  NutritionState,
  MorningConfig,
} from './storage';

export interface BackupData {
  notes: StickyNote[];
  categories: MuscleCategory[];
  areas: AlarmArea[];
  alarms: AlarmClock[];
  groups: WorkoutGroup[];
  tasks: Task[];
  docFolders: DocFolder[];
  docMeta?: Record<string, DocMeta>;
  personalHidden?: string[];
  docFamily?: DocFamily;
  sounds: SoundSettings;
  themeMode?: string;
  accent?: string;
  bg?: string;
  journals?: Journal[];
  taskLists?: TaskList[];
  taskTemplates?: TaskTemplate[];
  exercises?: Exercise[];
  workoutLog?: WorkoutEntry[];
  restPresets?: number[];
  restSettings?: import('./restTimer').RestSettings;
  nutrition?: NutritionState;
  steps?: Record<string, number[]>; // steps per hour for each day (1.39.0)
  stepsSettings?: import('./steps').StepsSettings;
  walks?: import('../modules/geo-alarm').WalkRecord[]; // 🚶 walk mode (1.40.0)
  workoutPlans?: import('./workoutPlan').WorkoutPlan[]; // 1.38.0
  coachSets?: import('./coach/analyzer').CoachSetResult[]; // 1.44.0 (numbers only, no video)
  coachPrefs?: import('./coach/store').CoachPrefs; // 1.45.0: my own exercises, calibration, voice
  coachPosing?: import('./coach/posingStore').PosingData; // 1.48.0: my best poses, routine, results
  coachRehab?: import('./coach/rehabStore').RehabData; // 1.50.0: injury, stage, pain log
  transit?: import('./transitStore').TransitData; // 🚌 1.65.0: home, work, saved stops and trips
  timers?: Pick<import('./timers').TimersData, 'favorites' | 'settings' | 'history'>; // ⏱️ 1.53.0
  // 1.68.0
  deletedNotes?: StickyNote[]; // 🗑 the notes' recycle bin
  morning?: MorningConfig; // ☀️ morning summary settings
  docOrder?: Record<string, string[]>; // the order documents were dragged to
  activePlan?: string; // the workout plan tab that was open
  cleanRules?: import('./clean/aiClean').CleanRule[]; // 🧹 fixed rules (✨)
  mailRules?: import('./clean/gmail').MailRule[]; // 🧹 ⏰ rules per sender
  cleanProtected?: string[]; // 🛡️ folders the cleaner never touches
}

const BACKUP_APP_ID = 'avi-personal-board';

export const buildPayload = (data: BackupData) => ({
  app: BACKUP_APP_ID,
  version: 1,
  exportedAt: new Date().toISOString(),
  ...data,
});

export async function exportBackup(data: BackupData): Promise<void> {
  const payload = buildPayload(data);
  const fileUri = `${FileSystem.cacheDirectory}board-backup-${localDateString()}.json`;
  await FileSystem.writeAsStringAsync(fileUri, JSON.stringify(payload, null, 2));
  if (!(await Sharing.isAvailableAsync())) {
    Alert.alert('שיתוף לא זמין', 'לא ניתן לשתף קבצים במכשיר הזה.');
    return;
  }
  await Sharing.shareAsync(fileUri, {
    mimeType: 'application/json',
    dialogTitle: 'שמור או שלח את קובץ הגיבוי',
  });
}

export async function pickBackup(): Promise<BackupData | null> {
  try {
    const res = await DocumentPicker.getDocumentAsync({
      type: ['application/json', 'text/plain', '*/*'],
      copyToCacheDirectory: true,
      multiple: false,
    });
    if (res.canceled || !res.assets?.length) return null;
    return parseBackup(await FileSystem.readAsStringAsync(res.assets[0].uri));
  } catch {
    Alert.alert('השחזור נכשל', 'לא הצלחתי לקרוא את קובץ הגיבוי.');
    return null;
  }
}

export function parseBackup(raw: string): BackupData | null {
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || parsed.app !== BACKUP_APP_ID) {
      Alert.alert('קובץ לא מתאים', 'זה לא קובץ גיבוי של האפליקציה הזו.');
      return null;
    }
    return {
      notes: Array.isArray(parsed.notes) ? parsed.notes : [],
      categories: Array.isArray(parsed.categories) ? parsed.categories : [],
      areas: Array.isArray(parsed.areas) ? parsed.areas : [],
      alarms: Array.isArray(parsed.alarms) ? parsed.alarms : [],
      groups: Array.isArray(parsed.groups) ? parsed.groups : [],
      tasks: Array.isArray(parsed.tasks) ? parsed.tasks : [],
      docFolders: Array.isArray(parsed.docFolders) ? parsed.docFolders : [],
      docMeta: parsed.docMeta && typeof parsed.docMeta === 'object' ? parsed.docMeta : undefined,
      personalHidden: Array.isArray(parsed.personalHidden) ? parsed.personalHidden : undefined,
      docFamily: parsed.docFamily && typeof parsed.docFamily === 'object' ? parsed.docFamily : undefined,
      sounds: parsed.sounds && typeof parsed.sounds === 'object' ? parsed.sounds : {},
      themeMode: typeof parsed.themeMode === 'string' ? parsed.themeMode : undefined,
      accent: typeof parsed.accent === 'string' ? parsed.accent : undefined,
      bg: typeof parsed.bg === 'string' ? parsed.bg : undefined,
      journals: Array.isArray(parsed.journals) ? parsed.journals : undefined,
      taskLists: Array.isArray(parsed.taskLists) ? parsed.taskLists : undefined,
      taskTemplates: Array.isArray(parsed.taskTemplates) ? parsed.taskTemplates : undefined,
      exercises: Array.isArray(parsed.exercises) ? parsed.exercises : undefined,
      workoutLog: Array.isArray(parsed.workoutLog) ? parsed.workoutLog : undefined,
      restPresets: Array.isArray(parsed.restPresets) ? parsed.restPresets : undefined,
      restSettings: parsed.restSettings && typeof parsed.restSettings === 'object' ? parsed.restSettings : undefined,
      nutrition: parsed.nutrition && typeof parsed.nutrition === 'object' ? parsed.nutrition : undefined,
      steps: parsed.steps && typeof parsed.steps === 'object' ? parsed.steps : undefined,
      stepsSettings: parsed.stepsSettings && typeof parsed.stepsSettings === 'object' ? parsed.stepsSettings : undefined,
      workoutPlans: Array.isArray(parsed.workoutPlans) ? parsed.workoutPlans : undefined,
      coachSets: Array.isArray(parsed.coachSets) ? parsed.coachSets : undefined,
      coachPrefs: parsed.coachPrefs && typeof parsed.coachPrefs === 'object' ? parsed.coachPrefs : undefined,
      coachPosing: parsed.coachPosing && typeof parsed.coachPosing === 'object' ? parsed.coachPosing : undefined,
      coachRehab: parsed.coachRehab && typeof parsed.coachRehab === 'object' ? parsed.coachRehab : undefined,
      walks: Array.isArray(parsed.walks) ? parsed.walks : undefined,
      transit: parsed.transit && typeof parsed.transit === 'object' ? parsed.transit : undefined,
      timers: parsed.timers && typeof parsed.timers === 'object' ? parsed.timers : undefined,
      deletedNotes: Array.isArray(parsed.deletedNotes) ? parsed.deletedNotes : undefined,
      morning: parsed.morning && typeof parsed.morning.time === 'string' ? parsed.morning : undefined,
      docOrder: parsed.docOrder && typeof parsed.docOrder === 'object' ? parsed.docOrder : undefined,
      activePlan: typeof parsed.activePlan === 'string' ? parsed.activePlan : undefined,
      cleanRules: Array.isArray(parsed.cleanRules) ? parsed.cleanRules : undefined,
      mailRules: Array.isArray(parsed.mailRules) ? parsed.mailRules : undefined,
      cleanProtected: Array.isArray(parsed.cleanProtected) ? parsed.cleanProtected : undefined,
    };
  } catch {
    Alert.alert('השחזור נכשל', 'לא הצלחתי לקרוא את קובץ הגיבוי.');
    return null;
  }
}

// ---------------------------------------------------------------- the way back from a restore (1.68.0)

const BEFORE_RESTORE = `${FileSystem.documentDirectory}before-restore.json`;

/** Keeps everything as it is now, on the phone, just before a restore replaces it. */
export const keepBeforeRestore = (data: BackupData) => FileSystem.writeAsStringAsync(BEFORE_RESTORE, JSON.stringify(buildPayload(data)));

/** When the copy was made (epoch ms), 0 = there is none. */
export async function beforeRestoreAt(): Promise<number> {
  try {
    const i = await FileSystem.getInfoAsync(BEFORE_RESTORE);
    return i.exists ? i.modificationTime * 1000 : 0;
  } catch {
    return 0;
  }
}

export async function readBeforeRestore(): Promise<BackupData | null> {
  try {
    return parseBackup(await FileSystem.readAsStringAsync(BEFORE_RESTORE));
  } catch {
    Alert.alert('שחזור', 'לא מצאתי את המידע שלפני השחזור.');
    return null;
  }
}

// ---------------------------------------------------------------- automatic backup

/**
 * Daily automatic backup into a folder the user picked (Android SAF). One file per day,
 * the last KEEP files are kept. Runs when the app goes to the background.
 */
const AUTO_KEY = '@avi_auto_backup_v1';
const KEEP = 7;
const PREFIX = 'board-backup-';

export interface AutoBackupConfig {
  folderUri: string | null;
  folderName?: string;
  lastAt?: number;
  lastError?: string;
}

export async function loadAutoBackup(): Promise<AutoBackupConfig> {
  try {
    const raw = await AsyncStorage.getItem(AUTO_KEY);
    return raw ? JSON.parse(raw) : { folderUri: null };
  } catch {
    return { folderUri: null };
  }
}
const saveAutoBackup = (c: AutoBackupConfig) => AsyncStorage.setItem(AUTO_KEY, JSON.stringify(c)).catch(() => {});

const SAF = FileSystem.StorageAccessFramework;

/** Readable folder name from a SAF tree uri (".../tree/primary%3ADocuments%2FGibui" → "Gibui"). */
function folderLabel(uri: string) {
  try {
    const id = decodeURIComponent(uri.split('/tree/')[1] ?? '');
    const path = id.includes(':') ? id.slice(id.indexOf(':') + 1) : id;
    return path.split('/').filter(Boolean).pop() || 'תיקייה ראשית';
  } catch {
    return 'תיקייה';
  }
}

const fileName = (uri: string) => decodeURIComponent(uri).split('/').pop() ?? '';

/** Asks the user for a folder; returns the new config, or null when cancelled. */
export async function chooseAutoBackupFolder(): Promise<AutoBackupConfig | null> {
  try {
    const r = await SAF.requestDirectoryPermissionsAsync();
    if (!r.granted) return null;
    if (/com\.google\.android\.apps\.docs|com\.google\.android\.apps\.drive/.test(r.directoryUri)) {
      Alert.alert(
        'גוגל דרייב',
        'גוגל דרייב לא מאפשר לאפליקציות לשמור קבצים דרך בחירת תיקייה. בשביל דרייב השתמש בכפתור "התחבר לגוגל דרייב". כאן בחר תיקייה בזיכרון הטלפון.'
      );
      return null;
    }
    const cfg: AutoBackupConfig = { folderUri: r.directoryUri, folderName: folderLabel(r.directoryUri) };
    await saveAutoBackup(cfg);
    return cfg;
  } catch {
    Alert.alert('גיבוי אוטומטי', 'לא הצלחתי לפתוח את בחירת התיקייה.');
    return null;
  }
}

export async function disableAutoBackup() {
  await saveAutoBackup({ folderUri: null });
}

/**
 * Writes today's backup if there is none yet (or always, with force).
 * Returns the updated config (lastError set when it failed).
 */
export async function runAutoBackup(getData: () => Promise<BackupData>, force = false): Promise<AutoBackupConfig> {
  const cfg = await loadAutoBackup();
  if (!cfg.folderUri) return cfg;
  const today = localDateString();
  if (!force && cfg.lastAt && localDateString(new Date(cfg.lastAt)) === today && !cfg.lastError) return cfg;
  let data: string;
  try {
    data = JSON.stringify(buildPayload(await getData())); // before touching today's file
  } catch (e: any) {
    const next = { ...cfg, lastError: e?.message ?? 'לא הצלחתי להכין את הגיבוי.' };
    await saveAutoBackup(next);
    return next;
  }
  try {
    const files = await SAF.readDirectoryAsync(cfg.folderUri);
    // Replace today's file, if any.
    for (const f of files) {
      if (fileName(f).startsWith(PREFIX + today)) await SAF.deleteAsync(f, { idempotent: true }).catch(() => {});
    }
    const uri = await SAF.createFileAsync(cfg.folderUri, PREFIX + today, 'application/json');
    await SAF.writeAsStringAsync(uri, data);
    // Keep only the newest KEEP backups.
    const ours = (await SAF.readDirectoryAsync(cfg.folderUri))
      .filter((f) => fileName(f).startsWith(PREFIX))
      .sort((a, b) => (fileName(a) < fileName(b) ? 1 : -1));
    for (const old of ours.slice(KEEP)) await SAF.deleteAsync(old, { idempotent: true }).catch(() => {});
    const next = { ...cfg, lastAt: Date.now(), lastError: undefined };
    await saveAutoBackup(next);
    return next;
  } catch (e: any) {
    const next = { ...cfg, lastError: 'לא הצלחתי לשמור בתיקייה (אולי היא נמחקה או שהגישה בוטלה). בחר תיקייה מחדש.' };
    await saveAutoBackup(next);
    return next;
  }
}

/** Backups in the auto-backup folder, newest first: [{ uri, date }]. */
export async function listAutoBackups(): Promise<{ uri: string; date: string }[]> {
  const cfg = await loadAutoBackup();
  if (!cfg.folderUri) return [];
  try {
    return (await SAF.readDirectoryAsync(cfg.folderUri))
      .filter((f) => fileName(f).startsWith(PREFIX))
      .map((uri) => ({ uri, date: fileName(uri).slice(PREFIX.length, PREFIX.length + 10) }))
      .sort((a, b) => (a.date < b.date ? 1 : -1));
  } catch {
    return [];
  }
}

export async function readAutoBackup(uri: string): Promise<BackupData | null> {
  try {
    return parseBackup(await SAF.readAsStringAsync(uri));
  } catch {
    Alert.alert('השחזור נכשל', 'לא הצלחתי לקרוא את קובץ הגיבוי.');
    return null;
  }
}
