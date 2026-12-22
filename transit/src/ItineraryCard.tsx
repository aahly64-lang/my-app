import React, { useState } from 'react';
import { Linking, Pressable, Text, View } from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { useTheme, useThemedStyles } from '../../src/theme';
import { styles } from './styles';
import * as q from './queries';
import { ShadeRow, useBackups, type Tips } from './Insights';
import { backupText, isLast, lastWhen, worstBackup, type LastTrip } from './Plans';
import { fareText, faresUntil, tripFare } from './Fares';
import { delayText, liveKey, missingText, stopsText, type Departure, type LiveCall } from './Live';

type Point = q.Platform & { current?: boolean };
type Props = {
  trip: q.Itinerary;
  planned?: q.PlannedTrip;
  tips?: Tips;
  /** Say what happens when the change is missed without opening the card. */
  ahead?: boolean;
  /** Told when the card opens and closes. */
  opened?: (open: boolean) => void;
  last?: LastTrip;
  live?: ReadonlyMap<string, LiveCall>;
  missing?: ReadonlyMap<string, number>;
  departures?: Departure[];
  showWait?: boolean;
  alternatives?: q.PlannedTrip[];
  selectSchedule?: (p: q.PlannedTrip) => void;
  tools?: React.ReactNode;
  from: q.Stop;
  to: q.Stop;
  time: number;
  open: (r: q.Ride) => void;
  useStops?: (a: q.Stop, b: q.Stop) => void;
};
const place = (p: Point) => p.name + (p.code ? ' · ' + p.code : '');
const changeText = ['נסיעה ישירה', 'החלפה אחת', 'שתי החלפות'];
// Use the exact same minute boundaries as the printed timetable.
const elapsedMinutes = (start: number, end: number) => Math.floor(end / 60) - Math.floor(start / 60);
const duration = (minutes: number) => {
  return minutes < 60
    ? minutes + ' דק׳'
    : Math.floor(minutes / 60) + ' ש׳' + (minutes % 60 ? ' ' + (minutes % 60) + ' דק׳' : '');
};
export function rideMode(r: q.Ride, dark: boolean) {
  if (r.mode === 2)
    return {
      icon: 'train',
      name: 'רכבת',
      color: dark ? '#83C6FF' : '#105CA1',
      bg: dark ? '#142F4B' : '#E0EFFF',
    } as const;
  if (q.isTrain(r))
    return {
      icon: 'tram',
      name: r.agency === 'כרמלית' ? 'כרמלית' : 'רכבת קלה',
      color: dark ? '#CFACFF' : '#7139A5',
      bg: dark ? '#33244B' : '#F0E4FF',
    } as const;
  if (r.mode === 5)
    return {
      icon: 'gondola',
      name: 'רכבל',
      color: dark ? '#7DE1D6' : '#006859',
      bg: dark ? '#113531' : '#D8F7F1',
    } as const;
  return {
    icon: r.mode === 715 || r.mode === 8 ? 'taxi' : 'bus',
    name: 'קו',
    color: dark ? '#FFDA42' : '#674A00',
    bg: dark ? '#403307' : '#FFEDAA',
  } as const;
}
function WalkRow({
  a,
  b,
  walk,
  between,
  minutes,
  role,
  rail,
}: {
  a: Point;
  b: Point;
  walk?: q.Walk;
  between?: number;
  minutes?: number;
  role: 'start' | 'change' | 'end';
  rail: boolean;
}) {
  const s = useThemedStyles(styles),
    c = useTheme();
  const [expanded, set] = useState(false),
    [failed, fail] = useState(false);
  const air = q.metersBetween(a, b);
  const label = role === 'start' ? 'הליכה לתחנת העלייה' : role === 'end' ? 'הליכה עד היעד' : 'הליכה להחלפה';
  const info = walk
    ? 'כ־' + walk.meters + ' מ׳ · כ־' + walk.minutes + ' דק׳'
    : minutes
      ? 'כ־' + minutes + ' דק׳ · ' + air + ' מ׳ בקו אווירי'
      : air
        ? air + ' מ׳ בקו אווירי'
        : 'מעבר בין רציפים';
  const usesLocation = a.id === '@device' || b.id === '@device';
  async function show() {
    fail(false);
    try {
      await Linking.openURL(q.walkingUrl(a, b));
    } catch {
      fail(true);
    }
  }
  return (
    <View style={s.step}>
      <View style={s.track}>
        <View style={s.walkMarker}>
          <Icon name="walk" size={18} color={c.text2} />
        </View>
        <View style={s.dash} />
      </View>
      <View style={s.timelineContent}>
        <Pressable
          accessibilityLabel={label + ' · ' + info}
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          onPress={() => set(!expanded)}
          style={({ pressed }) => [s.walkToggle, pressed && s.pressed]}
        >
          <Text style={[s.detail, { flex: 1 }]}>
            {a.current || b.current ? label : 'הליכה'} · {info}
          </Text>
          <Feather name={expanded ? 'chevron-up' : 'chevron-down'} size={17} color={c.text2} />
        </Pressable>
        {expanded && (
          <View style={s.walk}>
            <Text style={s.title}>{label}</Text>
            <Text style={s.detail}>
              מ־{place(a)}
              {'\n'}אל {place(b)}
            </Text>
            {between != null && (
              <Text style={s.detail}>
                {between} דק׳ בין הנסיעות
                {walk ? ' · כ־' + Math.max(0, between - walk.minutes) + ' דק׳ אחרי ההליכה' : ''}
              </Text>
            )}
            {walk ? (
              <Text style={s.small}>
                אומדן לפי שבילים במפה{walk.stairs ? ' · כולל מדרגות' : ''}
                {walk.offset ? ' · החיבור לשביל משוער' : ''}
              </Text>
            ) : (
              <Text style={s.small}>המרחק בקו אווירי בלבד. בדקו במפה את הדרך ואת זמן ההליכה.</Text>
            )}
            {walk?.plaza && (
              <Text style={s.small}>האומדן עד הרחבה ברחוב יפו או ממנה. יש להוסיף זמן למעבר בתוך התחנה.</Text>
            )}
            {rail && <Text style={s.small}>יש להביא בחשבון מעבר בתוך תחנת הרכבת והגעה לרציף.</Text>}
            <Pressable
              accessibilityRole="link"
              accessibilityLabel={
                usesLocation
                  ? 'פתיחת Google Maps עם המיקום שלי'
                  : a.code && b.code
                    ? 'מסלול הליכה ב־Google Maps מתחנה ' + a.code + ' לתחנה ' + b.code
                    : 'מסלול הליכה ב־Google Maps מ־' + a.name + ' אל ' + b.name
              }
              onPress={show}
              style={({ pressed }) => [s.walkButton, pressed && s.pressed]}
            >
              <Feather name="map" size={16} color={c.onAccentSoft} />
              <Text style={s.walkLabel}>
                {usesLocation ? 'פתיחת Google Maps עם המיקום שלי' : 'ניווט ב־Google Maps'}
              </Text>
              <Feather name="external-link" size={14} color={c.onAccentSoft} />
            </Pressable>
            {failed && (
              <Text style={s.warning} accessibilityRole="alert">
                לא ניתן לפתוח מפות. אפשר לחפש ידנית את {place(b)}.
              </Text>
            )}
          </View>
        )}
      </View>
    </View>
  );
}

function RideRow({
  leg,
  open,
  time,
  live,
  db,
}: {
  db?: q.Reader;
  leg: q.RailLeg;
  open: (r: q.Ride) => void;
  time: number;
  live?: LiveCall;
}) {
  const s = useThemedStyles(styles),
    c = useTheme();
  const r = leg.ride,
    m = rideMode(r, c.dark);
  const title = [m.name, r.line].filter(Boolean).join(' ');
  return (
    <View style={s.step}>
      <View style={s.track}>
        <View style={[s.marker, { backgroundColor: m.bg }]}>
          <Icon name={m.icon} color={m.color} size={18} />
        </View>
        <View style={[s.stem, { backgroundColor: m.color }]} />
      </View>
      <View style={s.timelineContent}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={'זמני נסיעה · ' + title}
          onPress={() => open(r)}
          style={({ pressed }) => [s.rideHeading, pressed && s.pressed]}
        >
          <Text style={[s.title, { color: m.color }]}>{title}</Text>
          <Text style={s.small}>{q.isTrain(r) ? 'זמני הרכבת' : 'זמני הקו'}</Text>
          <Feather name="chevron-left" size={16} color={c.muted} />
        </Pressable>
        <Text style={s.small}>{[r.head && 'לכיוון ' + r.head, r.agency].filter(Boolean).join(' · ')}</Text>
        <View style={s.stopLine}>
          <Text style={s.stopClock}>{q.clock(r.depart, time)}</Text>
          <Text style={[s.detail, { flex: 1 }]}>עלייה · {place(leg.board)}</Text>
        </View>
        {live && (
          <Text style={live.gone ? s.warning : s.live}>
            {live.gone
              ? 'לפי המיקום האוטובוס כבר עבר בתחנה'
              : 'זמן אמת · מגיע לתחנה ב־' + q.clock(live.eta, time) + ' · ' + delayText(live.eta, live.scheduled) +
                (live.stops ? ' · ' + stopsText(live) : '')}
          </Text>
        )}
        <View style={s.stopLine}>
          <Text style={s.stopClock}>{q.clock(leg.arrive, time)}</Text>
          <Text style={[s.detail, { flex: 1 }]}>ירידה · {place(leg.alight)}</Text>
        </View>
        {db && <ShadeRow db={db} leg={leg} />}
      </View>
    </View>
  );
}

function timeChoices(options: q.PlannedTrip[], time: number, dark: boolean) {
  const first = options[0];
  const changed = first.legs.flatMap((leg, index) => {
    const departs = options.some((p) => p.legs[index].ride.depart !== leg.ride.depart);
    const arrives = options.some((p) => p.legs[index].arrive !== leg.arrive);
    return departs || arrives ? [{ index, departs, arrives }] : [];
  });
  const single = changed.length === 1 ? changed[0] : undefined;
  const ride = single && first.legs[single.index].ride;
  const modeName = ride && rideMode(ride, dark).name;
  const title =
    modeName === 'רכבת קלה'
      ? 'לרכבת הקלה'
      : modeName === 'רכבת'
        ? 'לרכבת'
        : ride
          ? 'לקו ' + ride.line
          : 'להחלפה';
  const primary = (p: q.PlannedTrip) =>
    changed.map(({ index, departs }) => {
      const leg = p.legs[index];
      return q.clock(departs ? leg.ride.depart : leg.arrive, time);
    });
  const labels = options.map(primary);
  const full = new Set(labels.map((v) => v.join('|'))).size < options.length;
  return {
    title: options.length + ' אפשרויות ' + title,
    items: options.map((p, i) => ({
      trip: p,
      label: changed
        .map(({ index, departs, arrives }, j) => {
          const leg = p.legs[index];
          const prefix = single ? '' : 'קו ' + leg.ride.line + ' · ';
          const suffix = full && departs && arrives ? ' עד ' + q.clock(leg.arrive, time) : '';
          return prefix + (departs ? '' : 'ירידה ') + labels[i][j] + suffix;
        })
        .join('  /  '),
    })),
  };
}

const firstTimes = 6;
export function ItineraryCard({
  trip,
  from,
  to,
  time,
  open,
  useStops,
  planned,
  live,
  missing,
  departures,
  showWait,
  tools,
  alternatives,
  selectSchedule,
  tips,
  ahead,
  last: lastOne,
  opened,
}: Props) {
  const s = useThemedStyles(styles),
    c = useTheme();
  const [expanded, set] = useState(false),
    [allTimes, showTimes] = useState(false);
  const choices =
    alternatives && alternatives.length > 1 && selectSchedule
      ? timeChoices(alternatives, time, c.dark)
      : undefined;
  // A frequent line has dozens of departures. Start with the ones around the chosen time.
  const chosen = choices ? choices.items.findIndex((v) => v.trip.key === trip.key) : 0;
  const start = Math.max(0, Math.min(chosen - 1, (choices?.items.length ?? 0) - firstTimes));
  const visible = allTimes ? choices?.items : choices?.items.slice(start, start + firstTimes);
  const first = trip.legs[0],
    last = trip.legs[trip.legs.length - 1];
  const startWalk = first.board.id !== from.id,
    endWalk = last.alight.id !== to.id;
  const canAdopt =
    !from.current &&
    !to.current &&
    useStops &&
    !trip.changes &&
    (startWalk || endWalk) &&
    'city' in first.board &&
    'city' in last.alight;
  const depart = q.clock(trip.depart, time),
    arrival = q.clock(trip.arrive, time);
  const leave = q.clock(planned?.leave ?? trip.depart, time),
    reach = q.clock(planned?.reach ?? trip.arrive, time);
  const names = trip.legs.map((l) => rideMode(l.ride, c.dark).name + ' ' + l.ride.line);
  const walks = !trip.walkCount
    ? ''
    : (planned?.walkingTime ?? trip.walkMinutes)
      ? 'כ־' + (planned?.walkingTime ?? trip.walkMinutes) + ' דק׳ הליכה'
      : trip.walkCount === 1
        ? 'קטע הליכה'
        : trip.walkCount + ' קטעי הליכה';
  const boardTimes = trip.legs.map((leg) => q.clock(leg.ride.depart, time));
  const calls = trip.legs.map((leg) => live?.get(liveKey(leg.ride)));
  const firstCall = calls[0];
  const fare = tripFare(trip.legs);
  const price = fare && (fare.dated ? 'מ־' : '') + fareText(fare);
  const backups = useBackups(tips, planned, from, to, expanded || !!ahead);
  const worst = backups?.length ? worstBackup(backups) : undefined;
  const missedText =
    worst === undefined
      ? ''
      : 'אם ההחלפה מתפספסת: ' + (worst ? backupText(worst, time) : 'אין נסיעה אחרת משם בשש השעות הבאות');
  const final = lastOne?.trip && planned && planned.leave >= lastOne.trip.leave ? isLast + lastWhen(lastOne) : '';
  const absent = trip.legs.flatMap((leg) => {
    const origin = missing?.get(liveKey(leg.ride));
    return origin === undefined
      ? []
      : [(trip.legs.length > 1 ? 'קו ' + leg.ride.line + ': ' : '') + missingText(origin, time)];
  });
  const liveSummary = calls
    .map((call, i) =>
      call
        ? names[i] + (call.gone ? ' כבר עבר' : ' בזמן אמת ב־' + q.clock(call.eta, time) + ' ' + delayText(call.eta, call.scheduled))
        : '',
    )
    .filter(Boolean)
    .join(', ');
  const schedule = trip.legs.map((_, i) => names[i] + ' ב־' + boardTimes[i]).join(', ');
  // Like a departure board: the next one in minutes, the following ones as clock times.
  const next = departures?.map((d, i) => {
    const soon = !i && showWait && d.at - time <= 3600 ? q.scheduledWait(d.at, time) : '';
    return { ...d, label: soon || (i ? '' : 'ב־') + q.clock(d.at, time) };
  });
  const nextText = next?.length
    ? 'יוצא ' + next.map((d) => d.label + (d.live ? ' בזמן אמת' : '')).join(', ') + ' מתחנת ' + first.board.name
    : '';
  const wait =
    !nextText && showWait && !firstCall?.gone && trip.depart - time <= 3600
      ? q.scheduledWait(firstCall?.eta ?? trip.depart, time)
      : '';
  const extra = [changeText[trip.changes], walks, wait && 'עלייה ' + wait].filter(Boolean).join(' · ');
  return (
    <View style={[s.journey, expanded && s.journeyOpen]} testID="journey-card">
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        accessibilityLabel={['יציאה ' + leave, 'הגעה ' + reach, ...names, nextText, extra, 'עלייה לפי הלוח ' + schedule, liveSummary, ...absent, final, !expanded && missedText, price && 'מחיר ' + price, choices?.title]
          .filter(Boolean)
          .join(', ')}
        accessibilityHint={expanded ? 'סגירת פרטי הנסיעה' : 'פתיחת פרטי הנסיעה'}
        onPress={() => {
          set(!expanded);
          opened?.(!expanded);
        }}
        style={({ pressed }) => [s.journeyToggle, pressed && s.pressed]}
      >
        <View style={s.between}>
          <View style={s.times}>
            <Text style={s.tripClock}>{leave}</Text>
            <Feather name="arrow-left" size={17} color={c.muted} />
            <Text style={s.tripClock}>{reach}</Text>
          </View>
          <View style={s.strip}>
            <Text style={s.duration}>
              {duration(elapsedMinutes(planned?.leave ?? trip.depart, planned?.reach ?? trip.arrive))}
            </Text>
            <Feather
              name={expanded ? 'chevron-up' : 'chevron-down'}
              size={19}
              color={expanded ? c.accentText : c.text2}
            />
          </View>
        </View>
        <View style={s.routeChain}>
          {startWalk && <Icon name="walk" color={c.muted} size={16} />}
          {trip.legs.map((leg, i) => {
            const m = rideMode(leg.ride, c.dark),
              prev = trip.legs[i - 1];
            return (
              <React.Fragment key={i}>
                {prev &&
                  (prev.alight.id === leg.board.id ? (
                    <Feather name="chevron-left" size={15} color={c.muted} />
                  ) : (
                    <Icon name="walk" size={16} color={c.muted} />
                  ))}
                <View style={s.routeStep}>
                  <View style={[s.routePill, { backgroundColor: m.bg }]}>
                    <Icon name={m.icon} size={16} color={m.color} />
                    <Text style={[s.routeNumber, { color: m.color }]}>{leg.ride.line || m.name}</Text>
                  </View>
                  <Text testID="boarding-time" style={[s.boardTime, !!calls[i] && s.liveTime]}>
                    {calls[i] ? (calls[i]!.gone ? 'עבר' : q.clock(calls[i]!.eta, time)) : boardTimes[i]}
                  </Text>
                </View>
              </React.Fragment>
            );
          })}
          {endWalk && <Icon name="walk" color={c.muted} size={16} />}
        </View>
        {!!next?.length && (
          <Text testID="next-departures" style={s.detail}>
            יוצא{' '}
            {next.map((d, i) => (
              <Text key={d.at} style={[s.nextTime, d.live && s.liveTime]}>
                {d.label}
                {i < next.length - 1 ? ', ' : ''}
              </Text>
            ))}{' '}
            מתחנת {first.board.name}
          </Text>
        )}
        {absent.map((text) => (
          <Text key={text} testID="missing-bus" style={s.notice}>
            {text}
          </Text>
        ))}
        {!!final && (
          <Text testID="last-trip" style={s.notice}>
            {final}
          </Text>
        )}
        <View style={s.between}>
          <Text style={[s.metaLine, { flexShrink: 1 }]}>{extra}</Text>
          {!!price && (
            <Text testID="fare" style={s.fare}>
              {price}
            </Text>
          )}
        </View>
        {planned && (startWalk || endWalk) && (
          <Text style={s.small}>
            {from.current && startWalk
              ? 'כ־' + planned.walkParts[0] + ' דק׳ ברגל אל ' + first.board.name
              : startWalk
                ? 'עלייה ב־' + depart
                : ''}
            {startWalk && endWalk ? ' · ' : ''}
            {to.current && endWalk
              ? 'מ־' + last.alight.name + ' כ־' + planned.afterMinutes + ' דק׳ ברגל ליעד'
              : endWalk
                ? 'ירידה ב־' + arrival
                : ''}
          </Text>
        )}
        {!expanded && !!missedText && (
          <Text testID="missed-change" style={worst ? s.small : s.notice}>
            {missedText}
          </Text>
        )}
        {choices && (
          <View style={s.strip}>
            <Feather name="clock" size={14} color={c.accentText} />
            <Text style={s.highlight}>{choices.title}</Text>
          </View>
        )}
      </Pressable>
      {expanded && (
        <View style={s.timeline}>
          {choices && selectSchedule && (
            <View style={[s.wrap, { marginBottom: 12 }]}>
              {visible?.map(({ trip: choice, label }) => {
                const selected = choice.key === trip.key;
                return (
                  <Pressable
                    key={choice.key}
                    accessibilityRole="button"
                    accessibilityLabel={'בחירת חלופה · ' + label}
                    accessibilityState={{ selected }}
                    style={({ pressed }) => [s.timingChoice, selected && s.active, pressed && s.pressed]}
                    onPress={() => selectSchedule(choice)}
                  >
                    {selected && <Feather name="check" size={15} color={c.onAccent} />}
                    <Text style={[s.timingLabel, selected && s.activeLabel]}>{label}</Text>
                  </Pressable>
                );
              })}
              {!allTimes && choices.items.length > firstTimes && (
                <Pressable
                  accessibilityRole="button"
                  style={({ pressed }) => [s.timingChoice, pressed && s.pressed]}
                  onPress={() => showTimes(true)}
                >
                  <Text style={s.timingLabel}>כל {choices.items.length} המועדים</Text>
                </Pressable>
              )}
            </View>
          )}
          {(startWalk || endWalk) && (
            <Text style={[s.small, { marginBottom: 8 }]}>
              {planned
                ? 'כ־' +
                  planned.walkingTime +
                  ' דק׳ הליכה בסך הכול' +
                  (startWalk ? ' · יציאה עד ' + leave + ' כולל זמן לעלייה' : '') +
                  (planned.estimated ? ' · חלק מהמרחקים בקו אווירי' : '')
                : 'השעות בכרטיס הן מהעלייה הראשונה עד הירידה האחרונה.'}
            </Text>
          )}
          {planned && planned.buffer !== undefined && (
            <Text style={[planned.buffer < 10 ? s.warning : s.detail, { marginBottom: 10 }]}>
              בהחלפה הקצרה יישארו כ־{planned.buffer} דק׳ אחרי הליכה לפי האומדן. עיכובים ומעבר בתוך התחנה
              עשויים לקצר את הזמן.
            </Text>
          )}
          {startWalk && (
            <WalkRow
              role="start"
              minutes={planned?.walkParts[0]}
              a={from}
              b={first.board}
              walk={first.before}
              rail={first.ride.mode === 2}
            />
          )}
          {trip.legs.map((leg, i) => {
            const prev = trip.legs[i - 1];
            const wait = prev ? elapsedMinutes(prev.arrive, leg.ride.depart) : 0;
            return (
              <React.Fragment key={i}>
                {prev &&
                  (prev.alight.id !== leg.board.id ? (
                    <WalkRow
                      role="change"
                      minutes={planned?.walkParts[i]}
                      a={prev.alight}
                      b={leg.board}
                      walk={leg.before}
                      between={wait}
                      rail={leg.ride.mode === 2 || prev.ride.mode === 2}
                    />
                  ) : (
                    <View style={s.step}>
                      <View style={s.track}>
                        <Feather name="clock" size={16} color={c.muted} />
                        <View style={s.dash} />
                      </View>
                      <Text style={[s.small, { flex: 1, paddingBottom: 10 }]}>
                        המתנה באותה תחנה · {wait} דק׳
                      </Text>
                    </View>
                  ))}
                {i > 0 && backups && (
                  <Text testID="missed-change" style={[backups[i - 1] ? s.small : s.notice, { marginStart: 40, marginBottom: 10 }]}>
                    אם ההחלפה מתפספסת:{' '}
                    {backups[i - 1] ? backupText(backups[i - 1]!, time) : 'אין נסיעה אחרת משם בשש השעות הבאות'}
                  </Text>
                )}
                <RideRow leg={leg} open={open} time={time} live={calls[i]} db={tips?.db} />
              </React.Fragment>
            );
          })}
          <View style={s.step}>
            <View style={s.track}>
              <View style={[s.arrivalDot, { backgroundColor: c.success }]} />
              {endWalk && <View style={s.dash} />}
            </View>
            <Text style={[s.title, { color: c.success }]}>
              {arrival} · {endWalk ? 'הגעה לתחנת הירידה' : 'הגעה ליעד'}
            </Text>
          </View>
          {endWalk && (
            <WalkRow
              role="end"
              minutes={planned?.afterMinutes}
              a={last.alight}
              b={to}
              walk={trip.finish}
              rail={last.ride.mode === 2}
            />
          )}
          {endWalk && planned && <Text style={s.highlight}>הגעה משוערת ליעד · {reach}</Text>}
          {fare ? (
            <Text style={s.small}>
              מחיר משוער {price} · נסיעה בודדת לפי מרחק, לפני הנחות ובלי חופשי יומי או חודשי.
              {fare.dated
                ? ' המחירים היו אמורים להתעדכן ב־' + faresUntil.split('-').reverse().join('/') + ', ייתכן שהמחיר גבוה יותר.'
                : ''}
            </Text>
          ) : (
            <Text style={s.small}>אין לי מחיר לאחת הנסיעות במסלול הזה.</Text>
          )}
          {tools}
          {canAdopt && (
            <Pressable
              accessibilityRole="button"
              style={s.action}
              onPress={() => useStops(first.board as q.Stop, last.alight as q.Stop)}
            >
              <Text style={s.actionLabel}>בחירת התחנות האלה</Text>
            </Pressable>
          )}
        </View>
      )}
    </View>
  );
}
