import { GeoAlarm } from '../modules/geo-alarm';
import { daysSummary, parseHHMM, parseYMD } from './pickers';
import { cancelRing, scheduleReminder, taskRingId } from './rings';
import { Task, loadTasks, localDateString, saveTasks } from './storage';

/**
 * Recurring tasks. A task repeats by one of:
 *  - repeatDays:     week days (0 = Sunday)          "כל יום שלישי"
 *  - repeatMonthDay: day of the month (1–31)         "כל חודש ב-10"
 *  - repeatEvery:    every N days                    "כל 3 ימים", "כל שבועיים"
 *  - repeatYearDate: every year on MM-DD             "כל שנה"
 * When it is checked off it moves to the next date instead of being done.
 */
export type RepeatFields = Pick<Task, 'repeatDays' | 'repeatMonthDay' | 'repeatEvery' | 'repeatYearDate'>;

export const hasRepeat = (t: RepeatFields) => !!(t.repeatDays?.length || t.repeatMonthDay || t.repeatEvery || t.repeatYearDate);

export const noRepeat: RepeatFields = { repeatDays: undefined, repeatMonthDay: undefined, repeatEvery: undefined, repeatYearDate: undefined };

export function addDaysYMD(ymd: string, n: number): string {
  const d = parseYMD(ymd) ?? new Date();
  d.setDate(d.getDate() + n);
  return localDateString(d);
}

/** The given day of the month in (year, month), clamped to the month's last day. */
function monthDate(y: number, m: number, day: number) {
  const last = new Date(y, m + 1, 0).getDate();
  return new Date(y, m, Math.min(day, last));
}

/** First date strictly after `from` (or on it, with inclusive) on which the task repeats. */
export function nextRepeatDue(t: RepeatFields, from: string, inclusive = false): string {
  const start = inclusive ? addDaysYMD(from, -1) : from;
  if (t.repeatDays?.length) {
    for (let i = 1; i <= 7; i++) {
      const cand = addDaysYMD(start, i);
      const d = parseYMD(cand);
      if (d && t.repeatDays.includes(d.getDay())) return cand;
    }
    return addDaysYMD(start, 7);
  }
  if (t.repeatMonthDay) {
    const s = parseYMD(start) ?? new Date();
    let c = monthDate(s.getFullYear(), s.getMonth(), t.repeatMonthDay);
    if (localDateString(c) <= start) c = monthDate(s.getFullYear(), s.getMonth() + 1, t.repeatMonthDay);
    return localDateString(c);
  }
  if (t.repeatYearDate) {
    const [mm, dd] = t.repeatYearDate.split('-').map(Number);
    const y = (parseYMD(start) ?? new Date()).getFullYear();
    let c = monthDate(y, mm - 1, dd);
    if (localDateString(c) <= start) c = monthDate(y + 1, mm - 1, dd);
    return localDateString(c);
  }
  if (t.repeatEvery) return inclusive ? from : addDaysYMD(from, t.repeatEvery);
  return addDaysYMD(from, 1);
}

/** MM-DD of a date (YYYY-MM-DD) – the anchor of a yearly task. */
export const yearDateOf = (ymd: string) => ymd.slice(5, 10);

export function repeatSummary(t: RepeatFields): string {
  if (t.repeatDays?.length) return daysSummary(t.repeatDays);
  if (t.repeatMonthDay) return `כל ${t.repeatMonthDay} בחודש`;
  if (t.repeatYearDate) {
    const [mm, dd] = t.repeatYearDate.split('-').map(Number);
    return `כל שנה ב-${dd}/${mm}`;
  }
  if (t.repeatEvery === 1) return 'כל יום';
  if (t.repeatEvery === 2) return 'כל יומיים';
  if (t.repeatEvery === 7) return 'כל שבוע';
  if (t.repeatEvery === 14) return 'כל שבועיים';
  if (t.repeatEvery) return `כל ${t.repeatEvery} ימים`;
  return '';
}

/**
 * "✓ הפעם" (1.29.3): a recurring task is done for this occurrence only – it moves to its next date
 * and remembers that it was done today (the row shows "✓ בוצע הפעם · הבא: …" until tomorrow).
 */
export function doneThisTime(t: Task, today: string): Task {
  const due = nextRepeatDue(t, t.due && t.due > today ? t.due : today);
  return {
    ...t,
    due,
    subtasks: (t.subtasks ?? []).map((s) => ({ ...s, done: false })),
    onceDone: { day: today, prevDue: t.due },
  };
}

/** Undo of "✓ הפעם" on the same day: back to the date it had. */
export function undoDoneThisTime(t: Task): Task {
  return { ...t, due: t.onceDone?.prevDue ?? t.due, onceDone: undefined };
}

export const doneThisTimeToday = (t: Task, today: string) => hasRepeat(t) && t.onceDone?.day === today;

/** Reminder time of a task on a date (YYYY-MM-DD), 0 when it has none. */
function reminderAt(t: Task, ymd: string): number {
  if (!t.reminderTime) return 0;
  const [h, m] = parseHHMM(t.reminderTime);
  const d = parseYMD(ymd);
  if (!d) return 0;
  d.setHours(h, m, 0, 0);
  return d.getTime();
}

export async function scheduleTaskReminder(t: Task) {
  cancelRing(taskRingId(t.id));
  if (t.done || !t.reminder || !t.due || !t.reminderTime) return;
  if (hasRepeat(t)) return scheduleRepeatReminder(t);
  const at = reminderAt(t, t.due);
  if (!at) return;
  await scheduleReminder({
    id: taskRingId(t.id),
    title: `משימה: ${t.title}`,
    body: t.notes || 'הגיע הזמן לבצע את המשימה',
    silent: t.reminderMode === 'silent',
    once: { at },
  });
}

const QUEUE_LEN = 30;

/**
 * 1.50.1: a recurring task rings on EVERY occurrence, also when the last one wasn't checked off (before,
 * the next reminder was set only by "✓ בוצע הפעם", so an unchecked task went silent). An overdue task
 * stays overdue in the list but rings on its next occurrence; the phone gets the following 30 occurrences
 * and sets the next one by itself each time it rings (the app re-fills the list whenever it opens).
 */
async function scheduleRepeatReminder(t: Task) {
  const now = Date.now();
  let due = t.due!;
  for (let i = 0; i < 2000 && reminderAt(t, due) <= now; i++) due = nextRepeatDue(t, due);
  const occ: { due: string; at: number }[] = [];
  for (let i = 0; i < QUEUE_LEN + 1; i++) {
    const at = reminderAt(t, due);
    if (!at) return;
    occ.push({ due, at });
    due = nextRepeatDue(t, due);
  }
  await scheduleReminder({
    id: taskRingId(t.id),
    title: `משימה: ${t.title}`,
    body: t.notes || 'הגיע הזמן לבצע את המשימה',
    silent: t.reminderMode === 'silent',
    once: { at: occ[0].at },
    task: { id: t.id, due: occ[0].due, nextAt: occ[1].at, queue: occ.slice(1) },
  });
}

/** Every day, or nearly (א–ה, א–ו): meals, medicine… */
export const isDaily = (t: RepeatFields) => t.repeatEvery === 1 || (t.repeatDays?.length ?? 0) >= 5;

/**
 * 1.68.0: a daily task that wasn't checked off starts afresh on the next day instead of staying "overdue"
 * (yesterday's lunch can't be done today). Weekly, monthly and yearly tasks do stay overdue.
 */
export function rollDaily(t: Task, day: string): Task {
  if (t.done || !t.due || t.due >= day || !isDaily(t)) return t;
  return { ...t, due: nextRepeatDue(t, day, true), subtasks: (t.subtasks ?? []).map((s) => ({ ...s, done: false })) };
}

/**
 * Applies "✓ בוצע הפעם" pressed on reminders while the app was closed. Only when the task is still on
 * that occurrence (not already checked in the app). Then daily tasks move on to today (see rollDaily).
 * Returns true when tasks changed.
 */
export async function applyRemindersDone(): Promise<boolean> {
  const marks = GeoAlarm.takeDoneTasks();
  const tasks = await loadTasks();
  const today = localDateString();
  const marked = new Set<string>();
  let changed = false;
  const next = tasks.map((t) => {
    const m = marks.find((x) => x.taskId === t.id);
    let out = t;
    // 1.50.1: also from a later occurrence's reminder while the task is still on an older (missed) date
    if (m && !t.done && hasRepeat(t) && t.due && t.due <= m.due) {
      marked.add(t.id);
      // 1.68.0: counted for the day of that reminder – pressed yesterday, today's occurrence still rings
      out = doneThisTime(t, m.due < today ? m.due : today);
    }
    out = rollDaily(out, today);
    if (out !== t) changed = true;
    return out;
  });
  if (!changed) return false;
  await saveTasks(next);
  for (const t of next) if (marked.has(t.id)) await scheduleTaskReminder(t);
  return true;
}

/** After a restore (1.68.0): every reminder is set again; a one-time reminder whose hour passed stays silent. */
export async function restoreTaskReminders(tasks: Task[]) {
  for (const t of tasks) {
    if (t.done || !t.reminder || !t.due) continue;
    if (hasRepeat(t) || reminderAt(t, t.due) > Date.now()) await scheduleTaskReminder(t).catch(() => {});
  }
}

/**
 * On every app start (since 1.50.1): re-schedule recurring tasks' reminders – revives ones that went silent
 * and refills the list of upcoming occurrences the phone keeps.
 */
export async function upgradeRepeatReminders() {
  const tasks = await loadTasks();
  for (const t of tasks) if (!t.done && hasRepeat(t) && t.reminder) await scheduleTaskReminder(t).catch(() => {});
}
