// ✨ Claude / ChatGPT control of the 🧹 cleaner (1.61.0).
// - What the AI sees (only with "🧹 גם ניקוי" on): numbers per category and lists of items (name, size, date,
//   folder) – never the photos themselves, unless "👀 תמונות קטנות" is on too (small JPEGs of the candidates).
// - What it can do: everything that can be taken back runs at once (also in the background) – phone files go to
//   the app's own trash for 30 days (no Android window), mails / Drive files go to Google's trash. Things that
//   can't be taken back (emptying trashes, compressing, removing apps) wait for "✓ אשר" in the cleaner.
// - Fixed rules ("every week trash screenshots older than a month") run on the phone by themselves.
// - A log of everything, with who asked; "↩ שחזר" from the app trash.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { CleanApp, CleanFile, CleanMedia, GeoAlarm } from '../../modules/geo-alarm';
import { readBig, readJson, writeJson } from '../storage';
import * as G from './gmail';
import * as D from './drive';
import * as P from './phone';
import * as S from './stats';

const ROOT = '/storage/emulated/0';
const TRASH_DIR = ROOT + '/.PersonalBoardTrash';
const IDS_KEY = '@avi_ailink_cleanids_v1';
export const TRASH_KEY = '@avi_clean_trash_v1';
const LOG_KEY = '@avi_clean_ai_log_v1';
const RULES_KEY = '@avi_clean_ai_rules_v1';
const PENDING_KEY = '@avi_clean_ai_pending_v1';
const SENDERS_KEY = '@avi_clean_ai_senders_v1';
const ANALYSIS_KEY = '@avi_clean_analysis_v1'; // phone.ts cache: uri → [modified, hash, sharpness, brightness]
const TEXT_KEY = '@avi_clean_text_v1'; // CleanPane cache: uri → text lines
const DAY = 86_400_000;
export const TRASH_DAYS = 30;
const PER_CAT = 300; // items per category sent to the AI
const THUMBS_MAX = 240;

// ------------------------------------------------------------------ ids (short, stable; the phone keeps the real path)

function h32(s: string, seed: number) {
  let h = seed >>> 0;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0;
  return h.toString(36);
}
const idOf = (key: string) => 'c' + h32(key, 2166136261) + h32(key, 5381);

interface Ref {
  u?: string; // MediaStore uri (photos / videos)
  f: string; // full path
  n: string;
  s: number;
  k: 'photo' | 'video' | 'file' | 'app';
  p?: string; // app package
}
const loadIds = async () => (await readJson<Record<string, Ref>>(IDS_KEY)) ?? {};

/** Full path of a gallery item (RELATIVE_PATH + name; older Androids give the full path). */
export const mediaPath = (m: CleanMedia) => (m.p.startsWith('/') ? m.p : `${ROOT}/${m.p.replace(/\/?$/, '/')}${m.n}`);

// ------------------------------------------------------------------ the app's own trash

export interface TrashEntry {
  id: string;
  from: string; // where it was
  at: string; // where it is now
  n: string;
  s: number;
  t: number; // when it was trashed
  by: string; // 'Claude' | 'ChatGPT' | 'כלל' | 'אני'
}
export const loadTrash = async () => (await readJson<TrashEntry[]>(TRASH_KEY)) ?? [];
const saveTrash = (l: TrashEntry[]) => writeJson(TRASH_KEY, l);

/** Moves files into the app trash. Returns the entries that moved. */
export async function trashPaths(items: { f: string; n: string; s: number }[], by: string): Promise<TrashEntry[]> {
  if (!items.length) return [];
  const stamp = Date.now();
  const to = items.map((x, i) => `${TRASH_DIR}/${stamp}_${i}_${x.n.replace(/[\\/]/g, '_')}`);
  const ok = await GeoAlarm.cleanMoveFiles(
    items.map((x) => x.f),
    to
  );
  const moved: TrashEntry[] = [];
  items.forEach((x, i) => {
    if (ok[i]) moved.push({ id: idOf(to[i]), from: x.f, at: to[i], n: x.n, s: x.s, t: stamp, by });
  });
  if (moved.length) await saveTrash([...(await loadTrash()), ...moved]);
  return moved;
}

/** Puts files back where they were (a file with the same name there → " (2)"). Returns how many. */
export async function restoreTrash(ids: string[]): Promise<number> {
  const all = await loadTrash();
  const pick = all.filter((e) => ids.includes(e.id));
  if (!pick.length) return 0;
  const to = pick.map((e) => e.from);
  let ok = await GeoAlarm.cleanMoveFiles(
    pick.map((e) => e.at),
    to
  );
  // a file with the same name came back meanwhile: try "name (2).ext"
  const again = pick.map((e, i) => (ok[i] ? '' : e.from.replace(/(\.[^./]+)?$/, ' (2)$1')));
  const idx = again.map((x, i) => (x ? i : -1)).filter((i) => i >= 0);
  if (idx.length) {
    const ok2 = await GeoAlarm.cleanMoveFiles(
      idx.map((i) => pick[i].at),
      idx.map((i) => again[i])
    );
    ok = ok.map((v, i) => v || ok2[idx.indexOf(i)] === true);
  }
  const back = new Set(pick.filter((_, i) => ok[i]).map((e) => e.id));
  await saveTrash(all.filter((e) => !back.has(e.id)));
  if (back.size) await addLog({ by: 'אני', line: `↩ שוחזרו ${back.size} קבצים מהסל`, n: back.size, bytes: 0 });
  return back.size;
}

/** Deletes for good: the given entries, or (no ids) everything older than 30 days. */
export async function purgeTrash(ids?: string[]): Promise<{ n: number; bytes: number }> {
  const all = await loadTrash();
  const old = Date.now() - TRASH_DAYS * DAY;
  const pick = all.filter((e) => (ids ? ids.includes(e.id) : e.t < old));
  if (!pick.length) return { n: 0, bytes: 0 };
  await GeoAlarm.cleanDeleteFiles(pick.map((e) => e.at));
  const gone = new Set(pick.map((e) => e.id));
  await saveTrash(all.filter((e) => !gone.has(e.id)));
  const bytes = pick.reduce((n, e) => n + e.s, 0);
  await S.addSaved(bytes);
  return { n: pick.length, bytes };
}

// ------------------------------------------------------------------ log

export interface LogEntry {
  at: number;
  by: string;
  line: string;
  n: number;
  bytes: number;
  trash?: string[]; // ids in the app trash (for "↩ שחזר")
}
export const loadLog = async () => (await readJson<LogEntry[]>(LOG_KEY)) ?? [];
async function addLog(e: Omit<LogEntry, 'at'>) {
  await writeJson(LOG_KEY, [...(await loadLog()), { ...e, at: Date.now() }].slice(-300));
}

// ------------------------------------------------------------------ fixed rules

export interface CleanRule {
  id: string;
  what: string; // a category (screenshot, wa_voice, download…) or gmail:<group key>
  older_than_days: number;
  min_size_mb?: number;
  every: 'daily' | 'weekly';
  last?: number;
  by: string;
  label?: string;
}
export const loadCleanRules = async () => (await readJson<CleanRule[]>(RULES_KEY)) ?? [];
export const saveCleanRules = (l: CleanRule[]) => writeJson(RULES_KEY, l);

// ------------------------------------------------------------------ waiting for "✓ אשר"

export interface PendingClean {
  id: number; // the server's command id
  action: string;
  args: any;
  by: string;
  at: number;
  line: string;
}
export const loadPending = async () => (await readJson<PendingClean[]>(PENDING_KEY)) ?? [];
const savePending = (l: PendingClean[]) => writeJson(PENDING_KEY, l);

// ------------------------------------------------------------------ what the phone has (categories)

export interface Item {
  id: string;
  cat: string;
  name: string;
  folder?: string;
  size_kb: number;
  date?: string;
  kind: Ref['k'];
  dur_s?: number;
  sent_by_me?: boolean;
  last_used?: string;
  thumb?: boolean;
}
const CAT_LABEL: Record<string, string> = {
  screenshot: '📸 צילומי מסך',
  blurry: '🌫️ מטושטשות וכהות',
  accident: '🤳 צולמו בטעות',
  similar_extra: '👯 דומות (לא הכי טובה)',
  receipt: '🧾 צילומי קבלות ומסמכים',
  meme: '💌 ברכות עם כיתוב מוואטסאפ',
  big_video: '🎬 סרטונים מעל 30MB',
  short_video: '⏱️ סרטונים קצרים מ-2.5 שנ׳',
  old_photo: '🖼️ תמונות מעל שנתיים (הכבדות)',
  download: '📥 הורדות',
  wa_img: '💬 וואטסאפ – תמונות',
  wa_vid: '💬 וואטסאפ – סרטונים',
  wa_voice: '💬 וואטסאפ – הודעות קוליות',
  wa_audio: '💬 וואטסאפ – שמע',
  wa_docs: '💬 וואטסאפ – מסמכים',
  wa_stickers: '💬 וואטסאפ – סטיקרים ו-GIF',
  telegram: '✈️ טלגרם',
  recording: '📞 הקלטות שיחה',
  apk_installed: '📦 קבצי התקנה של אפליקציות מותקנות',
  app: '📲 אפליקציות',
};
const ymd = (t: number) => (t ? new Date(t).toISOString().slice(0, 10) : undefined);

interface Built {
  items: Item[];
  counts: Record<string, { label: string; count: number; mb: number }>;
  refs: Record<string, Ref>;
  thumbSrc: { id: string; src: string }[];
  allFiles: boolean;
  usage: boolean;
  photos: number;
  videos: number;
}

async function build(): Promise<Built> {
  const kept = await P.loadKept();
  const prot = await S.loadProtected();
  const analysis = (await readBig<Record<string, [number, string, number, number]>>(ANALYSIS_KEY)) ?? {};
  const texts = (await readBig<Record<string, number>>(TEXT_KEY)) ?? {};
  const cats: Record<string, { item: Item; src?: string; ref: Ref }[]> = {};
  const add = (cat: string, item: Omit<Item, 'id' | 'cat'>, ref: Ref, src?: string) => {
    const id = idOf(ref.u ?? ref.p ?? ref.f);
    (cats[cat] ??= []).push({ item: { id, cat, ...item }, src, ref });
  };
  let imgs: CleanMedia[] = [];
  let vids: CleanMedia[] = [];
  try {
    [imgs, vids] = await Promise.all([GeoAlarm.cleanMedia('image'), GeoAlarm.cleanMedia('video')]);
  } catch {}
  const okMedia = (m: CleanMedia) => !kept.has(m.u) && !S.isProtected(m, prot);
  const photos: P.Photo[] = imgs.filter(okMedia).map((p) => {
    const a = analysis[p.u];
    return a && a[0] === p.m ? { ...p, hash: a[1], sharp: a[2], bright: a[3] } : p;
  });
  const mediaItem = (m: CleanMedia, video: boolean) => ({
    item: {
      name: m.n,
      folder: S.folderOf(m),
      size_kb: Math.round(m.s / 1024),
      date: ymd(m.t),
      kind: (video ? 'video' : 'photo') as Ref['k'],
      dur_s: m.d ? Math.round(m.d / 1000) : undefined,
    },
    ref: { u: m.u, f: mediaPath(m), n: m.n, s: m.s, k: (video ? 'video' : 'photo') as Ref['k'] },
  });
  const addMedia = (cat: string, m: CleanMedia, video = false) => {
    const x = mediaItem(m, video);
    add(cat, x.item, x.ref, m.u);
  };
  const shots = photos.filter((p) => P.isScreenshot(p));
  const isAccident = (x: P.Photo) => !!x.hash && !P.isScreenshot(x) && ((x.sharp ?? 999) < 8 || (x.bright ?? 128) < 18 || (x.bright ?? 128) > 245);
  const acc = photos.filter(isAccident);
  const accSet = new Set(acc.map((x) => x.u));
  shots.sort((a, b) => a.t - b.t).forEach((m) => addMedia('screenshot', m));
  acc.forEach((m) => addMedia('accident', m));
  P.blurryPhotos(photos, kept)
    .filter((x) => !accSet.has(x.u))
    .forEach((m) => addMedia('blurry', m));
  for (const g of P.similarGroups(photos, kept)) {
    const best = P.bestOf(g)?.u;
    g.filter((x) => x.u !== best).forEach((m) => addMedia('similar_extra', m));
  }
  photos.filter((x) => (texts[x.u] ?? 0) >= 8 && !P.isScreenshot(x)).forEach((m) => addMedia('receipt', m));
  photos
    .filter((x) => /whatsapp/i.test(x.p) && !/sent/i.test(x.p) && (texts[x.u] ?? 0) >= 1 && (texts[x.u] ?? 0) < 8)
    .forEach((m) => addMedia('meme', m));
  photos
    .filter((x) => x.t < Date.now() - 730 * DAY && !P.isScreenshot(x))
    .sort((a, b) => b.s - a.s)
    .forEach((m) => addMedia('old_photo', m));
  const vd = vids.filter(okMedia);
  vd.filter((x) => x.s >= 30 * 1024 * 1024)
    .sort((a, b) => b.s - a.s)
    .forEach((m) => addMedia('big_video', m, true));
  vd.filter((x) => !!x.d && x.d < 2500).forEach((m) => addMedia('short_video', m, true));

  // files outside the gallery
  const allFiles = GeoAlarm.hasAllFilesAccess();
  if (allFiles) {
    let files: CleanFile[] = [];
    try {
      files = await GeoAlarm.cleanFiles();
    } catch {}
    for (const f of files.filter((x) => !S.isProtected(x, prot)).sort((a, b) => b.s - a.s)) {
      const t = S.WA_TYPES.find((w) => w.test(f));
      const cat = f.i
        ? 'apk_installed'
        : f.a === 'whatsapp'
        ? t
          ? 'wa_' + t.key
          : 'wa_docs'
        : f.a === 'downloads'
        ? 'download'
        : f.a === 'telegram'
        ? 'telegram'
        : f.a === 'recordings'
        ? 'recording'
        : '';
      if (!cat) continue;
      const media = f.k === 'image' || f.k === 'video';
      add(
        cat,
        { name: f.n, folder: S.folderOf(f), size_kb: Math.round(f.s / 1024), date: ymd(f.m), kind: 'file', sent_by_me: f.a === 'whatsapp' ? S.isSent(f) : undefined },
        { f: f.f, n: f.n, s: f.s, k: 'file' },
        media ? f.f : undefined
      );
    }
  }
  // apps (size + last used need "usage access")
  const usage = GeoAlarm.hasUsageAccess();
  try {
    const apps: CleanApp[] = await GeoAlarm.cleanApps();
    apps
      .sort((a, b) => b.s - a.s)
      .forEach((a) =>
        add('app', { name: a.n, size_kb: Math.round(a.s / 1024), date: ymd(a.t), kind: 'app', last_used: a.u ? ymd(a.u) : undefined }, { f: '', p: a.p, n: a.n, s: a.s, k: 'app' })
      );
  } catch {}

  const items: Item[] = [];
  const refs: Record<string, Ref> = {};
  const counts: Built['counts'] = {};
  const thumbSrc: { id: string; src: string }[] = [];
  const THUMB_CATS = ['screenshot', 'accident', 'blurry', 'similar_extra', 'meme', 'receipt', 'wa_img', 'big_video', 'short_video', 'wa_vid', 'download', 'old_photo'];
  for (const [cat, list] of Object.entries(cats)) {
    counts[cat] = { label: CAT_LABEL[cat] ?? cat, count: list.length, mb: Math.round(list.reduce((n, x) => n + x.ref.s, 0) / 1048576) };
    for (const x of list.slice(0, PER_CAT)) {
      items.push(x.item);
      refs[x.item.id] = x.ref;
    }
  }
  // thumbnails: a fair share of each category, in the order above
  for (let round = 0; round < 40 && thumbSrc.length < THUMBS_MAX; round++)
    for (const cat of THUMB_CATS) {
      const x = cats[cat]?.[round];
      if (x?.src && thumbSrc.length < THUMBS_MAX && !thumbSrc.some((t) => t.id === x.item.id)) thumbSrc.push({ id: x.item.id, src: x.src });
    }
  return { items, counts, refs, thumbSrc, allFiles, usage, photos: imgs.length, videos: vids.length };
}

/** Gmail / Drive numbers (when connected). Senders are read at most once a day (it takes many calls). */
async function googleSummary() {
  const out: any = {};
  if (G.gmailConnected()) {
    try {
      const groups: any[] = [];
      for (const g of G.OLD_GROUPS) groups.push({ key: g.key, label: g.label, about: await G.countEstimate(g.q) });
      out.gmail = { old_groups: groups, spam: await G.countLabel('SPAM'), trash: await G.countLabel('TRASH') };
      let cached = await readJson<{ at: number; list: G.Sender[] }>(SENDERS_KEY);
      if (!cached || Date.now() - cached.at > DAY) {
        cached = { at: Date.now(), list: (await G.topSenders(400)).slice(0, 60) };
        await writeJson(SENDERS_KEY, cached);
      }
      out.gmail.top_senders = cached.list.map((s) => ({
        email: s.email,
        name: s.name,
        mails_in_last_400: s.count,
        never_opened: s.unread,
        can_unsubscribe: !!s.unsub,
        size_mb: Math.round(s.size / 1048576),
      }));
      out.gmail.auto_delete_rules = (await G.loadRules()).map((r) => ({ email: r.email, older_than_days: r.days }));
    } catch (e: any) {
      out.gmail = { error: String(e?.message ?? e) };
    }
  } else out.gmail = { connected: false };
  if (G.driveConnected()) {
    try {
      const q = await D.quota();
      out.drive = { used_mb: Math.round(q.usage / 1048576), limit_mb: Math.round(q.limit / 1048576), drive_mb: Math.round(q.drive / 1048576), trash_mb: Math.round(q.trash / 1048576) };
      out.drive_files = (await D.bigFiles(100)).map((f) => ({ id: f.id, name: f.name, size_mb: Math.round(f.size / 1048576), modified: ymd(f.modified), type: f.mime }));
    } catch (e: any) {
      out.drive = { error: String(e?.message ?? e) };
    }
  } else out.drive = { connected: false };
  return out;
}

// ------------------------------------------------------------------ snapshot for the server

export interface CleanSnap {
  items: Record<string, any[]>;
  sig: string;
  thumbSig?: string;
}
let dirty = true;
export const markCleanDirty = () => (dirty = true);

/**
 * What goes to the server (kinds clean / cleanitem / cleanthumb / cleanlog / cleanrule / cleanpending), or
 * undefined when nothing changed. A full re-read at most every 30 minutes unless something was cleaned.
 */
export async function cleanSnapshot(opts: { on: boolean; thumbs: boolean; sig?: string; at?: number; thumbSig?: string }): Promise<CleanSnap | undefined> {
  if (!opts.on) return opts.sig ? { items: { clean: [], cleanitem: [], cleanthumb: [], cleanlog: [], cleanrule: [], cleanpending: [] }, sig: '', thumbSig: '' } : undefined;
  if (!dirty && opts.sig && opts.at && Date.now() - opts.at < 30 * 60000) return undefined;
  dirty = false;
  await runCleanRules().catch(() => {});
  await purgeTrash().catch(() => {});
  const b = await build();
  await writeJson(IDS_KEY, b.refs);
  const st = GeoAlarm.phoneStorage();
  const trash = await loadTrash();
  const stats = await S.loadStats();
  const summary = {
    id: 'summary',
    at: new Date().toISOString(),
    storage: { total_gb: +(st.total / 1073741824).toFixed(1), free_gb: +(st.free / 1073741824).toFixed(1) },
    days_until_full: await S.daysUntilFull(st.free),
    photos: b.photos,
    videos: b.videos,
    categories: b.counts,
    app_trash: { files: trash.length, mb: Math.round(trash.reduce((n, e) => n + e.s, 0) / 1048576), days_kept: TRASH_DAYS },
    saved_total_mb: Math.round((stats.saved ?? 0) / 1048576),
    all_files_access: b.allFiles,
    usage_access: b.usage,
    thumbnails_allowed: opts.thumbs,
    ...(await googleSummary()),
  };
  const log = (await loadLog()).slice(-100).map((e, i) => ({ id: 'l' + e.at + '_' + i, at: new Date(e.at).toISOString(), by: e.by, what: e.line, files: e.n, mb: Math.round(e.bytes / 1048576), can_restore: !!e.trash?.length }));
  const rules = (await loadCleanRules()).map((r) => ({ ...r, last: r.last ? new Date(r.last).toISOString() : undefined }));
  const pend = (await loadPending()).map((p) => ({ id: 'p' + p.id, what: p.line, by: p.by, at: new Date(p.at).toISOString() }));
  const trashItems = trash.slice(-300).map((e) => ({ id: e.id, name: e.n, size_kb: Math.round(e.s / 1024), trashed: new Date(e.t).toISOString().slice(0, 10), by: e.by, was_in: e.from.replace(ROOT + '/', '') }));
  const items: Record<string, any[]> = {
    clean: [summary, { id: 'trash', list: trashItems }],
    cleanitem: b.items.map((x) => ({ ...x, thumb: undefined })),
    cleanlog: log,
    cleanrule: rules,
    cleanpending: pend,
  };
  let thumbSig = opts.thumbSig;
  if (!opts.thumbs) {
    if (opts.thumbSig) {
      items.cleanthumb = [];
      thumbSig = '';
    }
  } else {
    const sig = h32(b.thumbSrc.map((t) => t.id).join(','), 7);
    if (sig !== opts.thumbSig) {
      const th: any[] = [];
      for (const t of b.thumbSrc) {
        const d = await GeoAlarm.cleanThumbB64(t.src, 128);
        if (d) th.push({ id: t.id, b64: d });
      }
      items.cleanthumb = th;
      thumbSig = sig;
    }
    const withThumb = new Set(b.thumbSrc.map((t) => t.id));
    items.cleanitem = b.items.map((x) => ({ ...x, thumb: withThumb.has(x.id) || undefined }));
  }
  const body = JSON.stringify([items.clean, items.cleanitem.length, items.cleanlog.length, items.cleanrule, items.cleanpending]);
  return { items, sig: h32(body, 3) + ':' + body.length, thumbSig };
}

// ------------------------------------------------------------------ applying the AI's requests

const NEEDS_OK = new Set(['empty_gmail_spam', 'empty_gmail_trash', 'empty_drive_trash', 'empty_app_trash', 'compress_photos', 'compress_videos', 'strip_motion', 'uninstall_apps']);

async function refsFor(ids: string[]): Promise<Ref[]> {
  const all = await loadIds();
  return ids.map((i) => all[i]).filter((r): r is Ref => !!r);
}

/** One request from Claude / ChatGPT. Returns a short result line for the AI and the user. */
export async function applyCleanCommand(c: { id: number; action: string; args: any; source?: string }, background: boolean): Promise<{ result: string; line?: string; trash?: string[] }> {
  const a = c.args ?? {};
  const by = c.source || 'Claude';
  const op: string = a.op ?? '';
  dirty = true;
  if (c.action === 'manage_clean_rules') {
    const rules = await loadCleanRules();
    if (op === 'delete') {
      const next = rules.filter((r) => r.id !== a.rule_id);
      await saveCleanRules(next);
      return { result: next.length < rules.length ? 'ok: rule deleted' : 'failed: no such rule', line: `📅 כלל ניקוי נמחק` };
    }
    const r: CleanRule = {
      id: a.rule_id || 'r' + Date.now().toString(36),
      what: String(a.what),
      older_than_days: Math.max(0, Number(a.older_than_days) || 0),
      min_size_mb: a.min_size_mb ? Number(a.min_size_mb) : undefined,
      every: a.every === 'daily' ? 'daily' : 'weekly',
      by,
      label: a.label ? String(a.label).slice(0, 80) : undefined,
    };
    await saveCleanRules([...rules.filter((x) => x.id !== r.id), r]);
    const line = `📅 כלל חדש: ${r.label || r.what} מעל ${r.older_than_days} ימים, ${r.every === 'daily' ? 'כל יום' : 'כל שבוע'}`;
    await addLog({ by, line, n: 0, bytes: 0 });
    return { result: 'ok: rule saved; it runs on the phone by itself', line };
  }
  if (c.action !== 'clean_up') return { result: 'failed: unknown action' };
  const describe = describeOp(op, a);
  if (NEEDS_OK.has(op)) {
    const list = await loadPending();
    if (!list.some((p) => p.id === c.id)) await savePending([...list, { id: c.id, action: op, args: a, by, at: Date.now(), line: describe }]);
    return { result: 'waiting: the user must tap "✓ אשר" in the app (🧹 ניקוי) – it cannot be taken back', line: `⏳ מחכה לאישור שלך: ${describe}` };
  }
  try {
    const r = await runOp(op, a, by, background);
    if (r.n || r.line) await addLog({ by, line: r.line ?? describe, n: r.n, bytes: r.bytes, trash: r.trash });
    return { result: r.result, line: r.line, trash: r.trash };
  } catch (e: any) {
    return { result: 'failed: ' + String(e?.message ?? e) };
  }
}

function describeOp(op: string, a: any): string {
  switch (op) {
    case 'trash_items':
      return `🗑 ${(a.ids ?? []).length} קבצים לסל של האפליקציה`;
    case 'restore':
      return `↩ שחזור ${(a.trash_ids ?? []).length || 'כל'} קבצים מהסל`;
    case 'gmail_trash_group':
      return `✉️ מיילים ישנים (${a.group}) לאשפה של ג׳ימייל`;
    case 'gmail_trash_sender':
      return `✉️ כל המיילים מ-${a.email}${a.older_than_days ? ` מעל ${a.older_than_days} ימים` : ''} לאשפה`;
    case 'gmail_trash_query':
      return `✉️ מיילים לפי חיפוש "${a.query}" לאשפה`;
    case 'gmail_unsubscribe':
      return `🚫 ביטול הרשמה: ${(a.emails ?? []).join(', ')}`;
    case 'drive_trash':
      return `☁️ ${(a.file_ids ?? []).length} קבצים בדרייב לסל של דרייב`;
    case 'empty_gmail_spam':
      return '🚯 לרוקן את הספאם בג׳ימייל (לצמיתות)';
    case 'empty_gmail_trash':
      return '🗑 לרוקן את האשפה של ג׳ימייל (לצמיתות)';
    case 'empty_drive_trash':
      return '🗑 לרוקן את הסל של דרייב (לצמיתות)';
    case 'empty_app_trash':
      return `🗑 לרוקן את הסל של האפליקציה (לצמיתות)${a.trash_ids?.length ? ` – ${a.trash_ids.length} קבצים` : ''}`;
    case 'compress_photos':
      return `🗜️ לכווץ ${(a.ids ?? []).length || 'את'} התמונות הישנות (המקור לא חוזר)`;
    case 'compress_videos':
      return `🗜️ לכווץ ${(a.ids ?? []).length} סרטונים ל-720p (המקור לא חוזר)`;
    case 'strip_motion':
      return '🎞️ להוריד את הסרטונים הקטנים מהתמונות החיות';
    case 'uninstall_apps':
      return `📲 להסיר אפליקציות: ${(a.names ?? a.packages ?? []).join(', ')}`;
    default:
      return op;
  }
}

async function runOp(op: string, a: any, by: string, background: boolean): Promise<{ result: string; n: number; bytes: number; line?: string; trash?: string[] }> {
  if (op === 'trash_items') {
    const refs = (await refsFor(a.ids ?? [])).filter((r) => r.k !== 'app' && r.f);
    if (!refs.length) return { result: 'failed: none of these ids is known on the phone (list_clean_items again)', n: 0, bytes: 0 };
    if (!GeoAlarm.hasAllFilesAccess()) return { result: 'failed: the app needs "all files access" on the phone (🧹 ניקוי → 📥 הורדות ווואטסאפ)', n: 0, bytes: 0 };
    const moved = await trashPaths(refs, by);
    const bytes = moved.reduce((n, e) => n + e.s, 0);
    const line = `🗑 ${moved.length} קבצים (${P.sizeText(bytes)}) לסל של האפליקציה${a.reason ? ` – ${String(a.reason).slice(0, 60)}` : ''}`;
    return { result: `ok: ${moved.length} of ${refs.length} moved to the app trash (kept ${TRASH_DAYS} days, restorable)`, n: moved.length, bytes, line, trash: moved.map((e) => e.id) };
  }
  if (op === 'restore') {
    const ids: string[] = a.trash_ids?.length ? a.trash_ids : (await loadTrash()).map((e) => e.id);
    const n = await restoreTrash(ids);
    return { result: `ok: ${n} restored`, n: 0, bytes: 0, line: `↩ ${n} קבצים שוחזרו` };
  }
  if (op.startsWith('gmail_')) {
    if (!G.gmailConnected()) return { result: 'failed: Gmail is not connected in the app', n: 0, bytes: 0 };
    if (op === 'gmail_unsubscribe') {
      const cached = (await readJson<{ list: G.Sender[] }>(SENDERS_KEY))?.list ?? [];
      const want: string[] = (a.emails ?? []).map((e: string) => e.toLowerCase());
      const list = cached.filter((s) => want.includes(s.email.toLowerCase()) && s.unsub);
      let done = 0;
      const manual: string[] = [];
      for (const s of list) {
        const r = await G.unsubscribe(s);
        if (r === 'done') done++;
        else if (r) manual.push(s.email);
      }
      const line = `🚫 בוטלה הרשמה אצל ${done} שולחים${manual.length ? `; ${manual.length} צריכים לחיצה ידנית ב-🚫 ביטול הרשמה מרוכז` : ''}`;
      return { result: `ok: unsubscribed ${done}; needs the user's tap in the app: ${manual.join(', ') || 'none'}; unknown/no link: ${want.length - list.length}`, n: 0, bytes: 0, line };
    }
    let q = '';
    if (op === 'gmail_trash_group') q = G.OLD_GROUPS.find((g) => g.key === a.group)?.q ?? '';
    else if (op === 'gmail_trash_sender') q = `from:(${a.email})${a.older_than_days ? ` older_than:${Number(a.older_than_days)}d` : ''} -is:starred -in:trash`;
    else if (op === 'gmail_trash_query') q = `${a.query} -is:starred -in:trash`;
    if (!q) return { result: 'failed: unknown group', n: 0, bytes: 0 };
    const ids = await G.listIds(q, 20000);
    const n = ids.length ? await G.trashIds(ids) : 0;
    return { result: `ok: ${n} mails moved to Gmail's trash (30 days)`, n, bytes: 0, line: `✉️ ${n} מיילים לאשפה של ג׳ימייל` };
  }
  if (op === 'drive_trash') {
    if (!G.driveConnected()) return { result: 'failed: Drive is not connected in the app', n: 0, bytes: 0 };
    const n = await D.trashFiles(a.file_ids ?? []);
    return { result: `ok: ${n} Drive files moved to Drive's trash`, n, bytes: 0, line: `☁️ ${n} קבצים בדרייב לסל של דרייב` };
  }
  return { result: 'failed: unknown op ' + op, n: 0, bytes: 0 };
}

/** "✓ אשר" in the cleaner: runs a request that can't be taken back (the app is open – Android windows may show). */
export async function approvePending(id: number): Promise<string> {
  const list = await loadPending();
  const p = list.find((x) => x.id === id);
  if (!p) return '';
  await savePending(list.filter((x) => x.id !== id));
  dirty = true;
  const a = p.args ?? {};
  let line = p.line;
  let n = 0;
  let bytes = 0;
  if (p.action === 'empty_gmail_spam' || p.action === 'empty_gmail_trash') {
    n = await G.emptyLabel(p.action === 'empty_gmail_spam' ? 'SPAM' : 'TRASH');
    line = `${p.action === 'empty_gmail_spam' ? '🚯 ספאם' : '🗑 אשפה של ג׳ימייל'} רוקנה: ${n} מיילים`;
  } else if (p.action === 'empty_drive_trash') {
    await D.emptyTrash();
    line = '🗑 הסל של דרייב רוקן';
  } else if (p.action === 'empty_app_trash') {
    const r = await purgeTrash(a.trash_ids?.length ? a.trash_ids : (await loadTrash()).map((e) => e.id));
    n = r.n;
    bytes = r.bytes;
    line = `🗑 הסל של האפליקציה רוקן: ${n} קבצים (${P.sizeText(bytes)})`;
  } else if (p.action === 'compress_photos' || p.action === 'compress_videos') {
    const refs = (await refsFor(a.ids ?? [])).filter((r) => r.u);
    const uris = refs.map((r) => r.u!);
    if (uris.length && (await GeoAlarm.cleanRequestWrite(uris))) {
      if (p.action === 'compress_photos') for (let k = 0; k < uris.length; k += 6) bytes += await GeoAlarm.cleanCompressPhotos(uris.slice(k, k + 6));
      else for (const u of uris) bytes += Math.max(0, await GeoAlarm.cleanVideo(u, 0, 0, true));
      n = uris.length;
      await S.addSaved(bytes);
      line = `🗜️ כווצו ${n} ${p.action === 'compress_photos' ? 'תמונות' : 'סרטונים'}, נחסכו ${P.sizeText(bytes)}`;
    } else line = '🗜️ הכיווץ בוטל';
  } else if (p.action === 'strip_motion') {
    const refs = (await refsFor(a.ids ?? [])).filter((r) => r.u && r.k === 'photo');
    const found = await GeoAlarm.cleanMotionScan(refs.map((r) => r.u!));
    if (found.length && (await GeoAlarm.cleanRequestWrite(found.map((x) => x.u)))) {
      bytes = await GeoAlarm.cleanMotionStrip(found.map((x) => x.u));
      n = found.length;
      await S.addSaved(bytes);
    }
    line = `🎞️ ${n} תמונות חיות הפכו לרגילות, נחסכו ${P.sizeText(bytes)}`;
  } else if (p.action === 'uninstall_apps') {
    const refs = await refsFor(a.ids ?? []);
    const pkgs: string[] = [...refs.filter((r) => r.p).map((r) => r.p!), ...(a.packages ?? [])];
    for (const pkg of [...new Set(pkgs)]) GeoAlarm.uninstallApp(pkg); // Android asks for each one
    n = pkgs.length;
    line = `📲 נפתח חלון הסרה ל-${n} אפליקציות`;
  }
  await addLog({ by: p.by + ' + אישור שלי', line, n, bytes });
  return line;
}

export async function rejectPending(id: number) {
  await savePending((await loadPending()).filter((x) => x.id !== id));
  dirty = true;
}

// ------------------------------------------------------------------ fixed rules (run with every sync, when due)

async function runCleanRules() {
  const rules = await loadCleanRules();
  if (!rules.length) return;
  const now = Date.now();
  const due = rules.filter((r) => !r.last || now - r.last >= (r.every === 'daily' ? DAY : 7 * DAY) - 3600000);
  if (!due.length) return;
  let refs: Record<string, Ref> | null = null;
  let all: Item[] | null = null;
  for (const r of due) {
    try {
      if (r.what.startsWith('gmail:')) {
        const g = G.OLD_GROUPS.find((x) => x.key === r.what.slice(6));
        if (g && G.gmailConnected()) {
          const q = g.q.replace(/older_than:\S+/, `older_than:${Math.max(1, r.older_than_days)}d`);
          const ids = await G.listIds(q, 20000);
          const n = ids.length ? await G.trashIds(ids) : 0;
          if (n) await addLog({ by: `כלל (${r.by})`, line: `📅 ${r.label || g.label}: ${n} מיילים לאשפה`, n, bytes: 0 });
        }
      } else if (GeoAlarm.hasAllFilesAccess()) {
        if (!all) {
          const b = await build();
          refs = b.refs;
          all = b.items;
        }
        const old = now - r.older_than_days * DAY;
        const cur: Item[] = all;
        const pick: Item[] = cur.filter((x: Item) => x.cat === r.what && x.kind !== 'app' && (!x.date || Date.parse(x.date) < old) && (!r.min_size_mb || x.size_kb >= r.min_size_mb * 1024));
        const moved = await trashPaths(pick.map((x) => refs![x.id]).filter(Boolean), `כלל (${r.by})`);
        if (moved.length) {
          const bytes = moved.reduce((n, e) => n + e.s, 0);
          await addLog({ by: `כלל (${r.by})`, line: `📅 ${r.label || CAT_LABEL[r.what] || r.what}: ${moved.length} קבצים לסל (${P.sizeText(bytes)})`, n: moved.length, bytes, trash: moved.map((e) => e.id) });
          all = cur.filter((x: Item) => !pick.includes(x));
        }
      }
    } catch {
      // next time
    }
    r.last = now;
  }
  await saveCleanRules(rules);
}

/** The cleaner's own purge on open (files kept more than 30 days). */
export const purgeOld = () => purgeTrash().catch(() => ({ n: 0, bytes: 0 }));
export const cleanAiReady = async () => !!(await AsyncStorage.getItem(IDS_KEY));
