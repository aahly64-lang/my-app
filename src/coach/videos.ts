// 🎥 Set videos (1.48.0): the camera records the set (no sound) into the app's own folder on the phone.
// Only the 10 newest are kept – adding one more deletes the oldest. Nothing is uploaded or backed up.
// Beside each video: <id>.mp4.json (written by the camera: when it started, size, length) and
// <id>.data.json (the skeleton, the angle and the reps, for drawing over the video).

import * as FileSystem from 'expo-file-system';
import { readJson, writeJson } from '../storage';
import { RepResult, VideoTrace } from './analyzer';

export const COACH_VIDEOS_KEY = '@avi_coach_videos_v1';
export const MAX_VIDEOS = 10;
export const VIDEO_DIR = (FileSystem.documentDirectory ?? 'file:///data/') + 'coach_videos/';

export interface CoachVideo {
  id: string; // the set's id
  at: number;
  title: string;
  ex: string;
}
/** written by the camera when the recording ends */
export interface VideoMeta {
  start: number; // phone clock (uptime ms) at the video's first picture, -1 = unknown
  front: boolean;
  w: number; // upright size
  h: number;
  durMs: number;
  ok: boolean;
}
export interface VideoData {
  trace: VideoTrace;
  reps: RepResult[];
  hold: boolean;
  lo: number; // the exercise's angles, for the graph
  hi: number;
  names?: Record<number, string>; // posing: the pose of each "rep"
}

export const videoFile = (id: string) => VIDEO_DIR + id + '.mp4';
const metaFile = (id: string) => VIDEO_DIR + id + '.mp4.json';
const dataFile = (id: string) => VIDEO_DIR + id + '.data.json';
/** the native camera takes a plain path */
export const plainPath = (uri: string) => uri.replace(/^file:\/\//, '');

export async function ensureVideoDir() {
  try {
    await FileSystem.makeDirectoryAsync(VIDEO_DIR, { intermediates: true });
  } catch {}
}

export const loadVideos = async () => (await readJson<CoachVideo[]>(COACH_VIDEOS_KEY)) ?? [];

async function removeFiles(id: string) {
  for (const f of [videoFile(id), metaFile(id), dataFile(id)]) {
    try {
      await FileSystem.deleteAsync(f, { idempotent: true });
    } catch {}
  }
}

/** Keeps a recorded set. The 11th (and older) video is deleted with its files. */
export async function addVideo(v: CoachVideo, data: VideoData) {
  await ensureVideoDir();
  await FileSystem.writeAsStringAsync(dataFile(v.id), JSON.stringify(data));
  const l = [v, ...(await loadVideos()).filter((x) => x.id !== v.id)].sort((a, b) => b.at - a.at);
  const keep = l.slice(0, MAX_VIDEOS);
  for (const old of l.slice(MAX_VIDEOS)) await removeFiles(old.id);
  await writeJson(COACH_VIDEOS_KEY, keep);
}

export async function deleteVideo(id: string) {
  await removeFiles(id);
  await writeJson(
    COACH_VIDEOS_KEY,
    (await loadVideos()).filter((x) => x.id !== id)
  );
}

/** The camera writes the .json a moment after the recording stops: wait for it (up to ~6 s). */
export async function loadVideoMeta(id: string, waitMs = 6000): Promise<VideoMeta | null> {
  const until = Date.now() + waitMs;
  for (;;) {
    try {
      const info = await FileSystem.getInfoAsync(metaFile(id));
      if (info.exists) return JSON.parse(await FileSystem.readAsStringAsync(metaFile(id))) as VideoMeta;
    } catch {}
    if (Date.now() > until) return null;
    await new Promise((r) => setTimeout(r, 400));
  }
}

export async function loadVideoData(id: string): Promise<VideoData | null> {
  try {
    return JSON.parse(await FileSystem.readAsStringAsync(dataFile(id))) as VideoData;
  } catch {
    return null;
  }
}

/** Removes list entries whose file is gone (a failed recording). */
export async function hasVideo(id: string): Promise<boolean> {
  if (!(await loadVideos()).some((v) => v.id === id)) return false;
  try {
    return (await FileSystem.getInfoAsync(videoFile(id))).exists;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------- drawing over the video

/**
 * Where a point of the analysed picture is in the video (both 0..1). The two pictures come from the
 * same camera but may be cut to a different shape: the narrower one is the middle of the wider one.
 * With the front camera and the phone on its side the analysed picture was turned 180° extra.
 */
export function toVideo(x: number, y: number, tr: VideoTrace, meta: VideoMeta, rot: number): [number, number] {
  if (meta.front && (rot === 90 || rot === 270)) {
    x = 1 - x;
    y = 1 - y;
  }
  const aw = tr.w || 1;
  const ah = tr.h || 1;
  const s = Math.max(meta.w / aw, meta.h / ah);
  const X = (x * aw * s + (meta.w - aw * s) / 2) / meta.w;
  const Y = (y * ah * s + (meta.h - ah * s) / 2) / meta.h;
  return [X, Y];
}

/** ms of the video ↔ ms of the trace (the pose events come ≈60 ms after the picture was taken) */
export const LAG_MS = 60;
export function videoOffset(tr: VideoTrace, meta: VideoMeta): number {
  return meta.start > 0 ? tr.T0 - meta.start - LAG_MS : 0;
}

/** The overlay for the native "with skeleton and graph" copy. */
export function exportOverlay(title: string, color: string, data: VideoData, meta: VideoMeta): string {
  const tr = data.trace;
  const off = videoOffset(tr, meta);
  const N = 13;
  const xy: number[] = [];
  for (let i = 0; i < tr.t.length; i++) {
    for (let j = 0; j < N; j++) {
      const x = tr.xy[(i * N + j) * 2];
      const y = tr.xy[(i * N + j) * 2 + 1];
      if (x < 0 && y < 0) xy.push(-1, -1);
      else {
        const [X, Y] = toVideo(x, y, tr, meta, tr.r[i] ?? 0);
        xy.push(Math.round(X * 1000) / 1000, Math.round(Y * 1000) / 1000);
      }
    }
  }
  const t = tr.t.map((x) => Math.round(x + off));
  return JSON.stringify({
    title,
    color,
    f: { t, xy, b: tr.b },
    g: { t, v: tr.a.map((v) => (v == null ? null : v)) },
    lo: data.lo,
    hi: data.hi,
    reps: data.reps.map((r) => ({ s: Math.round(r.at + off), e: Math.round(r.at + r.outMs + r.backMs + off), n: r.n, ok: r.issues.length === 0 && r.full, label: data.names?.[r.n] ?? '' })),
  });
}

/** A recorded set that isn't kept: delete its files once the camera has finished writing. */
export function discardVideo(id: string) {
  setTimeout(() => {
    removeFiles(id);
  }, 4000);
}
