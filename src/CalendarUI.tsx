import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Switch, Text, TouchableOpacity, View } from 'react-native';
import { CalendarEvent, GeoAlarm, PhoneCalendar } from '../modules/geo-alarm';
import { leaveLines, meetingKey } from './leaveAt';
import { useAppStyles } from './appStyles';
import { useTheme } from './theme';
import {
  CalendarConfig,
  DEFAULT_CALENDAR,
  eventTime,
  eventYmd,
  loadCalendarConfig,
  loadMeetings,
  phoneCalendars,
  requestCalendarPermission,
  saveCalendarConfig,
  syncCalendarNow,
} from './calendarSync';
import { localDateString } from './storage';

/** Settings: tasks into Google Calendar, meetings from it into the app. */
export function CalendarSettings() {
  const styles = useAppStyles();
  const c = useTheme();
  const [cfg, setCfg] = useState<CalendarConfig>(DEFAULT_CALENDAR);
  const [cals, setCals] = useState<PhoneCalendar[]>([]);
  const [allowed, setAllowed] = useState(false);

  const refresh = useCallback(async () => {
    setCfg(await loadCalendarConfig());
    const p = GeoAlarm.calendarPermission();
    setAllowed(p.read && p.write);
    setCals(p.read ? phoneCalendars() : []);
  }, []);
  useEffect(() => {
    refresh();
  }, [refresh]);

  const update = async (next: CalendarConfig) => {
    setCfg(next);
    await saveCalendarConfig(next);
  };

  /** Turning something on asks for the calendar permission first, and picks sensible calendars. */
  const ensure = async (): Promise<PhoneCalendar[] | null> => {
    if (!allowed) {
      const ok = await requestCalendarPermission();
      if (!ok) {
        Alert.alert('אין הרשאה ליומן', 'בלי הרשאת "יומן" האפליקציה לא יכולה לכתוב ליומן או לקרוא ממנו. אפשר לאשר בהגדרות האפליקציה בטלפון.', [
          { text: 'סגור', style: 'cancel' },
          { text: 'פתח הגדרות', onPress: () => GeoAlarm.openAppSettings() },
        ]);
        return null;
      }
      setAllowed(true);
    }
    const list = phoneCalendars();
    setCals(list);
    if (!list.length) {
      Alert.alert('לא נמצאו יומנים', 'בטלפון לא נמצא יומן. צריך חשבון גוגל מחובר לטלפון, עם סנכרון יומן פעיל.');
      return null;
    }
    return list;
  };

  const writable = cals.filter((x) => x.writable);
  const calName = (x: PhoneCalendar) => (x.name && x.name !== x.account ? `${x.name}` : x.account || x.name || 'יומן');

  const toggleWrite = async (v: boolean) => {
    if (!v) return update({ ...cfg, enabled: false });
    const list = await ensure();
    if (!list) return;
    const w = list.filter((x) => x.writable);
    const pick = cfg.writeCalId && w.some((x) => x.id === cfg.writeCalId) ? cfg.writeCalId : (w.find((x) => x.google && x.primary) ?? w.find((x) => x.google) ?? w[0])?.id;
    if (!pick) {
      Alert.alert('אין יומן שאפשר לכתוב אליו', 'היומנים בטלפון הם לקריאה בלבד.');
      return;
    }
    update({ ...cfg, enabled: true, writeCalId: pick });
  };

  const toggleShow = async (v: boolean) => {
    if (!v) return update({ ...cfg, showMeetings: false });
    const list = await ensure();
    if (!list) return;
    const ids = cfg.showCalIds.filter((id) => list.some((x) => x.id === id));
    // first time: the Google calendars the user owns (not holidays / birthdays)
    const first = list.filter((x) => x.google && x.writable).map((x) => x.id);
    update({ ...cfg, showMeetings: true, showCalIds: ids.length ? ids : first.length ? first : list.map((x) => x.id) });
  };

  const row = (label: string, value: boolean, onChange: (v: boolean) => void) => (
    <View style={styles.switchRowPlain}>
      <Text style={[styles.label, { flex: 1 }]}>{label}</Text>
      <Switch trackColor={{ false: c.switchOff, true: c.accent }} thumbColor="#FFFFFF" value={value} onValueChange={onChange} />
    </View>
  );

  const calChip = (x: PhoneCalendar, active: boolean, onPress: () => void) => (
    <TouchableOpacity key={x.id} style={[styles.chip, styles.chipSpaced, active && styles.chipActive]} onPress={onPress}>
      <Text style={[styles.chipText, active && styles.chipTextActive]}>
        <Text style={{ color: x.color }}>● </Text>
        {calName(x)}
      </Text>
    </TouchableOpacity>
  );

  return (
    <View style={{ marginTop: 14 }}>
      <Text style={styles.subTitle}>📅 גוגל קלנדר</Text>
      {row('משימות עם תאריך ביומן', cfg.enabled, toggleWrite)}
      {cfg.enabled ? (
        <>
          <Text style={styles.hintText}>לאיזה יומן לכתוב:</Text>
          <View style={styles.chipsWrapRow}>
            {writable.map((x) => calChip(x, cfg.writeCalId === x.id, () => update({ ...cfg, writeCalId: x.id })))}
          </View>
          {row('📄 תוקף מסמכים ביומן', cfg.docsExpiry, (v) => update({ ...cfg, docsExpiry: v }))}
          <TouchableOpacity onPress={() => syncCalendarNow()} style={{ paddingVertical: 6 }}>
            <Text style={styles.linkText}>🔄 סנכרן עכשיו</Text>
          </TouchableOpacity>
        </>
      ) : null}
      {row('פגישות מהיומן באפליקציה', cfg.showMeetings, toggleShow)}
      {cfg.showMeetings ? (
        <>
          <Text style={styles.hintText}>מאילו יומנים להציג:</Text>
          <View style={styles.chipsWrapRow}>
            {cals.map((x) => {
              const on = cfg.showCalIds.includes(x.id);
              return calChip(x, on, () =>
                update({ ...cfg, showCalIds: on ? cfg.showCalIds.filter((i) => i !== x.id) : [...cfg.showCalIds, x.id] })
              );
            })}
          </View>
        </>
      ) : null}
      <Text style={styles.hintText}>
        משימה עם תאריך נכתבת כאירוע ביומן שבחרת (עם השעה של התזכורת, או ליום שלם). האירוע בלי התראה משלו, כי האפליקציה כבר מצלצלת. משימה חוזרת = אירוע חוזר, משימה שבוצעה מקבלת ✓, ומשימה שנמחקה יורדת מהיומן. שינוי של האירוע בגוגל קלנדר לא משנה את המשימה. הפגישות מופיעות במשימות ובסיכום הבוקר.
      </Text>
    </View>
  );
}

const WEEKDAY = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];

/** Today's and tomorrow's meetings, at the top of the tasks tab. Nothing when the feature is off or there are none. */
export function MeetingsCard({ active }: { active: boolean }) {
  const styles = useAppStyles();
  const c = useTheme();
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [open, setOpen] = useState(true);
  const [leave, setLeave] = useState<Map<string, string>>(); // 🚌 1.66.0

  const load = useCallback(async () => {
    const now = new Date();
    const from = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const to = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 2).getTime();
    const list = await loadMeetings(from, to);
    setLeave(await leaveLines());
    // past meetings of today drop out
    setEvents(list.filter((e) => e.allDay || e.end > Date.now()));
  }, []);

  useEffect(() => {
    if (!active) return;
    load();
    const t = setInterval(load, 5 * 60_000);
    return () => clearInterval(t);
  }, [active, load]);

  if (!events.length) return null;
  const today = localDateString();
  const days = Array.from(new Set(events.map(eventYmd))).sort();

  return (
    <View style={[styles.card, { paddingVertical: 10, marginTop: 6 }]}>
      <TouchableOpacity onPress={() => setOpen(!open)} style={styles.cardHeaderRow}>
        <Text style={styles.subTitle}>📅 פגישות ({events.length})</Text>
        <Text style={styles.chevron}>{open ? '▾' : '◂'}</Text>
      </TouchableOpacity>
      {open
        ? days.map((d) => {
            const [y, m, dd] = d.split('-').map(Number);
            const label = d === today ? 'היום' : `מחר, יום ${WEEKDAY[new Date(y, m - 1, dd).getDay()]}`;
            return (
              <View key={d}>
                <Text style={[styles.taskHeader, { marginTop: 6, marginBottom: 4 }]}>{label}</Text>
                {events
                  .filter((e) => eventYmd(e) === d)
                  .map((e) => (
                    <TouchableOpacity
                      key={`${e.eventId}-${e.start}`}
                      style={[styles.subtaskRow, { alignItems: 'flex-start' }]}
                      onPress={() => GeoAlarm.openCalendarEvent(e.eventId, e.start, e.end)}
                    >
                      <View style={{ width: 4, alignSelf: 'stretch', borderRadius: 2, backgroundColor: e.color || c.accent }} />
                      <View style={{ flex: 1 }}>
                        <Text style={styles.itemTitle}>{e.title || '(בלי כותרת)'}</Text>
                        <Text style={styles.itemSub}>
                          {eventTime(e)}
                          {e.location ? ` · 📍 ${e.location}` : ''}
                        </Text>
                        {leave?.has(meetingKey(e)) ? <Text style={styles.itemSub}>🚌 {leave.get(meetingKey(e))}</Text> : null}
                      </View>
                    </TouchableOpacity>
                  ))}
              </View>
            );
          })
        : null}
    </View>
  );
}
