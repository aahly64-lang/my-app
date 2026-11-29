import React, { useMemo, useState } from 'react';
import { Switch, Text, TouchableOpacity, View } from 'react-native';
import { GeoAlarm } from '../modules/geo-alarm';
import { useTheme } from './theme';
import { AlarmClock, localDateString } from './storage';
import { alarmRingsOnWeekday } from './rings';
import { DAY_LETTERS } from './pickers';

const MONTHS = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'];

type Patch = Pick<AlarmClock, 'skipHolidays' | 'offDays' | 'onDays'>;

/**
 * Month calendar of the days a repeating alarm won't ring. Holidays come marked (when "holidays" is on);
 * a tap on a day the alarm would ring on marks or un-marks it.
 */
export default function OffDaysCalendar({ alarm, onChange }: { alarm: AlarmClock; onChange: (p: Patch) => void }) {
  const c = useTheme();
  const today = new Date();
  const todayYmd = localDateString(today);
  const [month, setMonth] = useState(() => new Date(today.getFullYear(), today.getMonth(), 1));

  const cells = useMemo(() => {
    const first = new Date(month.getFullYear(), month.getMonth(), 1, 12);
    const count = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
    const out: ({ ymd: string; day: number; date: Date; holiday: string } | null)[] = [];
    for (let i = 0; i < first.getDay(); i++) out.push(null);
    for (let d = 1; d <= count; d++) {
      const date = new Date(month.getFullYear(), month.getMonth(), d, 12);
      out.push({ ymd: localDateString(date), day: d, date, holiday: GeoAlarm.holidayName(date.getTime()) });
    }
    while (out.length % 7) out.push(null);
    return out;
  }, [month]);

  const off = new Set(alarm.offDays ?? []);
  const on = new Set(alarm.onDays ?? []);
  const isOff = (ymd: string, holiday: string) => off.has(ymd) || (!!alarm.skipHolidays && !!holiday && !on.has(ymd));

  const toggle = (ymd: string, holiday: string) => {
    const nOff = new Set(off);
    const nOn = new Set(on);
    if (isOff(ymd, holiday)) {
      if (nOff.has(ymd)) nOff.delete(ymd);
      else nOn.add(ymd); // un-mark a holiday
    } else if (nOn.has(ymd)) nOn.delete(ymd);
    else nOff.add(ymd);
    // Past days are dropped so the lists stay short.
    onChange({ offDays: [...nOff].filter((d) => d >= todayYmd).sort(), onDays: [...nOn].filter((d) => d >= todayYmd).sort() });
  };

  const monthHolidays = cells.filter((x) => x && x.holiday) as { day: number; holiday: string }[];
  const canBack = month.getFullYear() > today.getFullYear() || month.getMonth() > today.getMonth();

  return (
    <View style={{ borderWidth: 1, borderColor: c.border, borderRadius: 12, padding: 10, marginBottom: 10, backgroundColor: c.card }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
        <Text style={{ color: c.text, fontSize: 14, fontWeight: '600', flex: 1 }}>חגים מסומנים אוטומטית</Text>
        <Switch
          trackColor={{ false: c.switchOff, true: c.accent }}
          thumbColor="#FFFFFF"
          value={!!alarm.skipHolidays}
          onValueChange={(v) => onChange({ skipHolidays: v, offDays: alarm.offDays, onDays: alarm.onDays })}
        />
      </View>

      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
        <TouchableOpacity
          disabled={!canBack}
          onPress={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}
          style={{ padding: 8, opacity: canBack ? 1 : 0.3 }}
        >
          <Text style={{ color: c.text, fontSize: 20 }}>›</Text>
        </TouchableOpacity>
        <Text style={{ color: c.text, fontSize: 16, fontWeight: '700' }}>
          {MONTHS[month.getMonth()]} {month.getFullYear()}
        </Text>
        <TouchableOpacity onPress={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))} style={{ padding: 8 }}>
          <Text style={{ color: c.text, fontSize: 20 }}>‹</Text>
        </TouchableOpacity>
      </View>

      <View style={{ flexDirection: 'row' }}>
        {DAY_LETTERS.map((l) => (
          <Text key={l} style={{ width: '14.28%', textAlign: 'center', color: c.muted, fontSize: 12, marginBottom: 4 }}>
            {l}
          </Text>
        ))}
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
        {cells.map((x, i) => {
          if (!x) return <View key={`e${i}`} style={{ width: '14.28%', height: 40 }} />;
          const past = x.ymd < todayYmd;
          const active = !past && alarmRingsOnWeekday(alarm, x.date);
          const marked = active && isOff(x.ymd, x.holiday);
          return (
            <TouchableOpacity
              key={x.ymd}
              disabled={!active}
              onPress={() => toggle(x.ymd, x.holiday)}
              style={{ width: '14.28%', height: 40, padding: 2 }}
            >
              <View
                style={{
                  flex: 1,
                  borderRadius: 8,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: marked ? c.danger : 'transparent',
                  borderWidth: x.ymd === todayYmd ? 1.5 : 0,
                  borderColor: c.accent,
                }}
              >
                <Text
                  style={{
                    color: marked ? '#FFFFFF' : active ? c.text : c.muted,
                    opacity: active ? 1 : 0.45,
                    fontSize: 14,
                    fontWeight: marked || x.holiday ? '700' : '400',
                  }}
                >
                  {x.day}
                </Text>
                {x.holiday ? (
                  <View style={{ width: 4, height: 4, borderRadius: 2, backgroundColor: marked ? '#FFFFFF' : c.danger, marginTop: 1 }} />
                ) : null}
              </View>
            </TouchableOpacity>
          );
        })}
      </View>

      {monthHolidays.length ? (
        <Text style={{ color: c.text2, fontSize: 12.5, marginTop: 6 }}>
          {'חגים החודש: ' + monthHolidays.map((h) => `${h.holiday} (${h.day})`).join(', ')}
        </Text>
      ) : null}
      <Text style={{ color: c.muted, fontSize: 12, marginTop: 6, lineHeight: 17 }}>
        אדום = השעון לא יצלצל. לחיצה על יום מסמנת או מבטלת. ימים באפור – השעון לא מצלצל בהם ממילא. נקודה = חג.
      </Text>
    </View>
  );
}
