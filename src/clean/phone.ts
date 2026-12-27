// 🧹 Cleaning the phone (1.56.0): reading the gallery, a "fingerprint" + sharpness for each photo (on the
// phone, cached), and grouping: similar photos, exact duplicates, blurry / dark, screenshots, big videos.
import { PermissionsAndroid, Platform } from 'react-native';
import { CleanAnalysis, CleanMedia, GeoAlarm } from '../../modules/geo-alarm';
import { readBig, readJson, writeBig, writeJson } from '../storage';

const CACHE_KEY = '@avi_clean_analysis_v1';
const IGNORE_KEY = '@avi_clean_keep_v1'; // photos the user chose to keep (not offered again)

/** Asks for the photos & videos permission. 'all' | 'partial' (only picked photos) | 'denied'. */
export async function askMediaPermission(): Promise<'all' | 'partial' | 'denied'> {
  if (Platform.OS !== 'android') return 'denied';
  const P = PermissionsAndroid.PERMISSIONS as Record<string, string>;
  const v = Number(Platform.Version);
  if (v >= 33) {
    const want = [P.READ_MEDIA_IMAGES, P.READ_MEDIA_VIDEO, ...(v >= 34 && P.READ_MEDIA_VISUAL_USER_SELECTED ? [P.READ_MEDIA_VISUAL_USER_SELECTED] : [])].filter(Boolean) as any[];
    const r = await PermissionsAndroid.requestMultiple(want);
    const ok = (p: string) => r[p as keyof typeof r] === PermissionsAndroid.RESULTS.GRANTED;
    if (ok(P.READ_MEDIA_IMAGES) && ok(P.READ_MEDIA_VIDEO)) return 'all';
    if (P.READ_MEDIA_VISUAL_USER_SELECTED && ok(P.READ_MEDIA_VISUAL_USER_SELECTED)) return 'partial';
    return 'denied';
  }
  const r = await PermissionsAndroid.request(P.READ_EXTERNAL_STORAGE as any);
  return r === PermissionsAndroid.RESULTS.GRANTED ? 'all' : 'denied';
}

type Cached = [number, string, number, number]; // modified, hash, sharpness, brightness
let cache: Record<string, Cached> | null = null;
const loadCache = async () => (cache ??= (await readBig<Record<string, Cached>>(CACHE_KEY)) ?? {});

export async function loadKept(): Promise<Set<string>> {
  return new Set((await readJson<string[]>(IGNORE_KEY)) ?? []);
}
export async function addKept(uris: string[]) {
  const s = await loadKept();
  uris.forEach((u) => s.add(u));
  await writeJson(IGNORE_KEY, [...s].slice(-20000));
}

export interface Photo extends CleanMedia {
  hash?: string;
  sharp?: number;
  bright?: number;
}

/** Photos with their analysis. Photos not analysed yet are read now (onProgress), 40 at a time. */
export async function analysePhotos(
  photos: CleanMedia[],
  onProgress: (done: number, total: number) => void,
  stop: () => boolean
): Promise<Photo[]> {
  const c = await loadCache();
  const todo = photos.filter((p) => c[p.u]?.[0] !== p.m);
  let done = 0;
  onProgress(0, todo.length);
  for (let k = 0; k < todo.length && !stop(); k += 40) {
    const part = todo.slice(k, k + 40);
    const res: CleanAnalysis[] = await GeoAlarm.cleanAnalyze(part.map((p) => p.u));
    const byUri = new Map(res.map((r) => [r.u, r]));
    for (const p of part) {
      const r = byUri.get(p.u);
      if (r && !r.x && r.h) c[p.u] = [p.m, r.h, r.b ?? 0, r.l ?? 0];
    }
    done += part.length;
    onProgress(done, todo.length);
    if ((k / 40) % 10 === 9) await writeBig(CACHE_KEY, c);
  }
  // forget photos that are gone
  const alive = new Set(photos.map((p) => p.u));
  for (const u of Object.keys(c)) if (!alive.has(u)) delete c[u];
  await writeBig(CACHE_KEY, c);
  return photos.map((p) => {
    const x = c[p.u];
    return x ? { ...p, hash: x[1], sharp: x[2], bright: x[3] } : p;
  });
}

/** Bits that differ between two 64-bit hex hashes. */
function distance(a: string, b: string): number {
  let d = 0;
  for (let i = 0; i < 16; i += 4) {
    let x = parseInt(a.slice(i, i + 4), 16) ^ parseInt(b.slice(i, i + 4), 16);
    while (x) {
      d += x & 1;
      x >>= 1;
    }
  }
  return d;
}

export const isScreenshot = (p: CleanMedia) => /screenshot|צילומי מסך|צילום מסך/i.test(p.p + ' ' + p.n);

/** The best photo of a group: the sharpest, then the biggest. */
export const bestOf = (g: Photo[]) =>
  [...g].sort((a, b) => (b.sharp ?? 0) - (a.sharp ?? 0) || b.w * b.h - a.w * a.h || b.s - a.s)[0];

/**
 * Similar photos: taken within 30 minutes of each other and with close fingerprints (≤ 10 of 64 bits).
 * Screenshots are left out. Groups of 2+, newest first.
 */
export function similarGroups(photos: Photo[], kept: Set<string>): Photo[][] {
  const list = photos.filter((p) => p.hash && !isScreenshot(p) && !kept.has(p.u)).sort((a, b) => a.t - b.t);
  const parent = list.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length && list[j].t - list[i].t <= 30 * 60_000; j++) {
      if (distance(list[i].hash!, list[j].hash!) <= 10) parent[find(j)] = find(i);
    }
  }
  const groups = new Map<number, Photo[]>();
  list.forEach((p, i) => {
    const r = find(i);
    groups.set(r, [...(groups.get(r) ?? []), p]);
  });
  return [...groups.values()].filter((g) => g.length > 1).sort((a, b) => b[0].t - a[0].t);
}

/** Exact copies (same size, then same content fingerprint), photos and videos. */
export async function duplicateGroups(items: CleanMedia[], kept: Set<string>): Promise<CleanMedia[][]> {
  const bySize = new Map<number, CleanMedia[]>();
  for (const p of items) if (p.s > 0 && !kept.has(p.u)) bySize.set(p.s, [...(bySize.get(p.s) ?? []), p]);
  const candidates = [...bySize.values()].filter((g) => g.length > 1).flat();
  const prints: Record<string, string> = {};
  for (let k = 0; k < candidates.length; k += 50)
    Object.assign(prints, await GeoAlarm.cleanFingerprints(candidates.slice(k, k + 50).map((p) => p.u)));
  const byPrint = new Map<string, CleanMedia[]>();
  for (const p of candidates) {
    const f = prints[p.u];
    if (f) byPrint.set(f, [...(byPrint.get(f) ?? []), p]);
  }
  // the oldest copy is the one to keep (first)
  return [...byPrint.values()].filter((g) => g.length > 1).map((g) => g.sort((a, b) => a.t - b.t));
}

/** Blurry (low sharpness) or very dark photos. Screenshots are left out. */
export const blurryPhotos = (photos: Photo[], kept: Set<string>) =>
  photos
    .filter((p) => p.hash && !isScreenshot(p) && !kept.has(p.u) && ((p.sharp ?? 999) < 25 || (p.bright ?? 128) < 28))
    .sort((a, b) => (a.sharp ?? 0) - (b.sharp ?? 0));

export function sizeText(n: number): string {
  if (!n) return '0';
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`;
  return `${(n / 1024 ** 3).toFixed(1)} GB`;
}
export const sumSize = (l: { s: number }[]) => l.reduce((n, x) => n + x.s, 0);
