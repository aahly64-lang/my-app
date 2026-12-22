import React, { useState } from 'react';
import { Keyboard, Pressable, Text, View } from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { useTheme, useThemedStyles } from '../../src/theme';
import { styles } from './styles';
import { clock, inRange, localDay, now, type Schedule } from './queries';

type Props = {
  meta: Schedule;
  at: number;
  live: boolean;
  arrive?: boolean;
  setArrive?: (v: boolean) => void;
  change: (seconds?: number) => void;
};

const dayLabel = new Intl.DateTimeFormat('he-IL', {
  weekday: 'long',
  timeZone: 'Asia/Jerusalem',
});
const dateText = (day: string) => day.split('-').reverse().join('/');

// Android combines the selected part with the other fields of value in the named zone.
export function DeparturePicker({ meta, at, live, change, arrive, setArrive }: Props) {
  const c = useTheme(),
    s = useThemedStyles(styles);
  const [warning, setWarning] = useState('');
  const day = localDay(at);
  const limits = (d: string) => new Date(d + 'T10:00:00Z');
  const valid = inRange(meta, at);
  function edit(mode: 'date' | 'time') {
    Keyboard.dismiss();
    setWarning('');
    const fail = () => setWarning('לא ניתן לפתוח את בורר התאריך והשעה. נסו שוב.');
    const initial = valid ? new Date(at * 1000) : limits(day < meta.firstDay ? meta.firstDay : meta.lastDay);
    try {
      DateTimePickerAndroid.open({
        mode,
        value: initial,
        timeZoneName: 'Asia/Jerusalem',
        ...(mode === 'date'
          ? {
              minimumDate: limits(meta.firstDay),
              maximumDate: limits(meta.lastDay),
            }
          : { is24Hour: true, minuteInterval: 1 }),
        positiveButton: { label: 'אישור' },
        negativeButton: { label: 'ביטול' },
        onError: fail,
        onChange: (event, picked) => {
          if (event.type !== 'set' || !picked) return;
          // Explicit hours always include departures exactly at the selected minute.
          const seconds = Math.floor(picked.getTime() / 60000) * 60;
          if (!Number.isFinite(seconds) || !inRange(meta, seconds)) {
            setWarning('הבחירה מחוץ לטווח של לוח הנסיעות.');
            return;
          }
          change(seconds);
        },
      });
    } catch {
      fail();
    }
  }

  return (
    <View style={s.departure}>
      <View style={s.between}>
        <Text style={s.heading}>{arrive ? 'מתי מגיעים?' : 'מתי יוצאים?'}</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ selected: live }}
          style={({ pressed }) => [s.nowButton, live && s.active, pressed && s.pressed]}
          onPress={() => {
            Keyboard.dismiss();
            setWarning('');
            change();
          }}
        >
          <Feather name="zap" size={15} color={live ? c.onAccent : c.accentText} />
          <Text style={[s.actionLabel, live && s.activeLabel]}>עכשיו</Text>
        </Pressable>
      </View>
      {setArrive && (
        <View style={s.tabs}>
          {['יציאה מ־', 'הגעה עד'].map((label, i) => (
            <Pressable
              key={label}
              accessibilityRole="tab"
              accessibilityState={{ selected: !!arrive === !!i }}
              onPress={() => {
                setWarning('');
                setArrive(!!i);
              }}
              style={[s.tab, !!arrive === !!i && s.active]}
            >
              <Text style={[s.tabLabel, !!arrive === !!i && s.activeLabel]}>{label}</Text>
            </Pressable>
          ))}
        </View>
      )}
      <View style={s.departureRow}>
        <Pressable
          accessibilityLabel={arrive ? 'בחירת תאריך הגעה' : 'בחירת תאריך יציאה'}
          accessibilityRole="button"
          accessibilityValue={{ text: dateText(day) }}
          onPress={() => edit('date')}
          style={({ pressed }) => [s.dateButton, pressed && s.pressed]}
        >
          <Feather name="calendar" size={19} color={c.accentText} />
          <View style={s.grow}>
            <Text style={s.small}>
              {day === localDay(now()) ? 'היום' : dayLabel.format(new Date(at * 1000))}
            </Text>
            <Text style={s.dateValue}>{dateText(day)}</Text>
          </View>
          <Feather name="chevron-down" size={16} color={c.text2} />
        </Pressable>
        <Pressable
          accessibilityLabel={arrive ? 'בחירת שעת הגעה' : 'בחירת שעת יציאה'}
          accessibilityRole="button"
          accessibilityValue={{ text: clock(at) }}
          onPress={() => edit('time')}
          style={({ pressed }) => [s.dateButton, s.timeButton, pressed && s.pressed]}
        >
          <Feather name="clock" size={19} color={c.accentText} />
          <View style={s.grow}>
            <Text style={s.small}>{arrive ? 'שעת הגעה' : 'שעת יציאה'}</Text>
            <Text style={s.time}>{clock(at)}</Text>
          </View>
          <Feather name="chevron-down" size={16} color={c.text2} />
        </Pressable>
      </View>
      {!!warning && (
        <Text accessibilityRole="alert" style={s.warning}>
          {warning}
        </Text>
      )}
    </View>
  );
}
