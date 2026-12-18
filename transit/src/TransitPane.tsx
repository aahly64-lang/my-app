import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  BackHandler,
  Keyboard,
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
const serviceName = (r: PickLine) => r.line || (r.mode === 2 ? 'רכבת' : 'קו');
type PickLine = { line: string; mode: number };
const stopArea = (stop: Stop) => {
  const labels: Record<string, string> = {
    '0': 'רכבת קלה',
    '2': 'רכבת',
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
const stopText = (s: Stop) => [stopArea(s), s.code && 'תחנה ' + s.code].filter(Boolean).join('  ·  ');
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
      title={ride.head || ride.agency}
      sub={q.clock(ride.depart, time) + ' עד ' + q.clock(end, time) + '  ·  ' + ride.agency}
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
  const { start, end, off, on, gap, ride } = option;
  const { at, next } = ride.change;
  const minutes = Math.floor((next.depart - at) / 60);
  const place = (v: { name: string; code: string }) => v.name + (v.code ? ' · ' + v.code : '');
  return (
    <View style={s.card}>
      <View style={s.between}>
        <Text style={s.title}>יציאה {q.clock(ride.depart, time)}</Text>
        <Text style={s.highlight}>הגעה {q.clock(ride.arrive, time)}</Text>
      </View>
      <Text style={s.small}>
        {start.id === from.id ? 'עלייה במוצא שבחרת' : 'עלייה בתחנה אחרת · ' + start.meters + ' מ׳ מהמוצא'}
      </Text>
      <Row
        badge={serviceName(ride)}
        title={place(start)}
        sub={q.clock(ride.depart, time) + ' · ' + (ride.head || ride.agency)}
        onPress={() => open(ride)}
      />
      <View style={s.transfer}>
        <Text style={s.small}>ירידה ב־{q.clock(at, time)}</Text>
        <Text style={s.title}>{place(off)}</Text>
        <Text style={s.highlight}>
          {on.id === off.id ? 'החלפה באותה תחנה' : 'מעבר לתחנה אחרת · ' + gap + ' מ׳ בקו אווירי'}
        </Text>
        <Text style={s.detail}>{minutes} דק׳ עד יציאת הקו הבא</Text>
      </View>
      <Text style={s.small}>עלייה לקו ההמשך</Text>
      <Row
        badge={serviceName(next)}
        title={place(on)}
        sub={q.clock(next.depart, time) + ' · ' + (next.head || next.agency)}
        onPress={() => open(next)}
      />
      <Text style={s.small}>
        {end.id === to.id ? 'ירידה ביעד שבחרת' : 'ירידה בתחנה אחרת · ' + end.meters + ' מ׳ מהיעד'}
      </Text>
      <Text style={s.title}>{place(end)}</Text>
    </View>
  );
}

function RouteStops({
  db,
  route,
  ride,
  choose,
  back,
}: {
  db: Reader;
  route?: Route;
  ride?: Ride;
  choose: (stop: Stop) => void;
  back: () => void;
}) {
  const s = useThemedStyles(styles);
  const [selected, select] = useState<number>();
  const options = useRead(async () => (route ? q.patterns(db, route.id) : []), [db, route]);
  const id = ride?.pattern ?? selected ?? options.value?.[0]?.id;
  const list = useRead(async () => (id ? q.calls(db, id) : []), [db, id]);
  const header = ride ?? route!;
  return (
    <View style={s.section}>
      <View style={s.wrap}>
        <Action icon="arrow-right" label="חזרה" onPress={back} />
      </View>
      <Text style={s.heading}>
        {serviceName(header)} · {header.agency}
      </Text>
      <Text style={s.detail}>{ride?.head || routeText(route?.name || '')}</Text>
      {!!options.value && options.value.length > 1 && (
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
        {list.value?.map((stop) => (
          <Row
            key={stop.seq}
            badge={String(stop.seq)}
            title={stop.name}
            sub={[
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
  useStops,
}: {
  db: Reader;
  meta: Schedule;
  time: number;
  from: Stop;
  to?: Stop;
  open: (ride: Ride) => void;
  direct: boolean;
  useStops: (start: Stop, end: Stop) => void;
}) {
  const s = useThemedStyles(styles);
  const list = useRead(async () => {
    if (!to) return { departures: await q.departures(db, meta, from.id, time) };
    const trips = await q.plan(db, meta, from.id, to.id, time, !direct);
    const alternatives = trips.length ? [] : await q.nearbyDirect(db, meta, from, to, time);
    const connections =
      direct || trips.length || alternatives.length ? [] : await q.nearbyChanges(db, meta, from, to, time);
    return { trips, alternatives, connections };
  }, [db, meta, time, from.id, to?.id, direct]);
  const { trips, departures, alternatives, connections } = list.value ?? {};
  return (
    <View style={s.section}>
      <Text style={s.heading}>{to ? 'אפשרויות לפי שעת הגעה' : 'יציאות מתוכננות'}</Text>
      <Text style={s.detail}>
        {to ? 'מוצגות נסיעות שמסתיימות בתוך שש שעות. ' : 'בשש השעות הקרובות. '}
        {to && !direct ? 'עד החלפה אחת, עם עד 45 דקות בין הקווים.' : ''}
      </Text>
      <Message
        error={list.error}
        busy={!list.value}
        empty={
          trips?.length === 0 && !connections?.length && !alternatives?.length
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
          <Text style={s.detail}>המרחקים בקו אווירי. יש לבדוק את דרך ההגעה לתחנה ואת זמן ההליכה.</Text>
          {alternatives.map(({ start, end, ride }) => (
            <View key={start.id + '-' + end.id} style={s.card}>
              <View style={s.between}>
                <View style={s.badge}>
                  <Text style={s.badgeText}>{serviceName(ride)}</Text>
                </View>
                <Text style={s.title}>יציאה {q.clock(ride.depart, time)}</Text>
                <Text style={s.highlight}>הגעה {q.clock(ride.arrive, time)}</Text>
              </View>
              <Text style={s.small}>
                עלייה · {start.id === from.id ? 'המוצא שבחרת' : start.meters + ' מ׳ מהמוצא'}
              </Text>
              <Text style={s.title}>
                {start.name} · {start.code}
              </Text>
              <Text style={s.small}>
                ירידה · {end.id === to?.id ? 'היעד שבחרת' : end.meters + ' מ׳ מהיעד'}
              </Text>
              <Text style={s.title}>
                {end.name} · {end.code}
              </Text>
              <Action label="בחירת התחנות האלה" icon="check" on onPress={() => useStops(start, end)} />
            </View>
          ))}
        </>
      )}
      {!!connections?.length && to && (
        <>
          <Text style={s.heading}>החלפה אחת · תחנות סמוכות</Text>
          <Text style={s.detail}>
            המרחקים בקו אווירי. יש לבדוק שיש מעבר נגיש ובטוח ושיש מספיק זמן להליכה. שעת ההגעה היא לתחנת
            הירידה.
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
      {trips?.length === 0 && !alternatives?.length && !connections?.length && (
        <Text style={s.detail}>
          {direct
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
              title={r.head || r.agency}
              sub={r.agency}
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
  const [time, setTime] = useState(q.now);
  const [fixed, fix] = useState<number>();
  const [favorites, save] = useState<Stop[]>([]);
  const [ready, loaded] = useState(false);
  const [busy, saving] = useState(false);
  const [locating, locate] = useState(false);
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
      if (!input.trim()) return {};
      return view === 'line'
        ? { lines: await q.findRoutes(db, input) }
        : { stops: await q.findStops(db, input) };
    },
    [db, input, view, target],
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
    setInput('');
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
    if (input || local || locating) {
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
  }, [line, editing, cancelEdit, input, local, locating, view, station, clear]);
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
  async function near() {
    clear();
    const token = request.current;
    locate(true);
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (token !== request.current) return;
      if (!permission.granted) {
        notify('אין הרשאת מיקום. אפשר לחפש לפי שם או מספר תחנה.');
        return;
      }
      let timeout: ReturnType<typeof setTimeout> | undefined;
      const position = await Promise.race([
        Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
        new Promise<never>((_, reject) => {
          timeout = setTimeout(() => reject(Error('Timeout')), 15000);
        }),
      ]).finally(() => clearTimeout(timeout));
      const { coords } = position;
      if (token !== request.current) return;
      const rows = await q.nearby(db, coords.latitude, coords.longitude);
      if (token === request.current) setLocal(rows);
    } catch {
      if (token === request.current) notify('המיקום לא זמין כרגע. אפשר לחפש ידנית.');
    } finally {
      if (token === request.current) locate(false);
    }
  }
  function showLine(next: typeof line) {
    Keyboard.dismiss();
    setLine(next);
    scroll.current?.scrollTo({ y: 0, animated: false });
  }
  const stops: Station[] | undefined = input.trim() ? search.value?.stops : (local ?? favorites);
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
        {plan && !!warning && <Text style={s.warning}>{warning}</Text>}
        {pick && !input.trim() && (
          <View style={s.wrap}>
            <Action
              icon="navigation"
              label={locating ? 'מאתר…' : 'תחנות קרובות'}
              on={local !== undefined}
              onPress={near}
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
        {input.trim() ? (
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
        {view === 'line' && !input.trim() && (
          <Text style={s.detail}>בחרו קו לפי הכיוון והמפעיל כדי לראות את סדר התחנות.</Text>
        )}
        {view === 'line' && !!lines?.length && (
          <View style={s.card}>
            {lines.map((r) => (
              <Row
                key={r.id}
                title={routeText(r.name) || r.agency}
                sub={r.agency}
                badge={serviceName(r)}
                onPress={() => showLine({ route: r })}
              />
            ))}
          </View>
        )}
        {pick && !locating && (
          <>
            {!input.trim() && (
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
                {stops.map((stop) => (
                  <Row
                    key={stop.id}
                    title={stop.name}
                    sub={stopText(stop)}
                    icon={favorites.some((f) => f.id === stop.id) ? 'star' : 'map-pin'}
                    trail={stop.meters != null ? stop.meters + ' מ׳' : undefined}
                    onPress={() => choose(stop)}
                  />
                ))}
              </View>
            )}
          </>
        )}
      </View>
    );
  }
  function endpoint(key: 'from' | 'to', value?: Stop) {
    const label = key === 'from' ? 'מוצא' : 'יעד';
    const current = value ? value.name + ' · ' + value.code : '';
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
            <Pressable onPress={cancelEdit} accessibilityRole="button" style={s.cancel}>
              <Text style={s.actionLabel}>ביטול</Text>
            </Pressable>
          </View>
          {searchBox(label)}
        </View>
      );
    return (
      <Pressable
        key={key}
        accessibilityRole="button"
        accessibilityLabel={'בחירת תחנת ' + label + (current ? ', ' + current : '')}
        style={({ pressed }) => [s.result, pressed && s.pressed]}
        onPress={() => {
          clear(true);
          setTarget(key);
        }}
      >
        <Feather name={key === 'from' ? 'circle' : 'map-pin'} color={c.accentText} size={18} />
        <View style={s.grow}>
          <Text style={s.small}>{label}</Text>
          <Text style={s.title}>{current || 'חיפוש תחנת ' + label}</Text>
          {value && !!stopArea(value) && <Text style={s.small}>{stopArea(value)}</Text>}
        </View>
        <Feather name="search" size={19} color={c.accentText} />
      </Pressable>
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
        <RouteStops db={db} {...line} choose={choose} back={() => setLine(undefined)} />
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
              {endpoint('to', to)}
              {!editing && (
                <>
                  {departure}
                  <View style={s.wrap}>
                    {from && to && (
                      <Action
                        icon="repeat"
                        label="היפוך כיוון"
                        onPress={() => {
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
                  </View>
                </>
              )}
            </View>
          )}
          {!plan && !!warning && <Text style={s.warning}>{warning}</Text>}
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
              {valid && meta && (plan ? !editing && from && to : station) && (
                <ScheduleResults
                  db={db}
                  meta={meta}
                  time={at}
                  from={(plan ? from : station)!}
                  to={plan ? to : undefined}
                  direct={direct}
                  useStops={(a, b) => {
                    clear();
                    setFrom(a);
                    setTo(b);
                  }}
                  open={(ride) => showLine({ ride })}
                />
              )}
            </>
          )}
        </>
      )}
      {meta && (
        <Text style={s.footer}>
          משרד התחבורה · שעון ישראל · עד {displayDate(meta.lastDay)}
          {'\n'}הלוח אינו כולל עיכובים או ביטולים בזמן אמת.
        </Text>
      )}
    </ScrollView>
  );
}
