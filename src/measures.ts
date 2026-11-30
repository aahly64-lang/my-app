// "By eye" amounts next to grams: 200 g cooked rice ≈ a cup and a half, 120 g chicken ≈ a palm…
import { Food } from './foods';

type Measure = { re: RegExp; cat?: string; one: string; two: string; many: string; g: number; half?: boolean };

// first match wins (by name, then by category)
const MEASURES: Measure[] = [
  { re: /שיבולת שועל|קוואקר|גרנולה|דגני בוקר|קורנפלקס|מוזלי|מוסלי/, one: 'כוס', two: 'כוסות', many: 'כוסות', g: 90 },
  { re: /אורז|פסטה|קוסקוס|בורגול|קינואה|פתיתים|אטריות|ספגטי|כוסמת|גריסים|פריקה|עדשים|שעועית|חומוס מבושל|גרגרי חומוס|אפונה|מג'דרה|מג׳דרה/, one: 'כוס', two: 'כוסות', many: 'כוסות', g: 160 },
  { re: /טחינה|ממרח|חמאת בוטנים|חומוס \(ממרח|סלט חומוס|דבש|ריבה|סילאן|רוטב|מיונז|קטשופ/, one: 'כף', two: 'כפות', many: 'כפות', g: 15 },
  { re: /שמן|חמאה/, one: 'כף', two: 'כפות', many: 'כפות', g: 13 },
  { re: /קוטג|יוגורט|גבינה לבנה|לבנה|סקיר|שמנת|קוטג׳|ריקוטה|גבינת שמנת/, one: 'כוס', two: 'כוסות', many: 'כוסות', g: 220 },
  { re: /^חלב|משקה|שוקו|מיץ|קפיר/, one: 'כוס', two: 'כוסות', many: 'כוסות', g: 240 },
  { re: /./, cat: 'אגוזים וזרעים', one: 'חופן', two: 'חופנים', many: 'חופנים', g: 30 },
  { re: /./, cat: 'עוף והודו', one: 'כף יד', two: 'כפות ידיים', many: 'כפות ידיים', g: 110 },
  { re: /./, cat: 'בשר', one: 'כף יד', two: 'כפות ידיים', many: 'כפות ידיים', g: 110 },
  { re: /./, cat: 'דגים', one: 'כף יד', two: 'כפות ידיים', many: 'כפות ידיים', g: 110 },
  { re: /תפוח אדמה|תפוחי אדמה|בטטה/, one: 'יחידה בינונית', two: '2 יחידות בינוניות', many: 'יחידות בינוניות', g: 170, half: true },
  { re: /./, cat: 'ירקות', one: 'כוס קצוץ', two: '2 כוסות קצוץ', many: 'כוסות קצוץ', g: 130 },
  { re: /./, cat: 'פירות', one: 'כוס', two: 'כוסות', many: 'כוסות', g: 150 },
];

/** "≈ כוס וחצי", "≈ 2 כפות", or null when there's no good household measure (or the food is counted in units). */
export function byEye(f: Food, grams: number): string | null {
  if (f.unit && f.unit[1] <= 150) return null; // already shown as "ביצה × 2"
  const m = MEASURES.find((x) => (!x.cat || f.cat === x.cat) && x.re.test(f.name));
  if (!m) return null;
  const per = m.half ? 2 : 4;
  const q = Math.round((grams / m.g) * per) / per; // quarters (halves for whole pieces)
  if (q <= 0) return null;
  const whole = Math.floor(q);
  const frac = q - whole;
  const fracWord = frac === 0.25 ? 'רבע' : frac === 0.5 ? 'חצי' : frac === 0.75 ? 'שלושה רבעים' : '';
  let text: string;
  if (whole === 0) text = `${fracWord} ${m.one}`;
  else if (whole === 1) text = frac ? `${m.one} ו${fracWord}` : m.one;
  else if (whole === 2 && !frac) text = m.two.startsWith('2') ? m.two : `2 ${m.two}`;
  else text = `${whole}${frac ? ` ו${fracWord}` : ''} ${m.many}`;
  return `≈ ${text}`;
}

/** Foods weighed dry (oats, dry pasta…): say how they're eaten. */
export function dryNote(f: Food): string | null {
  if (!/יבש/.test(f.name)) return null;
  return /שיבולת שועל|קוואקר|דייסה/.test(f.name) ? 'משקל יבש – מבשלים עם מים או חלב' : 'משקל יבש, לפני בישול';
}
