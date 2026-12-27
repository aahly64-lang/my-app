// ✨ Claude / ChatGPT ↔ the app (1.31.0).
// The phone keeps a copy of its tasks, notes and alarms in the user's own free Supabase project
// (Edge Function "board", see supabase/functions/board). Claude and ChatGPT connect to the same
// function as an MCP server; their changes wait there until the phone takes them (on open, every
// minute while open, ~15 min in the background, or at once with a push) and can be undone.
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  ALARMS_KEY,
  AlarmClock,
  EXERCISES_KEY,
  Exercise,
  WORKOUT_LOG_KEY,
  WorkoutEntry,
  loadExercises,
  loadNutrition,
  loadWorkoutLog,
  saveExercises,
  saveWorkoutLog,
  STORAGE_KEY,
  StickyNote,
  TASKS_KEY,
  TASK_LISTS_KEY,
  Task,
  loadAlarmClocks,
  loadBoard,
  loadTaskLists,
  loadTasks,
  localDateString,
  onStorageSave,
  saveAlarmClocks,
  saveBoard,
  saveTasks,
} from './storage';
import { alarmNextAt, alarmRingId, cancelRing, scheduleAlarmClock, scheduleReminder, setRingSource, taskRingId } from './rings';
import { GeoAlarm } from '../modules/geo-alarm';
import { DOC_META_KEY, DocMeta, loadDocFolders, loadDocMeta, saveDocMeta, newId } from './storage';
import { loadDocText } from './docText';
import { titleFields } from './noteTitle';
import { displayYMD } from './pickers';
import { doneThisTime, hasRepeat, nextRepeatDue, repeatSummary, scheduleTaskReminder } from './repeat';
import { WorkoutPlan, loadPlans, saveActivePlanId, savePlans } from './workoutPlan';
import { refreshMorning } from './morning';
import { activeMinutes, daySum, goalFor, isTrainingDay, loadStepsSettings, stepsKcal, stepsKm, stepsMinutes, strideCm, sureDays, walksOf } from './steps';
import { loadCoachSets } from './coach/store';
import { profileOf } from './coach/profiles';
import { loadTransit } from './transitStore';
import { weekLines } from './leaveAt';
import { applyCleanCommand, cleanSnapshot, markCleanDirty, restoreTrash } from './clean/aiClean';

export const AI_LINK_BASE = 'https://nuceplkxlbtezwslhumj.supabase.co/functions/v1/board';
const CFG_KEY = '@avi_ailink_v1';
const UNDO_KEY = '@avi_ailink_undo_v1';

export interface AiLinkConfig {
  enabled?: boolean;
  key?: string;
  allowWrite?: boolean;
  lastSync?: number;
  lastError?: string;
  pushToken?: string | null;
  /** results of applied changes, sent with the next sync */
  results?: { id: number; result: string }[];
  /** changes applied while the app was in the background: the screens must re-read storage */
  bgChanged?: AiChanged;
  /** 📄 documents too (1.35.0): details + text read on the phone, never the files; off by default */
  docs?: boolean;
  /** signature of the documents last sent (they are sent again only when something changed) */
  docsSig?: string;
  docsAt?: number;
  /** 🧹 the cleaner too (1.61.0): numbers + lists, and the AI may clean; off by default */
  clean?: boolean;
  /** 👀 small pictures of the cleaning candidates for the AI (needs clean); off by default */
  cleanThumbs?: boolean;
  cleanSig?: string;
  cleanAt?: number;
  cleanThumbSig?: string;
  /** 🚌 home, work and the saved trips (1.67.0), so that the AI can plan from home; off by default */
  transit?: boolean;
}
export interface AiChanged {
  tasks?: boolean;
  notes?: boolean;
  alarms?: boolean;
  fitness?: boolean; // exercises, workout journal, workout plan (1.33.0)
  docs?: boolean; // documents' details (1.35.0)
}
/** One applied change, kept for "↩ בטל". before = the item before (null = it was new). */
interface UndoEntry {
  kind: 'task' | 'note' | 'alarm' | 'exercise' | 'workout' | 'plan' | 'doc' | 'clean'; // clean = a file in the app trash (1.61.0)
  id: string;
  before: unknown | null;
}
export interface AiNotice {
  batch: number;
  source: string;
  lines: string[];
  undo: UndoEntry[];
  shown?: boolean;
}

export const loadAiLink = async (): Promise<AiLinkConfig> => {
  try {
    return JSON.parse((await AsyncStorage.getItem(CFG_KEY)) ?? '{}') ?? {};
  } catch {
    return {};
  }
};
// not through writeJson: these saves must not start another sync
const saveCfg = (c: AiLinkConfig) => AsyncStorage.setItem(CFG_KEY, JSON.stringify(c)).catch(() => {});
export async function updateAiLink(p: Partial<AiLinkConfig>): Promise<AiLinkConfig> {
  const next = { ...(await loadAiLink()), ...p };
  await saveCfg(next);
  return next;
}

export const mcpUrl = (key: string) => `${AI_LINK_BASE}/mcp/${key}`;

function timeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Jerusalem';
  } catch {
    return 'Asia/Jerusalem';
  }
}

async function post(path: string, body: unknown, key?: string): Promise<any> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 20000);
  try {
    const r = await fetch(AI_LINK_BASE + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(key ? { 'x-board-key': key } : {}) },
      body: JSON.stringify(body),
      signal: ctl.signal,
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(r.status === 401 ? 'המפתח לא מוכר בשרת – לחץ "🔄 החלף מפתח".' : j?.error || `שגיאת שרת (${r.status})`);
    return j;
  } finally {
    clearTimeout(t);
  }
}

/** A new personal key from the server (random, 32 bytes). */
export async function registerAiLink(): Promise<string> {
  const j = await post('/app/register', {});
  if (!j?.key) throw new Error('לא התקבל מפתח מהשרת.');
  return j.key as string;
}

/** Forgets everything of this key in the cloud (switch off / replace key). */
export async function resetAiLinkCloud(key: string) {
  await post('/app/sync', { reset: true }, key);
}

// ------------------------------------------------------------------ what is shared

const pad = (n: number) => String(n).padStart(2, '0');
const hhmm = (h: number, m: number) => `${pad(h)}:${pad(m)}`;
const localStamp = (at: number) => {
  const d = new Date(at);
  return `${localDateString(d)} ${hhmm(d.getHours(), d.getMinutes())}`;
};

/** 🚌 Only what the user saved: never the phone's position. */
async function transitSnapshot() {
  const { places, saved: trips } = ((await loadTransit()) ?? {}) as { places?: any; saved?: any };
  const known = (['home', 'work'] as const).flatMap((name) => {
    const p = places?.[name];
    return p && Number.isFinite(p.lat) && Number.isFinite(p.lon) ? [{ name, label: String(p.name), lat: p.lat, lon: p.lon }] : [];
  });
  const saved = (Array.isArray(trips) ? trips : [])
    .filter((t: any) => t?.from?.name && t?.to?.name)
    .map((t: any) => ({ from: t.from.name, to: t.to.name, fixed: t.fixed ? { weekdays: t.fixed.days, time: t.fixed.time } : undefined }));
  return [
    { id: 'places', places: known },
    { id: 'trips', trips: saved },
    { id: 'leave', lines: await weekLines() },
  ];
}

async function snapshot(cfg: AiLinkConfig) {
  const lists = await loadTaskLists();
  const listName = new Map(lists.map((l) => [l.id, l.name]));
  const tasks = (await loadTasks()).map((t) => ({
    id: t.id,
    title: t.title,
    notes: t.notes || undefined,
    done: t.done,
    doneAt: t.doneAt ? localDateString(new Date(t.doneAt)) : undefined,
    due: t.due,
    time: t.reminder && t.reminderTime ? t.reminderTime : undefined,
    star: t.star || undefined,
    list: t.list ? listName.get(t.list) : undefined,
    repeat: hasRepeat(t) ? repeatSummary(t) : undefined,
    subtasks: t.subtasks?.length ? t.subtasks.map((s) => ({ title: s.title, done: s.done })) : undefined,
    contact: t.contact?.name || t.contact?.phone ? t.contact : undefined,
    documents: t.docs?.length ? t.docs.map((d) => d.name) : undefined,
  }));
  const board = await loadBoard();
  // locked notes and the recycle bin are never shared
  const notes = (board?.notes ?? [])
    .filter((n) => !n.locked && !n.deletedAt)
    .map((n) => ({
      id: n.id,
      title: n.title,
      text: n.body,
      pinned: n.pinned || undefined,
      done: n.done || undefined,
      updatedAt: n.updatedAt,
      reminder: n.scheduleEnabled && n.scheduleTime ? `${n.scheduleDate ?? ''} ${n.scheduleTime}`.trim() : undefined,
    }));
  const alarms = (await loadAlarmClocks()).map((a) => {
    const at = a.enabled ? alarmNextAt(a) : 0;
    return {
      id: a.id,
      label: a.label,
      time: hhmm(a.hour, a.minute),
      days: a.days,
      date: a.date,
      enabled: a.enabled,
      everyOtherWeek: a.everyOtherWeek || undefined,
      nap: a.nap || undefined,
      nextRing: at ? localStamp(at) : undefined,
      phoneClockBackup: a.backupLabel || undefined,
    };
  });
  // 📡 1.62.0: the ring log and alarm health, so Claude / ChatGPT can see what happened at night
  const rs = GeoAlarm.ringStatus();
  const ringlog = rs
    ? [
        {
          id: 'status',
          read_at: localStamp(Date.now()),
          exact_alarm_permission: rs.exact,
          rings_stored: rs.count,
          next_ring: rs.nextAt ? `${rs.nextLabel} – ${localStamp(rs.nextAt)}` : null,
          android_next_alarm: rs.systemNextAt ? localStamp(rs.systemNextAt) : null,
          next_registered_with_android: !rs.exact || !rs.nextAt || (rs.systemNextAt > 0 && rs.systemNextAt <= rs.nextAt),
          full_screen_permission: GeoAlarm.canUseFullScreenIntent(),
          battery_unrestricted: GeoAlarm.isIgnoringBatteryOptimizations(),
          force_stops_not_seen: GeoAlarm.appKills().map((k) => localStamp(k.at)),
          log_newest_first: rs.log.slice(0, 120),
        },
      ]
    : [];
  // fitness (1.33.0): exercises, the workout journal (newest 3000 entries) and the workout plan
  const exList = await loadExercises();
  const exById = new Map(exList.map((e) => [e.id, e]));
  const exercise = exList.map((e) => ({ id: e.id, name: e.name, en: e.en || undefined, group: e.group || undefined, restSec: e.restSec || undefined }));
  const workout = (await loadWorkoutLog())
    .slice()
    .sort((x, y) => y.date.localeCompare(x.date))
    .slice(0, 3000)
    .map((w) => ({
      id: w.id,
      date: w.date,
      exerciseId: w.exerciseId,
      exercise: exById.get(w.exerciseId)?.name ?? '?',
      group: exById.get(w.exerciseId)?.group || undefined,
      sets: w.sets.map((x) => ({ reps: x.reps, weight: x.weight, warmup: x.warmup || undefined, feel: x.feel })),
      note: w.note || undefined,
    }));
  // every plan (tab) from 1.38.0: id, tab name, days, its calendar
  const plan = (await loadPlans()).map((p) => ({ id: p.id, name: p.name, days: p.days, schedule: p.schedule ?? undefined }));
  // 👣 steps (1.40.0): per day, per hour for the last 14 days, and the walk-mode walks.
  // 1.49.0: every day the phone keeps (the server keeps history and skips unchanged days), with the same
  // km / calories / minutes / goal the app shows, and an "activity" profile for the AI's activity tools.
  const st = GeoAlarm.stepsState();
  const ss = await loadStepsSettings();
  const walkRecs = GeoAlarm.walkHistory();
  const logDates = new Set((await loadWorkoutLog()).map((w) => w.date));
  const allPlans = await loadPlans();
  const sure = sureDays(st, ss); // what the app's screen shows: without steps during rides (1.68.0)
  const recent = localDateString(new Date(Date.now() - 14 * 86400000));
  const step = st?.started
    ? Object.entries(st.days)
        .sort((x, y) => y[0].localeCompare(x[0]))
        .slice(0, 800)
        .map(([date, hours]) => {
          const steps = daySum(hours);
          const walked = daySum(sure[date]);
          const dw = walksOf(walkRecs, date);
          const floors = dw.reduce((a, w) => a + Math.max(0, w.floors ?? 0), 0);
          const training = isTrainingDay(date, logDates, allPlans);
          return {
            id: date,
            date,
            steps,
            goal: goalFor(ss, training),
            training_day: training,
            hours: date >= recent ? hours : undefined,
            in_ride: steps - walked || undefined,
            km: Math.round(stepsKm(walked, ss) * 100) / 100,
            active_kcal: stepsKcal(walked, ss),
            active_min: activeMinutes(sure[date], dw),
            walk_min: stepsMinutes(walked),
            floors: floors > 0 ? floors : undefined,
          };
        })
    : [];
  const walk = walkRecs
    .slice(-100)
    .map((w) => ({
      id: String(w.start),
      start: localStamp(w.start),
      minutes: Math.round((w.end - w.start) / 60000),
      steps: w.steps,
      km: Math.round(w.distanceM) / 1000,
      cadence: w.cadence || undefined,
      kind: w.kind || undefined,
      run: w.run || undefined,
      floors: w.floors && w.floors > 0 ? w.floors : undefined,
      brisk_min: w.briskMs ? Math.round(w.briskMs / 60000) : undefined,
      km_splits_sec: w.splits?.length ? w.splits.map((ms) => Math.round(ms / 1000)) : undefined,
    }));
  // resting calories need weight, height and age from 🥗 תזונה (Mifflin-St Jeor, as in "⚖️ מאזן קלוריות")
  const np = (await loadNutrition().catch(() => null))?.profile;
  const bw = Number(np?.w) || ss.weightKg;
  const bh = Number(np?.h) || ss.heightCm;
  const age = Number(np?.age);
  const activity = st?.started
    ? [
        {
          id: 'profile',
          goal: ss.goal,
          goal_training: ss.goalTraining && ss.goalTraining >= 100 ? ss.goalTraining : undefined,
          goal_rest: ss.goalRest && ss.goalRest >= 100 ? ss.goalRest : undefined,
          weekly_target: ss.weeklyTarget || undefined,
          stride_cm: strideCm(ss),
          weight_kg: ss.weightKg || undefined,
          height_cm: ss.heightCm || undefined,
          bmr_kcal: bw && bh && age ? Math.round(10 * bw + 6.25 * bh - 5 * age + (np?.sex === 'f' ? -161 : 5)) : undefined,
          first_day: Object.keys(st.days).sort()[0],
          app_version: '1.49.0',
        },
      ]
    : [];
  // 🎯 AI coach (1.45.0): analysed sets – numbers only (reps, score, what was found), never pictures
  const coach = (await loadCoachSets()).slice(0, 300).map((x) => ({
    id: x.id,
    date: localDateString(new Date(x.at)),
    time: localStamp(x.at),
    exercise: x.name || profileOf(x.ex).he,
    source: x.source === 'video' ? 'gallery video' : 'live camera',
    reps: x.hold ? undefined : x.reps.length,
    full_reps: x.hold ? undefined : x.full,
    partial_reps: x.hold ? undefined : x.partial || undefined,
    hold_sec: x.hold ? Math.round(x.hold.ms / 1000) : undefined,
    hold_good_form_sec: x.hold ? Math.round(x.hold.goodMs / 1000) : undefined,
    technique_score: x.score ?? undefined,
    goal: x.goal || undefined,
    avg_rep_sec: x.hold ? undefined : Math.round(x.avgRepMs / 100) / 10,
    found: [...x.issues.map((i) => `${i.label} (reps ${i.reps.join(',')})`), ...(x.hold?.issues ?? []).map((i) => `${i.label} (${Math.round(i.ms / 1000)} s)`), ...x.notes],
    weight: x.weight,
    saved_in_log: !!x.entryId,
  }));
  return { task: tasks, list: lists.map((l) => ({ id: l.id, name: l.name })), note: notes, alarm: alarms, exercise, workout, plan, step, walk, coach, activity, ringlog, transit: cfg.transit ? await transitSnapshot() : [] };
}

// ------------------------------------------------------------------ documents (1.35.0)
// Only details and the text the phone itself read from scans (docText.ts) – never the files.
// Locked documents and the personal file (ID, passport, license…) are never sent.

const DOC_IDS_KEY = '@avi_ailink_docids_v1';
const DOC_TEXT_MAX = 4000;
const DOCS_EVERY_MS = 30 * 60000; // a full re-check of the folders at most every half hour
let docsDirty = true; // details changed on the phone → send again

function hash32(s: string, seed: number) {
  let h = seed;
  for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}
/** short, stable id for a document (its address on the phone is long and private) */
const docId = (uri: string) => 'd' + hash32(uri, 7) + hash32(uri, 1009);
// same reminder id and text as DocsTab.tsx (scheduleExpiry), so the two never ring twice
function docRingHash(s: string) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(16);
}
async function scheduleDocExpiry(uri: string, meta: DocMeta) {
  const id = `doc:${docRingHash(uri)}`;
  cancelRing(id);
  if (!meta.expiry || !meta.remindDays || meta.archived) return;
  const [y, m, d] = meta.expiry.split('-').map(Number);
  const at = new Date(y, m - 1, d - meta.remindDays, 9, 0, 0).getTime();
  if (at <= Date.now()) return;
  await scheduleReminder({
    id,
    title: meta.renewYearly ? `🔁 חידוש שנתי: ${meta.name}` : `⏰ תוקף מסמך: ${meta.name}`,
    body: `התוקף מסתיים ב-${displayYMD(meta.expiry)} (בעוד ${meta.remindDays} ימים)`,
    silent: false,
    once: { at },
  }).catch(() => false);
}

type DocRef = { uri: string; name: string; mime: string };
async function loadDocIds(): Promise<Record<string, DocRef>> {
  try {
    return JSON.parse((await AsyncStorage.getItem(DOC_IDS_KEY)) ?? '{}') ?? {};
  } catch {
    return {};
  }
}

/** The documents to send, or undefined when nothing changed since the last time. */
async function docsSnapshot(cfg: AiLinkConfig): Promise<{ items: any[]; sig: string } | undefined> {
  if (!cfg.docs) return cfg.docsSig ? { items: [], sig: '' } : undefined; // turned off → wipe the cloud copy once
  if (!docsDirty && cfg.docsSig && cfg.docsAt && Date.now() - cfg.docsAt < DOCS_EVERY_MS) return undefined;
  const roots = await loadDocFolders();
  if (!roots.length) return { items: [], sig: 'none' };
  const meta = await loadDocMeta();
  const text = await loadDocText();
  const folderName = new Map(roots.map((f) => [f.uri, f.name]));
  const all = (await GeoAlarm.searchDocuments(roots.map((f) => f.uri), '.', 3000)).filter((d) => !d.isDir);
  const ids: Record<string, DocRef> = {};
  const items: any[] = [];
  for (const d of all) {
    const m = meta[d.uri];
    if (m?.locked || m?.personal) continue;
    const id = docId(d.uri);
    ids[id] = { uri: d.uri, name: d.name, mime: d.mime };
    const t = text[d.uri]?.t;
    items.push({
      id,
      name: d.name,
      folder: d.folder || (d.treeUri ? folderName.get(d.treeUri) : undefined),
      type: d.mime.includes('pdf') ? 'pdf' : d.mime.split('/')[0],
      size_kb: Math.round(d.size / 1024),
      modified: d.modified ? localDateString(new Date(d.modified)) : undefined,
      expiry: m?.expiry,
      remind_days: m?.expiry ? m.remindDays : undefined,
      renew_yearly: m?.renewYearly || undefined,
      tags: m?.tags?.length ? m.tags : undefined,
      note: m?.note || undefined,
      fav: m?.fav || undefined,
      archived: m?.archived || undefined,
      text: t ? t.slice(0, DOC_TEXT_MAX) : undefined,
    });
  }
  await AsyncStorage.setItem(DOC_IDS_KEY, JSON.stringify(ids)).catch(() => {});
  docsDirty = false;
  const body = JSON.stringify(items);
  const sig = items.length + ':' + body.length + ':' + hash32(body, 3);
  if (sig === cfg.docsSig) {
    await updateAiLink({ docsAt: Date.now() });
    return undefined;
  }
  return { items, sig };
}

// ------------------------------------------------------------------ applying the AI's changes

interface Command {
  id: number;
  action: string;
  args: any;
  source?: string;
}

const DAYS = ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'ש׳'];
const daysText = (d: number[]) => (d.length ? ' · ' + d.map((x) => DAYS[x]).join(' ') : '');

/** 1.54.0: alarm changes made here are written to the ring log as coming from Claude / ChatGPT. */
async function apply(cmds: Command[]): Promise<{ results: { id: number; result: string }[]; changed: AiChanged; notices: AiNotice[] }> {
  setRingSource('Claude/ChatGPT');
  try {
    return await applyCommands(cmds);
  } finally {
    setRingSource('');
  }
}

async function applyCommands(cmds: Command[]): Promise<{ results: { id: number; result: string }[]; changed: AiChanged; notices: AiNotice[] }> {
  let tasks = await loadTasks();
  const lists = await loadTaskLists();
  const board = (await loadBoard()) ?? {};
  let notes: StickyNote[] = board.notes ?? [];
  let alarms = await loadAlarmClocks();
  let exercises = await loadExercises();
  let wlog = await loadWorkoutLog();
  let plans: WorkoutPlan[] | null = null; // loaded on the first save_workout_plan
  let planShown: string | null = null;
  let docMeta: Record<string, DocMeta> | null = null;
  const docExpiry: string[] = [];
  const today = localDateString();
  const changed: AiChanged = {};
  /** adds the exercises a command brings along (by name: an existing one is reused); returns new id → real id */
  const addExercises = (list: any[] | undefined, n: AiNotice) => {
    const idOf = new Map<string, string>();
    for (const e of list ?? []) {
      const same = exercises.find((x) => x.name.trim() === String(e.name).trim());
      if (same) {
        idOf.set(e.id, same.id);
        continue;
      }
      const ex: Exercise = { id: e.id, name: String(e.name), en: e.en || undefined, group: e.group || undefined, createdAt: Date.now() };
      exercises = [...exercises, ex];
      idOf.set(e.id, ex.id);
      n.undo.push({ kind: 'exercise', id: ex.id, before: null });
      changed.fitness = true;
    }
    return idOf;
  };
  const results: { id: number; result: string }[] = [];
  const bySource = new Map<string, AiNotice>();
  const toSchedule: { tasks: Task[]; alarms: AlarmClock[]; cancel: string[] } = { tasks: [], alarms: [], cancel: [] };

  for (const c of cmds) {
    const a = c.args ?? {};
    const src = c.source || 'Claude';
    const n = bySource.get(src) ?? { batch: Date.now() + c.id, source: src, lines: [], undo: [] };
    bySource.set(src, n);
    let line = '';
    if (c.action === 'clean_up' || c.action === 'manage_clean_rules') {
      // 🧹 1.61.0: the cleaner (aiClean.ts) – its own result text for the AI
      try {
        const r = await applyCleanCommand(c, false);
        if (r.line) n.lines.push(r.line);
        for (const id of r.trash ?? []) n.undo.push({ kind: 'clean', id, before: null });
        results.push({ id: c.id, result: r.result.slice(0, 280) });
      } catch (e: any) {
        results.push({ id: c.id, result: 'failed: ' + (e?.message ?? e) });
      }
      continue;
    }
    try {
      if (c.action === 'create_task') {
        if (tasks.some((t) => t.id === a.id)) throw new Error('כבר קיימת');
        const rep = { repeatDays: a.repeatDays?.length ? a.repeatDays : undefined, repeatEvery: a.repeatEvery || undefined, repeatMonthDay: a.repeatMonthDay || undefined };
        const due = hasRepeat(rep) ? nextRepeatDue(rep, a.due ?? today, true) : a.due ?? (a.time ? today : undefined);
        const list = a.list ? lists.find((l) => l.name === a.list) ?? lists.find((l) => l.name.includes(a.list) || a.list.includes(l.name)) : undefined;
        const minOrder = tasks.reduce((m, t) => Math.min(m, t.order), 0);
        const t: Task = {
          id: a.id,
          title: String(a.title),
          notes: a.notes || undefined,
          done: false,
          createdAt: Date.now(),
          order: minOrder - 1,
          star: !!a.star,
          due,
          ...rep,
          reminder: !!a.time,
          reminderTime: a.time || undefined,
          subtasks: [],
          list: list?.id,
        };
        tasks = [t, ...tasks];
        toSchedule.tasks.push(t);
        n.undo.push({ kind: 'task', id: t.id, before: null });
        changed.tasks = true;
        line = `➕ משימה: ${t.title}${due ? ` (${due.split('-').reverse().slice(0, 2).join('/')}${a.time ? ' ' + a.time : ''})` : ''}`;
      } else if (c.action === 'complete_task') {
        const t = tasks.find((x) => x.id === a.task_id);
        if (!t) throw new Error('המשימה לא נמצאה');
        if (t.done) throw new Error('כבר בוצעה');
        const upd: Task = hasRepeat(t) ? doneThisTime(t, today) : { ...t, done: true, doneAt: Date.now() };
        tasks = tasks.map((x) => (x.id === t.id ? upd : x));
        if (upd.done) toSchedule.cancel.push(taskRingId(t.id));
        else toSchedule.tasks.push(upd);
        n.undo.push({ kind: 'task', id: t.id, before: t });
        changed.tasks = true;
        line = `✓ בוצעה: ${t.title}`;
      } else if (c.action === 'create_note') {
        if (notes.some((x) => x.id === a.id)) throw new Error('כבר קיים');
        const note: StickyNote = { id: a.id, ...titleFields(String(a.title ?? ''), String(a.text ?? '')), body: String(a.text ?? ''), updatedAt: new Date().toISOString(), pinned: !!a.pinned };
        notes = [note, ...notes];
        n.undo.push({ kind: 'note', id: note.id, before: null });
        changed.notes = true;
        line = `📝 פתק: ${note.title || note.body.slice(0, 40)}`;
      } else if (c.action === 'create_alarm') {
        if (alarms.some((x) => x.id === a.id)) throw new Error('כבר קיים');
        const [h, m] = String(a.time).split(':').map(Number);
        const al: AlarmClock = {
          id: a.id,
          label: a.label ?? '',
          hour: h,
          minute: m,
          days: Array.isArray(a.days) ? a.days : [],
          date: a.days?.length ? undefined : a.date || undefined,
          enabled: true,
          snoozeEnabled: true,
          snoozeMin: 10,
          snoozeCount: 3,
        };
        alarms = [...alarms, al];
        toSchedule.alarms.push(al);
        n.undo.push({ kind: 'alarm', id: al.id, before: null });
        changed.alarms = true;
        line = `⏰ שעון חדש: ${a.time}${al.label ? ' ' + al.label : ''}${daysText(al.days)}`;
      } else if (c.action === 'update_alarm') {
        const old = alarms.find((x) => x.id === a.alarm_id);
        if (!old) throw new Error('השעון לא נמצא');
        const al: AlarmClock = { ...old };
        if (a.time) [al.hour, al.minute] = String(a.time).split(':').map(Number);
        if (a.label !== undefined) al.label = a.label;
        if (Array.isArray(a.days)) al.days = a.days;
        if (a.date !== undefined) al.date = a.date || undefined;
        if (al.days.length) al.date = undefined;
        if (typeof a.enabled === 'boolean') al.enabled = a.enabled;
        if (al.enabled && !old.enabled) al.skipNext = undefined;
        alarms = alarms.map((x) => (x.id === al.id ? al : x));
        toSchedule.alarms.push(al);
        n.undo.push({ kind: 'alarm', id: al.id, before: old });
        changed.alarms = true;
        const what =
          typeof a.enabled === 'boolean' && !a.time ? (a.enabled ? 'הודלק' : 'כובה') : `שונה ל-${hhmm(al.hour, al.minute)}${daysText(al.days)}`;
        line = `⏰ שעון ${old.label || hhmm(old.hour, old.minute)} ${what}`;
      } else if (c.action === 'delete_alarm') {
        const old = alarms.find((x) => x.id === a.alarm_id);
        if (!old) throw new Error('השעון לא נמצא');
        alarms = alarms.filter((x) => x.id !== old.id);
        toSchedule.cancel.push(alarmRingId(old.id));
        n.undo.push({ kind: 'alarm', id: old.id, before: old });
        changed.alarms = true;
        line = `🗑 נמחק שעון: ${hhmm(old.hour, old.minute)}${old.label ? ' ' + old.label : ''}`;
      } else if (c.action === 'create_exercise') {
        if (exercises.some((x) => x.id === a.id || x.name.trim() === String(a.name).trim())) throw new Error('כבר קיים');
        const ex: Exercise = { id: a.id, name: String(a.name), en: a.en || undefined, group: a.group || undefined, restSec: a.restSec || undefined, createdAt: Date.now() };
        exercises = [...exercises, ex];
        n.undo.push({ kind: 'exercise', id: ex.id, before: null });
        changed.fitness = true;
        line = `🏋️ תרגיל חדש: ${ex.name}${ex.group ? ` (${ex.group})` : ''}`;
      } else if (c.action === 'log_workout') {
        const idOf = addExercises(a.new_exercises, n);
        const exId = idOf.get(a.exercise_id) ?? a.exercise_id;
        const ex = exercises.find((x) => x.id === exId);
        if (!ex) throw new Error('התרגיל לא נמצא');
        const sets = (Array.isArray(a.sets) ? a.sets : []).map((x: any) => ({ reps: Number(x.reps) || 0, weight: x.weight || undefined, warmup: x.warmup || undefined }));
        const old = wlog.find((w) => w.id === a.id) ?? wlog.find((w) => w.exerciseId === ex.id && w.date === a.date);
        const entry: WorkoutEntry = old
          ? { ...old, sets: [...old.sets, ...sets], note: a.note ? (old.note ? old.note + '\n' + a.note : a.note) : old.note, at: Date.now() }
          : { id: a.id, date: a.date, exerciseId: ex.id, sets, note: a.note || undefined, at: Date.now() };
        wlog = old ? wlog.map((w) => (w.id === old.id ? entry : w)) : [...wlog, entry];
        n.undo.push({ kind: 'workout', id: entry.id, before: old ?? null });
        changed.fitness = true;
        const st = sets.map((x: any) => `${x.reps}${x.weight ? '×' + x.weight : ''}`).join(', ');
        line = `🏋️ ${ex.name} (${String(a.date).split('-').reverse().slice(0, 2).join('/')}): ${st}`;
      } else if (c.action === 'save_workout_plan') {
        // From 1.38.0 each plan is a tab: an id we have = replace that tab, a new id = a new tab.
        // (An older server always sends id 'plan' – the first time that is a new tab, then it replaces it.)
        if (!Array.isArray(a.days) || !a.days.length) throw new Error('תוכנית ריקה');
        addExercises(a.new_exercises, n);
        plans ??= await loadPlans();
        const id = String(a.id || newId());
        const old: WorkoutPlan | undefined = plans.find((p) => p.id === id);
        const name = String(a.name || '').trim().slice(0, 40) || old?.name || `תוכנית ${plans.length + 1}`;
        const next: WorkoutPlan = { id, name, days: a.days, schedule: a.schedule ?? null };
        n.undo.push({ kind: 'plan', id, before: old ?? null });
        plans = old ? plans.map((p) => (p.id === id ? next : p)) : [...plans, next];
        planShown = id;
        changed.fitness = true;
        line = `📋 ${old ? 'תוכנית אימון עודכנה' : 'תוכנית אימון חדשה'} "${name}": ${a.days.length} ימים${a.schedule ? ' (בלוח השנה)' : ''}`;
      } else if (c.action === 'update_document') {
        const ref = (await loadDocIds())[a.id];
        if (!ref) throw new Error('המסמך לא נמצא');
        docMeta ??= await loadDocMeta();
        const old = docMeta[ref.uri];
        if (old?.locked || old?.personal) throw new Error('מסמך נעול / תיק אישי');
        const m: DocMeta = { ...(old ?? { name: ref.name, mime: ref.mime }) };
        const what: string[] = [];
        if (a.expiry !== undefined) {
          if (a.expiry) {
            m.expiry = a.expiry;
            m.remindDays = a.remind_days ?? m.remindDays ?? 30;
            what.push(`תוקף ${String(a.expiry).split('-').reverse().join('/')}`);
          } else {
            m.expiry = undefined;
            m.remindDays = undefined;
            m.renewYearly = undefined;
            what.push('בלי תוקף');
          }
        } else if (a.remind_days !== undefined && m.expiry) {
          m.remindDays = a.remind_days;
          what.push(`תזכורת ${a.remind_days} ימים לפני`);
        }
        if (typeof a.renew_yearly === 'boolean') m.renewYearly = a.renew_yearly || undefined;
        if (Array.isArray(a.tags)) {
          m.tags = a.tags.length ? a.tags : undefined;
          what.push(`תגיות: ${a.tags.join(', ') || '—'}`);
        }
        if (a.note !== undefined) {
          m.note = a.note || undefined;
          what.push('הערה');
        }
        if (typeof a.fav === 'boolean') {
          m.fav = a.fav || undefined;
          what.push(a.fav ? '⭐' : 'בלי ⭐');
        }
        docMeta = { ...docMeta, [ref.uri]: m };
        if (a.expiry !== undefined || a.remind_days !== undefined) docExpiry.push(ref.uri);
        n.undo.push({ kind: 'doc', id: ref.uri, before: old ?? null });
        changed.docs = true;
        line = `📄 ${m.name || ref.name}: ${what.join(' · ')}`;
      } else throw new Error('פעולה לא מוכרת');
      n.lines.push(line);
      results.push({ id: c.id, result: 'ok' });
    } catch (e: any) {
      results.push({ id: c.id, result: 'failed: ' + (e?.message ?? e) });
    }
  }

  if (changed.tasks) await saveTasks(tasks);
  if (changed.notes) await saveBoard({ ...board, notes });
  if (changed.alarms) await saveAlarmClocks(alarms);
  if (changed.fitness) {
    await saveExercises(exercises);
    await saveWorkoutLog(wlog);
    if (plans) await putPlans(plans, planShown);
  }
  if (docMeta) {
    await saveDocMeta(docMeta);
    for (const uri of docExpiry) await scheduleDocExpiry(uri, docMeta[uri]);
    await refreshMorning().catch(() => {});
  }
  for (const id of toSchedule.cancel) cancelRing(id);
  for (const t of toSchedule.tasks) await scheduleTaskReminder(t).catch(() => {});
  for (const al of toSchedule.alarms) await scheduleAlarmClock(al).catch(() => 0);
  const notices = [...bySource.values()].filter((x) => x.lines.length);
  return { results, changed, notices };
}

/** Saves the plans (tabs) and their calendar; opens the tab that was just saved. */
async function putPlans(list: WorkoutPlan[], show?: string | null) {
  await savePlans(list);
  if (show) await saveActivePlanId(show);
  await refreshMorning().catch(() => {});
}

async function loadNotices(): Promise<AiNotice[]> {
  try {
    return JSON.parse((await AsyncStorage.getItem(UNDO_KEY)) ?? '[]') ?? [];
  } catch {
    return [];
  }
}
const saveNotices = (l: AiNotice[]) => AsyncStorage.setItem(UNDO_KEY, JSON.stringify(l.slice(-20))).catch(() => {});

/** Changes not yet shown to the user (marks them shown). */
export async function takeNewNotices(): Promise<AiNotice[]> {
  const all = await loadNotices();
  const fresh = all.filter((n) => !n.shown);
  if (fresh.length) await saveNotices(all.map((n) => ({ ...n, shown: true })));
  return fresh;
}

/** "↩ בטל": puts back what these changes replaced. */
export async function undoNotices(batches: number[]): Promise<AiChanged> {
  const all = await loadNotices();
  const picked = all.filter((n) => batches.includes(n.batch));
  let tasks = await loadTasks();
  const board = (await loadBoard()) ?? {};
  let notes = board.notes ?? [];
  let alarms = await loadAlarmClocks();
  let exercises = await loadExercises();
  let wlog = await loadWorkoutLog();
  let plans: WorkoutPlan[] | null = null;
  let docMeta: Record<string, DocMeta> | null = null;
  const changed: AiChanged = {};
  const entries = picked.flatMap((n) => n.undo).reverse();
  const cleanBack = entries.filter((u) => u.kind === 'clean').map((u) => u.id);
  if (cleanBack.length) {
    await restoreTrash(cleanBack);
    markCleanDirty();
  }
  for (const u of entries) {
    if (u.kind === 'clean') continue;
    if (u.kind === 'doc') {
      docMeta ??= await loadDocMeta();
      const next: Record<string, DocMeta> = { ...docMeta };
      if (u.before) next[u.id] = u.before as DocMeta;
      else delete next[u.id];
      docMeta = next;
      changed.docs = true;
    } else if (u.kind === 'exercise') {
      // only if nothing in the journal uses it by now
      if (!u.before && !wlog.some((w) => w.exerciseId === u.id)) exercises = exercises.filter((x) => x.id !== u.id);
      changed.fitness = true;
    } else if (u.kind === 'workout') {
      wlog = u.before ? wlog.map((w) => (w.id === u.id ? (u.before as WorkoutEntry) : w)) : wlog.filter((w) => w.id !== u.id);
      changed.fitness = true;
    } else if (u.kind === 'plan') {
      plans ??= await loadPlans();
      const b = u.before as any;
      if (b && Array.isArray(b.days) && b.days.length) {
        // (an undo saved by ≤1.37 has no id/name: it was the one plan)
        const back: WorkoutPlan = { id: u.id, name: b.name || 'התוכנית שלי', days: b.days, schedule: b.schedule ?? null };
        plans = plans.some((p) => p.id === u.id) ? plans.map((p) => (p.id === u.id ? back : p)) : [...plans, back];
      } else plans = plans.filter((p) => p.id !== u.id);
      changed.fitness = true;
    } else if (u.kind === 'task') {
      tasks = u.before ? (tasks.some((t) => t.id === u.id) ? tasks.map((t) => (t.id === u.id ? (u.before as Task) : t)) : [u.before as Task, ...tasks]) : tasks.filter((t) => t.id !== u.id);
      changed.tasks = true;
      cancelRing(taskRingId(u.id));
      if (u.before) await scheduleTaskReminder(u.before as Task).catch(() => {});
    } else if (u.kind === 'note') {
      notes = u.before ? notes.map((x) => (x.id === u.id ? (u.before as StickyNote) : x)) : notes.filter((x) => x.id !== u.id);
      changed.notes = true;
    } else {
      cancelRing(alarmRingId(u.id));
      alarms = u.before
        ? alarms.some((x) => x.id === u.id)
          ? alarms.map((x) => (x.id === u.id ? (u.before as AlarmClock) : x))
          : [...alarms, u.before as AlarmClock]
        : alarms.filter((x) => x.id !== u.id);
      if (u.before && (u.before as AlarmClock).enabled) await scheduleAlarmClock(u.before as AlarmClock).catch(() => 0);
      changed.alarms = true;
    }
  }
  if (changed.tasks) await saveTasks(tasks);
  if (changed.notes) await saveBoard({ ...board, notes });
  if (changed.alarms) await saveAlarmClocks(alarms);
  if (changed.fitness) {
    await saveWorkoutLog(wlog);
    await saveExercises(exercises);
    if (plans) await putPlans(plans);
  }
  if (docMeta) {
    await saveDocMeta(docMeta);
    for (const u of entries) if (u.kind === 'doc') await scheduleDocExpiry(u.id, docMeta[u.id] ?? ({ name: '', mime: '' } as DocMeta));
    await refreshMorning().catch(() => {});
  }
  await saveNotices(all.filter((n) => !batches.includes(n.batch)));
  return changed;
}

// ------------------------------------------------------------------ sync

let running: Promise<AiChanged> | null = null;

/** Sends the phone's copy and applies the AI's waiting changes. Never throws. */
export function syncAiLink(opts: { background?: boolean } = {}): Promise<AiChanged> {
  if (running) return running;
  running = (async () => {
    const total: AiChanged = {};
    let cfg = await loadAiLink();
    if (!cfg.enabled || !cfg.key) return total;
    try {
      for (let round = 0; round < 3; round++) {
        const results = cfg.results ?? [];
        const items: Record<string, any[]> = await snapshot(cfg);
        const docs = await docsSnapshot(cfg).catch(() => undefined);
        if (docs) items.doc = docs.items;
        const cl = await cleanSnapshot({ on: !!cfg.clean, thumbs: !!(cfg.clean && cfg.cleanThumbs), sig: cfg.cleanSig, at: cfg.cleanAt, thumbSig: cfg.cleanThumbSig }).catch(() => undefined);
        if (cl) Object.assign(items, cl.items);
        const j = await post(
          '/app/sync',
          { allowWrite: !!cfg.allowWrite, tz: timeZone(), items, results, ...(cfg.pushToken !== undefined ? { pushToken: cfg.pushToken } : {}) },
          cfg.key
        );
        cfg = await updateAiLink({
          results: [],
          lastSync: Date.now(),
          lastError: undefined,
          ...(docs ? { docsSig: docs.sig || undefined, docsAt: Date.now() } : {}),
          ...(cl ? { cleanSig: cl.sig || undefined, cleanAt: Date.now(), cleanThumbSig: cl.thumbSig || undefined } : {}),
        });
        const cmds: Command[] = Array.isArray(j?.commands) ? j.commands : [];
        if (!cmds.length) break;
        let out: { id: number; result: string }[];
        if (cfg.allowWrite) {
          const r = await apply(cmds);
          out = r.results;
          if (r.changed.tasks) total.tasks = true;
          if (r.changed.notes) total.notes = true;
          if (r.changed.alarms) total.alarms = true;
          if (r.changed.fitness) total.fitness = true;
          if (r.changed.docs) {
            total.docs = true;
            docsDirty = true;
          }
          if (r.notices.length) await saveNotices([...(await loadNotices()), ...r.notices]);
        } else {
          out = cmds.map((c) => ({ id: c.id, result: 'refused: changes are turned off in the app' }));
        }
        cfg = await updateAiLink({ results: out });
      }
      if (opts.background && (total.tasks || total.notes || total.alarms || total.fitness || total.docs)) {
        const prev = cfg.bgChanged ?? {};
        await updateAiLink({
          bgChanged: { tasks: prev.tasks || total.tasks, notes: prev.notes || total.notes, alarms: prev.alarms || total.alarms, fitness: prev.fitness || total.fitness, docs: prev.docs || total.docs },
        });
      }
    } catch (e: any) {
      await updateAiLink({ lastError: e?.name === 'AbortError' ? 'אין חיבור לשרת' : String(e?.message ?? e) });
    }
    return total;
  })().finally(() => {
    running = null;
  });
  return running;
}

/** Changes applied in the background since the last call (the screens re-read them). */
export async function takeBackgroundChanges(): Promise<AiChanged> {
  const cfg = await loadAiLink();
  if (!cfg.bgChanged) return {};
  await updateAiLink({ bgChanged: undefined });
  return cfg.bgChanged;
}

// The copy in the cloud follows the phone: a few seconds after tasks, notes, lists, alarms or fitness data are saved.
let timer: ReturnType<typeof setTimeout> | null = null;
const FOLLOW = new Set([TASKS_KEY, STORAGE_KEY, ALARMS_KEY, TASK_LISTS_KEY, EXERCISES_KEY, WORKOUT_LOG_KEY]);
onStorageSave((key) => {
  if (key === DOC_META_KEY) docsDirty = true;
  if (!FOLLOW.has(key) && key !== DOC_META_KEY) return;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    loadAiLink().then((c) => {
      if (c.enabled && c.key) syncAiLink().catch(() => {});
    });
  }, 4000);
});
