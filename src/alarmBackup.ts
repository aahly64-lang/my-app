import { Alert } from 'react-native';
import { GeoAlarm } from '../modules/geo-alarm';
import { AlarmClock } from './storage';

/**
 * 🛡️ 1.62.0: a backup of an important alarm in the phone's own clock app (HONOR's Clock), a few minutes
 * after the app's alarm. Android lets an app ADD an alarm there but not delete or change one, so when the
 * alarm changes / is switched off / deleted, the user is asked to delete the old backup by hand.
 */
export const BACKUP_AFTER_MIN = 3;

const pad = (n: number) => String(n).padStart(2, '0');

/** The backup's time (3 minutes later; past midnight = the next day) and its days. */
export function backupSpec(a: AlarmClock): { hour: number; minute: number; days: number[]; label: string } {
  let total = a.hour * 60 + a.minute + BACKUP_AFTER_MIN;
  const nextDay = total >= 24 * 60;
  total %= 24 * 60;
  const hour = Math.floor(total / 60);
  const minute = total % 60;
  const days = nextDay ? a.days.map((d) => (d + 1) % 7) : a.days;
  const label = `🛡️ גיבוי – ${a.label || 'שעון מעורר'} ${pad(a.hour)}:${pad(a.minute)}`;
  return { hour, minute, days: [...days].sort(), label };
}

const sigOf = (a: AlarmClock) => {
  const s = backupSpec(a);
  return `${pad(s.hour)}:${pad(s.minute)}|${s.days.join(',')}|${s.label}`;
};

/** Days the app's alarm skips but the phone's clock can't know about. */
export function backupCaveats(a: AlarmClock): string[] {
  const out: string[] = [];
  // 1.63.0: on such days the app asks the phone's clock (at 23:00 the evening before) to skip the backup,
  // and if it can't – a notification with a button to the phone's clock
  if (a.days.length && (a.everyOtherWeek || a.skipHolidays || a.offDays?.length)) {
    out.push('בימים שהשעון לא מצלצל (חג, יום שסימנת' + (a.everyOtherWeek ? ', השבוע בלי צלצול' : '') + ') האפליקציה תנסה לבטל את הגיבוי בערב שלפני. אם לא תצליח – תקבל התראה עם כפתור לשעון של הטלפון');
  }
  if (!a.days.length && a.date) {
    const at = new Date(`${a.date}T${pad(a.hour)}:${pad(a.minute)}:00`).getTime();
    if (at - Date.now() > 24 * 3600_000) out.push('בשעון חד-פעמי רחוק הגיבוי ייקבע ביום שלפני, כשתפתח את האפליקציה');
  }
  return out;
}

function askDeleteOld(label: string, why: string) {
  Alert.alert(
    '🛡️ למחוק את הגיבוי הישן',
    `${why}\n\nאנדרואיד לא מאפשר לאפליקציה למחוק שעון מהשעון של הטלפון. פתח את השעון של הטלפון ומחק (או כבה) את:\n"${label}"`,
    [
      { text: 'אחר כך', style: 'cancel' },
      { text: 'פתח את השעון', onPress: () => GeoAlarm.showSystemAlarms() },
    ]
  );
}

/**
 * Brings the phone-clock backup in line with the alarm. [prev] = the alarm before the change (undefined =
 * new), [next] = after (null = deleted). Returns [next] with the backup fields updated.
 */
export function syncBackup(prev: AlarmClock | undefined, next: AlarmClock, quiet?: boolean): AlarmClock;
export function syncBackup(prev: AlarmClock | undefined, next: null, quiet?: boolean): null;
export function syncBackup(prev: AlarmClock | undefined, next: AlarmClock | null, quiet = false): AlarmClock | null {
  const oldSig = prev?.backupSig ?? '';
  const oldLabel = prev?.backupLabel ?? '';
  let want = '';
  if (next && next.enabled && next.backup && !next.nap) {
    const far = !next.days.length && next.date && new Date(`${next.date}T${pad(next.hour)}:${pad(next.minute)}:00`).getTime() - Date.now() > 24 * 3600_000;
    if (!far) want = sigOf(next);
  }
  let out = next;
  if (want && want !== oldSig && next) {
    const spec = backupSpec(next);
    const err = GeoAlarm.setSystemClockBackup(spec);
    if (err) {
      if (!quiet) Alert.alert(
        '🛡️ הגיבוי לא נקבע',
        err === 'no-clock'
          ? 'לא מצאתי בטלפון אפליקציית שעון שמקבלת שעונים מאפליקציות אחרות.'
          : 'השעון של הטלפון לא קיבל את הגיבוי. השעון של האפליקציה עדיין פעיל.'
      );
      out = { ...next, backupSig: undefined, backupLabel: undefined };
    } else {
      out = { ...next, backupSig: want, backupLabel: spec.label };
    }
  } else if (!want && next) {
    out = { ...next, backupSig: undefined, backupLabel: undefined };
  }
  if (oldSig && oldSig !== want && oldLabel) {
    const why = !next
      ? 'השעון נמחק.'
      : !next.enabled
        ? 'השעון כבוי – הגיבוי בשעון של הטלפון עדיין יצלצל.'
        : !next.backup
          ? 'כיבית את הגיבוי.'
          : 'השעון השתנה, ונקבע גיבוי חדש.';
    // after the "השעון נקבע" alert of the caller
    setTimeout(() => askDeleteOld(oldLabel, why), 400);
  }
  return out;
}

/** On app open: one-time alarms whose backup waited for the last 24 hours get it now (quietly). */
export function pendingBackups(alarms: AlarmClock[]): AlarmClock[] | null {
  let changed = false;
  const next = alarms.map((a) => {
    if (!a.backup || !a.enabled || a.nap || a.backupSig) return a;
    const b = syncBackup(a, a, true);
    if (b.backupSig) changed = true;
    return b;
  });
  return changed ? next : null;
}
