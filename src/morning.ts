import * as Notifications from 'expo-notifications';
import { GeoAlarm } from '../modules/geo-alarm';
import { DocMeta, MorningConfig, Task, WorkoutEntry, loadDocMeta, loadMorning, loadTasks, loadWorkoutLog } from './storage';
import { eventTime, eventYmd, loadMeetings } from './calendarSync';
import type { CalendarEvent } from '../modules/geo-alarm';
import { rollDaily } from './repeat';
import { loadPlans, plannedInAll } from './workoutPlan';
import { daySum, fmtSteps, goalFor, isTrainingDay, loadStepsSettings, sureDays } from './steps';
import { fixedLines, leaveLines, meetingKey, taskKey } from './leaveAt';
import { morningCleanLines, recordFree } from './clean/stats';

// v2: no number on the app icon (a channel's badge setting can't be changed later)
const MORNING_CHANNEL = 'morning_v2';
const ids = Array.from({ length: 7 }, (_, i) => `morning-${i}`);

/** Documents show up in the summary from this many days before their expiry. */
const DOC_DAYS = 14;

const daysBetween = (fromYmd: string, toYmd: string) => {
  const t = (s: string) => {
    const [y, mo, d] = s.split('-').map(Number);
    return Date.UTC(y, mo - 1, d);
  };
  return Math.round((t(toYmd) - t(fromYmd)) / 86_400_000);
};

const expiryWords = (left: number) =>
  left < 0 ? `פג תוקף לפני ${-left} ימים` : left === 0 ? 'פג תוקף היום' : left === 1 ? 'פג תוקף מחר' : `פג תוקף בעוד ${left} ימים`;

const ymd = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/**
 * Morning summary: one notification per day for the next 7 days, each listing the open tasks due that day
 * (and overdue ones), plus documents whose expiry is close. Rebuilt whenever the tasks or the setting change, so the content stays current.
 */
export async function scheduleMorning(tasks: Task[], cfg: MorningConfig) {
  saveAgenda(tasks);
  for (const id of ids) await Notifications.cancelScheduledNotificationAsync(id).catch(() => {});
  if (!cfg.enabled) return;
  await Notifications.setNotificationChannelAsync(MORNING_CHANNEL, {
    name: 'סיכום בוקר',
    importance: Notifications.AndroidImportance.DEFAULT,
    showBadge: false,
  }).catch(() => {});
  const meta = await loadDocMeta().catch(() => ({} as Record<string, DocMeta>));
  const docs = Object.values(meta).filter((d) => !!d.expiry && !d.archived);
  const [h, m] = cfg.time.split(':').map(Number);
  const now = new Date();
  const meetings: CalendarEvent[] = await loadMeetings(
    new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime(),
    new Date(now.getFullYear(), now.getMonth(), now.getDate() + 8).getTime()
  ).catch(() => []);
  const weeklyDay = cfg.weeklyDay ?? 0;
  // 🚌 1.66.0: when to leave for a fixed trip, a task or a meeting (worked out ahead, see leaveAt.ts)
  const leave = await leaveLines().catch(() => new Map<string, string>());
  const trips = await fixedLines().catch(() => []);
  const leaveFor = (key: string) => (leave.has(key) ? ` · 🚌 ${leave.get(key)}` : '');
  const workouts: WorkoutEntry[] = weeklyDay >= 0 ? await loadWorkoutLog().catch(() => []) : [];
  // 🏋️ planned workout from the fitness calendar (1.33.0; every plan from 1.38.0)
  const plans = await loadPlans();
  // 👣 steps (1.40.0): yesterday's steps – only for a morning whose yesterday is already over
  const stepsNow = GeoAlarm.stepsState();
  const stepsSet = await loadStepsSettings().catch(() => null);
  const logDates = new Set((await loadWorkoutLog().catch(() => [] as WorkoutEntry[])).map((w) => w.date));
  const goalOf = (d: string) => (stepsSet ? goalFor(stepsSet, isTrainingDay(d, logDates, plans)) : 8000);
  const today = ymd(now);
  const stepsFor = (day: string, friday: boolean): string[] => {
    const days = stepsNow?.permission && stepsNow.started ? sureDays(stepsNow, stepsSet ?? {}) : null;
    const y = addDays(day, -1);
    if (!days || y >= today || !days[y]) return [];
    const n = daySum(days[y]);
    const g = goalOf(y);
    const out = [`👣 אתמול: ${fmtSteps(n)} צעדים${n >= g ? ' ✓' : ` (${Math.round((n / g) * 100)}% מהיעד)`}`];
    let streak = 0;
    for (let d = y; days[d] && daySum(days[d]) >= goalOf(d); d = addDays(d, -1)) streak++;
    if (streak >= 2) out[0] += ` · 🔥 ${streak} ימים ביעד`;
    // 📊 Friday (1.41.0): the 7 days before, compared with the 7 before them
    if (friday) {
      const sum = (from: number) => Array.from({ length: 7 }, (_, k) => daySum(days[addDays(day, -from - k)])).reduce((a, b) => a + b, 0);
      const week = sum(1);
      const prev = sum(8);
      const met = Array.from({ length: 7 }, (_, k) => addDays(day, -1 - k)).filter((d) => days[d] && daySum(days[d]) >= goalOf(d)).length;
      if (week) {
        const diff = prev ? Math.round(((week - prev) / prev) * 100) : 0;
        out.push(
          `📊 השבוע: ${fmtSteps(week)} צעדים · ממוצע ${fmtSteps(Math.round(week / 7))} ליום · ${met}/7 ימים ביעד${prev ? ` · ${diff >= 0 ? '+' : ''}${diff}% מהשבוע הקודם` : ''}`
        );
      }
    }
    return out;
  };
  // 🧹 1.59.0: free space forecast (nearest morning) + weekly "how much to clean"
  const freeNow = GeoAlarm.phoneStorage().free;
  await recordFree(freeNow).catch(() => {});
  let firstMorning = true;
  for (let i = 0; i < 7; i++) {
    const at = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i, h, m, 0, 0);
    if (at.getTime() <= now.getTime()) continue;
    const cleanLines = await morningCleanLines(freeNow, firstMorning, at.getDay() === weeklyDay).catch(() => [] as string[]);
    firstMorning = false;
    const day = ymd(at);
    const open = tasks.map((t) => rollDaily(t, day)).filter((t) => !t.done && t.due && t.due <= day);
    // documents whose expiry is within DOC_DAYS days of that morning (or passed in the last week)
    const expiring = docs
      .map((d) => ({ name: d.name.replace(/\.[^.]+$/, ''), left: daysBetween(day, d.expiry!) }))
      .filter((d) => d.left <= DOC_DAYS && d.left >= -7)
      .sort((a, b) => a.left - b.left);
    const dayMeetings = meetings.filter((e) => eventYmd(e) === day);
    const weekly = at.getDay() === weeklyDay ? weeklyLines(day, tasks.map((t) => rollDaily(t, day)), workouts, docs) : [];
    const gym = plannedInAll(day, plans).map((x) => `🏋️ היום: ${x.day.name}${plans.length > 1 ? ` (${x.plan.name})` : ''}`);
    const stepLines = stepsFor(day, at.getDay() === 5);
    // 💳 bills to pay within 3 days of that morning (or late) – 1.51.0
    const billLines = Object.values(meta)
      .filter((d) => d.bill && !d.bill.paid && d.bill.due && !d.archived && daysBetween(day, d.bill.due) <= 3)
      .sort((a, b) => (a.bill!.due! < b.bill!.due! ? -1 : 1))
      .slice(0, 3)
      .map((d) => {
        const left = daysBetween(day, d.bill!.due!);
        const when = left < 0 ? `באיחור של ${-left} ימים` : left === 0 ? 'היום' : left === 1 ? 'עד מחר' : `עד ${d.bill!.due!.slice(8, 10)}/${d.bill!.due!.slice(5, 7)}`;
        return `💳 ${d.name.replace(/\.[^.]+$/, '')}${d.bill!.amount ? ` ${d.bill!.amount.toLocaleString('he-IL')} ₪` : ''}: לשלם ${when}`;
      });
    const tripLines = trips.filter((t) => t.day === day).map((t) => `🚌 ${t.text}`);
    if (!tripLines.length && !open.length && !expiring.length && !dayMeetings.length && !weekly.length && !gym.length && !stepLines.length && !billLines.length && !cleanLines.length) continue;
    const late = open.filter((t) => t.due! < day).length;
    const sorted = [...open].sort((a, b) => Number(!!b.star) - Number(!!a.star) || (a.due! < b.due! ? -1 : 1));
    const lines = [...weekly, ...tripLines, ...gym, ...stepLines];
    lines.push(...dayMeetings.slice(0, 4).map((e) => `📅 ${e.allDay ? '' : eventTime(e).slice(0, 5) + ' '}${e.title}${leaveFor(meetingKey(e))}`));
    if (dayMeetings.length > 4) lines.push(`📅 ועוד ${dayMeetings.length - 4} פגישות`);
    lines.push(...sorted.slice(0, 6).map((t) => `${t.due! < day ? '🔴' : t.star ? '⭐' : '•'} ${t.title}${t.due === day ? leaveFor(taskKey(t)) : ''}`));
    if (sorted.length > 6) lines.push(`ועוד ${sorted.length - 6}…`);
    for (const d of expiring.slice(0, 3)) lines.push(`📄 ${d.name}: ${expiryWords(d.left)}`);
    if (expiring.length > 3) lines.push(`📄 ועוד ${expiring.length - 3} מסמכים`);
    lines.push(...billLines);
    lines.push(...cleanLines);
    const meet = dayMeetings.length ? ` · ${dayMeetings.length === 1 ? 'פגישה אחת' : `${dayMeetings.length} פגישות`}` : '';
    const title = open.length
      ? `☀️ ${open.length} משימות להיום${late ? ` (${late} באיחור)` : ''}${meet}`
      : dayMeetings.length
      ? `☀️ ${dayMeetings.length === 1 ? 'פגישה אחת היום' : `${dayMeetings.length} פגישות היום`}`
      : !expiring.length
      ? tripLines.length
        ? '🚌 הנסיעה של היום'
        : weekly.length
        ? '📊 סיכום שבועי'
        : gym.length
        ? '🏋️ אימון היום'
        : billLines.length
        ? '💳 חשבון לתשלום'
        : '👣 הצעדים של אתמול'
      : `☀️ ${expiring.length === 1 ? 'מסמך שתוקפו מסתיים' : `${expiring.length} מסמכים שתוקפם מסתיים`}`;
    await Notifications.scheduleNotificationAsync({
      identifier: ids[i],
      content: {
        title,
        body: lines.join('\n'),
      },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: at, channelId: MORNING_CHANNEL },
    }).catch(() => {});
  }
}

const addDays = (ymdStr: string, n: number) => {
  const [y, mo, d] = ymdStr.split('-').map(Number);
  return ymd(new Date(y, mo - 1, d + n, 12));
};
const count = (n: number, one: string, many: string) => (n === 1 ? one : `${n} ${many}`);

/**
 * Weekly summary (1.32.0), two lines at the top of that morning's summary: what was done in the 7 days
 * before, and what is waiting in the 7 days ahead. Empty when there is nothing to tell.
 */
function weeklyLines(day: string, tasks: Task[], workouts: WorkoutEntry[], docs: DocMeta[]): string[] {
  const from = addDays(day, -7);
  const to = addDays(day, 6);
  const inLast = (d?: string) => !!d && d >= from && d < day;
  const doneTasks = tasks.filter(
    (t) => (t.done && t.doneAt && inLast(ymd(new Date(t.doneAt)))) || (!t.done && inLast(t.onceDone?.day))
  ).length;
  const trainDays = new Set(workouts.filter((w) => inLast(w.date) && w.sets.some((s) => !s.warmup)).map((w) => w.date)).size;
  const ahead = tasks.filter((t) => !t.done && t.due && t.due >= day && t.due <= to).length;
  const late = tasks.filter((t) => !t.done && t.due && t.due < day).length;
  const docsAhead = docs.filter((d) => d.expiry! >= day && d.expiry! <= to).length;
  const last: string[] = [];
  if (doneTasks) last.push(`${count(doneTasks, 'משימה אחת בוצעה', 'משימות בוצעו')}`);
  if (trainDays) last.push(count(trainDays, 'אימון אחד', 'אימונים'));
  const next: string[] = [];
  if (ahead) next.push(count(ahead, 'משימה אחת עם תאריך', 'משימות עם תאריך'));
  if (late) next.push(count(late, 'משימה אחת באיחור', 'באיחור'));
  if (docsAhead) next.push(count(docsAhead, 'מסמך אחד שפג תוקפו', 'מסמכים שפג תוקפם'));
  const out: string[] = [];
  if (last.length) out.push(`📊 בשבוע שעבר: ${last.join(' · ')}`);
  if (next.length) out.push(`🗓 השבוע: ${next.join(' · ')}`);
  return out;
}

/** Rebuilds the morning summary from storage (after a document's expiry changed, or when the app opens). */
export async function refreshMorning() {
  try {
    await scheduleMorning(await loadTasks(), await loadMorning());
  } catch {}
}

/**
 * Open tasks per day for the next two weeks, saved in the phone so an alarm that "reads aloud"
 * can say today's tasks even while the app is closed.
 */
export function saveAgenda(tasks: Task[]) {
  try {
    const out: Record<string, { count: number; late: number; titles: string[] }> = {};
    const now = new Date();
    for (let i = 0; i < 14; i++) {
      const day = ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() + i, 12));
      const open = tasks.map((t) => rollDaily(t, day)).filter((t) => !t.done && t.due && t.due <= day);
      const sorted = [...open].sort((a, b) => Number(!!b.star) - Number(!!a.star) || (a.due! < b.due! ? -1 : 1));
      out[day] = {
        count: open.length,
        late: open.filter((t) => t.due! < day).length,
        titles: sorted.slice(0, 5).map((t) => t.title.replace(/\s+/g, ' ').trim()),
      };
    }
    GeoAlarm.setAgenda(JSON.stringify(out));
  } catch {}
}
