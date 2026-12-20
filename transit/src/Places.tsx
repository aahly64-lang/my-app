import React, { useEffect, useState } from 'react';
import { Text, TextInput, Pressable, View, Keyboard } from 'react-native';
import { bounded, ensurePermission, PositionError, positionMessage } from './Position';
import { begin } from './PositionLog';
import { LocationDiagnostics } from './LocationDiagnostics';
import { suggestAddresses, Suggestion } from './Addresses';
import { NearbySummary } from './EndpointPicker';
import * as Location from 'expo-location';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Feather from '@expo/vector-icons/Feather';
import { useThemedStyles, useTheme } from '../../src/theme';
import { styles } from './styles';
import * as q from './queries';

export function Button({
  label,
  action,
  on = false,
  icon,
  disabled = false,
}: {
  label: string;
  action: () => void;
  on?: boolean;
  icon?: React.ComponentProps<typeof Feather>['name'];
  disabled?: boolean;
}) {
  const s = useThemedStyles(styles),
    c = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={action}
      style={({ pressed }) => [
        s.action,
        on && s.active,
        pressed && s.pressed,
        { maxWidth: '100%', opacity: disabled ? 0.6 : 1 },
      ]}
    >
      {icon && <Feather name={icon} size={16} color={on ? c.onAccent : c.text} />}
      <Text style={[s.actionLabel, { flexShrink: 1 }, on && s.activeLabel]}>{label}</Text>
    </Pressable>
  );
}
export function AddressSearch({
  db,
  addresses,
  query,
  choose,
  role,
  pace,
  map,
}: {
  db: q.Reader;
  addresses?: q.Reader;
  query: string;
  choose: (s: q.Stop) => void;
  role: 'board' | 'alight';
  pace: q.Pace;
  map: (s?: q.Stop) => void;
}) {
  const s = useThemedStyles(styles);
  const [found, set] = useState<q.Stop[]>([]),
    [local, offer] = useState<Suggestion[]>([]);
  const [msg, show] = useState(''),
    [busy, wait] = useState(false);
  useEffect(() => {
    if (!addresses) return;
    let active = true;
    const id = setTimeout(
      () =>
        bounded(suggestAddresses(addresses, query), 4000).then(
          (rows) => {
            if (active) offer(rows);
          },
          () => {
            if (active) show('החיפוש המקומי לא זמין. אפשר לנסות את שירות הכתובות של הטלפון.');
          },
        ),
      240,
    );
    return () => {
      active = false;
      clearTimeout(id);
    };
  }, [addresses, query]);
  async function lookup() {
    if (busy) return;
    Keyboard.dismiss();
    wait(true);
    show('');
    set([]);
    const note = begin('address');
    try {
      await ensurePermission(undefined, undefined, note);
      note('geocoding');
      const raw = await bounded(Location.geocodeAsync(query), 9000);
      const results = raw
        .filter((p) => p.latitude > 29 && p.latitude < 34 && p.longitude > 34 && p.longitude < 36.2)
        .slice(0, 3);
      if (!results.length) {
        note('addressEmpty');
        show('לא התקבלה כתובת מהטלפון. הוסיפו יישוב או סמנו נקודה במפה.');
        return;
      }
      const points = await Promise.all(
        results.map(async (p) => {
          let title = 'מיקום משוער לפי הטלפון';
          const [addr] = await bounded(Location.reverseGeocodeAsync(p), 3000).catch(() => []);
          if (addr)
            title =
              [addr.street, addr.streetNumber, addr.city ?? addr.subregion].filter(Boolean).join(' ') ||
              title;
          return q.addressPoint(title, p.latitude, p.longitude);
        }),
      );
      note('addressFound');
      set(points);
    } catch (e) {
      if (e instanceof PositionError && e.kind !== 'timeout') {
        note(e.kind);
        show(positionMessage(e));
      } else {
        note('addressError');
        show('שירות הכתובות לא השיב. אפשר לבחור תוצאה מקומית או לסמן נקודה במפה.');
      }
    } finally {
      wait(false);
    }
  }
  return (
    <View style={s.section}>
      {local.length > 1 && <Text style={s.small}>יש כמה התאמות. הוסיפו שם יישוב כדי לצמצם את החיפוש.</Text>}
      {local.map(({ point, missingHouse, streetOnly }, i) => (
        <View key={point.id} style={s.transfer}>
          <Text style={s.title}>{point.name}</Text>
          {streetOnly && (
            <Text style={s.small}>
              {missingHouse
                ? 'מספר הבית לא נמצא במאגר המקומי. אפשר לסמן את הכניסה במפה.'
                : 'נקודה משוערת ברחוב'}
            </Text>
          )}
          {(i === 0 || local.length <= 2) && <NearbySummary db={db} point={point} role={role} pace={pace} />}
          <View style={s.wrap}>
            <Button icon="map-pin" label="דיוק במפה" action={() => map(point)} on={streetOnly} />
            <Button
              label={streetOnly ? 'בחירת הרחוב בקירוב' : 'בחירת כתובת'}
              on={!streetOnly}
              action={() => choose(point)}
            />
          </View>
        </View>
      ))}
      {!!local.length && <Text style={s.small}>© OpenStreetMap · שם היישוב עשוי להיות משוער</Text>}
      <View style={s.wrap}>
        <Button
          icon="search"
          disabled={busy}
          label={busy ? 'מאתר כתובת…' : 'איתור ככתובת או מקום'}
          action={lookup}
        />
      </View>
      <Text style={s.small}>לחיצה תעביר את החיפוש לשירות הכתובות של המכשיר.</Text>
      {!!msg && (
        <>
          <Text style={s.warning}>{msg}</Text>
          <View style={s.wrap}>
            <LocationDiagnostics />
          </View>
        </>
      )}
      {found.map((p, i) => (
        <View style={s.transfer} key={i}>
          <Text style={s.title}>{p.name}</Text>
          <Text style={s.small}>תוצאת המכשיר · יש לוודא את היישוב ומספר הבית</Text>
          <NearbySummary db={db} point={p} role={role} pace={pace} />
          <View style={s.wrap}>
            <Button label="בחירת כתובת" action={() => choose(p)} on />
            <Button label="בדיקה במפה" action={() => map(p)} />
          </View>
        </View>
      ))}
    </View>
  );
}
type Intent = NonNullable<ReturnType<typeof q.readRequest>>;
export function RequestBox({
  db,
  apply,
  reset,
}: {
  db: q.Reader;
  reset?: () => void;
  apply: (a: q.Stop, b: q.Stop, v: Intent) => void;
}) {
  const s = useThemedStyles(styles),
    c = useTheme();
  const [open, toggle] = useState(false),
    [text, edit] = useState(''),
    [msg, show] = useState(''),
    [busy, wait] = useState(false);
  const [match, set] = useState<{ a: q.Stop[]; b: q.Stop[]; v: Intent }>(),
    [origin, select] = useState<q.Stop>();
  async function resolve() {
    Keyboard.dismiss();
    set(undefined);
    select(undefined);
    show('');
    const v = q.readRequest(text, q.now());
    if (!v) {
      show('כתבו מוצא ויעד עם מ ו־ל ושעה כמו 08:30. אפשר להוסיף מחר, עד, ישיר או עם רכבת.');
      return;
    }
    wait(true);
    try {
      const [a, b] = await Promise.all([q.findStops(db, v.origin), q.findStops(db, v.destination)]);
      if (!a.length || !b.length)
        show('לא נמצאה תחנה עבור ' + (!a.length ? v.origin : v.destination) + '. נסו שם תחנה או מספר.');
      else set({ a, b, v });
    } catch {
      show('לא ניתן לקרוא את התחנות.');
    } finally {
      wait(false);
    }
  }
  return (
    <View style={s.section}>
      <View style={s.wrap}>
        <Button action={() => toggle(!open)} icon="message-circle" label="תכנון במשפט אחד" on={open} />
        {!!text && reset && <Button action={reset} icon="plus" label="נסיעה חדשה" on />}
      </View>
      {open && (
        <View style={s.card}>
          <Text style={s.detail}>לדוגמה, מבית אל למחנה עמוס מחר עד 11:00</Text>
          <View style={s.field}>
            <TextInput
              accessibilityLabel="בקשת נסיעה"
              placeholder="מאיפה, לאן ובאיזו שעה?"
              placeholderTextColor={c.muted}
              style={s.input}
              maxLength={140}
              editable={!busy}
              value={text}
              onChangeText={(v) => {
                edit(v);
                set(undefined);
                show('');
              }}
              onSubmitEditing={resolve}
            />
          </View>
          <Button label={busy ? 'מחפש…' : 'איתור תחנות'} disabled={busy} action={resolve} />
          {!!msg && <Text style={s.warning}>{msg}</Text>}
          {match && (
            <>
              <Text style={s.highlight}>
                {match.v.arriveBy ? 'הגעה עד ' : 'יציאה מ־'}
                {q.clock(match.v.at)} · {q.localDay(match.v.at).split('-').reverse().join('/')}
                {match.v.railOnly ? ' · עם רכבת' : ''}
                {match.v.direct ? ' · ישיר' : ''}
                {match.v.noWalk ? ' · ללא הליכה' : ''}
              </Text>
              {origin && (
                <Button
                  label={'מוצא · ' + origin.name + ' ' + origin.code}
                  action={() => select(undefined)}
                />
              )}
              <Text style={s.title}>{origin ? 'בחירת יעד' : 'בחירת מוצא'}</Text>
              {(origin ? match.b : match.a)
                .filter((x) => x.id !== origin?.id)
                .slice(0, 8)
                .map((x) => (
                  <Pressable
                    key={x.id}
                    accessibilityRole="button"
                    style={s.result}
                    onPress={() => (origin ? apply(origin, x, match.v) : select(x))}
                  >
                    <View style={s.grow}>
                      <Text style={s.title}>
                        {x.name} · {x.code}
                      </Text>
                      <Text style={s.small}>{[x.city, x.direction].filter(Boolean).join(' · ')}</Text>
                    </View>
                  </Pressable>
                ))}
            </>
          )}
        </View>
      )}
    </View>
  );
}
const saved = 'transit.trips.v1';
type Pair = [q.Stop, q.Stop];
export function SavedPairs({
  db,
  from,
  to,
  apply,
}: {
  db: q.Reader;
  from?: q.Stop;
  to?: q.Stop;
  apply: (a: q.Stop, b: q.Stop) => void;
}) {
  const s = useThemedStyles(styles);
  const [rows, set] = useState<Pair[]>(),
    [msg, show] = useState(''),
    [open, toggle] = useState(false),
    [busy, wait] = useState(false);
  useEffect(() => {
    let active = true;
    (async () => {
      const keys: [string, string, string, string][] = JSON.parse(
        (await AsyncStorage.getItem(saved)) || '[]',
      );
      const stops = await q.getStops(
        db,
        keys.slice(0, 12).flatMap((k) => k.slice(0, 2)),
      );
      const next: Pair[] = [];
      for (const [a, b, ca, cb] of keys.slice(0, 12)) {
        const x = stops.find((t) => t.id === a && t.code === ca),
          y = stops.find((t) => t.id === b && t.code === cb);
        if (x && y) next.push([x, y]);
      }
      if (active) set(next);
    })().catch(() => {
      if (active) show('טעינת המסלולים השמורים נכשלה.');
    });
    return () => {
      active = false;
    };
  }, [db]);
  async function save(next: Pair[]) {
    if (next.length > 12) {
      show('הגעת ל־12 מסלולים. אפשר להסיר מסלול שמור.');
      return;
    }
    wait(true);
    try {
      await AsyncStorage.setItem(saved, JSON.stringify(next.map(([a, b]) => [a.id, b.id, a.code, b.code])));
      set(next);
      show('');
    } catch {
      show('השמירה במכשיר נכשלה.');
    } finally {
      wait(false);
    }
  }
  const add =
    from &&
    to &&
    !from.current &&
    !to.current &&
    rows &&
    !rows.some(([a, b]) => a.id === from.id && b.id === to.id);
  if (!add && !rows?.length && !msg) return null;
  return (
    <View style={s.section}>
      <View style={s.wrap}>
        {add && (
          <Button
            label="שמירת מוצא ויעד"
            icon="bookmark"
            disabled={busy}
            action={() => save([[from, to], ...rows])}
          />
        )}
        {!!rows?.length && (
          <Button label={'נסיעות שמורות · ' + rows.length} on={open} action={() => toggle(!open)} />
        )}
      </View>
      {open &&
        rows?.map(([a, b], i) => (
          <View key={i} style={s.between}>
            <Pressable style={s.grow} accessibilityRole="button" onPress={() => apply(a, b)}>
              <Text style={s.title}>
                {a.name} ← {b.name}
              </Text>
              <Text style={s.small}>
                {a.code} · {b.code}
              </Text>
            </Pressable>
            <Button label="הסרה" disabled={busy} action={() => save(rows.filter((_, j) => j !== i))} />
          </View>
        ))}
      {!!msg && <Text style={s.warning}>{msg}</Text>}
    </View>
  );
}
