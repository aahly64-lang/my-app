// ⏱️ Countdown timers (1.53.0): several at once, quick buttons, my timers (with stages / repeat), history,
// settings. The phone keeps the truth while a timer runs (the stored ring: TimerRing.kt) – the app reads it,
// so a stage that changed or "+1" pressed on the lock screen shows up here too.
import { GeoAlarm, RingSpec } from '../modules/geo-alarm';
import { readJson, writeJson } from './storage';
import { setShortcutGroup } from './shortcuts';

export interface Seg {
  name: string;
  sec: number;
}

/** A timer as saved in "⭐ my timers" / history. */
export interface TimerDef {
  id: string;
  name: string; // may start with an emoji: "🥚 ביצה רכה"
  segs: Seg[]; // one or more stages
  loops: number; // extra rounds after the first: 0 = once, n, -1 = until stopped
  sleep?: boolean; // 😴 stop music / video at the end, no ring
}

export interface RunTimer {
  tid: string;
  def: TimerDef;
  step: number; // stage index
  round: number; // 1-based
  endAt: number | null; // running: end of the current stage
  pausedMs: number | null; // paused: what's left of the current stage
  segSec: number; // length of the current stage (for the progress ring), may grow with +1
  doneAt?: number; // finished (ringing)
  extra?: boolean; // +1 / +5 after the end
}

export interface TimerSettings {
  sound: string; // '' = the phone's alarm sound, 'beep' = timer beep, or a sound uri
  soundName: string;
  volume: 'low' | 'mid' | 'full';
  ringMin: number; // 1 / 3 / 5, 0 = until stopped (up to half an hour)
  vibrate: boolean;
  style: 'full' | 'short'; // full screen ring / a few beeps + notification
  speak: boolean; // say "<name> – time's up"
  warn: 'off' | 'beep' | 'voice'; // a minute before the end
  quick: number[]; // quick buttons, seconds
  flip: boolean; // 📳 flip / shake to stop
  shortcut: string; // app-icon shortcut: 'q:<sec>' or 'f:<my timer id>'
}

export interface TimersData {
  running: RunTimer[];
  favorites: TimerDef[];
  history: { def: TimerDef; at: number }[];
  settings: TimerSettings;
}

export const DEFAULT_SETTINGS: TimerSettings = {
  sound: '',
  soundName: '',
  volume: 'full',
  ringMin: 5,
  vibrate: true,
  style: 'full',
  speak: false,
  warn: 'off',
  quick: [60, 180, 300, 600, 900, 1800],
  flip: false,
  shortcut: 'q:300',
};

const KEY = '@avi_timers_v2';
const OLD_KEY = '@avi_timer_v1';
const HISTORY_MAX = 15;

export const ringIdOf = (tid: string) => `timer:${tid}`;
export const newTid = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export async function loadTimers(): Promise<TimersData> {
  const d = await readJson<Partial<TimersData>>(KEY);
  if (!d) {
    // 1.52 and before: one timer with the last time (the old ring is cancelled – the new card starts at 00:00)
    if (await readJson(OLD_KEY)) GeoAlarm.cancelRing('timer');
  }
  return {
    running: d?.running ?? [],
    favorites: d?.favorites ?? [],
    history: d?.history ?? [],
    settings: { ...DEFAULT_SETTINGS, ...(d?.settings ?? {}) },
  };
}

export const saveTimers = (d: TimersData) => writeJson(KEY, d);

// ---------------------------------------------------------------- text

export function clock(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${String(m).padStart(2, '0')}:${ss}`;
}

/** "5 דק'", "1:30 שע'", "45 שנ'", "2 דק' 30 שנ'" */
export function shortDur(sec: number): string {
  if (sec < 60) return `${sec} שנ'`;
  if (sec % 3600 === 0) return sec === 3600 ? 'שעה' : `${sec / 3600} שע'`;
  if (sec >= 3600) return `${Math.floor(sec / 3600)}:${String(Math.floor((sec % 3600) / 60)).padStart(2, '0')} שע'`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return s ? `${m}:${String(s).padStart(2, '0')} דק'` : `${m} דק'`;
}

export const totalSec = (d: TimerDef) => d.segs.reduce((a, s) => a + s.sec, 0);

export function defTitle(d: TimerDef): string {
  if (d.name.trim()) return d.name.trim();
  if (d.sleep) return `😴 טיימר שינה ${shortDur(totalSec(d))}`;
  return `טיימר ${shortDur(totalSec(d))}`;
}

/** "3 שלבים · 25 דק'", "🔁 כל 30 דק' · 4 פעמים" */
export function defSub(d: TimerDef): string {
  const parts: string[] = [];
  if (d.segs.length > 1) parts.push(`${d.segs.length} שלבים · ${shortDur(totalSec(d))}`);
  if (d.loops !== 0) parts.push(`🔁 כל ${shortDur(totalSec(d))} · ${d.loops < 0 ? 'עד שעוצרים' : `${d.loops + 1} פעמים`}`);
  if (d.sleep) parts.push('😴 עוצר מוזיקה');
  return parts.join(' · ');
}

// ---------------------------------------------------------------- ring (native)

function ringSpec(t: RunTimer, s: TimerSettings, endAt: number): RingSpec {
  const d = t.def;
  const segs = t.extra ? [] : d.segs.slice(t.step + 1);
  const cur = t.extra ? '' : d.segs[t.step]?.name ?? '';
  return {
    id: ringIdOf(t.tid),
    at: endAt,
    title: defTitle(d),
    body: 'הזמן נגמר',
    kind: 'timer',
    sound: s.sound,
    durationMs: s.ringMin > 0 ? s.ringMin * 60_000 : 30 * 60_000,
    snoozeMin: 0,
    snoozeLeft: 0,
    daysMask: 0,
    hour: 0,
    minute: 0,
    tid: t.tid,
    segName: cur,
    step: t.step,
    round: t.round,
    segs,
    all: d.segs,
    loops: t.extra ? 0 : t.round === 1 && t.step === 0 ? d.loops : remainingLoops(t),
    origLoops: d.loops,
    sleep: !!d.sleep,
    warn: s.warn,
    tset: { volume: s.volume, vibrate: s.vibrate, style: s.style, speak: s.speak, flip: s.flip },
    ringMs: s.ringMin > 0 ? s.ringMin * 60_000 : 0,
  };
}

function remainingLoops(t: RunTimer): number {
  if (t.def.loops < 0) return -1;
  return Math.max(0, t.def.loops - (t.round - 1));
}

export function scheduleTimer(t: RunTimer, s: TimerSettings) {
  if (t.endAt) GeoAlarm.scheduleRing(ringSpec(t, s, t.endAt));
}

export function cancelTimer(t: RunTimer) {
  GeoAlarm.cancelRing(ringIdOf(t.tid));
}

/** A new running timer from a definition. */
export function startDef(def: TimerDef, s: TimerSettings, firstSec?: number): RunTimer {
  const sec = firstSec ?? def.segs[0]?.sec ?? 60;
  const t: RunTimer = { tid: newTid(), def, step: 0, round: 1, endAt: Date.now() + sec * 1000, pausedMs: null, segSec: sec };
  scheduleTimer(t, s);
  return t;
}

export function simpleDef(sec: number, name = '', sleep = false): TimerDef {
  return { id: newTid(), name, segs: [{ name: '', sec }], loops: 0, sleep };
}

/**
 * Brings a running timer in line with the phone: the stored ring says where it is (after a stage change,
 * a new round, or +1 / again from the lock screen). Returns the timer as it should be now.
 */
export function syncWithPhone(t: RunTimer, s: TimerSettings, ringing: string, now = Date.now()): RunTimer | null {
  const id = ringIdOf(t.tid);
  if (t.pausedMs !== null) return t;
  const r = GeoAlarm.getRing(id);
  if (r && r.at > now - 3000) {
    const step = r.step ?? 0;
    const extra = !!(r as any).extra;
    const segSec = extra ? Math.max(60, Math.round((r.at - now) / 1000)) : t.def.segs[step]?.sec ?? t.segSec;
    const same = t.endAt === r.at && t.step === step && t.round === (r.round ?? 1) && !t.doneAt;
    if (same) return t;
    return {
      ...t,
      endAt: r.at,
      step,
      round: r.round ?? 1,
      doneAt: undefined,
      extra,
      segSec: extra && t.extra && t.endAt && r.at - t.endAt > 0 ? t.segSec + Math.round((r.at - t.endAt) / 1000) : segSec,
    };
  }
  if (t.doneAt) {
    // finished: the row stays while it rings, then goes away (00:00 again – the last time doesn't stay)
    if (ringing === id) return t;
    return now - t.doneAt > 4000 ? null : t;
  }
  if (t.endAt && t.endAt > now + 1500) {
    // still running but the phone lost the ring (e.g. restored backup) – set it again
    scheduleTimer(t, s);
    return t;
  }
  if (t.endAt && t.endAt <= now) {
    // the end passed and nothing is stored: it's ringing now (or rang while the app was closed)
    if (t.def.sleep) return null;
    if (now - t.endAt > 6 * 60_000 && ringing !== id) return null;
    return { ...t, doneAt: t.endAt };
  }
  return t;
}

export function pauseTimer(t: RunTimer): RunTimer {
  cancelTimer(t);
  return { ...t, pausedMs: Math.max(1000, (t.endAt ?? Date.now()) - Date.now()), endAt: null };
}

export function resumeTimer(t: RunTimer, s: TimerSettings): RunTimer {
  const next = { ...t, endAt: Date.now() + (t.pausedMs ?? t.segSec * 1000), pausedMs: null };
  scheduleTimer(next, s);
  return next;
}

/** +1 minute (or more) while running / paused / ringing. */
export function addTime(t: RunTimer, s: TimerSettings, sec: number): RunTimer {
  if (t.doneAt) {
    GeoAlarm.stopTimerRing();
    const next: RunTimer = { ...t, doneAt: undefined, extra: true, endAt: Date.now() + sec * 1000, pausedMs: null, segSec: sec };
    scheduleTimer(next, s);
    return next;
  }
  if (t.pausedMs !== null) return { ...t, pausedMs: t.pausedMs + sec * 1000, segSec: t.segSec + sec };
  const next = { ...t, endAt: (t.endAt ?? Date.now()) + sec * 1000, segSec: t.segSec + sec };
  scheduleTimer(next, s);
  return next;
}

/** Sets what's left of the current stage (tap on a running timer → wheels), without stopping it. */
export function setLeft(t: RunTimer, s: TimerSettings, sec: number): RunTimer {
  const v = Math.max(1, Math.round(sec));
  if (t.pausedMs !== null) return { ...t, pausedMs: v * 1000, segSec: Math.max(t.segSec, v) };
  const next = { ...t, endAt: Date.now() + v * 1000, segSec: Math.max(t.segSec, v) };
  scheduleTimer(next, s);
  return next;
}

/** Remaining seconds of the current stage. */
export function leftSec(t: RunTimer, now: number): number {
  if (t.pausedMs !== null) return Math.ceil(t.pausedMs / 1000);
  if (!t.endAt) return 0;
  return Math.max(0, Math.ceil((t.endAt - now) / 1000));
}

export function pushHistory(d: TimersData, def: TimerDef): TimersData['history'] {
  const key = JSON.stringify([def.name, def.segs, def.loops, !!def.sleep]);
  const rest = d.history.filter((h) => JSON.stringify([h.def.name, h.def.segs, h.def.loops, !!h.def.sleep]) !== key);
  return [{ def, at: Date.now() }, ...rest].slice(0, HISTORY_MAX);
}

/** Seconds until hour:minute (today, or tomorrow when it passed). */
export function secUntil(hour: number, minute: number, now = new Date()): number {
  const t = new Date(now);
  t.setHours(hour, minute, 0, 0);
  if (t.getTime() <= now.getTime() + 1000) t.setDate(t.getDate() + 1);
  return Math.round((t.getTime() - now.getTime()) / 1000);
}

// ---------------------------------------------------------------- name from a sentence

const FILLER = new Set([
  'טיימר', 'טיימרים', 'תפעיל', 'הפעל', 'תשים', 'שים', 'תכוון', 'כוון', 'תעשה', 'עשה', 'לי', 'בבקשה', 'של', 'על', 'עוד',
  'בעוד', 'למשך', 'משך', 'אחרי', 'תזכיר', 'תזכורת', 'דקה', 'דקות', 'דק', 'שעה', 'שעות', 'שעתיים', 'שנייה', 'שניה',
  'שניות', 'חצי', 'רבע', 'רבעי', 'ו', 'עם', 'זמן', 'כמה', 'כל',
]);
const NUM_WORDS = new Set([
  'אחת', 'אחד', 'שתיים', 'שתים', 'שני', 'שתי', 'שניים', 'שלוש', 'שלושה', 'ארבע', 'ארבעה', 'חמש', 'חמישה', 'שש', 'שישה',
  'שבע', 'שבעה', 'שמונה', 'תשע', 'תשעה', 'עשר', 'עשרה', 'עשרים', 'שלושים', 'ארבעים', 'חמישים', 'שישים', 'תשעים', 'מאה',
]);

/** "טיימר לאורז 18 דקות" → "אורז"; "" when only a time was said. */
export function nameFromSentence(text: string): string {
  const words = text
    .replace(/[0-9:.,!?'"׳״]+/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  const out: string[] = [];
  for (const w0 of words) {
    let w = w0;
    if (FILLER.has(w) || NUM_WORDS.has(w)) continue;
    const bare = w.length > 2 && 'ולבש'.includes(w[0]) ? w.slice(1) : w;
    if (FILLER.has(bare) || NUM_WORDS.has(bare)) continue;
    if (out.length === 0 && w.length > 2 && w[0] === 'ל') w = w.slice(1); // "לאורז" → "אורז"
    out.push(w);
  }
  return out.slice(0, 4).join(' ');
}

const EMOJI: [RegExp, string][] = [
  [/ביצ/, '🥚'], [/אורז|פסטה|ספגטי|קוסקוס/, '🍚'], [/עוף|בשר|סטייק|שניצל/, '🍗'], [/עוגה|עוגיות|תנור|לחם|פיצה/, '🍰'],
  [/תה|קפה/, '☕'], [/כביסה|מייבש/, '🧺'], [/שינה|לישון|צהריים|תנומה|מנוחה/, '😴'], [/אימון|ריצה|הליכה|פלאנק/, '🏃'],
  [/תרופה|כדור/, '💊'], [/חניה|חנייה|מדחן/, '🅿️'], [/ילד|ילדים|גן|איסוף/, '🧒'], [/קום|כיסא|מחשב/, '🪑'],
];

/** "ביצה רכה" → "🥚 ביצה רכה" (when a fitting emoji is known and none is there yet). */
export function withEmoji(name: string): string {
  const n = name.trim();
  if (!n || /^[\u2190-\u2bff\ud83c-\udbff]/.test(n)) return n; // already starts with an emoji
  const hit = EMOJI.find(([re]) => re.test(n));
  return hit ? `${hit[1]} ${n}` : n;
}

// ---------------------------------------------------------------- app-icon shortcut (14)

export function applyTimerShortcut(d: TimersData) {
  const sc = d.settings.shortcut;
  if (!sc || sc === 'off') return setShortcutGroup('timer', []);
  if (sc.startsWith('f:')) {
    const f = d.favorites.find((x) => x.id === sc.slice(2));
    if (f) return setShortcutGroup('timer', [[`timer:${sc}`, `⏱️ ${defTitle(f)}`]]);
  }
  const sec = Number(sc.slice(2)) || 300;
  setShortcutGroup('timer', [[`timer:q:${sec}`, `⏱️ טיימר ${shortDur(sec)}`]]);
}
