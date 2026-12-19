// 🧹 1.58.0: what the cleaner remembers – total saved, a daily cleanliness score (for the graph), the swipe goal
// streak, and folders that are never offered for deleting.
import { CleanFile, CleanMedia } from '../../modules/geo-alarm';
import { localDateString, readJson, writeJson } from '../storage';

const STATS_KEY = '@avi_clean_stats_v1';
const PROTECT_KEY = '@avi_clean_protect_v1';

export interface CleanStats {
  saved: number; // bytes freed since the start
  scores: { d: string; s: number }[]; // one per day, last 60
  swipeDay: string;
  swipeToday: number;
  streak: number; // days in a row the swipe goal was reached
  streakDay: string; // last day the goal was reached
  junk?: number; // 1.59.0: what the last scan found to clean (for the weekly line in the morning summary)
}
export const SWIPE_GOAL = 50;

const empty = (): CleanStats => ({ saved: 0, scores: [], swipeDay: '', swipeToday: 0, streak: 0, streakDay: '' });

export async function loadStats(): Promise<CleanStats> {
  return { ...empty(), ...((await readJson<CleanStats>(STATS_KEY)) ?? {}) };
}
async function update(fn: (s: CleanStats) => void): Promise<CleanStats> {
  const s = await loadStats();
  fn(s);
  await writeJson(STATS_KEY, s);
  return s;
}

export const addSaved = (bytes: number) => update((s) => (s.saved += Math.max(0, bytes)));

export const recordScore = (score: number, junk?: number) =>
  update((s) => {
    if (junk !== undefined) s.junk = junk;
    const d = localDateString();
    s.scores = [...s.scores.filter((x) => x.d !== d), { d, s: score }].slice(-60);
  });

/** Counts swipe decisions; reaching the goal today extends the streak. */
export const addSwiped = (n: number) =>
  update((s) => {
    const d = localDateString();
    if (s.swipeDay !== d) {
      s.swipeDay = d;
      s.swipeToday = 0;
    }
    const before = s.swipeToday;
    s.swipeToday += n;
    if (before < SWIPE_GOAL && s.swipeToday >= SWIPE_GOAL) {
      const y = new Date();
      y.setDate(y.getDate() - 1);
      s.streak = s.streakDay === localDateString(y) ? s.streak + 1 : s.streakDay === d ? s.streak : 1;
      s.streakDay = d;
    }
  });

/** Streak that is still alive (goal reached today or yesterday). */
export function liveStreak(s: CleanStats): number {
  const y = new Date();
  y.setDate(y.getDate() - 1);
  return s.streakDay === localDateString() || s.streakDay === localDateString(y) ? s.streak : 0;
}
export const swipedToday = (s: CleanStats) => (s.swipeDay === localDateString() ? s.swipeToday : 0);

/**
 * Cleanliness 0–100: free space (up to 25% free = full marks for that part) and how much of the used space is
 * junk that could go.
 */
export function cleanScore(total: number, free: number, junk: number): number {
  if (!total) return 0;
  const freePart = Math.min(1, free / total / 0.25) * 50;
  const used = Math.max(1, total - free);
  const junkPart = Math.max(0, 1 - (junk / used) * 8) * 50;
  return Math.round(freePart + junkPart);
}

// ---------- 🛡️ protected folders ----------
export async function loadProtected(): Promise<string[]> {
  return (await readJson<string[]>(PROTECT_KEY)) ?? [];
}
export const saveProtected = (l: string[]) => writeJson(PROTECT_KEY, l);
export const isProtected = (x: CleanMedia | CleanFile, prot: string[]) => {
  if (!prot.length) return false;
  const f = folderOf(x);
  return prot.some((p) => f.startsWith(p));
};
/** Folder of a gallery item or a file, relative to the phone's storage (e.g. "DCIM/Camera/"). */
export function folderOf(x: CleanMedia | CleanFile): string {
  const raw = 'u' in x ? (x.p.startsWith('/') ? x.p.slice(0, x.p.lastIndexOf('/') + 1) : x.p) : x.f.slice(0, x.f.lastIndexOf('/') + 1);
  return raw.replace(/^\/storage\/emulated\/\d+\//, '');
}

/** A friendly name for a folder. */
export function folderLabel(p: string): string {
  const l = p.toLowerCase();
  if (l.includes('dcim/camera')) return '📷 מצלמה';
  if (l.includes('screenshot')) return '📸 צילומי מסך';
  if (l.includes('whatsapp')) return '💬 וואטסאפ';
  if (l.includes('telegram')) return '✈️ טלגרם';
  if (l.includes('download')) return '📥 הורדות';
  if (l.includes('pictures')) return '🖼️ תמונות';
  const parts = p.split('/').filter(Boolean);
  return '📁 ' + (parts[parts.length - 1] ?? p);
}

// ---------- 💬 WhatsApp folders (WhatsApp doesn't keep which chat a file came from) ----------
export const WA_TYPES: { key: string; label: string; test: (f: CleanFile) => boolean }[] = [
  { key: 'img', label: '🖼️ תמונות', test: (f) => /WhatsApp Images/i.test(f.f) },
  { key: 'vid', label: '🎬 סרטונים', test: (f) => /WhatsApp Video/i.test(f.f) },
  { key: 'voice', label: '🎤 הודעות קוליות', test: (f) => /WhatsApp Voice Notes/i.test(f.f) },
  { key: 'audio', label: '🎵 שמע', test: (f) => /WhatsApp Audio/i.test(f.f) },
  { key: 'docs', label: '📄 מסמכים', test: (f) => /WhatsApp Documents/i.test(f.f) },
  { key: 'stickers', label: '😀 סטיקרים ו-GIF', test: (f) => /WhatsApp (Stickers|Animated Gifs)/i.test(f.f) },
];
export const isSent = (f: CleanFile) => /\/Sent\//i.test(f.f);
export const isStickerOrGif = (f: CleanFile) => /WhatsApp (Stickers|Animated Gifs)/i.test(f.f) || /\.gif$/i.test(f.n);
export const MONTH = 30 * 86_400_000;

// ---------- 31 + 33 (1.59.0): lines for the morning summary (no separate notifications – Avi's rule) ----------
const FREE_KEY = '@avi_clean_free_v1';
const GB = 1024 ** 3;

/** Keeps one "free space" value per day (last 60) for the forecast. */
export async function recordFree(free: number) {
  if (!free) return;
  const d = localDateString();
  const h = (await readJson<{ d: string; f: number }[]>(FREE_KEY)) ?? [];
  await writeJson(FREE_KEY, [...h.filter((x) => x.d !== d), { d, f: free }].slice(-60));
}

/** Days until the phone is full at the pace of the last weeks (null = not shrinking / not enough data). */
export async function daysUntilFull(free: number): Promise<number | null> {
  const h = (await readJson<{ d: string; f: number }[]>(FREE_KEY)) ?? [];
  if (h.length < 3) return null;
  const old = h[Math.max(0, h.length - 30)];
  const days = (Date.parse(localDateString()) - Date.parse(old.d)) / 86_400_000;
  const lost = old.f - free;
  if (days < 5 || lost <= 0) return null;
  return Math.round(free / (lost / days));
}

/** first = the nearest morning (space warning); weekly = the weekly day (how much there is to clean). */
export async function morningCleanLines(free: number, first: boolean, weekly: boolean): Promise<string[]> {
  const out: string[] = [];
  if (first && free) {
    const left = await daysUntilFull(free);
    const gb = (free / GB).toFixed(1);
    if (free < 2 * GB || (left !== null && left <= 45))
      out.push(`💾 נשארו ${gb}GB פנויים${left !== null && left <= 120 ? ` – בקצב הזה ייגמר בעוד כ-${left} ימים` : ''} (🧹 ניקוי)`);
  }
  if (weekly) {
    const st = await loadStats();
    if ((st.junk ?? 0) > 300 * 1024 * 1024) out.push(`🧹 יש בערך ${(st.junk! / GB).toFixed(1)}GB לנקות בטלפון (📁 מסמכים ← 🧹 ניקוי)`);
  }
  return out;
}
