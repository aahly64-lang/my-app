import { PermissionsAndroid, Platform } from 'react-native';
import { CalendarEvent, CalendarEventInput, GeoAlarm, PhoneCalendar } from '../modules/geo-alarm';
import { DOC_META_KEY, DocMeta, TASKS_KEY, Task, loadDocMeta, loadTasks, onStorageSave, readJson, storageReadFailed, writeJson } from './storage';
import { hasRepeat } from './repeat';

/**
 * Google Calendar, through the phone's own calendar (the phone syncs it with Google):
 *  - tasks with a date become events in one chosen calendar (no alert of their own: the app already rings),
 *    repeating tasks as repeating events, done tasks get a ✓, deleted tasks are removed;
 *  - optionally, documents' expiry dates as all-day events;
 *  - the user's meetings are read back for the tasks tab and the morning summary.
 * One way for tasks: moving an event in Google Calendar does not change the task.
 */

export interface CalendarConfig {
  /** write tasks into the calendar */
  enabled: boolean;
  /** the calendar the tasks are written into */
  writeCalId?: string;
  /** show meetings from these calendars in the app */
  showMeetings: boolean;
  showCalIds: string[];
  /** documents' expiry dates as all-day events */
  docsExpiry: boolean;
}

const pad = (n: number) => String(n).padStart(2, '0');
const CFG_KEY = '@avi_calendar_v1';
const MAP_KEY = '@avi_calendar_map_v1';

interface MapRec {
  id: string; // event id
  cal: string; // calendar id it was written to
  h: string; // what was written (to skip unchanged ones)
}
interface SyncMap {
  tasks: Record<string, MapRec>;
  docs: Record<string, MapRec>;
}

export const DEFAULT_CALENDAR: CalendarConfig = { enabled: false, showMeetings: false, showCalIds: [], docsExpiry: false };

export const loadCalendarConfig = async () => ({ ...DEFAULT_CALENDAR, ...((await readJson<CalendarConfig>(CFG_KEY)) ?? {}) });
export async function saveCalendarConfig(c: CalendarConfig) {
  await writeJson(CFG_KEY, c);
  syncCalendarNow();
}
const loadMap = async () => (await readJson<SyncMap>(MAP_KEY)) ?? { tasks: {}, docs: {} };
const saveMap = (m: SyncMap) => writeJson(MAP_KEY, m);

/** Asks for the calendar permission (read + write). True when both were given. */
export async function requestCalendarPermission(): Promise<boolean> {
  if (Platform.OS !== 'android') return false;
  try {
    const r = await PermissionsAndroid.requestMultiple([
      PermissionsAndroid.PERMISSIONS.READ_CALENDAR,
      PermissionsAndroid.PERMISSIONS.WRITE_CALENDAR,
    ]);
    return (
      r[PermissionsAndroid.PERMISSIONS.READ_CALENDAR] === PermissionsAndroid.RESULTS.GRANTED &&
      r[PermissionsAndroid.PERMISSIONS.WRITE_CALENDAR] === PermissionsAndroid.RESULTS.GRANTED
    );
  } catch {
    return false;
  }
}

export const calendarAllowed = () => GeoAlarm.calendarPermission();

/** Calendars on the phone; Google accounts' own calendars first. */
export function phoneCalendars(): PhoneCalendar[] {
  return GeoAlarm.listCalendars().sort(
    (a, b) => Number(b.google) - Number(a.google) || Number(b.primary) - Number(a.primary) || a.name.localeCompare(b.name)
  );
}

// ---------------------------------------------------------------- tasks / documents -> events

const BYDAY = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const SOURCE = 'נוצר באפליקציה "יומן ושולחן עבודה"';

function ymdParts(ymd: string) {
  const [y, m, d] = ymd.split('-').map(Number);
  return { y, m, d };
}

function taskEvent(t: Task, calId: string): CalendarEventInput | null {
  if (!t.due) return null;
  const { y, m, d } = ymdParts(t.due);
  if (!y || !m || !d) return null;
  const time = t.reminder && t.reminderTime ? t.reminderTime : '';
  let start: number;
  let end: number;
  if (time) {
    const [hh, mm] = time.split(':').map(Number);
    start = new Date(y, m - 1, d, hh || 0, mm || 0, 0, 0).getTime();
    end = start + 30 * 60_000;
  } else {
    start = Date.UTC(y, m - 1, d);
    end = start + 86_400_000;
  }
  let rrule = '';
  if (hasRepeat(t)) {
    if (t.repeatDays?.length) rrule = `FREQ=WEEKLY;BYDAY=${[...t.repeatDays].sort().map((x) => BYDAY[x] ?? 'SU').join(',')}`;
    else if (t.repeatMonthDay) rrule = `FREQ=MONTHLY;BYMONTHDAY=${t.repeatMonthDay}`;
    else if (t.repeatEvery) rrule = `FREQ=DAILY;INTERVAL=${t.repeatEvery}`;
    else if (t.repeatYearDate) rrule = 'FREQ=YEARLY';
  }
  const notes = [t.notes?.trim(), ...(t.subtasks ?? []).map((s) => `${s.done ? '✓' : '•'} ${s.title}`), SOURCE]
    .filter(Boolean)
    .join('\n');
  return { calId, title: `${t.done ? '✓ ' : ''}${t.title}`, notes, start, end, allDay: !time, rrule };
}

function docEvent(name: string, m: DocMeta, calId: string): CalendarEventInput | null {
  if (!m.expiry || m.archived) return null;
  const { y, m: mo, d } = ymdParts(m.expiry);
  if (!y || !mo || !d) return null;
  const start = Date.UTC(y, mo - 1, d);
  return {
    calId,
    title: `📄 פג תוקף: ${name.replace(/\.[^.]+$/, '')}`,
    notes: [m.note?.trim(), SOURCE].filter(Boolean).join('\n'),
    start,
    end: start + 86_400_000,
    allDay: true,
    rrule: m.renewYearly ? 'FREQ=YEARLY' : '',
  };
}

/** Writes the wanted events, updates the changed ones, removes the ones no longer wanted. */
function reconcile(wanted: Map<string, CalendarEventInput>, recs: Record<string, MapRec>): boolean {
  let changed = false;
  for (const [key, rec] of Object.entries(recs)) {
    const want = wanted.get(key);
    if (!want || want.calId !== rec.cal) {
      GeoAlarm.deleteCalendarEvent(rec.id);
      delete recs[key];
      changed = true;
    }
  }
  for (const [key, ev] of wanted) {
    const h = JSON.stringify(ev);
    const rec = recs[key];
    if (rec && rec.h === h) continue;
    const id = GeoAlarm.upsertCalendarEvent({ ...ev, eventId: rec?.id });
    if (id) {
      recs[key] = { id, cal: ev.calId, h };
      changed = true;
    }
  }
  return changed;
}

let running = false;
let again = false;

/** Brings the calendar in line with the tasks and documents (safe to call often). */
export async function syncCalendarNow() {
  if (storageReadFailed()) return; // an unread task list would look like "everything was deleted"
  if (running) {
    again = true;
    return;
  }
  running = true;
  try {
    do {
      again = false;
      await syncOnce();
    } while (again);
  } finally {
    running = false;
  }
}

async function syncOnce() {
  const cfg = await loadCalendarConfig();
  const perm = GeoAlarm.calendarPermission();
  if (!perm.write) return;
  const map = await loadMap();
  const cal = cfg.enabled ? cfg.writeCalId : undefined;

  const wantTasks = new Map<string, CalendarEventInput>();
  if (cal) {
    const tasks = await loadTasks();
    // done tasks stay (with ✓) for a week, then drop out of the calendar
    const cutoff = Date.now() - 7 * 86_400_000;
    for (const t of tasks) {
      if (t.done && (t.doneAt ?? 0) < cutoff) continue;
      const ev = taskEvent(t, cal);
      if (ev) wantTasks.set(t.id, ev);
    }
  }
  const wantDocs = new Map<string, CalendarEventInput>();
  if (cal && cfg.docsExpiry) {
    const meta = await loadDocMeta();
    for (const [uri, m] of Object.entries(meta)) {
      const ev = docEvent(m.name, m, cal);
      if (ev) wantDocs.set(uri, ev);
    }
  }
  const a = reconcile(wantTasks, map.tasks);
  const b = reconcile(wantDocs, map.docs);
  if (a || b) await saveMap(map);
}

let timer: ReturnType<typeof setTimeout> | null = null;
/** Follows saves of the tasks and the documents' details (debounced). */
onStorageSave((key) => {
  if (key !== TASKS_KEY && key !== DOC_META_KEY) return;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    syncCalendarNow().catch(() => {});
  }, 1200);
});

// ---------------------------------------------------------------- events -> app

/** The user's meetings between two times (from the calendars chosen to show), without the app's own events. */
export async function loadMeetings(from: number, to: number): Promise<CalendarEvent[]> {
  const cfg = await loadCalendarConfig();
  if (!cfg.showMeetings || !cfg.showCalIds.length) return [];
  if (!GeoAlarm.calendarPermission().read) return [];
  const map = await loadMap();
  const ours = new Set([...Object.values(map.tasks), ...Object.values(map.docs)].map((r) => r.id));
  const list = await GeoAlarm.calendarEvents(cfg.showCalIds, from, to);
  const fromDay = localYmd(new Date(from));
  const toDay = localYmd(new Date(to));
  // all-day events are stored at UTC midnight, so they "touch" the day before here: keep them by their own date
  return list.filter((e) => !ours.has(e.eventId) && (!e.allDay || (eventYmd(e) >= fromDay && eventYmd(e) < toDay)));
}

const localYmd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** The day (YYYY-MM-DD) an event belongs to, in the phone's time. */
export function eventYmd(e: CalendarEvent): string {
  if (!e.allDay) return localYmd(new Date(e.start));
  const d = new Date(e.start);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

export const eventTime = (e: CalendarEvent) => {
  if (e.allDay) return 'כל היום';
  const s = new Date(e.start);
  const en = new Date(e.end);
  return `${pad(s.getHours())}:${pad(s.getMinutes())}–${pad(en.getHours())}:${pad(en.getMinutes())}`;
};
