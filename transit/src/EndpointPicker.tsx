import React, { useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  StyleSheet,
  Pressable,
  Keyboard,
  useWindowDimensions,
} from 'react-native';
import MapView, { Circle, Marker, PROVIDER_GOOGLE, LatLng } from 'react-native-maps';
import Feather from '@expo/vector-icons/Feather';
import { useTheme, useThemedStyles } from '../../src/theme';
import { PaneModal as Modal } from '../../src/perf';
import { styles } from './styles';
import { bounded } from './Position';
import { usesDeviceAddress, useNamedPoint } from './PositionAddress';
import * as q from './queries';

type Props = {
  db: q.Reader;
  role: 'board' | 'alight';
  pace: q.Pace;
  seed?: q.Stop;
  addresses?: q.Reader;
  choose: (point: q.Stop) => void;
  close: () => void;
};
export function NearbySummary({
  db,
  role,
  pace,
  point,
  showAll = false,
}: Pick<Props, 'db' | 'role' | 'pace'> & { point: q.Stop; showAll?: boolean }) {
  const s = useThemedStyles(styles);
  const [rows, show] = useState<Awaited<ReturnType<typeof q.endpointStops>>>(),
    [failed, fail] = useState(false);
  useEffect(() => {
    let active = true;
    show(undefined);
    fail(false);
    const t = setTimeout(
      () =>
        bounded(q.endpointStops(db, point, role), 5000).then(
          (r) => {
            if (active) show(r);
          },
          () => {
            if (active) fail(true);
          },
        ),
      100,
    );
    return () => {
      active = false;
      clearTimeout(t);
    };
  }, [db, point, role]);
  if (failed) return <Text style={s.warning}>לא ניתן לקרוא תחנות כרגע.</Text>;
  if (!rows) return <Text style={s.small}>בודק תחנות סמוכות…</Text>;
  if (!rows.length)
    return (
      <Text style={s.warning}>
        אין תחנת {role === 'board' ? 'עלייה' : 'ירידה'} בטווח 2 ק״מ. אפשר להזיז את הסיכה.
      </Text>
    );
  return (
    <View style={{ gap: 3 }}>
      {showAll && (
        <Text style={s.highlight}>{role === 'board' ? 'תחנות עלייה קרובות' : 'תחנות ירידה קרובות'}</Text>
      )}
      {rows.slice(0, showAll ? 3 : 1).map((r) => (
        <Text style={showAll ? s.detail : s.small} key={r.id}>
          {r.name} · {r.code} · כ־{q.footMinutes(r.meters, pace)} דק׳ הליכה
        </Text>
      ))}
      {showAll && (
        <Text style={s.small}>
          הזמנים משוערים לפי מרחק אווירי. התכנון משווה בין מספר תחנות בכיוון הנסיעה.
        </Text>
      )}
    </View>
  );
}

export function PointTools({
  db,
  role,
  pace,
  point,
  open,
}: Pick<Props, 'db' | 'role' | 'pace'> & { point: q.Stop; open: () => void }) {
  const s = useThemedStyles(styles),
    c = useTheme();
  const [expanded, toggle] = useState(false);
  const label = role === 'board' ? 'מוצא' : 'יעד';
  return (
    <View style={{ gap: 6 }}>
      <View style={s.wrap}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={'הצגה ותיקון של נקודת ה' + label + ' במפה'}
          onPress={open}
          style={s.locationAction}
        >
          <Feather name="map" color={c.accentText} size={16} />
          <Text style={s.locationText}>מפה ותיקון</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          onPress={() => toggle(!expanded)}
          style={s.locationAction}
        >
          <Text style={s.locationText}>{'תחנות ליד ה' + label}</Text>
          <Feather name={expanded ? 'chevron-up' : 'chevron-down'} color={c.accentText} size={15} />
        </Pressable>
      </View>
      {expanded && (
        <View style={s.transfer}>
          <NearbySummary db={db} role={role} pace={pace} point={point} showAll />
        </View>
      )}
    </View>
  );
}

export function EndpointPicker({ db, role, pace, seed, addresses, choose, close }: Props) {
  const s = useThemedStyles(styles),
    c = useTheme(),
    { height } = useWindowDimensions();
  const [point, pick] = useState<q.Stop | undefined>(seed);
  const map = useRef<MapView>(null);
  const namedSeed = useNamedPoint(seed, addresses);
  const title = point === seed ? namedSeed?.name : point?.name;
  const center = seed ? { latitude: seed.lat, longitude: seed.lon } : { latitude: 31.9, longitude: 35 };
  const zoom = seed ? Math.max(usesDeviceAddress(seed) ? 0.0035 : 0.009, (seed.accuracy || 0) / 20000) : 2.7;
  const region = { ...center, latitudeDelta: zoom, longitudeDelta: zoom };
  const set = (v: LatLng) => {
    if (
      !Number.isFinite(v.latitude) ||
      !Number.isFinite(v.longitude) ||
      Math.abs(v.latitude) >= 89 ||
      Math.abs(v.longitude) > 180
    )
      return;
    const next = q.addressPoint('נקודה במפה', v.latitude, v.longitude);
    if (seed && usesDeviceAddress(seed)) {
      if (q.metersBetween(seed, next) === 0) {
        pick(seed);
        return;
      }
      next.corrected = true;
      next.name = 'נקודה מתוקנת במפה';
    } else if (seed?.address && seed.name !== 'נקודה לבדיקה' && q.metersBetween(seed, next) <= 600)
      next.name = 'סיכה ליד ' + seed.name;
    pick(next);
  };
  useEffect(() => {
    Keyboard.dismiss();
  }, []);
  return (
    <Modal visible animationType="slide" onRequestClose={close}>
      <View style={[s.page, { paddingHorizontal: 16, paddingVertical: 14, gap: 12 }]}>
        <View style={s.between}>
          <Text style={s.heading}>{role === 'board' ? 'בחירת מוצא במפה' : 'בחירת יעד במפה'}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="סגירת בחירת נקודה"
            style={s.action}
            onPress={close}
          >
            <Feather name="x" size={19} color={c.text} />
          </Pressable>
        </View>
        <Text style={s.detail}>לחצו על המפה או גררו את הסיכה לכניסה הרצויה.</Text>
        <View
          style={{
            height: Math.max(155, Math.min(height * 0.46, height - 360)),
            borderRadius: 16,
            overflow: 'hidden',
          }}
        >
          <MapView
            style={StyleSheet.absoluteFill}
            provider={PROVIDER_GOOGLE}
            ref={map}
            mapType="standard"
            initialRegion={region}
            toolbarEnabled={false}
            showsMyLocationButton={false}
            moveOnMarkerPress={false}
            rotateEnabled={false}
            onPress={(e) => set(e.nativeEvent.coordinate)}
          >
            {seed?.accuracy && usesDeviceAddress(seed) ? (
              <Circle
                center={center}
                radius={seed.accuracy}
                strokeColor="#3478da"
                strokeWidth={1.5}
                fillColor="rgba(37,112,224,0.14)"
              />
            ) : null}
            {point && (
              <Marker
                coordinate={{ latitude: point.lat, longitude: point.lon }}
                draggable
                title={title}
                onDragEnd={(e) => set(e.nativeEvent.coordinate)}
              />
            )}
          </MapView>
        </View>
        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ gap: 8 }}>
          {point && (
            <>
              <Text style={s.title}>{title}</Text>
              {seed === point && !!point.accuracy && usesDeviceAddress(point) && (
                <Text style={s.detail}>דיוק כ־{point.accuracy} מ׳ · הכתובת משוערת</Text>
              )}
              {seed && seed !== point && (
                <Pressable
                  accessibilityRole="button"
                  style={s.action}
                  onPress={() => {
                    pick(seed);
                    map.current?.animateToRegion(region, 250);
                  }}
                >
                  <Feather name="rotate-ccw" size={16} color={c.text} />
                  <Text style={s.actionLabel}>חזרה לנקודה המקורית</Text>
                </Pressable>
              )}
              <NearbySummary db={db} role={role} point={point} pace={pace} showAll />
            </>
          )}
        </ScrollView>
        <Pressable
          accessibilityRole="button"
          disabled={!point}
          style={[s.action, s.active, { opacity: point ? 1 : 0.5 }]}
          onPress={() => point && choose(point)}
        >
          <Text style={[s.actionLabel, s.activeLabel]}>
            {role === 'board' ? 'אישור נקודת מוצא' : 'אישור נקודת יעד'}
          </Text>
        </Pressable>
      </View>
    </Modal>
  );
}
