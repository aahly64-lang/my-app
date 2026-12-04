// Searching inside scanned documents (1.31.0): the text of each PDF / picture in the connected
// folders is read once on the phone (Tesseract, nothing leaves the phone) and kept here.
// Locked documents are never read, and their text is dropped once they are locked.
import { AppState } from 'react-native';
import { GeoAlarm, DocEntry } from '../modules/geo-alarm';
import { loadDocFolders, loadDocMeta, readJson, writeJson } from './storage';

const KEY = '@avi_doc_text_v1';
const MAX_CHARS = 6000; // per document (2 pages are read)
const PAGES = 2;
const GAP_MS = 1500; // rest between documents, so the phone stays quick

export interface DocTextEntry {
  t: string; // text, whitespace squeezed
  m: number; // the file's "modified" when read (0 = not known yet)
  name: string;
  mime: string;
  folder?: string;
}
export type DocTextIndex = Record<string, DocTextEntry>;

const squeeze = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, MAX_CHARS);
const readable = (d: { mime: string; name: string }) =>
  d.mime.startsWith('image/') || d.mime.includes('pdf') || /\.pdf$/i.test(d.name);

export const loadDocText = async () => (await readJson<DocTextIndex>(KEY)) ?? {};

// one in-memory copy while the indexer runs, so a save from the scan window isn't lost
let cache: DocTextIndex | null = null;
const getIndex = async () => (cache ??= await loadDocText());
const saveIndex = () => (cache ? writeJson(KEY, cache) : Promise.resolve());

/** The scan window already read the text while saving: keep it, so the document is searchable right away. */
export async function rememberDocText(uri: string, text: string | null | undefined, name: string, mime: string) {
  if (!text || !text.trim()) return;
  const idx = await getIndex();
  idx[uri] = { t: squeeze(text), m: 0, name, mime };
  await saveIndex();
}

let running = false;
let stopAsked = false;

/**
 * Reads, slowly and one at a time, every document that isn't in the index yet (or changed since).
 * Stops when the app goes to the background; runs again on the next start.
 */
export async function runDocTextIndex(): Promise<void> {
  if (running) return;
  running = true;
  stopAsked = false;
  const sub = AppState.addEventListener('change', (s) => {
    if (s !== 'active') stopAsked = true;
  });
  try {
    const roots = (await loadDocFolders()).map((f) => f.uri);
    if (!roots.length) return;
    const meta = await loadDocMeta();
    const locked = new Set(Object.keys(meta).filter((k) => meta[k]?.locked));
    const all: DocEntry[] = (await GeoAlarm.searchDocuments(roots, '.', 3000)).filter((d) => !d.isDir && readable(d));
    const idx = await getIndex();
    const present = new Set(all.map((d) => d.uri));
    let changed = false;
    // forget files that are gone or locked now
    for (const uri of Object.keys(idx)) {
      if (!present.has(uri) || locked.has(uri)) {
        delete idx[uri];
        changed = true;
      }
    }
    const todo: DocEntry[] = [];
    for (const d of all) {
      if (locked.has(d.uri)) continue;
      const e = idx[d.uri];
      if (e && e.m === 0) {
        idx[d.uri] = { ...e, m: d.modified, name: d.name, folder: d.folder };
        changed = true;
      } else if (e && e.m === d.modified) {
        if (e.name !== d.name || e.folder !== d.folder) {
          idx[d.uri] = { ...e, name: d.name, folder: d.folder };
          changed = true;
        }
      } else todo.push(d);
    }
    if (changed) await saveIndex();
    // newest first: those are the ones searched for most
    todo.sort((a, b) => b.modified - a.modified);
    let sinceSave = 0;
    for (const d of todo) {
      if (stopAsked) break;
      const text = await GeoAlarm.readText(d.uri, d.mime.includes('pdf') || /\.pdf$/i.test(d.name) ? 'application/pdf' : d.mime, PAGES);
      // an empty result is kept too, so the file isn't read again and again
      idx[d.uri] = { t: squeeze(text ?? ''), m: d.modified, name: d.name, mime: d.mime, folder: d.folder };
      if (++sinceSave >= 5) {
        await saveIndex();
        sinceSave = 0;
      }
      await new Promise((r) => setTimeout(r, GAP_MS));
    }
    if (sinceSave) await saveIndex();
  } catch {
    // try again next time
  } finally {
    sub.remove();
    running = false;
  }
}

/** Index progress for the search screen: how many documents were read so far. */
export function docTextCount(idx: DocTextIndex) {
  return Object.values(idx).filter((e) => e.t).length;
}
