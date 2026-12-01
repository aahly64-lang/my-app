// ✨ Free AI (Google Gemini API, free tier).
// Zero cost by design: the key is the user's own, made in a Google AI Studio project with NO billing
// account. Such a project can never be charged – over the free quota Google answers 429 and we show
// "try tomorrow". On top of that the app keeps its own daily cap (DAILY_CAP).
// The key lives only on this phone (its own storage key – not in backups, not in the code).

import AsyncStorage from '@react-native-async-storage/async-storage';
import { localDateString } from './storage';

const KEY = '@avi_ai_v1';
const USAGE_KEY = '@avi_ai_usage_v1';
/** our own safety cap, far below the free quota */
export const DAILY_CAP = 100;
/** tried in order; a model Google retired (404) is skipped and the next one is remembered */
const MODELS = ['gemini-flash-lite-latest', 'gemini-2.5-flash-lite', 'gemini-flash-latest', 'gemini-2.5-flash'];
const BASE = 'https://generativelanguage.googleapis.com/v1beta/models/';

export interface AiConfig {
  key?: string;
  enabled?: boolean;
  model?: string; // the last model that worked
}

export async function loadAi(): Promise<AiConfig> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}
export async function saveAi(cfg: AiConfig): Promise<void> {
  await AsyncStorage.setItem(KEY, JSON.stringify(cfg));
}
export const aiReady = (cfg: AiConfig) => !!(cfg.enabled !== false && cfg.key);

export async function usageToday(): Promise<number> {
  try {
    const u = JSON.parse((await AsyncStorage.getItem(USAGE_KEY)) ?? 'null');
    return u && u.date === localDateString() ? u.count : 0;
  } catch {
    return 0;
  }
}
async function countUse() {
  const n = (await usageToday()) + 1;
  await AsyncStorage.setItem(USAGE_KEY, JSON.stringify({ date: localDateString(), count: n }));
}

export class AiError extends Error {}

/**
 * One request to Gemini. Returns the text of the answer (JSON when json=true).
 * Throws AiError with a Hebrew message that can be shown as is.
 */
export async function askAi(
  prompt: string,
  opts: { json?: boolean; system?: string; images?: { mime: string; b64: string }[] } = {}
): Promise<string> {
  const cfg = await loadAi();
  if (!cfg.key) throw new AiError('עדיין לא הוגדר מפתח. הגדרות ⚙️ ← ✨ בינה מלאכותית.');
  if (cfg.enabled === false) throw new AiError('הבינה המלאכותית כבויה בהגדרות.');
  if ((await usageToday()) >= DAILY_CAP) throw new AiError(`הגעת למגבלה של ${DAILY_CAP} בקשות להיום (מגבלה של האפליקציה, לשמירה). אפשר שוב מחר.`);

  const body = JSON.stringify({
    ...(opts.system ? { systemInstruction: { parts: [{ text: opts.system }] } } : {}),
    contents: [{ role: 'user', parts: [...(opts.images ?? []).map((im) => ({ inlineData: { mimeType: im.mime, data: im.b64 } })), { text: prompt }] }],
    generationConfig: { temperature: 0.2, ...(opts.json ? { responseMimeType: 'application/json' } : {}) },
  });
  const order = cfg.model ? [cfg.model, ...MODELS.filter((m) => m !== cfg.model)] : MODELS;
  let lastErr: AiError | null = null;
  for (const model of order) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 45000);
    let r: Response;
    try {
      const url = `${BASE}${model}:generateContent`;
      r = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': cfg.key },
        body,
        signal: ctl.signal,
      });
      // new "AQ." keys: if the header is refused, try once with ?key=
      if (r.status === 400 || r.status === 401 || r.status === 403) {
        const e1: any = await r.clone().json().catch(() => null);
        if (!/model/i.test(e1?.error?.message ?? '') || /key/i.test(e1?.error?.message ?? ''))
          r = await fetch(`${url}?key=${encodeURIComponent(cfg.key)}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body,
            signal: ctl.signal,
          });
      }
    } catch {
      throw new AiError('אין חיבור לאינטרנט (או שהתשובה לקחה יותר מדי זמן). נסה שוב.');
    } finally {
      clearTimeout(timer);
    }
    await countUse();
    if (r.ok) {
      const data: any = await r.json().catch(() => null);
      const text: string = (data?.candidates?.[0]?.content?.parts ?? []).map((p: any) => p?.text ?? '').join('').trim();
      if (model !== cfg.model) saveAi({ ...cfg, model }).catch(() => {});
      if (!text) throw new AiError('לא התקבלה תשובה. נסה לנסח אחרת.');
      return text;
    }
    const err: any = await r.json().catch(() => null);
    const msg: string = err?.error?.message ?? '';
    const status: string = err?.error?.status ?? '';
    if (r.status === 404 || (r.status === 400 && /model/i.test(msg) && !/key/i.test(msg))) {
      lastErr = new AiError('המודל לא זמין.');
      continue; // try the next model
    }
    if (r.status === 429 || status === 'RESOURCE_EXHAUSTED')
      throw new AiError('נגמרה המכסה החינמית כרגע (או יותר מדי בקשות בדקה). נסה שוב בעוד דקה, ואם זה חוזר – מחר. לא תחויב בשום דבר.');
    if (/API_KEY_INVALID|API key not valid/i.test(msg) || r.status === 401)
      throw new AiError('המפתח לא תקין. בדוק שהעתקת אותו במלואו.');
    if (r.status === 403) throw new AiError('גוגל לא מאשרת את המפתח הזה (403). ייתכן שהמפתח בוטל.');
    if (/location is not supported|User location/i.test(msg)) throw new AiError('השירות לא זמין במיקום הנוכחי.');
    throw new AiError(`שגיאה מגוגל (${r.status}). נסה שוב מאוחר יותר.`);
  }
  throw lastErr ?? new AiError('אף מודל לא זמין כרגע.');
}

/** the first JSON value in a text (tolerates ```json fences) */
export function parseJson<T>(text: string): T | null {
  const t = text.replace(/```(?:json)?/g, '').trim();
  try {
    return JSON.parse(t);
  } catch {
    const a = t.search(/[[{]/);
    const b = Math.max(t.lastIndexOf(']'), t.lastIndexOf('}'));
    if (a < 0 || b <= a) return null;
    try {
      return JSON.parse(t.slice(a, b + 1));
    } catch {
      return null;
    }
  }
}

/** quick check from settings: a tiny request */
export async function testAi(): Promise<string> {
  return askAi('ענה במילה אחת בעברית: "עובד"');
}
