import React, { useEffect, useState, useMemo, useRef } from 'react';
import { ActivityIndicator, View, Text, ScrollView, Pressable, Linking, NativeModules, Share } from 'react-native';
import * as Location from 'expo-location';
import * as FileSystem from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import * as Notifications from 'expo-notifications';
import Feather from '@expo/vector-icons/Feather';
import { TransitMap } from './TransitMap';
import { routeSegment, walkSegments, Segment } from './Geometry';
import { LocationDiagnostics } from './LocationDiagnostics';
import { begin } from './PositionLog';
import { acquirePosition, ensurePermission, readGrant, usableFix, positionMessage } from './Position';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useTheme, useThemedStyles } from '../../src/theme';
import { styles } from './styles';
import { Button } from './Places';
import * as q from './queries';
import { connections, delayText, failureText, followTrip, rideRoutes, stopsText, watchPlan, type LegLive, type WatchOptions } from './Live';
import { useLive } from './useLive';
import { bounded } from './Position';
import { TripSheet } from './TripSheet';
import { onMyWay } from './TripText';
import { PlanB, ShadeRow, type Tips } from './Insights';
import { backupText, waysOn } from './Plans';

const channel = 'travel-schedule';
const prefix = 'board-travel-';
type Trip = q.PlannedTrip;
type Follower = {
  watch(plan: string): Promise<void>;
  watching(): Promise<string>;
  prepare(plan: string, start: number): Promise<void>;
  state(): Promise<string>;
  unwatch(): Promise<void>;
};
const follower = () => {
  const native = NativeModules?.LiveBuses as Partial<Follower> | undefined;
  return native?.watch ? (native as Follower) : undefined;
};
// The follower keeps a notification on the screen, so it starts only close to the trip.
const followAhead = 2 * 3600;
/** Ways on after each missed change that the follower takes along. */
const waysAhead = 4;
const wakeStops = 'transit.wakeStops.v1';
type Followed = WatchOptions & { key: string };
/** The trip that is followed now, or whose alarm is already set for later. */
async function followed(): Promise<Followed | undefined> {
  const text = await follower()?.state?.();
  if (!text) return;
  const [remind, wake, ...key] = text.split(',');
  return { remind: remind === '1', wake: Number(wake) || 0, key: key.join(',') };
}
async function pending() {
  return (await Notifications.getAllScheduledNotificationsAsync()).filter((n) =>
    n.identifier.startsWith(prefix),
  );
}
async function remove(ids: string[]) {
  await Promise.all(ids.map((id) => Notifications.cancelScheduledNotificationAsync(id)));
}
type Ends = { from: q.Stop; to: q.Stop };
/** The follower cannot search, so it gets the way on after each missed change in advance. */
async function followPlan(trip: Trip, tips: Tips, { from, to }: Ends, options: WatchOptions) {
  const ways = await bounded(
    Promise.all(
      trip.legs.slice(1).map((_, i) => waysOn(tips.db, tips.meta, trip, i, from, to, tips.choices, {}, waysAhead)),
    ),
    15000,
  ).catch(() => []);
  return watchPlan(
    tips.db,
    trip,
    ways.map((list) => list.map((b) => ({ trip: b.trip, leave: b.leave, text: backupText(b, trip.leave) }))),
    options,
  );
}
/** Reminders that were on for a trip continue with the trip that replaced it. */
async function moveReminders(old: Trip, next: Trip, tips: Tips, ends: Ends) {
  const native = follower();
  const planned = (await pending()).map((n) => n.identifier).filter((id) => id.startsWith(prefix + old.key + '-'));
  const now = await followed();
  const on = now?.key === old.key;
  if (native && (on || planned.length)) {
    await native.watch(
      await followPlan(next, tips, ends, {
        remind: (on && now.remind) || !!planned.length,
        wake: on ? now.wake : 0,
      }),
    );
    await remove(planned);
  }
}
let editing = false;
const stopsBefore = (n: number) => (n === 1 ? 'תחנה אחת' : n === 2 ? 'שתי תחנות' : 'שלוש תחנות');
export function Alerts({ trip, tips, ends }: { trip?: Trip; tips?: Tips; ends?: Ends }) {
  const s = useThemedStyles(styles);
  const [message, show] = useState(''),
    [busy, wait] = useState(false),
    [count, set] = useState(0),
    [following, follow] = useState<Followed>(),
    [stops, choose] = useState(2);
  useEffect(() => {
    if (!trip)
      pending()
        .then((list) => set(list.length))
        .catch(() => {});
    followed().then(follow, () => {});
    AsyncStorage.getItem(wakeStops).then(
      (v) => {
        if (v === '1' || v === '3') choose(Number(v));
      },
      () => {},
    );
  }, [trip]);
  const mine = !trip || following?.key === trip.key ? following : undefined;
  const active = trip ? !!mine?.remind : !!mine;
  const wake = mine?.wake ?? 0;
  /** The alarm before getting off, by the phone's own position. Zero turns it off. */
  async function setWake(count: number) {
    const native = follower();
    if (editing || !trip || !tips || !ends) return;
    if (!native?.prepare) {
      show('ההתראה הזו זמינה רק באפליקציה המלאה.');
      return;
    }
    editing = true;
    wait(true);
    show('');
    try {
      const remind = active;
      if (!count && !remind) {
        await native.unwatch();
        follow(undefined);
        show('ההתראה לפני הירידה בוטלה');
        return;
      }
      const now = q.now();
      if (count && trip.reach <= now) {
        show('הנסיעה הזו כבר הסתיימה.');
        return;
      }
      const near = trip.leave - now <= followAhead;
      let located = true;
      if (count) {
        if (!(await Notifications.requestPermissionsAsync()).granted) {
          show('יש לאפשר התראות בהגדרות המכשיר.');
          return;
        }
        await ensurePermission().catch(() => {});
        located = (await readGrant()) === 'fine';
        // Later on the phone starts by itself, and then only the permission "always" gives a position.
        if (located && !near)
          located = await Location.getBackgroundPermissionsAsync().then((p) => p.granted, () => false);
      }
      const plan = await followPlan(trip, tips, ends, { remind, wake: count });
      if (near) await native.watch(plan);
      else await native.prepare(plan, trip.leave - 600);
      follow({ key: trip.key, remind, wake: count });
      if (count) choose(count);
      if (count) AsyncStorage.setItem(wakeStops, String(count)).catch(() => {});
      show(
        !count
          ? 'ההתראה לפני הירידה בוטלה'
          : 'אעיר אותך ' +
              stopsBefore(count) +
              ' לפני כל ירידה, בצליל ורטט עד שתלחץ "עצור".' +
              (located
                ? ''
                : near
                  ? ' בלי הרשאת מיקום מדויק, לפי מיקום האוטובוס או הלוח.'
                  : ' הרשאת המיקום אינה "תמיד", ולכן זה יהיה לפי מיקום האוטובוס או הלוח.') +
              (near ? '' : ' המעקב יתחיל לבד 10 דקות לפני היציאה.'),
      );
    } catch {
      show('ההתראה לא הופעלה. נסו שוב.');
    } finally {
      wait(false);
      editing = false;
    }
  }
  async function schedule() {
    if (editing) return;
    editing = true;
    wait(true);
    show('');
    const added: string[] = [];
    try {
      if (active) {
        if (trip && tips && ends && wake) {
          await follower()?.watch(await followPlan(trip, tips, ends, { remind: false, wake }));
          follow({ key: trip.key, remind: false, wake });
        } else {
          await follower()?.unwatch();
          follow(undefined);
        }
        if (trip) {
          show('התזכורות הופסקו');
          return;
        }
      }
      if (!trip) {
        await remove((await pending()).map((n) => n.identifier));
        set(0);
        show('התזכורות בוטלו');
        return;
      }
      const times = q.alertTimes(trip, q.now());
      const now = q.now();
      const native = follower();
      const live = !!native && !!tips && !!ends && trip.leave - now <= followAhead && trip.reach > now;
      if (!times.length && !live) {
        show('כל מועדי התזכורות לנסיעה כבר עברו.');
        return;
      }
      await Notifications.setNotificationChannelAsync(channel, {
        name: 'תזכורות נסיעה',
        importance: Notifications.AndroidImportance.HIGH,
      });
      if (!(await Notifications.requestPermissionsAsync()).granted) {
        show('יש לאפשר התראות בהגדרות המכשיר.');
        return;
      }
      if (live) {
        try {
          await native.watch(await followPlan(trip, tips, ends, { remind: true, wake }));
          // The follower replaces reminders that were set earlier for the same trip by the timetable.
          await remove(
            (await pending()).map((n) => n.identifier).filter((id) => id.startsWith(prefix + trip.key + '-')),
          );
          follow({ key: trip.key, remind: true, wake });
          show('התזכורות פועלות לפי זמן אמת, גם כשהאפליקציה סגורה. ההתראה הקבועה תיעלם בסוף הנסיעה.');
          return;
        } catch {
          if (!times.length) throw Error('No reminders');
        }
      }
      const existing = await pending();
      const key = prefix + trip.key + '-';
      for (const t of times) {
        const identifier = key + t.at;
        if (existing.some((x) => x.identifier === identifier)) continue;
        const id = await Notifications.scheduleNotificationAsync({
          identifier,
          content: { title: t.title, body: t.body, sound: 'default' },
          trigger: {
            type: Notifications.SchedulableTriggerInputTypes.DATE,
            date: new Date(t.at * 1000),
            channelId: channel,
          },
        });
        added.push(id);
      }
      show(
        'תזכורות לפי הלוח · ' +
          times.map((t) => q.clock(t.at, trip.depart)).join(' · ') +
          '. לביטול פתחו את עריכת החיפוש.',
      );
    } catch {
      await remove(added).catch(() => {});
      show('עדכון התזכורות נכשל. בדקו את רשימת התזכורות בעריכת החיפוש.');
    } finally {
      wait(false);
      editing = false;
    }
  }
  if (!trip && !count && !message) return null;
  return (
    <View style={s.section}>
      {(!!trip || !!count || active) && (
        <View style={s.wrap}>
          <Button
            icon={trip && !active ? 'bell' : 'bell-off'}
            disabled={busy}
            action={schedule}
            label={
              trip
                ? active
                  ? 'הפסקת התזכורות'
                  : 'תזכורות יציאה וירידה'
                : 'ביטול כל תזכורות הנסיעה · ' + (count + (active ? 1 : 0))
            }
          />
        </View>
      )}
      {!!trip && !!tips && (
        <View style={s.wrap}>
          <Button
            icon={wake ? 'bell-off' : 'volume-2'}
            disabled={busy}
            on={!!wake}
            action={() => setWake(wake ? 0 : stops)}
            label={wake ? 'ביטול ההתראה לפני הירידה' : '🔔 העיר אותי לפני הירידה'}
          />
          {[1, 2, 3].map((n) => (
            <Button
              key={n}
              disabled={busy}
              on={(wake || stops) === n}
              action={() => (wake ? setWake(n) : choose(n))}
              label={stopsBefore(n)}
            />
          ))}
        </View>
      )}
      {trip && (
        <Text style={s.small}>
          10 דקות לפני יציאה, ביציאה, לקראת ירידה, ואם כנראה לא תספיק להחלפה.
          בנסיעה שיוצאת בשעתיים הקרובות לפי זמן אמת, אחרת לפי הלוח.
          ההתראות עשויות להתעכב.
        </Text>
      )}
      {!!message && (
        <Text accessibilityLiveRegion="polite" style={s.detail}>
          {message}
        </Text>
      )}
    </View>
  );
}
export function TripTools({
  tips,
  ends,
  trip,
  start,
  back,
  children,
}: {
  children?: React.ReactNode;
  tips: Tips;
  ends: Ends;
  trip: Trip;
  start: () => void;
  back: () => void;
}) {
  const s = useThemedStyles(styles);
  const [problem, fail] = useState(false),
    [sending, wait] = useState(false);
  async function calendar() {
    if (sending) return;
    wait(true);
    fail(false);
    try {
      if (!FileSystem.cacheDirectory || !(await Sharing.isAvailableAsync())) throw Error('No share target');
      const uri = FileSystem.cacheDirectory + 'transit-' + Date.now() + '.ics';
      await FileSystem.writeAsStringAsync(uri, q.calendarEntry(trip, q.now()));
      await Sharing.shareAsync(uri, { mimeType: 'text/calendar', dialogTitle: 'ייצוא נסיעה ליומן' });
    } catch {
      fail(true);
    } finally {
      wait(false);
    }
  }
  return (
    <View style={[s.section, { marginTop: 12, paddingBottom: 14 }]}>
      <View style={s.wrap}>
        <Button label="מפה וליווי נסיעה" icon="map" action={start} on />
        <Button label="תכנון חזרה" icon="corner-up-left" action={back} />
        <Button icon="calendar" disabled={sending} label="ייצוא ליומן" action={calendar} />
      </View>
      {problem && <Text style={s.warning}>לא ניתן לשתף את קובץ היומן.</Text>}
      <TripSheet db={tips.db} trip={trip} from={ends.from} to={ends.to} />
      {children}
      <Alerts trip={trip} tips={tips} ends={ends} />
    </View>
  );
}
const agoText = (seconds: number) =>
  seconds < 60 ? 'לפני פחות מדקה' : seconds < 120 ? 'לפני דקה' : 'לפני ' + Math.floor(seconds / 60) + ' דק׳';
type Stops = ReturnType<typeof q.mappedLeg>;
export function Companion({
  db,
  tips,
  first = 0,
  trip,
  from,
  to,
  close,
  replace,
  reroute,
}: {
  db: q.Reader;
  tips?: Tips;
  first?: number;
  trip: Trip;
  from: q.Stop;
  to: q.Stop;
  close: () => void;
  replace: (trip: Trip, step: number) => void;
  reroute: (point: q.Stop) => void;
}) {
  const s = useThemedStyles(styles),
    c = useTheme();
  const [stops, set] = useState<Stops[]>(),
    [step, select] = useState(first),
    [all, full] = useState(true);
  const [geometry, draw] = useState<Segment[]>();
  const [walking, setWalking] = useState<Segment[][]>();
  const [gps, track] = useState(!!from.current && !from.address),
    [fix, mark] = useState<{ point: q.Stop; timestamp: number }>(),
    [warning, show] = useState(''),
    [time, tick] = useState(q.now);
  const [err, fail] = useState(false);
  useEffect(() => {
    let active = true;
    set(undefined);
    draw(undefined);
    setWalking(undefined);
    fail(false);
    const edges = trip.legs.map((l, i) => [trip.legs[i - 1]?.alight ?? from, l.board] as const);
    edges.push([trip.legs[trip.legs.length - 1].alight, to]);
    Promise.all(edges.map(([a, b]) => walkSegments(db, a, b))).then((rows) => {
      if (active) setWalking(rows);
    });
    Promise.all(
      trip.legs.map(async (leg) => {
        const calls = await q.calls(db, leg.ride.pattern);
        const points = q.mappedLeg(calls, leg);
        return { points, segment: await routeSegment(db, leg, points, calls) };
      }),
    ).then(
      (rows) => {
        if (active) {
          set(rows.map((r) => r.points));
          draw(rows.map((r) => r.segment));
          fail(rows.some((r) => r.points.length < 2));
        }
      },
      () => {
        if (active) fail(true);
      },
    );
    const id = setInterval(() => tick(q.now()), 10000);
    return () => {
      active = false;
      clearInterval(id);
    };
  }, [db, trip, from, to]);
  useEffect(() => {
    if (!gps) {
      mark(undefined);
      return;
    }
    let active = true,
      sub: Location.LocationSubscription | undefined;
    let lastUpdate = 0;
    let fetching = false;
    function record(p: Location.LocationObject) {
      if (!active || !usableFix(p, 90000, 200) || p.timestamp < lastUpdate) return;
      lastUpdate = p.timestamp;
      mark({
        point: q.locationPoint(p.coords.latitude, p.coords.longitude, p.coords.accuracy),
        timestamp: p.timestamp,
      });
      tick(q.now());
    }
    async function refresh() {
      if (fetching || !active) return;
      fetching = true;
      try {
        const p = await acquirePosition(() => active, undefined, begin('trip'));
        if (!active) return;
        record(p);
        if (!sub) {
          // Keep the first one-shot fix available even if Play Services never starts a watch.
          Location.watchPositionAsync(
            {
              accuracy: Location.Accuracy.Balanced,
              timeInterval: 4000,
              distanceInterval: 5,
              mayShowUserSettingsDialog: false,
            },
            record,
            () => {},
          ).then(
            (w) => {
              if (!active || sub) w.remove();
              else sub = w;
            },
            () => {},
          );
        }
      } catch (e) {
        if (active && (!lastUpdate || Date.now() - lastUpdate > 60000)) {
          show(positionMessage(e));
          track(false);
        }
      } finally {
        fetching = false;
      }
    }
    refresh();
    const timer = setInterval(() => {
      if (lastUpdate && Date.now() - lastUpdate > 40000) refresh();
    }, 10000);
    return () => {
      active = false;
      clearInterval(timer);
      sub?.remove();
    };
  }, [gps]);
  const near2h = trip.leave - time <= followAhead && trip.reach > time - 3600;
  const [routes, setRoutes] = useState<string[]>([]);
  useEffect(() => {
    let active = true;
    rideRoutes(db, trip.legs.map((l) => l.ride)).then(
      (r) => {
        if (active) setRoutes(r);
      },
      () => {},
    );
    return () => {
      active = false;
    };
  }, [db, trip]);
  const { board, error: liveError } = useLive(routes, near2h);
  const [live, setLive] = useState<LegLive[]>([]);
  useEffect(() => {
    if (!board) {
      setLive([]);
      return;
    }
    let active = true;
    followTrip(db, board, trip, q.now()).then(
      (r) => {
        if (active) setLive(r);
      },
      () => {},
    );
    return () => {
      active = false;
    };
  }, [db, trip, board]);
  const point = gps && fix && time * 1000 - fix.timestamp < 90000 ? fix.point : undefined;
  const leg = trip.legs[step],
    points = stops?.[step] ?? [];
  const lines = useMemo(() => {
    if (!geometry || !walking) return [];
    if (!all) return [geometry[step]];
    const route: Segment[] = [];
    trip.legs.forEach((leg, i) => route.push(...walking[i], geometry[i]));
    route.push(...walking[trip.legs.length]);
    return route;
  }, [all, trip, geometry, walking, step]);
  const pins = useMemo(() => {
    const selected = all ? trip.legs : [trip.legs[step]];
    const result = selected.flatMap((l) => [l.board, l.alight]);
    if (all && from.id !== result[0].id) result.unshift(from);
    if (all && to.id !== result[result.length - 1].id) result.push(to);
    return result;
  }, [all, trip, step, from, to]);
  const prev = trip.legs[step - 1]?.alight ?? from;
  const final = step === trip.legs.length - 1;
  const distance = point ? q.metersBetween(point, leg.alight) : undefined;
  const on = live[step]?.board,
    off = live[step]?.alight;
  const bus = (off ?? on)?.bus;
  const arrive = off?.eta ?? leg.arrive;
  const minutes = Math.ceil((arrive - time) / 60);
  const change = final ? undefined : connections(trip, live)[step];
  const buses = useMemo(
    () =>
      live.flatMap((l, i) => {
        const seen = (l.alight ?? l.board)?.bus;
        // A bus that already dropped its passengers is of no interest.
        if (!seen || l.alight?.gone || (!all && i !== step)) return [];
        return [{ lat: seen.lat, lon: seen.lon, line: trip.legs[i].ride.line }];
      }),
    [live, all, step, trip],
  );
  const nextOn = live[step + 1]?.board;
  async function take(next: Trip) {
    try {
      if (tips) await moveReminders(trip, next, tips, { from, to });
    } catch {
      // The new trip matters more. The old reminders can still be stopped from the search form.
    }
    replace(next, step);
  }
  // The last delay that is known moves the arrival. A missed change is told by the warnings below.
  const reached = live
    .slice()
    .reverse()
    .find((l) => l.alight || (l.board && !l.board.gone));
  const delay = reached?.alight
    ? reached.alight.eta - reached.alight.scheduled
    : reached?.board
      ? reached.board.eta - reached.board.scheduled
      : 0;
  const tell = () =>
    Share.share({ message: onMyWay(trip, to, Math.max(time, trip.reach + delay), !!reached) }).catch(() =>
      show('לא ניתן לשתף.'),
    );
  const near = distance != null && distance <= 400 && (point?.accuracy ?? Infinity) < 100;
  const walk = (a: q.Platform, b: q.Platform) =>
    Linking.openURL(q.walkingUrl(a, b)).catch(() => show('לא ניתן לפתוח מפות.'));
  return (
    <ScrollView style={s.page} contentContainerStyle={s.content}>
      <View style={s.between}>
        <Text style={s.heading}>ליווי נסיעה</Text>
        <Button label="חזרה למסלולים" icon="arrow-right" action={close} />
      </View>
      <View style={s.card}>
        <Text style={s.title}>
          {from.name} ← {to.name}
        </Text>
        <Text style={s.small}>{q.localDay(trip.leave).split('-').reverse().join('/')}</Text>
        {near2h && !!routes.length && (
          <Text style={board ? s.live : s.small} accessibilityLiveRegion="polite">
            {liveError
              ? failureText(liveError) + ' · מוצגות שעות הלוח'
              : board
                ? 'זמן אמת משוער לפי מיקום האוטובוס · מתעדכן כל דקה'
                : 'בודק זמן אמת…'}
          </Text>
        )}
        <View style={s.wrap}>
          <Button icon="share-2" label="👋 אני בדרך" action={tell} />
        </View>
        <View style={s.wrap}>
          <Button action={() => full(true)} label="כל הדרך" on={all} />
          {trip.legs.map((l, i) => (
            <Button
              key={i}
              on={!all && step === i}
              label={(q.isTrain(l.ride) ? 'רכבת ' : 'קו ') + l.ride.line}
              action={() => {
                select(i);
                full(false);
              }}
            />
          ))}
        </View>
        {err ? (
          <Text style={s.warning}>חסרים נתוני תחנות לתצוגת המפה.</Text>
        ) : stops && geometry && walking ? (
          <TransitMap segments={lines} pins={pins} point={point} buses={buses} />
        ) : (
          <ActivityIndicator color={c.accentText} />
        )}
      </View>
      <View style={s.card}>
        <Text style={s.highlight}>
          מקטע {step + 1} מתוך {trip.legs.length} · {leg.ride.line} לכיוון {leg.ride.head}
        </Text>
        <Text style={s.title}>
          עלייה · {q.clock(leg.ride.depart, trip.leave)} · {leg.board.name}
        </Text>
        <Text style={s.title}>
          ירידה · {q.clock(leg.arrive, trip.leave)} · {leg.alight.name}
        </Text>
        {on && !on.gone && (
          <Text style={s.live}>
            {[
              'האוטובוס מגיע אליך ' + (q.scheduledWait(on.eta, time) || 'עכשיו'),
              stopsText(on),
              delayText(on.eta, on.scheduled),
            ]
              .filter(Boolean)
              .join(' · ')}
          </Text>
        )}
        {on?.gone && off && !off.gone && (
          <Text style={s.live}>
            {['האוטובוס כבר עבר בתחנת העלייה · ירידה ב־' + q.clock(off.eta, trip.leave), stopsText(off)]
              .filter(Boolean)
              .join(' · ')}
          </Text>
        )}
        {off?.gone && <Text style={s.detail}>לפי המיקום, האוטובוס כבר עבר בתחנת הירידה</Text>}
        {near2h && !!board && !on && !off && !q.isTrain(leg.ride) && time > leg.ride.depart - 600 && (
          <Text style={s.detail}>האוטובוס הזה עוד לא משדר מיקום. ייתכן שלא יצא.</Text>
        )}
        {!off?.gone && time >= (on && !on.gone ? on.eta : leg.ride.depart) && minutes > 0 && (
          <Text style={s.detail}>
            {off ? 'נותרו' : 'לפי הלוח נותרו'} כ־{minutes} דקות לירידה
          </Text>
        )}
        {!off && minutes <= 0 && <Text style={s.detail}>שעת הירידה המתוכננת עברה</Text>}
        {!!bus && !off?.gone && (
          <Text style={s.small}>מיקום האוטובוס נקלט {agoText(time - bus.seen)}</Text>
        )}
        {change?.live && change.slack < 3 && (
          <Text style={s.warning} accessibilityRole="alert">
            {change.slack < 0
              ? 'לפי זמן אמת לא תספיק להחלפה לקו ' + trip.legs[step + 1].ride.line + '. כדאי לעבור לתוכנית ב׳.'
              : 'ההחלפה לקו ' + trip.legs[step + 1].ride.line + ' צמודה: יישארו כ־' + change.slack + ' דק׳ אחרי ההליכה.'}
          </Text>
        )}
        <ShadeRow db={db} leg={leg} />
        {tips && step > 0 && !on?.gone && time < leg.arrive && (
          <PlanB
            key={'into' + step}
            tips={tips}
            trip={trip}
            index={step - 1}
            from={from}
            to={to}
            time={time}
            live={{ arrive: time > leg.ride.depart ? time : live[step - 1]?.alight?.eta, leave: on?.eta }}
            title={'אם קו ' + leg.ride.line + ' מתפספס'}
            take={(b) => take(b.trip)}
          />
        )}
        {tips && !final && (
          <PlanB
            key={'after' + step}
            tips={tips}
            trip={trip}
            index={step}
            from={from}
            to={to}
            time={time}
            live={{ arrive: off?.eta, leave: nextOn && !nextOn.gone ? nextOn.eta : undefined }}
            title={'תוכנית ב׳ אם ההחלפה מתפספסת'}
            take={(b) => take(b.trip)}
          />
        )}
        <View style={s.wrap}>
          {prev.id !== leg.board.id && (
            <Button label="הליכה לתחנת העלייה במפות" action={() => walk(prev, leg.board)} />
          )}
          {final && to.id !== leg.alight.id && (
            <Button label="הליכה ליעד במפות" action={() => walk(leg.alight, to)} />
          )}
          {!final && (
            <Button
              label="למקטע הבא"
              icon="arrow-left"
              on
              action={() => {
                select(step + 1);
                full(false);
              }}
            />
          )}
        </View>
        <Text style={s.small}>ליווי מיקום פועל כשהמסך פתוח. המרחק לתחנה מחושב בקו אווירי מהמכשיר.</Text>
        <View style={s.wrap}>
          <Button
            label={gps ? 'הפסקת מיקום' : 'הפעלת מיקום'}
            icon="crosshair"
            on={gps}
            action={() => {
              show('');
              track(!gps);
            }}
          />
          {point && <Button label="מסלול חדש מכאן ועכשיו" action={() => reroute(point)} />}
        </View>
        {gps && !point && <Text style={s.detail}>ממתין למיקום עדכני…</Text>}
        {distance != null && (
          <Text accessibilityLiveRegion="polite" style={near ? s.warning : s.detail}>
            {near ? 'מתקרבים לתחנת הירידה · ' : ''}
            {distance} מ׳ בקו אווירי לתחנת הירידה
            {point?.accuracy ? ' · דיוק כ־' + point.accuracy + ' מ׳' : ''}
          </Text>
        )}
        {!!warning && (
          <>
            <Text style={s.warning}>{warning}</Text>
            <View style={s.wrap}>
              <LocationDiagnostics />
            </View>
          </>
        )}
      </View>
      <View style={s.card}>
        <Text style={s.title}>תחנות בדרך · {leg.ride.line}</Text>
        {points.map((p, i) => (
          <View style={s.result} key={p.seq}>
            <Text style={s.time}>{q.clock(i ? p.at : leg.ride.depart, trip.leave)}</Text>
            <View style={s.grow}>
              <Text style={s.detail}>
                {p.name} · {p.code}
              </Text>
              {p.alight !== 0 && i > 0 && <Text style={s.small}>אין ירידה רגילה</Text>}
            </View>
          </View>
        ))}
      </View>
    </ScrollView>
  );
}

export function ReturnCheck({
  db,
  meta,
  from,
  to,
  after,
  prefs,
  pick,
}: {
  db: q.Reader;
  meta: q.Schedule;
  from: q.Stop;
  to: q.Stop;
  after: number;
  prefs: q.Choices;
  pick: (p: Trip) => void;
}) {
  const s = useThemedStyles(styles);
  const [busy, wait] = useState(false),
    [issue, fail] = useState(false);
  const [res, set] = useState<Awaited<ReturnType<typeof q.eveningReturns>>>();
  const serial = useRef(0);
  useEffect(() => {
    wait(false);
    set(undefined);
    fail(false);
    return () => {
      serial.current++;
    };
  }, [
    from,
    to,
    after,
    prefs.direct,
    prefs.railOnly,
    prefs.kind,
    prefs.pace,
    prefs.minBuffer,
    prefs.maxWalk,
    prefs.avoidStairs,
  ]);
  async function check() {
    const token = ++serial.current;
    wait(true);
    fail(false);
    try {
      const list = await q.eveningReturns(db, meta, from, to, after, prefs, () => token === serial.current);
      if (token === serial.current) set(list);
    } catch {
      if (token === serial.current) fail(true);
    } finally {
      if (token === serial.current) wait(false);
    }
  }
  if (!q.inRange(meta, after)) return <Text style={s.small}>אין לוח זמין לתאריך החזרה.</Text>;
  if (!res)
    return (
      <View style={s.section}>
        <Button
          label={busy ? 'בודק נסיעות חזרה…' : 'בדיקת חזרה עד חצות'}
          disabled={busy}
          icon="moon"
          action={check}
        />
        {issue && <Text style={s.warning}>לא ניתן לבדוק נסיעות חזרה.</Text>}
      </View>
    );
  return (
    <View style={s.transfer}>
      <Text style={s.title}>חזרה · {q.localDay(after).split('-').reverse().join('/')}</Text>
      <Text style={s.small}>לפי המסננים שנבחרו והלוח המתוכנן, לפני חצות. ייתכנו חלופות נוספות.</Text>
      {res.incomplete && <Text style={s.warning}>חלק מהחיפוש נכשל. התוצאות חלקיות.</Text>}
      {!res.latest && <Text style={s.warning}>לא נמצאה נסיעה חזרה אחרי ההגעה ועד חצות בתנאים שבחרת.</Text>}
      {[res.latest, res.backup].map(
        (p, i) =>
          p && (
            <Pressable key={p.key} accessibilityRole="button" style={s.result} onPress={() => pick(p)}>
              <View style={s.grow}>
                <Text style={s.highlight}>
                  {i ? 'יציאה מוקדמת יותר' : 'היציאה המאוחרת שנמצאה'} · {q.clock(p.leave)}
                </Text>
                <Text style={s.detail}>
                  {p.legs.map((l) => l.ride.line).join(' ← ')} · הגעה {q.clock(p.reach, after)}
                </Text>
              </View>
              <Feather name="chevron-left" size={16} color={s.detail.color} />
            </Pressable>
          ),
      )}
      <Button label="סגירה" action={() => set(undefined)} />
    </View>
  );
}
