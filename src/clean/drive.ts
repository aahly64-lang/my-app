// ☁️ Cleaning Google Drive (1.57.0): how the 15 GB are used, the biggest files (→ Drive's trash), emptying the
// trash. WhatsApp's backup lives in a hidden app folder that other apps can't see – only explained in the UI.
import { googleFetch } from './gmail';

const API = 'https://www.googleapis.com/drive/v3';
const call = (path: string, init: RequestInit = {}) => googleFetch(API + path, init, 'drive');

export interface Quota {
  limit: number; // 0 = unlimited
  usage: number; // Drive + Gmail + Photos
  drive: number;
  trash: number;
}

export async function quota(): Promise<Quota> {
  const r = await call('/about?fields=storageQuota');
  const q = r?.storageQuota ?? {};
  return {
    limit: Number(q.limit ?? 0),
    usage: Number(q.usage ?? 0),
    drive: Number(q.usageInDrive ?? 0),
    trash: Number(q.usageInDriveTrash ?? 0),
  };
}

export interface DriveItem {
  id: string;
  name: string;
  mime: string;
  size: number;
  modified: number;
  thumb?: string;
  link?: string;
}

/** The biggest files I own (not in the trash), biggest first. */
export async function bigFiles(max = 200): Promise<DriveItem[]> {
  const out: DriveItem[] = [];
  let page = '';
  do {
    const q = encodeURIComponent("trashed=false and 'me' in owners and mimeType != 'application/vnd.google-apps.folder'");
    const r = await call(
      `/files?q=${q}&orderBy=quotaBytesUsed%20desc&pageSize=100&fields=nextPageToken,files(id,name,mimeType,quotaBytesUsed,size,modifiedTime,thumbnailLink,webViewLink)${
        page ? '&pageToken=' + page : ''
      }`
    );
    for (const f of r?.files ?? [])
      out.push({
        id: f.id,
        name: f.name,
        mime: f.mimeType,
        size: Number(f.quotaBytesUsed ?? f.size ?? 0),
        modified: Date.parse(f.modifiedTime) || 0,
        thumb: f.thumbnailLink,
        link: f.webViewLink,
      });
    page = r?.nextPageToken ?? '';
  } while (page && out.length < max);
  return out.filter((f) => f.size > 0);
}

/** Files → Drive's trash (kept 30 days). Returns how many. */
export async function trashFiles(ids: string[], onProgress?: (done: number) => void): Promise<number> {
  let n = 0;
  for (const id of ids) {
    try {
      await call(`/files/${id}?fields=id`, { method: 'PATCH', body: JSON.stringify({ trashed: true }) });
      n++;
    } catch {
      // not mine / no permission – skipped
    }
    onProgress?.(n);
  }
  return n;
}

/** Empties Drive's trash for good (frees the space right away). */
export async function emptyTrash() {
  await call('/files/trash', { method: 'DELETE' });
}
