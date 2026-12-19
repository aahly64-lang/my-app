import * as Location from 'expo-location';

export class PositionError extends Error {
  constructor(public kind: 'permission' | 'settings' | 'disabled' | 'timeout' | 'accuracy') {
    super(kind);
  }
}
export async function locationAccess() {
  const permission = await Location.requestForegroundPermissionsAsync();
  if (!permission.granted) throw new PositionError(permission.canAskAgain ? 'permission' : 'settings');
  if (!(await Location.hasServicesEnabledAsync())) throw new PositionError('disabled');
}
export function usableFix(p: Location.LocationObject | null | undefined, maxAge = 90000, maxAccuracy = 200) {
  if (!p || !Number.isFinite(p.timestamp) || Date.now() - p.timestamp > maxAge || p.timestamp > Date.now() + 10000)
    return false;
  const { latitude, longitude, accuracy } = p.coords;
  return Number.isFinite(latitude) && Number.isFinite(longitude) &&
    Math.abs(latitude) < 89 && Math.abs(longitude) <= 180 &&
    accuracy != null && Number.isFinite(accuracy) && accuracy > 0 && accuracy <= maxAccuracy;
}
// Start with a recent, sufficiently accurate fix; otherwise watch for a fresh fix.
// Balanced first to support indoor/network positioning, then high accuracy. Always remove listeners.
export async function acquirePosition(active: () => boolean = () => true): Promise<Location.LocationObject> {
  await locationAccess();
  if (!active()) throw new PositionError('timeout');
  const last = await Location.getLastKnownPositionAsync({ maxAge: 30000, requiredAccuracy: 80 }).catch(() => null);
  if (usableFix(last, 30000, 80)) return last!;
  if (!active()) throw new PositionError('timeout');
  return new Promise((resolve, reject) => {
    let done = false, coarse = false;
    const watches: Location.LocationSubscription[] = [];
    let timer: ReturnType<typeof setTimeout>, escalation: ReturnType<typeof setTimeout>, cancel: ReturnType<typeof setInterval>;
    function finish(p?: Location.LocationObject, err?: Error) {
      if (done) return;
      done = true;
      clearTimeout(timer); clearTimeout(escalation); clearInterval(cancel);
      watches.forEach(w => w.remove());
      if (p) resolve(p); else reject(err || new PositionError('timeout'));
    }
    function watch(accuracy: Location.Accuracy) {
      Location.watchPositionAsync({ accuracy, mayShowUserSettingsDialog: true, timeInterval: 1000, distanceInterval: 0 }, p => {
        if (!active()) return finish();
        if (usableFix(p, 30000, 150)) finish(p);
        else if (usableFix(p, 30000, 5000)) coarse = true;
      }, () => {}).then(w => { if (done) w.remove(); else watches.push(w); }).catch(() => {});
    }
    timer = setTimeout(() => finish(undefined, new PositionError(coarse ? 'accuracy' : 'timeout')), 35000);
    escalation = setTimeout(() => watch(Location.Accuracy.High), 8000);
    cancel = setInterval(() => { if (!active()) finish(); }, 350);
    watch(Location.Accuracy.Balanced);
  });
}
export function positionMessage(e: unknown) {
  const kind = e instanceof PositionError ? e.kind : 'timeout';
  return {
    permission: 'אין הרשאת מיקום. אפשר לאפשר גישה בעת השימוש או להזין תחנה ידנית.',
    settings: 'אין הרשאת מיקום. פתחו את הרשאות האפליקציה ובחרו מיקום מדויק בעת השימוש.',
    disabled: 'שירותי המיקום כבויים. הפעילו מיקום בטלפון ונסו שוב, או בחרו תחנה ידנית.',
    timeout: 'לא התקבל מיקום עדכני. נסו במקום פתוח או בדקו ששירותי המיקום פעילים.',
    accuracy: 'המיקום שהתקבל אינו מדויק מספיק. הפעילו מיקום מדויק ונסו שוב.',
  }[kind];
}
