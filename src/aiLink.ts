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
import { alarmNextAt, alarmRingId, cancelRing, scheduleAlarmClock, taskRingId } from './rings';
import { doneThisTime, hasRepeat, nextRepeatDue, repeatSummary, scheduleTaskReminder } from './repeat';
import { loadPlanSchedule, loadWorkoutPlan, savePlanSchedule, saveWorkoutPlan } from './workoutPlan';
import { refreshMorning } from './morning';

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
}
export interface AiChanged {
  tasks?: boolean;
  notes?: boolean;
  alarms?: boolean;
  fitness?: boolean; // exercises, workout journal, workout plan (1.33.0)
}
/** One applied change, kept for "↩ בטל". before = the item before (null = it was new). */
interface UndoEntry {
  kind: 'task' | 'note' | 'alarm' | 'exercise' | 'workout' | 'plan';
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

async function snapshot() {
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
    };
  });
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
  const days = await loadWorkoutPlan();
  const plan = days?.length ? [{ id: 'plan', days, schedule: (await loadPlanSchedule()) ?? undefined }] : [];
  return { task: tasks, list: lists.map((l) => ({ id: l.id, name: l.name })), note: notes, alarm: alarms, exercise, workout, plan };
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

async function apply(cmds: Command[]): Promise<{ results: { id: number; result: string }[]; changed: AiChanged; notices: AiNotice[] }> {
  let tasks = await loadTasks();
  const lists = await loadTaskLists();
  const board = (await loadBoard()) ?? {};
  let notes: StickyNote[] = board.notes ?? [];
  let alarms = await loadAlarmClocks();
  let exercises = await loadExercises();
  let wlog = await loadWorkoutLog();
  let planOut: { days: any; schedule: any } | null = null;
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
        const note: StickyNote = { id: a.id, title: a.title ?? '', body: String(a.text ?? ''), updatedAt: new Date().toISOString(), pinned: !!a.pinned };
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
        if (!Array.isArray(a.days) || !a.days.length) throw new Error('תוכנית ריקה');
        addExercises(a.new_exercises, n);
        if (!n.undo.some((u) => u.kind === 'plan')) n.undo.push({ kind: 'plan', id: 'plan', before: planOut ?? { days: await loadWorkoutPlan(), schedule: await loadPlanSchedule() } });
        planOut = { days: a.days, schedule: a.schedule ?? null };
        changed.fitness = true;
        line = `📋 תוכנית אימון חדשה: ${a.days.length} ימים${a.schedule ? ' (בלוח השנה)' : ''}`;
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
    if (planOut) await putPlan(planOut);
  }
  for (const id of toSchedule.cancel) cancelRing(id);
  for (const t of toSchedule.tasks) await scheduleTaskReminder(t).catch(() => {});
  for (const al of toSchedule.alarms) await scheduleAlarmClock(al).catch(() => 0);
  const notices = [...bySource.values()].filter((x) => x.lines.length);
  return { results, changed, notices };
}

/** Saves a plan and its calendar schedule (a new plan clears the old schedule). */
async function putPlan(p: { days: any; schedule: any } | null) {
  if (!p?.days?.length) await saveWorkoutPlan(null);
  else {
    await saveWorkoutPlan(p.days);
    if (p.schedule) await savePlanSchedule(p.schedule);
  }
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
  let plan: { days: any; schedule: any } | null | undefined;
  const changed: AiChanged = {};
  const entries = picked.flatMap((n) => n.undo).reverse();
  for (const u of entries) {
    if (u.kind === 'exercise') {
      // only if nothing in the journal uses it by now
      if (!u.before && !wlog.some((w) => w.exerciseId === u.id)) exercises = exercises.filter((x) => x.id !== u.id);
      changed.fitness = true;
    } else if (u.kind === 'workout') {
      wlog = u.before ? wlog.map((w) => (w.id === u.id ? (u.before as WorkoutEntry) : w)) : wlog.filter((w) => w.id !== u.id);
      changed.fitness = true;
    } else if (u.kind === 'plan') {
      plan = (u.before as any) ?? null;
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
    if (plan !== undefined) await putPlan(plan);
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
        const j = await post(
          '/app/sync',
          { allowWrite: !!cfg.allowWrite, tz: timeZone(), items: await snapshot(), results, ...(cfg.pushToken !== undefined ? { pushToken: cfg.pushToken } : {}) },
          cfg.key
        );
        cfg = await updateAiLink({ results: [], lastSync: Date.now(), lastError: undefined });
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
          if (r.notices.length) await saveNotices([...(await loadNotices()), ...r.notices]);
        } else {
          out = cmds.map((c) => ({ id: c.id, result: 'refused: changes are turned off in the app' }));
        }
        cfg = await updateAiLink({ results: out });
      }
      if (opts.background && (total.tasks || total.notes || total.alarms || total.fitness)) {
        const prev = cfg.bgChanged ?? {};
        await updateAiLink({
          bgChanged: { tasks: prev.tasks || total.tasks, notes: prev.notes || total.notes, alarms: prev.alarms || total.alarms, fitness: prev.fitness || total.fitness },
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
  if (!FOLLOW.has(key)) return;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    loadAiLink().then((c) => {
      if (c.enabled && c.key) syncAiLink().catch(() => {});
    });
  }, 4000);
});
