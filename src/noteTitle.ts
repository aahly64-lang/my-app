// 1.69.0: a title for a note the user didn't name, worked out from its text. All on the phone – nothing is sent anywhere.
import type { StickyNote } from './storage';

export const EMPTY_NOTE_TITLE = 'פתק צהוב';
const LOCKED_NOTE_TITLE = 'פתק נעול';
const MAX = 38;

const GROCERIES =
  /^(?:\d+\s*)?(?:חלב|לחם|לחמניות|ביצים|גבינה|גבינות|קוטג'?|יוגורט|חמאה|שמנת|עגבניו?ת|עגבניה|מלפפונים?|בצל|בצלים|תפוחים?|תפוחי|תפו"א|בננות|תפוזים|אבוקדו|גזר|חסה|פלפלים?|לימונים?|לימון|פירות|ירקות|עוף|בשר|דגים|טונה|אורז|פסטה|קמח|סוכר|מלח|שמן|קפה|תה|מים|מיץ|שוקולד|עוגיות|ביסלי|במבה|סבון|שמפו|נייר|טישו|מגבונים|חיתולים|אקונומיקה|טחינה|חומוס|פיתות)(?=\s|$)/;

// what the note is about, by words in it (first match wins)
const TOPICS: [RegExp, string][] = [
  [/(?:כוסות|כפות|כפיות|כוס|כף|כפית)\s+(?:ו?חצי\s+)?(?:של\s+)?(?:קמח|סוכר|שמן|מים|חלב|מלח|אבקת)|מחממים תנור|לתנור ל/, 'מתכון'],
];
const SECRET = /סיסמ[הא]|סיסמאות|קוד\s+(?:סודי|כניסה|גישה|לכספת|לאזעקה|אזעקה)|password|\bpin\b/i;
const PHONE = /(?:\+?972|0)[\d\s-]{8,12}\d/;

const squeeze = (s: string) => s.replace(/\s+/g, ' ').trim();
/** One line without its list mark ("•", "☐", "1.") and without links. */
const cleanLine = (l: string) =>
  squeeze(l.replace(/https?:\/\/\S+|www\.\S+/g, ' ').replace(/^\s*(?:[•*☐☑✓✔▪◦·\-–—]+|\d{1,2}[.)](?=\s))\s*/, ''));

const LEAD =
  /^(?:(?:היי|שלום|אז|טוב|אוקיי|בקיצור)[\s,]+)*(?:(?:אני\s+)?(?:צריך|צריכה|חייב|חייבת|רוצה)\s+(?=ל)|(?:לא\s+לשכוח|לזכור|חשוב\s+לזכור|תזכורת|להזכיר\s+לי|תזכיר\s+לי|פתק\s+על)[\s:,]+(?:ש(?=[א-ת]{2}))?)/;
// a title doesn't end with one of these
const DANGLING = /\s+(?:של|את|עם|על|אל|או|גם|כי|אם|לא|כל|מה|זה|הוא|היא|אני|בין|עד|אבל|כדי|לפני|אחרי|יש|אין|רק|ליד|בשעה|ביום|ו|ב|ל)$/;

/** Cut at a word, not in the middle of one. */
function shorten(s: string): string {
  let out = squeeze(s).replace(/^[\s,.:;!?"'\-–]+|[\s,.:;\-–]+$/g, '');
  if (out.length > MAX) {
    out = out.slice(0, MAX + 1);
    out = out.slice(0, Math.max(out.lastIndexOf(' '), 12)).trim();
    while (DANGLING.test(out)) out = out.replace(DANGLING, '');
    out = out.replace(/[\s,.:;\-–]+$/, '');
  }
  return out;
}

const listOf = (items: string[]) => {
  let out = items[0];
  for (const x of items.slice(1)) {
    if (out.length + x.length + 2 > MAX) break;
    out += `, ${x}`;
  }
  return out;
};
const words = (s: string) => s.split(' ').length;

export function noteTitle(body: string): string {
  const all = body.split('\n').map(cleanLine);
  const lines = all.filter((l) => /[\p{L}\d]/u.test(l));
  if (!lines.length) {
    const host = /(?:https?:\/\/|www\.)(?:www\.)?([^\s/?#]+)/.exec(body)?.[1];
    return host ? shorten(`קישור: ${host}`) : EMPTY_NOTE_TITLE;
  }
  // a password or a code: the title is seen in the list, so nothing of the text goes into it
  if (SECRET.test(body)) return /סיסמ|password/i.test(body) ? 'סיסמה' : 'קוד';

  // the writer's own heading: "קניות:" or a short first line above a longer text
  const first = lines[0];
  const heading = /^[^:]{2,38}:$/.test(first) && lines.length > 1;
  if (heading) return shorten(first);

  // shopping: a list by lines or by commas
  const items = (lines.length > 1 ? lines : first.split(/\s*,\s*|\s+ו(?=[א-ת]{3,}$)/)).map((x) => squeeze(x.replace(/^(?:לקנות|לקנות:|קניות)[\s:]+/, ''))).filter(Boolean);
  const food = items.filter((x) => GROCERIES.test(x)).length;
  if (items.length >= 2 && food >= 2 && food * 2 >= items.length && items.every((x) => words(x) <= 5)) return shorten(`קניות: ${listOf(items)}`);

  for (const [re, name] of TOPICS)
    if (re.test(body)) return GROCERIES.test(first) || /\d/.test(first) || words(first) > 6 ? name : shorten(first.startsWith(name) ? first : `${name}: ${first}`);

  // a phone number with a name
  const phone = PHONE.exec(body);
  if (phone && words(squeeze(lines.join(' ').replace(phone[0], ' '))) <= 6) {
    const who = shorten(lines.join(' ').replace(phone[0], ' ').replace(/(?:מספר\s+)?(?:טלפון|נייד|טל'?)(?:\s+של)?[\s:]*/g, ' '));
    return who ? shorten(`טלפון: ${who}`) : 'מספר טלפון';
  }

  // a list of short lines
  if (lines.length >= 3 && lines.every((x) => words(x) <= 5)) return shorten(listOf(lines));

  // otherwise the first sentence that says something
  const sentences = lines.flatMap((l) => l.split(/(?<=[.!?])\s+/)).map((x) => squeeze(x.replace(LEAD, '')));
  const good = sentences.find((x) => words(x) >= 2 && !/^(?:היי|הי|שלום|בוקר טוב|ערב טוב|מה נשמע)[\s\S]{0,12}$/.test(x)) ?? sentences.find(Boolean) ?? first;
  // up to a comma, when what is before it can stand alone
  const comma = good.length > MAX ? /^(.{12,38}?),\s/.exec(good)?.[1] : undefined;
  return shorten(comma ?? good) || EMPTY_NOTE_TITLE;
}

/** The title fields of a note: the user's own title, or one from the text (kept up to date when the text changes). */
export function titleFields(typed: string, body: string, locked?: boolean): Pick<StickyNote, 'title' | 'autoTitle'> {
  const t = typed.trim();
  return t ? { title: t, autoTitle: undefined } : { title: locked ? LOCKED_NOTE_TITLE : noteTitle(body), autoTitle: true };
}

/** Older notes that were left with the general name get a title once, when the notes are loaded. */
export const nameOldNotes = (notes: StickyNote[]): StickyNote[] =>
  notes.map((n) => (n.title === EMPTY_NOTE_TITLE && !n.autoTitle && !n.locked ? { ...n, ...titleFields('', n.body ?? '') } : n));
