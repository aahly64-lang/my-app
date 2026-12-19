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

// ---------------------------------------------------------------- 1.59.0

/** 29: files with exactly the same content (same md5), biggest groups first. */
export async function duplicateFiles(max = 5000): Promise<DriveItem[][]> {
  const all: (DriveItem & { md5: string })[] = [];
  let page = '';
  do {
    const q = encodeURIComponent("trashed=false and 'me' in owners and mimeType != 'application/vnd.google-apps.folder'");
    const r = await call(
      `/files?q=${q}&pageSize=1000&fields=nextPageToken,files(id,name,mimeType,quotaBytesUsed,size,modifiedTime,thumbnailLink,webViewLink,md5Checksum)${
        page ? '&pageToken=' + page : ''
      }`
    );
    for (const f of r?.files ?? [])
      if (f.md5Checksum)
        all.push({
          id: f.id,
          name: f.name,
          mime: f.mimeType,
          size: Number(f.quotaBytesUsed ?? f.size ?? 0),
          modified: Date.parse(f.modifiedTime) || 0,
          thumb: f.thumbnailLink,
          link: f.webViewLink,
          md5: f.md5Checksum,
        });
    page = r?.nextPageToken ?? '';
  } while (page && all.length < max);
  const by = new Map<string, DriveItem[]>();
  for (const f of all) by.set(f.md5, [...(by.get(f.md5) ?? []), f]);
  return [...by.values()]
    .filter((g) => g.length > 1)
    .map((g) => g.sort((a, b) => a.modified - b.modified))
    .sort((a, b) => b[0].size * (b.length - 1) - a[0].size * (a.length - 1));
}

let mailFolder: string | null = null;
/** 26: uploads one attachment (base64) into the Drive folder "📎 קבצים ממיילים". */
export async function uploadFromMail(name: string, mime: string, b64: string) {
  if (!mailFolder) {
    const q = encodeURIComponent("name = '📎 קבצים ממיילים' and mimeType = 'application/vnd.google-apps.folder' and trashed = false");
    const r = await call(`/files?q=${q}&fields=files(id)`);
    mailFolder =
      r?.files?.[0]?.id ??
      (await call('/files?fields=id', { method: 'POST', body: JSON.stringify({ name: '📎 קבצים ממיילים', mimeType: 'application/vnd.google-apps.folder' }) }))?.id;
  }
  const boundary = 'clean' + Date.now();
  const body =
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n` +
    JSON.stringify({ name, parents: mailFolder ? [mailFolder] : undefined }) +
    `\r\n--${boundary}\r\nContent-Type: ${mime}\r\nContent-Transfer-Encoding: base64\r\n\r\n` +
    b64 +
    `\r\n--${boundary}--`;
  await googleFetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id', {
    method: 'POST',
    headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
    body,
  }, 'drive');
}
