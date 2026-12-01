// ✨ AI helpers on top of askAi (src/ai.ts): free sentence → tasks / alarm, document summary.
// Every answer is checked and cleaned here; the screens always show the result for approval first.
import { askAi, aiReady, loadAi, parseJson, AiError } from './ai';

const WEEKDAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const nowLine = (now = new Date()) =>
  `היום יום ${WEEKDAYS[now.getDay()]}, ${ymd(now)}, השעה ${pad(now.getHours())}:${pad(now.getMinutes())}.`;

const isYmd = (x: unknown): x is string => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x) && !isNaN(Date.parse(x));
const hhmm = (x: unknown): string | undefined => {
  if (typeof x !== 'string') return undefined;
  const m = /^(\d{1,2}):(\d{2})$/.exec(x.trim());
  if (!m) return undefined;
  const h = Number(m[1]);
  const mi = Number(m[2]);
  return h < 24 && mi < 60 ? `${pad(h)}:${pad(mi)}` : undefined;
};
const dayList = (x: unknown): number[] =>
  Array.isArray(x) ? [...new Set(x.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort() : [];

/** true when a key is set and the feature is on (otherwise the caller explains how to set it up) */
export async function aiAvailable(): Promise<boolean> {
  return aiReady(await loadAi());
}
export const AI_SETUP_MSG = 'כדי להשתמש בזה צריך פעם אחת להדביק מפתח חינמי של גוגל.\nהגדרות ⚙️ ← ✨ בינה מלאכותית.';

// ---------------------------------------------------------------- tasks

export interface AiTask {
  title: string;
  due?: string;
  time?: string;
  repeat?: { days?: number[]; monthDay?: number; every?: number };
  list?: string; // list name (only one of the given names)
}

export async function aiTasks(text: string, listNames: string[]): Promise<AiTask[]> {
  const system =
    'אתה עוזר שהופך משפט חופשי בעברית למשימות ביומן. ' +
    nowLine() +
    ' החזר JSON בלבד: מערך משימות. כל משימה: {"title": כותרת קצרה וברורה בלי התאריך והשעה, ' +
    '"due": "YYYY-MM-DD" או null, "time": "HH:MM" (שעת תזכורת) או null, ' +
    '"repeat": null או {"days": [0-6, 0=ראשון]} או {"monthDay": 1-31} או {"every": מספר ימים}, ' +
    `"list": ${listNames.length ? `אחד מהשמות ${JSON.stringify(listNames)} אם מתאים בבירור, אחרת null` : 'null'}}. ` +
    'כמה דברים שונים במשפט = כמה משימות. "מחר", "ביום שלישי", "בעוד שבוע" – חשב תאריך אמיתי. ' +
    '"בבוקר" בלי שעה = 09:00, "בערב" = 19:00, "בצהריים" = 12:00. אם יש שעה בלי יום – היום אם השעה עוד לא עברה, אחרת מחר.';
  const out = parseJson<any>(await askAi(text, { json: true, system }));
  const arr: any[] = Array.isArray(out) ? out : Array.isArray(out?.tasks) ? out.tasks : out && typeof out === 'object' ? [out] : [];
  return arr
    .filter((x) => x && typeof x.title === 'string' && x.title.trim())
    .slice(0, 20)
    .map((x) => {
      const r = x.repeat;
      let repeat: AiTask['repeat'];
      if (r && typeof r === 'object') {
        const days = dayList(r.days);
        if (days.length) repeat = { days };
        else if (Number(r.monthDay) >= 1 && Number(r.monthDay) <= 31) repeat = { monthDay: Math.round(Number(r.monthDay)) };
        else if (Number(r.every) >= 1 && Number(r.every) <= 365) repeat = { every: Math.round(Number(r.every)) };
      }
      return {
        title: String(x.title).trim().slice(0, 200),
        due: isYmd(x.due) ? x.due : undefined,
        time: hhmm(x.time),
        repeat,
        list: typeof x.list === 'string' && listNames.includes(x.list) ? x.list : undefined,
      };
    });
}

// ---------------------------------------------------------------- alarm

export interface AiAlarm {
  hour: number;
  minute: number;
  days: number[];
  date?: string;
  everyOtherWeek?: boolean;
  label: string;
}

export async function aiAlarm(text: string): Promise<AiAlarm> {
  const system =
    'אתה עוזר שהופך משפט חופשי בעברית לשעון מעורר. ' +
    nowLine() +
    ' החזר JSON בלבד: {"time": "HH:MM" (24 שעות), "days": [ימים חוזרים 0-6, 0=ראשון; [] לשעון חד-פעמי], ' +
    '"date": "YYYY-MM-DD" לשעון חד-פעמי בתאריך מסוים או null, "everyOtherWeek": true/false (כל שבועיים), ' +
    '"label": שם קצר לשעון או ""}. "כל יום" = [0,1,2,3,4,5,6], "ימי חול"/"באמצע השבוע" = [0,1,2,3,4]. ' +
    '"6 וחצי" בבוקר = 06:30; אם לא ברור בוקר או ערב – בוקר. אם אין שעה בכלל – {"time": null}.';
  const x = parseJson<any>(await askAi(text, { json: true, system }));
  const t = hhmm(x?.time);
  if (!t) throw new AiError('לא הבנתי באיזו שעה. נסה למשל: "תעיר אותי בימי ראשון ושלישי ב-6:30".');
  const days = dayList(x?.days);
  return {
    hour: Number(t.slice(0, 2)),
    minute: Number(t.slice(3)),
    days,
    date: !days.length && isYmd(x?.date) ? x.date : undefined,
    everyOtherWeek: days.length ? !!x?.everyOtherWeek : undefined,
    label: typeof x?.label === 'string' ? x.label.trim().slice(0, 60) : '',
  };
}

// ---------------------------------------------------------------- document summary

export interface AiDocSummary {
  summary: string;
  dates: { date: string; what: string; expiry: boolean }[];
}

export async function aiDocSummary(text: string, fileName: string): Promise<AiDocSummary> {
  const system =
    'אתה עוזר שמסכם מסמכים סרוקים (הטקסט זוהה אוטומטית ועלול להכיל שגיאות). ' +
    nowLine() +
    ' החזר JSON בלבד: {"summary": סיכום בעברית פשוטה ב-2 עד 5 משפטים קצרים – מה המסמך, ממי, ומה צריך לעשות (סכומים לתשלום אם יש), ' +
    '"dates": [{"date": "YYYY-MM-DD", "what": מה צריך לעשות או מה קורה בתאריך הזה, בקצרה, "expiry": true אם זה תאריך תפוגה/תוקף של המסמך}]}. ' +
    'רק תאריכים חשובים (תשלום, תוקף, פגישה, מועד אחרון) – לא תאריך הנפקה או הדפסה. אם אין – [].';
  const x = parseJson<any>(await askAi(`שם הקובץ: ${fileName}\n\nהטקסט:\n${text.slice(0, 12000)}`, { json: true, system }));
  const summary = typeof x?.summary === 'string' ? x.summary.trim() : '';
  if (!summary) throw new AiError('לא הצלחתי לסכם את המסמך. נסה שוב.');
  const dates = (Array.isArray(x?.dates) ? x.dates : [])
    .filter((d: any) => d && isYmd(d.date) && typeof d.what === 'string' && d.what.trim())
    .slice(0, 8)
    .map((d: any) => ({ date: d.date, what: d.what.trim().slice(0, 120), expiry: !!d.expiry }));
  return { summary, dates };
}

// ---------------------------------------------------------------- timer (fallback when the phone didn't understand)

export async function aiDuration(text: string): Promise<number> {
  const system =
    'המשתמש אומר בעברית לכמה זמן לכוון טיימר ספירה לאחור. החזר JSON בלבד: {"seconds": מספר השניות הכולל} או {"seconds": null} אם לא ברור.';
  const x = parseJson<any>(await askAi(text, { json: true, system }));
  const s = Math.round(Number(x?.seconds));
  if (!s || s <= 0 || s > 99 * 3600) throw new AiError('לא הבנתי לכמה זמן. נסה למשל: "רבע שעה" או "שעה ועשרים".');
  return s;
}
