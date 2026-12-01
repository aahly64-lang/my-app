// Spoken/written Hebrew duration → seconds, on the phone (no internet): "שעה ועשרים", "רבע שעה",
// "שעתיים וחצי", "עשרים וחמש דקות", "דקה וחצי", "90 שניות", "1:30:00". null = not understood.

const UNITS: Record<string, number> = {
  אחת: 1, אחד: 1, שתיים: 2, שתים: 2, שני: 2, שתי: 2, שניים: 2, שלוש: 3, שלושה: 3, שלושת: 3, ארבע: 4, ארבעה: 4, ארבעת: 4,
  חמש: 5, חמישה: 5, חמשת: 5, שש: 6, שישה: 6, ששת: 6, שבע: 7, שבעה: 7, שבעת: 7, שמונה: 8, שמונת: 8, תשע: 9, תשעה: 9, תשעת: 9,
  עשר: 10, עשרה: 10, עשרת: 10,
};
const TENS: Record<string, number> = { עשרים: 20, שלושים: 30, ארבעים: 40, חמישים: 50, שישים: 60, שבעים: 70, שמונים: 80, תשעים: 90, מאה: 100 };

const strip = (w: string) => (w.length > 1 && w[0] === 'ו' ? w.slice(1) : w).replace(/^-/, '');
const numOf = (w: string): number | undefined => {
  const x = strip(w);
  if (/^\d+(\.\d+)?$/.test(x)) return Number(x);
  return UNITS[x] ?? TENS[x];
};

export function parseDuration(text: string): number | null {
  const t = text.trim().replace(/[׳'"״]/g, '');
  // 1:30 / 1:30:00 / 25:00
  const clock = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(t);
  if (clock) {
    const [a, b, c] = [Number(clock[1]), Number(clock[2]), clock[3] ? Number(clock[3]) : undefined];
    return c !== undefined ? a * 3600 + b * 60 + c : a * 60 + b;
  }
  const raw = t.replace(/[,.!?]/g, ' ').split(/\s+/).filter(Boolean);
  // glue numbers: "עשרים וחמש" → 25, "חמש עשרה" → 15
  const tok: (string | number)[] = [];
  for (let i = 0; i < raw.length; i++) {
    const n = numOf(raw[i]);
    if (n === undefined) {
      tok.push(strip(raw[i]));
      continue;
    }
    let v = n;
    const next = raw[i + 1];
    if (TENS[strip(raw[i])] && next && next.startsWith('ו') && UNITS[strip(next)] && UNITS[strip(next)] < 10) {
      v += UNITS[strip(next)];
      i++;
    } else if (n < 10 && next && (next === 'עשר' || next === 'עשרה')) {
      v += 10;
      i++;
    }
    tok.push(v);
  }
  let total = 0;
  let found = false;
  let pending: number | undefined;
  let last: 'h' | 'm' | 's' | null = null;
  const add = (unit: 'h' | 'm' | 's', n: number) => {
    total += n * (unit === 'h' ? 3600 : unit === 'm' ? 60 : 1);
    last = unit;
    found = true;
    pending = undefined;
  };
  for (let i = 0; i < tok.length; i++) {
    const w = tok[i];
    if (typeof w === 'number') {
      if (pending !== undefined) add('m', pending); // "10 15" – unlikely; count the first as minutes
      pending = w;
      continue;
    }
    if (w === 'שעה' || w === 'שעות') add('h', pending ?? 1);
    else if (w === 'שעתיים') add('h', 2);
    else if (w === 'דקה' || w === 'דקות' || w === 'דק') add('m', pending ?? 1);
    else if (w === 'דקותיים') add('m', 2);
    else if (w === 'שנייה' || w === 'שניה' || w === 'שניות') add('s', pending ?? 1);
    else if (w === 'חצי' || w === 'רבע' || w === 'רבעי') {
      const frac = w === 'חצי' ? 0.5 : 0.25 * (w === 'רבעי' ? pending ?? 3 : 1);
      const nx = tok[i + 1];
      if (nx === 'שעה') {
        add('m', frac * 60);
        i++;
      } else if (nx === 'דקה') {
        add('s', frac * 60);
        i++;
      } else if (last === 'h') add('m', frac * 60);
      else if (last === 'm') add('s', frac * 60);
      else if (last === null) {
        add('m', frac * 60); // "חצי" alone – half an hour
      }
    }
  }
  if (pending !== undefined) {
    // a bare number: after hours = minutes ("שעה ועשרים"), after minutes = seconds, alone = minutes
    add(last === 'h' ? 'm' : last === 'm' ? 's' : 'm', pending);
  }
  return found && total > 0 ? Math.round(total) : null;
}
