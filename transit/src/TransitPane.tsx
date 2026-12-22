import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  BackHandler,
  Keyboard,
  Linking,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Feather from '@expo/vector-icons/Feather';
import { LocationDiagnostics } from './LocationDiagnostics';
import { begin } from './PositionLog';
import { EndpointPicker, NearbySummary, PointTools } from './EndpointPicker';
import { resolvePointName, useNamedPoint, usesDeviceAddress } from './PositionAddress';
import { bounded, acquirePosition, phaseText, PositionError, positionMessage } from './Position';
import { useTheme, useThemedStyles } from '../../src/theme';
import { styles } from './styles';
import { ScheduleControl, type ScheduleSource } from './ScheduleControl';
import { Notices } from './Notices';
import { DeparturePicker } from './DeparturePicker';
import * as q from './queries';
import type { Reader, Schedule, Stop, Route, Ride } from './queries';
import { AddressSearch, RequestBox } from './Places';
import { SavedTrips } from './SavedTrips';
import { Companion, TripTools, Alerts, ReturnCheck } from './Travel';
import { ItineraryCard } from './ItineraryCard';
import { useLive } from './useLive';
import type { Tips } from './Insights';
import { lastLine, lastMatters, lastTrip, lastWhen, type LastTrip } from './Plans';
import { useRead } from './useRead';
import { Home, loadPlaces, storePlaces, useHere, type PlaceKey, type Places } from './Home';
import {
  delayText,
  failureText,
  liveKey,
  liveOrder,
  liveWindow,
  matchRides,
  maxLate,
  missingRides,
  missingText,
  nextDepartures,
  rideRoutes,
  stationRows,
  type StationRow,
  stopsText,
} from './Live';

type Icon = React.ComponentProps<typeof Feather>['name'];
type Props = { db: Reader; addresses?: Reader; active?: boolean; source?: ScheduleSource; version?: string };
type Pick = 'station' | 'from' | 'to';
type Station = Stop & { meters?: number };
const savedKey = 'transit.favoriteStops.v1';
const modeLabels: [q.Mode, string][] = [
  ['any', 'הכול'],
  ['rail', 'רכבת ישראל'],
  ['light', 'רכבת קלה'],
  ['bus', 'אוטובוס'],
  ['carmelit', 'כרמלית'],
];
const serviceName = (r: { line: string; mode: number; agency: string }) =>
  r.mode === 2 ? r.line || 'רכבת' : r.line || 'קו';
const agencyName = (r: { mode: number; agency: string }) =>
  r.mode === 0 ? 'רכבת קלה · ' + r.agency : r.agency;
const towards = (r: Ride) => (r.head ? (r.mode === 2 || r.mode === 0 ? 'לכיוון ' : '') + r.head : r.agency);
const stopArea = (stop: Stop) => {
  const labels: Record<string, string> = {
    '0': 'רכבת קלה',
    '-1': 'כרמלית',
    '1': 'מטרו',
    '2': 'רכבת ישראל',
    '3': 'אוטובוס',
    '5': 'רכבל',
    '715': 'מונית שירות',
  };
  const modes = stop.modes
    ?.split(',')
    .map((m) => labels[m])
    .filter(Boolean)
    .join(' / ');
  return [stop.city, modes].filter(Boolean).join(' · ');
};
const stopText = (s: Stop) =>
  [stopArea(s), s.code && 'תחנה ' + s.code, s.direction && 'לכיוון ' + s.direction.replace(/,/g, ' / ')]
    .filter(Boolean)
    .join('  ·  ');
const displayDate = (d: string) => d.split('-').reverse().join('/');
const routeText = (name: string) => name.replace(/-\d+[^-]*$/, '').replace('<->', '  ←  ');
function Action({
  label,
  icon,
  onPress,
  on = false,
}: {
  label: string;
  icon?: Icon;
  onPress: () => void;
  on?: boolean;
}) {
  const s = useThemedStyles(styles),
    c = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [s.action, on && s.active, pressed && s.pressed]}
    >
      {icon && <Feather name={icon} size={17} color={on ? c.onAccent : c.text} />}
      <Text style={[s.actionLabel, on && s.activeLabel]}>{label}</Text>
    </Pressable>
  );
}
function Row({
  title,
  sub,
  onPress,
  badge,
  icon,
  trail,
  live,
  notice,
}: {
  title: string;
  sub: string;
  onPress: () => void;
  badge?: string;
  icon?: Icon;
  trail?: string;
  live?: string;
  notice?: string;
}) {
  const s = useThemedStyles(styles),
    c = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [s.result, pressed && s.pressed]}
    >
      {badge ? (
        <View style={s.badge}>
          <Text style={s.badgeText}>{badge}</Text>
        </View>
      ) : (
        <Feather name={icon || 'map-pin'} size={19} color={c.accentText} />
      )}
      <View style={s.grow}>
        <Text style={s.title}>{title}</Text>
        {!!live && <Text style={s.live}>{live}</Text>}
        <Text style={s.detail}>{sub}</Text>
        {!!notice && <Text style={s.notice}>{notice}</Text>}
      </View>
      {!!trail && <Text style={[s.time, !!live && s.liveTime]}>{trail}</Text>}
      <Feather name="chevron-left" size={18} color={c.muted} />
    </Pressable>
  );
}
function Message({ error, busy, empty }: { error?: boolean; busy: boolean; empty?: string }) {
  const s = useThemedStyles(styles),
    c = useTheme();
  if (error)
    return (
      <Text accessibilityRole="alert" style={s.warning}>
        החיפוש נכשל. נסו שוב או בדקו את קובץ הלוח.
      </Text>
    );
  if (busy) return <ActivityIndicator color={c.accentText} style={s.loader} />;
  return empty ? <Text style={s.detail}>{empty}</Text> : null;
}

function LaterRail({
  db,
  meta,
  from,
  to,
  time,
  pace,
  direct,
  kind = 'all',
  open,
  visible,
}: {
  db: Reader;
  meta: Schedule;
  from: Stop;
  to: Stop;
  time: number;
  pace: q.Pace;
  direct: boolean;
  kind?: q.RailKind;
  visible: boolean;
  open: (ride: Ride) => void;
}) {
  const s = useThemedStyles(styles);
  const [busy, setBusy] = useState(false);
  const [option, setOption] = useState<q.RailOption | null>();
  const [error, setError] = useState(false);
  useEffect(() => {
    let active = true;
    if (busy)
      q.laterRail(db, meta, from, to, time, direct, pace, kind, () => active).then(
        (found) => {
          if (active) {
            setOption(found);
            setBusy(false);
          }
        },
        () => {
          if (active) {
            setError(true);
            setBusy(false);
          }
        },
      );
    return () => {
      active = false;
    };
  }, [busy, db, meta, from, to, time, pace, direct, kind]);
  if (!q.inRange(meta, time + q.departureWindow) || (!visible && !option && !busy)) return null;
  if (option) {
    const tripStart = option.legs[0].ride.depart;
    if (tripStart <= time) return null;
    return (
      <View style={s.section}>
        <Text style={s.highlight}>מועד מאוחר יותר · {displayDate(q.localDay(tripStart))}</Text>
        <ItineraryCard
          trip={q.itinerary(from, to, option.legs, option.finish)}
          from={from}
          to={to}
          time={tripStart}
          open={open}
        />
      </View>
    );
  }
  if (option === null)
    return <Text style={s.detail}>לא נמצאה חלופה במועדים שנבדקו ב־36 השעות הבאות, עד סוף הלוח הזמין.</Text>;
  return (
    <View style={s.section}>
      {error && <Text style={s.warning}>בדיקת המועדים נכשלה. אפשר לנסות שוב.</Text>}
      {busy ? (
        <Text style={s.highlight}>בודק רכבות בהמשך, עד 36 שעות קדימה…</Text>
      ) : (
        <Action
          label="חיפוש רכבות בהמשך"
          icon="clock"
          onPress={() => {
            setError(false);
            setBusy(true);
          }}
        />
      )}
    </View>
  );
}

function RouteStops({
  db,
  meta,
  time,
  departure,
  route,
  ride,
  choose,
  back,
}: {
  db: Reader;
  meta?: Schedule;
  time: number;
  departure: React.ReactNode;
  route?: Route;
  ride?: Ride;
  choose: (stop: Stop) => void;
  back: () => void;
}) {
  const s = useThemedStyles(styles);
  const [selected, select] = useState<number>();
  const options = useRead(async () => (route ? q.patterns(db, route.id) : []), [db, route]);
  const railRoute = !!route && q.isTrain(route);
  const [selectedTrip, pickTrip] = useState<string>();
  useEffect(() => pickTrip(undefined), [route?.id, time]);
  const day = q.localDay(time);
  const daily = useRead(
    async () =>
      railRoute && route && meta && q.inRange(meta, time) ? q.dailyRuns(db, meta, route.id, time) : [],
    [railRoute, route, meta, db, day],
  );
  const runs = daily.value ?? [];
  const current =
    ride ??
    runs.find((r) => r.trip + '@' + r.depart === selectedTrip) ??
    runs.find((r) => r.depart >= time) ??
    runs[0];
  const id = current?.pattern ?? selected ?? options.value?.[0]?.id;
  const list = useRead(async () => (id ? q.calls(db, id) : []), [db, id]);
  const header = current ?? route!;
  const times =
    current && list.value?.some((c) => c.seq === current.seq) ? q.callTimes(list.value, current) : undefined;
  const focus = current ? Math.max(0, runs.indexOf(current)) : 0;
  const windowStart = Math.max(0, Math.min(focus - 3, runs.length - 12));
  return (
    <View style={s.section}>
      <View style={s.wrap}>
        <Action icon="arrow-right" label="חזרה" onPress={back} />
      </View>
      <Text style={s.heading}>
        {serviceName(header)} · {agencyName(header)}
      </Text>
      <Text style={s.detail}>{current ? towards(current) : routeText(route?.name || '')}</Text>
      {railRoute && (
        <>
          {departure}
          <Message
            error={daily.error}
            busy={!daily.value}
            empty={daily.value?.length === 0 ? 'אין יציאות מתוכננות לקו הזה בתאריך שבחרת.' : ''}
          />
          {!!runs.length && (
            <>
              <Text style={s.small}>יציאות מתחנת המוצא בתאריך הנבחר · {runs.length} נסיעות</Text>
              <ScrollView horizontal contentContainerStyle={s.strip} showsHorizontalScrollIndicator={false}>
                {windowStart > 0 && (
                  <Action
                    label="מוקדם יותר"
                    onPress={() => pickTrip(runs[windowStart - 1].trip + '@' + runs[windowStart - 1].depart)}
                  />
                )}
                {runs.slice(windowStart, windowStart + 12).map((r) => (
                  <Action
                    key={r.trip + '@' + r.depart}
                    label={q.clock(r.depart, time)}
                    on={r === current}
                    onPress={() => pickTrip(r.trip + '@' + r.depart)}
                  />
                ))}
                {windowStart + 12 < runs.length && (
                  <Action
                    label="מאוחר יותר"
                    onPress={() =>
                      pickTrip(runs[windowStart + 12].trip + '@' + runs[windowStart + 12].depart)
                    }
                  />
                )}
              </ScrollView>
            </>
          )}
        </>
      )}
      {current && times && (
        <Text style={s.highlight}>
          {q.isTrain(current) ? 'זמני הרכבת' : 'זמני הנסיעה'} · {displayDate(q.localDay(current.depart))}
        </Text>
      )}
      {!railRoute && !!options.value && options.value.length > 1 && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.strip}>
          {options.value.map((p, i) => (
            <Action
              key={p.id}
              label={'חלופה ' + (i + 1) + ' · ' + p.total + ' תחנות'}
              on={p.id === id}
              onPress={() => select(p.id)}
            />
          ))}
        </ScrollView>
      )}
      <Text style={s.small}>תחנות לפי סדר הנסיעה · לחיצה תפתח את לוח התחנה</Text>
      <Message busy={!list.value || !options.value} error={list.error || options.error} />
      <View style={s.card}>
        {list.value?.map((stop, i) => (
          <Row
            key={stop.seq}
            badge={times ? q.clock(i === 0 ? times[i].depart : times[i].arrive, time) : String(stop.seq)}
            title={stop.name}
            sub={[
              times && i > 0 && times[i].depart > times[i].arrive && stop.board === 0
                ? 'יציאה ' + q.clock(times[i].depart, time)
                : '',
              stopText(stop),
              stop.board !== 0 ? 'אין עלייה רגילה' : '',
              stop.alight !== 0 ? 'אין ירידה רגילה' : '',
            ]
              .filter(Boolean)
              .join(' · ')}
            onPress={() => choose(stop)}
          />
        ))}
      </View>
    </View>
  );
}

function LiveStatus({ error, ready }: { error?: string; ready: boolean }) {
  const s = useThemedStyles(styles);
  return (
    <Text style={ready ? s.live : s.small} accessibilityLiveRegion="polite">
      {error ? failureText(error) + ' · מוצגות שעות הלוח' : ready ? 'זמן אמת משוער לפי מיקום האוטובוס · מתעדכן כל דקה' : 'בודק זמן אמת…'}
    </Text>
  );
}

function Departures({
  db,
  meta,
  from,
  time,
  now,
  active,
  open,
}: {
  db: Reader;
  meta: Schedule;
  from: Stop;
  time: number;
  now?: boolean;
  active: boolean;
  open: (r: Ride) => void;
}) {
  const s = useThemedStyles(styles);
  const result = useRead(() => q.departures(db, meta, from.id, time), [db, meta, from.id, time], 0, true);
  const routes = useRead(() => q.stopRoutes(db, from.id), [db, from.id]).value;
  const { board, error } = useLive(routes ?? [], !!now && active);
  // Keep the previous rows while a refresh is matched, otherwise the list flickers every minute.
  const version = React.useMemo(() => ({}), [result.value, board]);
  const merged = useRead(
    async () =>
      result.value && board?.size
        ? stationRows(db, meta, from.id, time, result.value, board, q.now())
        : undefined,
    [db, meta, from.id, version],
    0,
    true,
  );
  const rows = merged.value ?? result.value?.map((ride): StationRow => ({ ride }));
  return (
    <View style={s.section}>
      <Text style={s.heading}>{now ? 'הגעות לתחנה' : 'יציאות מתוכננות'}</Text>
      {now && !!routes?.length && <LiveStatus error={error} ready={!!board} />}
      <Text style={s.detail}>
        {now ? 'שורה בלי סימון ״זמן אמת״ היא לפי הלוח בלבד' : 'זמני הגעה לתחנה בשש השעות שנבחרו · לפי הלוח בלבד'}
      </Text>
      <Message
        error={result.error}
        busy={!result.value}
        empty={rows?.length === 0 ? 'אין יציאות מהתחנה בשש השעות שנבחרו. אפשר לבחור שעה אחרת.' : ''}
      />
      {!!rows?.length && (
        <View style={s.card}>
          {rows.map(({ ride: r, live, missing }) => {
            if (live) {
              const wait = q.scheduledWait(live.eta, time) || 'בדקה זו';
              return (
                <Row
                  key={liveKey(r)}
                  title={towards(r)}
                  live={['זמן אמת', wait, stopsText(live)].filter(Boolean).join(' · ')}
                  sub={[
                    agencyName(r),
                    delayText(live.eta, r.atStop),
                    'בלוח ' + q.clock(r.atStop, time),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                  badge={serviceName(r)}
                  trail={q.clock(live.eta, time)}
                  onPress={() => open(r)}
                />
              );
            }
            const wait = now ? q.scheduledWait(r.atStop, time) : '';
            const departure = q.clock(r.depart, time);
            const arrival = q.clock(r.atStop, time);
            return (
              <Row
                key={liveKey(r)}
                title={towards(r)}
                sub={[agencyName(r), wait, arrival !== departure && 'יציאה ' + departure].filter(Boolean).join(' · ')}
                badge={serviceName(r)}
                trail={arrival}
                notice={missing === undefined ? undefined : missingText(missing, time)}
                onPress={() => open(r)}
              />
            );
          })}
        </View>
      )}
    </View>
  );
}

type TripMenu = 'order' | 'filter' | null;
const filters: [q.RailKind | null, string][] = [
  [null, 'כל המסלולים'],
  ['all', 'עם רכבת'],
  ['national', 'רכבת ישראל'],
  ['urban', 'רכבת עירונית'],
];

const refreshEvery = 600;
function TripResults({
  menu,
  setMenu,
  namedFrom,
  namedTo,
  db,
  meta,
  from,
  to,
  time,
  chosen,
  open,
  direct,
  pace,
  kind,
  railOnly,
  useStops,
  order,
  changeOrder,
  selections,
  selectSchedule,
  showAll,
  setShowAll,
  filter,
  changeDirect,
  prefs,
  update,
  startTrip,
  returnTrip,
  homeward,
  active,
}: {
  active: boolean;
  /** Nobody going home asks for the last bus back. */
  homeward: boolean;
  menu: TripMenu;
  setMenu: (next: TripMenu) => void;
  namedFrom: Stop;
  namedTo: Stop;
  prefs: q.Choices;
  update: (p: q.Choices) => void;
  startTrip: (p: q.PlannedTrip) => void;
  returnTrip: (p: q.PlannedTrip, chosen?: q.PlannedTrip) => void;
  db: Reader;
  meta: Schedule;
  from: Stop;
  to: Stop;
  time: number;
  chosen?: number;
  open: (r: Ride) => void;
  direct: boolean;
  pace: q.Pace;
  kind: q.RailKind;
  railOnly: boolean;
  useStops: (a: Stop, b: Stop) => void;
  order: q.PlanOrder;
  changeOrder: (v: q.PlanOrder) => void;
  selections: ReadonlyMap<string, string>;
  selectSchedule: (group: string, trip: string) => void;
  showAll: boolean;
  setShowAll: (v: boolean) => void;
  filter: (v: q.RailKind | null) => void;
  changeDirect: () => void;
}) {
  const s = useThemedStyles(styles),
    c = useTheme();
  const [limit, setLimit] = useState(12);
  useEffect(() => {
    setLimit(12);
  }, [order, chosen, from, to, direct, pace, kind, railOnly]);
  useEffect(() => setLimit(12), [prefs]);
  // An open list of trips from now is searched again only every ten minutes. Between the searches the
  // clock only removes what has already left, and live times come on their own.
  const search = React.useMemo(
    () => ({ at: time }),
    [db, from, to, direct, pace, railOnly, kind, chosen, prefs],
  );
  if (chosen !== undefined || prefs.arriveBy || time < search.at || time - search.at >= refreshEvery) search.at = time;
  const asked = search.at;
  const result = useRead(
    () => bounded(q.searchTrips(db, meta, from, to, asked, { ...prefs, direct, pace, railOnly, kind }), 25000),
    [db, meta, from, to, direct, pace, railOnly, kind, chosen, prefs, asked],
    0,
    chosen === undefined,
  );
  const { rows, hidden } = React.useMemo(() => {
    const possible = (result.value?.rows ?? []).filter((t) => prefs.arriveBy || t.leave >= time);
    const good = new Set(q.worthwhile(possible));
    const groups = q.groupPlans(possible, order, selections, prefs.arriveBy);
    // A card stays when one of its departures is worth taking, and opens on such a departure.
    const kept = groups.filter((g) => g.options.some((p) => good.has(p)));
    const best = kept.map((g) => {
      if (selections.has(g.key) || good.has(g.trip)) return g;
      return { ...g, trip: q.rankPlans(g.options.filter((p) => good.has(p)), order, prefs.arriveBy)[0] };
    });
    const place = new Map(best.map((g) => [g.trip, g]));
    return {
      rows: showAll
        ? groups
        : q.rankPlans([...place.keys()], order, prefs.arriveBy).map((p) => place.get(p)!),
      hidden: groups.length - kept.length,
    };
  }, [result.value, time, order, prefs, selections, showAll]);
  const tips = React.useMemo<Tips>(
    () => ({ db, meta, choices: { pace, avoidStairs: prefs.avoidStairs } }),
    [db, meta, pace, prefs.avoidStairs],
  );
  // The end of the day does not depend on the filters, except on how much walking is possible.
  const goal = rows[0]?.trip;
  const back = !homeward && goal ? Math.ceil((goal.reach + 300) / 1800) * 1800 : undefined;
  const endings = useRead(
    async () => {
      if (!goal) return;
      const choices = { pace, avoidStairs: prefs.avoidStairs, maxWalk: prefs.maxWalk, extended: prefs.extended };
      return {
        there: prefs.arriveBy ? undefined : await lastTrip(db, meta, from, to, time, choices),
        back: back && q.inRange(meta, back) ? await lastTrip(db, meta, to, from, back, choices) : undefined,
      };
    },
    [db, meta, from, to, pace, prefs, !goal, back, q.serviceDay(time).end],
  ).value;
  const last = React.useMemo<LastTrip | undefined>(() => {
    const found = endings?.there;
    if (!found?.trip) return;
    // A trip on the list can leave even later, for example with one more change.
    const { end } = q.serviceDay(time);
    const later = rows.map((g) => g.trip).filter((p) => p.leave > found.trip!.leave && p.depart < end);
    const latest = { ...found, trip: q.rankPlans([found.trip, ...later], 'latest')[0] };
    return lastMatters(latest, time) ? latest : undefined;
  }, [endings, rows, time]);
  const wayBack = back && endings?.back && lastMatters(endings.back, back) ? endings.back : undefined;
  const nowSearch = chosen === undefined && !prefs.arriveBy;
  const shown = prefs.arriveBy ? [] : rows.slice(0, limit);
  const shownKeys = shown.map((g) => g.options.map((p) => p.key).join()).join();
  // Old departures stay on the cards until the new ones are read, otherwise they blink.
  const linesVersion = React.useMemo(() => ({}), [shownKeys, asked]);
  const lines = useRead(
    async () => {
      const start = nowSearch && q.inRange(meta, asked - maxLate) ? asked - maxLate : asked;
      const found = await Promise.all(
        shown.map(async ({ key, options }) => {
          const leg = options[0].legs[0];
          return [key, await q.lineDepartures(db, meta, leg, start)] as const;
        }),
      );
      const legs = shown.flatMap((g) => g.trip.legs.filter((l) => l.ride.depart <= time + liveWindow));
      const near = found.flatMap(([, rides]) => rides.filter((r) => r.depart <= time + liveWindow));
      const rides = [...new Map([...near, ...legs.map((l) => l.ride)].map((r) => [liveKey(r), r])).values()];
      return { rides, byCard: new Map(found), routes: nowSearch ? await rideRoutes(db, rides) : [] };
    },
    [db, meta, nowSearch, linesVersion],
    0,
    true,
  ).value;
  const { board, error: liveError } = useLive(lines?.routes ?? [], nowSearch && active);
  const liveVersion = React.useMemo(() => ({}), [board, lines]);
  const matched = useRead(
    async () => {
      if (!board || !lines) return;
      const now = q.now();
      return {
        calls: await matchRides(db, board, lines.rides, now),
        missing: await missingRides(db, board, lines.rides, now),
      };
    },
    [db, nowSearch, liveVersion],
    0,
    true,
  ).value;
  const live = nowSearch ? matched?.calls : undefined;
  // Late buses change the order of the cards, but never while one of them is open and being read.
  const [openCards, setOpen] = useState<string[]>([]);
  const ordered = React.useMemo(
    () => (live && !showAll ? liveOrder(shown, order, live, time) : undefined),
    [shownKeys, order, live, showAll],
  );
  const held = React.useRef<string[]>();
  const cards = rows.slice(0, limit);
  const reading = cards.some((g) => openCards.includes(g.key));
  if (!reading) held.current = ordered?.map((g) => g.key);
  const rank = new Map(held.current?.map((key, i) => [key, i]));
  // The planned order is kept for a card that has no place yet.
  const listed = cards
    .map((g, i) => ({ g, at: rank.get(g.key) ?? i, i }))
    .sort((a, b) => a.at - b.at || a.i - b.i)
    .map((x) => x.g);
  const moved = listed.some((g, i) => g !== cards[i]);
  const hasRail = rows.some(({ trip }) => trip.legs.some((l) => q.isTrain(l.ride)));
  const end = q.clock(asked + q.departureWindow, time);
  return (
    <View style={s.section}>
      {menu === 'order' && (
        <View style={s.card}>
          <Text style={s.title}>מיון מסלולים</Text>
          <View style={s.wrap}>
            {(Object.keys(q.planOrders) as q.PlanOrder[]).map((k) => (
              <Action
                key={k}
                on={order === k}
                label={q.planOrders[k]}
                onPress={() => {
                  changeOrder(k);
                  setMenu(null);
                }}
              />
            ))}
          </View>
          <Text style={s.small}>
            משך כולל את ההליכה המשוערת ומרווח העלייה. מיון לפי מרווח נותן קדימות לנסיעות ישירות ואז לזמן שנותר
            בהחלפה הקצרה ביותר אחרי הליכה.
          </Text>
        </View>
      )}
      {menu === 'filter' && (
        <View style={s.card}>
          <Text style={s.title}>סינון מסלולים</Text>
          <View style={s.wrap}>
            {filters.map(([k, label]) => (
              <Action
                key={label}
                label={label}
                on={k === (railOnly ? kind : null)}
                onPress={() => {
                  filter(k);
                  setMenu(null);
                }}
              />
            ))}
            <Action
              label="ישיר בלבד"
              icon={direct ? 'check-square' : 'square'}
              on={direct}
              onPress={changeDirect}
            />
          </View>
          <Text style={s.title}>זמן שנותר אחרי הליכה בהחלפה</Text>
          <View style={s.wrap}>
            {[0, 10, 15, 20].map((n) => (
              <Action
                key={n}
                on={(prefs.minBuffer ?? 0) === n}
                label={n ? n + ' דק׳ לפחות' : 'רגיל'}
                onPress={() => update({ ...prefs, minBuffer: n })}
              />
            ))}
          </View>
          <Text style={s.title}>סך ההליכה המשוערת</Text>
          <View style={s.wrap}>
            {[0, 5, 10, 20].map((n) => (
              <Action
                key={n}
                on={(prefs.maxWalk ?? 0) === n}
                label={n ? 'עד ' + n + ' דק׳' : 'ללא הגבלה'}
                onPress={() => update({ ...prefs, maxWalk: n })}
              />
            ))}
          </View>
          <View style={s.wrap}>
            <Action
              icon={prefs.avoidStairs ? 'check-square' : 'square'}
              label="סינון מדרגות ידועות"
              on={prefs.avoidStairs}
              onPress={() => update({ ...prefs, avoidStairs: !prefs.avoidStairs })}
            />
            {!direct && !railOnly && (
              <Action
                icon={prefs.extended ? 'check-square' : 'square'}
                label="חיפוש מורחב באוטובוסים"
                on={prefs.extended}
                onPress={() => update({ ...prefs, extended: !prefs.extended })}
              />
            )}
            <Action label="איפוס העדפות" onPress={() => update({ arriveBy: prefs.arriveBy })} />
            <Action icon="check" label="סיום" on onPress={() => setMenu(null)} />
          </View>
          <Text style={s.small}>
            חיפוש מורחב בודק גם שלושה אוטובוסים. כשאין תוצאה הוא מופעל אוטומטית. אין נתוני נגישות לכל המעברים.
          </Text>
        </View>
      )}
      {result.value && (from.current || to.current) && !!rows.length && (
        <Text style={s.small}>
          השעות כוללות הליכה עד היעד והמתנה בהחלפות. זמני ההליכה מהכתובת ואליה משוערים.
        </Text>
      )}
      {result.value && (
        <Text style={s.subhead}>
          {rows.length ? rows.length + ' מסלולים · ' : ''}
          {prefs.arriveBy
            ? 'הגעה עד ' + q.clock(time) + ' · יציאות מ־' + q.clock(result.value.start, time)
            : 'יציאות מ־' + q.clock(time) + ' עד ' + end}
        </Text>
      )}
      {!!rows.length && <Text style={s.small}>מתחת לכל קו מוצגת שעת העלייה לפי הלוח. שעה ירוקה היא זמן אמת.</Text>}
      {!!lines?.routes.length && <LiveStatus error={liveError} ready={!!board} />}
      {moved && <Text style={s.small}>סדר המסלולים מתחשב באיחורים שנראים עכשיו.</Text>}
      {!!(prefs.minBuffer || prefs.maxWalk || prefs.avoidStairs || prefs.extended) && (
        <Text style={s.small}>
          {[
            prefs.minBuffer ? 'מרווח ' + prefs.minBuffer + ' דק׳' : '',
            prefs.maxWalk ? 'עד ' + prefs.maxWalk + ' דק׳ הליכה' : '',
            prefs.avoidStairs ? 'ללא מדרגות ידועות' : '',
            prefs.extended && !railOnly && !direct ? 'חיפוש מורחב' : '',
          ]
            .filter(Boolean)
            .join(' · ')}
        </Text>
      )}
      {last?.trip && (
        <Text testID="last-there" style={s.notice}>
          {lastLine({ ...last, trip: last.trip }, time)}
        </Text>
      )}
      {!!wayBack && !!goal && (
        <Text testID="last-back" style={s.notice}>
          {wayBack.trip
            ? 'לחזרה · ' + lastLine({ ...wayBack, trip: wayBack.trip }, time)
            : 'לחזרה · אין נסיעה ' + lastWhen(wayBack) + ' אחרי ההגעה ב־' + q.clock(goal.reach, time)}
        </Text>
      )}
      <Message error={result.error} busy={!result.value} />
      {!!result.value?.warning && <Text style={s.warning}>{result.value.warning}</Text>}
      {result.value && !rows.length && (
        <View style={s.section}>
          {from.current && (
            <>
              <Text style={s.title}>{namedFrom.name}</Text>
              <NearbySummary db={db} point={from} role="board" pace={pace} showAll />
            </>
          )}
          {to.current && (
            <>
              <Text style={s.title}>{namedTo.name}</Text>
              <NearbySummary db={db} point={to} role="alight" pace={pace} showAll />
            </>
          )}
        </View>
      )}
      {result.value && !rows.length && (
        <Text style={s.detail}>
          {prefs.arriveBy
            ? 'לא נמצאה הגעה בזמן המבוקש בשש השעות שנבדקו. נסו להרחיב את הסינון או לשנות שעה.'
            : direct
              ? 'אין נסיעה ישירה. אפשר לבטל את ״ישיר בלבד״.'
              : pace === 'none'
                ? 'אפשר לאפשר הליכה בין תחנות או לשנות את השעה.'
                : railOnly
                  ? 'לא נמצא מסלול עם רכבת בתנאים שנבחרו.'
                  : 'לא נמצאה נסיעה שיוצאת בשש השעות שבחרת. נסו מועד אחר.'}
        </Text>
      )}
      {listed.map(({ key, trip, options }, i) => (
        <ItineraryCard
          key={key}
          opened={(on) => setOpen((list) => (on ? [...list, key] : list.filter((k) => k !== key)))}
          trip={trip}
          alternatives={options}
          showWait={chosen === undefined && !prefs.arriveBy}
          selectSchedule={(choice) => selectSchedule(key, choice.key)}
          from={namedFrom}
          to={namedTo}
          time={time}
          open={open}
          useStops={useStops}
          planned={trip}
          tips={tips}
          ahead={!i}
          last={last}
          live={live}
          missing={nowSearch ? matched?.missing : undefined}
          departures={nextDepartures(
            lines?.byCard.get(key) ?? [],
            live,
            options[0].depart,
            time + trip.beforeMinutes * 60,
          )}
          tools={
            <TripTools key={trip.key} tips={tips} ends={{ from: namedFrom, to: namedTo }} trip={trip} start={() => startTrip(trip)} back={() => returnTrip(trip)}>
              <ReturnCheck
                db={db}
                meta={meta}
                from={from}
                to={to}
                after={trip.reach + 300}
                prefs={{ ...prefs, direct, pace, railOnly, kind }}
                pick={(p) => returnTrip(trip, p)}
              />
            </TripTools>
          }
        />
      ))}
      {rows.length > limit && (
        <Action
          label={'עוד מסלולים · ' + (rows.length - limit)}
          icon="chevron-down"
          onPress={() => setLimit((v) => v + 12)}
        />
      )}
      {!!hidden && (
        <>
          <Text style={s.small}>
            {showAll
              ? 'מוצגים גם מסלולים שיש עדיף מהם.'
              : hidden + ' מסלולים הוסתרו: יש מסלול אחר שיוצא לא לפניהם, מגיע לא אחריהם בלי יותר החלפות ובלי הרבה יותר הליכה.'}
          </Text>
          <Action
            label={showAll ? 'הסתרת מסלולים פחות טובים' : 'הצגת כל המסלולים'}
            icon={showAll ? 'eye-off' : 'eye'}
            onPress={() => setShowAll(!showAll)}
          />
        </>
      )}
      {!prefs.arriveBy &&
        !prefs.minBuffer &&
        !prefs.maxWalk &&
        !prefs.avoidStairs &&
        !!result.value &&
        !hasRail &&
        !result.value.warning && (
          <>
            {!!rows.length && (
              <Text style={s.small}>
                {direct
                  ? 'לא נמצאה רכבת ישירה. אפשר לבטל את ״ישיר בלבד״.'
                  : 'לא נמצאה חלופה עם רכבת בטווח היציאות שבחרת.'}
              </Text>
            )}
            <LaterRail
              key={[chosen, kind, railOnly, pace, direct, from.id, to.id].join('/')}
              visible
              db={db}
              meta={meta}
              from={from}
              to={to}
              time={time}
              pace={pace}
              direct={direct}
              kind={railOnly ? kind : 'all'}
              open={open}
            />
          </>
        )}
    </View>
  );
}

export default function TransitPane({ db, addresses, active = true, source, version = 'גרסת בדיקה 0.22.0' }: Props) {
  const s = useThemedStyles(styles),
    c = useTheme();
  const [prefs, update] = useState<q.Choices>({});
  const [guided, guide] = useState<{ trip: q.PlannedTrip; from: Stop; to: Stop; first?: number }>();
  const [view, setView] = useState<'home' | 'station' | 'plan' | 'line'>('home');
  const [target, setTarget] = useState<Pick>('station');
  const [input, setInput] = useState('');
  const [station, setStation] = useState<Stop>();
  const [from, setFrom] = useState<Stop>();
  const [to, setTo] = useState<Stop>();
  const [line, setLine] = useState<{ route?: Route; ride?: Ride }>();
  const [direct, setDirect] = useState(false);
  const [form, setForm] = useState(false);
  const [order, setOrder] = useState<q.PlanOrder>('best');
  const [withRail, setWithRail] = useState(false);
  const [positionVersion, changePosition] = useState(0);
  const [tripSession, nextTripSession] = useState(0);
  const [railKind, setRailKind] = useState<q.RailKind>('all');
  const [mode, setMode] = useState<q.Mode>('any');
  const [visible, setVisible] = useState(32);
  useEffect(() => setVisible(32), [mode, target, view, input]);
  const [pace, setPace] = useState<q.Pace>('normal');
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [time, setTime] = useState(q.now);
  const [fixed, fix] = useState<number>();
  // Keep the chosen departure when inspecting a line or opening the trip map.
  const [selections, setSelections] = useState<ReadonlyMap<string, string>>(() => new Map());
  // Kept here, so that opening a line and coming back shows the same list.
  const [showAll, setShowAll] = useState(false);
  useEffect(() => {
    setSelections(new Map());
    setShowAll(false);
  }, [from, to, fixed, tripSession]);
  const [places, setPlaces] = useState<Places>({});
  const [assign, setAssign] = useState<PlaceKey>();
  // A stop opened from the first tab goes back to it.
  const [visiting, visit] = useState(false);
  const [favorites, save] = useState<Stop[]>([]);
  const [ready, loaded] = useState(false);
  const [busy, saving] = useState(false);
  const [locating, locate] = useState(false);
  const [phase, progress] = useState<keyof typeof phaseText>('permission');
  const [manual, pin] = useState<{ target: 'from' | 'to'; seed?: Stop }>();
  const [fallback, suggest] = useState<Stop>();
  const namedFrom = useNamedPoint(from, addresses);
  const namedTo = useNamedPoint(to, addresses);
  const namedFallback = useNamedPoint(fallback, addresses);
  const [retryOrigin, retry] = useState(false);
  const [settings, setSettings] = useState(false);
  const [local, setLocal] = useState<Station[]>();
  const [warning, notify] = useState('');
  const scroll = useRef<ScrollView>(null);
  const headerEnd = useRef(0);
  const [keyboard, setKeyboard] = useState(0);
  useEffect(() => {
    // Some phones draw the keyboard over the window without resizing it.
    const shown = Keyboard.addListener('keyboardDidShow', (e) => setKeyboard(e.endCoordinates.height));
    const hidden = Keyboard.addListener('keyboardDidHide', () => setKeyboard(0));
    return () => {
      shown.remove();
      hidden.remove();
    };
  }, []);
  const [menu, setMenu] = useState<TripMenu>(null);
  const request = useRef(0);
  const { value: meta, error: bad } = useRead(() => q.metadata(db), [db]);
  const at = fixed ?? time;
  const valid = meta && q.inRange(meta, at);
  const plan = view === 'plan';
  const home = view === 'home';
  const here = useHere(db, active && home && !line, !!(places.home || places.work || favorites.length));
  const departure = meta ? (
    <DeparturePicker
      key={tripSession}
      meta={meta}
      at={at}
      live={fixed === undefined}
      arrive={plan && prefs.arriveBy}
      setArrive={
        plan
          ? (arriveBy) => {
              if (arriveBy && fixed === undefined) fix(Math.ceil((time + 7200) / 60) * 60);
              setOrder('best');
              update({ ...prefs, arriveBy });
            }
          : undefined
      }
      change={(seconds) => {
        setTime(q.now());
        if (seconds === undefined && prefs.arriveBy) {
          update({ ...prefs, arriveBy: false });
          setOrder('best');
        }
        fix(seconds);
      }}
    />
  ) : null;
  const editing = (plan && target !== 'station') || !!assign;
  // Typing gets the top of the screen. The rest stays mounted, so that nothing is lost on cancel.
  const aside = editing ? ({ display: 'none' } as const) : undefined;
  const compact = !!(plan && from && to && !editing && !form && !line);
  const canSearch = compact && valid && !((from?.current || to?.current) && pace === 'none');
  const partial = !!(from || to || input || locating || warning || fixed !== undefined || withRail ||
    direct || pace !== 'normal' || prefs.arriveBy || optionsOpen);
  const filterText = filters.find(([key]) => key === (withRail ? railKind : null))![1] +
    (direct ? ' · ישיר' : '');
  useEffect(() => {
    setMenu(null);
  }, [compact, order, fixed, from, to, direct, pace, railKind, withRail, positionVersion]);
  useEffect(() => {
    // Reveal options after they are mounted, even when the controls are pinned far down the list.
    if (menu) scroll.current?.scrollTo({ y: headerEnd.current, animated: false });
  }, [menu]);
  const pick = editing || (view === 'station' && !station);
  const search = useRead(
    async () => {
      if (!input.trim() && mode === 'any') return {};
      return view === 'line'
        ? { lines: await q.findRoutes(db, input, mode) }
        : { stops: await q.findStops(db, input, mode) };
    },
    [db, input, view, target, mode],
    200,
  );

  useEffect(() => {
    if (!active) {
      locate(false);
      pin(undefined);
      return;
    }
    setTime(q.now());
    const refresh = setInterval(() => setTime(q.now()), 30000);
    return () => {
      clearInterval(refresh);
      request.current++;
    };
  }, [active]);
  useEffect(() => {
    let alive = true;
    loadPlaces(db).then(
      (found) => {
        if (alive) setPlaces(found);
      },
      () => {},
    );
    (async () => {
      const refs: { id: string; code: string }[] = JSON.parse((await AsyncStorage.getItem(savedKey)) ?? '[]');
      const all = await q.getStops(
        db,
        refs.slice(0, 60).map((x) => x.id),
      );
      if (alive) {
        save(refs.flatMap((ref) => all.filter((v) => v.id === ref.id && v.code === ref.code)));
        loaded(true);
      }
    })().catch(() => {
      if (alive) notify('לא ניתן לטעון את המועדפים. שאר החיפוש זמין.');
    });
    return () => {
      alive = false;
    };
  }, [db]);

  const clear = useCallback((keepKeyboard = false) => {
    request.current++;
    locate(false);
    setLocal(undefined);
    pin(undefined);
    suggest(undefined);
    retry(false);
    setSettings(false);
    setInput('');
    setMode('any');
    notify('');
    if (!keepKeyboard) Keyboard.dismiss();
    scroll.current?.scrollTo({ y: 0, animated: false });
  }, []);
  const cancelEdit = useCallback(() => {
    setTarget('station');
    setAssign(undefined);
    clear();
  }, [clear]);
  const goBack = useCallback(() => {
    if (guided) {
      guide(undefined);
      return true;
    }
    if (menu) {
      setMenu(null);
      return true;
    }
    if (line) {
      setLine(undefined);
      return true;
    }
    if (editing) {
      cancelEdit();
      return true;
    }
    if (plan && form && from && to) {
      setForm(false);
      clear();
      return true;
    }
    if (input || local || locating || mode !== 'any') {
      clear();
      return true;
    }
    if (view === 'station' && station) {
      setStation(undefined);
      if (visiting) setView('home');
      clear();
      return true;
    }
    if (view !== 'home') {
      setView('home');
      setTarget('station');
      clear();
      return true;
    }
    return false;
  }, [
    guided,
    menu,
    line,
    editing,
    cancelEdit,
    input,
    local,
    locating,
    mode,
    view,
    station,
    visiting,
    clear,
    plan,
    form,
    from,
    to,
  ]);
  useEffect(() => {
    if (!active) return;
    const h = BackHandler.addEventListener('hardwareBackPress', goBack);
    return () => h.remove();
  }, [active, goBack]);

  function newTrip() {
    // Cancel outstanding location and address selection, without changing saved journeys or alerts.
    clear();
    setFrom(undefined);
    setTo(undefined);
    setStation(undefined);
    setLine(undefined);
    setView('plan');
    setTarget('station');
    setForm(false);
    fix(undefined);
    setTime(q.now());
    update({});
    setOrder('best');
    setDirect(false);
    setWithRail(false);
    setRailKind('all');
    setPace('normal');
    setOptionsOpen(false);
    setVisible(32);
    setMenu(null);
    nextTripSession((n) => n + 1);
  }
  function change(next: typeof view) {
    setForm(false);
    clear();
    setLine(undefined);
    setAssign(undefined);
    visit(false);
    setView(next);
    setTarget('station');
    if (next === 'station') setStation(undefined);
  }
  async function savePlace(key: PlaceKey, stop?: Stop) {
    const next = { ...places };
    if (!stop) delete next[key];
    else if (usesDeviceAddress(stop))
      next[key] = q.addressPoint(await resolvePointName(stop, addresses), stop.lat, stop.lon);
    else next[key] = stop;
    try {
      await storePlaces(next);
    } catch {
      notify('שמירת המקום נכשלה.');
      return;
    }
    clear();
    setPlaces(next);
    setAssign(undefined);
  }
  function choose(stop: Stop, override?: 'from' | 'to') {
    if (assign) {
      void savePlace(assign, stop);
      return;
    }
    const key = override ?? (plan && !line ? target : 'station');
    if ((key === 'from' && stop.id === to?.id) || (key === 'to' && stop.id === from?.id)) {
      notify('יש לבחור שתי תחנות שונות.');
      return;
    }
    const next = key === 'from' && !to ? 'to' : key === 'to' && !from ? 'from' : 'station';
    clear(next !== 'station');
    setLine(undefined);
    setTarget(next);
    if (key === 'station') {
      setView('station');
      setStation(stop);
    } else {
      if (key === 'from') setFrom(stop);
      else setTo(stop);
      setForm(false);
    }
  }
  async function favorite(stop: Stop) {
    if (!ready || busy) return;
    const updated = favorites.some((x) => x.id === stop.id)
      ? favorites.filter((x) => x.id !== stop.id)
      : [stop, ...favorites];
    if (updated.length > 60) {
      notify('ניתן לשמור עד 60 תחנות.');
      return;
    }
    saving(true);
    try {
      await AsyncStorage.setItem(savedKey, JSON.stringify(updated.map(({ id, code }) => ({ id, code }))));
      save(updated);
      notify('');
    } catch {
      notify('שמירת המועדפים נכשלה.');
    } finally {
      saving(false);
    }
  }
  function manualPoint(key: 'from' | 'to', seed?: Stop) {
    request.current++;
    locate(false);
    Keyboard.dismiss();
    pin({ target: key, seed });
  }
  function cancelPosition() {
    request.current++;
    locate(false);
    notify('');
    suggest(undefined);
    retry(false);
  }
  async function near(asOrigin = false) {
    if (locating) return;
    if (!asOrigin) clear();
    else {
      request.current++;
      notify('');
      setSettings(false);
      Keyboard.dismiss();
    }
    const token = request.current;
    const live = () => token === request.current;
    suggest(undefined);
    retry(false);
    locate(true);
    progress('permission');
    const note = begin(asOrigin ? 'origin' : 'nearby');
    try {
      const position = await acquirePosition(
        live,
        (step) => {
          if (live()) progress(step);
        },
        note,
      );
      if (!live()) return;
      const { latitude, longitude, accuracy } = position.coords;
      const point = q.locationPoint(latitude, longitude, accuracy);
      progress('stops');
      note('stops');
      const rows = await bounded(
        asOrigin ? q.endpointStops(db, point, 'board') : q.nearby(db, latitude, longitude),
        5000,
        new PositionError('database'),
      ).catch(() => {
        throw new PositionError('database');
      });
      if (!live()) return;
      note(rows.length ? 'complete' : 'noStops');
      if (!asOrigin) {
        setLocal(rows);
        return;
      }
      if (to?.current && !to.address) {
        notify('המיקום שלי כבר נבחר כיעד. בחרו יעד אחר או הפכו כיוון.');
        return;
      }
      if (!rows.length) {
        notify(
          'המיקום התקבל. לא נמצאה תחנת עלייה בטווח 2 ק״מ. ' +
            (from ? 'המוצא הקודם נשאר מסומן. ' : '') +
            'אפשר לדייק את הנקודה במפה.',
        );
        retry(true);
        suggest(point);
        return;
      }
      if (rows[0].meters <= 350)
        point.landmark = 'ליד תחנת ' + rows[0].name + (rows[0].city ? ', ' + rows[0].city : '');
      setTime(q.now());
      setFrom(point);
      setForm(false);
      changePosition((v) => v + 1);
      if (target !== 'to') {
        clear(!to);
        setTarget(to ? 'station' : 'to');
      }
    } catch (e) {
      if (!live()) return;
      if (e instanceof PositionError) {
        note(e.kind);
        setSettings(['settings', 'accuracy', 'permissionsTimeout', 'checkFailed'].includes(e.kind));
        const raw = e.candidate;
        if (raw)
          suggest({
            ...q.addressPoint('נקודה לבדיקה', raw.coords.latitude, raw.coords.longitude),
            accuracy: Math.round(raw.coords.accuracy ?? 0),
          });
      }
      retry(asOrigin);
      notify(positionMessage(e));
    } finally {
      if (live()) locate(false);
    }
  }
  function gpsButton() {
    if (to?.current && !to.address) return null;
    const label = locating ? 'מאתר…' : from?.current && !from.address ? 'עדכון מיקום' : 'המיקום שלי';
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        disabled={locating}
        onPress={() => near(true)}
        style={({ pressed }) => [s.gpsButton, pressed && s.pressed]}
      >
        <Feather name="crosshair" color={c.onAccentSoft} size={17} />
        <Text style={s.gpsText}>{label}</Text>
      </Pressable>
    );
  }
  const notice = locating ? (
    <View style={s.wrap}>
      <ActivityIndicator color={c.accentText} />
      <Text style={s.detail} accessibilityLiveRegion="polite">
        {phaseText[phase]}
      </Text>
      <Action label="ביטול איתור" onPress={cancelPosition} />
    </View>
  ) : warning ? (
    <View style={s.section}>
      <Text accessibilityRole="alert" style={s.warning}>
        {warning}
      </Text>
      {retryOrigin && namedFallback && usesDeviceAddress(namedFallback) && (
        <Text style={s.detail}>
          {namedFallback.name} · דיוק כ־{namedFallback.accuracy} מ׳
        </Text>
      )}
      {retryOrigin && plan && (
        <View style={s.wrap}>
          <Action label="ניסיון נוסף" icon="refresh-cw" onPress={() => near(true)} />
          <Action
            label="בחירת מוצא במפה"
            icon="map-pin"
            onPress={() => manualPoint('from', fallback ?? from)}
          />
        </View>
      )}
      {(retryOrigin || settings || !plan) && (
        <View style={s.wrap}>
          <LocationDiagnostics />
        </View>
      )}
      {settings && (
        <View style={s.wrap}>
          <Action
            icon="settings"
            label="הרשאות האפליקציה"
            onPress={() =>
              Linking.openSettings().catch(() =>
                notify('אפשר לפתוח את הגדרות האפליקציה בטלפון ולבחור בהרשאות מיקום.'),
              )
            }
          />
        </View>
      )}
    </View>
  ) : null;
  function showLine(next: typeof line) {
    Keyboard.dismiss();
    setLine(next);
    scroll.current?.scrollTo({ y: 0, animated: false });
  }
  const querying = !!input.trim() || mode !== 'any';
  const stops: Station[] | undefined = querying ? search.value?.stops : (local ?? favorites);
  const lines = search.value?.lines;
  const isFav = !!station && favorites.some((f) => f.id === station.id);
  function searchBox(label?: string) {
    const field = plan || !!assign;
    return (
      <View style={s.section}>
        <View style={[s.field, field && { borderColor: c.accentText }]}>
          <Feather name="search" size={20} color={field ? c.accentText : c.muted} />
          <TextInput
            key={target}
            autoFocus={field}
            returnKeyType="search"
            value={input}
            onChangeText={(v) => {
              request.current++;
              locate(false);
              suggest(undefined);
              retry(false);
              setInput(v);
              setLocal(undefined);
              notify('');
            }}
            style={s.input}
            maxLength={100}
            autoCorrect={false}
            placeholderTextColor={c.muted}
            accessibilityLabel={field ? 'חיפוש ' + (plan ? 'תחנת ' : '') + label : view === 'line' ? 'חיפוש קו' : 'חיפוש תחנה'}
            placeholder={
              view === 'line'
                ? 'מספר קו, עיר או מפעיל'
                : field
                  ? 'תחנה, מספר, כתובת או מקום'
                  : 'שם תחנה, מספר או יישוב'
            }
          />
          {!!input && (
            <Pressable
              accessibilityLabel="ניקוי"
              accessibilityRole="button"
              hitSlop={10}
              onPress={() => clear(field)}
            >
              <Feather name="x" size={20} color={c.text2} />
            </Pressable>
          )}
        </View>
        <ScrollView
          horizontal
          keyboardShouldPersistTaps="handled"
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={s.filters}
        >
          {modeLabels.map(([key, title]) => (
            <Pressable
              key={key}
              accessibilityRole="button"
              accessibilityState={{ selected: mode === key }}
              onPress={() => {
                request.current++;
                locate(false);
                setLocal(undefined);
                notify('');
                setMode(key);
              }}
              style={({ pressed }) => [s.chip, mode === key && s.active, pressed && s.pressed]}
            >
              <Text style={[s.chipLabel, mode === key && s.activeLabel]}>{title}</Text>
            </Pressable>
          ))}
        </ScrollView>
        {field && notice}
        {editing && mode === 'any' && !locating && (
          <View style={s.wrap}>
            <Action
              label="בחירה במפה"
              icon="map-pin"
              onPress={() => manualPoint(target === 'from' ? 'from' : 'to', target === 'from' ? from : to)}
            />
          </View>
        )}
        {editing && mode === 'any' && input.trim().length >= 3 && !/^\d+$/.test(input.trim()) && (
          <AddressSearch
            key={target + input}
            db={db}
            addresses={addresses}
            pace={pace}
            role={target === 'from' ? 'board' : 'alight'}
            query={input.trim()}
            choose={choose}
            map={(point) => manualPoint(target === 'from' ? 'from' : 'to', point)}
          />
        )}
        {pick && !querying && (
          <View style={s.wrap}>
            <Action
              icon="navigation"
              label={locating ? 'מאתר…' : 'תחנות קרובות'}
              on={local !== undefined}
              onPress={() => near()}
            />
            <Action
              icon="star"
              label={'מועדפים · ' + favorites.length}
              on={local === undefined && !locating}
              onPress={() => clear(plan)}
            />
          </View>
        )}

        {querying ? (
          <Message
            error={search.error}
            busy={!search.value}
            empty={
              stops?.length === 0 || lines?.length === 0
                ? editing && mode === 'any' && !/^\d+$/.test(input.trim())
                  ? ''
                  : 'לא נמצאו תוצאות. נסו שם קצר יותר או מספר מדויק.'
                : ''
            }
          />
        ) : null}
        {view === 'line' && !querying && (
          <Text style={s.detail}>בחרו קו לפי הכיוון והמפעיל כדי לראות את סדר התחנות.</Text>
        )}
        {view === 'line' && !!lines?.length && (
          <View style={s.card}>
            {lines.map((r) => (
              <Row
                key={r.id}
                title={routeText(r.name) || r.agency}
                sub={agencyName(r)}
                badge={serviceName(r)}
                onPress={() => showLine({ route: r })}
              />
            ))}
          </View>
        )}
        {pick && !locating && (
          <>
            {!querying && (
              <Text style={s.detail}>
                {local
                  ? local.length
                    ? 'מרחק בקו אווירי · עד 1.5 ק״מ'
                    : 'אין תחנות עלייה בטווח 1.5 ק״מ'
                  : favorites.length
                    ? 'תחנות ששמרת במכשיר'
                    : 'אפשר לחפש תחנה ולשמור אותה בכוכב, או לאתר תחנות קרובות לפי המיקום הנוכחי.'}
              </Text>
            )}
            {!!stops?.length && (
              <View style={plan ? undefined : s.card}>
                {stops.slice(0, visible).map((stop) => (
                  <Row
                    key={stop.id}
                    title={stop.name}
                    sub={stopText(stop)}
                    icon={favorites.some((f) => f.id === stop.id) ? 'star' : 'map-pin'}
                    trail={stop.meters != null ? stop.meters + ' מ׳' : undefined}
                    onPress={() => choose(stop)}
                  />
                ))}
                {visible < stops.length && (
                  <Action label="עוד תחנות" onPress={() => setVisible(visible + 32)} />
                )}
              </View>
            )}
          </>
        )}
      </View>
    );
  }
  function endpoint(key: 'from' | 'to', value?: Stop) {
    const label = key === 'from' ? 'מוצא' : 'יעד';
    const display = key === 'from' ? namedFrom : namedTo;
    const current = value ? (display?.name ?? value.name) + (value.code ? ' · ' + value.code : '') : '';
    if (target === key)
      return (
        <View key={key} style={s.editor}>
          <View style={s.between}>
            <View style={s.grow}>
              <Text style={s.highlight}>{label}</Text>
              {!!current && (
                <Text numberOfLines={1} style={s.small}>
                  {current}
                </Text>
              )}
            </View>
            {key === 'from' && gpsButton()}
            <Pressable onPress={cancelEdit} accessibilityRole="button" style={s.cancel}>
              <Text style={s.actionLabel}>ביטול</Text>
            </Pressable>
          </View>
          {searchBox(label)}
        </View>
      );
    return (
      <View key={key} style={s.endpointRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={'בחירת תחנת ' + label + (current ? ', ' + current : '')}
          style={({ pressed }) => [s.result, s.grow, pressed && s.pressed]}
          onPress={() => {
            clear(true);
            setTarget(key);
          }}
        >
          <Feather name={key === 'from' ? 'circle' : 'map-pin'} color={c.accentText} size={18} />
          <View style={s.grow}>
            <Text style={s.small}>
              {label}
              {usesDeviceAddress(value) ? (value?.corrected ? ' · נקודה מתוקנת' : ' · מיקום חד־פעמי') : ''}
            </Text>
            <Text style={s.title}>{current || 'חיפוש תחנת ' + label}</Text>
            {value?.current ? (
              <Text style={s.small}>
                {value.accuracy ? 'דיוק כ־' + value.accuracy + ' מ׳' : 'כתובת משוערת'}
              </Text>
            ) : (
              value && !!stopArea(value) && <Text style={s.small}>{stopArea(value)}</Text>
            )}
          </View>
          {!value?.current && <Feather name="search" size={19} color={c.accentText} />}
        </Pressable>
        {key === 'from' && gpsButton()}
      </View>
    );
  }

  function locationTools(key: 'from' | 'to', value?: Stop) {
    if (!value || !usesDeviceAddress(value) || key === target || locating) return null;
    return (
      <PointTools
        key={'tools-' + key}
        db={db}
        role={key === 'from' ? 'board' : 'alight'}
        point={value}
        pace={pace}
        open={() => manualPoint(key, value)}
      />
    );
  }
  function compactField(key: 'from' | 'to', stop: Stop) {
    const label = key === 'from' ? 'מוצא' : 'יעד';
    const display = (key === 'from' ? namedFrom : namedTo) ?? stop;
    const located = usesDeviceAddress(stop);
    const detail = stop.corrected
      ? 'סיכה מתוקנת'
      : stop.accuracy
        ? 'דיוק כ־' + stop.accuracy + ' מ׳'
        : 'מיקום חד־פעמי';
    return (
      <Pressable
        style={s.compactField}
        accessibilityRole="button"
        accessibilityLabel={
          'עריכת ' +
          label +
          ' · ' +
          stop.name +
          ' ' +
          stop.code +
          (located ? ' · ' + display.name + ' · ' + detail : '')
        }
        onPress={() => {
          clear(true);
          setTarget(key);
        }}
      >
        <Feather name={key === 'from' ? 'circle' : 'map-pin'} size={14} color={c.accentText} />
        <View style={s.grow}>
          <Text style={s.compactText} numberOfLines={located ? 2 : 1}>
            {display.name}
          </Text>
          {located && <Text style={s.small}>{detail}</Text>}
        </View>
      </Pressable>
    );
  }
  function summary(a: Stop, b: Stop) {
    return (
      <View style={s.compactPanel}>
        <View style={s.grow}>
          {compactField('from', a)}
          {compactField('to', b)}
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="היפוך כיוון"
          hitSlop={5}
          onPress={() => {
            clear();
            setFrom(b);
            setTo(a);
          }}
          style={{ minHeight: 44, minWidth: 32, alignItems: 'center', justifyContent: 'center' }}
        >
          <Feather name="repeat" size={18} color={c.text2} />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="עריכת חיפוש"
          style={s.editButton}
          onPress={() => {
            setForm(true);
            scroll.current?.scrollTo({ y: 0, animated: false });
          }}
        >
          <Text style={s.walkLabel}>
            {prefs.arriveBy ? 'עד ' : ''}
            {q.localDay(at) === q.localDay(q.now()) ? 'היום' : displayDate(q.localDay(at)).slice(0, 5)} ·{' '}
            {q.clock(at)}
          </Text>
          <View style={s.strip}>
            <Feather name="edit-2" color={c.onAccentSoft} size={13} />
            <Text style={s.walkLabel}>עריכה</Text>
          </View>
        </Pressable>
      </View>
    );
  }
  if (guided)
    return (
      <Companion
        db={db}
        {...guided}
        key={guided.trip.key}
        tips={meta && { db, meta, choices: { pace, avoidStairs: prefs.avoidStairs } }}
        close={() => guide(undefined)}
        replace={(trip, first) => guide({ ...guided, trip, first })}
        reroute={(point) => {
          setFrom(point);
          setTo(to ?? guided.to);
          fix(undefined);
          setTime(q.now());
          update({});
          setOrder('best');
          setPace('normal');
          setDirect(false);
          setWithRail(false);
          setForm(false);
          clear();
          guide(undefined);
        }}
      />
    );
  const header = (
    <>
      {manual && (
        <EndpointPicker
          db={db}
          role={manual.target === 'from' ? 'board' : 'alight'}
          addresses={addresses}
          seed={manual.seed}
          pace={pace}
          close={() => pin(undefined)}
          choose={(p) => {
            pin(undefined);
            const prior = manual.target === 'from' ? from : to;
            if (prior === p && usesDeviceAddress(p)) return;
            if (manual.target === 'from' && target === 'to' && usesDeviceAddress(p) && p.id !== to?.id) {
              setFrom(p);
              changePosition((v) => v + 1);
              return;
            }
            choose(p, manual.target);
          }}
        />
      )}
      <View style={aside}>
        <ScheduleControl key={source?.name} source={source} lastDay={meta?.lastDay} firstDay={meta?.firstDay} today={q.localDay(time)} active={active} />
      </View>
      <Message busy={!meta} error={bad} />
      {meta && !valid && (
        <Text style={s.warning}>
          אין לוח לתאריך שבחרת. תוקף הנתונים מ־{displayDate(meta.firstDay)} עד {displayDate(meta.lastDay)}.
        </Text>
      )}
      {line ? (
        <RouteStops
          db={db}
          meta={meta}
          time={at}
          departure={departure}
          {...line}
          choose={choose}
          back={() => setLine(undefined)}
        />
      ) : (
        <>
          <View style={[s.tabs, aside]}>
            {(['home', 'plan', 'station', 'line'] as const).map((v, i) => (
              <Pressable
                key={v}
                accessibilityRole="tab"
                accessibilityState={{ selected: view === v }}
                onPress={() => change(v)}
                style={[s.tab, view === v && s.active]}
              >
                <Text style={[s.tabLabel, view === v && s.activeLabel]}>
                  {['בית', 'מסלול', 'תחנות', 'קווים'][i]}
                </Text>
              </Pressable>
            ))}
          </View>
          {compact && from && to && (
            <>
              {summary(from, to)}
              {locationTools('from', from)}
              {locationTools('to', to)}
              {notice}
            </>
          )}
          {plan && !editing && !compact && <Alerts />}
          {plan && !editing && !compact && (
            <SavedTrips
              db={db}
              from={from}
              to={to}
              apply={(a, b) => {
                clear();
                setFrom(a);
                setTo(b);
                setForm(false);
              }}
            />
          )}
          {plan && !editing && !compact && (
            <RequestBox
              key={tripSession}
              reset={partial ? undefined : newTrip}
              db={db}
              apply={(a, b, v) => {
                clear();
                setFrom(a);
                setTo(b);
                update({ arriveBy: v.arriveBy });
                fix(v.at);
                setOrder('best');
                setDirect(v.direct);
                setPace(v.noWalk ? 'none' : 'normal');
                setWithRail(v.railOnly);
                setRailKind('all');
                setForm(false);
              }}
            />
          )}
          {plan && !compact && (
            <View style={s.card}>
              <View style={target === 'to' && aside}>{endpoint('from', from)}</View>
              <View style={aside}>{locationTools('from', from)}</View>
              {from?.current && !usesDeviceAddress(from) && !editing && (
                <NearbySummary db={db} point={from} role="board" pace={pace} />
              )}
              {!editing && notice}
              <View style={target === 'from' && aside}>{endpoint('to', to)}</View>
              <View style={aside}>{locationTools('to', to)}</View>
              {partial && !editing && (
                <View style={s.wrap}>
                  <Action label="נסיעה חדשה" icon="plus" on onPress={newTrip} />
                </View>
              )}
              {to?.current && !usesDeviceAddress(to) && !editing && (
                <NearbySummary db={db} point={to} role="alight" pace={pace} />
              )}
              {!editing && (
                <>
                  <View style={s.tabs}>
                    {(['כל המסלולים', 'עם רכבת'] as const).map((label, i) => (
                      <Pressable
                        key={label}
                        accessibilityRole="tab"
                        accessibilityState={{ selected: withRail === (i === 1) }}
                        onPress={() => {
                          setWithRail(i === 1);
                          setRailKind('all');
                        }}
                        style={[s.tab, withRail === (i === 1) && s.active]}
                      >
                        <Text style={[s.tabLabel, withRail === (i === 1) && s.activeLabel]}>{label}</Text>
                      </Pressable>
                    ))}
                  </View>
                  {departure}
                  <View style={s.wrap}>
                    {from && to && (
                      <Action
                        icon="repeat"
                        label="היפוך כיוון"
                        onPress={() => {
                          clear();
                          setFrom(to);
                          setTo(from);
                        }}
                      />
                    )}
                    <Action
                      icon={direct ? 'check-square' : 'square'}
                      label="ישיר בלבד"
                      on={direct}
                      onPress={() => setDirect(!direct)}
                    />
                    <Action
                      icon="navigation"
                      label={pace === 'none' ? 'ללא הליכה' : pace === 'slow' ? 'הליכה נינוחה' : 'הליכה'}
                      on={optionsOpen || pace !== 'normal'}
                      onPress={() => setOptionsOpen(!optionsOpen)}
                    />
                  </View>
                  {optionsOpen && (
                    <View style={s.transfer}>
                      <Text style={s.title}>הליכה בין תחנות</Text>
                      <View style={s.wrap}>
                        {(
                          [
                            ['normal', 'רגילה'],
                            ['slow', 'נינוחה'],
                            ['none', 'ללא הליכה'],
                          ] as const
                        ).map(([key, label]) => (
                          <Action
                            key={key}
                            label={label}
                            on={pace === key}
                            onPress={() => {
                              setPace(key);
                              setOptionsOpen(false);
                            }}
                          />
                        ))}
                      </View>
                      <Text style={s.small}>
                        רגילה לפי 70 מטר לדקה, נינוחה לפי 50. ״ללא הליכה״ מחפש בתחנות שבחרת ומאפשר החלפה באותה
                        תחנה.
                      </Text>
                    </View>
                  )}
                  {from && to && (
                    <Action
                      icon="check"
                      label="הצגת מסלולים"
                      on
                      onPress={() => {
                        setForm(false);
                        setOptionsOpen(false);
                        clear();
                      }}
                    />
                  )}
                </>
              )}
            </View>
          )}
          {home && assign && (
            <View style={s.card}>
              <View style={s.between}>
                <Text style={s.highlight}>{assign === 'home' ? 'איפה הבית?' : 'איפה העבודה?'}</Text>
                <Pressable onPress={cancelEdit} accessibilityRole="button" style={s.cancel}>
                  <Text style={s.actionLabel}>ביטול</Text>
                </Pressable>
              </View>
              {here.point && (
                <View style={s.wrap}>
                  <Action icon="crosshair" label="המיקום הנוכחי שלי" onPress={() => savePlace(assign, here.point)} />
                </View>
              )}
              {searchBox(assign === 'home' ? 'בית' : 'עבודה')}
            </View>
          )}
          {home && !assign && !!warning && <Text style={s.warning}>{warning}</Text>}
          {home && !assign && meta && (
            <Home
              db={db}
              meta={meta}
              time={time}
              active={active}
              places={places}
              stops={favorites}
              here={here}
              search={() => {
                newTrip();
                if (here.point) setFrom(here.point);
                setTarget('to');
              }}
              assign={(key) => {
                clear();
                setAssign(key);
              }}
              remove={(key) => savePlace(key)}
              addStop={() => change('station')}
              openStop={(stop) => {
                change('station');
                setStation(stop);
                visit(true);
              }}
              openTrip={(from, to) => {
                newTrip();
                setFrom(from);
                setTo(to);
                changePosition((v) => v + 1);
              }}
            />
          )}
          {!plan && !home && notice}
          {home ? null : !plan && (pick || view === 'line') ? (
            searchBox()
          ) : (
            <>
              {!plan && station && (
                <View style={s.card}>
                  <Text style={s.heading}>{station.name}</Text>
                  <Text style={s.detail}>{stopText(station)}</Text>
                  <View style={s.wrap}>
                    <Action
                      icon="map-pin"
                      label="מסלול מכאן"
                      on
                      onPress={() => {
                        change('plan');
                        setFrom(station);
                        setTo(undefined);
                        setTarget('to');
                      }}
                    />
                    {ready && (
                      <Action
                        icon="star"
                        label={isFav ? 'שמור' : 'שמירה'}
                        on={isFav}
                        onPress={() => favorite(station)}
                      />
                    )}
                    <Action icon="search" label="חיפוש" onPress={() => change('station')} />
                  </View>
                </View>
              )}
              {!plan && departure}
              {valid && meta && !plan && station && (
                <Departures
                  db={db}
                  meta={meta}
                  from={station}
                  time={at}
                  now={fixed === undefined}
                  active={active}
                  open={(ride) => showLine({ ride })}
                />
              )}
            </>
          )}
        </>
      )}
    </>
  );
  return (
    <ScrollView
      ref={scroll}
      style={s.page}
      contentContainerStyle={[
        s.content,
        compact && s.compactContent,
        keyboard > 0 && { paddingBottom: 38 + keyboard },
      ]}
      stickyHeaderIndices={compact ? [1] : undefined}
      keyboardShouldPersistTaps="handled"
    >
      <View
        style={{ gap: compact ? 9 : 15 }}
        onLayout={({ nativeEvent: { layout } }) => { headerEnd.current = layout.y + layout.height; }}
      >
        {header}
      </View>
      {compact && (
        <View testID="trip-toolbar">
          <View style={s.toolbar}>
            {canSearch && (
              <>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="סינון מסלולים"
                  accessibilityValue={{ text: filterText }}
                  accessibilityState={{ expanded: menu === 'filter' }}
                  onPress={() => setMenu(menu === 'filter' ? null : 'filter')}
                  style={[s.tool, (withRail || direct || menu === 'filter') && s.selected]}
                >
                  <Text style={s.toolText}>{filterText}</Text>
                  <Feather name="chevron-down" size={13} color={c.muted} />
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="מיון מסלולים"
                  accessibilityValue={{ text: q.planOrders[order] }}
                  accessibilityState={{ expanded: menu === 'order' }}
                  onPress={() => setMenu(menu === 'order' ? null : 'order')}
                  style={[s.tool, menu === 'order' && s.selected]}
                >
                  <Text style={s.toolText}>{q.planOrders[order]}</Text>
                  <Feather name="chevron-down" size={13} color={c.muted} />
                </Pressable>
              </>
            )}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="נסיעה חדשה"
              accessibilityHint="מנקה את המסלול והשעה, ושומר על הנסיעות השמורות"
              onPress={newTrip}
              style={({ pressed }) => [s.tool, s.newTripButton, pressed && s.pressed]}
            >
              <Feather name="plus" size={15} color={c.onAccent} />
              <Text style={[s.toolText, s.newTripLabel]}>נסיעה חדשה</Text>
            </Pressable>
          </View>
        </View>
      )}
      {valid &&
        meta &&
        compact &&
        from &&
        to &&
        ((from.current || to.current) && pace === 'none' ? (
          <View style={s.section}>
            <Text style={s.detail}>
              כדי לתכנן מכתובת או ממיקום יש לאפשר הליכה לתחנה או לבחור תחנה ידנית.
            </Text>
            <Action label="אפשר הליכה" icon="navigation" onPress={() => setPace('normal')} />
          </View>
        ) : (
          <TripResults
            key={positionVersion}
            active={active}
            homeward={!!places.home && q.metersBetween(places.home, to) <= 250}
            menu={menu}
            setMenu={setMenu}
            chosen={fixed}
            prefs={prefs}
            update={update}
            namedFrom={namedFrom ?? from}
            namedTo={namedTo ?? to}
            startTrip={(trip) => guide({ trip, from: namedFrom ?? from, to: namedTo ?? to })}
            returnTrip={(trip, selectedReturn) => {
              clear();
              setFrom(to);
              setTo(from);
              setForm(!selectedReturn);
              fix(selectedReturn?.leave ?? Math.ceil(trip.reach / 60) * 60 + 3600);
              update({ ...prefs, arriveBy: false, extended: selectedReturn ? true : prefs.extended });
              setOrder('best');
              scroll.current?.scrollTo({ y: 0, animated: false });
            }}
            db={db}
            meta={meta}
            from={from}
            to={to}
            time={at}
            direct={direct}
            pace={pace}
            railOnly={withRail}
            kind={railKind}
            filter={(kind) => {
              setWithRail(kind !== null);
              setRailKind(kind ?? 'all');
            }}
            changeDirect={() => setDirect(!direct)}
            order={order}
            changeOrder={setOrder}
            selections={selections}
            showAll={showAll}
            setShowAll={setShowAll}
            selectSchedule={(key, choice) => setSelections((old) => new Map(old).set(key, choice))}
            useStops={(a, b) => {
              clear();
              setFrom(a);
              setTo(b);
            }}
            open={(ride) => showLine({ ride })}
          />
        ))}
      {plan && !editing && !line && from && to && pace !== 'none' && (
        <Text style={s.footer}>
          אומדני הליכה לפי © OpenStreetMap contributors · ODbL 1.0{'\n'}openstreetmap.org/copyright
        </Text>
      )}
      {meta && (
        <Text style={s.footer}>
          משרד התחבורה · שעון ישראל · עד {displayDate(meta.lastDay)}
          {'\n'}שעות בלי סימון ״זמן אמת״ הן לפי הלוח, בלי עיכובים וביטולים.{'\n'}זמן אמת הוא אומדן שלנו לפי מיקום האוטובוסים מהסדנא לידע ציבורי. המיקום והחיפושים שלך לא נשלחים לשם.{'\n'}{version}
        </Text>
      )}
      <LocationDiagnostics link />
      <Notices />
    </ScrollView>
  );
}
