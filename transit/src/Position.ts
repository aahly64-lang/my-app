import * as Location from 'expo-location';
import { NativeModules } from 'react-native';

type Fix = Location.LocationObject;
type Phase = 'permission' | 'provider' | 'current' | 'android' | 'stops';
type Failure =
  | 'permission'
  | 'settings'
  | 'disabled'
  | 'timeout'
  | 'accuracy'
  | 'permissionsTimeout'
  | 'database'
  | 'old';
export const phaseText: Record<Phase, string> = {
  permission: 'בודק הרשאת מיקום…',
  provider: 'בודק שירותי מיקום…',
  current: 'מבקש מיקום מהמכשיר…',
  android: 'מחפש קליטת מיקום גם דרך Android…',
  stops: 'בודק תחנות קרובות…',
};
export class PositionError extends Error {
  constructor(
    public kind: Failure,
    public candidate?: Fix,
  ) {
    super(kind);
  }
}
export function bounded<T>(
  p: Promise<T>,
  ms: number,
  error: Error = new PositionError('timeout'),
): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(error), ms);
  });
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
}
export async function locationAccess(
  active: () => boolean = () => true,
  phase: (s: Phase) => void = () => {},
) {
  phase('permission');
  const permission = await bounded(
    Location.requestForegroundPermissionsAsync(),
    12000,
    new PositionError('permissionsTimeout'),
  );
  if (!active()) throw new PositionError('timeout');
  if (!permission.granted) throw new PositionError(permission.canAskAgain ? 'permission' : 'settings');
  phase('provider');
  // A stalled status check must not prevent the OS from providing a fix.
  const enabled = await bounded(Location.hasServicesEnabledAsync(), 1600).catch(() => undefined);
  if (enabled === false) throw new PositionError('disabled');
}
export function usableFix(p: Fix | null | undefined, maxAge = 90000, maxAccuracy = 200) {
  if (
    !p?.coords ||
    !Number.isFinite(p.timestamp) ||
    Date.now() - p.timestamp > maxAge ||
    p.timestamp > Date.now() + 10000
  )
    return false;
  const { latitude, longitude, accuracy } = p.coords;
  return (
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    Math.abs(latitude) < 89 &&
    Math.abs(longitude) <= 180 &&
    accuracy != null &&
    Number.isFinite(accuracy) &&
    accuracy > 0 &&
    accuracy <= maxAccuracy
  );
}
let serial = 0;
const android: { locate(id: string): Promise<Fix | null>; cancel(id: string): void } | undefined =
  NativeModules?.TransitPosition;

// Same one-shot balanced request as the alarm. Race cache and independent Android providers;
// stale or imprecise results can only seed a pin for explicit user confirmation.
export async function acquirePosition(
  active: () => boolean = () => true,
  phase: (s: Phase) => void = () => {},
): Promise<Fix> {
  await locationAccess(active, phase);
  if (!active()) throw new PositionError('timeout');
  phase('current');
  const token = String(++serial);
  return new Promise<Fix>((resolve, reject) => {
    let done = false,
      nativeStarted = false,
      candidate: Fix | undefined;
    const stop = (p?: Fix) => {
      if (done) return;
      done = true;
      clearInterval(cancelled);
      clearTimeout(timer);
      clearTimeout(retry);
      if (nativeStarted) android?.cancel(token);
      if (p) resolve(p);
      else if (candidate && usableFix(candidate, 600000, 2500))
        reject(new PositionError(Date.now() - candidate.timestamp > 30000 ? 'old' : 'accuracy', candidate));
      else reject(new PositionError('timeout'));
    };
    const accept = (p?: Fix | null) => {
      if (done || !active()) return stop();
      if (!p || !usableFix(p, 600000, 2500)) return;
      if (usableFix(p, 30000, 150)) return stop(p);
      if (!candidate || p.timestamp > candidate.timestamp) candidate = p;
    };
    function fallback() {
      if (done || nativeStarted || !active() || !android) return;
      nativeStarted = true;
      phase('android');
      android.locate(token).then(accept, () => {});
    }
    const cancelled = setInterval(() => {
      if (!active()) stop();
    }, 200);
    const timer = setTimeout(() => stop(), 15000);
    const retry = setTimeout(fallback, 2500);
    Location.getCurrentPositionAsync({
      accuracy: Location.Accuracy.Balanced,
      mayShowUserSettingsDialog: false,
    }).then(accept, fallback);
    Location.getLastKnownPositionAsync({ maxAge: 600000, requiredAccuracy: 2500 }).then(accept, () => {});
  });
}
export function positionMessage(e: unknown) {
  const kind = e instanceof PositionError ? e.kind : 'timeout';
  return {
    permission: 'אין הרשאת מיקום. אפשר לאפשר גישה בעת השימוש או לבחור נקודה במפה.',
    settings: 'אין הרשאת מיקום. פתחו את הרשאות האפליקציה ובחרו מיקום מדויק בעת השימוש.',
    disabled: 'שירותי המיקום כבויים. הפעילו מיקום בטלפון ונסו שוב.',
    timeout: 'לא התקבל מיקום עדכני. נסו שוב במקום פתוח או בחרו נקודה במפה.',
    accuracy: 'התקבל רק מיקום משוער. אפשר לדייק את הסיכה במפה או להפעיל מיקום מדויק.',
    old: 'התקבל רק מיקום ישן. ודאו את הנקודה במפה לפני הבחירה.',
    permissionsTimeout: 'בקשת הרשאת המיקום לא הושלמה. בדקו את ההרשאה ונסו שוב.',
    database: 'המיקום התקבל, אך קריאת התחנות לא הסתיימה. נסו שוב.',
  }[kind];
}
