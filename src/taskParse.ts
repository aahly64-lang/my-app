// Understands Hebrew date/time words in a quick task: "להתקשר לספק מחר ב-10" -> due tomorrow, reminder 10:00.

const DAY_NAMES: [RegExp, number][] = [
  [/ראשון|א'/, 0],
  [/שני|ב'/, 1],
  [/שלישי|ג'/, 2],
  [/רביעי|ד'/, 3],
  [/חמישי|ה'/, 4],
  [/שישי|ו'/, 5],
  [/שבת/, 6],
];

const ymd = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export interface Parsed {
  title: string;
  due?: string;
  time?: string; // HH:MM
  repeat?: { days?: number[]; monthDay?: number; every?: number; yearDate?: string };
  /** The days were not fully understood (or were guessed): what to ask about before saving (1.68.0). */
  unsure?: string;
  /** Opening words such as "אני רוצה שתזכיר לי" were left out of the title. */
  lead?: boolean;
}

const DAY_WORDS = 'ראשון|שני|שלישי|רביעי|חמישי|שישי|שבת';
const dayIndex = (w: string) => DAY_NAMES.find(([re]) => re.test(w))?.[1];
const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];
const WORK_DAYS = [0, 1, 2, 3, 4];

// a list of days: "שישי ושבת", "יום שני, רביעי וחמישי"
const DAY_ITEM = `(?:יום\\s+|ימי\\s+)?(?:ה|ב)?(?:${DAY_WORDS}|[א-ו]'|סופ(?:י|ש|"ש)?(?:\\s+ה?שבוע)?|סוף\\s+ה?שבוע)`;
const DAY_LIST = `${DAY_ITEM}(?:\\s*,?\\s*(?:ו-?)?${DAY_ITEM})*`;
const daysIn = (list: string): number[] => {
  const out = new Set<number>();
  for (const w of list.match(new RegExp(`סו[פף][א-ת"]*(?:\\s+ה?שבוע)?|${DAY_WORDS}|[א-ו]'`, 'g')) ?? []) {
    if (/^סו[פף]/.test(w)) [5, 6].forEach((d) => out.add(d));
    else out.add(dayIndex(w)!);
  }
  return [...out].sort();
};

// "אני רוצה שתזכיר לי", "תעשה לי תזכורת", "תזכיר לי שאני צריך" – said to the phone, not part of the task
const LEAD =
  /^\s*(?:(?:בבקשה|היי|אז|אוקיי)\s*,?\s+)*(?:אני\s+(?:רוצה|מבקש|מבקשת|צריך|צריכה)\s+)?(?:ש?תזכירי?\s+לי|להזכיר\s+לי|(?:ש?(?:תעשה|תעשי|תוסיף|תוסיפי|תיצור|תקבע|תקבעי|תשים|תשימי)\s+(?:לי\s+)?|לעשות\s+(?:לי\s+)?|להוסיף\s+(?:לי\s+)?|ליצור\s+(?:לי\s+)?)(?:תזכורת|משימה))(?:\s+(?:בבקשה|ש(?:אני\s+)?(?:צריך|צריכה)|ש(?=יש\s)))?\s*[,:]?\s*/;

const SMALL_NUMBERS: Record<string, number> = {
  שתי: 2, שני: 2, שלוש: 3, שלושה: 3, ארבע: 4, ארבעה: 4, חמש: 5, חמישה: 5, שש: 6, שישה: 6, שבע: 7, שבעה: 7, שמונה: 8, תשע: 9, תשעה: 9, עשר: 10, עשרה: 10, עשרים: 20, שלושים: 30, ארבעים: 40, חמישים: 50,
};

/** "בעוד שעה וחצי" → minutes from now; whole days for "בעוד יומיים". */
const IN_A_WHILE = new RegExp(
  `(?:(רבע|חצי)\\s+שעה|(שעה|שעתיים)(?:\\s+(וחצי|ורבע))?|(דקה|יום|יומיים|שבוע|שבועיים)|(\\d{1,3}|${Object.keys(SMALL_NUMBERS).join('|')})\\s+(דקות|שעות|ימים|שבועות)(?:\\s+(וחצי|ורבע))?)(?=\\s)`
);
function readWhile(m: RegExpExecArray): { min?: number; days?: number } {
  const extra = (x?: string) => (x === 'וחצי' ? 30 : x === 'ורבע' ? 15 : 0);
  if (m[1]) return { min: m[1] === 'חצי' ? 30 : 15 };
  if (m[2]) return { min: (m[2] === 'שעה' ? 60 : 120) + extra(m[3]) };
  if (m[4]) return m[4] === 'דקה' ? { min: 1 } : { days: { יום: 1, יומיים: 2, שבוע: 7, שבועיים: 14 }[m[4]] };
  const n = SMALL_NUMBERS[m[5]] ?? Number(m[5]);
  if (m[6] === 'דקות') return { min: n };
  if (m[6] === 'שעות') return { min: n * 60 + extra(m[7]) };
  return { days: m[6] === 'ימים' ? n : n * 7 };
}

export function parseQuickTask(text: string, now = new Date()): Parsed {
  let t = ` ${text.replace(/׳/g, "'").replace(/״/g, '"').replace(/,(?=\s)/g, ' ,')} `;
  let lead = false;
  const dropLead = () => {
    const m = LEAD.exec(t);
    if (!m || !t.slice(m[0].length).trim()) return;
    lead = true;
    t = ` ${t.slice(m[0].length)}`;
  };
  dropLead();
  let unsure: string | undefined;
  let due: string | undefined;
  let time: string | undefined;
  const base = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const take = (re: RegExp) => {
    const m = re.exec(t);
    if (m) t = t.replace(m[0], ' ');
    return m;
  };

  // repeat (before the time, so "כל חודש ב-10" is not read as 10:00)
  let repeat: Parsed['repeat'];
  let r: RegExpExecArray | null;
  let evening = false;
  // "חוץ משבת", "למעט שישי ושבת" – taken out first, applied to the repeat below
  const except = take(new RegExp(`\\s,?\\s*(?:חוץ\\s+מ|למעט\\s|מלבד\\s|פרט\\s+ל)-?\\s?(${DAY_LIST})(?=\\s)`));
  // "בעוד שעה", "תזכיר לי עוד 20 דקות"
  const soon = take(new RegExp(`\\s${lead ? 'ב?עוד' : 'בעוד'}\\s+${IN_A_WHILE.source}`));
  if ((r = take(new RegExp(`\\s(?:(?:ב?כל\\s+(?:יום\\s+)?|ב?ימים\\s+|ב?ימי\\s+)|(מ)-?(?:יום\\s+)?)(${DAY_WORDS}|[א-ו]'?)(?:\\s*[-–]\\s*|\\s+(?:ו?עד|ל)-?\\s*)(?:יום\\s+)?(${DAY_WORDS}|[א-ו]'?)(?=\\s)`)))) {
    // "כל יום ראשון עד חמישי", "בימים א-ה", "מראשון עד חמישי"
    const idx = (w: string) => dayIndex(w.length === 1 ? `${w}'` : w)!;
    const [a, b] = [idx(r[2]), idx(r[3])];
    repeat = { days: ALL_DAYS.filter((d) => (a <= b ? d >= a && d <= b : d >= a || d <= b)) };
    if (r[1]) unsure = r[0].trim(); // "from … to …" may also be a one-time stretch of days
  } else if (take(/\s(?:ב?כל\s+)?(?:ב?ימי|ב?ימות|יום)\s+ה?חול(?=\s)|\sבאמצע\s+השבוע(?=\s)/)) {
    repeat = { days: WORK_DAYS };
  } else if (take(/\s(?:ב?כל\s+|ב)(?:סוף|סופי)\s+ה?שבוע(?:ות)?(?=\s)/)) {
    repeat = { days: [5, 6] };
  } else if ((r = take(new RegExp(`\\s(?:ב?כל\\s+)?(?:ב?ימי|בימים)\\s+(${DAY_LIST})(?=\\s)`)))) {
    repeat = { days: daysIn(r[1]) };
  } else if ((r = take(/\s(?:ב)?כל\s+(בוקר|צהריים|ערב|לילה)(?=\s)/))) {
    repeat = { every: 1 };
    evening = r[1] === 'ערב' || r[1] === 'לילה';
  } else if ((r = take(new RegExp(`\\s(?:ב)?כל\\s+(?:יום\\s+)?((?:${DAY_WORDS})(?:\\s*(?:,|ו-?)\\s*(?:יום\\s+)?(?:${DAY_WORDS}))*)(?=\\s)`)))) {
    const days = Array.from(new Set((r[1].match(new RegExp(DAY_WORDS, 'g')) ?? []).map(dayIndex))).filter(
      (d): d is number => d !== undefined
    );
    if (days.length) repeat = { days: days.sort() };
  } else if (
    (r =
      take(/\s(?:ב)?כל\s+חודש\s+(?:ב-?\s?)?(\d{1,2})(?:\s*(?:ל|ב)חודש)?(?=\s)/) ||
      take(/\s(?:ב-?)?(\d{1,2})\s+(?:לכל|בכל)\s+חודש(?=\s)/) ||
      take(/\s(?:ב)?כל\s+(\d{1,2})\s+(?:ל|ב)חודש(?=\s)/))
  ) {
    const day = Number(r[1]);
    if (day >= 1 && day <= 31) repeat = { monthDay: day };
  } else if (take(/\s(?:ב)?כל\s+חודש(?=\s)/)) {
    repeat = { monthDay: now.getDate() };
  } else if (take(/\s(?:(?:ב)?כל\s+שנה|פעם\s+בשנה)(?=\s)/)) {
    repeat = { yearDate: '' }; // the date is set below (the date found, or today)
  } else if (take(/\s(?:ב)?כל\s+יום(?=\s)/)) {
    repeat = { every: 1 };
  } else if (take(/\s(?:ב)?כל\s+יומיים(?=\s)/)) {
    repeat = { every: 2 };
  } else if (take(/\s(?:ב)?כל\s+שבועיים(?=\s)/)) {
    repeat = { every: 14 };
  } else if (take(/\s(?:ב)?כל\s+שבוע(?=\s)/)) {
    repeat = { every: 7 };
  } else if ((r = take(/\s(?:ב)?כל\s+(\d{1,3})\s+(?:ימים|יום)(?=\s)/))) {
    const n = Number(r[1]);
    if (n >= 1) repeat = { every: n };
  } else if ((r = take(/\s(?:ב)?כל\s+(\d{1,2})\s+שבועות(?=\s)/))) {
    const n = Number(r[1]);
    if (n >= 1) repeat = { every: n * 7 };
  }

  // time: "בשעה 10:30", "ב-10", "ב10", "10:30", "ב 9 בערב"
  let m =
    take(/\s(?:בשעה\s*|ב-?\s?)(\d{1,2})(?::(\d{2}))?(\s*(?:בערב|בלילה|אחה"צ|אחר הצהריים|בבוקר))?(?=\s)/) ||
    take(/\s(\d{1,2}):(\d{2})(\s*(?:בערב|בלילה|בבוקר))?(?=\s)/);
  if (m) {
    let h = Number(m[1]);
    const min = Number(m[2] ?? 0);
    const part = m[3] ?? '';
    if (/לילה/.test(part)) h = h === 12 ? 0 : h >= 6 && h < 12 ? h + 12 : h;
    else if ((evening || /ערב|אחה|אחר/.test(part)) && h < 12 && !/בוקר/.test(part)) h += 12;
    if (h <= 23 && min <= 59) time = `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
  }

  if (except) {
    const out = daysIn(except[1]);
    const from = repeat?.days ?? (!repeat || repeat.every === 1 ? ALL_DAYS : null);
    const left = from?.filter((d) => !out.includes(d));
    // no "every day" was said, or an exception that can't be combined with the repeat ("כל חודש חוץ משבת")
    if (!repeat || !left?.length) unsure = except[0].trim();
    if (left?.length) repeat = { days: left };
  }

  // date words
  if (soon) {
    const w = readWhile(soon);
    if (w.days) due = ymd(new Date(base.getFullYear(), base.getMonth(), base.getDate() + w.days));
    else if (w.min) {
      const at = new Date(Math.ceil((now.getTime() + w.min * 60_000) / 60_000) * 60_000);
      due = ymd(at);
      time = `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
    }
  } else if (take(/\sמחרתיים(?=\s)/)) due = ymd(new Date(base.getTime() + 2 * 864e5));
  else if (take(/\sמחר(?=\s)/)) due = ymd(new Date(base.getTime() + 864e5));
  else if (take(/\s(?:היום|הערב)(?=\s)/)) due = ymd(base);
  else if (take(/\s(?:בשבוע הבא|שבוע הבא)(?=\s)/)) due = ymd(new Date(base.getTime() + 7 * 864e5));
  else {
    const d = take(/\s(?:ב-?)?(\d{1,2})[./](\d{1,2})(?:[./](\d{2,4}))?(?=\s)/);
    if (d) {
      let y = d[3] ? Number(d[3]) : base.getFullYear();
      if (y < 100) y += 2000;
      const cand = new Date(y, Number(d[2]) - 1, Number(d[1]));
      if (!d[3] && cand < base) cand.setFullYear(cand.getFullYear() + 1);
      if (!Number.isNaN(cand.getTime())) due = ymd(cand);
    } else {
      const w = /\s(?:ביום|יום)\s+(ראשון|שני|שלישי|רביעי|חמישי|שישי|שבת|[א-ו]')(?=\s)/.exec(t) || /\sבשבת(?=\s)/.exec(t);
      if (w) {
        const word = w[1] ?? 'שבת';
        const dayIdx = DAY_NAMES.find(([re]) => re.test(word))?.[1];
        if (dayIdx !== undefined) {
          t = t.replace(w[0], ' ');
          let add = (dayIdx - base.getDay() + 7) % 7;
          if (add === 0) add = 7;
          due = ymd(new Date(base.getTime() + add * 864e5));
        }
      }
    }
  }

  // a time without a date: today, or tomorrow if that hour already passed
  if (time && !due) {
    const [h, mi] = time.split(':').map(Number);
    const at = new Date(base);
    at.setHours(h, mi);
    due = ymd(at.getTime() <= now.getTime() ? new Date(base.getTime() + 864e5) : base);
  }

  // a recurring task starts on its first occurrence (on/after the date found, or today)
  if (repeat?.days?.length || repeat?.monthDay) {
    const from = due ? new Date(Number(due.slice(0, 4)), Number(due.slice(5, 7)) - 1, Number(due.slice(8, 10))) : base;
    for (let i = 0; i < 62; i++) {
      const d = new Date(from.getFullYear(), from.getMonth(), from.getDate() + i);
      const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
      const hit = repeat.days?.length
        ? repeat.days.includes(d.getDay())
        : d.getDate() === Math.min(repeat.monthDay!, last);
      if (hit) {
        due = ymd(d);
        break;
      }
    }
  }

  if (repeat && repeat.yearDate !== undefined) {
    due = due ?? ymd(base);
    repeat.yearDate = due.slice(5, 10);
  }

  // words about days that are still in the text: something was not understood
  if (repeat || due) {
    const left =
      (repeat && /\s(?:חוץ\s+מ|למעט\s|מלבד\s|פרט\s+ל)\S*(?:\s+\S+)?/.exec(t)) ||
      new RegExp(`\\s(?:ו-?|ועד\\s+|עד\\s+|או\\s+)(?:ב?יום\\s+)?(?:${DAY_WORDS})(?=\\s)|\\s(?:ב|ל|מ)?יום\\s+(?:${DAY_WORDS})(?=\\s)`).exec(t);
    if (left) unsure = left[0].trim();
  }

  t = ` ${t.trim()} `;
  if (!lead) dropLead(); // "מחר בעשר תזכיר לי…"
  const title = t.replace(/\s+/g, ' ').replace(/(?: ,)+/g, ',').replace(/^[\s,]+|[\s,]+$/g, '');
  return { title: title || text.trim(), due, time, repeat, unsure, lead: lead || undefined };
}

/**
 * Speech recognition sometimes writes hours as words ("מחר בעשר וחצי").
 * Turns "ב<hour word>[ וחצי| ורבע]" into "ב-10:30" so the parser above understands it.
 */
const HOUR_WORDS: [string, number][] = [
  ['אחת עשרה', 11],
  ['שתים עשרה', 12],
  ['שתיים עשרה', 12],
  ['אחת', 1],
  ['שתיים', 2],
  ['שלוש', 3],
  ['ארבע', 4],
  ['חמש', 5],
  ['שש', 6],
  ['שבע', 7],
  ['שמונה', 8],
  ['תשע', 9],
  ['עשר', 10],
];
export function normalizeSpokenTime(text: string): string {
  let out = ` ${text} `;
  for (const [w, h] of HOUR_WORDS) {
    out = out.replace(new RegExp(`\\s(?:בשעה\\s+|ב)${w}(\\s+(?:וחצי|ורבע))?(?=\\s)`, 'g'), (_m, part?: string) => {
      const min = part?.includes('חצי') ? '30' : part?.includes('רבע') ? '15' : '00';
      return ` ב-${h}:${min}`;
    });
  }
  return out.replace(/\s+/g, ' ').trim();
}
