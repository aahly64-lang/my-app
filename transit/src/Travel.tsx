import React, { useEffect, useState, useMemo, useRef } from 'react';
import { ActivityIndicator, View, Text, ScrollView, Pressable, Linking } from 'react-native';
import * as Location from 'expo-location';
import * as FileSystem from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import * as Notifications from 'expo-notifications';
import Feather from '@expo/vector-icons/Feather';
import { WebView } from 'react-native-webview';
import { LEAFLET_CSS, LEAFLET_JS } from '../../src/leafletAssets';
import { useTheme, useThemedStyles } from '../../src/theme';
import { styles } from './styles';
import { Button } from './Places';
import * as q from './queries';

const channel = 'travel-schedule';
const prefix = 'board-travel-';
type Trip = q.PlannedTrip;
async function pending() {
  return (await Notifications.getAllScheduledNotificationsAsync()).filter((n) =>
    n.identifier.startsWith(prefix),
  );
}
async function remove(ids: string[]) {
  await Promise.all(ids.map((id) => Notifications.cancelScheduledNotificationAsync(id)));
}
let editing = false;
export function Alerts({ trip }: { trip?: Trip }) {
  const s = useThemedStyles(styles);
  const [message, show] = useState(''),
    [busy, wait] = useState(false),
    [count, set] = useState(0);
  useEffect(() => {
    if (!trip)
      pending()
        .then((list) => set(list.length))
        .catch(() => {});
  }, [trip]);
  async function schedule() {
    if (editing) return;
    editing = true;
    wait(true);
    show('');
    const added: string[] = [];
    try {
      if (!trip) {
        await remove((await pending()).map((n) => n.identifier));
        set(0);
        show('התזכורות בוטלו');
        return;
      }
      const times = q.alertTimes(trip, q.now());
      if (!times.length) {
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
      {(!!trip || !!count) && (
        <View style={s.wrap}>
          <Button
            icon={trip ? 'bell' : 'bell-off'}
            disabled={busy}
            action={schedule}
            label={trip ? 'תזכורות יציאה וירידה' : 'ביטול כל תזכורות הנסיעה · ' + count}
          />
        </View>
      )}
      {trip && (
        <Text style={s.small}>
          לפי הלוח בלבד, 10 דקות לפני יציאה ועד 3 דקות לפני ירידה. ההתראות עשויות להתעכב.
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
  trip,
  start,
  back,
  children,
}: {
  children?: React.ReactNode;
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
      {children}
      <Alerts trip={trip} />
    </View>
  );
}
type Stops = ReturnType<typeof q.mappedLeg>;
type Series = { lat: number; lon: number; name: string }[];
function htmlForMap(lines: Series[], tiles: boolean, dark: boolean) {
  // Only isolated JSON embedded in a local document. Popup text goes to textContent.
  const data = JSON.stringify(lines.map((line) => line.map((p) => [p.lat, p.lon, p.name]))).replace(
    /</g,
    '\\u003c',
  );
  return `<!doctype html><html lang="he"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1">
 <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: ${tiles ? 'https://tile.openstreetmap.org' : ''}; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
 <style>${LEAFLET_CSS}
 html,body,#map{height:100%;margin:0} #map{background:${dark ? '#1e2733' : '#ebeff6'}} .leaflet-popup-content{direction:rtl;font-size:14px}</style></head>
 <body><div id="map"></div><script>${LEAFLET_JS}
 </script><script>
 const map=L.map('map',{attributionControl:false,maxZoom:19,minZoom:5});
 const lines=${data},colors=${dark ? "['#ffd443','#79c5ff','#87edbb']" : "['#a55409','#0754ab','#066042']"};
 if(${tiles})L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,keepBuffer:0}).addTo(map);
 const all=[];let prev;
 lines.forEach((part,i)=>{
 const line=part.map(p=>[p[0],p[1]]);if(!line.length)return;
 if(prev)L.polyline([prev,line[0]],{color:'#888',weight:4,dashArray:'5,6'}).addTo(map);
 const color=colors[i%3];L.polyline(line,{color,weight:4}).addTo(map);prev=line[line.length-1];
 line.forEach((p,j)=>{all.push(p);const tag=document.createElement('b');tag.textContent=part[j][2];
 L.circleMarker(p,{radius:j===0||j===line.length-1?7:4,color,weight:2,fillColor:'#fff',fillOpacity:1}).bindPopup(tag).addTo(map)});
 });
 if(all.length)map.fitBounds(all,{padding:[25,25],maxZoom:16});else map.setView([31.8,35.1],8);
 let gps; window.fix=(a,b)=>{if(gps)map.removeLayer(gps);if(a!==null)gps=L.circleMarker([a,b],{radius:8,color:'#fff',fillColor:'#2765dd',fillOpacity:1}).addTo(map)};
 </script></body></html>`;
}
function Diagram({ lines, point }: { lines: Series[]; point?: q.Stop }) {
  const s = useThemedStyles(styles),
    c = useTheme();
  const [tiles, enable] = useState(false),
    [failed, fail] = useState(false);
  const web = useRef<WebView>(null);
  const source = useMemo(
    () => ({
      html: htmlForMap(lines, tiles, c.dark),
      baseUrl: 'https://com.avi.personalboard.transitpreview.invalid/',
    }),
    [lines, tiles, c.dark],
  );
  const locate = () =>
    web.current?.injectJavaScript(
      'window.fix&&window.fix(' +
        JSON.stringify(point?.lat ?? null) +
        ',' +
        JSON.stringify(point?.lon ?? null) +
        ');true;',
    );
  useEffect(() => {
    locate();
  }, [point]);
  return (
    <View style={s.section}>
      <View style={{ height: 300, overflow: 'hidden', borderRadius: 14 }}>
        <WebView
          ref={web}
          source={source}
          applicationNameForUserAgent="PersonalBoardTransitPreview/0.8 (com.avi.personalboard.transitpreview)"
          cacheEnabled
          allowFileAccess={false}
          geolocationEnabled={false}
          javaScriptCanOpenWindowsAutomatically={false}
          mixedContentMode="never"
          onShouldStartLoadWithRequest={({ url }) => url === 'about:blank' || url === source.baseUrl}
          onLoadEnd={locate}
          onError={() => fail(true)}
        />
      </View>
      {failed && <Text style={s.warning}>טעינת המפה נכשלה. אפשר להיעזר ברשימת התחנות.</Text>}
      <Text style={s.small}>
        הקווים מחברים תחנות לפי הסדר. הם אינם תוואי הכביש או נתיב להליכה. לחיצה על נקודה מציגה שם.
      </Text>
      <View style={s.wrap}>
        <Button
          label={tiles ? 'הסתרת רחובות' : 'הצגת רחובות ברשת'}
          icon="layers"
          on={tiles}
          action={() => enable(!tiles)}
        />
        <Pressable
          accessibilityRole="link"
          onPress={() => Linking.openURL('https://www.openstreetmap.org/copyright').catch(() => fail(true))}
        >
          <Text style={s.detail}>© OpenStreetMap contributors</Text>
        </Pressable>
      </View>
      {!tiles && <Text style={s.small}>טעינת רחובות שולחת לאתר המפה את אזור התצוגה.</Text>}
    </View>
  );
}

export function Companion({
  db,
  trip,
  from,
  to,
  close,
  reroute,
}: {
  db: q.Reader;
  trip: Trip;
  from: q.Stop;
  to: q.Stop;
  close: () => void;
  reroute: (point: q.Stop) => void;
}) {
  const s = useThemedStyles(styles),
    c = useTheme();
  const [stops, set] = useState<Stops[]>(),
    [step, select] = useState(0),
    [all, full] = useState(true);
  const [gps, track] = useState(false),
    [fix, mark] = useState<{ point: q.Stop; timestamp: number }>(),
    [warning, show] = useState(''),
    [time, tick] = useState(q.now);
  const [err, fail] = useState(false);
  useEffect(() => {
    let active = true;
    Promise.all(trip.legs.map(async (leg) => q.mappedLeg(await q.calls(db, leg.ride.pattern), leg))).then(
      (rows) => {
        if (active) {
          set(rows);
          fail(rows.some((r) => r.length < 2));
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
  }, [db, trip]);
  useEffect(() => {
    if (!gps) {
      mark(undefined);
      return;
    }
    let active = true,
      sub: Location.LocationSubscription | undefined;
    const stop = (txt: string) => {
      if (active) {
        show(txt);
        track(false);
      }
    };
    (async () => {
      if (!(await Location.requestForegroundPermissionsAsync()).granted)
        return stop('נדרשת הרשאת מיקום לליווי.');
      if (!active) return;
      if (!(await Location.hasServicesEnabledAsync())) return stop('שירותי המיקום כבויים.');
      if (!active) return;
      const watch = await Location.watchPositionAsync(
        { accuracy: Location.Accuracy.High, timeInterval: 5000, distanceInterval: 10 },
        (p) => {
          if (active)
            mark({
              point: q.locationPoint(p.coords.latitude, p.coords.longitude, p.coords.accuracy),
              timestamp: p.timestamp,
            });
        },
        () => stop('עדכון המיקום הופסק.'),
      );
      if (!active) watch.remove();
      else sub = watch;
    })().catch(() => stop('לא ניתן להתחיל ליווי מיקום.'));
    return () => {
      active = false;
      sub?.remove();
    };
  }, [gps]);
  const point = gps && fix && time * 1000 - fix.timestamp < 90000 ? fix.point : undefined;
  const leg = trip.legs[step],
    points = stops?.[step] ?? [];
  const lines = useMemo(() => {
    if (!stops) return [];
    if (!all) return [stops[step]];
    const route: Series[] = stops.slice();
    if (from.id !== trip.legs[0].board.id) route.unshift([from]);
    if (to.id !== trip.legs[trip.legs.length - 1].alight.id) route.push([to]);
    return route;
  }, [all, from, to, trip, stops, step]);
  const prev = trip.legs[step - 1]?.alight ?? from;
  const final = step === trip.legs.length - 1;
  const distance = point ? q.metersBetween(point, leg.alight) : undefined;
  const minutes = Math.ceil((leg.arrive - time) / 60);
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
        <Text style={s.small}>{q.localDay(trip.leave).split('-').reverse().join('/')} · לוח מתוכנן בלבד</Text>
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
        ) : stops ? (
          <Diagram lines={lines} point={point} />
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
        {time >= leg.ride.depart && minutes > 0 && (
          <Text style={s.detail}>לפי הלוח נותרו כ־{minutes} דקות לירידה</Text>
        )}
        {minutes <= 0 && <Text style={s.detail}>שעת הירידה המתוכננת עברה</Text>}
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
        {!!warning && <Text style={s.warning}>{warning}</Text>}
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
