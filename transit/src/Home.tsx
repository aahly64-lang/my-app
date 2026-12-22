import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Feather from '@expo/vector-icons/Feather';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { useTheme, useThemedStyles } from '../../src/theme';
import { styles } from './styles';
import * as q from './queries';
import { acquirePosition, bounded, positionMessage, readGrant } from './Position';
import { begin } from './PositionLog';
import { rideMode } from './ItineraryCard';
import { fareText, tripFare } from './Fares';
import { isLast, lastLine, lastMatters, lastTrip, lastWhen } from './Plans';
import {
  failureText,
  liveKey,
  liveWindow,
  matchRides,
  maxLate,
  missingRides,
  missingText,
  rideRoutes,
  stationRows,
  type StationRow,
} from './Live';
import { useLive } from './useLive';
import { useRead } from './useRead';

export type PlaceKey = 'home' | 'work';
export type Places = Partial<Record<PlaceKey, q.Stop>>;
const placesKey = 'transit.places.v1';
const placeKeys: PlaceKey[] = ['home', 'work'];
const placeText = {
  home: { name: 'בית', go: 'הביתה', icon: 'home' },
  work: { name: 'עבודה', go: 'לעבודה', icon: 'briefcase' },
} as const;

/** Places stay on the phone. A stop is read again, because its details change with the timetable. */
export async function loadPlaces(db: q.Reader): Promise<Places> {
  const saved: Places = JSON.parse((await AsyncStorage.getItem(placesKey)) || '{}');
  const found: Places = {};
  for (const key of placeKeys) {
    const place = saved[key];
    if (!place || !Number.isFinite(place.lat) || !Number.isFinite(place.lon)) continue;
    const [stop] = place.current ? [place] : await q.getStops(db, [place.id]);
    found[key] = stop && stop.code === place.code ? stop : q.addressPoint(place.name, place.lat, place.lon);
  }
  return found;
}
export const storePlaces = (places: Places) => AsyncStorage.setItem(placesKey, JSON.stringify(places));

const positionAge = 3 * 60 * 1000;
export type Here = { point?: q.Stop; busy: boolean; allowed?: boolean; message: string; locate: () => void };
/** One position for this tab. It never opens a permission dialog by itself. */
export function useHere(db: q.Reader, on: boolean, needed: boolean): Here {
  const [point, setPoint] = useState<q.Stop>(),
    [busy, wait] = useState(false),
    [allowed, allow] = useState<boolean>(),
    [message, show] = useState('');
  const taken = useRef(0),
    token = useRef(0);
  const locate = useCallback(async () => {
    const mine = ++token.current;
    const live = () => mine === token.current;
    wait(true);
    show('');
    try {
      const { coords } = await acquirePosition(live, undefined, begin('origin'));
      if (!live()) return;
      taken.current = Date.now();
      allow(true);
      setPoint(q.locationPoint(coords.latitude, coords.longitude, coords.accuracy));
    } catch (e) {
      if (live()) show(positionMessage(e));
    } finally {
      if (live()) wait(false);
    }
  }, []);
  useEffect(() => {
    if (!on || !needed) return;
    let current = true;
    if (!taken.current || Math.abs(Date.now() - taken.current) > positionAge)
      readGrant().then((grant) => {
        if (!current) return;
        const granted = grant === 'fine' || grant === 'coarse';
        allow(granted);
        if (granted) void locate();
      });
    return () => {
      current = false;
      token.current++;
      wait(false);
    };
  }, [on, needed, locate, db]);
  return useMemo(() => ({ point, busy, allowed, message, locate }), [point, busy, allowed, message, locate]);
}

const tripRefresh = 5 * 60;
const arrived = 250; // Meters.
type Found = { trips: q.PlannedTrip[]; rides: q.Ride[]; routes: string[] };
function PlaceCard({
  db,
  meta,
  kind,
  place,
  here,
  time,
  active,
  open,
}: {
  db: q.Reader;
  meta: q.Schedule;
  kind: PlaceKey;
  place: q.Stop;
  here: Here;
  time: number;
  active: boolean;
  open: (from: q.Stop, to: q.Stop) => void;
}) {
  const s = useThemedStyles(styles),
    c = useTheme();
  const { point } = here;
  const near = !!point && q.metersBetween(point, place) <= arrived;
  const valid = q.inRange(meta, time);
  const slot = Math.floor(time / tripRefresh);
  const found = useRead<q.PlannedTrip[]>(
    async () => {
      if (!point || near || !valid) return [];
      const { rows } = await bounded(q.searchTrips(db, meta, point, place, q.now()), 25000);
      return q.rankPlans(q.worthwhile(rows), 'best');
    },
    [db, meta, point, place, near, valid, slot],
    0,
    true,
  );
  // Three trips are enough to replace one that turns out to have left early.
  const version = useMemo(() => ({}), [found.value, time]);
  const next = useRead<Found>(
    async () => {
      const trips = (found.value ?? []).filter((p) => p.leave >= time - 60).slice(0, 3);
      const start = q.inRange(meta, time - maxLate) ? time - maxLate : time;
      const lines = await Promise.all(trips.map((p) => q.lineDepartures(db, meta, p.legs[0], start)));
      const near = [...lines.flat(), ...trips.flatMap((p) => p.legs.map((l) => l.ride))].filter(
        (r) => r.depart <= time + liveWindow,
      );
      const rides = [...new Map(near.map((r) => [liveKey(r), r])).values()];
      return { trips, rides, routes: await rideRoutes(db, rides) };
    },
    [db, meta, place, version],
    0,
    true,
  ).value;
  const { board } = useLive(next?.routes ?? [], active);
  const liveVersion = useMemo(() => ({}), [board, next]);
  const live = useRead(
    async () => {
      if (!board || !next) return;
      const now = q.now();
      return {
        calls: await matchRides(db, board, next.rides, now),
        missing: await missingRides(db, board, next.rides, now),
      };
    },
    [db, place, liveVersion],
    0,
    true,
  ).value;
  const ready = !!found.value?.length;
  const last = useRead(
    async () => (ready && point ? lastTrip(db, meta, point, place, q.now()) : undefined),
    [db, meta, point, place, ready, Math.floor(time / 3600)],
    0,
    true,
  ).value;
  const callOf = (p: q.PlannedTrip) => (board ? live?.calls.get(liveKey(p.legs[0].ride)) : undefined);
  const leaveAt = (p: q.PlannedTrip) => {
    const call = callOf(p);
    return call ? call.eta - p.beforeMinutes * 60 : p.leave;
  };
  const trip = next?.trips.find((p) => !callOf(p)?.gone && leaveAt(p) >= time - 60);
  const call = trip && callOf(trip);
  const leave = trip && leaveAt(trip);
  const absent = trip && board && live?.missing.get(liveKey(trip.legs[0].ride));
  const fare = trip && tripFare(trip.legs);
  const price = fare && (fare.dated ? 'מ־' : '') + fareText(fare);
  const ending =
    trip && last?.trip && lastMatters(last, time)
      ? trip.leave >= last.trip.leave
        ? isLast + lastWhen(last)
        : lastLine({ ...last, trip: last.trip }, time)
      : '';
  const text = placeText[kind];
  const wait =
    leave === undefined
      ? ''
      : leave - time > 3600
        ? 'ב־' + q.clock(leave, time)
        : leave <= time + 30
          ? 'עכשיו'
          : q.scheduledWait(leave, time) || 'עכשיו';
  const first = trip?.legs[0];
  const problem = !valid
    ? 'אין לוח זמנים להיום. צריך לעדכן את הלוח.'
    : near
      ? 'המקום הזה ממש לידך.'
      : found.error
        ? 'החיפוש נכשל. לחיצה תפתח חיפוש מלא.'
        : found.value && next && !trip
          ? 'לא נמצאה נסיעה בשעות הקרובות. לחיצה תפתח חיפוש מלא.'
          : '';
  return (
    <Pressable
      testID={'place-' + kind}
      accessibilityRole="button"
      accessibilityLabel={[
        text.go,
        place.name,
        trip && 'יציאה ' + wait,
        trip && 'הגעה ' + q.clock(trip.reach, time),
        trip && trip.legs.map((l) => rideMode(l.ride, c.dark).name + ' ' + l.ride.line).join(', '),
        absent && missingText(absent, time),
        ending,
        price && 'מחיר ' + price,
        problem,
      ]
        .filter(Boolean)
        .join(', ')}
      disabled={!point}
      onPress={() => point && open(point, place)}
      style={({ pressed }) => [s.placeCard, pressed && s.pressed]}
    >
      <View style={s.strip}>
        <View style={s.placeIcon}>
          <Feather name={text.icon} size={19} color={c.onAccentSoft} />
        </View>
        <View style={s.grow}>
          <Text style={s.title}>{text.go}</Text>
          <Text style={s.small} numberOfLines={1}>
            {place.name}
          </Text>
        </View>
        {!!price && (
          <Text testID="fare" style={s.fare}>
            {price}
          </Text>
        )}
        {!!point && <Feather name="chevron-left" size={18} color={c.muted} />}
      </View>
      {trip && first ? (
        <>
          <View style={s.wrap}>
            <Text style={s.leave}>
              יציאה <Text style={call && s.liveTime}>{wait}</Text>
            </Text>
            <Text style={s.small}>הגעה {q.clock(trip.reach, time)}</Text>
          </View>
          <View style={s.wrap}>
            {trip.legs.map((leg, i) => (
              <React.Fragment key={i}>
                {i > 0 && <Feather name="chevron-left" size={15} color={c.muted} />}
                <LinePill ride={leg.ride} />
              </React.Fragment>
            ))}
            <Text style={s.small}>
              עלייה ב־
              <Text style={call && s.liveTime}>{q.clock(call?.eta ?? first.ride.depart, time)}</Text>
              {call ? '' : ' · לפי הלוח'}
            </Text>
          </View>
          {!!absent && <Text style={s.notice}>{missingText(absent, time)}</Text>}
          {!!ending && (
            <Text testID="last-trip" style={s.notice}>
              {ending}
            </Text>
          )}
        </>
      ) : problem ? (
        <Text style={s.detail}>{problem}</Text>
      ) : point ? (
        <View style={s.strip}>
          <ActivityIndicator color={c.accentText} />
          <Text style={s.detail}>מחפש את הנסיעה הטובה ביותר…</Text>
        </View>
      ) : null}
    </Pressable>
  );
}

function LinePill({ ride, fixed }: { ride: q.Ride; fixed?: boolean }) {
  const s = useThemedStyles(styles),
    c = useTheme();
  const m = rideMode(ride, c.dark);
  return (
    <View style={[s.routePill, { backgroundColor: m.bg }, fixed && s.boardPill]}>
      <Icon name={m.icon} size={16} color={m.color} />
      <Text style={[s.routeNumber, { color: m.color }]}>{ride.line || m.name}</Text>
    </View>
  );
}

const shownRows = 3;
function StopCard({
  db,
  meta,
  stop,
  meters,
  time,
  active,
  open,
}: {
  db: q.Reader;
  meta: q.Schedule;
  stop: q.Stop;
  meters?: number;
  time: number;
  active: boolean;
  open: () => void;
}) {
  const s = useThemedStyles(styles),
    c = useTheme();
  const valid = q.inRange(meta, time);
  // The list covers hours, so it is read rarely. Live times are matched once a minute, when the
  // positions change.
  const slot = Math.floor(time / tripRefresh);
  const planned = useRead(
    async () => (valid ? q.departures(db, meta, stop.id, time) : []),
    [db, meta, stop.id, valid, slot],
    0,
    true,
  );
  const routes = useRead(() => q.stopRoutes(db, stop.id), [db, stop.id]).value;
  const { board, error } = useLive(routes ?? [], active && valid);
  const version = useMemo(() => ({}), [planned.value, board]);
  const merged = useRead(
    async () =>
      planned.value && board?.size
        ? stationRows(db, meta, stop.id, time, planned.value, board, q.now())
        : undefined,
    [db, meta, stop.id, version],
    0,
    true,
  ).value;
  const rows = (
    (board ? merged : undefined) ?? planned.value?.map((ride): StationRow => ({ ride }))
  )
    ?.filter((r) => (r.live?.eta ?? r.ride.atStop) >= time - 30)
    .slice(0, shownRows);
  const info = [
    stop.code && 'תחנה ' + stop.code,
    meters === undefined ? stop.city : meters < 1000 ? meters + ' מ׳ ממך' : (meters / 1000).toFixed(1) + ' ק״מ ממך',
  ].filter(Boolean);
  return (
    <Pressable
      testID="home-stop"
      accessibilityRole="button"
      accessibilityHint="פתיחת לוח התחנה"
      onPress={open}
      style={({ pressed }) => [s.placeCard, pressed && s.pressed]}
    >
      <View style={s.strip}>
        <Feather name="star" size={18} color={c.accentText} />
        <View style={s.grow}>
          <Text style={s.title}>{stop.name}</Text>
          <Text style={s.small}>{info.join(' · ')}</Text>
        </View>
        <Feather name="chevron-left" size={18} color={c.muted} />
      </View>
      {!rows && !planned.error && <ActivityIndicator color={c.accentText} />}
      {planned.error && <Text style={s.detail}>לוח התחנה לא נקרא.</Text>}
      {rows?.length === 0 && (
        <Text style={s.detail}>{valid ? 'אין יציאות בשש השעות הקרובות.' : 'אין לוח זמנים להיום.'}</Text>
      )}
      {rows?.map(({ ride, live, missing }) => {
        const at = live?.eta ?? ride.atStop;
        const soon = at - time <= 3600 ? q.scheduledWait(at, time) || 'עכשיו' : '';
        return (
          <View key={liveKey(ride)} style={s.homeRow}>
            <LinePill ride={ride} fixed />
            <View style={s.grow}>
              <Text style={s.detail} numberOfLines={1}>
                {ride.head ? 'לכיוון ' + ride.head : ride.agency}
              </Text>
              {missing !== undefined && <Text style={s.small}>{missingText(missing, time)}</Text>}
            </View>
            <Text style={[s.homeTime, live && s.liveTime]}>{live && soon ? soon : q.clock(at, time)}</Text>
          </View>
        );
      })}
      {!!error && <Text style={s.small}>{failureText(error)}</Text>}
    </Pressable>
  );
}

function AddCard({
  icon,
  title,
  detail,
  label,
  add,
  remove,
}: {
  icon: React.ComponentProps<typeof Feather>['name'];
  title: string;
  detail: string;
  label: string;
  add: () => void;
  remove?: () => void;
}) {
  const s = useThemedStyles(styles),
    c = useTheme();
  return (
    <View style={s.placeCard}>
      <View style={s.strip}>
        <View style={s.placeIcon}>
          <Feather name={icon} size={19} color={c.onAccentSoft} />
        </View>
        <View style={s.grow}>
          <Text style={s.title}>{title}</Text>
          <Text style={s.small}>{detail}</Text>
        </View>
        {remove && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={'הסרת ' + title}
            onPress={remove}
            style={({ pressed }) => [s.action, pressed && s.pressed]}
          >
            <Feather name="trash-2" size={16} color={c.text} />
          </Pressable>
        )}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={label + ' ' + title}
          onPress={add}
          style={({ pressed }) => [s.action, s.active, pressed && s.pressed]}
        >
          <Feather name={remove ? 'edit-2' : 'plus'} size={15} color={c.onAccent} />
          <Text style={[s.actionLabel, s.activeLabel]}>{label}</Text>
        </Pressable>
      </View>
    </View>
  );
}

const shownStops = 4;
export function Home({
  db,
  meta,
  time,
  active,
  places,
  stops,
  here,
  search,
  assign,
  remove,
  addStop,
  openStop,
  openTrip,
}: {
  db: q.Reader;
  meta: q.Schedule;
  time: number;
  active: boolean;
  places: Places;
  stops: q.Stop[];
  here: Here;
  search: () => void;
  assign: (key: PlaceKey) => void;
  remove: (key: PlaceKey) => void;
  addStop: () => void;
  openStop: (stop: q.Stop) => void;
  openTrip: (from: q.Stop, to: q.Stop) => void;
}) {
  const s = useThemedStyles(styles),
    c = useTheme();
  const [editing, edit] = useState(false);
  const { point } = here;
  const saved = placeKeys.filter((k) => places[k]);
  const list = useMemo(() => {
    const rows = stops.map((stop) => ({ stop, meters: point && q.metersBetween(point, stop) }));
    return point ? rows.sort((a, b) => a.meters! - b.meters!) : rows;
  }, [stops, point]);
  return (
    <View style={s.section}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="לאן נוסעים?"
        onPress={search}
        style={({ pressed }) => [s.homeSearch, pressed && s.pressed]}
      >
        <Feather name="search" size={21} color={c.accentText} />
        <Text style={s.homeSearchText}>לאן נוסעים?</Text>
      </Pressable>
      <View style={s.between}>
        <Text style={s.homeHeading}>{saved.length ? 'נסיעות מהמיקום שלך' : 'המקומות שלך'}</Text>
        {!!saved.length && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={editing ? 'סיום עריכה' : 'עריכת המקומות'}
            onPress={() => edit(!editing)}
            hitSlop={12}
            style={s.strip}
          >
            <Feather name={editing ? 'check' : 'edit-2'} size={14} color={c.accentText} />
            <Text style={s.homeLink}>{editing ? 'סיום' : 'עריכה'}</Text>
          </Pressable>
        )}
      </View>
      {!!saved.length && !point && (
        <View style={s.section}>
          {here.busy ? (
            <View style={s.strip}>
              <ActivityIndicator color={c.accentText} />
              <Text style={s.detail}>מאתר את המיקום שלך…</Text>
            </View>
          ) : (
            here.allowed !== undefined && (
              <>
                <Text style={s.detail}>
                  {here.message || 'כדי לראות מתי לצאת, האפליקציה צריכה לדעת איפה הטלפון נמצא.'}
                </Text>
                <View style={s.wrap}>
                  <Pressable
                    accessibilityRole="button"
                    onPress={here.locate}
                    style={({ pressed }) => [s.gpsButton, pressed && s.pressed]}
                  >
                    <Feather name="crosshair" size={17} color={c.onAccentSoft} />
                    <Text style={s.gpsText}>{here.message ? 'ניסיון נוסף' : 'איתור המיקום שלי'}</Text>
                  </Pressable>
                </View>
              </>
            )
          )}
        </View>
      )}
      {placeKeys.map((key) => {
        const place = places[key];
        const text = placeText[key];
        return place && !editing ? (
          <PlaceCard
            key={key}
            db={db}
            meta={meta}
            kind={key}
            place={place}
            here={here}
            time={time}
            active={active}
            open={openTrip}
          />
        ) : (
          <AddCard
            key={key}
            icon={text.icon}
            title={text.name}
            detail={place?.name ?? 'כתובת, תחנה או נקודה במפה'}
            label={place ? 'החלפה' : 'הוספה'}
            add={() => assign(key)}
            remove={place && (() => remove(key))}
          />
        );
      })}
      <View style={s.between}>
        <Text style={s.homeHeading}>התחנות שלי</Text>
        {!!list.length && (
          <Pressable accessibilityRole="button" accessibilityLabel="הוספת תחנה" onPress={addStop} hitSlop={12} style={s.strip}>
            <Feather name="plus" size={14} color={c.accentText} />
            <Text style={s.homeLink}>הוספה</Text>
          </Pressable>
        )}
      </View>
      {!list.length && (
        <AddCard
          icon="star"
          title="תחנה קבועה"
          detail="מחפשים תחנה ולוחצים על שמירה. הקווים הבאים יופיעו כאן."
          label="הוספה"
          add={addStop}
        />
      )}
      {list.slice(0, shownStops).map(({ stop, meters }) => (
        <StopCard
          key={stop.id}
          db={db}
          meta={meta}
          stop={stop}
          meters={meters}
          time={time}
          active={active}
          open={() => openStop(stop)}
        />
      ))}
      {list.length > shownStops && (
        <Pressable accessibilityRole="button" onPress={addStop} style={s.action}>
          <Text style={s.actionLabel}>כל התחנות השמורות · {list.length}</Text>
        </Pressable>
      )}
      <Text style={s.small}>
        {list.length || saved.length ? 'שעה ירוקה היא זמן אמת משוער. שעה רגילה היא לפי הלוח. ' : ''}
        המקומות והתחנות נשמרים רק בטלפון שלך.
      </Text>
    </View>
  );
}
