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
  repeat?: { days?: number[]; monthDay?: number; every?: number; yearDate?: string };
  list?: string; // list name (only one of the given names)
}

export async function aiTasks(text: string, listNames: string[]): Promise<AiTask[]> {
  const system =
    'אתה עוזר שהופך משפט חופשי בעברית למשימות ביומן. ' +
    nowLine() +
    ' החזר JSON בלבד: מערך משימות. כל משימה: {"title": כותרת קצרה וברורה בלי התאריך והשעה, ' +
    '"due": "YYYY-MM-DD" או null, "time": "HH:MM" (שעת תזכורת) או null, ' +
    '"repeat": null או {"days": [0-6, 0=ראשון]} או {"monthDay": 1-31} או {"every": מספר ימים} או {"yearly": true} (כל שנה, בתאריך של due), ' +
    `"list": ${listNames.length ? `אחד מהשמות ${JSON.stringify(listNames)} אם מתאים בבירור, אחרת null` : 'null'}}. ` +
    'כמה דברים שונים במשפט = כמה משימות. "מחר", "ביום שלישי", "בעוד שבוע" – חשב תאריך אמיתי. "בעוד שעה", "בעוד 20 דקות" – חשב גם שעה. ' +
    '"כל יום חוץ משבת" = {"days":[0,1,2,3,4,5]}, "ימי חול" = {"days":[0,1,2,3,4]}: ימים שנאמר "חוץ מ" אף פעם לא ברשימה. ' +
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
        else if (r.yearly === true) repeat = { yearDate: isYmd(x.due) ? String(x.due).slice(5, 10) : '' };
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
    'המשתמש כותב או אומר בעברית לכמה זמן לכוון טיימר ספירה לאחור, ישירות ("רבע שעה") או בעקיפין ("טיימר לביצה רכה", "כמה זמן לבשל אורז" – אז הזמן המקובל). ' +
    'החזר JSON בלבד: {"seconds": מספר השניות הכולל} או {"seconds": null} אם לא ברור.';
  const x = parseJson<any>(await askAi(text, { json: true, system }));
  const s = Math.round(Number(x?.seconds));
  if (!s || s <= 0 || s > 99 * 3600) throw new AiError('לא הבנתי לכמה זמן. נסה למשל: "רבע שעה" או "שעה ועשרים".');
  return s;
}

// ---------------------------------------------------------------- tasks: steps, today

export async function aiSubtasks(title: string, notes?: string): Promise<string[]> {
  const system =
    'פרק משימה לשלבים מעשיים וקצרים בעברית (3 עד 10). החזר JSON בלבד: מערך מחרוזות, כל שלב עד 8 מילים, בסדר הביצוע.';
  const out = parseJson<any>(await askAi(`המשימה: ${title}${notes ? `\nפרטים: ${notes}` : ''}`, { json: true, system }));
  const arr: any[] = Array.isArray(out) ? out : Array.isArray(out?.steps) ? out.steps : [];
  const steps = arr.map((x) => (typeof x === 'string' ? x : x?.title)).filter((x): x is string => typeof x === 'string' && !!x.trim());
  if (!steps.length) throw new AiError('לא הצלחתי לפרק את המשימה. נסה לכתוב בכותרת קצת יותר פרטים.');
  return steps.slice(0, 12).map((x) => x.trim().slice(0, 120));
}

/** a short Hebrew answer: what matters today, from the open tasks (titles, dates, ⭐) */
export async function aiToday(lines: string[]): Promise<string> {
  const system =
    'אתה עוזר אישי. ' + nowLine() +
    ' לפניך רשימת המשימות הפתוחות. כתוב בעברית פשוטה, עד 6 שורות קצרות: מה הכי חשוב לעשות היום ובאיזה סדר (כולל מה שבאיחור), ' +
    'ומה אפשר לדחות. בלי הקדמות. אפשר להשתמש בסימנים • ו-⭐. לא להמציא משימות שלא ברשימה.';
  return (await askAi(lines.join('\n').slice(0, 8000), { system })).trim();
}

// ---------------------------------------------------------------- notes

/** fix = spelling and wording (same content), summary = 2–4 short sentences */
export async function aiNoteText(text: string, mode: 'fix' | 'summary'): Promise<string> {
  const system =
    mode === 'fix'
      ? 'תקן שגיאות כתיב, פיסוק וניסוח בטקסט העברי, בלי לשנות את התוכן ובלי להוסיף דברים. שמור על חלוקה לשורות ועל רשימות. החזר רק את הטקסט המתוקן.'
      : 'סכם את הפתק בעברית ב-2 עד 4 משפטים קצרים. החזר רק את הסיכום.';
  const out = (await askAi(text.slice(0, 12000), { system })).trim();
  if (!out) throw new AiError('לא התקבלה תשובה. נסה שוב.');
  return out;
}

/** the note's content as short list items (for ☐ or for tasks) */
export async function aiNoteItems(text: string): Promise<string[]> {
  const system =
    'הפוך את הפתק לרשימת פריטים קצרים לביצוע/לקנייה בעברית. החזר JSON בלבד: מערך מחרוזות, כל פריט עד 10 מילים. בלי כפילויות.';
  const out = parseJson<any>(await askAi(text.slice(0, 12000), { json: true, system }));
  const arr: any[] = Array.isArray(out) ? out : Array.isArray(out?.items) ? out.items : [];
  const items = arr.filter((x): x is string => typeof x === 'string' && !!x.trim()).map((x) => x.trim().slice(0, 150));
  if (!items.length) throw new AiError('לא מצאתי בפתק פריטים לרשימה.');
  return items.slice(0, 50);
}

// ---------------------------------------------------------------- documents: name, question, translation

/** a short file name (and an expiry date if there is one) for a scanned document */
export async function aiDocName(text: string): Promise<{ name: string; expiry?: string }> {
  const system =
    'לפניך טקסט שזוהה ממסמך סרוק (עלול להכיל שגיאות). ' + nowLine() +
    ' החזר JSON בלבד: {"name": שם קובץ קצר בעברית, 2 עד 5 מילים, שמתאר מה המסמך וממי (למשל "חשבון חשמל נובמבר 2026", "ביטוח רכב הראל"), ' +
    '"expiry": "YYYY-MM-DD" אם יש למסמך תאריך תפוגה/תוקף, אחרת null}.';
  const x = parseJson<any>(await askAi(text.slice(0, 8000), { json: true, system }));
  const name = typeof x?.name === 'string' ? x.name.replace(/[\\/:*?"<>|]/g, '').trim().slice(0, 60) : '';
  if (!name) throw new AiError('לא הצלחתי להציע שם.');
  return { name, expiry: isYmd(x?.expiry) ? x.expiry : undefined };
}

export async function aiDocAsk(text: string, question: string): Promise<string> {
  const system =
    'ענה בעברית, קצר וברור, על שאלה לגבי מסמך סרוק. ' + nowLine() +
    ' הסתמך רק על הטקסט של המסמך. אם התשובה לא מופיעה בו – אמור זאת.';
  return (await askAi(`הטקסט של המסמך:\n${text.slice(0, 12000)}\n\nהשאלה: ${question}`, { system })).trim();
}

export async function aiTranslate(text: string): Promise<string> {
  const system = 'תרגם לעברית פשוטה וברורה את הטקסט שזוהה ממסמך סרוק. שמור על מבנה השורות. החזר רק את התרגום.';
  return (await askAi(text.slice(0, 12000), { system })).trim();
}

// ---------------------------------------------------------------- free search

/** which of the given items (index: title) match a free question; returns indexes, best first */
export async function aiSearch(question: string, items: string[]): Promise<number[]> {
  const system =
    'לפניך רשימה ממוספרת של פריטים מאפליקציה אישית (משימות, פתקים, מסמכים, שעונים) ושאלה חופשית. ' +
    'החזר JSON בלבד: מערך של עד 8 מספרים של הפריטים שהכי מתאימים לשאלה, הכי מתאים ראשון. אם אין – [].';
  const list = items.map((t, i) => `${i}: ${t}`).join('\n').slice(0, 20000);
  const out = parseJson<any>(await askAi(`השאלה: ${question}\n\nהפריטים:\n${list}`, { json: true, system }));
  const arr: any[] = Array.isArray(out) ? out : Array.isArray(out?.items) ? out.items : [];
  return [...new Set(arr.map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n < items.length))].slice(0, 8);
}

// ---------------------------------------------------------------- nutrition & fitness

export async function aiNutritionAnswer(question: string): Promise<string> {
  const system =
    'אתה יועץ תזונה. ענה בעברית פשוטה, קצר וברור (עד 8 שורות), עם מספרים כשרלוונטי (ל-100 גרם או למנה רגילה). ' +
    'לא לתת עצה רפואית אישית – במצב רפואי להמליץ לפנות לרופא או לדיאטנית.';
  return (await askAi(question, { system })).trim();
}

export interface AiLabel {
  name: string;
  kcal: number;
  p: number;
  c: number;
  f: number;
  s: number;
  kind: 'm' | 'd' | 'p';
}
/** a photo of a nutrition label → values per 100 g */
export async function aiReadLabel(b64: string, mime = 'image/jpeg'): Promise<AiLabel> {
  const system =
    'בתמונה תווית ערכים תזונתיים של מוצר מזון. החזר JSON בלבד: {"name": שם המוצר בעברית אם מופיע (אחרת תיאור קצר), ' +
    '"kcal","p","c","f","s": אנרגיה (קלוריות), חלבונים, פחמימות, שומנים וסוכרים ל-100 גרם (אם בתווית רק למנה – חשב ל-100 גרם), ' +
    '"kind": "d" אם המוצר חלבי, "m" אם בשרי, אחרת "p", "ok": false אם אין בתמונה תווית תזונה}.';
  const x = parseJson<any>(await askAi('קרא את התווית.', { json: true, system, images: [{ mime, b64 }] }));
  if (!x || x.ok === false) throw new AiError('לא מצאתי תווית תזונה בתמונה. צלם את טבלת הערכים התזונתיים מקרוב ובאור טוב.');
  const n = (v: unknown) => Math.max(0, Math.round((Number(v) || 0) * 10) / 10);
  return {
    name: typeof x.name === 'string' && x.name.trim() ? x.name.trim().slice(0, 60) : 'מוצר מהתווית',
    kcal: n(x.kcal),
    p: n(x.p),
    c: n(x.c),
    f: n(x.f),
    s: n(x.s),
    kind: x.kind === 'd' || x.kind === 'm' ? x.kind : 'p',
  };
}

export async function aiRecipe(foods: string[]): Promise<string> {
  const system =
    'אתה שף ביתי. כתוב בעברית מתכון אחד או שניים פשוטים וטעימים (עד 20 שורות) שמשתמשים במזונות והכמויות שברשימה, ' +
    'בלי להוסיף מרכיבים עיקריים שאין ברשימה (תבלינים ושמן מותר). שם, מרכיבים, שלבים קצרים.';
  return (await askAi(foods.join('\n').slice(0, 4000), { system })).trim();
}

export interface AiPlanDay {
  name: string;
  exercises: { name: string; en?: string; group?: string; sets: number; reps: string }[];
}
export async function aiWorkoutPlan(request: string, known: string[]): Promise<AiPlanDay[]> {
  const system =
    'אתה מאמן כושר. בנה תוכנית אימון שבועית בעברית לפי הבקשה. ' +
    `תרגילים שכבר יש למשתמש (העדף אותם כשמתאים, באותו שם בדיוק): ${JSON.stringify(known.slice(0, 80))}. ` +
    'החזר JSON בלבד: מערך ימים, כל יום: {"name": למשל "יום א׳ – חזה וכתפיים", "exercises": [{"name": שם התרגיל, "en": שם התרגיל המקובל באנגלית (לחיפוש סרטון ביוטיוב, למשל "Barbell Bench Press"), "group": קבוצת שרירים (חזה/גב/רגליים/כתפיים/ידיים/בטן/אירובי), "sets": מספר סטים, "reps": למשל "8-12" או "30 שניות"}]}. 3 עד 7 תרגילים ליום.';
  const out = parseJson<any>(await askAi(request, { json: true, system }));
  const arr: any[] = Array.isArray(out) ? out : Array.isArray(out?.days) ? out.days : [];
  const days = arr
    .filter((d) => d && typeof d.name === 'string' && Array.isArray(d.exercises))
    .slice(0, 7)
    .map((d) => ({
      name: d.name.trim().slice(0, 60),
      exercises: d.exercises
        .filter((e: any) => e && typeof e.name === 'string' && e.name.trim())
        .slice(0, 10)
        .map((e: any) => ({
          name: e.name.trim().slice(0, 60),
          en: typeof e.en === 'string' && e.en.trim() ? e.en.trim().slice(0, 60) : undefined,
          group: typeof e.group === 'string' ? e.group.trim().slice(0, 20) : undefined,
          sets: Math.max(1, Math.min(10, Math.round(Number(e.sets)) || 3)),
          reps: String(e.reps ?? '10').slice(0, 20),
        })),
    }))
    .filter((d) => d.exercises.length);
  if (!days.length) throw new AiError('לא הצלחתי לבנות תוכנית. נסה לכתוב: מטרה, כמה ימים בשבוע, ואיפה מתאמנים.');
  return days;
}

export async function aiProgress(exercise: string, history: string[]): Promise<string> {
  const system =
    'אתה מאמן כושר. ' + nowLine() +
    ' לפניך היסטוריית האימונים של המשתמש בתרגיל אחד (תאריך: סטים×חזרות@משקל). כתוב בעברית, עד 8 שורות קצרות: ' +
    'איך ההתקדמות, האם יש תקיעות, ו-2–3 עצות מעשיות לאימונים הבאים (למשל משקל/חזרות יעד). בלי הקדמות.';
  return (await askAi(`התרגיל: ${exercise}\n${history.join('\n').slice(0, 6000)}`, { system })).trim();
}

// ---------------------------------------------------------------- fitness: a tip during the rest (1.29.0)

export async function aiRestTip(exercise: string, next?: string): Promise<string> {
  const system =
    'אתה מאמן כושר. המשתמש באמצע מנוחה בין סטים. כתוב בעברית טיפ אחד קצר ומעשי (עד 2 שורות) לסט הבא בתרגיל: ' +
    'טכניקה, נשימה או ריכוז. בלי הקדמות ובלי סימני עיצוב.';
  return (await askAi(`התרגיל: ${exercise}${next ? `\nהסט הבא: ${next}` : ''}`, { system })).trim();
}

// ---------------------------------------------------------------- 🧹 cleaner (1.59.0)

/** 36: only a summary of numbers is sent – never photos, names of files or mails. */
export async function aiCleanAdvice(summary: string[]): Promise<string> {
  const system =
    'אתה עוזר לנקות טלפון אנדרואיד וחשבון גוגל. לפניך סיכום מספרים בלבד. כתוב בעברית פשוטה, עד 7 שורות קצרות עם •: ' +
    'מה הכי כדאי לנקות קודם (לפי כמה מקום זה מפנה ומה בטוח), ומה כדאי להשאיר. בלי הקדמות. לא להמציא נתונים שלא ברשימה.';
  return (await askAi(summary.join('\n').slice(0, 6000), { system })).trim();
}
