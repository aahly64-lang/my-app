// Scroll wheels for choosing a duration (like the alarm-clock time picker, but with seconds).
// Our own: Android's built-in spinner only does hours:minutes.
import React, { useEffect, useRef, useState } from 'react';
import { I18nManager, NativeScrollEvent, NativeSyntheticEvent, ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { useTheme } from './theme';

const ITEM_H = 44;
const VISIBLE = 5; // odd: the middle row is the chosen one

function Wheel({ values, index, onChange, label, pad }: { values: number[]; index: number; onChange: (i: number) => void; label: string; pad?: boolean }) {
  const c = useTheme();
  const ref = useRef<ScrollView>(null);
  const [cur, setCur] = useState(index);
  const reported = useRef(index);

  // the parent changed the value (not from this wheel) → move there
  useEffect(() => {
    if (index === reported.current) return;
    reported.current = index;
    setCur(index);
    ref.current?.scrollTo({ y: index * ITEM_H, animated: false });
  }, [index]);

  const at = (y: number) => Math.max(0, Math.min(values.length - 1, Math.round(y / ITEM_H)));
  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => setCur(at(e.nativeEvent.contentOffset.y));
  const settle = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const i = at(e.nativeEvent.contentOffset.y);
    setCur(i);
    if (i !== reported.current) {
      reported.current = i;
      onChange(i);
    }
  };

  return (
    <View style={{ width: 78, alignItems: 'center' }}>
      <Text style={{ color: c.muted, fontSize: 13, marginBottom: 4 }}>{label}</Text>
      <View style={{ height: ITEM_H * VISIBLE, width: '100%' }}>
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            top: ITEM_H * Math.floor(VISIBLE / 2),
            left: 0,
            right: 0,
            height: ITEM_H,
            borderTopWidth: 2,
            borderBottomWidth: 2,
            borderColor: c.accent,
          }}
        />
        <ScrollView
          ref={ref}
          nestedScrollEnabled
          showsVerticalScrollIndicator={false}
          snapToInterval={ITEM_H}
          decelerationRate="fast"
          contentOffset={{ x: 0, y: index * ITEM_H }}
          onLayout={() => ref.current?.scrollTo({ y: reported.current * ITEM_H, animated: false })}
          onScroll={onScroll}
          scrollEventThrottle={32}
          onMomentumScrollEnd={settle}
          onScrollEndDrag={settle}
          contentContainerStyle={{ paddingVertical: ITEM_H * Math.floor(VISIBLE / 2) }}
        >
          {values.map((v, i) => (
            <TouchableOpacity
              key={v}
              activeOpacity={0.6}
              style={{ height: ITEM_H, alignItems: 'center', justifyContent: 'center' }}
              onPress={() => {
                ref.current?.scrollTo({ y: i * ITEM_H, animated: true });
                setCur(i);
                reported.current = i;
                onChange(i);
              }}
            >
              <Text style={i === cur ? { color: c.text, fontSize: 28, fontWeight: '700' } : { color: c.muted, fontSize: 21 }}>
                {pad ? String(v).padStart(2, '0') : String(v)}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      </View>
    </View>
  );
}

const range = (from: number, to: number, step = 1) => {
  const out: number[] = [];
  for (let v = from; v <= to; v += step) out.push(v);
  return out;
};
const nearest = (list: number[], v: number) => list.reduce((b, x, i) => (Math.abs(x - v) < Math.abs(list[b] - v) ? i : b), 0);

/** Hours (optional) : minutes : seconds wheels. `value` and `onChange` in seconds. */
export function DurationWheels({ value, onChange, hours = true, maxMinutes = 59, secStep = 1, seconds = true, labels = ['שעות', 'דקות', 'שניות'] }: { value: number; onChange: (sec: number) => void; hours?: boolean; maxMinutes?: number; secStep?: number; seconds?: boolean; labels?: [string, string, string] }) {
  const c = useTheme();
  const H = range(0, 23);
  const M = range(0, maxMinutes);
  const S = range(0, 59, secStep);
  const h = hours ? Math.min(23, Math.floor(value / 3600)) : 0;
  const m = Math.min(maxMinutes, Math.floor((hours ? value % 3600 : value) / 60));
  const s = value % 60;
  const hi = h;
  const mi = m;
  const si = nearest(S, s);
  const set = (nh: number, nm: number, ns: number) => onChange(nh * 3600 + nm * 60 + ns);
  const colon = <Text style={{ color: c.text, fontSize: 28, fontWeight: '700', marginTop: 18, marginHorizontal: 2 }}>:</Text>;
  return (
    // always hours on the left, like a clock. `direction: 'ltr'` is ignored on Android,
    // so in RTL (Hebrew) the row is reversed instead: row-reverse starts from the left.
    <View style={{ flexDirection: I18nManager.isRTL ? 'row-reverse' : 'row', justifyContent: 'center', alignItems: 'center', marginVertical: 8 }}>
      {hours ? (
        <>
          <Wheel values={H} index={hi} label={labels[0]} pad={!seconds} onChange={(i) => set(H[i], M[mi], S[si])} />
          {colon}
        </>
      ) : null}
      <Wheel values={M} index={mi} label={labels[1]} pad={hours} onChange={(i) => set(H[hi], M[i], S[si])} />
      {seconds ? (
        <>
          {colon}
          <Wheel values={S} index={si} label={labels[2]} pad onChange={(i) => set(H[hi], M[mi], S[i])} />
        </>
      ) : null}
    </View>
  );
}
