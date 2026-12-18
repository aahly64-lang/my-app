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
import * as Location from 'expo-location';
import { useTheme, useThemedStyles } from '../../src/theme';
import { styles } from './styles';
import { DeparturePicker } from './DeparturePicker';
import * as q from './queries';
import type { Reader, Schedule, Stop, Route, Ride, Journey } from './queries';

type Icon = React.ComponentProps<typeof Feather>['name'];
type Props = { db: Reader; active?: boolean };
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
function useRead<T>(load: () => Promise<T>, deps: React.DependencyList, delay = 0) {
  const [result, set] = useState<{ key?: React.DependencyList; value?: T; error?: boolean }>({});
  useEffect(() => {
    let current = true;

    const token = setTimeout(() => {
      load().then(
        (value) => {
          if (current) set({ key: deps, value });
        },
        () => {
          if (current) set({ key: deps, error: true });
        },
      );
    }, delay);
    return () => {
      current = false;
      clearTimeout(token);
    };
  }, deps);
  // Never show a result from a previous station, date, or direction.
  return deps.every((v, i) => Object.is(v, result.key?.[i])) ? result : {};
}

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
}: {
  title: string;
  sub: string;
  onPress: () => void;
  badge?: string;
  icon?: Icon;
  trail?: string;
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
        <Text style={s.detail}>{sub}</Text>
      </View>
      {!!trail && <Text style={s.time}>{trail}</Text>}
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

function JourneyCard({ item: r, time, open }: { item: Journey; time: number; open: (r: Ride) => void }) {
  const s = useThemedStyles(styles);
  const leg = (ride: Ride, end: number) => (
    <Row
      badge={serviceName(ride)}
      title={towards(ride)}
      sub={q.clock(ride.depart, time) + ' עד ' + q.clock(end, time) + '  ·  ' + agencyName(ride)}
      onPress={() => open(ride)}
    />
  );
  return (
    <View style={s.card}>
      <View style={s.between}>
        <Text style={s.title}>
          {r.change ? 'החלפה אחת' : 'נסיעה ישירה'} · {Math.ceil((r.arrive - r.depart) / 60)} דק׳
        </Text>
        <Text style={s.highlight}>הגעה {q.clock(r.arrive, time)}</Text>
      </View>
      {leg(r, r.change?.at ?? r.arrive)}
      {r.change && (
        <>
          <View style={s.transfer}>
            <Text style={s.small}>
              החלפה באותה תחנה · {Math.floor((r.change.next.depart - r.change.at) / 60)} דק׳ המתנה
            </Text>
            <Text style={s.title}>
              {r.change.name} · {r.change.code}
            </Text>
          </View>
          {leg(r.change.next, r.arrive)}
        </>
      )}
    </View>
  );
}

type Pin = PickPoint & { name: string; code: string; current?: boolean };
type PickPoint = { lat: number; lon: number };
function WalkingStage({
  a,
  b,
  walk,
  role,
  between,
  train = false,
}: {
  a: Pin;
  b: Pin;
  walk?: q.Walk;
  role: 'start' | 'change' | 'end';
  between?: number;
  train?: boolean;
}) {
  const s = useThemedStyles(styles),
    c = useTheme();
  const [failed, fail] = useState(false);
  const air = q.metersBetween(a, b);
  const usesLocation = a.current || b.current;
  const waiting = between != null && walk ? Math.max(0, between - walk.minutes) : null;
  const purpose = role === 'start' ? 'הליכה לתחנת העלייה' : role === 'end' ? 'הליכה עד היעד' : 'הליכה להחלפה';
  async function show() {
    fail(false);
    try {
      await Linking.openURL(q.walkingUrl(a, b));
    } catch {
      fail(true);
    }
  }
  return (
    <View style={s.walk}>
      <View style={s.between}>
        <View style={s.strip}>
          <Feather name="navigation" size={16} color={c.accentText} />
          <Text style={s.highlight}>{purpose}</Text>
        </View>
        {walk && <Text style={s.time}>כ־{walk.minutes} דק׳</Text>}
      </View>
      {role === 'change' && (
        <Text style={s.title}>
          אל {b.name} · {b.code}
        </Text>
      )}
      {walk ? (
        <Text style={s.detail}>
          כ־{walk.meters} מ׳{' '}
          {walk.plaza
            ? b.code === '4170' || b.code === '6109'
              ? 'עד הרחבה ברחוב יפו'
              : 'מרחבת התחנה ברחוב יפו'
            : 'לפי שבילים במפה'}
          {walk.stairs ? ' · כולל מדרגות' : ''}
          {walk.offset ? ' · חיבור משוער לשביל' : ''}
        </Text>
      ) : (
        <Text style={s.detail}>
          {air > 0 ? air + ' מ׳ בקו אווירי · ' : ''}יש לבדוק במפות את דרך ההליכה ואת משכה
        </Text>
      )}
      {between != null && (
        <Text style={s.detail}>
          {between} דק׳ בין הנסיעות
          {waiting != null ? ' · כ־' + waiting + ' דק׳ נותרות להגעה לרציף ולהמתנה' : ''}
        </Text>
      )}
      {walk && <Text style={s.small}>© OpenStreetMap contributors · ODbL</Text>}
      {walk?.plaza && (
        <Text style={s.small}>
          זמן ההליכה כולל את הקטע החיצוני בלבד. בתוך התחנה יש להמשיך לפי השילוט ולבדוק את הרציף.
        </Text>
      )}
      {train && <Text style={s.small}>יש להוסיף זמן למעבר בתוך תחנת הרכבת ולבדיקת הרציף.</Text>}
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={
          usesLocation
            ? 'פתיחת Google Maps עם המיקום שלי'
            : 'מסלול הליכה ב־Google Maps מתחנה ' + a.code + ' לתחנה ' + b.code
        }
        onPress={show}
        style={({ pressed }) => [s.walkButton, pressed && s.pressed]}
      >
        <Feather name="map" size={17} color={c.onAccentSoft} />
        <Text style={s.walkLabel}>
          {usesLocation ? 'פתיחת Google Maps עם המיקום שלי' : 'מסלול הליכה ב־Google Maps'}
        </Text>
        <Feather name="external-link" size={14} color={c.onAccentSoft} />
      </Pressable>
      {failed && (
        <Text accessibilityRole="alert" style={s.warning}>
          לא ניתן לפתוח מפות. אפשר לחפש ידנית את {b.name} ({b.code}).
        </Text>
      )}
    </View>
  );
}

function ConnectionCard({
  option,
  from,
  to,
  time,
  open,
}: {
  option: q.Connection;
  from: Stop;
  to: Stop;
  time: number;
  open: (ride: Ride) => void;
}) {
  const s = useThemedStyles(styles);
  const { start, end, off, on, ride } = option;
  const { at, next } = ride.change;
  const minutes = Math.floor((next.depart - at) / 60);
  const place = (v: { name: string; code: string }) => v.name + (v.code ? ' · ' + v.code : '');
  return (
    <View style={s.card}>
      <View style={s.between}>
        <Text style={s.title}>יציאה {q.clock(ride.depart, time)}</Text>
        <Text style={s.highlight}>הגעה {q.clock(ride.arrive, time)}</Text>
      </View>
      {start.id !== from.id && <WalkingStage a={from} b={start} walk={option.approach} role="start" />}
      <Text style={s.small}>
        {start.id === from.id ? 'עלייה במוצא שבחרת' : 'עלייה בתחנה סמוכה'} · {agencyName(ride)}
      </Text>
      <Row
        badge={serviceName(ride)}
        title={place(start)}
        sub={q.clock(ride.depart, time) + ' · ' + towards(ride)}
        onPress={() => open(ride)}
      />
      <View style={s.transfer}>
        <Text style={s.small}>ירידה ב־{q.clock(at, time)}</Text>
        <Text style={s.title}>{place(off)}</Text>
        {on.id === off.id && <Text style={s.detail}>החלפה באותה תחנה · {minutes} דק׳ המתנה</Text>}
      </View>
      {on.id !== off.id && (
        <WalkingStage
          a={off}
          b={on}
          walk={option.transfer}
          role="change"
          between={minutes}
          train={ride.mode === 2 || next.mode === 2}
        />
      )}
      <Text style={s.small}>עלייה לקו ההמשך · {agencyName(next)}</Text>
      <Row
        badge={serviceName(next)}
        title={place(on)}
        sub={q.clock(next.depart, time) + ' · ' + towards(next)}
        onPress={() => open(next)}
      />
      <Text style={s.small}>{end.id === to.id ? 'ירידה ביעד שבחרת' : 'ירידה בתחנה סמוכה'}</Text>
      <Text style={s.title}>{place(end)}</Text>
      {end.id !== to.id && <WalkingStage a={end} b={to} walk={option.finish} role="end" />}
    </View>
  );
}

const railLabel = (r: Ride) =>
  r.mode === 2 ? 'רכבת ' + r.line : r.agency === 'כרמלית' ? 'כרמלית' : 'רכבת קלה ' + r.line;
function RailCard({
  option,
  from,
  to,
  time,
  open,
}: {
  option: q.RailOption;
  from: Stop;
  to: Stop;
  time: number;
  open: (ride: Ride) => void;
}) {
  const s = useThemedStyles(styles);
  const [show, expand] = useState(false);
  const { legs, train, trainArrival } = option;
  const first = legs[0],
    last = legs[legs.length - 1],
    trainLeg = legs.find((l) => l.ride === train)!;
  const place = (p: Pin) => p.name + (p.code ? ' · ' + p.code : '');
  const title = (r: Ride) => (q.isTrain(r) ? railLabel(r) : 'קו ' + r.line);
  const startElsewhere = first.board.id !== from.id;
  const endElsewhere = last.alight.id !== to.id;
  return (
    <View style={s.card}>
      <View style={s.between}>
        <Text style={s.time}>יציאה {q.clock(first.ride.depart, time)}</Text>
        <Text style={s.highlight}>הגעה {q.clock(last.arrive, time)}</Text>
      </View>
      <Text style={s.detail}>
        {Math.ceil((last.arrive - first.ride.depart) / 60)} דק׳ ·{' '}
        {['נסיעה ישירה', 'החלפה אחת', 'שתי החלפות'][legs.length - 1]}
      </Text>
      <Text style={s.title}>{legs.map((l) => title(l.ride)).join('  ←  ')}</Text>
      <View style={s.transfer}>
        <Text style={s.highlight}>
          {railLabel(train)} · {towards(train)}
        </Text>
        <Text style={s.title}>
          {q.clock(train.depart, time)} · {trainLeg.board.name}
        </Text>
        <Text style={s.title}>
          {q.clock(trainArrival, time)} · {trainLeg.alight.name}
        </Text>
      </View>
      {startElsewhere && (
        <Text style={s.detail}>
          עלייה בתחנה סמוכה · {place(first.board)}
          {from.current ? ' · ' + q.metersBetween(from, first.board) + ' מ׳ בקו אווירי' : ''}
        </Text>
      )}
      {endElsewhere && <Text style={s.detail}>ירידה בתחנה סמוכה · {place(last.alight)}</Text>}
      <View style={s.wrap}>
        <Action
          label={show ? 'סגירת פרטים' : 'פירוט המסלול'}
          icon={show ? 'chevron-up' : 'chevron-down'}
          onPress={() => expand(!show)}
          on={show}
        />
        <Action label="זמני הרכבת" icon="clock" onPress={() => open(train)} />
      </View>
      {show && (
        <>
          {startElsewhere && (
            <WalkingStage
              a={from}
              b={first.board}
              role="start"
              walk={first.before}
              train={first.ride.mode === 2}
            />
          )}
          {legs.map((leg, i) => {
            const prev = legs[i - 1];
            const wait = prev ? Math.floor((leg.ride.depart - prev.arrive) / 60) : 0;
            return (
              <View key={leg.ride.trip + '-' + i} style={s.section}>
                {prev &&
                  (prev.alight.id === leg.board.id ? (
                    <Text style={s.highlight}>החלפה באותה תחנה · {wait} דק׳</Text>
                  ) : (
                    <WalkingStage
                      a={prev.alight}
                      b={leg.board}
                      walk={leg.before}
                      between={wait}
                      role="change"
                      train={prev.ride.mode === 2 || leg.ride.mode === 2}
                    />
                  ))}
                <Row
                  badge={serviceName(leg.ride)}
                  title={agencyName(leg.ride) + ' · ' + towards(leg.ride)}
                  sub={
                    q.clock(leg.ride.depart, time) +
                    ' · עלייה · ' +
                    place(leg.board) +
                    '\n' +
                    q.clock(leg.arrive, time) +
                    ' · ירידה · ' +
                    place(leg.alight)
                  }
                  onPress={() => open(leg.ride)}
                />
              </View>
            );
          })}
          {endElsewhere && (
            <WalkingStage
              a={last.alight}
              b={to}
              role="end"
              walk={option.finish}
              train={last.ride.mode === 2}
            />
          )}
        </>
      )}
    </View>
  );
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
  if (!q.inRange(meta, time + 3 * 3600) || (!visible && !option && !busy)) return null;
  if (option) {
    const tripStart = option.legs[0].ride.depart;
    if (tripStart <= time) return null;
    return (
      <View style={s.section}>
        <Text style={s.highlight}>מועד מאוחר יותר · {displayDate(q.localDay(tripStart))}</Text>
        <RailCard option={option} from={from} to={to} time={tripStart} open={open} />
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

function RailResults({
  db,
  meta,
  time,
  from,
  to,
  open,
  direct,
  pace,
  kind,
  chooseKind,
  chosen,
}: {
  db: Reader;
  meta: Schedule;
  time: number;
  from: Stop;
  to: Stop;
  open: (ride: Ride) => void;
  direct: boolean;
  pace: q.Pace;
  kind: q.RailKind;
  chooseKind: (kind: q.RailKind) => void;
  chosen?: number;
}) {
  const s = useThemedStyles(styles);
  const result = useRead(
    () => q.railPlans(db, meta, from, to, time, direct, pace, kind),
    [db, meta, from, to, time, direct, pace, kind],
  );
  return (
    <View style={s.section}>
      <Text style={s.heading}>מסלולים עם רכבת</Text>
      <View style={s.wrap}>
        {(
          [
            ['all', 'הכול'],
            ['national', 'רכבת ישראל'],
            ['urban', 'רכבת עירונית'],
          ] as const
        ).map(([key, label]) => (
          <Action key={key} label={label} on={kind === key} onPress={() => chooseKind(key)} />
        ))}
      </View>
      <Text style={s.detail}>
        {direct ? 'נסיעות ישירות בלבד.' : 'עד שתי החלפות, עד 45 דק׳ לכל החלפה.'} הגעה לתחנת הירידה בתוך שש
        שעות. הזמנים לפי הלוח המתוכנן.
      </Text>
      <Message
        error={result.error}
        busy={!result.value}
        empty={result.value?.length === 0 ? 'לא נמצא מסלול עם רכבת בתנאים שנבחרו.' : ''}
      />
      {result.value?.length === 0 && (
        <Text style={s.detail}>
          {direct
            ? 'כדי לשלב אוטובוסים, בטלו את ״ישיר בלבד״.'
            : pace === 'none'
              ? 'כדי לעבור בין תחנות, אפשרו הליכה.'
              : 'אפשר לבחור שעה אחרת או לחזור לכל המסלולים.'}
        </Text>
      )}
      {
        <LaterRail
          visible={result.value?.length === 0}
          key={[chosen, kind, pace, direct, from.id, to.id].join('/')}
          db={db}
          meta={meta}
          from={from}
          to={to}
          time={time}
          pace={pace}
          direct={direct}
          kind={kind}
          open={open}
        />
      }
      {result.value?.map((option) => (
        <RailCard
          key={option.legs.map((l) => l.ride.trip + '@' + l.ride.depart).join('/')}
          option={option}
          from={from}
          to={to}
          time={time}
          open={open}
        />
      ))}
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

function ScheduleResults({
  db,
  meta,
  time,
  from,
  to,
  open,
  direct,
  pace,
  useStops,
  railList,
  chosen,
}: {
  db: Reader;
  meta: Schedule;
  time: number;
  from: Stop;
  to?: Stop;
  open: (ride: Ride) => void;
  direct: boolean;
  pace: q.Pace;
  useStops: (start: Stop, end: Stop) => void;
  railList: () => void;
  chosen?: number;
}) {
  const s = useThemedStyles(styles);
  const list = useRead(async () => {
    if (!to) return { departures: await q.departures(db, meta, from.id, time) };
    const trips = from.current || to.current ? [] : await q.plan(db, meta, from.id, to.id, time, !direct);
    const alternatives = trips.length ? [] : await q.nearbyDirect(db, meta, from, to, time, pace);
    const connections =
      direct || trips.length || alternatives.length
        ? []
        : await q.nearbyChanges(db, meta, from, to, time, pace);
    return { trips, alternatives, connections };
  }, [db, meta, time, from, to, direct, pace]);
  // A fast bus itinerary must never suppress a rail search in the default view.
  const rail = useRead(
    () => (to ? q.railPlans(db, meta, from, to, time, direct, pace, 'all') : Promise.resolve([])),
    [db, meta, time, from, to, direct, pace],
  );
  const preview = rail.value?.find((o) => o.train.mode === 2) ?? rail.value?.[0];
  const { departures } = list.value ?? {};
  const sameTrip = (r: Journey) =>
    !!preview &&
    preview.legs.length === (r.change ? 2 : 1) &&
    preview.legs[0].ride.trip === r.trip &&
    preview.legs[0].ride.depart === r.depart &&
    (!r.change || preview.legs[1].ride.trip === r.change.next.trip);
  const trips = list.value?.trips?.filter((r) => !sameTrip(r));
  const alternatives = list.value?.alternatives?.filter((o) => !sameTrip(o.ride));
  const connections = list.value?.connections?.filter((o) => !sameTrip(o.ride));
  const showEmpty =
    !!to && !preview && !!rail.value && trips?.length === 0 && !alternatives?.length && !connections?.length;
  return (
    <View style={s.section}>
      {to && (
        <>
          {preview ? (
            <View style={s.section}>
              <View style={s.between}>
                <Text style={s.heading}>אפשרות עם רכבת</Text>
                <Action label="כל הרכבות" icon="chevron-left" onPress={railList} />
              </View>
              <RailCard
                key={preview.legs.map((l) => l.ride.trip + '@' + l.ride.depart).join('/')}
                option={preview}
                from={from}
                to={to}
                time={time}
                open={open}
              />
            </View>
          ) : rail.error ? (
            <Text style={s.warning}>חיפוש הרכבות נכשל. אפשר לנסות שוב ב״עם רכבת״.</Text>
          ) : !rail.value ? (
            <Text style={s.detail}>מחפש גם מסלולים עם רכבת…</Text>
          ) : (
            <Text style={s.detail}>
              {direct
                ? 'לא נמצאה רכבת ישירה. כדי לשלב אוטובוסים, בטלו את ״ישיר בלבד״.'
                : pace === 'none'
                  ? 'לא נמצאה רכבת ללא מעבר רגלי. אפשר לשנות את הגדרות ההליכה.'
                  : 'לא נמצא מסלול עם רכבת שמסתיים בתוך שש שעות. אפשר לשנות את שעת היציאה או את היום.'}
            </Text>
          )}
          {
            <LaterRail
              visible={rail.value?.length === 0}
              key={[chosen, pace, direct, from.id, to.id].join('/')}
              db={db}
              meta={meta}
              from={from}
              to={to}
              time={time}
              pace={pace}
              direct={direct}
              open={open}
            />
          }
        </>
      )}
      {(!preview || !!trips?.length || !!alternatives?.length || !!connections?.length) && (
        <>
          <Text style={s.heading}>
            {to ? (preview ? 'אפשרויות נוספות' : 'אפשרויות לפי שעת הגעה') : 'יציאות מתוכננות'}
          </Text>
          <Text style={s.detail}>
            {to ? 'שעת ההגעה היא לתחנת הירידה. מוצגות נסיעות שמסתיימות בתוך שש שעות.' : 'בשש השעות הקרובות.'}
          </Text>
        </>
      )}
      <Message
        error={list.error}
        busy={!list.value}
        empty={
          showEmpty
            ? direct
              ? 'אין נסיעה ישירה בין התחנות שבחרת בטווח הזה.'
              : 'אין מסלול מתאים בין התחנות שבחרת בטווח הזה.'
            : departures?.length === 0
              ? 'אין יציאות מהתחנה בשש השעות הקרובות. אפשר לבחור שעה אחרת.'
              : ''
        }
      />
      {!!alternatives?.length && (
        <>
          <Text style={s.heading}>נסיעות ישירות מתחנות סמוכות</Text>
          <Text style={s.detail}>שעת ההגעה היא לתחנת הירידה. בדקו את דרך ההליכה במפות.</Text>
          {alternatives.map(({ start, end, ride, approach, finish }) => (
            <View key={start.id + '-' + end.id} style={s.card}>
              <View style={s.between}>
                <View style={s.badge}>
                  <Text style={s.badgeText}>{serviceName(ride)}</Text>
                </View>
                <Text style={s.title}>יציאה {q.clock(ride.depart, time)}</Text>
                <Text style={s.highlight}>הגעה {q.clock(ride.arrive, time)}</Text>
              </View>
              <Text style={s.detail}>
                {agencyName(ride)} · {towards(ride)}
              </Text>
              {start.id !== from.id && <WalkingStage a={from} b={start} walk={approach} role="start" />}
              <Text style={s.title}>
                עלייה · {start.name} · {start.code}
              </Text>
              <Text style={s.title}>
                ירידה · {end.name} · {end.code}
              </Text>
              {to && end.id !== to.id && <WalkingStage a={end} b={to} walk={finish} role="end" />}
              <Action label="בחירת התחנות האלה" icon="check" on onPress={() => useStops(start, end)} />
            </View>
          ))}
        </>
      )}
      {!!connections?.length && to && (
        <>
          <Text style={s.heading}>החלפה אחת · תחנות סמוכות</Text>
          <Text style={s.detail}>
            זמן ההליכה משוער. יש לוודא שהמעבר אפשרי ושנשאר זמן להגיע לרציף. שעת ההגעה היא לתחנת הירידה.
          </Text>
          {connections.map((option) => (
            <ConnectionCard
              key={option.ride.change.next.trip + '-' + option.ride.arrive}
              option={option}
              from={from}
              to={to}
              time={time}
              open={open}
            />
          ))}
        </>
      )}
      {showEmpty && (
        <Text style={s.detail}>
          {pace === 'none'
            ? 'אפשר לאפשר הליכה בין תחנות או לשנות את השעה.'
            : direct
              ? 'אפשר לבטל את הסינון ״ישיר בלבד״ או לשנות את שעת היציאה.'
              : 'אפשר לנסות שעת יציאה אחרת או תחנה בכיוון ההפוך.'}
        </Text>
      )}
      {trips?.map((r, i) => <JourneyCard key={i} item={r} time={time} open={open} />)}
      {!!departures?.length && (
        <View style={s.card}>
          {departures.map((r, i) => (
            <Row
              key={i}
              title={towards(r)}
              sub={agencyName(r)}
              badge={serviceName(r)}
              trail={q.clock(r.depart, time)}
              onPress={() => open(r)}
            />
          ))}
        </View>
      )}
    </View>
  );
}

export default function TransitPane({ db, active = true }: Props) {
  const s = useThemedStyles(styles),
    c = useTheme();
  const [view, setView] = useState<'station' | 'plan' | 'line'>('station');
  const [target, setTarget] = useState<Pick>('station');
  const [input, setInput] = useState('');
  const [station, setStation] = useState<Stop>();
  const [from, setFrom] = useState<Stop>();
  const [to, setTo] = useState<Stop>();
  const [line, setLine] = useState<{ route?: Route; ride?: Ride }>();
  const [direct, setDirect] = useState(false);
  const [withRail, setWithRail] = useState(false);
  const [positionVersion, changePosition] = useState(0);
  const [railKind, setRailKind] = useState<q.RailKind>('all');
  const [mode, setMode] = useState<q.Mode>('any');
  const [visible, setVisible] = useState(32);
  useEffect(() => setVisible(32), [mode, target, view, input]);
  const [pace, setPace] = useState<q.Pace>('normal');
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [time, setTime] = useState(q.now);
  const [fixed, fix] = useState<number>();
  const [favorites, save] = useState<Stop[]>([]);
  const [ready, loaded] = useState(false);
  const [busy, saving] = useState(false);
  const [locating, locate] = useState(false);
  const [settings, setSettings] = useState(false);
  const [local, setLocal] = useState<Station[]>();
  const [warning, notify] = useState('');
  const scroll = useRef<ScrollView>(null);
  const request = useRef(0);
  const { value: meta, error: bad } = useRead(() => q.metadata(db), [db]);
  const at = fixed ?? time;
  const valid = meta && q.inRange(meta, at);
  const plan = view === 'plan';
  const departure = meta ? (
    <DeparturePicker
      meta={meta}
      at={at}
      live={fixed === undefined}
      change={(seconds) => {
        setTime(q.now());
        fix(seconds);
      }}
    />
  ) : null;
  const editing = plan && target !== 'station';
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
    setSettings(false);
    setInput('');
    setMode('any');
    notify('');
    if (!keepKeyboard) Keyboard.dismiss();
    scroll.current?.scrollTo({ y: 0, animated: false });
  }, []);
  const cancelEdit = useCallback(() => {
    setTarget('station');
    clear();
  }, [clear]);
  const goBack = useCallback(() => {
    if (line) {
      setLine(undefined);
      return true;
    }
    if (editing) {
      cancelEdit();
      return true;
    }
    if (input || local || locating || mode !== 'any') {
      clear();
      return true;
    }
    if (view === 'station' && station) {
      setStation(undefined);
      clear();
      return true;
    }
    if (view !== 'station') {
      setView('station');
      setTarget('station');
      clear();
      return true;
    }
    return false;
  }, [line, editing, cancelEdit, input, local, locating, mode, view, station, clear]);
  useEffect(() => {
    if (!active) return;
    const h = BackHandler.addEventListener('hardwareBackPress', goBack);
    return () => h.remove();
  }, [active, goBack]);

  function change(next: typeof view) {
    clear();
    setLine(undefined);
    setView(next);
    setTarget('station');
    if (next === 'station') setStation(undefined);
  }
  function choose(stop: Stop) {
    const key = plan && !line ? target : 'station';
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
    } else if (key === 'from') setFrom(stop);
    else setTo(stop);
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
    locate(true);
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (token !== request.current) return;
      if (!permission.granted) {
        setSettings(permission.canAskAgain === false);
        notify('אין הרשאת מיקום. אפשר לאפשר גישה בעת השימוש או להזין תחנה ידנית.');
        return;
      }
      const enabled = await Location.hasServicesEnabledAsync();
      if (token !== request.current) return;
      if (!enabled) {
        notify('שירותי המיקום כבויים. הפעילו מיקום בטלפון ונסו שוב, או בחרו תחנה ידנית.');
        return;
      }
      let timeout: ReturnType<typeof setTimeout> | undefined;
      const position = await Promise.race([
        Location.getCurrentPositionAsync({
          accuracy: asOrigin ? Location.Accuracy.High : Location.Accuracy.Balanced,
        }),
        new Promise<never>((_, reject) => {
          timeout = setTimeout(() => reject(Error('Timeout')), 15000);
        }),
      ]).finally(() => clearTimeout(timeout));
      if (token !== request.current) return;
      const { latitude, longitude, accuracy } = position.coords;
      if (asOrigin) {
        const point = q.locationPoint(latitude, longitude, accuracy);
        if (to?.current) {
          notify('המיקום שלי כבר נבחר כיעד. בחרו יעד אחר או הפכו כיוון.');
          return;
        }
        const candidates = await q.nearby(db, point.lat, point.lon);
        if (token !== request.current) return;
        if (!candidates.length || candidates[0].meters > q.locationRange) {
          notify('לא נמצאה תחנת עלייה עד קילומטר מהמיקום שהתקבל. נסו שוב או בחרו תחנה ידנית.');
          return;
        }
        setTime(q.now());
        setFrom(point);
        changePosition((v) => v + 1);
        if (target !== 'to') {
          clear(!to);
          setTarget(to ? 'station' : 'to');
        }
        return;
      }
      const rows = await q.nearby(db, latitude, longitude);
      if (token === request.current) setLocal(rows);
    } catch {
      if (token === request.current) notify('המיקום לא זמין כרגע. אפשר לנסות שוב או לחפש ידנית.');
    } finally {
      if (token === request.current) locate(false);
    }
  }
  function gpsButton() {
    if (to?.current) return null;
    const label = locating ? 'מאתר…' : from?.current ? 'עדכון מיקום' : 'המיקום שלי';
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
  const notice = warning ? (
    <View style={s.section}>
      <Text accessibilityRole="alert" style={s.warning}>
        {warning}
      </Text>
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
    return (
      <View style={s.section}>
        <View style={[s.field, plan && { borderColor: c.accentText }]}>
          <Feather name="search" size={20} color={plan ? c.accentText : c.muted} />
          <TextInput
            key={target}
            autoFocus={plan}
            returnKeyType="search"
            value={input}
            onChangeText={(v) => {
              request.current++;
              locate(false);
              setInput(v);
              setLocal(undefined);
              notify('');
            }}
            style={s.input}
            maxLength={100}
            autoCorrect={false}
            placeholderTextColor={c.muted}
            accessibilityLabel={plan ? 'חיפוש תחנת ' + label : view === 'line' ? 'חיפוש קו' : 'חיפוש תחנה'}
            placeholder={view === 'line' ? 'מספר קו, עיר או מפעיל' : 'שם תחנה, מספר או יישוב'}
          />
          {!!input && (
            <Pressable
              accessibilityLabel="ניקוי"
              accessibilityRole="button"
              hitSlop={10}
              onPress={() => clear(plan)}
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
        {plan && notice}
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
        {locating && <ActivityIndicator color={c.accentText} />}
        {querying ? (
          <Message
            error={search.error}
            busy={!search.value}
            empty={
              stops?.length === 0 || lines?.length === 0
                ? 'לא נמצאו תוצאות. נסו שם קצר יותר או מספר מדויק.'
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
    const current = value ? value.name + (value.code ? ' · ' + value.code : '') : '';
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
            <Text style={s.small}>{label}</Text>
            <Text style={s.title}>{current || 'חיפוש תחנת ' + label}</Text>
            {value?.current ? (
              <Text style={s.small}>
                מיקום חד־פעמי{value.accuracy ? ' · דיוק כ־' + value.accuracy + ' מ׳' : ''}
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

  return (
    <ScrollView
      ref={scroll}
      style={s.page}
      contentContainerStyle={s.content}
      keyboardShouldPersistTaps="handled"
    >
      <View style={s.between}>
        <Text style={s.hero}>תחבורה</Text>
        <View style={s.status}>
          <Feather name="clock" color={c.onAccentSoft} size={15} />
          <Text style={s.statusLabel}>לוח מתוכנן בלבד</Text>
        </View>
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
          <View style={s.tabs}>
            {(['station', 'plan', 'line'] as const).map((v, i) => (
              <Pressable
                key={v}
                accessibilityRole="tab"
                accessibilityState={{ selected: view === v }}
                onPress={() => change(v)}
                style={[s.tab, view === v && s.active]}
              >
                <Text style={[s.tabLabel, view === v && s.activeLabel]}>
                  {['תחנות', 'מסלול', 'קווים'][i]}
                </Text>
              </Pressable>
            ))}
          </View>
          {plan && (
            <View style={s.card}>
              {endpoint('from', from)}
              {!editing && notice}
              {endpoint('to', to)}
              {!editing && (
                <>
                  <View style={s.tabs}>
                    {(['כל המסלולים', 'עם רכבת'] as const).map((label, i) => (
                      <Pressable
                        key={label}
                        accessibilityRole="tab"
                        accessibilityState={{ selected: withRail === (i === 1) }}
                        onPress={() => setWithRail(i === 1)}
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
                </>
              )}
            </View>
          )}
          {!plan && notice}
          {!plan && (pick || view === 'line') ? (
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
              {valid &&
                meta &&
                (plan ? !editing && from && to : station) &&
                (plan && (from?.current || to?.current) && pace === 'none' ? (
                  <View style={s.section}>
                    <Text style={s.detail}>
                      כדי להשתמש במיקום שלי יש לאפשר הליכה בין המיקום לתחנה, או לבחור תחנה ידנית.
                    </Text>
                    <Action label="אפשר הליכה" icon="navigation" onPress={() => setPace('normal')} />
                  </View>
                ) : plan && withRail && from && to ? (
                  <RailResults
                    key={positionVersion}
                    chosen={fixed}
                    db={db}
                    meta={meta}
                    time={at}
                    from={from}
                    to={to}
                    open={(ride) => showLine({ ride })}
                    direct={direct}
                    pace={pace}
                    kind={railKind}
                    chooseKind={setRailKind}
                  />
                ) : (
                  <ScheduleResults
                    key={positionVersion}
                    chosen={fixed}
                    railList={() => {
                      setRailKind('all');
                      setWithRail(true);
                      scroll.current?.scrollTo({ y: 0, animated: false });
                    }}
                    db={db}
                    meta={meta}
                    time={at}
                    from={(plan ? from : station)!}
                    to={plan ? to : undefined}
                    direct={direct}
                    pace={pace}
                    useStops={(a, b) => {
                      clear();
                      setFrom(a);
                      setTo(b);
                    }}
                    open={(ride) => showLine({ ride })}
                  />
                ))}
            </>
          )}
        </>
      )}
      {plan && !editing && !line && from && to && pace !== 'none' && (
        <Text style={s.footer}>
          אומדני הליכה לפי © OpenStreetMap contributors · ODbL 1.0{'\n'}openstreetmap.org/copyright
        </Text>
      )}
      {meta && (
        <Text style={s.footer}>
          משרד התחבורה · שעון ישראל · עד {displayDate(meta.lastDay)}
          {'\n'}הלוח אינו כולל עיכובים או ביטולים בזמן אמת.{'\n'}גרסת בדיקה 0.6.0
        </Text>
      )}
    </ScrollView>
  );
}
