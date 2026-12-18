import { DocFamily, DocMeta } from './storage';

/** Tags offered before the user creates their own. */
export const DEFAULT_TAGS = ['רכב', 'בריאות', 'ביטוח', 'בית', 'כספים', 'עבודה', 'לימודים', 'אחריות'];

/** All tags: the defaults plus every tag in use, most used first. */
export function allTags(meta: Record<string, DocMeta>): { tag: string; count: number }[] {
  const count = new Map<string, number>();
  DEFAULT_TAGS.forEach((t) => count.set(t, 0));
  Object.values(meta).forEach((m) => (m.tags ?? []).forEach((t) => count.set(t, (count.get(t) ?? 0) + 1)));
  return [...count.entries()].map(([tag, n]) => ({ tag, count: n })).sort((a, b) => b.count - a.count);
}

export interface PersonalSlot {
  key: string;
  label: string;
  icon: string;
  expires: boolean; // the document has an expiry date
  yearly?: boolean; // renewed every year
  card?: boolean; // a card: scanned front + back onto one page
  custom?: boolean; // 1.51.0: a document of my own the user added to the file
}

/** The "personal file": the documents most people need to have at hand. */
export const PERSONAL_SLOTS: PersonalSlot[] = [
  { key: 'id', label: 'תעודת זהות', icon: '🪪', expires: true, card: true },
  { key: 'idAppendix', label: 'ספח תעודת זהות', icon: '📄', expires: false },
  { key: 'license', label: 'רישיון נהיגה', icon: '🚗', expires: true, card: true },
  { key: 'passport', label: 'דרכון', icon: '🛂', expires: true },
  { key: 'carLicense', label: 'רישיון רכב', icon: '🚙', expires: true, yearly: true },
  { key: 'carInsurance', label: 'ביטוח רכב', icon: '🛡️', expires: true, yearly: true },
  { key: 'healthCard', label: 'כרטיס קופת חולים', icon: '🏥', expires: false, card: true },
  { key: 'homeInsurance', label: 'ביטוח דירה', icon: '🏠', expires: true, yearly: true },
];

// ---------- 1.51.0: family members + documents of my own ----------
// meta.personal = "<slot>" for me, "<personId>/<slot>" for a family member. Custom slots have keys "c…".
let family: DocFamily = { people: [], custom: [] };
/** DocsTab keeps this up to date, so slotOf() knows the people and the custom slots. */
export const setFamilyInfo = (f: DocFamily) => {
  family = f;
};
export const getFamilyInfo = () => family;
export const ME = 'me';
export const fullKey = (who: string, key: string) => (who === ME ? key : `${who}/${key}`);
export function splitKey(k: string): { who: string; key: string } {
  const i = k.indexOf('/');
  return i < 0 ? { who: ME, key: k } : { who: k.slice(0, i), key: k.slice(i + 1) };
}
/** The slots of one person: the standard ones + documents of their own. */
export const slotsFor = (who: string): PersonalSlot[] => [
  ...PERSONAL_SLOTS,
  ...family.custom
    .filter((c) => c.who === who)
    .map((c) => ({ key: c.key, label: c.label, icon: '📄', expires: c.expires, custom: true })),
];
export const personName = (who: string) => (who === ME ? 'אני' : family.people.find((p) => p.id === who)?.name ?? '?');

/** The slot of a meta.personal key (with the person's name in the label, when it isn't me). */
export const slotOf = (full?: string): PersonalSlot | undefined => {
  if (!full) return undefined;
  const { who, key } = splitKey(full);
  const base = slotsFor(who).find((s) => s.key === key);
  if (!base) return undefined;
  if (who !== ME && !family.people.some((p) => p.id === who)) return undefined;
  return who === ME ? base : { ...base, label: `${base.label} · ${personName(who)}` };
};

/** Add months to a date (31/1 + 1 month → 28/2). */
export function addMonths(ymd: string, months: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(y, m - 1 + months, d);
  if (dt.getDate() !== d) dt.setDate(0);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${dt.getFullYear()}-${p(dt.getMonth() + 1)}-${p(dt.getDate())}`;
}

/** The same day one year later (29/2 → 28/2). */
export function addYear(ymd: string): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(y + 1, m - 1, d);
  if (dt.getMonth() !== m - 1) dt.setDate(0);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${dt.getFullYear()}-${p(dt.getMonth() + 1)}-${p(dt.getDate())}`;
}

export type DateFilter = 'all' | 'week' | 'month' | 'year' | 'older';
export const DATE_FILTERS: [DateFilter, string][] = [
  ['all', 'כל התאריכים'],
  ['week', 'שבוע אחרון'],
  ['month', 'חודש אחרון'],
  ['year', 'שנה אחרונה'],
  ['older', 'ישן משנה'],
];

/** Does a file's modification time pass the date filter? (unknown dates pass only "all") */
export function passesDate(f: DateFilter, modified: number): boolean {
  if (f === 'all') return true;
  if (!modified) return false;
  const age = Date.now() - modified;
  const day = 86_400_000;
  if (f === 'week') return age <= 7 * day;
  if (f === 'month') return age <= 31 * day;
  if (f === 'year') return age <= 365 * day;
  return age > 365 * day;
}

/** 345.6 → "345.6 ₪" */
export const moneyText = (n: number) => `${n.toLocaleString('he-IL', { maximumFractionDigits: 2 })} ₪`;
