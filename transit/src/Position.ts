import * as Location from 'expo-location';
import { NativeModules, Platform, PermissionsAndroid } from 'react-native';
import { begin, Step } from './PositionLog';

type Fix = Location.LocationObject;
type Phase = 'prompt' | 'permission' | 'provider' | 'current' | 'android' | 'stops';
type Failure =
  | 'permission'
  | 'checkFailed'
  | 'settings'
  | 'disabled'
  | 'timeout'
  | 'accuracy'
  | 'permissionsTimeout'
  | 'database'
  | 'old';
export const phaseText: Record<Phase, string> = {
  permission: 'בודק הרשאת מיקום…',
  prompt: 'ממתין לאישור מיקום במכשיר…',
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
export type Grant = 'fine' | 'coarse' | 'none' | 'unknown';
type OS = {
  permissionLevel?: () => Promise<Grant>;
  servicesEnabled?: () => Promise<boolean>;
  locate(id: string): Promise<Fix | null>;
  cancel(id: string): void;
};
const android: OS | undefined = NativeModules?.TransitPosition;
type Note = (step: Step) => void;
const silent = () => {};
const isGranted = (grant: Grant | RequestResult): grant is 'fine' | 'coarse' =>
  grant === 'fine' || grant === 'coarse';
const FINE = 'android.permission.ACCESS_FINE_LOCATION' as const;
const COARSE = 'android.permission.ACCESS_COARSE_LOCATION' as const;
const isAndroid = () => Platform?.OS === 'android';

// Read the OS grant for this package. The bridge has no dependency on the Expo permission callback.
export async function readGrant(): Promise<Grant> {
  if (isAndroid()) {
    if (android?.permissionLevel) {
      try {
        const level = await bounded(android.permissionLevel(), 900);
        if (level === 'fine' || level === 'coarse' || level === 'none') return level;
      } catch {}
    }
    try {
      const [fine, coarse] = await bounded(
        Promise.all([PermissionsAndroid.check(FINE), PermissionsAndroid.check(COARSE)]),
        1000,
      );
      if (fine) return 'fine';
      if (coarse) return 'coarse';
      if (fine === false && coarse === false) return 'none';
    } catch {}
    return 'unknown';
  }
  try {
    const p = await bounded(Location.getForegroundPermissionsAsync(), 1200);
    return p.granted ? (p.android?.accuracy === 'coarse' ? 'coarse' : 'fine') : 'none';
  } catch {
    return 'unknown';
  }
}
export async function readServices() {
  if (android?.servicesEnabled) {
    try {
      const enabled = await bounded(android.servicesEnabled(), 800);
      if (typeof enabled === 'boolean') return enabled;
    } catch {}
  }
  try {
    return await bounded(Location.hasServicesEnabledAsync(), 1600);
  } catch {
    return undefined;
  }
}

type RequestResult = 'fine' | 'coarse' | 'settings' | 'permission' | 'permissionsTimeout';
async function requestGrant(): Promise<RequestResult> {
  if (isAndroid()) {
    const response = await PermissionsAndroid.requestMultiple([COARSE, FINE]);
    if (response[FINE] === 'granted') return 'fine';
    if (response[COARSE] === 'granted') return 'coarse';
    return response[COARSE] === 'never_ask_again' ? 'settings' : 'permission';
  }
  const permission = await Location.requestForegroundPermissionsAsync();
  return permission.granted ? 'fine' : permission.canAskAgain ? 'permission' : 'settings';
}
// One dialog at a time. Recheck the actual OS state even if Android loses its result callback.
let prompt: Promise<RequestResult> | undefined;
function askOnce(): Promise<RequestResult> {
  if (!prompt)
    prompt = bounded(requestGrant(), 12000)
      .catch(() => 'permissionsTimeout' as const)
      .finally(() => {
        prompt = undefined;
      });
  return prompt;
}
async function awaitGrant(active: () => boolean, note: Note): Promise<RequestResult> {
  const request = askOnce();
  if (!isAndroid()) return request;
  return new Promise<RequestResult>((resolve) => {
    let done = false,
      checking = false;
    function finish(v: RequestResult) {
      if (done) return;
      done = true;
      clearInterval(timer);
      resolve(v);
    }
    async function poll() {
      if (done || checking) return;
      if (!active()) return finish('permissionsTimeout');
      checking = true;
      const value = await readGrant();
      checking = false;
      if (!done && active() && isGranted(value)) {
        note('recovered');
        finish(value);
      }
    }
    const timer = setInterval(poll, 500);
    request.then(async (result) => {
      if (done) return;
      if (!active() || isGranted(result)) return finish(result);
      const actual = await readGrant();
      if (done) return;
      if (active() && isGranted(actual)) {
        note('recovered');
        return finish(actual);
      }
      finish(result);
    });
  });
}
export async function ensurePermission(
  active: () => boolean = () => true,
  phase: (s: Phase) => void = silent,
  note: Note = silent,
) {
  phase('permission');
  const checked = await readGrant();
  if (!active()) throw new PositionError('timeout');
  if (isGranted(checked)) {
    note(checked);
    return;
  }
  if (checked === 'unknown' && isAndroid()) throw new PositionError('checkFailed');
  if (checked === 'none') note('none');
  phase('prompt');
  note('prompt');
  const grant = await awaitGrant(active, note);
  if (!active()) throw new PositionError('timeout');
  if (grant === 'fine' || grant === 'coarse') {
    note(grant);
    return;
  }
  throw new PositionError(
    grant === 'settings' ? 'settings' : grant === 'permission' ? 'permission' : 'permissionsTimeout',
  );
}
export async function locationAccess(
  active: () => boolean = () => true,
  phase: (s: Phase) => void = silent,
  note: Note = silent,
) {
  await ensurePermission(active, phase, note);
  if (!active()) throw new PositionError('timeout');
  phase('provider');
  const enabled = await readServices();
  if (!active()) throw new PositionError('timeout');
  if (enabled === false) throw new PositionError('disabled');
  note(enabled ? 'provider' : 'providerUnknown');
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
// Same one-shot balanced request as the alarm. Race cache and independent Android providers;
// stale or imprecise results can only seed a pin for explicit user confirmation.
export async function acquirePosition(
  active: () => boolean = () => true,
  phase: (s: Phase) => void = silent,
  note: Note = begin('origin'),
): Promise<Fix> {
  try {
    return await acquire(active, phase, note);
  } catch (e) {
    note(!active() ? 'cancelled' : e instanceof PositionError ? e.kind : 'timeout');
    throw e;
  }
}
async function acquire(active: () => boolean, phase: (s: Phase) => void, note: Note): Promise<Fix> {
  await locationAccess(active, phase, note);
  if (!active()) throw new PositionError('timeout');
  phase('current');
  note('current');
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
    const accept = (p: Fix | null, source: 'fresh' | 'cached' | 'nativeFix') => {
      if (done || !active()) return stop();
      if (!p || !usableFix(p, 600000, 2500)) return;
      if (usableFix(p, 30000, 150)) {
        note(source);
        return stop(p);
      }
      if (!candidate || p.timestamp > candidate.timestamp) candidate = p;
    };
    function fallback() {
      if (done || nativeStarted || !active() || !android) return;
      nativeStarted = true;
      phase('android');
      note('android');
      android.locate(token).then(
        (p) => {
          if (!p && !done) note('nativeError');
          accept(p, 'nativeFix');
        },
        () => {
          if (!done) note('nativeError');
        },
      );
    }
    const cancelled = setInterval(() => {
      if (!active()) stop();
    }, 200);
    const timer = setTimeout(() => stop(), 15000);
    const retry = setTimeout(fallback, 2500);
    Location.getCurrentPositionAsync({
      accuracy: Location.Accuracy.Balanced,
      mayShowUserSettingsDialog: false,
    }).then(
      (p) => accept(p, 'fresh'),
      () => {
        if (!done) note('currentError');
        fallback();
      },
    );
    Location.getLastKnownPositionAsync({ maxAge: 600000, requiredAccuracy: 2500 }).then(
      (p) => accept(p, 'cached'),
      () => {},
    );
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
    permissionsTimeout: 'לא התקבל אישור מהמערכת. אפשר לבדוק את מצב ההרשאה באבחון המיקום.',
    checkFailed: 'מערכת ההפעלה לא החזירה את מצב ההרשאה. נסו שוב או פתחו את אבחון המיקום.',
    database: 'המיקום התקבל, אך קריאת התחנות לא הסתיימה. נסו שוב.',
  }[kind];
}
