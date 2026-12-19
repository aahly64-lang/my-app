import { requireOptionalNativeModule } from 'expo';

type SharedTextEvent = { text: string };

/** Alarm-ring health for the 🔧 screen (1.49.2). */
export interface RingStatus {
  exact: boolean;
  count: number;
  nextAt: number;
  nextLabel: string;
  systemNextAt: number;
  log: string[];
}

/** A file shared into the app, already copied to the cache. */
export interface SharedFile {
  uri: string;
  name: string;
  mime: string;
  size: number;
}

export type RingKind = 'alarm' | 'timer' | 'reminder' | 'geo';

export interface RingSpec {
  id: string;
  /** who set it, for the ring log (1.54.0) */
  src?: string;
  /** 🛡️ the backup's label in the phone's clock – dismissed when this alarm is stopped (1.62.0) */
  backupLabel?: string;
  at: number;
  title: string;
  body: string;
  kind: RingKind;
  sound: string;
  durationMs: number;
  snoozeMin: number; // 0 = no snooze
  snoozeLeft: number; // -1 = unlimited
  daysMask: number; // bit0 = Sunday ... bit6 = Saturday; 0 = one-time
  hour: number;
  minute: number;
  endAt?: number; // repeating rings stop after this time (0/undefined = never)
  silent?: boolean; // ordinary notification instead of a full-screen ring
  weekAnchor?: number; // every other week: epoch-day of a ringing week's Sunday (0/undefined = every week)
  skipHolidays?: boolean; // skip Israeli holidays when repeating
  offDays?: string[]; // extra days (YYYY-MM-DD) without ringing
  onDays?: string[]; // holidays the user un-marked (rings anyway)
  challenge?: 'none' | 'math' | 'shake'; // needed to stop the ring
  speak?: boolean; // read aloud the time and today's tasks after stopping
  taskId?: string; // recurring task reminder (1.29.3): shows "✓ בוצע הפעם"
  taskDue?: string; // YYYY-MM-DD of this occurrence
  taskNextAt?: number; // the next occurrence's reminder time (0 = unknown)
  taskQueue?: { due: string; at: number }[]; // 1.50.1: the following occurrences – the next one is set when this one rings
  // ⏱️ timers (1.53.0), see TimerRing.kt
  tid?: string;
  segName?: string;
  step?: number;
  round?: number;
  segs?: { name: string; sec: number }[]; // the stages after this one
  all?: { name: string; sec: number }[]; // every stage (for a repeat round and "🔁 שוב")
  loops?: number; // rounds left after this one, -1 = forever
  origLoops?: number;
  sleep?: boolean;
  warn?: 'off' | 'beep' | 'voice';
  tset?: { volume: 'low' | 'mid' | 'full'; vibrate: boolean; style: 'full' | 'short'; speak: boolean; flip: boolean };
  ringMs?: number; // how long the end rings (0 = until stopped, up to half an hour)
}

/** Rest timer sounds (1.29.0). */
export interface RestOpts {
  sound: 'both' | 'beep' | 'vibrate';
  voice: boolean;
  voiceHp: boolean; // speak only when headphones are connected
  warn: boolean; // 10 seconds left
  count: boolean; // 3-2-1
  notif: boolean; // live countdown notification while resting
  volume: number; // 10..100
}
export interface RestSeg {
  ms: number;
  label: string; // notification title for this part (intervals)
  say: string; // spoken when this part starts (intervals)
}
export interface RestSpec {
  segs: RestSeg[];
  title: string;
  sub: string;
  sayStart: string;
  sayEnd: string;
  opts: RestOpts;
  /** anything else the app wants to keep with the rest (which set it follows…) */
  meta?: any;
}
export interface RestNativeState extends Partial<RestSpec> {
  idx?: number;
  segEnd?: number;
  pausedLeft?: number;
  endedAt?: number;
  startedAt?: number;
  skipped?: boolean;
  seq?: number;
  now: number;
}

export interface MoveResult {
  status: 'moved' | 'copied' | 'failed';
  uri?: string;
  error?: string;
}

/** 1.56.0: a photo / video in the gallery (cleaner). t = taken, m = modified (ms), p = folder path, d = video ms. */
export interface CleanMedia {
  u: string;
  i: number;
  n: string;
  s: number;
  t: number;
  m: number;
  w: number;
  h: number;
  p: string;
  d?: number;
}
/** h = similarity hash (hex), b = sharpness (low = blurry), l = brightness 0–255, x = couldn't read */
export interface CleanAnalysis {
  u: string;
  h?: string;
  b?: number;
  l?: number;
  x?: number;
}
export interface CleanFile {
  f: string;
  n: string;
  s: number;
  m: number;
  k: 'apk' | 'doc' | 'voice' | 'video' | 'image' | 'audio' | 'other';
  a: 'downloads' | 'whatsapp' | 'telegram' | 'recordings' | 'junk';
  /** 1.58.0: an installer (APK) of an app that is already installed */
  i?: number;
}

/** 1.60.0: an installed app (s = bytes, u = last used ms; 0 = unknown without "usage access") */
export interface CleanApp {
  p: string;
  n: string;
  s: number;
  u: number;
  t: number;
  ic: string;
}

export interface DocEntry {
  uri: string;
  name: string;
  mime: string;
  isDir: boolean;
  size: number;
  modified: number;
  /** search results only: where the file is, and which connected folder it belongs to */
  folder?: string;
  treeUri?: string;
}

/** A rendered preview picture (cached JPEG). */
export interface UprightResult {
  uri: string | null;
  turned: number;
  /** short report of what the check saw (temporary, shown in the save window) */
  diag: string;
}

export interface PreviewPic {
  uri: string;
  width: number;
  height: number;
}

/** A calendar on the phone (Google Calendar's calendars appear here once the phone syncs them). */
export interface PhoneCalendar {
  id: string;
  name: string;
  account: string;
  color: string;
  writable: boolean;
  primary: boolean;
  google: boolean;
}

/** One occurrence of a calendar event. */
export interface CalendarEvent {
  eventId: string;
  title: string;
  start: number;
  end: number;
  allDay: boolean;
  location: string;
  calId: string;
  color: string;
  calendar: string;
}

export interface CalendarEventInput {
  eventId?: string;
  calId: string;
  title: string;
  notes: string;
  start: number;
  end: number;
  allDay: boolean;
  rrule?: string;
}

/** Steps per hour (24 numbers) for each day "YYYY-MM-DD". */
export interface StepsNativeState {
  days: Record<string, number[]>;
  lastAt: number; // last reading of the chip (epoch ms, 0 = never)
  raw?: number; // the chip's running total at the last reading
  started: boolean; // a first reading was taken (counting starts from it)
  unsure?: Record<string, number[]>; // 🚗 part of each hour walked during a ride (1.40.0)
  vehicleOn?: boolean;
  inVehicle?: '' | 'car' | 'bike';
  sensor: boolean; // the phone has a step-counter chip
  permission: boolean; // "physical activity" permission granted
}

export interface StepsSensorInfo {
  model: string;
  android: string;
  sensors: { type: string; present: boolean; name?: string; vendor?: string; power?: number; wakeUp?: boolean; fifo?: number }[];
}

/** 🚶 walk mode (1.40.0) */
export type WalkKind = '' | 'walk_slow' | 'walk' | 'walk_fast' | 'run' | 'run_fast';
export interface WalkLive {
  running: boolean;
  startedAt?: number;
  steps?: number;
  hw?: number; // step chip (-1 = none)
  algo?: number; // motion-sensor analysis
  cadence?: number; // steps a minute now (0 = not walking)
  kind?: WalkKind;
  walkingMs?: number;
  distanceM?: number;
  gps?: boolean;
  gpsFix?: boolean;
  run?: boolean;
  floors?: number; // -1 = no barometer
  splits?: number[]; // ms per km
  track?: [number, number][];
  briskMs?: number; // time at a brisk pace (1.43.0)
  lowBattery?: boolean; // 🔋 saver is on now
  targetMin?: number;
  targetM?: number;
  targetProgress?: number; // 0..1
  intervalSec?: number;
  fastPhase?: boolean;
  climbM?: number; // ⛰ meters climbed (1.51.0)
  ghostMs?: number; // 🏁 racing this best time…
  ghostM?: number; // …over this distance
  ghostDiff?: number; // seconds ahead (+) / behind (-)
  paceSec?: number; // 🎧 target pace, seconds per km
}
export interface StepsNativeConfig {
  goal: number;
  factor: number;
  goalNotify: boolean;
  moveOn: boolean;
  moveMin: number;
  moveFrom: number;
  moveTo: number;
  accent: string;
  saver?: boolean;
  eveningOn?: boolean; // ⏰ 1.51.0
  eveningAt?: number;
}
export interface WalkRecord {
  start: number;
  end: number;
  steps: number;
  hw: number;
  algo: number;
  cadence: number;
  maxCadence: number;
  walkingMs: number;
  distanceM: number;
  kind: WalkKind;
  run?: boolean;
  gps?: boolean; // has a saved route
  floors?: number;
  splits?: number[];
  briskMs?: number;
  targetMin?: number;
  targetM?: number;
  targetDone?: boolean;
  intervalSec?: number;
  climbM?: number;
  ghostMs?: number;
  ghostM?: number;
  ghostDiff?: number;
  paceSec?: number;
}

type GeoAlarmNative = {
  triggerAlarm(title: string, body: string, kind: string, sound: string | null, durationMs: number): void;
  scheduleRing(json: string): void;
  stepsSample(): Promise<string>;
  stepsState(): string;
  stepsSchedule(): void;
  stepsMerge(json: string): void;
  stepsSensorInfo(): string;
  stepsSetVehicle(on: boolean): void;
  walkStart(opts: string): void;
  walkTrack(start: number): string;
  stepsConfig(json: string): void;
  walkStop(): void;
  walkState(): string;
  walkHistory(): string;
  walkDelete(start: number): void;
  walkMerge(json: string): void;
  hcStatus(): string;
  hcGranted(): Promise<boolean>;
  hcRequest(): Promise<boolean>;
  hcSteps(from: string, to: string): Promise<string>;
  hcOpen(): boolean;
  restStart(json: string): void;
  restAdjust(deltaMs: number): void;
  restPause(): void;
  restResume(): void;
  restSkip(): void;
  restStop(): void;
  restState(): string;
  restPreview(optsJson: string): void;
  restSpeak(text: string, volume: number, headphonesOnly: boolean): void;
  coachSpeak?(text: string, volume: number, rate: number, pitch: number, voice: string): void;
  coachVoices?(): string[];
  keepScreenOn(on: boolean): void;
  quietNotifications(taskName: string): void;
  cancelRing(id: string): void;
  cancelRingFrom?(id: string, src: string, keepSnooze: boolean): void;
  testRing?(seconds: number, sound: string): void;
  appKills?(): string;
  setSystemClockBackup?(json: string): string;
  showSystemAlarms?(): boolean;
  systemClockName?(): string;
  nightCheckNow?(): string;
  appExitsSince?(since: number): string;
  systemBuild?(): string;
  ackAppKills?(): void;
  takeDoneTasks(): string;
  getScheduledRingIds(): string[];
  getRingJson?(id: string): string | null;
  timerRingingId?(): string;
  takeStoppedTimers?(): string;
  stopTimerRing?(): void;
  rescheduleRings?(): number;
  ringStatus?(): string;
  logRing?(text: string): void;
  openExactAlarmSettings?(): void;
  computeNextRing(json: string, from: number): number;
  holidayName(at: number): string;
  setAgenda(json: string): void;
  calendarPermission(): { read: boolean; write: boolean };
  listCalendars(): string;
  upsertCalendarEvent(json: string): string;
  deleteCalendarEvent(id: string): boolean;
  calendarEvents(calIds: string[], from: number, to: number): Promise<string>;
  openCalendarEvent(id: string, begin: number, end: number): boolean;
  getSoundTitle(uri: string | null): string;
  listDocuments(uri: string): Promise<DocEntry[]>;
  documentFolderName(uri: string): string;
  openDocument(uri: string, mime: string): boolean;
  shareDocument(uri: string, mime: string): boolean;
  releaseFolder(uri: string): void;
  searchDocuments(roots: string[], query: string, limit: number): Promise<DocEntry[]>;
  documentThumbnail(uri: string, mime: string, size: number, stamp: number): Promise<string | null>;
  pdfPageCount(uri: string): Promise<number>;
  renderPdfPage(uri: string, page: number, width: number, stamp: number): Promise<PreviewPic | null>;
  previewImage(uri: string, maxPx: number, stamp: number): Promise<PreviewPic | null>;
  findDuplicates(roots: string[]): Promise<DocEntry[][]>;
  renameDocument(uri: string, name: string): string | null;
  deleteDocument(uri: string): boolean;
  shareDocuments(uris: string[], mimes: string[]): boolean;
  copyIntoFolder(src: string, treeUri: string, name: string, mime: string): Promise<string | null>;
  createFolder(parentUri: string, name: string): Promise<string | null>;
  copyToFile(src: string, dest: string): Promise<number>;
  documentParent(uri: string): string | null;
  isUnmetered(): boolean;
  uploadToSession(src: string, sessionUrl: string, mime: string): Promise<{ status: number; body: string }>;
  protectPdf(src: string, password: string, name: string): Promise<string | null>;
  pdfKeepPages(src: string, pages: number[], dest: string | null): Promise<string | null>;
  phoneStorage(): { total: number; free: number };
  cleanMedia(kind: string): Promise<string>;
  cleanAnalyze(uris: string[]): Promise<string>;
  cleanFingerprints(uris: string[]): Promise<Record<string, string>>;
  cleanThumb(uri: string, px: number): Promise<string | null>;
  hasAllFilesAccess(): boolean;
  openAllFilesAccess(): void;
  cleanFiles(): Promise<string>;
  cleanDeleteFiles(paths: string[]): Promise<number>;
  cleanFileThumb(path: string, px: number): Promise<string | null>;
  hasUsageAccess(): boolean;
  openUsageAccess(): void;
  cleanApps(): Promise<string>;
  uninstallApp(pkg: string): boolean;
  cleanJunk(): Promise<string>;
  cleanThumbB64(src: string, px: number): Promise<string | null>;
  cleanMoveFiles(from: string[], to: string[]): Promise<boolean[]>;
  cleanCompressPhotos(uris: string[]): Promise<number>;
  cleanMotionScan(uris: string[]): Promise<string>;
  cleanMotionStrip(uris: string[]): Promise<number>;
  cleanFaceScores(uris: string[]): Promise<Record<string, number>>;
  cleanTextLines(uris: string[]): Promise<Record<string, number>>;
  cleanWidgetUpdate(): void;
  cleanVideo(uri: string, startMs: number, endMs: number, shrink: boolean): Promise<number>;
  cleanRequestWrite(uris: string[]): Promise<boolean>;
  cleanOpenFile(path: string): Promise<boolean>;
  cleanTrashMedia(uris: string[]): Promise<boolean>;
  watermarkDoc(src: string, mime: string, text: string, name: string): Promise<{ uri: string; mime: string } | null>;
  setFullBrightness(on: boolean): void;
  setDocShortcuts(items: string[][]): void;
  getInitialDocShortcut(): string | null;
  scanDocument(quality: string, pageLimit: number): Promise<{ uri: string; pages: number } | null>;
  compressForShare(uri: string, mime: string, name: string): Promise<{ uri: string; size: number; mime: string } | null>;
  cardOnePage(uri: string): Promise<string | null>;
  readText(uri: string, mime: string, maxPages: number): Promise<string | null>;
  signPdf(src: string, page: number, png: string, x: number, y: number, w: number): Promise<string | null>;
  moveDocument(src: string, srcParent: string, destFolder: string): Promise<MoveResult>;
  rotatePdf(uri: string, degrees: number): Promise<boolean>;
  rotatePdfPages(uri: string, degrees: number[]): Promise<string | null>;
  uprightScan(uri: string): Promise<UprightResult>;
  combinePdf(uris: string[], mimes: string[], quality: string, overwrite: string | null): Promise<string | null>;
  getInitialSharedFiles(): Promise<SharedFile[]>;
  pickContact(): Promise<{ name: string; phone: string } | null>;
  listen(prompt: string): Promise<string | null>;
  pickSound(current: string | null, title: string): Promise<{ uri: string; title: string } | null>;
  stopAlarm(): void;
  canUseFullScreenIntent(): boolean;
  openFullScreenIntentSettings(): void;
  canDrawOverlays(): boolean;
  openOverlaySettings(): void;
  isIgnoringBatteryOptimizations(): boolean;
  requestIgnoreBatteryOptimizations(): void;
  openAutoStartSettings(): boolean;
  openAppSettings(): void;
  appVersion(): { name: string; code: number };
  canInstallApps(): boolean;
  openInstallAppsSettings(): boolean;
  installApk(contentUri: string): boolean;
  getInitialSharedText(): string | null;
  audioDuration(src: string): number;
  audioWaveform(src: string, buckets: number): Promise<{ peaks: number[]; durationMs: number }>;
  makeRingtone(
    src: string,
    startMs: number,
    endMs: number,
    fadeMs: number,
    fadeOutMs: number,
    id: string,
    name: string
  ): Promise<{ path: string; mediaUri: string | null }>;
  renameRingtone(mediaUri: string | null, name: string): void;
  deleteRingtone(path: string | null, mediaUri: string | null): void;
  previewAudio(src: string, startMs: number, endMs: number, fadeBaseMs: number, fadeMs: number, fadeOutMs: number): void;
  previewPosition(): number;
  stopPreview(): void;
  canWriteSettings(): boolean;
  openWriteSettings(): void;
  openSoundSettings(): void;
  setPhoneRingtone(mediaUri: string, type: 'call' | 'notification' | 'alarm'): boolean;
  addListener(event: 'onSharedText', cb: (e: SharedTextEvent) => void): { remove(): void };
  addListener(event: 'onSharedFiles', cb: (e: { files: SharedFile[] }) => void): { remove(): void };
  addListener(event: 'onDocShortcut', cb: (e: { id: string }) => void): { remove(): void };
};

const native = requireOptionalNativeModule<GeoAlarmNative>('GeoAlarm');

function safe<T>(fn: () => T, fallback: T): T {
  try {
    return native ? fn() : fallback;
  } catch {
    return fallback;
  }
}

export const GeoAlarm = {
  available: !!native,
  triggerAlarm: (title: string, body: string, kind: RingKind, sound: string | null, durationMs: number) =>
    safe(() => native!.triggerAlarm(title, body, kind, sound, durationMs), undefined),
  /** Removes old badge-showing channels and prepares a silent, badge-less channel for the location service. */
  quietNotifications: (taskName: string) => safe(() => native!.quietNotifications(taskName), undefined),
  // step counter (1.39.0): the phone's step chip, read now and then and stored per hour on the native side
  stepsSample: async (): Promise<StepsNativeState | null> => {
    if (!native) return null;
    try {
      return JSON.parse(await native.stepsSample()) as StepsNativeState;
    } catch {
      return null;
    }
  },
  stepsState: (): StepsNativeState | null => safe(() => JSON.parse(native!.stepsState()) as StepsNativeState, null),
  stepsSchedule: () => safe(() => native!.stepsSchedule(), undefined),
  stepsMerge: (days: Record<string, number[]>) => safe(() => native!.stepsMerge(JSON.stringify(days)), undefined),
  stepsSetVehicle: (on: boolean) => safe(() => native!.stepsSetVehicle(on), undefined),
  walkStart: (opts: { stride: number; gps?: boolean; run?: boolean; voice?: boolean; targetMin?: number; targetM?: number; intervalSec?: number; saver?: boolean; ghostMs?: number; ghostM?: number; paceSec?: number }) =>
    safe(() => native!.walkStart(JSON.stringify({ ...opts, stride: Math.round(opts.stride) })), undefined),
  walkTrack: (start: number): [number, number][] => safe(() => JSON.parse(native!.walkTrack(start)), []),
  /** Goal / calibration factor / opt-in notifications / widget color, for the native side (1.41.0). */
  stepsConfig: (cfg: StepsNativeConfig) => safe(() => native!.stepsConfig(JSON.stringify(cfg)), undefined),
  walkStop: () => safe(() => native!.walkStop(), undefined),
  walkState: (): WalkLive => safe(() => JSON.parse(native!.walkState()) as WalkLive, { running: false }),
  walkHistory: (): WalkRecord[] => safe(() => JSON.parse(native!.walkHistory()) as WalkRecord[], []),
  walkDelete: (start: number) => safe(() => native!.walkDelete(start), undefined),
  walkMerge: (walks: WalkRecord[]) => safe(() => native!.walkMerge(JSON.stringify(walks)), undefined),
  /** Health Connect: 'ok' | 'update' | 'none' */
  hcStatus: (): string => safe(() => native!.hcStatus(), 'none'),
  hcGranted: async (): Promise<boolean> => (native ? native.hcGranted().catch(() => false) : false),
  hcRequest: async (): Promise<boolean> => (native ? native.hcRequest().catch(() => false) : false),
  hcSteps: async (from: string, to: string): Promise<Record<string, number>> => {
    if (!native) return {};
    try {
      return JSON.parse(await native.hcSteps(from, to));
    } catch {
      return {};
    }
  },
  hcOpen: (): boolean => safe(() => native!.hcOpen(), false),
  stepsSensorInfo: (): StepsSensorInfo | null => safe(() => JSON.parse(native!.stepsSensorInfo()) as StepsSensorInfo, null),
  // rest between sets: the countdown, its sounds and its notification live in the native side
  restStart: (spec: RestSpec) => safe(() => native!.restStart(JSON.stringify(spec)), undefined),
  restAdjust: (deltaMs: number) => safe(() => native!.restAdjust(deltaMs), undefined),
  restPause: () => safe(() => native!.restPause(), undefined),
  restResume: () => safe(() => native!.restResume(), undefined),
  restSkip: () => safe(() => native!.restSkip(), undefined),
  restStop: () => safe(() => native!.restStop(), undefined),
  restState: (): RestNativeState | null =>
    safe(() => {
      const raw = native!.restState();
      return raw ? (JSON.parse(raw) as RestNativeState) : null;
    }, null),
  restPreview: (opts: RestOpts) => safe(() => native!.restPreview(JSON.stringify(opts)), undefined),
  restSpeak: (text: string, volume: number, headphonesOnly: boolean) => safe(() => native!.restSpeak(text, volume, headphonesOnly), undefined),
  coachSpeak: (text: string, volume: number, rate: number, pitch: number, voice: string) =>
    safe(() => (native!.coachSpeak ? native!.coachSpeak(text, volume, rate, pitch, voice) : native!.restSpeak(text, volume, false)), undefined),
  coachVoices: (): string[] => safe(() => (native!.coachVoices ? native!.coachVoices() : []), []),
  keepScreenOn: (on: boolean) => safe(() => native!.keepScreenOn(on), undefined),
  scheduleRing: (spec: RingSpec) => safe(() => native!.scheduleRing(JSON.stringify(spec)), undefined),
  cancelRing: (id: string) => safe(() => native!.cancelRing(id), undefined),
  /** 1.54.0: cancel with who did it (ring log); keepSnooze = only the ring itself, a waiting snooze stays. */
  cancelRingFrom: (id: string, src: string, keepSnooze: boolean) =>
    safe(() => (native!.cancelRingFrom ? native!.cancelRingFrom(id, src, keepSnooze) : keepSnooze ? undefined : native!.cancelRing(id)), undefined),
  /** 🔔 1.54.0: a real alarm ring in [seconds] (to test with the screen locked). */
  testRing: (seconds: number, sound: string) => safe(() => native!.testRing?.(seconds, sound), undefined),
  /** 1.54.0: times the phone force-stopped the app (that deletes alarms) since the warning was last seen. */
  appKills: (): { at: number; why: string }[] =>
    safe(() => (native!.appKills ? (JSON.parse(native!.appKills()) as { at: number; why: string }[]) : []), [] as { at: number; why: string }[]),
  ackAppKills: () => safe(() => native!.ackAppKills?.(), undefined),
  /** 🛡️ 1.62.0: adds an alarm in the phone's own clock app; '' = sent, otherwise why not. */
  setSystemClockBackup: (spec: { hour: number; minute: number; days: number[]; label: string }): string =>
    safe(() => (native!.setSystemClockBackup ? native!.setSystemClockBackup(JSON.stringify(spec)) : 'old-app'), 'error'),
  /** Opens the phone's clock on its alarms (to delete a backup by hand). */
  showSystemAlarms: (): boolean => safe(() => !!native!.showSystemAlarms?.(), false),
  /** Package of the phone's own clock app ('' = none found). */
  systemClockName: (): string => safe(() => native!.systemClockName?.() ?? '', ''),
  /** 🌙 1.62.0: runs the night check now; the problems it found. */
  nightCheckNow: (): string[] => safe(() => (native!.nightCheckNow ? (JSON.parse(native!.nightCheckNow()) as string[]) : []), [] as string[]),
  /** 🩺 1.62.0: how the app's process ended since [since]. */
  appExitsSince: (since: number): { at: number; force: boolean; why: string }[] =>
    safe(() => (native!.appExitsSince ? JSON.parse(native!.appExitsSince(since)) : []), [] as { at: number; force: boolean; why: string }[]),
  /** The phone's system build (changes after a system update). */
  systemBuild: (): string => safe(() => native!.systemBuild?.() ?? '', ''),
  /** Recurring tasks marked "✓ בוצע הפעם" from a reminder outside the app (the list is cleared). */
  takeDoneTasks: (): { taskId: string; due: string }[] =>
    safe(() => JSON.parse(native!.takeDoneTasks() || '[]'), [] as { taskId: string; due: string }[]),
  getScheduledRingIds: () => safe(() => native!.getScheduledRingIds(), [] as string[]),
  /** The stored ring (where a timer is now, also after +1 / again from the lock screen); null = none. */
  getRing: (id: string): RingSpec | null =>
    safe(() => {
      const raw = native!.getRingJson ? native!.getRingJson(id) : null;
      return raw ? (JSON.parse(raw) as RingSpec) : null;
    }, null),
  timerRingingId: (): string => safe(() => (native!.timerRingingId ? native!.timerRingingId() : ''), ''),
  takeStoppedTimers: (): string[] =>
    safe(() => (native!.takeStoppedTimers ? (JSON.parse(native!.takeStoppedTimers()) as string[]) : []), [] as string[]),
  stopTimerRing: () => safe(() => (native!.stopTimerRing ? native!.stopTimerRing() : undefined), undefined),
  /** Re-register every ring with Android (1.49.2, on each app open). Returns how many had been missed. */
  rescheduleRings: (): number => safe(() => (native!.rescheduleRings ? native!.rescheduleRings() : 0), 0),
  /** Exact-alarm permission, registered rings, the next one and the ring log (🔧 in settings). */
  ringStatus: (): RingStatus | null =>
    safe(() => (native!.ringStatus ? (JSON.parse(native!.ringStatus()) as RingStatus) : null), null),
  logRing: (text: string) => safe(() => native!.logRing?.(text), undefined),
  openExactAlarmSettings: () => safe(() => native!.openExactAlarmSettings?.(), undefined),
  /** Next ring time after `from` for a repeating spec (days, every other week, holidays); 0 when unavailable. */
  computeNextRing: (spec: Pick<RingSpec, 'hour' | 'minute' | 'daysMask' | 'weekAnchor' | 'skipHolidays' | 'offDays' | 'onDays'>, from: number) =>
    safe(() => native!.computeNextRing(JSON.stringify(spec), from), 0),
  /** Hebrew name of the Israeli holiday on that day, or ''. */
  holidayName: (at: number) => safe(() => native!.holidayName(at), ''),
  /** Today's (and the next days') open tasks, read aloud by alarms that speak. */
  setAgenda: (json: string) => safe(() => native!.setAgenda(json), undefined),
  // ---------- phone calendar (the phone syncs it with Google Calendar) ----------
  calendarPermission: () => safe(() => native!.calendarPermission(), { read: false, write: false }),
  listCalendars: (): PhoneCalendar[] => safe(() => JSON.parse(native!.listCalendars()) as PhoneCalendar[], []),
  /** Creates or updates an event; returns its id ('' on failure). */
  upsertCalendarEvent: (e: CalendarEventInput) => safe(() => native!.upsertCalendarEvent(JSON.stringify(e)), ''),
  deleteCalendarEvent: (id: string) => safe(() => native!.deleteCalendarEvent(id), false),
  calendarEvents: async (calIds: string[], from: number, to: number): Promise<CalendarEvent[]> => {
    try {
      return native ? (JSON.parse(await native.calendarEvents(calIds, from, to)) as CalendarEvent[]) : [];
    } catch {
      return [];
    }
  },
  openCalendarEvent: (id: string, begin: number, end: number) => safe(() => native!.openCalendarEvent(id, begin, end), false),
  listDocuments: async (uri: string): Promise<DocEntry[] | null> => {
    try {
      return native ? await native.listDocuments(uri) : [];
    } catch {
      return null; // permission lost or folder moved
    }
  },
  documentFolderName: (uri: string) => safe(() => native!.documentFolderName(uri), 'תיקייה'),
  openDocument: (uri: string, mime: string) => safe(() => native!.openDocument(uri, mime), false),
  shareDocument: (uri: string, mime: string) => safe(() => native!.shareDocument(uri, mime), false),
  releaseFolder: (uri: string) => safe(() => native!.releaseFolder(uri), undefined),
  searchDocuments: async (roots: string[], query: string, limit = 300): Promise<DocEntry[]> => {
    try {
      return native ? await native.searchDocuments(roots, query, limit) : [];
    } catch {
      return [];
    }
  },
  documentThumbnail: async (uri: string, mime: string, size: number, stamp: number): Promise<string | null> => {
    try {
      return native ? await native.documentThumbnail(uri, mime, size, stamp) : null;
    } catch {
      return null;
    }
  },
  /** -1 = can't open (password protected / broken) */
  pdfPageCount: async (uri: string): Promise<number> => {
    try {
      return native ? await native.pdfPageCount(uri) : -1;
    } catch {
      return -1;
    }
  },
  renderPdfPage: async (uri: string, page: number, width: number, stamp: number): Promise<PreviewPic | null> => {
    try {
      return native ? await native.renderPdfPage(uri, page, Math.round(width), stamp) : null;
    } catch {
      return null;
    }
  },
  previewImage: async (uri: string, maxPx: number, stamp: number): Promise<PreviewPic | null> => {
    try {
      return native ? await native.previewImage(uri, Math.round(maxPx), stamp) : null;
    } catch {
      return null;
    }
  },
  findDuplicates: async (roots: string[]): Promise<DocEntry[][] | null> => {
    try {
      return native ? await native.findDuplicates(roots) : [];
    } catch {
      return null;
    }
  },
  renameDocument: (uri: string, name: string) => safe(() => native!.renameDocument(uri, name), null),
  deleteDocument: (uri: string) => safe(() => native!.deleteDocument(uri), false),
  shareDocuments: (uris: string[], mimes: string[]) => safe(() => native!.shareDocuments(uris, mimes), false),
  copyIntoFolder: async (src: string, treeUri: string, name: string, mime: string): Promise<string | null> => {
    try {
      return native ? await native.copyIntoFolder(src, treeUri, name, mime) : null;
    } catch {
      return null;
    }
  },
  /** Opens Google's document scanner. Throws with a Hebrew message if it isn't available. */
  createFolder: async (parentUri: string, name: string): Promise<string | null> => {
    try {
      return native ? await native.createFolder(parentUri, name) : null;
    } catch {
      return null;
    }
  },
  /** Copies a document into a local file (recycle bin). Bytes copied, or -1. */
  copyToFile: async (src: string, dest: string): Promise<number> => {
    try {
      return native ? await native.copyToFile(src, dest) : -1;
    } catch {
      return -1;
    }
  },
  /** The folder a document is in (usable as a folder uri), or null. */
  documentParent: (uri: string) => safe(() => native!.documentParent(uri), null),
  /** True on Wi-Fi / an unmetered network. */
  isUnmetered: () => safe(() => native!.isUnmetered(), false),
  uploadToSession: async (src: string, sessionUrl: string, mime: string): Promise<{ status: number; body: string }> => {
    try {
      return native ? await native.uploadToSession(src, sessionUrl, mime) : { status: 0, body: 'לא זמין' };
    } catch (e: any) {
      return { status: 0, body: String(e?.message ?? e) };
    }
  },
  /** A password-protected copy of a PDF in the cache (file:// uri), or null. */
  protectPdf: async (src: string, password: string, name: string): Promise<string | null> => {
    try {
      return native ? await native.protectPdf(src, password, name) : null;
    } catch {
      return null;
    }
  },
  // ---------- 1.56.0: 🧹 cleaning the phone ----------
  phoneStorage: () => safe(() => native!.phoneStorage(), { total: 0, free: 0 }),
  cleanMedia: async (kind: 'image' | 'video'): Promise<CleanMedia[]> => {
    try {
      return native ? JSON.parse(await native.cleanMedia(kind)) : [];
    } catch {
      return [];
    }
  },
  cleanAnalyze: async (uris: string[]): Promise<CleanAnalysis[]> => {
    try {
      return native ? JSON.parse(await native.cleanAnalyze(uris)) : [];
    } catch {
      return [];
    }
  },
  cleanFingerprints: async (uris: string[]): Promise<Record<string, string>> => {
    try {
      return native ? await native.cleanFingerprints(uris) : {};
    } catch {
      return {};
    }
  },
  cleanThumb: async (uri: string, px: number): Promise<string | null> => {
    try {
      return native ? await native.cleanThumb(uri, px) : null;
    } catch {
      return null;
    }
  },
  hasAllFilesAccess: () => safe(() => native!.hasAllFilesAccess(), false),
  openAllFilesAccess: () => safe(() => native!.openAllFilesAccess(), undefined),
  cleanFiles: async (): Promise<CleanFile[]> => {
    try {
      return native ? JSON.parse(await native.cleanFiles()) : [];
    } catch {
      return [];
    }
  },
  // ---------- 1.60.0 ----------
  hasUsageAccess: () => safe(() => native!.hasUsageAccess(), false),
  openUsageAccess: () => safe(() => native!.openUsageAccess(), undefined),
  cleanApps: async (): Promise<CleanApp[]> => {
    try {
      return native ? JSON.parse(await native.cleanApps()) : [];
    } catch {
      return [];
    }
  },
  uninstallApp: (pkg: string) => safe(() => native!.uninstallApp(pkg), false),
  cleanJunk: async (): Promise<CleanFile[]> => {
    try {
      return native ? JSON.parse(await native.cleanJunk()) : [];
    } catch {
      return [];
    }
  },
  cleanThumbB64: async (src: string, px: number): Promise<string | null> => {
    try {
      return native ? await native.cleanThumbB64(src, px) : null;
    } catch {
      return null;
    }
  },
  cleanMoveFiles: async (from: string[], to: string[]): Promise<boolean[]> => {
    try {
      return native ? await native.cleanMoveFiles(from, to) : from.map(() => false);
    } catch {
      return from.map(() => false);
    }
  },
  cleanCompressPhotos: async (uris: string[]): Promise<number> => {
    try {
      return native ? await native.cleanCompressPhotos(uris) : 0;
    } catch {
      return 0;
    }
  },
  cleanMotionScan: async (uris: string[]): Promise<{ u: string; v: number }[]> => {
    try {
      return native ? JSON.parse(await native.cleanMotionScan(uris)) : [];
    } catch {
      return [];
    }
  },
  cleanMotionStrip: async (uris: string[]): Promise<number> => {
    try {
      return native ? await native.cleanMotionStrip(uris) : 0;
    } catch {
      return 0;
    }
  },
  cleanFaceScores: async (uris: string[]): Promise<Record<string, number>> => {
    try {
      return native ? await native.cleanFaceScores(uris) : {};
    } catch {
      return {};
    }
  },
  cleanTextLines: async (uris: string[]): Promise<Record<string, number>> => {
    try {
      return native ? await native.cleanTextLines(uris) : {};
    } catch {
      return {};
    }
  },
  cleanWidgetUpdate: () => safe(() => native!.cleanWidgetUpdate(), undefined),
  /** saved bytes (0 = not smaller), -1 = failed */
  cleanVideo: async (uri: string, startMs: number, endMs: number, shrink: boolean): Promise<number> => {
    try {
      return native ? await native.cleanVideo(uri, startMs, endMs, shrink) : -1;
    } catch {
      return -1;
    }
  },
  cleanRequestWrite: async (uris: string[]): Promise<boolean> => {
    try {
      return native ? await native.cleanRequestWrite(uris) : false;
    } catch {
      return false;
    }
  },
  cleanFileThumb: async (path: string, px: number): Promise<string | null> => {
    try {
      return native ? await native.cleanFileThumb(path, px) : null;
    } catch {
      return null;
    }
  },
  /** 1.57.0: opens a file from Downloads / WhatsApp in an app of the user's choice (player, gallery…). */
  cleanOpenFile: async (path: string): Promise<boolean> => {
    try {
      return native ? await native.cleanOpenFile(path) : false;
    } catch {
      return false;
    }
  },
  cleanDeleteFiles: async (paths: string[]): Promise<number> => {
    try {
      return native ? await native.cleanDeleteFiles(paths) : 0;
    } catch {
      return 0;
    }
  },
  /** Photos / videos to the phone's trash; Android shows one confirmation. True when the user allowed it. */
  cleanTrashMedia: async (uris: string[]): Promise<boolean> => {
    try {
      return native ? await native.cleanTrashMedia(uris) : false;
    } catch {
      return false;
    }
  },
  /** 1.51.0: a PDF with only these pages (0-based, in this order). dest = write into that document; null = new file. */
  pdfKeepPages: async (src: string, pages: number[], dest: string | null): Promise<string | null> => {
    try {
      return native ? await native.pdfKeepPages(src, pages, dest) : null;
    } catch {
      return null;
    }
  },
  /** 1.51.0: a copy with a diagonal "copy" text burnt into every page. */
  watermarkDoc: async (src: string, mime: string, text: string, name: string): Promise<{ uri: string; mime: string } | null> => {
    try {
      return native ? await native.watermarkDoc(src, mime, text, name) : null;
    } catch {
      return null;
    }
  },
  setFullBrightness: (on: boolean) => safe(() => native!.setFullBrightness(on), undefined),
  /** Long-press on the app icon: [[id, label], …]. */
  setDocShortcuts: (items: [string, string][]) => safe(() => native!.setDocShortcuts(items), undefined),
  getInitialDocShortcut: (): string | null => safe(() => native!.getInitialDocShortcut(), null),
  addDocShortcutListener: (cb: (id: string) => void) =>
    safe(() => native!.addListener('onDocShortcut', (e) => cb(e.id)), { remove() {} }),
  scanDocument: async (quality = 'normal', pageLimit = 30): Promise<{ uri: string; pages: number } | null> => {
    if (!native) throw new Error('לא זמין במכשיר הזה');
    return native.scanDocument(quality, pageLimit);
  },
  compressForShare: async (uri: string, mime: string, name: string) => {
    try {
      return native ? await native.compressForShare(uri, mime, name) : null;
    } catch {
      return null;
    }
  },
  /** Text of a scan / picture, read on the phone (Hebrew + English). null = couldn't read. */
  readText: async (uri: string, mime: string, maxPages = 1): Promise<string | null> => {
    try {
      return native ? await native.readText(uri, mime, maxPages) : null;
    } catch {
      return null;
    }
  },
  cardOnePage: async (uri: string): Promise<string | null> => {
    try {
      return native ? await native.cardOnePage(uri) : null;
    } catch {
      return null;
    }
  },
  signPdf: async (src: string, page: number, png: string, x: number, y: number, w: number): Promise<string | null> => {
    try {
      return native ? await native.signPdf(src, page, png, x, y, w) : null;
    } catch {
      return null;
    }
  },
  moveDocument: async (src: string, srcParent: string, destFolder: string): Promise<MoveResult> => {
    try {
      return native ? await native.moveDocument(src, srcParent, destFolder) : { status: 'failed', error: 'לא זמין' };
    } catch (e: any) {
      return { status: 'failed', error: String(e?.message ?? e) };
    }
  },
  /** Speech to text (Hebrew): text, "" if cancelled, null if speech input isn't available. */
  listen: async (prompt: string): Promise<string | null> => {
    try {
      return native ? await native.listen(prompt) : null;
    } catch {
      return null;
    }
  },
  pickContact: async (): Promise<{ name: string; phone: string } | null> => {
    try {
      return native ? await native.pickContact() : null;
    } catch {
      return null;
    }
  },
  rotatePdf: async (uri: string, degrees: number): Promise<boolean> => {
    try {
      return native ? await native.rotatePdf(uri, degrees) : false;
    } catch {
      return false;
    }
  },
  /** A new PDF (in the cache) with page i turned by degrees[i]; the source is left as it is. */
  rotatePdfPages: async (uri: string, degrees: number[]): Promise<string | null> => {
    try {
      return native ? await native.rotatePdfPages(uri, degrees) : null;
    } catch {
      return null;
    }
  },
  /** Sets upside-down (Hebrew) scan pages right, by reading them both ways. uri = null: nothing turned. */
  uprightScan: async (uri: string): Promise<UprightResult> => {
    try {
      return native ? await native.uprightScan(uri) : { uri: null, turned: 0, diag: 'אין מודול' };
    } catch (e: any) {
      return { uri: null, turned: 0, diag: 'שגיאה: ' + String(e?.message ?? e) };
    }
  },
  /**
   * One PDF from PDFs and images, in order. With overwrite: written over that document (returns it);
   * otherwise a new file in the cache (returns its uri). Null on failure.
   */
  combinePdf: async (uris: string[], mimes: string[], quality: string, overwrite: string | null = null): Promise<string | null> => {
    try {
      return native ? await native.combinePdf(uris, mimes, quality, overwrite) : null;
    } catch {
      return null;
    }
  },
  getInitialSharedFiles: async (): Promise<SharedFile[]> => {
    try {
      return native ? await native.getInitialSharedFiles() : [];
    } catch {
      return [];
    }
  },
  addSharedFilesListener: (cb: (files: SharedFile[]) => void) =>
    safe(() => native!.addListener('onSharedFiles', (e) => cb(e.files ?? [])), { remove() {} }),
  getSoundTitle: (uri: string | null) => safe(() => native!.getSoundTitle(uri), 'ברירת מחדל'),
  pickSound: async (current: string | null, title: string) => {
    try {
      return native ? await native.pickSound(current, title) : null;
    } catch {
      return null;
    }
  },
  stopAlarm: () => safe(() => native!.stopAlarm(), undefined),
  canUseFullScreenIntent: () => safe(() => native!.canUseFullScreenIntent(), false),
  openFullScreenIntentSettings: () => safe(() => native!.openFullScreenIntentSettings(), undefined),
  // 1.64.0: "display over other apps" – the alarm screen opens even while the phone is in use
  canDrawOverlays: () => safe(() => native!.canDrawOverlays(), false),
  openOverlaySettings: () => safe(() => native!.openOverlaySettings(), undefined),
  isIgnoringBatteryOptimizations: () => safe(() => native!.isIgnoringBatteryOptimizations(), false),
  requestIgnoreBatteryOptimizations: () => safe(() => native!.requestIgnoreBatteryOptimizations(), undefined),
  openAutoStartSettings: () => safe(() => native!.openAutoStartSettings(), false),
  openAppSettings: () => safe(() => native!.openAppSettings(), undefined),
  appVersion: () => safe(() => native!.appVersion(), { name: '', code: 0 }),
  canInstallApps: () => safe(() => native!.canInstallApps(), false),
  openInstallAppsSettings: () => safe(() => native!.openInstallAppsSettings(), false),
  installApk: (contentUri: string) => safe(() => native!.installApk(contentUri), false),
  getInitialSharedText: () => safe(() => native!.getInitialSharedText(), null),
  audioDuration: (src: string) => safe(() => native!.audioDuration(src), 0),
  /** Cuts [startMs,endMs] with optional fade-in; throws a Hebrew message on failure. */
  audioWaveform: async (src: string, buckets: number): Promise<{ peaks: number[]; durationMs: number } | null> => {
    try {
      return native ? await native.audioWaveform(src, buckets) : null;
    } catch {
      return null;
    }
  },
  makeRingtone: (
    src: string,
    startMs: number,
    endMs: number,
    fadeMs: number,
    fadeOutMs: number,
    id: string,
    name: string
  ) => {
    if (!native) return Promise.reject(new Error('לא זמין במכשיר הזה'));
    return native.makeRingtone(src, startMs, endMs, fadeMs, fadeOutMs, id, name);
  },
  renameRingtone: (mediaUri: string | null, name: string) => safe(() => native!.renameRingtone(mediaUri, name), undefined),
  deleteRingtone: (path: string | null, mediaUri: string | null) =>
    safe(() => native!.deleteRingtone(path, mediaUri), undefined),
  /** Plays [startMs,endMs]; fades are measured from fadeBaseMs (the selection start) and endMs. */
  previewAudio: (src: string, startMs: number, endMs: number, fadeBaseMs: number, fadeMs = 0, fadeOutMs = 0) =>
    safe(() => {
      native!.previewAudio(src, startMs, endMs, fadeBaseMs, fadeMs, fadeOutMs);
      return true;
    }, false),
  previewPosition: () => safe(() => native!.previewPosition(), -1),
  stopPreview: () => safe(() => native!.stopPreview(), undefined),
  canWriteSettings: () => safe(() => native!.canWriteSettings(), false),
  openWriteSettings: () => safe(() => native!.openWriteSettings(), undefined),
  openSoundSettings: () => safe(() => native!.openSoundSettings(), undefined),
  setPhoneRingtone: (mediaUri: string, type: 'call' | 'notification' | 'alarm') =>
    safe(() => native!.setPhoneRingtone(mediaUri, type), false),
  addSharedTextListener: (cb: (text: string) => void) =>
    safe(() => native!.addListener('onSharedText', (e) => cb(e.text)), { remove() {} }),
};
