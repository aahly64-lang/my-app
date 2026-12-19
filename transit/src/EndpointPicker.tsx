import React, { useEffect, useState } from 'react';
import {
  Modal,
  View,
  Text,
  ScrollView,
  StyleSheet,
  Pressable,
  Keyboard,
  useWindowDimensions,
} from 'react-native';
import MapView, { Marker, PROVIDER_GOOGLE, LatLng } from 'react-native-maps';
import Feather from '@expo/vector-icons/Feather';
import { useTheme, useThemedStyles } from '../../src/theme';
import { styles } from './styles';
import { bounded } from './Position';
import * as q from './queries';

type Props = {
  db: q.Reader;
  role: 'board' | 'alight';
  pace: q.Pace;
  seed?: q.Stop;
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
export function EndpointPicker({ db, role, pace, seed, choose, close }: Props) {
  const s = useThemedStyles(styles),
    c = useTheme(),
    { height } = useWindowDimensions();
  const [point, pick] = useState<q.Stop | undefined>(seed);
  const center = seed ? { latitude: seed.lat, longitude: seed.lon } : { latitude: 31.9, longitude: 35 };
  const zoom = seed ? Math.max(0.009, (seed.accuracy || 0) / 20000) : 2.7;
  const set = (v: LatLng) => {
    if (!Number.isFinite(v.latitude) || !Number.isFinite(v.longitude) || Math.abs(v.latitude) >= 89) return;
    const next = q.addressPoint('נקודה במפה', v.latitude, v.longitude);
    if (seed?.address && seed.name !== 'נקודה לבדיקה' && q.metersBetween(seed, next) <= 600)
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
            initialRegion={{ ...center, latitudeDelta: zoom, longitudeDelta: zoom }}
            toolbarEnabled={false}
            showsMyLocationButton={false}
            moveOnMarkerPress={false}
            rotateEnabled={false}
            onPress={(e) => set(e.nativeEvent.coordinate)}
          >
            {point && (
              <Marker
                coordinate={{ latitude: point.lat, longitude: point.lon }}
                draggable
                title={point.name}
                onDragEnd={(e) => set(e.nativeEvent.coordinate)}
              />
            )}
          </MapView>
        </View>
        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ gap: 8 }}>
          {point && (
            <>
              <Text style={s.title}>{point.name}</Text>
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
