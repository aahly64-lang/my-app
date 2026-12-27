// "יומן ושולחן עבודה" ↔ Claude / ChatGPT (1.31.0)
// One Edge Function:
//   /board/app/register            → new personal key (the phone keeps it)
//   /board/app/sync  (x-board-key) → phone sends its tasks/notes/alarms, gets the AI's pending changes
//   /board/mcp/<key>               → MCP server (Streamable HTTP, stateless JSON) for Claude and ChatGPT
// Tables: ai_devices, ai_items, ai_commands (RLS on, no policies: only this function's service key reaches them).
import { createClient } from 'npm:@supabase/supabase-js@2';
import * as Act from './activity.ts';

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
});

const json = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...extra } });

async function sha256(s: string): Promise<string> {
  const b = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
}
const b64url = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const newId = () => Date.now().toString(36) + '-' + b64url(crypto.getRandomValues(new Uint8Array(6)));
const validKey = (k: string | null | undefined) => !!k && /^pb_[A-Za-z0-9_-]{40,}$/.test(k);

interface Device {
  owner: string;
  allow_write: boolean;
  push_token: string | null;
  tz: string;
  last_sync: string | null;
}
async function deviceFor(key: string): Promise<Device | null> {
  if (!validKey(key)) return null;
  const { data } = await db.from('ai_devices').select('*').eq('owner', await sha256(key)).maybeSingle();
  return (data as Device) ?? null;
}

// ------------------------------------------------------------------ dates (the phone's time zone)

function ymdIn(tz: string, d = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}
function addDays(ymd: string, n: number): string {
  const d = new Date(ymd + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const weekday = (ymd: string) => new Date(ymd + 'T12:00:00Z').getUTCDay();
/** Saturday of this week (Israeli week Sunday–Saturday); asked on Saturday → the coming week. */
const weekEndOf = (ymd: string) => addDays(ymd, weekday(ymd) === 6 ? 7 : 6 - weekday(ymd));
const DAY_NAMES = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
function nowText(tz: string) {
  const d = new Date();
  const t = new Intl.DateTimeFormat('he-IL', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
  const ymd = ymdIn(tz, d);
  return { today: ymd, weekday: DAY_NAMES[weekday(ymd)], time: t, timezone: tz };
}

// ------------------------------------------------------------------ app endpoints

async function appRegister(): Promise<Response> {
  const key = 'pb_' + b64url(crypto.getRandomValues(new Uint8Array(32)));
  const { error } = await db.from('ai_devices').insert({ owner: await sha256(key) });
  if (error) return json({ error: 'register failed' }, 500);
  return json({ key });
}

interface SyncBody {
  allowWrite?: boolean;
  pushToken?: string | null;
  tz?: string;
  items?: Record<string, Array<{ id: string } & Record<string, unknown>>>;
  results?: Array<{ id: number; result: string }>;
  reset?: boolean; // "🔄 החלף מפתח": forget everything of this key
}
const KINDS = ['task', 'list', 'note', 'alarm', 'exercise', 'workout', 'plan', 'doc', 'step', 'walk', 'coach', 'activity', 'clean', 'cleanitem', 'cleanthumb', 'cleanlog', 'cleanrule', 'cleanpending', 'ringlog', 'transit']; // home, work and saved trips from 1.67.0 // ring log from 1.62.0 // cleaner from 1.61.0 // activity profile from 1.49.0 // AI coach sets from 1.45.0 // steps from 1.40.0 // fitness from 1.34.0, documents from 1.35.0

async function appSync(req: Request): Promise<Response> {
  const key = req.headers.get('x-board-key');
  const dev = await deviceFor(key ?? '');
  if (!dev) return json({ error: 'unknown key' }, 401);
  const body = (await req.json().catch(() => ({}))) as SyncBody;
  if (body.reset) {
    await db.from('ai_devices').delete().eq('owner', dev.owner);
    return json({ ok: true });
  }
  // results of the changes the phone applied
  for (const r of body.results ?? []) {
    await db
      .from('ai_commands')
      .update({ applied_at: new Date().toISOString(), result: String(r.result).slice(0, 300) })
      .eq('owner', dev.owner)
      .eq('id', r.id);
  }
  const { data: pending } = await db
    .from('ai_commands')
    .select('id, action, args, source, created_at')
    .eq('owner', dev.owner)
    .is('applied_at', null)
    .order('id');
  // The phone's copy wins, except for items the AI changed that the phone hasn't applied yet.
  if (body.items) {
    const keep = new Set<string>();
    for (const c of pending ?? []) {
      const ca = (c.args ?? {}) as Record<string, any>;
      const id = ca.id ?? ca.task_id ?? ca.alarm_id;
      if (id) keep.add(String(id));
      if (ca.exercise_id) keep.add(String(ca.exercise_id));
      if (c.action === 'clean_up') for (const x of [...(ca.ids ?? []), ...(ca.trash_ids ?? [])]) keep.add(String(x)); // 1.61.0: not back until done
      for (const e of ca.new_exercises ?? []) if (e?.id) keep.add(String(e.id));
    }
    for (const kind of KINDS) {
      const list = body.items[kind];
      if (!Array.isArray(list)) continue;
      // Step days are history (1.49.0): never deleted because the phone sent fewer days, never overwritten
      // by an older copy with fewer steps, and unchanged days aren't rewritten (updated_at = last real change).
      const history = kind === 'step';
      const { data: old } = await db.from('ai_items').select(history ? 'id, data' : 'id').eq('owner', dev.owner).eq('kind', kind);
      const now = new Set(list.map((x) => String(x.id)));
      if (!history) {
        const gone = (old ?? []).map((o: any) => o.id as string).filter((id) => !now.has(id) && !keep.has(id));
        if (gone.length) await db.from('ai_items').delete().eq('owner', dev.owner).eq('kind', kind).in('id', gone);
      }
      const prev = new Map<string, any>(history ? (old ?? []).map((o: any) => [String(o.id), o.data]) : []);
      const rows = list
        .filter((x) => !keep.has(String(x.id)))
        .map((x) => (history ? mergeHistory(kind, prev.get(String(x.id)), x) : x))
        .filter((x): x is { id: string } & Record<string, unknown> => !!x)
        .map((x) => ({ owner: dev.owner, kind, id: String(x.id), data: x, updated_at: new Date().toISOString() }));
      for (let i = 0; i < rows.length; i += 500) await db.from('ai_items').upsert(rows.slice(i, i + 500));
    }
  }
  const upd: Record<string, unknown> = { last_sync: new Date().toISOString() };
  if (typeof body.allowWrite === 'boolean') upd.allow_write = body.allowWrite;
  if (body.pushToken !== undefined) upd.push_token = body.pushToken;
  if (body.tz) upd.tz = body.tz;
  await db.from('ai_devices').update(upd).eq('owner', dev.owner);
  // forget old applied commands
  await db.from('ai_commands').delete().eq('owner', dev.owner).lt('created_at', new Date(Date.now() - 30 * 86400000).toISOString());
  return json({ commands: pending ?? [] });
}

const stable = (o: unknown): string =>
  Array.isArray(o) ? '[' + o.map(stable).join(',') + ']' : o && typeof o === 'object' ? '{' + Object.keys(o).filter((k) => (o as any)[k] !== undefined).sort().map((k) => JSON.stringify(k) + ':' + stable((o as any)[k])).join(',') + '}' : JSON.stringify(o ?? null);
/** What to store for a step day / walk: null = keep the server's copy as it is. */
function mergeHistory(kind: string, old: any, x: any): any {
  if (!old) return x;
  let y = x;
  if (kind === 'step') {
    if ((Number(old.steps) || 0) > (Number(x.steps) || 0)) return null; // an older copy of the day: keep the bigger one
    if (!Array.isArray(x.hours) && Array.isArray(old.hours)) y = { ...x, hours: old.hours }; // the phone sends hours for 14 days only
  }
  return stable(y) === stable(old) ? null : y;
}

// ------------------------------------------------------------------ push (Firebase Cloud Messaging, optional)

let fcmToken: { token: string; exp: number } | null = null;
async function fcmAccess(sa: { client_email: string; private_key: string; project_id: string }): Promise<string> {
  if (fcmToken && fcmToken.exp > Date.now() + 60000) return fcmToken.token;
  const enc = (o: unknown) => b64url(new TextEncoder().encode(JSON.stringify(o)));
  const now = Math.floor(Date.now() / 1000);
  const unsigned =
    enc({ alg: 'RS256', typ: 'JWT' }) +
    '.' +
    enc({ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 });
  const pem = sa.private_key.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const der = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
  const k = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', k, new TextEncoder().encode(unsigned)));
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: unsigned + '.' + b64url(sig) }),
  });
  const t = await r.json();
  fcmToken = { token: t.access_token, exp: Date.now() + (t.expires_in ?? 3600) * 1000 };
  return fcmToken.token;
}
/** Wakes the phone so it applies the change within seconds. True when a push was sent. */
async function pushPhone(dev: Device): Promise<boolean> {
  const raw = Deno.env.get('FIREBASE_SERVICE_ACCOUNT');
  if (!raw || !dev.push_token) return false;
  try {
    const sa = JSON.parse(raw);
    const r = await fetch(`https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + (await fcmAccess(sa)), 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: { token: dev.push_token, data: { type: 'ai-sync' }, android: { priority: 'high' } } }),
    });
    return r.ok;
  } catch {
    return false;
  }
}

// ------------------------------------------------------------------ MCP tools

type Args = Record<string, any>;
const HHMM = /^([01]?\d|2[0-3]):([0-5]\d)$/;
const YMD = /^\d{4}-\d{2}-\d{2}$/;

const RANGE_DESC =
  'today | tomorrow | this_week (today until Saturday; on Saturday: the coming week) | next_7_days | this_month (today until the end of the month) | next_30_days | overdue | no_date | all';

const TOOLS = [
  {
    name: 'get_overview',
    description:
      "Start here. Today's date and time in the user's time zone, counts of open tasks (today / overdue / this week), task lists, pinned notes, the next alarm, and whether the assistant may make changes. The app is in Hebrew; answer the user in Hebrew.",
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true, title: 'סקירה' },
  },
  {
    name: 'list_tasks',
    description:
      'Tasks from the app (title, due date YYYY-MM-DD, reminder time, list, notes, sub-tasks, repeat, star, contact). Use for questions like "what do I have this week/month". Recurring tasks appear once, on their next date, with the repeat described in "repeat".',
    inputSchema: {
      type: 'object',
      properties: {
        range: { type: 'string', description: RANGE_DESC, default: 'all' },
        from: { type: 'string', description: 'optional YYYY-MM-DD, instead of range' },
        to: { type: 'string', description: 'optional YYYY-MM-DD (inclusive), with from' },
        include_done: { type: 'boolean', default: false },
        list: { type: 'string', description: 'only this task list (name)' },
        query: { type: 'string', description: 'text to search in titles and notes' },
      },
    },
    annotations: { readOnlyHint: true, title: 'משימות' },
  },
  {
    name: 'list_notes',
    description: "The user's notes (title, text, pinned, last update). Locked notes are never shared.",
    inputSchema: {
      type: 'object',
      properties: { query: { type: 'string', description: 'text to search' }, limit: { type: 'number', default: 50 } },
    },
    annotations: { readOnlyHint: true, title: 'פתקים' },
  },
  {
    name: 'list_alarms',
    description: 'Alarm clocks: id, label, time HH:MM, days (0=Sunday..6=Saturday; empty = one time), date for a one-time alarm, enabled, next ring.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true, title: 'שעונים מעוררים' },
  },
  {
    name: 'get_ring_log',
    description:
      'Alarm-clock health and the phone\'s ring log (app 1.62.0+): whether the next ring is registered with Android, permissions (exact alarm, full screen, battery), force stops of the app by the phone, and the log, newest first – every ring (🔔), missed ring (⚠️), auto-snooze (😴), unanswered (🔕), alarm set/cancelled (📝/🗑 with who), re-registration after restart/update (🔄/🩹), night check (🌙), phone-clock backup (🛡️). Times are the phone\'s local time as dd/MM HH:mm. Use for "why didn\'t my alarm ring", "did my alarm ring this morning".',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true, title: 'יומן צלצולים' },
  },
  {
    name: 'create_task',
    description:
      'Add a task to the app. Dates are YYYY-MM-DD in the user\'s time zone; time HH:MM sets a reminder (the phone rings). The phone applies it within seconds when push is set up, otherwise when the app syncs (on open, and about every 15 minutes).',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        due: { type: 'string', description: 'YYYY-MM-DD' },
        time: { type: 'string', description: 'HH:MM reminder (needs due; today if no due)' },
        notes: { type: 'string' },
        list: { type: 'string', description: 'name of an existing task list' },
        star: { type: 'boolean' },
        repeat_days: { type: 'array', items: { type: 'integer', minimum: 0, maximum: 6 }, description: 'weekly repeat on these days (0=Sunday)' },
        repeat_every_days: { type: 'integer', minimum: 1, description: 'repeat every N days' },
        repeat_month_day: { type: 'integer', minimum: 1, maximum: 31, description: 'repeat monthly on this day' },
      },
      required: ['title'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, title: 'הוסף משימה' },
  },
  {
    name: 'complete_task',
    description: 'Mark a task as done (a recurring task moves to its next date). Get task_id from list_tasks.',
    inputSchema: { type: 'object', properties: { task_id: { type: 'string' } }, required: ['task_id'] },
    annotations: { readOnlyHint: false, destructiveHint: false, title: 'סמן משימה כבוצעה' },
  },
  {
    name: 'create_note',
    description: 'Add a note to the app.',
    inputSchema: {
      type: 'object',
      properties: { title: { type: 'string' }, text: { type: 'string' }, pinned: { type: 'boolean' } },
      required: ['text'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, title: 'הוסף פתק' },
  },
  {
    name: 'create_alarm',
    description: 'Add an alarm clock. days: weekly days (0=Sunday..6=Saturday); without days it rings once, on date (YYYY-MM-DD) or at the next time HH:MM comes.',
    inputSchema: {
      type: 'object',
      properties: {
        time: { type: 'string', description: 'HH:MM' },
        label: { type: 'string' },
        days: { type: 'array', items: { type: 'integer', minimum: 0, maximum: 6 } },
        date: { type: 'string', description: 'YYYY-MM-DD, one-time alarm' },
      },
      required: ['time'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, title: 'הוסף שעון מעורר' },
  },
  {
    name: 'update_alarm',
    description: 'Change an alarm clock: time, label, days, date, or turn it on/off (enabled). Get alarm_id from list_alarms.',
    inputSchema: {
      type: 'object',
      properties: {
        alarm_id: { type: 'string' },
        time: { type: 'string', description: 'HH:MM' },
        label: { type: 'string' },
        days: { type: 'array', items: { type: 'integer', minimum: 0, maximum: 6 } },
        date: { type: 'string', description: 'YYYY-MM-DD (one-time alarms)' },
        enabled: { type: 'boolean' },
      },
      required: ['alarm_id'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, title: 'שנה שעון מעורר' },
  },
  {
    name: 'delete_alarm',
    description: 'Delete an alarm clock (the user can undo it in the app).',
    inputSchema: { type: 'object', properties: { alarm_id: { type: 'string' } }, required: ['alarm_id'] },
    annotations: { readOnlyHint: false, destructiveHint: true, title: 'מחק שעון מעורר' },
  },
  {
    name: 'list_exercises',
    description:
      'Fitness tab: the user\'s exercises (name, muscle group, rest between sets in seconds), with how many times each was logged and the last date. Use the exact names when logging.',
    inputSchema: { type: 'object', properties: { group: { type: 'string', description: 'only this muscle group (חזה, גב, רגליים…)' } } },
    annotations: { readOnlyHint: true, title: 'תרגילים' },
  },
  {
    name: 'get_workout_log',
    description:
      'Fitness tab: the workout journal by date: for each day the exercises with their sets (reps, weight kg, warm-up, how it felt: 1 easy, 2 ok, 3 hard) and notes. Default: the last 30 days.',
    inputSchema: {
      type: 'object',
      properties: {
        range: { type: 'string', description: 'today | this_week | last_7_days | last_30_days | this_month | last_90_days | all', default: 'last_30_days' },
        from: { type: 'string', description: 'optional YYYY-MM-DD, instead of range' },
        to: { type: 'string', description: 'optional YYYY-MM-DD (inclusive), with from' },
        exercise: { type: 'string', description: 'only this exercise (name)' },
      },
    },
    annotations: { readOnlyHint: true, title: 'יומן אימונים' },
  },
  {
    name: 'get_exercise_progress',
    description:
      'Fitness tab: progress of one exercise over time: per workout the heaviest set, total volume (kg × reps), estimated 1RM, and personal records. Warm-up sets are not counted.',
    inputSchema: { type: 'object', properties: { exercise: { type: 'string', description: 'exercise name' } }, required: ['exercise'] },
    annotations: { readOnlyHint: true, title: 'התקדמות בתרגיל' },
  },
  {
    name: 'get_steps',
    description:
      'Fitness tab → step counter (👣): steps per day (from the phone\'s step sensor), the daily goal, km estimate, days the goal was met, streak, average, best day; for one day also steps per hour. Plus "walk mode" walks the user started (time, steps, km, cadence, walking/running). Steps counted during a car/bike ride are reported separately as in_ride ("not sure"). Default: the last 7 days.',
    inputSchema: {
      type: 'object',
      properties: {
        range: { type: 'string', description: 'today | this_week | last_7_days | last_30_days | this_month | last_90_days | all', default: 'last_7_days' },
        from: { type: 'string', description: 'optional YYYY-MM-DD, instead of range' },
        to: { type: 'string', description: 'optional YYYY-MM-DD (inclusive), with from' },
      },
    },
    annotations: { readOnlyHint: true, title: 'צעדים' },
  },
  {
    name: 'get_activity_history',
    description:
      'Daily activity history from the app\'s 👣 step counter, one entry per date in the range (days without data are listed with data_status "missing" and null values – never invented zeros). Per day: steps (measured by the phone sensor), distance_km, active_calories_kcal (calories of walking/running above rest), resting and total calories (if the nutrition profile is filled), active_minutes, walking_minutes, running_minutes and floors_climbed (walk mode only), goal and goal_met, steps counted in a car/bike ("unsure"), source, last_synced_at, data_status (complete / partial / missing / before_tracking) and estimated_fields (which numbers are estimates). Use for "how many steps yesterday", "calories each day this week". Weeks start on Sunday (Israel); dates are in the user\'s time zone. Default: last_7_days.',
    inputSchema: { type: 'object', properties: { ...Act.RANGE_SCHEMA }, additionalProperties: false },
    annotations: { readOnlyHint: true, title: 'היסטוריית פעילות' },
  },
  {
    name: 'get_activity_summary',
    description:
      'Totals and averages of activity for a date range: total steps, active calories, km and active minutes; average steps / calories / km per day (over days with data); most and least active day; days with data and the list of missing days; % of days the step goal was met; and a comparison with the previous period of the same length (change %). Use for "how many calories this week", "km this month", "average steps in the last 30 days", "did I improve vs last week" (range=this_week vs its previous period = last week). Default: this_week.',
    inputSchema: { type: 'object', properties: { ...Act.RANGE_SCHEMA }, additionalProperties: false },
    annotations: { readOnlyHint: true, title: 'סיכום פעילות' },
  },
  {
    name: 'get_activity_goals',
    description:
      'The activity goals set in the app and today\'s / this week\'s progress: daily step goal (and training-day / rest-day goals if set), steps left today, weekly steps vs the weekly challenge, weekly active minutes vs the WHO 150 minutes shown in the app. Goals the app does not have (calories, distance, daily active minutes) are null. Use for "did I reach my step goal".',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, title: 'יעדי פעילות' },
  },
  {
    name: 'get_activity_trends',
    description:
      'Activity trends over time: weekly (Sunday–Saturday) and monthly buckets with totals, average steps per day and change % from the previous bucket; personal records (best day, week, month, longest goal streak); current goal streak; 7- and 30-day moving averages of steps for the last 30 days.',
    inputSchema: {
      type: 'object',
      properties: {
        weeks: { type: 'integer', minimum: 1, maximum: 52, default: 8, description: 'how many weeks back (incl. this week)' },
        months: { type: 'integer', minimum: 1, maximum: 24, default: 6, description: 'how many months back (incl. this month)' },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, title: 'מגמות פעילות' },
  },
  {
    name: 'get_coach_sets',
    description:
      'Fitness tab → "🎯 מאמן" (AI coach): sets the phone camera analysed (live or from a gallery video): exercise, reps (full / partial), hold seconds for planks, technique score 0-100 (each rep starts at 100: partial −30, every other problem −12), what was found (e.g. hips sagging in reps 3,4), average rep time, the set goal. Use it to give technique advice and to compare with earlier sets. Default: the last 30 days.',
    inputSchema: {
      type: 'object',
      properties: {
        range: { type: 'string', description: 'today | this_week | last_7_days | last_30_days | this_month | last_90_days | all', default: 'last_30_days' },
        from: { type: 'string', description: 'optional YYYY-MM-DD, instead of range' },
        to: { type: 'string', description: 'optional YYYY-MM-DD (inclusive), with from' },
        exercise: { type: 'string', description: 'only this exercise (name)' },
      },
    },
    annotations: { readOnlyHint: true, title: 'מאמן AI' },
  },
  {
    name: 'get_workout_plan',
    description: 'Fitness tab: the saved workout plans – the user can have several, each shown as a tab with a name (e.g. "חדר כושר", "בבית"). Each plan: id, name, days with exercises, sets and reps, and its calendar schedule (which weekday each plan day is, from/until dates). Plus what is planned today and in the next 7 days across all plans.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true, title: 'תוכנית אימון' },
  },
  {
    name: 'create_exercise',
    description: 'Fitness tab: add an exercise to the user\'s list ("התרגילים שלי").',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Hebrew name, as the user calls it' },
        group: { type: 'string', description: 'muscle group: חזה / גב / רגליים / כתפיים / ידיים / בטן / אירובי' },
        en: { type: 'string', description: 'English name (for YouTube search)' },
        rest_sec: { type: 'integer', minimum: 10, maximum: 600, description: 'rest between sets, seconds' },
      },
      required: ['name'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, title: 'הוסף תרגיל' },
  },
  {
    name: 'log_workout',
    description:
      'Fitness tab: write sets of one exercise in the workout journal (adds to that day\'s entry if there is one). A new exercise name is added to the list. date YYYY-MM-DD, default today.',
    inputSchema: {
      type: 'object',
      properties: {
        exercise: { type: 'string', description: 'exercise name (prefer an existing name from list_exercises)' },
        group: { type: 'string', description: 'muscle group, for a new exercise' },
        date: { type: 'string', description: 'YYYY-MM-DD' },
        sets: {
          type: 'array',
          minItems: 1,
          maxItems: 30,
          items: {
            type: 'object',
            properties: {
              reps: { type: 'integer', minimum: 0, maximum: 1000 },
              weight: { type: 'number', minimum: 0, maximum: 1000, description: 'kg' },
              warmup: { type: 'boolean' },
            },
            required: ['reps'],
          },
        },
        note: { type: 'string' },
      },
      required: ['exercise', 'sets'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, title: 'רשום אימון' },
  },
  {
    name: 'save_workout_plan',
    description:
      'Fitness tab: save a workout plan you built for the user. The user can have several plans, each a tab: by default this adds a NEW tab named "name"; to change an existing plan instead, pass its id (from get_workout_plan) in replace_plan_id. The user can undo. Exercises not in the user\'s list are added. Optionally put it on the fitness calendar: weekdays gives, for each plan day in order, its weekday (0=Sunday..6=Saturday, -1 = not scheduled), from the date "from" (default today) until "until" (optional). Prefer the user\'s existing exercise names. 3–7 exercises per day.',
    inputSchema: {
      type: 'object',
      properties: {
        days: {
          type: 'array',
          minItems: 1,
          maxItems: 7,
          items: {
            type: 'object',
            properties: {
              name: { type: 'string', description: 'e.g. "יום א׳ – חזה וכתפיים"' },
              exercises: {
                type: 'array',
                minItems: 1,
                maxItems: 12,
                items: {
                  type: 'object',
                  properties: {
                    name: { type: 'string', description: 'Hebrew exercise name' },
                    en: { type: 'string', description: 'English name' },
                    group: { type: 'string' },
                    sets: { type: 'integer', minimum: 1, maximum: 10 },
                    reps: { type: 'string', description: 'e.g. "8-12" or "30 שניות"' },
                  },
                  required: ['name', 'sets', 'reps'],
                },
              },
            },
            required: ['name', 'exercises'],
          },
        },
        name: { type: 'string', description: 'short tab name in Hebrew, e.g. "חדר כושר", "בבית", "ריצה" (default: keeps the replaced plan\'s name, or "תוכנית N")' },
        replace_plan_id: { type: 'string', description: 'id of an existing plan to replace (from get_workout_plan); omit to add a new plan' },
        weekdays: { type: 'array', items: { type: 'integer', minimum: -1, maximum: 6 }, description: 'one per plan day: 0=Sunday..6=Saturday, -1 = not on the calendar' },
        from: { type: 'string', description: 'YYYY-MM-DD' },
        until: { type: 'string', description: 'YYYY-MM-DD' },
      },
      required: ['days'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, title: 'שמור תוכנית אימון' },
  },
  {
    name: 'list_documents',
    description:
      'Documents tab (only if the user turned on "📄 גם מסמכים"): the user\'s documents with name, folder, type, expiry date, tags, note, star, and a snippet of the text the phone read from scans. Search with query (matches name, tags, note and the scanned text). The files themselves are never available; locked documents and ID/passport/license documents are never shared.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'words to search (name, tags, note, text inside scans)' },
        folder: { type: 'string' },
        tag: { type: 'string' },
        include_archived: { type: 'boolean', default: false },
        limit: { type: 'integer', default: 30 },
      },
    },
    annotations: { readOnlyHint: true, title: 'מסמכים' },
  },
  {
    name: 'get_document',
    description: 'Documents tab: one document\'s details and the full text the phone read from it (first 2 pages, for summaries and questions). Get document_id from list_documents.',
    inputSchema: { type: 'object', properties: { document_id: { type: 'string' } }, required: ['document_id'] },
    annotations: { readOnlyHint: true, title: 'מסמך' },
  },
  {
    name: 'list_expiring_documents',
    description: 'Documents tab: documents whose expiry date is within the next N days (default 60), plus ones that already expired (expired: true).',
    inputSchema: { type: 'object', properties: { days: { type: 'integer', minimum: 1, maximum: 730, default: 60 }, include_expired: { type: 'boolean', default: true } } },
    annotations: { readOnlyHint: true, title: 'תוקף מסמכים' },
  },
  {
    name: 'update_document',
    description:
      'Documents tab: change a document\'s details (never the file): expiry YYYY-MM-DD (empty string = remove) with a reminder remind_days before it (default 30), renew_yearly, tags (replaces the list), note, fav (star). The user can undo it.',
    inputSchema: {
      type: 'object',
      properties: {
        document_id: { type: 'string' },
        expiry: { type: 'string', description: 'YYYY-MM-DD, or "" to remove' },
        remind_days: { type: 'integer', minimum: 0, maximum: 365 },
        renew_yearly: { type: 'boolean' },
        tags: { type: 'array', items: { type: 'string' } },
        note: { type: 'string' },
        fav: { type: 'boolean' },
      },
      required: ['document_id'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, title: 'עדכן פרטי מסמך' },
  },
  // ---- 🧹 cleaner (1.61.0, only if the user turned on "🧹 גם ניקוי")
  {
    name: 'get_clean_overview',
    description:
      'Cleaner (phone storage, Gmail, Google Drive): free space, days until full, each cleaning category with count and MB (screenshot, blurry, accident, similar_extra, receipt, meme, big_video, short_video, old_photo, download, wa_img, wa_vid, wa_voice, wa_audio, wa_docs, wa_stickers, telegram, recording, apk_installed, app), the app trash, Gmail numbers (old groups promo/social/updates/forums/codes/shipping/alerts, spam, trash, top senders with unsubscribe), Drive quota and biggest files, fixed rules, requests waiting for the user\'s approval, and the latest log. Call this first.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true, title: 'ניקוי – מצב' },
  },
  {
    name: 'list_clean_items',
    description:
      'Cleaner: the items of one category (name, folder, size_kb, date, kind, dur_s for videos, sent_by_me for WhatsApp, last_used for apps, thumb=true when a small picture can be seen with view_clean_photos). Up to 300 per category are on the server, biggest/oldest first. Filter with older_than_days, min_size_mb, query (name/folder). category "trash" = the app trash (for restore / empty).',
    inputSchema: {
      type: 'object',
      properties: {
        category: { type: 'string' },
        older_than_days: { type: 'integer', minimum: 0 },
        min_size_mb: { type: 'number', minimum: 0 },
        query: { type: 'string' },
        limit: { type: 'integer', default: 50, maximum: 300 },
        offset: { type: 'integer', default: 0 },
      },
      required: ['category'],
    },
    annotations: { readOnlyHint: true, title: 'ניקוי – רשימה' },
  },
  {
    name: 'view_clean_photos',
    description:
      'Cleaner: see small pictures (128px) of up to 12 items (ids from list_clean_items with thumb=true) to decide what is junk (screenshots of codes, blurry shots, memes…) and what to keep (family, documents). Works only if the user turned on "👀 תמונות קטנות" in the app.',
    inputSchema: { type: 'object', properties: { ids: { type: 'array', items: { type: 'string' }, maxItems: 12 } }, required: ['ids'] },
    annotations: { readOnlyHint: true, title: 'ניקוי – תמונות קטנות' },
  },
  {
    name: 'clean_up',
    description:
      'Cleaner: do a cleaning action on the phone. Runs by itself (also in the background) when it can be taken back: trash_items (ids from list_clean_items → the app trash, kept 30 days), restore (trash_ids, or none = all), gmail_trash_group (group), gmail_trash_sender (email, optional older_than_days), gmail_trash_query (Gmail search query), gmail_unsubscribe (emails), drive_trash (file_ids) – mails/Drive files go to Google\'s trash. These wait for the user to tap "✓ אשר" in the app because they cannot be taken back: empty_gmail_spam, empty_gmail_trash, empty_drive_trash, empty_app_trash (optional trash_ids), compress_photos (ids), compress_videos (ids, to 720p), strip_motion (ids of photos), uninstall_apps (ids of category app). Starred mails are never trashed. Tell the user what you did and that it can be restored.',
    inputSchema: {
      type: 'object',
      properties: {
        op: {
          type: 'string',
          enum: ['trash_items', 'restore', 'gmail_trash_group', 'gmail_trash_sender', 'gmail_trash_query', 'gmail_unsubscribe', 'drive_trash', 'empty_gmail_spam', 'empty_gmail_trash', 'empty_drive_trash', 'empty_app_trash', 'compress_photos', 'compress_videos', 'strip_motion', 'uninstall_apps'],
        },
        ids: { type: 'array', items: { type: 'string' }, maxItems: 2000 },
        trash_ids: { type: 'array', items: { type: 'string' } },
        group: { type: 'string', description: 'promo | social | updates | forums | codes | shipping | alerts' },
        email: { type: 'string' },
        emails: { type: 'array', items: { type: 'string' } },
        query: { type: 'string' },
        older_than_days: { type: 'integer', minimum: 0 },
        file_ids: { type: 'array', items: { type: 'string' } },
        reason: { type: 'string', description: 'short, shown to the user in the log' },
      },
      required: ['op'],
    },
    annotations: { readOnlyHint: false, destructiveHint: true, title: 'ניקוי – פעולה' },
  },
  {
    name: 'manage_clean_rules',
    description:
      'Cleaner: fixed rules that the phone runs by itself – op "add": what = a category (e.g. screenshot, wa_voice, download, wa_stickers, short_video) or "gmail:<group>" (e.g. gmail:promo), older_than_days, optional min_size_mb, every daily|weekly, label (Hebrew, shown to the user). Files go to the app trash (30 days), mails to Gmail\'s trash. op "delete": rule_id (from get_clean_overview).',
    inputSchema: {
      type: 'object',
      properties: {
        op: { type: 'string', enum: ['add', 'delete'] },
        rule_id: { type: 'string' },
        what: { type: 'string' },
        older_than_days: { type: 'integer', minimum: 0 },
        min_size_mb: { type: 'number' },
        every: { type: 'string', enum: ['daily', 'weekly'] },
        label: { type: 'string' },
      },
      required: ['op'],
    },
    annotations: { readOnlyHint: false, destructiveHint: true, title: 'ניקוי – כללים קבועים' },
  },
  // 🚌 1.67.0: public transport. The search runs in supabase/functions/trips on the public timetable.
  {
    name: 'plan_trip',
    description:
      'Public transport in Israel (bus, train, light rail): when to leave and which lines to take. Use it for "מתי לצאת כדי להגיע לחיפה ב-09:00?". Give arrive_by or depart_at (else: leaving now). Places in Hebrew: "street number, town", a town, a stop name or number, or בית / עבודה (the user\'s own, when shared). Without "from" the trip starts at home. If the answer has needs_choice, choose or ask, and call again with the "place" value as is. Always say from which point and to which point the answer is, and that times are planned, without live delays.',
    inputSchema: {
      type: 'object',
      properties: {
        from: { type: 'string', description: 'Where the trip starts. Default: בית' },
        to: { type: 'string', description: 'Destination' },
        arrive_by: { type: 'string', description: 'YYYY-MM-DD HH:MM, Israel time: be there by then' },
        depart_at: { type: 'string', description: 'YYYY-MM-DD HH:MM, Israel time: leave from then on' },
        count: { type: 'integer', minimum: 1, maximum: 6, description: 'How many different ways (default 4)' },
      },
      required: ['to'],
    },
    annotations: { readOnlyHint: true, title: 'תכנון נסיעה' },
  },
  {
    name: 'list_saved_trips',
    description:
      "The user's saved trips in the app (from, to, fixed days and hour) and the ready lines \"צא ב-…\" for this week's fixed trips, tasks and meetings with a place (about = fixed:…, task:<task id> or event:…). Use plan_trip for the times of one of them.",
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true, title: 'נסיעות שמורות' },
  },
];
const WRITE_TOOLS = new Set(['clean_up', 'manage_clean_rules', 'create_task', 'complete_task', 'create_note', 'create_alarm', 'update_alarm', 'delete_alarm', 'create_exercise', 'log_workout', 'save_workout_plan', 'update_document']);

async function items(owner: string, kind: string): Promise<any[]> {
  const { data } = await db.from('ai_items').select('data').eq('owner', owner).eq('kind', kind);
  return (data ?? []).map((r) => r.data);
}

function rangeOf(a: Args, today: string): [string, string] | 'overdue' | 'no_date' | null {
  if (a.from && YMD.test(a.from)) return [a.from, a.to && YMD.test(a.to) ? a.to : a.from];
  switch (a.range) {
    case 'today':
      return [today, today];
    case 'tomorrow':
      return [addDays(today, 1), addDays(today, 1)];
    case 'this_week':
      return [today, weekEndOf(today)];
    case 'next_7_days':
      return [today, addDays(today, 6)];
    case 'this_month': {
      const d = new Date(today + 'T12:00:00Z');
      const end = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0));
      return [today, end.toISOString().slice(0, 10)];
    }
    case 'next_30_days':
      return [today, addDays(today, 29)];
    case 'overdue':
      return 'overdue';
    case 'no_date':
      return 'no_date';
    default:
      return null;
  }
}


// ------------------------------------------------------------------ fitness helpers (1.33.0)

const norm = (x: unknown) => String(x ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
function findExercise(list: any[], name: string) {
  const n = norm(name);
  return list.find((e) => norm(e.name) === n) ?? list.find((e) => norm(e.en) === n && n) ?? null;
}
function logRange(a: Args, today: string): [string, string] {
  if (a.from && YMD.test(a.from)) return [a.from, a.to && YMD.test(a.to) ? a.to : today];
  switch (a.range) {
    case 'today':
      return [today, today];
    case 'this_week':
      return [addDays(today, -weekday(today)), today];
    case 'last_7_days':
      return [addDays(today, -6), today];
    case 'this_month':
      return [today.slice(0, 8) + '01', today];
    case 'last_90_days':
      return [addDays(today, -89), today];
    case 'all':
      return ['0000-00-00', '9999-12-31'];
    default:
      return [addDays(today, -29), today];
  }
}
const workSets = (sets: any[]) => (sets ?? []).filter((x) => !x.warmup && Number(x.reps) > 0);
function planToday(plan: any, ymd: string) {
  const sc = plan?.schedule;
  if (!sc || !Array.isArray(sc.weekdays) || !plan?.days) return null;
  if (sc.from && ymd < sc.from) return null;
  if (sc.until && ymd > sc.until) return null;
  const i = sc.weekdays.findIndex((w: any) => w === weekday(ymd));
  return i >= 0 ? plan.days[i]?.name ?? null : null;
}

/** The search has its own function: a heavy one never slows the rest. A second try when the first ran out of time. */
async function searchTrips(ask: Record<string, unknown>): Promise<any> {
  for (let i = 0; i < 2; i++) {
    try {
      const r = await fetch(Deno.env.get('SUPABASE_URL') + '/functions/v1/trips', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-trips-key': Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')! },
        body: JSON.stringify(ask),
        signal: AbortSignal.timeout(25000),
      });
      if (r.ok) return await r.json();
      await r.body?.cancel();
    } catch {
      // tried again
    }
  }
  return { error: 'The trip search did not answer. Try again in a minute, or use 🚌 תחבורה in the app.' };
}
const TRANSIT_OFF = 'Saved trips are not shared. The user can turn on "🚌 גם נסיעות" in the app: ⚙️ → "✨ חיבור ל-Claude ו-ChatGPT". plan_trip works without it when both places are given.';

const text = (o: unknown) => ({ content: [{ type: 'text', text: typeof o === 'string' ? o : JSON.stringify(o) }] });
const fail = (msg: string) => ({ content: [{ type: 'text', text: msg }], isError: true });
const CLEAN_OFF = 'The cleaner is not shared. The user can turn on "🧹 גם ניקוי" in the app: ⚙️ → "✨ חיבור ל-Claude ו-ChatGPT" (then open the app once).';


/** All the plans (tabs), in the app's order. ≤1.37 apps sync one plan without a name. */
async function plansOf(owner: string) {
  return (await items(owner, 'plan')).filter((p) => p?.days?.length).map((p) => ({ ...p, name: p.name || 'התוכנית שלי' }));
}
const plannedToday = (plans: any[], ymd: string) =>
  plans.map((p) => (planToday(p, ymd) ? `${planToday(p, ymd)}${plans.length > 1 ? ` (${p.name})` : ''}` : null)).filter(Boolean) as string[];

async function fitnessOverview(owner: string, today: string) {
  const log = await items(owner, 'workout');
  const plans = await plansOf(owner);
  if (!log.length && !plans.length && !(await items(owner, 'exercise')).length) return null;
  const dates = [...new Set(log.map((w) => String(w.date)))].sort();
  const weekStart = addDays(today, -weekday(today));
  return {
    workouts_this_week: dates.filter((d) => d >= weekStart && d <= today).length,
    workouts_last_30_days: dates.filter((d) => d >= addDays(today, -29) && d <= today).length,
    last_workout: dates[dates.length - 1] ?? null,
    plans: plans.length ? plans.map((p) => ({ name: p.name, days: p.days.map((d: any) => d.name) })) : null,
    planned_today: plannedToday(plans, today),
    steps_today: (await items(owner, 'step')).find((d) => d.date === today)?.steps ?? null,
  };
}

/** Everything the activity tools need, from the synced rows (1.49.0). */
async function activityCtx(dev: Device, today: string, time: string): Promise<Act.Ctx> {
  const { data } = await db.from('ai_items').select('data, updated_at').eq('owner', dev.owner).eq('kind', 'step').limit(Act.MAX_SPAN_DAYS + 100);
  const steps = (data ?? []).map((r: any) => ({ ...r.data, _synced_at: r.updated_at }));
  const profile = (await items(dev.owner, 'activity')).find((x) => x.id === 'profile') ?? null;
  const [hh, mm] = time.split(':').map(Number);
  return {
    today,
    nowMinutes: (hh || 0) * 60 + (mm || 0),
    steps,
    walks: await items(dev.owner, 'walk'),
    workouts: await items(dev.owner, 'workout'),
    profile,
    deviceLastSync: dev.last_sync,
  };
}
const NO_STEPS = 'No step data yet: the step counter is in the app\'s fitness tab (👣), needs app version 1.40.0+, the "physical activity" permission, and "✨ חיבור ל-Claude ו-ChatGPT" turned on.';

async function docsOverview(owner: string, today: string) {
  const docs = await items(owner, 'doc');
  if (!docs.length) return 'not shared (the user can turn on "📄 גם מסמכים" in the app settings)';
  const soon = addDays(today, 60);
  return {
    count: docs.length,
    expired: docs.filter((d) => d.expiry && d.expiry < today && !d.archived).length,
    expiring_in_60_days: docs.filter((d) => d.expiry && d.expiry >= today && d.expiry <= soon && !d.archived).length,
    folders: [...new Set(docs.map((d) => d.folder).filter(Boolean))],
  };
}
const docOut = (d: any, withText = false, q = '') => {
  const { text: t, ...rest } = d;
  if (withText) return { ...rest, text: t ?? '' };
  let snippet: string | undefined;
  if (t) {
    const i = q ? String(t).toLowerCase().indexOf(q) : -1;
    snippet = i >= 0 ? '…' + String(t).slice(Math.max(0, i - 80), i + 160) + '…' : String(t).slice(0, 160);
  }
  return { ...rest, has_text: !!t, snippet };
};

async function callTool(dev: Device, name: string, a: Args, source: string) {
  const tz = dev.tz || 'Asia/Jerusalem';
  const now = nowText(tz);
  const today = now.today;
  if (WRITE_TOOLS.has(name) && !dev.allow_write)
    return fail('Changes are turned off in the app. The user can allow them in the app: ⚙️ settings → "✨ חיבור ל-Claude ו-ChatGPT" → "מותר גם לשנות".');

  switch (name) {
    case 'get_overview': {
      const tasks = (await items(dev.owner, 'task')).filter((t) => !t.done);
      const notes = await items(dev.owner, 'note');
      const alarms = await items(dev.owner, 'alarm');
      const weekEnd = weekEndOf(today);
      const next = alarms
        .filter((x) => x.enabled && x.nextRing)
        .sort((x, y) => String(x.nextRing).localeCompare(String(y.nextRing)))[0];
      return text({
        now,
        open_tasks: tasks.length,
        today: tasks.filter((t) => t.due === today).length,
        overdue: tasks.filter((t) => t.due && t.due < today).length,
        this_week: tasks.filter((t) => t.due && t.due >= today && t.due <= weekEnd).length,
        lists: (await items(dev.owner, 'list')).map((l) => l.name),
        notes: notes.length,
        pinned_notes: notes.filter((n) => n.pinned).map((n) => n.title || String(n.text ?? '').slice(0, 40)),
        alarms: alarms.length,
        next_alarm: next ? { label: next.label, time: next.time, next_ring: next.nextRing } : null,
        fitness: await (async () => {
          const f = await fitnessOverview(dev.owner, today);
          const extra = Act.overviewExtra(await activityCtx(dev, today, now.time));
          return f || extra ? { ...(f ?? {}), ...(extra ?? {}) } : null;
        })(),
        documents: await docsOverview(dev.owner, today),
        can_change: dev.allow_write,
        last_sync_from_phone: dev.last_sync,
      });
    }
    case 'list_tasks': {
      let tasks = await items(dev.owner, 'task');
      if (!a.include_done) tasks = tasks.filter((t) => !t.done);
      const r = rangeOf(a, today);
      if (r === 'overdue') tasks = tasks.filter((t) => !t.done && t.due && t.due < today);
      else if (r === 'no_date') tasks = tasks.filter((t) => !t.due);
      else if (r) tasks = tasks.filter((t) => t.due && t.due >= r[0] && t.due <= r[1]);
      if (a.list) tasks = tasks.filter((t) => String(t.list ?? '').includes(String(a.list)));
      if (a.query) {
        const q = String(a.query).toLowerCase();
        tasks = tasks.filter((t) => (String(t.title) + ' ' + String(t.notes ?? '')).toLowerCase().includes(q));
      }
      tasks.sort((x, y) => String(x.due ?? '9999').localeCompare(String(y.due ?? '9999')) || String(x.time ?? '').localeCompare(String(y.time ?? '')));
      return text({ now, range: Array.isArray(r) ? { from: r[0], to: r[1] } : r ?? 'all', count: tasks.length, tasks });
    }
    case 'list_notes': {
      let notes = await items(dev.owner, 'note');
      if (a.query) {
        const q = String(a.query).toLowerCase();
        notes = notes.filter((n) => (String(n.title ?? '') + ' ' + String(n.text ?? '')).toLowerCase().includes(q));
      }
      notes.sort((x, y) => Number(!!y.pinned) - Number(!!x.pinned) || String(y.updatedAt ?? '').localeCompare(String(x.updatedAt ?? '')));
      const limit = Math.max(1, Math.min(200, Number(a.limit) || 50));
      return text({ count: notes.length, notes: notes.slice(0, limit) });
    }
    case 'list_alarms':
      return text({ now, alarms: await items(dev.owner, 'alarm') });
    case 'get_ring_log': {
      const st = (await items(dev.owner, 'ringlog')).find((x) => x.id === 'status');
      if (!st) return text('No ring log yet: needs app version 1.62.0+ with "✨ חיבור ל-Claude ו-ChatGPT" on; it is sent at each sync.');
      return text({ now, ...st });
    }
    case 'get_clean_overview': {
      const c = await items(dev.owner, 'clean');
      const sum = c.find((x) => x.id === 'summary');
      if (!sum) return fail(CLEAN_OFF);
      return text({
        now,
        ...sum,
        app_trash_items: (c.find((x) => x.id === 'trash')?.list ?? []).length,
        rules: await items(dev.owner, 'cleanrule'),
        waiting_for_user_approval: await items(dev.owner, 'cleanpending'),
        recent_log: (await items(dev.owner, 'cleanlog')).sort((x, y) => String(y.at).localeCompare(String(x.at))).slice(0, 20),
        can_change: dev.allow_write,
      });
    }
    case 'list_clean_items': {
      const c = await items(dev.owner, 'clean');
      if (!c.length) return fail(CLEAN_OFF);
      const limit = Math.max(1, Math.min(300, Number(a.limit) || 50));
      const off = Math.max(0, Number(a.offset) || 0);
      let list: any[] = a.category === 'trash' ? c.find((x) => x.id === 'trash')?.list ?? [] : (await items(dev.owner, 'cleanitem')).filter((x) => x.cat === a.category);
      if (a.older_than_days) {
        const lim = addDays(today, -Number(a.older_than_days));
        list = list.filter((x) => String(x.date ?? x.trashed ?? '9999') <= lim);
      }
      if (a.min_size_mb) list = list.filter((x) => (Number(x.size_kb) || 0) >= Number(a.min_size_mb) * 1024);
      if (a.query) {
        const q = String(a.query).toLowerCase();
        list = list.filter((x) => (String(x.name) + ' ' + String(x.folder ?? x.was_in ?? '')).toLowerCase().includes(q));
      }
      const cnt = (c.find((x) => x.id === 'summary')?.categories ?? {})[a.category];
      return text({ category: a.category, label: cnt?.label, total_on_phone: cnt?.count, matching: list.length, offset: off, items: list.slice(off, off + limit) });
    }
    case 'view_clean_photos': {
      const ids: string[] = (Array.isArray(a.ids) ? a.ids : []).slice(0, 12).map(String);
      if (!ids.length) return fail('ids is required');
      const sum = (await items(dev.owner, 'clean')).find((x) => x.id === 'summary');
      if (!sum) return fail(CLEAN_OFF);
      if (!sum.thumbnails_allowed) return fail('Small pictures are off. The user can turn on "👀 תמונות קטנות" in the app: ⚙️ → "✨ חיבור ל-Claude ו-ChatGPT".');
      const { data } = await db.from('ai_items').select('id, data').eq('owner', dev.owner).eq('kind', 'cleanthumb').in('id', ids);
      const info = new Map((await items(dev.owner, 'cleanitem')).filter((x) => ids.includes(x.id)).map((x) => [x.id, x]));
      const content: any[] = [];
      for (const id of ids) {
        const row = (data ?? []).find((r: any) => r.id === id);
        const it = info.get(id);
        content.push({ type: 'text', text: `${id}: ${it ? `${it.name} · ${it.cat} · ${it.size_kb} KB · ${it.date ?? ''}` : 'unknown id'}${row ? '' : ' (no picture)'}` });
        if (row?.data?.b64) content.push({ type: 'image', data: row.data.b64, mimeType: 'image/jpeg' });
      }
      return { content };
    }
    case 'plan_trip': {
      const shared = await items(dev.owner, 'transit');
      const places = shared.find((x) => x.id === 'places')?.places ?? [];
      const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v : undefined);
      const r = await searchTrips({ from: str(a.from), to: str(a.to), arrive_by: str(a.arrive_by), depart_at: str(a.depart_at), count: Number(a.count) || undefined, places });
      return r.error ? fail(r.error) : text({ now, ...r });
    }
    case 'list_saved_trips': {
      const shared = await items(dev.owner, 'transit');
      if (!shared.length) return text(TRANSIT_OFF);
      return text({
        now,
        places: (shared.find((x) => x.id === 'places')?.places ?? []).map((p: any) => ({ name: p.name, label: p.label })),
        saved_trips: shared.find((x) => x.id === 'trips')?.trips ?? [],
        leave_lines: shared.find((x) => x.id === 'leave')?.lines ?? [],
      });
    }
    case 'list_documents': {
      let docs = await items(dev.owner, 'doc');
      if (!docs.length) return text('No documents are shared. The user can turn on "📄 גם מסמכים" in the app: ⚙️ → "✨ חיבור ל-Claude ו-ChatGPT".');
      if (!a.include_archived) docs = docs.filter((d) => !d.archived);
      if (a.folder) docs = docs.filter((d) => String(d.folder ?? '').includes(String(a.folder)));
      if (a.tag) docs = docs.filter((d) => (d.tags ?? []).some((t: string) => t.includes(String(a.tag))));
      const q = norm(a.query);
      if (q) {
        const words = q.split(' ').filter(Boolean);
        const hay = (d: any) => norm([d.name, d.folder, (d.tags ?? []).join(' '), d.note, d.text].join(' '));
        docs = docs.filter((d) => words.every((w) => hay(d).includes(w)));
      }
      docs.sort((x, y) => Number(!!y.fav) - Number(!!x.fav) || String(y.modified ?? '').localeCompare(String(x.modified ?? '')));
      const limit = Math.max(1, Math.min(100, Number(a.limit) || 30));
      return text({ count: docs.length, documents: docs.slice(0, limit).map((d) => docOut(d, false, q.split(' ')[0] ?? '')) });
    }
    case 'get_document': {
      const d = (await items(dev.owner, 'doc')).find((x) => x.id === a.document_id);
      if (!d) return fail('No document with this document_id. Call list_documents first.');
      return text(docOut(d, true));
    }
    case 'list_expiring_documents': {
      const days = Math.max(1, Math.min(730, Number(a.days) || 60));
      const end = addDays(today, days);
      const docs = (await items(dev.owner, 'doc'))
        .filter((d) => d.expiry && !d.archived && d.expiry <= end && (a.include_expired !== false || d.expiry >= today))
        .sort((x, y) => String(x.expiry).localeCompare(String(y.expiry)))
        .map((d) => ({ ...docOut(d), expired: d.expiry < today || undefined }));
      return text({ now, until: end, count: docs.length, documents: docs });
    }
    case 'list_exercises': {
      let ex = await items(dev.owner, 'exercise');
      if (a.group) ex = ex.filter((e) => String(e.group ?? '').includes(String(a.group)));
      const log = await items(dev.owner, 'workout');
      const stat = new Map<string, { n: number; last: string }>();
      for (const w of log) {
        const s0 = stat.get(w.exerciseId) ?? { n: 0, last: '' };
        s0.n++;
        if (String(w.date) > s0.last) s0.last = String(w.date);
        stat.set(w.exerciseId, s0);
      }
      ex.sort((x, y) => String(x.group ?? '').localeCompare(String(y.group ?? '')) || String(x.name).localeCompare(String(y.name)));
      return text({
        count: ex.length,
        exercises: ex.map((e) => ({ ...e, times_logged: stat.get(e.id)?.n ?? 0, last_date: stat.get(e.id)?.last || undefined })),
      });
    }
    case 'get_steps': {
      const all = await items(dev.owner, 'step');
      if (!all.length) return text('No steps yet: the step counter is in the app\'s fitness tab (👣), needs app version 1.40.0+ and the "physical activity" permission.');
      const [from, to] = a.range || a.from ? logRange(a, today) : [addDays(today, -6), today];
      const days = all.filter((d) => d.date >= from && d.date <= to).sort((x, y) => String(y.date).localeCompare(String(x.date)));
      const goal = all.find((d) => d.goal)?.goal ?? 8000;
      // steps counted during a ride don't count for the goal (1.68.0, as in the app)
      const forGoal = (d: any) => Math.max(0, (Number(d.steps) || 0) - (Number(d.in_ride) || 0));
      const byDate = new Map(all.map((d) => [String(d.date), forGoal(d)]));
      let streak = (byDate.get(today) ?? 0) >= goal ? 1 : 0;
      for (let d = addDays(today, -1); (byDate.get(d) ?? 0) >= goal; d = addDays(d, -1)) streak++;
      const past = days.filter((d) => d.date !== today);
      const best = all.reduce((b: any, d: any) => (!b || d.steps > b.steps ? d : b), null);
      const walks = (await items(dev.owner, 'walk'))
        .filter((w) => String(w.start).slice(0, 10) >= from && String(w.start).slice(0, 10) <= to)
        .sort((x, y) => String(y.start).localeCompare(String(x.start)));
      return text({
        now,
        from,
        to,
        goal,
        note: 'km uses the user\'s stride setting – an estimate. in_ride = steps counted while riding (probably false steps; included in steps, not counted for the goal – the app shows steps minus in_ride).',
        days: days.map((d) => ({
          date: d.date,
          weekday: DAY_NAMES[weekday(d.date)],
          steps: d.steps,
          goal_met: forGoal(d) >= goal,
          in_ride: d.in_ride,
          ...(days.length === 1 && d.hours ? { per_hour: d.hours } : {}),
        })),
        average_per_day: past.length ? Math.round(past.reduce((x, d) => x + (Number(d.steps) || 0), 0) / past.length) : null,
        days_goal_met: days.filter((d) => forGoal(d) >= goal).length,
        streak_days: streak,
        best_day_ever: best ? { date: best.date, steps: best.steps } : null,
        walks,
      });
    }
    case 'get_activity_history':
    case 'get_activity_summary': {
      const ctx = await activityCtx(dev, today, now.time);
      if (!ctx.steps.length) return text(NO_STEPS);
      const r = Act.resolveRange(a, today, Act.firstDayOf(ctx), name === 'get_activity_history' ? 'last_7_days' : 'this_week');
      if (typeof r === 'string') return fail(r);
      const meta = { now, tracking_since: Act.firstDayOf(ctx), phone_last_sync: dev.last_sync, assumptions: Act.assumptions(ctx) };
      if (name === 'get_activity_summary') return text({ ...meta, ...Act.summary(ctx, r) });
      return text({ ...meta, from: r.from, to: r.to, range: r.label, definitions: Act.DEFINITIONS, days: Act.buildDays(ctx, r.from, r.to).reverse() });
    }
    case 'get_activity_goals': {
      const ctx = await activityCtx(dev, today, now.time);
      if (!ctx.steps.length) return text(NO_STEPS);
      return text({ now, ...Act.goals(ctx), phone_last_sync: dev.last_sync });
    }
    case 'get_activity_trends': {
      const ctx = await activityCtx(dev, today, now.time);
      if (!ctx.steps.length) return text(NO_STEPS);
      const w = a.weeks === undefined ? 8 : Number(a.weeks);
      const m = a.months === undefined ? 6 : Number(a.months);
      if (!Number.isInteger(w) || w < 1 || w > 52) return fail('Invalid "weeks": an integer 1–52.');
      if (!Number.isInteger(m) || m < 1 || m > 24) return fail('Invalid "months": an integer 1–24.');
      return text({ now, ...Act.trends(ctx, w, m), assumptions: Act.assumptions(ctx) });
    }
    case 'get_coach_sets': {
      const all = await items(dev.owner, 'coach');
      if (!all.length) return text('No coach sets yet: the AI coach is in the app\'s fitness tab (🎯 מאמן), app version 1.45.0+.');
      const [from, to] = logRange(a, today);
      let list = all.filter((x) => x.date >= from && x.date <= to);
      if (a.exercise) {
        const q = norm(a.exercise);
        list = list.filter((x) => norm(x.exercise).includes(q));
      }
      list.sort((x, y) => String(y.time).localeCompare(String(x.time)));
      const best = new Map<string, any>();
      for (const x of all) if (x.technique_score != null && (!best.has(x.exercise) || x.technique_score > best.get(x.exercise).technique_score)) best.set(x.exercise, x);
      return text({
        now,
        from,
        to,
        note: 'Camera-based estimates (one phone camera, no depth). Not a medical assessment.',
        sets: list.map(({ id: _id, ...x }) => x),
        best_score_per_exercise: [...best.values()].map((x) => ({ exercise: x.exercise, score: x.technique_score, date: x.date, reps: x.reps, hold_sec: x.hold_sec })),
      });
    }
    case 'get_workout_log': {
      const [from, to] = logRange(a, today);
      let log = (await items(dev.owner, 'workout')).filter((w) => w.date >= from && w.date <= to);
      if (a.exercise) {
        const q = norm(a.exercise);
        log = log.filter((w) => norm(w.exercise).includes(q));
      }
      const byDate = new Map<string, any[]>();
      for (const w of log) byDate.set(w.date, [...(byDate.get(w.date) ?? []), { exercise: w.exercise, group: w.group, sets: w.sets, note: w.note }]);
      const days = [...byDate.entries()].sort((x, y) => y[0].localeCompare(x[0])).map(([date, exercises]) => ({ date, weekday: DAY_NAMES[weekday(date)], exercises }));
      return text({ now, from, to, workout_days: days.length, days });
    }
    case 'get_exercise_progress': {
      const ex = findExercise(await items(dev.owner, 'exercise'), String(a.exercise ?? ''));
      const log = (await items(dev.owner, 'workout'))
        .filter((w) => (ex ? w.exerciseId === ex.id : norm(w.exercise) === norm(a.exercise)))
        .sort((x, y) => String(x.date).localeCompare(String(y.date)));
      if (!log.length) return text(`No journal entries for "${a.exercise}". Call list_exercises for the exact names.`);
      let bestW = 0, bestRM = 0, bestVol = 0;
      const sessions = log.map((w) => {
        const sets = workSets(w.sets);
        const top = sets.reduce((m: any, x: any) => (!m || (x.weight ?? 0) > (m.weight ?? 0) || ((x.weight ?? 0) === (m.weight ?? 0) && x.reps > m.reps) ? x : m), null);
        const vol = sets.reduce((v: number, x: any) => v + (x.weight ?? 0) * x.reps, 0);
        const rm = sets.reduce((v: number, x: any) => Math.max(v, (x.weight ?? 0) * (1 + x.reps / 30)), 0);
        const rec: string[] = [];
        if ((top?.weight ?? 0) > bestW) { bestW = top.weight; rec.push('weight'); }
        if (rm > bestRM + 0.01) { bestRM = rm; rec.push('1rm'); }
        if (vol > bestVol) { bestVol = vol; rec.push('volume'); }
        return { date: w.date, sets: sets.length, top_set: top ? { reps: top.reps, weight: top.weight } : null, volume_kg: Math.round(vol), est_1rm: Math.round(rm * 10) / 10, new_records: rec.length && log.length > 1 ? rec : undefined };
      });
      return text({ exercise: ex?.name ?? a.exercise, group: ex?.group, workouts: sessions.length, best: { weight: bestW, est_1rm: Math.round(bestRM * 10) / 10, volume_kg: Math.round(bestVol) }, sessions: sessions.slice(-60) });
    }
    case 'get_workout_plan': {
      const plans = await plansOf(dev.owner);
      if (!plans.length) return text('There is no saved workout plan. You can build one with save_workout_plan.');
      const weekEnd = addDays(today, 6);
      const upcoming: any[] = [];
      for (let d = today; d <= weekEnd; d = addDays(d, 1)) {
        for (const p of plans) {
          const n = planToday(p, d);
          if (n) upcoming.push({ date: d, weekday: DAY_NAMES[weekday(d)], plan: p.name, plan_day: n });
        }
      }
      return text({
        now,
        plans: plans.map((p) => {
          const sc = p.schedule;
          return {
            id: p.id,
            name: p.name,
            days: p.days,
            schedule: sc ? { ...sc, weekday_names: (sc.weekdays ?? []).map((w: any) => (w === null || w === undefined ? null : DAY_NAMES[w])) } : null,
          };
        }),
        planned_today: plannedToday(plans, today),
        next_7_days: upcoming,
      });
    }
  }

  // ---- changes: queued for the phone, shown at once in the cloud copy
  let args: Args;
  let preview: { kind: string; id: string; data: any } | null = null;
  let removeId: string | null = null;
  let done = '';
  if (name === 'create_task') {
    const title = String(a.title ?? '').trim();
    if (!title) return fail('title is required');
    if (a.due && !YMD.test(a.due)) return fail('due must be YYYY-MM-DD');
    if (a.time && !HHMM.test(a.time)) return fail('time must be HH:MM');
    const id = newId();
    args = {
      id,
      title: title.slice(0, 300),
      due: a.due || (a.time ? today : undefined),
      time: a.time ? a.time.padStart(5, '0') : undefined,
      notes: a.notes ? String(a.notes).slice(0, 4000) : undefined,
      list: a.list ? String(a.list) : undefined,
      star: !!a.star,
      repeatDays: Array.isArray(a.repeat_days) ? a.repeat_days.filter((d: any) => d >= 0 && d <= 6) : undefined,
      repeatEvery: a.repeat_every_days ? Number(a.repeat_every_days) : undefined,
      repeatMonthDay: a.repeat_month_day ? Number(a.repeat_month_day) : undefined,
    };
    preview = { kind: 'task', id, data: { id, title: args.title, due: args.due, time: args.time, notes: args.notes, list: args.list, star: args.star, done: false, pending: true } };
    done = `Task "${args.title}" sent to the phone`;
  } else if (name === 'complete_task') {
    const t = (await items(dev.owner, 'task')).find((x) => x.id === a.task_id);
    if (!t) return fail('No task with this task_id. Call list_tasks first.');
    args = { task_id: t.id };
    if (!t.repeat) preview = { kind: 'task', id: t.id, data: { ...t, done: true, pending: true } };
    done = `Task "${t.title}" marked done`;
  } else if (name === 'create_note') {
    const body = String(a.text ?? '').trim();
    if (!body) return fail('text is required');
    const id = newId();
    args = { id, title: String(a.title ?? '').slice(0, 200), text: body.slice(0, 20000), pinned: !!a.pinned };
    preview = { kind: 'note', id, data: { id, title: args.title, text: args.text, pinned: args.pinned, updatedAt: new Date().toISOString(), pending: true } };
    done = `Note "${args.title || body.slice(0, 30)}" sent to the phone`;
  } else if (name === 'create_alarm') {
    if (!HHMM.test(String(a.time ?? ''))) return fail('time must be HH:MM');
    if (a.date && !YMD.test(a.date)) return fail('date must be YYYY-MM-DD');
    const id = newId();
    const days = Array.isArray(a.days) ? [...new Set<number>(a.days.filter((d: any) => d >= 0 && d <= 6))].sort() : [];
    args = { id, time: a.time.padStart(5, '0'), label: String(a.label ?? '').slice(0, 100), days, date: days.length ? undefined : a.date };
    preview = { kind: 'alarm', id, data: { id, label: args.label, time: args.time, days, date: args.date, enabled: true, pending: true } };
    done = `Alarm ${args.time}${args.label ? ` "${args.label}"` : ''} sent to the phone`;
  } else if (name === 'update_alarm' || name === 'delete_alarm') {
    const al = (await items(dev.owner, 'alarm')).find((x) => x.id === a.alarm_id);
    if (!al) return fail('No alarm with this alarm_id. Call list_alarms first.');
    if (name === 'delete_alarm') {
      args = { alarm_id: al.id };
      removeId = al.id;
      done = `Alarm ${al.time} "${al.label ?? ''}" deleted`;
    } else {
      if (a.time !== undefined && !HHMM.test(String(a.time))) return fail('time must be HH:MM');
      if (a.date !== undefined && a.date !== null && a.date !== '' && !YMD.test(a.date)) return fail('date must be YYYY-MM-DD');
      args = { alarm_id: al.id };
      if (a.time !== undefined) args.time = String(a.time).padStart(5, '0');
      if (a.label !== undefined) args.label = String(a.label).slice(0, 100);
      if (Array.isArray(a.days)) args.days = [...new Set<number>(a.days.filter((d: any) => d >= 0 && d <= 6))].sort();
      if (a.date !== undefined) args.date = a.date || null;
      if (typeof a.enabled === 'boolean') args.enabled = a.enabled;
      preview = { kind: 'alarm', id: al.id, data: { ...al, ...args, id: al.id, pending: true } };
      delete preview.data.alarm_id;
      done = `Alarm "${al.label || al.time}" updated`;
    }
  } else if (name === 'clean_up' || name === 'manage_clean_rules') {
    if (!(await items(dev.owner, 'clean')).some((x) => x.id === 'summary')) return fail(CLEAN_OFF);
    const ops = ['trash_items', 'restore', 'gmail_trash_group', 'gmail_trash_sender', 'gmail_trash_query', 'gmail_unsubscribe', 'drive_trash', 'empty_gmail_spam', 'empty_gmail_trash', 'empty_drive_trash', 'empty_app_trash', 'compress_photos', 'compress_videos', 'strip_motion', 'uninstall_apps'];
    if (name === 'clean_up' && !ops.includes(String(a.op))) return fail('unknown op');
    if (name === 'manage_clean_rules' && a.op !== 'add' && a.op !== 'delete') return fail('op must be add or delete');
    if (name === 'manage_clean_rules' && a.op === 'add' && !a.what) return fail('what is required');
    if (a.op === 'trash_items' && !(Array.isArray(a.ids) && a.ids.length)) return fail('ids is required');
    if (a.op === 'gmail_trash_query' && !String(a.query ?? '').trim()) return fail('query is required');
    args = { ...a };
    const waits = ['empty_gmail_spam', 'empty_gmail_trash', 'empty_drive_trash', 'empty_app_trash', 'compress_photos', 'compress_videos', 'strip_motion', 'uninstall_apps'].includes(String(a.op));
    if (a.op === 'trash_items') {
      // gone at once from the cloud copy (back if the phone couldn't move them)
      await db.from('ai_items').delete().eq('owner', dev.owner).eq('kind', 'cleanitem').in('id', a.ids.map(String));
    }
    done =
      name === 'manage_clean_rules'
        ? `Rule ${a.op === 'add' ? 'saved' : 'deletion'} sent to the phone`
        : waits
        ? `Request "${a.op}" sent. It cannot be taken back, so it waits until the user taps "✓ אשר" in the app (🧹 ניקוי)`
        : `Cleaning "${a.op}" sent to the phone (phone files go to the app trash for 30 days; mails/Drive to Google's trash)`;
  } else if (name === 'update_document') {
    const d = (await items(dev.owner, 'doc')).find((x) => x.id === a.document_id);
    if (!d) return fail('No document with this document_id. Call list_documents first.');
    if (a.expiry !== undefined && a.expiry !== '' && !YMD.test(String(a.expiry))) return fail('expiry must be YYYY-MM-DD or ""');
    args = { id: d.id };
    if (a.expiry !== undefined) args.expiry = a.expiry || '';
    if (a.remind_days !== undefined) args.remind_days = Math.max(0, Math.min(365, Math.round(Number(a.remind_days) || 0)));
    if (typeof a.renew_yearly === 'boolean') args.renew_yearly = a.renew_yearly;
    if (Array.isArray(a.tags)) args.tags = [...new Set(a.tags.map((t: any) => String(t).trim().slice(0, 30)).filter(Boolean))].slice(0, 12);
    if (a.note !== undefined) args.note = String(a.note).slice(0, 1000);
    if (typeof a.fav === 'boolean') args.fav = a.fav;
    if (Object.keys(args).length < 2) return fail('nothing to change');
    const upd: any = { ...d, pending: true };
    if (args.expiry !== undefined) {
      upd.expiry = args.expiry || undefined;
      upd.remind_days = args.expiry ? args.remind_days ?? d.remind_days ?? 30 : undefined;
    } else if (args.remind_days !== undefined) upd.remind_days = args.remind_days;
    if (args.tags) upd.tags = args.tags;
    if (args.note !== undefined) upd.note = args.note || undefined;
    if (args.fav !== undefined) upd.fav = args.fav || undefined;
    if (args.renew_yearly !== undefined) upd.renew_yearly = args.renew_yearly || undefined;
    preview = { kind: 'doc', id: d.id, data: upd };
    done = `Details of "${d.name}" sent to the phone`;
  } else if (name === 'create_exercise') {
    const nm = String(a.name ?? '').trim().slice(0, 80);
    if (!nm) return fail('name is required');
    const exs = await items(dev.owner, 'exercise');
    if (findExercise(exs, nm)) return fail(`"${nm}" is already in the list.`);
    const id = newId();
    args = { id, name: nm, group: a.group ? String(a.group).slice(0, 40) : undefined, en: a.en ? String(a.en).slice(0, 80) : undefined, restSec: a.rest_sec ? Math.max(10, Math.min(600, Number(a.rest_sec))) : undefined };
    preview = { kind: 'exercise', id, data: { ...args, pending: true } };
    done = `Exercise "${nm}" sent to the phone`;
  } else if (name === 'log_workout') {
    const nm = String(a.exercise ?? '').trim().slice(0, 80);
    if (!nm) return fail('exercise is required');
    const date = a.date || today;
    if (!YMD.test(date)) return fail('date must be YYYY-MM-DD');
    if (date > today) return fail('date cannot be in the future');
    const sets = (Array.isArray(a.sets) ? a.sets : [])
      .slice(0, 30)
      .map((x: any) => ({ reps: Math.max(0, Math.round(Number(x?.reps) || 0)), weight: x?.weight != null && Number(x.weight) > 0 ? Math.round(Number(x.weight) * 100) / 100 : undefined, warmup: x?.warmup ? true : undefined }))
      .filter((x: any) => x.reps > 0);
    if (!sets.length) return fail('sets need reps');
    const exs = await items(dev.owner, 'exercise');
    let ex = findExercise(exs, nm);
    const newEx = ex ? null : { id: newId(), name: nm, group: a.group ? String(a.group).slice(0, 40) : undefined };
    if (newEx) ex = newEx;
    const existing = (await items(dev.owner, 'workout')).find((w) => w.exerciseId === ex.id && w.date === date);
    const id = existing?.id ?? newId();
    args = { id, date, exercise_id: ex.id, sets, note: a.note ? String(a.note).slice(0, 500) : undefined, new_exercises: newEx ? [newEx] : undefined };
    preview = { kind: 'workout', id, data: { id, date, exerciseId: ex.id, exercise: ex.name, group: ex.group, sets: [...(existing?.sets ?? []), ...sets], note: args.note ?? existing?.note, pending: true } };
    if (newEx) await db.from('ai_items').upsert({ owner: dev.owner, kind: 'exercise', id: newEx.id, data: { ...newEx, pending: true }, updated_at: new Date().toISOString() });
    done = `${sets.length} sets of "${ex.name}" on ${date} sent to the phone${newEx ? ' (new exercise added)' : ''}`;
  } else if (name === 'save_workout_plan') {
    const rawDays = Array.isArray(a.days) ? a.days.slice(0, 7) : [];
    const days = rawDays
      .map((d: any) => ({
        name: String(d?.name ?? '').trim().slice(0, 80),
        exercises: (Array.isArray(d?.exercises) ? d.exercises : [])
          .slice(0, 12)
          .map((e: any) => ({
            name: String(e?.name ?? '').trim().slice(0, 80),
            en: e?.en ? String(e.en).slice(0, 80) : undefined,
            group: e?.group ? String(e.group).slice(0, 40) : undefined,
            sets: Math.max(1, Math.min(10, Math.round(Number(e?.sets) || 3))),
            reps: String(e?.reps ?? '8-12').slice(0, 30),
          }))
          .filter((e: any) => e.name),
      }))
      .filter((d: any) => d.name && d.exercises.length);
    if (!days.length) return fail('days with exercises are required');
    let schedule: any = undefined;
    if (Array.isArray(a.weekdays) && a.weekdays.some((w: any) => Number.isInteger(w))) {
      if (a.from && !YMD.test(a.from)) return fail('from must be YYYY-MM-DD');
      if (a.until && !YMD.test(a.until)) return fail('until must be YYYY-MM-DD');
      schedule = {
        weekdays: days.map((_: any, i: number) => (Number.isInteger(a.weekdays[i]) && a.weekdays[i] >= 0 && a.weekdays[i] <= 6 ? a.weekdays[i] : null)),
        from: a.from || today,
        until: a.until || undefined,
      };
    }
    const exs = await items(dev.owner, 'exercise');
    const newEx: any[] = [];
    for (const d of days)
      for (const e of d.exercises)
        if (!findExercise(exs, e.name) && !findExercise(newEx, e.name)) newEx.push({ id: newId(), name: e.name, en: e.en, group: e.group });
    // each plan is a tab (1.38.0): a new id = a new tab, an existing id = replace that tab
    const plans = await plansOf(dev.owner);
    let id = newId();
    let pname = a.name ? String(a.name).trim().slice(0, 40) : '';
    if (a.replace_plan_id) {
      const old = plans.find((p) => String(p.id) === String(a.replace_plan_id));
      if (!old) return fail('replace_plan_id not found – call get_workout_plan for the ids');
      id = String(old.id);
      pname ||= old.name;
    }
    pname ||= `תוכנית ${plans.length + 1}`;
    args = { id, name: pname, days, schedule, new_exercises: newEx.length ? newEx : undefined };
    preview = { kind: 'plan', id, data: { id, name: pname, days, schedule, pending: true } };
    for (const e of newEx) await db.from('ai_items').upsert({ owner: dev.owner, kind: 'exercise', id: e.id, data: { ...e, pending: true }, updated_at: new Date().toISOString() });
    done = `Workout plan "${pname}" (${days.length} days${schedule ? ', on the calendar' : ''}${a.replace_plan_id ? ', replacing the old one' : ', as a new tab'}) sent to the phone${newEx.length ? `; ${newEx.length} new exercises added` : ''}`;
  } else {
    return fail('unknown tool');
  }

  const { count } = await db.from('ai_commands').select('id', { count: 'exact', head: true }).eq('owner', dev.owner).is('applied_at', null);
  if ((count ?? 0) >= 50) return fail('Too many changes are waiting for the phone. Ask the user to open the app first.');
  const { error } = await db.from('ai_commands').insert({ owner: dev.owner, action: name, args, source });
  if (error) return fail('Could not save the change, try again.');
  if (preview) await db.from('ai_items').upsert({ owner: dev.owner, kind: preview.kind, id: preview.id, data: preview.data, updated_at: new Date().toISOString() });
  if (removeId) await db.from('ai_items').delete().eq('owner', dev.owner).eq('kind', 'alarm').eq('id', removeId);
  const pushed = await pushPhone(dev);
  return text(
    done +
      (pushed
        ? '. The phone was notified and will apply it within seconds.'
        : '. The phone will apply it the next time the app syncs (when the app opens, or within about 15 minutes in the background).') +
      ' The user can undo it in the app.'
  );
}

// ------------------------------------------------------------------ MCP over HTTP (stateless JSON responses)

const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

async function mcp(req: Request, key: string): Promise<Response> {
  if (req.method === 'GET') return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'POST' } });
  if (req.method === 'DELETE') return new Response(null, { status: 204 });
  if (req.method !== 'POST') return new Response('Method Not Allowed', { status: 405 });
  const dev = await deviceFor(key);
  if (!dev) return json({ jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Unknown or replaced key. Copy the address again from the app.' } }, 404);
  // OAuth (Claude / ChatGPT): the access token is the same personal key; without it → 401 that points to our metadata
  const auth = req.headers.get('authorization') ?? '';
  if (!auth.toLowerCase().startsWith('bearer ') || auth.slice(7).trim() !== key)
    return json({ jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Unauthorized' } }, 401, {
      'WWW-Authenticate': `Bearer resource_metadata="${BASE}/mcp/${key}/oauth-protected-resource"`,
    });
  const ua = (req.headers.get('user-agent') ?? '').toLowerCase();
  const source = ua.includes('openai') || ua.includes('chatgpt') ? 'ChatGPT' : 'Claude';
  let msg: any;
  try {
    msg = await req.json();
  } catch {
    return json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, 400);
  }
  const handle = async (m: any) => {
    if (m.id === undefined || m.id === null) return null; // notification
    const ok = (result: unknown) => ({ jsonrpc: '2.0', id: m.id, result });
    switch (m.method) {
      case 'initialize': {
        const v = VERSIONS.includes(m.params?.protocolVersion) ? m.params.protocolVersion : '2025-06-18';
        return ok({
          protocolVersion: v,
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'yoman-shulchan-avoda', title: 'יומן ושולחן עבודה', version: '1.67.0' },
          instructions:
            "Personal Hebrew Android app 'יומן ושולחן עבודה' (tasks, notes, alarm clocks, fitness: exercises, workout journal, workout plan, steps and activity history/summary/goals/trends; documents: details and scanned text, if shared; cleaner: phone storage, Gmail and Drive cleaning with an app trash and fixed rules, if shared; public transport in Israel: plan_trip answers when to leave and which lines to take). Call get_overview first for today's date in the user's time zone. Answer in Hebrew. Changes are queued to the phone and can be undone there.",
        });
      }
      case 'ping':
        return ok({});
      case 'tools/list':
        return ok({ tools: TOOLS });
      case 'tools/call':
        try {
          return ok(await callTool(dev, String(m.params?.name), m.params?.arguments ?? {}, source));
        } catch (e) {
          return ok(fail('Error: ' + String((e as Error)?.message ?? e)));
        }
      default:
        return { jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'Method not found' } };
    }
  };
  if (Array.isArray(msg)) {
    const out = (await Promise.all(msg.map(handle))).filter(Boolean);
    return out.length ? json(out) : new Response(null, { status: 202 });
  }
  const r = await handle(msg);
  return r ? json(r) : new Response(null, { status: 202 });
}

// ------------------------------------------------------------------ OAuth (so Claude.ai / ChatGPT can connect)
// supabase.co answers 401 at its root /.well-known paths, so the metadata lives inside this function, per key.
// Consent = having the key: it is in every URL, so /authorize approves at once (no page; HTML isn't served here).

const BASE = (Deno.env.get('SUPABASE_URL') ?? '').replace(/\/$/, '') + '/functions/v1/board';
const issuerOf = (key: string) => `${BASE}/oauth/${key}`;

let hmacKey: CryptoKey | null = null;
async function sign(data: string): Promise<string> {
  if (!hmacKey) {
    const raw = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('board-oauth:' + Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')));
    hmacKey = await crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  }
  return b64url(new Uint8Array(await crypto.subtle.sign('HMAC', hmacKey, new TextEncoder().encode(data))));
}
const b64urlText = (s: string) => b64url(new TextEncoder().encode(s));
const fromB64url = (s: string) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)));
async function pkceS256(verifier: string) {
  return b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
}
const oauthErr = (error: string, desc = '') => json({ error, error_description: desc }, 400, { 'Cache-Control': 'no-store' });

async function oauth(req: Request, key: string, rest: string): Promise<Response> {
  if (!(await deviceFor(key))) return json({ error: 'invalid_client', error_description: 'unknown or replaced key' }, 404);
  const iss = issuerOf(key);
  if (rest === '/.well-known/openid-configuration' || rest === '/.well-known/oauth-authorization-server') {
    return json({
      issuer: iss,
      authorization_endpoint: `${iss}/authorize`,
      token_endpoint: `${iss}/token`,
      registration_endpoint: `${iss}/register`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
      scopes_supported: ['board'],
      subject_types_supported: ['public'],
      id_token_signing_alg_values_supported: ['RS256'],
    });
  }
  if (rest === '/register' && req.method === 'POST') {
    const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    return json(
      {
        client_id: 'c_' + b64url(crypto.getRandomValues(new Uint8Array(12))),
        client_id_issued_at: Math.floor(Date.now() / 1000),
        client_name: b.client_name ?? 'AI',
        redirect_uris: Array.isArray(b.redirect_uris) ? b.redirect_uris : [],
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
        scope: 'board',
      },
      201
    );
  }
  if (rest === '/authorize' && req.method === 'GET') {
    const q = new URL(req.url).searchParams;
    const redirect = q.get('redirect_uri') ?? '';
    if (!/^https:\/\//.test(redirect) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(redirect)) return oauthErr('invalid_request', 'redirect_uri');
    const to = new URL(redirect);
    const state = q.get('state');
    if (state) to.searchParams.set('state', state);
    to.searchParams.set('iss', iss);
    const challenge = q.get('code_challenge') ?? '';
    if (!challenge || (q.get('code_challenge_method') ?? 'S256') !== 'S256') {
      to.searchParams.set('error', 'invalid_request');
      return Response.redirect(to.toString(), 302);
    }
    const payload = b64urlText(JSON.stringify({ k: await sha256(key), c: challenge, r: redirect, e: Date.now() + 10 * 60000 }));
    to.searchParams.set('code', payload + '.' + (await sign(payload)));
    return Response.redirect(to.toString(), 302);
  }
  if (rest === '/token' && req.method === 'POST') {
    const f = new URLSearchParams(await req.text());
    const tokens = () =>
      json(
        { access_token: key, token_type: 'Bearer', expires_in: 315360000, refresh_token: key, scope: 'board' },
        200,
        { 'Cache-Control': 'no-store', Pragma: 'no-cache' }
      );
    if (f.get('grant_type') === 'refresh_token') return f.get('refresh_token') === key ? tokens() : oauthErr('invalid_grant');
    if (f.get('grant_type') !== 'authorization_code') return oauthErr('unsupported_grant_type');
    const [payload, sig] = String(f.get('code') ?? '').split('.');
    if (!payload || !sig || sig !== (await sign(payload))) return oauthErr('invalid_grant', 'code');
    let c: { k: string; c: string; r: string; e: number };
    try {
      c = JSON.parse(fromB64url(payload));
    } catch {
      return oauthErr('invalid_grant', 'code');
    }
    if (c.k !== (await sha256(key)) || c.e < Date.now()) return oauthErr('invalid_grant', 'expired');
    if (f.get('redirect_uri') && f.get('redirect_uri') !== c.r) return oauthErr('invalid_grant', 'redirect_uri');
    if ((await pkceS256(f.get('code_verifier') ?? '')) !== c.c) return oauthErr('invalid_grant', 'code_verifier');
    return tokens();
  }
  return json({ error: 'not found' }, 404);
}

// ------------------------------------------------------------------ router

Deno.serve(async (req) => {
  const path = new URL(req.url).pathname.replace(/^.*?\/board/, '');
  try {
    if (path === '/app/register' && req.method === 'POST') return await appRegister();
    if (path === '/app/sync' && req.method === 'POST') return await appSync(req);
    const prm = path.match(/^\/mcp\/([^/]+)\/oauth-protected-resource$/);
    if (prm) {
      if (!(await deviceFor(prm[1]))) return json({ error: 'not found' }, 404);
      return json({
        resource: `${BASE}/mcp/${prm[1]}`,
        authorization_servers: [issuerOf(prm[1])],
        bearer_methods_supported: ['header'],
        scopes_supported: ['board'],
        resource_name: 'יומן ושולחן עבודה',
      });
    }
    const m = path.match(/^\/mcp\/([^/]+)\/?$/);
    if (m) return await mcp(req, m[1]);
    const o = path.match(/^\/oauth\/([^/]+)(\/.*)$/);
    if (o) return await oauth(req, o[1], o[2]);
    return json({ error: 'not found' }, 404);
  } catch (e) {
    return json({ error: String((e as Error)?.message ?? e) }, 500);
  }
});
