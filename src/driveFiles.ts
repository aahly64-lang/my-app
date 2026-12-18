import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FileSystem from 'expo-file-system';
import { DocEntry, GeoAlarm } from '../modules/geo-alarm';
import { API, DriveBackupConfig, UPLOAD, api, folderId, loadDriveBackup, saveDriveBackup, token } from './driveBackup';
import { isDriveUri, loadDocFolders } from './storage';

/**
 * Backs up the documents themselves (the files in the connected folders) to Google Drive, into
 * "גיבוי יומן ושולחן עבודה/מסמכים/<folder>/…", keeping the same sub-folders.
 * Only new or changed files are uploaded. A file that was deleted from the phone is moved to Drive's own
 * trash (Google keeps it there for 30 days). No lock / password is involved.
 */
const INDEX_KEY = '@avi_drive_files_v1';
const DOCS_FOLDER = 'מסמכים';
const MAX_FILE = 150 * 1024 * 1024; // bigger files are skipped
const MAX_FILES = 3000;
const EVERY_MS = 3 * 60 * 60 * 1000; // automatic run at most every 3 hours

interface FileRec {
  id: string;
  size: number;
  modified: number;
  root: string; // connected folder uri
}
interface Index {
  base?: string; // Drive id of the backup folder these ids belong to
  folders: Record<string, string>; // "<root>|a/b" -> Drive folder id
  files: Record<string, FileRec>; // document uri -> Drive file
}

async function loadIndex(): Promise<Index> {
  try {
    const raw = await AsyncStorage.getItem(INDEX_KEY);
    if (raw) return JSON.parse(raw);
  } catch {
    // start over
  }
  return { folders: {}, files: {} };
}
const saveIndex = (i: Index) => AsyncStorage.setItem(INDEX_KEY, JSON.stringify(i)).catch(() => {});

const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
const enc = encodeURIComponent;

async function findOrCreateFolder(t: string, parent: string, name: string): Promise<string> {
  const qs = `name='${esc(name)}' and '${parent}' in parents and mimeType='application/vnd.google-apps.folder' and trashed=false`;
  const found = await (await api(`/files?q=${enc(qs)}&fields=files(id)`, t)).json();
  if (found.files?.[0]?.id) return found.files[0].id;
  const created = await (
    await api('/files?fields=id', t, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, parents: [parent], mimeType: 'application/vnd.google-apps.folder' }),
    })
  ).json();
  return created.id;
}

/** Opens a resumable upload session (new file or new version of an existing one) and sends the bytes. */
async function upload(t: string, e: DocEntry, parent: string, existing?: string): Promise<string> {
  const meta = existing ? {} : { name: e.name, parents: [parent] };
  const r = await fetch(
    existing ? `${UPLOAD}/files/${existing}?uploadType=resumable&fields=id` : `${UPLOAD}/files?uploadType=resumable&fields=id`,
    {
      method: existing ? 'PATCH' : 'POST',
      headers: {
        Authorization: 'Bearer ' + t,
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': e.mime || 'application/octet-stream',
      },
      body: JSON.stringify(meta),
    }
  );
  if (r.status === 404 && existing) return upload(t, e, parent); // removed in Drive: upload again
  if (!r.ok) throw new Error(r.status === 401 ? 'צריך להתחבר שוב לחשבון גוגל.' : `שגיאה מגוגל דרייב (${r.status}).`);
  const session = r.headers.get('location') || r.headers.get('Location');
  if (!session) throw new Error('גוגל דרייב לא פתח העלאה.');
  const res = await GeoAlarm.uploadToSession(e.uri, session, e.mime);
  if (res.status < 200 || res.status > 299) {
    if (res.status === 0) throw new Error('ההעלאה נקטעה (' + res.body + ').');
    throw new Error(`העלאת "${e.name}" נכשלה (${res.status}).`);
  }
  try {
    return JSON.parse(res.body).id ?? existing ?? '';
  } catch {
    return existing ?? '';
  }
}

/** All the files under a connected folder: [entry, relative folder path]. Null if the folder can't be read. */
async function walk(root: string): Promise<[DocEntry, string][] | null> {
  const out: [DocEntry, string][] = [];
  const top = await GeoAlarm.listDocuments(root);
  if (top === null) return null;
  const queue: [DocEntry[], string, number][] = [[top, '', 0]];
  while (queue.length && out.length < MAX_FILES) {
    const [list, rel, depth] = queue.shift()!;
    for (const e of list) {
      if (e.name.startsWith('.')) continue;
      if (e.isDir) {
        if (depth >= 8) continue;
        const sub = await GeoAlarm.listDocuments(e.uri);
        if (sub) queue.push([sub, rel ? `${rel}/${e.name}` : e.name, depth + 1]);
      } else out.push([e, rel]);
    }
  }
  return out;
}

let running = false;

export interface FilesProgress {
  done: number;
  total: number;
}

/**
 * Uploads new / changed document files. Automatic runs (force=false) happen at most every 3 hours and,
 * when "Wi-Fi only" is on, only on Wi-Fi.
 */
export async function syncDocFiles(force = false, onProgress?: (p: FilesProgress) => void): Promise<DriveBackupConfig> {
  let cfg = await loadDriveBackup();
  if (!cfg.enabled || cfg.files === false || running) return cfg;
  if (!force && cfg.filesLastAt && !cfg.filesError && Date.now() - cfg.filesLastAt < EVERY_MS) return cfg;
  if (cfg.wifiOnly !== false && !GeoAlarm.isUnmetered()) {
    if (force) {
      cfg = { ...cfg, filesError: 'ממתין לחיבור Wi-Fi (אפשר לשנות בהגדרות: "רק ב-Wi-Fi").' };
      await saveDriveBackup(cfg);
    }
    return cfg;
  }
  running = true;
  const idx = await loadIndex();
  let uploaded = 0;
  let skipped = 0;
  let error: string | undefined;
  let note: string | undefined;
  try {
    const t = await token();
    const base = await folderId(t, cfg);
    if (idx.base && idx.base !== base) {
      // the backup folder was created again: old ids are no longer valid
      idx.folders = {};
      idx.files = {};
    }
    idx.base = base;
    const docsKey = '|' + DOCS_FOLDER;
    if (!idx.folders[docsKey]) idx.folders[docsKey] = await findOrCreateFolder(t, base, DOCS_FOLDER);
    const docsId = idx.folders[docsKey];

    // folders marked "phone only" and folders that are in Drive already are not copied
    const roots = (await loadDocFolders()).filter((f) => f.drive !== false && !isDriveUri(f.uri));
    const seen = new Set<string>();
    const walked = new Set<string>();
    const all: [DocEntry, string, { uri: string; name: string }][] = [];
    for (const f of roots) {
      const files = await walk(f.uri);
      if (!files) continue;
      walked.add(f.uri);
      files.forEach(([e, rel]) => all.push([e, rel, f]));
    }
    const todo = all.filter(([e]) => {
      seen.add(e.uri);
      const k = idx.files[e.uri];
      return !(k && k.size === e.size && k.modified === e.modified);
    });
    onProgress?.({ done: 0, total: todo.length });

    const folderFor = async (root: { uri: string; name: string }, rel: string) => {
      let parent = docsId;
      let key = root.uri;
      // top: the connected folder's name
      const parts = [root.name, ...(rel ? rel.split('/') : [])];
      for (let i = 0; i < parts.length; i++) {
        key += '|' + parts[i];
        if (!idx.folders[key]) idx.folders[key] = await findOrCreateFolder(t, parent, parts[i]);
        parent = idx.folders[key];
      }
      return parent;
    };

    for (let i = 0; i < todo.length; i++) {
      const [e, rel, root] = todo[i];
      if (e.size > MAX_FILE) {
        skipped++;
        continue;
      }
      const parent = await folderFor(root, rel);
      const known = idx.files[e.uri];
      let id: string;
      try {
        id = await upload(t, e, parent, known?.id);
      } catch (err: any) {
        if (/404/.test(String(err?.message))) {
          // a folder was removed in Drive: forget the folder ids and try once more
          idx.folders = { [docsKey]: docsId };
          id = await upload(t, e, await folderFor(root, rel));
        } else throw err;
      }
      idx.files[e.uri] = { id, size: e.size, modified: e.modified, root: root.uri };
      uploaded++;
      onProgress?.({ done: i + 1, total: todo.length });
      if (uploaded % 5 === 0) await saveIndex(idx);
    }

    // deleted from the phone → Drive's trash (only for folders that were read successfully)
    for (const [uri, rec] of Object.entries(idx.files)) {
      if (seen.has(uri) || !walked.has(rec.root)) continue;
      await api(`/files/${rec.id}`, t, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ trashed: true }),
      }).catch(() => {});
      delete idx.files[uri];
    }
    note = skipped ? `${skipped} קבצים גדולים מ-150MB לא גובו.` : undefined;
  } catch (e: any) {
    error = e?.message ?? 'גיבוי הקבצים לגוגל דרייב נכשל.';
  } finally {
    running = false;
  }
  await saveIndex(idx);
  const fresh = await loadDriveBackup();
  const next: DriveBackupConfig = {
    ...fresh,
    filesLastAt: error ? fresh.filesLastAt : Date.now(),
    filesCount: Object.keys(idx.files).length,
    filesError: error,
    filesNote: error ? fresh.filesNote : note,
  };
  await saveDriveBackup(next);
  return next;
}

/** Forgets what was uploaded (after disconnecting from Drive). */
export const resetDocFilesIndex = () => AsyncStorage.removeItem(INDEX_KEY).catch(() => {});

export const docsDriveFolderName = `גיבוי יומן ושולחן עבודה/${DOCS_FOLDER}`;

// ---------------------------------------------------------------- ♻️ restore (1.51.0)

interface DriveChild {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
}
const FOLDER_MIME = 'application/vnd.google-apps.folder';

async function children(t: string, parent: string): Promise<DriveChild[]> {
  const out: DriveChild[] = [];
  let pageToken = '';
  do {
    const qs = `'${parent}' in parents and trashed=false`;
    const r = await (
      await api(`/files?q=${enc(qs)}&fields=nextPageToken,files(id,name,mimeType,size)&pageSize=1000${pageToken ? '&pageToken=' + enc(pageToken) : ''}`, t)
    ).json();
    out.push(...(r.files ?? []));
    pageToken = r.nextPageToken ?? '';
  } while (pageToken);
  return out;
}

export interface BackupFolder {
  id: string;
  name: string;
}

/** The folders backed up in "גיבוי יומן ושולחן עבודה/מסמכים" (one per connected folder). Throws with a Hebrew message. */
export async function listBackupFolders(): Promise<BackupFolder[]> {
  const cfg = await loadDriveBackup();
  if (!cfg.enabled) throw new Error('קודם צריך להתחבר לגוגל דרייב: ⚙️ הגדרות ← גיבוי לגוגל דרייב.');
  const t = await token();
  const base = await folderId(t, cfg);
  const docs = (await children(t, base)).find((f) => f.mimeType === FOLDER_MIME && f.name === DOCS_FOLDER);
  if (!docs) return [];
  return (await children(t, docs.id))
    .filter((f) => f.mimeType === FOLDER_MIME)
    .map((f) => ({ id: f.id, name: f.name }))
    .sort((a, b) => a.name.localeCompare(b.name, 'he'));
}

export interface RestoreResult {
  restored: number;
  skipped: number; // already on the phone (same name in the same place)
  failed: number;
  error?: string;
}

/**
 * Copies the files of one backed-up folder (with its sub-folders) from Drive into a phone folder.
 * Files that already exist there (same name, same sub-folder) are left as they are. The restored files are
 * recorded as already backed up, so the next backup doesn't upload them again.
 */
export async function restoreBackupFolder(
  driveId: string,
  phoneRoot: { uri: string; name: string },
  onProgress?: (p: FilesProgress) => void
): Promise<RestoreResult> {
  const res: RestoreResult = { restored: 0, skipped: 0, failed: 0 };
  if (running) return { ...res, error: 'גיבוי הקבצים רץ עכשיו. נסה שוב בעוד כמה דקות.' };
  running = true;
  const idx = await loadIndex();
  const restoredIn = new Map<string, Map<string, string>>(); // phone dir uri -> file name -> Drive id
  try {
    const t = await token();
    // all the files under the Drive folder: [file, sub-folder path]
    const files: [DriveChild, string[]][] = [];
    const queue: [string, string[]][] = [[driveId, []]];
    while (queue.length && files.length < MAX_FILES) {
      const [id, rel] = queue.shift()!;
      for (const ch of await children(t, id)) {
        if (ch.mimeType === FOLDER_MIME) {
          if (rel.length < 8) queue.push([ch.id, [...rel, ch.name]]);
        } else if (!ch.mimeType.startsWith('application/vnd.google-apps')) files.push([ch, rel]);
      }
    }
    onProgress?.({ done: 0, total: files.length });

    // phone folders, created when missing; their listings are cached
    const dirs = new Map<string, string>([['', phoneRoot.uri]]);
    const listings = new Map<string, DocEntry[]>();
    const listing = async (uri: string) => {
      if (!listings.has(uri)) listings.set(uri, (await GeoAlarm.listDocuments(uri)) ?? []);
      return listings.get(uri)!;
    };
    const dirFor = async (rel: string[]): Promise<string | null> => {
      const key = rel.join('/');
      if (dirs.has(key)) return dirs.get(key)!;
      const parent = await dirFor(rel.slice(0, -1));
      if (!parent) return null;
      const name = rel[rel.length - 1];
      const found = (await listing(parent)).find((e) => e.isDir && e.name === name);
      const uri = found?.uri ?? (await GeoAlarm.createFolder(parent, name));
      if (!uri) return null;
      if (!found) listings.set(parent, [...(await listing(parent)), { uri, name, mime: '', isDir: true, size: 0, modified: 0 }]);
      dirs.set(key, uri);
      return uri;
    };

    const tmpDir = `${FileSystem.cacheDirectory}restore/`;
    await FileSystem.makeDirectoryAsync(tmpDir, { intermediates: true }).catch(() => {});
    for (let i = 0; i < files.length; i++) {
      const [f, rel] = files[i];
      onProgress?.({ done: i, total: files.length });
      const dir = await dirFor(rel);
      if (!dir) {
        res.failed++;
        continue;
      }
      if ((await listing(dir)).some((e) => !e.isDir && e.name === f.name)) {
        res.skipped++;
        continue;
      }
      const tmp = `${tmpDir}${f.id}`;
      try {
        const r = await FileSystem.downloadAsync(`${API}/files/${f.id}?alt=media`, tmp, {
          headers: { Authorization: `Bearer ${await token()}` },
        });
        if (r.status < 200 || r.status >= 300) throw new Error(String(r.status));
        const uri = await GeoAlarm.copyIntoFolder(r.uri, dir, f.name, f.mimeType || 'application/octet-stream');
        if (!uri) throw new Error('copy');
        if (!restoredIn.has(dir)) restoredIn.set(dir, new Map());
        restoredIn.get(dir)!.set(f.name, f.id);
        res.restored++;
      } catch {
        res.failed++;
      } finally {
        FileSystem.deleteAsync(tmp, { idempotent: true }).catch(() => {});
      }
    }
    onProgress?.({ done: files.length, total: files.length });

    // remember them as backed up (real size + date from the phone), so they aren't uploaded again
    for (const [dir, names] of restoredIn) {
      for (const e of (await GeoAlarm.listDocuments(dir)) ?? []) {
        const id = names.get(e.name);
        if (id && !e.isDir) idx.files[e.uri] = { id, size: e.size, modified: e.modified, root: phoneRoot.uri };
      }
    }
  } catch (e: any) {
    res.error = e?.message ?? 'השחזור נכשל.';
  } finally {
    running = false;
  }
  await saveIndex(idx);
  return res;
}
