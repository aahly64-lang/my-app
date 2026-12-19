// 🧹 Cleaning the Gmail inbox (1.56.0): who sends the most, mails with big attachments, old promotions /
// social mail. Deleting = Gmail's trash (Google keeps it 30 days). Nothing is sent anywhere but Gmail itself.
import { GoogleSignin } from '@react-native-google-signin/google-signin';
import { hasScope, requestScope } from '../driveBackup';

export const GMAIL_SCOPE = 'https://www.googleapis.com/auth/gmail.modify';
const API = 'https://gmail.googleapis.com/gmail/v1/users/me';

export const gmailConnected = () => {
  try {
    return GoogleSignin.hasPreviousSignIn() && hasScope(GMAIL_SCOPE);
  } catch {
    return false;
  }
};

export const DRIVE_FULL_SCOPE = 'https://www.googleapis.com/auth/drive';
export const driveConnected = () => {
  try {
    return GoogleSignin.hasPreviousSignIn() && hasScope(DRIVE_FULL_SCOPE);
  } catch {
    return false;
  }
};

/** 1.57.0: one sign-in for both – Gmail (read + trash) and Drive (see and trash files). */
export async function connectGoogle() {
  await requestScope([GMAIL_SCOPE, DRIVE_FULL_SCOPE], 'לא סימנת את כל ההרשאות. לחץ שוב וסמן את כל ה-✓.');
}

async function gtoken(): Promise<string> {
  try {
    await GoogleSignin.signInSilently();
    return (await GoogleSignin.getTokens()).accessToken;
  } catch (e: any) {
    if (/network/i.test(String(e?.message)) || String(e?.code) === '7') throw new Error('אין חיבור לאינטרנט.');
    throw new Error('החיבור לגוגל נותק. לחץ "🔗 חבר את ג׳ימייל ודרייב" שוב.');
  }
}

let tok: { t: string; at: number } | null = null;

/** Thrown when an API (Gmail / Drive) is still off in the app's Google Cloud project. */
export class ApiOffError extends Error {
  api: 'gmail' | 'drive';
  constructor(api: 'gmail' | 'drive') {
    super(api === 'gmail' ? 'צריך להפעיל את Gmail פעם אחת בגוגל קלאוד (ההדרכה בכרטיס למעלה).' : 'צריך להפעיל את Google Drive פעם אחת בגוגל קלאוד.');
    this.api = api;
  }
}

/** A Google API call with the signed-in account (token refresh on 401, one retry on 429). */
export async function googleFetch(url: string, init: RequestInit = {}, api: 'gmail' | 'drive' = 'gmail', retried = false): Promise<any> {
  if (!tok || Date.now() - tok.at > 40 * 60_000) tok = { t: await gtoken(), at: Date.now() };
  const r = await fetch(url, {
    ...init,
    headers: { Authorization: 'Bearer ' + tok.t, 'Content-Type': 'application/json', ...(init.headers ?? {}) },
  });
  if (r.status === 401 && !retried) {
    await GoogleSignin.clearCachedAccessToken(tok.t).catch(() => null);
    tok = null;
    return googleFetch(url, init, api, true);
  }
  if (r.status === 429 && !retried) {
    await new Promise((res) => setTimeout(res, 1500));
    return googleFetch(url, init, api, true);
  }
  if (!r.ok) {
    const body = await r.text().catch(() => '');
    if (r.status === 403 && /accessNotConfigured|has not been used|SERVICE_DISABLED|disabled/i.test(body)) throw new ApiOffError(api);
    if (r.status === 403 && /insufficient/i.test(body)) throw new Error('חסרה הרשאה. לחץ "🔗 חבר את ג׳ימייל ודרייב" שוב.');
    throw new Error(`שגיאה מגוגל (${r.status}).`);
  }
  return r.status === 204 ? null : r.json().catch(() => null);
}

/** Current access token (for thumbnails that need it). */
export async function googleToken(): Promise<string> {
  if (!tok || Date.now() - tok.at > 40 * 60_000) tok = { t: await gtoken(), at: Date.now() };
  return tok.t;
}

const call = (path: string, init: RequestInit = {}) => googleFetch(API + path, init, 'gmail');

const enc = encodeURIComponent;

/** All message ids matching a Gmail search (up to max). */
export async function listIds(q: string, max = 5000): Promise<string[]> {
  const out: string[] = [];
  let page = '';
  do {
    const r = await call(`/messages?q=${enc(q)}&maxResults=500${page ? '&pageToken=' + enc(page) : ''}`);
    (r.messages ?? []).forEach((m: { id: string }) => out.push(m.id));
    page = r.nextPageToken ?? '';
  } while (page && out.length < max);
  return out.slice(0, max);
}

/** Rough count of messages matching a search (Gmail's own estimate). */
export async function countEstimate(q: string): Promise<number> {
  const r = await call(`/messages?q=${enc(q)}&maxResults=1`);
  return r.resultSizeEstimate ?? 0;
}

export interface MailMeta {
  id: string;
  from: string; // "Name <a@b.c>"
  email: string;
  name: string;
  subject: string;
  date: number;
  size: number;
  unsub?: string; // List-Unsubscribe header
  oneClick?: boolean; // List-Unsubscribe-Post: One-Click
}

const header = (m: any, name: string) =>
  (m.payload?.headers ?? []).find((h: any) => String(h.name).toLowerCase() === name.toLowerCase())?.value ?? '';

function parseFrom(from: string) {
  const m = from.match(/^\s*"?([^"<]*)"?\s*<([^>]+)>/);
  if (m) return { name: m[1].trim() || m[2], email: m[2].trim().toLowerCase() };
  return { name: from.trim(), email: from.trim().toLowerCase() };
}

/** Sender, subject, size… of each message (8 at a time). */
export async function metas(ids: string[], onProgress?: (done: number) => void): Promise<MailMeta[]> {
  const out: MailMeta[] = [];
  let i = 0;
  let done = 0;
  const worker = async () => {
    while (i < ids.length) {
      const id = ids[i++];
      try {
        const m = await call(
          `/messages/${id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=List-Unsubscribe&metadataHeaders=List-Unsubscribe-Post&fields=id,internalDate,sizeEstimate,payload/headers`
        );
        const from = header(m, 'From');
        const p = parseFrom(from);
        out.push({
          id,
          from,
          email: p.email,
          name: p.name,
          subject: header(m, 'Subject'),
          date: Number(m.internalDate) || 0,
          size: m.sizeEstimate ?? 0,
          unsub: header(m, 'List-Unsubscribe') || undefined,
          oneClick: /one-click/i.test(header(m, 'List-Unsubscribe-Post')),
        });
      } catch {
        // skipped
      }
      done++;
      if (done % 25 === 0) onProgress?.(done);
    }
  };
  await Promise.all(Array.from({ length: 8 }, worker));
  onProgress?.(done);
  return out;
}

export interface Sender {
  email: string;
  name: string;
  count: number;
  size: number;
  unsub?: string;
  oneClick?: boolean;
  last: number;
}

/** "Who fills my inbox": the senders of the latest `sample` messages, most first. */
export async function topSenders(sample: number, onProgress?: (done: number, total: number) => void): Promise<Sender[]> {
  const ids = await listIds('-in:trash -in:spam -in:sent', sample);
  const ms = await metas(ids, (d) => onProgress?.(d, ids.length));
  const by = new Map<string, Sender>();
  for (const m of ms) {
    const s = by.get(m.email) ?? { email: m.email, name: m.name, count: 0, size: 0, last: 0 };
    s.count++;
    s.size += m.size;
    if (m.unsub && !s.unsub) {
      s.unsub = m.unsub;
      s.oneClick = m.oneClick;
    }
    s.last = Math.max(s.last, m.date);
    by.set(m.email, s);
  }
  return [...by.values()].filter((s) => s.count >= 2).sort((a, b) => b.count - a.count);
}

/** Moves messages to Gmail's trash (1,000 at a time). Returns how many. */
export async function trashIds(ids: string[], onProgress?: (done: number) => void): Promise<number> {
  let done = 0;
  for (let k = 0; k < ids.length; k += 1000) {
    const part = ids.slice(k, k + 1000);
    try {
      await call('/messages/batchModify', { method: 'POST', body: JSON.stringify({ ids: part, addLabelIds: ['TRASH'], removeLabelIds: ['INBOX'] }) });
    } catch {
      // fallback: one by one
      for (const id of part) await call(`/messages/${id}/trash`, { method: 'POST' }).catch(() => null);
    }
    done += part.length;
    onProgress?.(done);
  }
  return done;
}

/** Everything from one sender → trash. */
export async function trashFrom(email: string, onProgress?: (done: number) => void): Promise<number> {
  const ids = await listIds(`from:(${email}) -in:trash`, 20000);
  return trashIds(ids, onProgress);
}

/**
 * Unsubscribe: one-click (RFC 8058) when the sender supports it, otherwise the link / mail address to open.
 * Returns 'done', or the URL to open ('https…' / 'mailto…'), or null.
 */
export async function unsubscribe(s: Sender): Promise<'done' | string | null> {
  if (!s.unsub) return null;
  const links = [...s.unsub.matchAll(/<([^>]+)>/g)].map((m) => m[1].trim());
  const http = links.find((l) => /^https:/i.test(l));
  const mail = links.find((l) => /^mailto:/i.test(l));
  if (http && s.oneClick) {
    try {
      const r = await fetch(http, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'List-Unsubscribe=One-Click',
      });
      if (r.ok || r.status === 202 || r.status === 204) return 'done';
    } catch {
      // open the link instead
    }
  }
  return http ?? mail ?? null;
}

/** Mails with attachments bigger than `mb`, biggest first. */
export async function bigMails(mb: number, onProgress?: (done: number, total: number) => void): Promise<MailMeta[]> {
  const ids = await listIds(`larger:${mb}M -in:trash`, 400);
  const ms = await metas(ids, (d) => onProgress?.(d, ids.length));
  return ms.sort((a, b) => b.size - a.size);
}

/** Gmail's own categories, older than a year. */
export const OLD_GROUPS: { key: string; label: string; q: string }[] = [
  { key: 'promo', label: '🛍️ קידומי מכירות', q: 'category:promotions older_than:1y -is:starred -in:trash' },
  { key: 'social', label: '👥 רשתות חברתיות', q: 'category:social older_than:1y -is:starred -in:trash' },
  { key: 'updates', label: '🔔 עדכונים', q: 'category:updates older_than:2y -is:starred -in:trash' },
  { key: 'forums', label: '💬 פורומים', q: 'category:forums older_than:1y -is:starred -in:trash' },
];
