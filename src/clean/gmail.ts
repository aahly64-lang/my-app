// 🧹 Cleaning the Gmail inbox (1.56.0): who sends the most, mails with big attachments, old promotions /
// social mail. Deleting = Gmail's trash (Google keeps it 30 days). Nothing is sent anywhere but Gmail itself.
import { GoogleSignin } from '@react-native-google-signin/google-signin';
import { hasScope, requestScope } from '../driveBackup';
import { localDateString, readJson, writeJson } from '../storage';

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
  unread?: boolean;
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
          `/messages/${id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=List-Unsubscribe&metadataHeaders=List-Unsubscribe-Post&fields=id,internalDate,sizeEstimate,labelIds,payload/headers`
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
          unread: (m.labelIds ?? []).includes('UNREAD'),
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
  unread: number; // 1.59.0: how many of them were never opened
}

/** "Who fills my inbox": the senders of the latest `sample` messages, most first. */
export async function topSenders(sample: number, onProgress?: (done: number, total: number) => void): Promise<Sender[]> {
  const ids = await listIds('-in:trash -in:spam -in:sent', sample);
  const ms = await metas(ids, (d) => onProgress?.(d, ids.length));
  const by = new Map<string, Sender>();
  for (const m of ms) {
    const s = by.get(m.email) ?? { email: m.email, name: m.name, count: 0, size: 0, last: 0, unread: 0 };
    if (m.unread) s.unread++;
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
  // 24 (1.59.0): automatic mails that are useless after a while
  {
    key: 'codes',
    label: '🔢 קודי אימות',
    q: 'older_than:30d -is:starred -in:trash subject:(קוד OR אימות OR "verification code" OR "security code" OR OTP OR "your code" OR "קוד חד פעמי")',
  },
  {
    key: 'shipping',
    label: '📦 אישורי הזמנה ומשלוח',
    q: 'older_than:6m -is:starred -in:trash subject:(משלוח OR "ההזמנה שלך" OR "אישור הזמנה" OR shipped OR "has shipped" OR delivered OR "your order" OR "order confirmation" OR tracking)',
  },
  {
    key: 'alerts',
    label: '🏦 התראות ישנות (בנק, כרטיס אשראי)',
    q: 'older_than:1y -is:starred -in:trash subject:(התראה OR "חיוב בכרטיס" OR "עסקה" OR alert OR transaction OR "פעולה בחשבון")',
  },
];


// ---------------------------------------------------------------- 1.59.0

/** 23: unsubscribe from many senders. Returns the ones done right away and the links that still need a tap. */
export async function unsubscribeMany(list: Sender[], onProgress?: (done: number) => void) {
  const done: string[] = [];
  const links: { s: Sender; url: string }[] = [];
  let n = 0;
  for (const s of list) {
    const r = await unsubscribe(s).catch(() => null);
    if (r === 'done') done.push(s.email);
    else if (r) links.push({ s, url: r });
    onProgress?.(++n);
  }
  return { done, links };
}

// 28: spam + trash, deleted for good (needs the full Gmail permission)
export const MAIL_FULL_SCOPE = 'https://mail.google.com/';
export async function countLabel(label: 'SPAM' | 'TRASH'): Promise<number> {
  const r = await call(`/labels/${label}?fields=messagesTotal`);
  return r?.messagesTotal ?? 0;
}
export async function emptyLabel(label: 'SPAM' | 'TRASH', onProgress?: (done: number) => void): Promise<number> {
  await requestScope(MAIL_FULL_SCOPE, 'בלי ההרשאה המלאה גוגל לא מאפשרת למחוק לגמרי.');
  const ids: string[] = [];
  let page = '';
  do {
    const r = await call(`/messages?labelIds=${label}&includeSpamTrash=true&maxResults=500${page ? '&pageToken=' + enc(page) : ''}`);
    (r.messages ?? []).forEach((m: { id: string }) => ids.push(m.id));
    page = r.nextPageToken ?? '';
  } while (page && ids.length < 50000);
  let done = 0;
  for (let k = 0; k < ids.length; k += 1000) {
    await call('/messages/batchDelete', { method: 'POST', body: JSON.stringify({ ids: ids.slice(k, k + 1000) }) });
    done += Math.min(1000, ids.length - k);
    onProgress?.(done);
  }
  return done;
}

// 25: "every mail from this sender older than N days goes to the trash" – runs once a day when the app opens
export interface MailRule {
  email: string;
  name: string;
  days: number;
}
const RULES_KEY = '@avi_clean_mail_rules_v1';
const RULES_RUN_KEY = '@avi_clean_mail_rules_run_v1';
export const loadRules = async () => (await readJson<MailRule[]>(RULES_KEY)) ?? [];
export const saveRules = (r: MailRule[]) => writeJson(RULES_KEY, r);
export async function runRules(force = false): Promise<number> {
  const rules = await loadRules();
  if (!rules.length || !gmailConnected()) return 0;
  const today = localDateString();
  if (!force && (await readJson<string>(RULES_RUN_KEY)) === today) return 0;
  await writeJson(RULES_RUN_KEY, today);
  let n = 0;
  for (const r of rules) {
    try {
      const ids = await listIds(`from:(${r.email}) older_than:${r.days}d -is:starred -in:trash`, 5000);
      if (ids.length) n += await trashIds(ids);
    } catch {
      // next time
    }
  }
  return n;
}

// 26: keep the attachments in Drive, then delete the mail
const b64url = (s: string) => s.replace(/-/g, '+').replace(/_/g, '/');
function attachmentsOf(part: any, out: { name: string; mime: string; id: string }[] = []) {
  if (part?.filename && part?.body?.attachmentId) out.push({ name: part.filename, mime: part.mimeType || 'application/octet-stream', id: part.body.attachmentId });
  for (const p of part?.parts ?? []) attachmentsOf(p, out);
  return out;
}
export async function saveAttachmentsAndTrash(
  id: string,
  upload: (name: string, mime: string, b64: string) => Promise<void>
): Promise<number> {
  const m = await call(`/messages/${id}?format=full`);
  const atts = attachmentsOf(m.payload);
  for (const a of atts) {
    const d = await call(`/messages/${id}/attachments/${a.id}`);
    await upload(a.name, a.mime, b64url(d.data ?? ''));
  }
  await call(`/messages/${id}/trash`, { method: 'POST' });
  return atts.length;
}
