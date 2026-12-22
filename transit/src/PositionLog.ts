// In-memory only. Restrict data to enumerated events, labels and relative elapsed time.
// Never retain provider objects, positions, addresses, IDs or exception messages.
export const originNames = {
  origin: 'המיקום שלי',
  nearby: 'תחנות קרובות',
  trip: 'ליווי נסיעה',
  address: 'חיפוש כתובת במכשיר',
} as const;
export const steps = {
  checking: 'בדיקת הרשאה במכשיר',
  fine: 'יש הרשאה למיקום מדויק',
  coarse: 'יש הרשאה למיקום משוער',
  none: 'טרם ניתנה הרשאת מיקום',
  prompt: 'נשלחה בקשת הרשאה לאנדרואיד',
  permission: 'הגישה למיקום לא אושרה',
  settings: 'יש לאשר גישה בהגדרות האפליקציה',
  checkFailed: 'לא התקבלה תשובה לבדיקת ההרשאה',
  permissionsTimeout: 'לא התקבלה תשובה לבקשת ההרשאה',
  recovered: 'הרשאה זוהתה בבדיקה חוזרת',
  provider: 'שירותי המיקום פועלים',
  providerUnknown: 'מצב שירותי המיקום לא התקבל',
  disabled: 'שירותי המיקום כבויים',
  current: 'בקשת מיקום עדכני מהמכשיר',
  android: 'הופעל גם איתור ישיר של Android',
  currentError: 'שירות המיקום הראשי לא השיב בהצלחה',
  nativeError: 'האיתור הישיר לא החזיר מיקום',
  cached: 'התקבל מיקום שמור ועדכני',
  fresh: 'התקבל מיקום מהמכשיר',
  nativeFix: 'התקבל מיקום דרך Android',
  timeout: 'לא התקבל מיקום עדכני בזמן',
  old: 'התקבל רק מיקום ישן',
  accuracy: 'הדיוק אינו מספיק',
  stops: 'בדיקת תחנות סמוכות',
  noStops: 'אין תחנות מתאימות בטווח החיפוש',
  complete: 'נמצאו תחנות סמוכות',
  database: 'בדיקת התחנות לא הושלמה',
  cancelled: 'האיתור בוטל',
  geocoding: 'בקשת כתובת מהמכשיר',
  addressFound: 'התקבלה תוצאת כתובת',
  addressEmpty: 'לא נמצאה כתובת',
  addressError: 'שירות הכתובות לא השיב',
} as const;
export type Step = keyof typeof steps;
type Report = { origin: keyof typeof originNames; rows: { step: Step; ms: number }[] };
let latest: Report | undefined;
let serial = 0;
const listeners = new Set<() => void>();
export function listen(cb: () => void) {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}
export function snapshot() {
  return latest;
}
export function begin(origin: Report['origin']) {
  const id = ++serial,
    started = Date.now();
  let rows: Report['rows'] = [];
  const note = (step: Step) => {
    if (
      id !== serial ||
      !Object.prototype.hasOwnProperty.call(steps, step) ||
      rows[rows.length - 1]?.step === step
    )
      return;
    rows = [...rows.slice(-13), { step, ms: Math.max(0, Date.now() - started) }];
    latest = { origin, rows };
    listeners.forEach((cb) => cb());
  };
  note('checking');
  return note;
}
