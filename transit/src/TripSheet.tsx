import React, { useState } from 'react';
import { Pressable, ScrollView, Share, Text, View, useWindowDimensions } from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import { PaneModal as Modal } from '../../src/perf';
import { useTheme, useThemedStyles } from '../../src/theme';
import { styles } from './styles';
import { Button } from './Places';
import { FixedTrip, fixedText } from './FixedTrip';
import { useOutside } from './Outside';
import { loadSaved, maxSaved, newSaved, samePlaces, storeSaved, type SavedTrip } from './Saved';
import { tripLines, tripSubtitle, tripText, weekday } from './TripText';
import * as q from './queries';

/** The phone's own position is saved as the address that it had. */
const lasting = (p: q.Stop) => (p.current && !p.address ? q.addressPoint(p.name, p.lat, p.lon) : p);
/** The one button in an open card, and the window that it opens. */
export function TripSheet({ db, trip, from, to }: { db: q.Reader; trip: q.PlannedTrip; from: q.Stop; to: q.Stop }) {
  const s = useThemedStyles(styles),
    c = useTheme();
  const { height } = useWindowDimensions();
  const outside = useOutside();
  const [open, toggle] = useState(false),
    [busy, wait] = useState(false),
    [done, say] = useState<{ row: string; text: string; bad?: boolean }>(),
    [saved, set] = useState<SavedTrip>();
  const name = 'נסיעה ל' + to.name;
  async function run(row: string, work: () => Promise<string>) {
    if (busy) return;
    wait(true);
    say(undefined);
    try {
      const text = await work();
      if (text) say({ row, text });
    } catch {
      say({ row, text: 'הפעולה לא הצליחה. נסו שוב.', bad: true });
    } finally {
      wait(false);
    }
  }
  const share = () =>
    run('share', async () => {
      await Share.share({ message: tripText(trip, from, to) });
      return '';
    });
  const task = () =>
    run('task', async () => {
      // Ten minutes before leaving, or on leaving when that is already behind.
      const now = q.now();
      const remindAt = [trip.leave - 600, trip.leave].find((t) => t > now + 30);
      await outside!.addTask({
        title: name + ' · ' + tripLines(trip),
        notes: tripText(trip, from, to, true),
        day: q.localDay(trip.leave),
        remindAt,
      });
      return 'נוסף למשימות. ' + (remindAt ? 'תזכורת ב־' + q.clock(remindAt, now) : 'בלי תזכורת, שעת היציאה כבר עברה');
    });
  const note = () =>
    run('note', async () => {
      await outside!.addNote({ title: name, body: tripText(trip, from, to, true) });
      return 'נשמר בפתקים';
    });
  const keep = () =>
    run('save', async () => {
      const list = await loadSaved(db);
      const a = lasting(from),
        b = lasting(to);
      const known = list.find((t) => samePlaces(t, a, b));
      if (!known && list.length >= maxSaved) return 'הגעת ל־' + maxSaved + ' נסיעות. אפשר להסיר אחת בטופס החיפוש.';
      const next = known ?? newSaved(a, b);
      if (!known) await storeSaved([next, ...list]);
      set(next);
      return known ? 'הנסיעה כבר שמורה' : 'נשמר ב״נסיעות שמורות״';
    });
  const fix = (fixed: SavedTrip['fixed']) =>
    run('save', async () => {
      const list = await loadSaved(db);
      await storeSaved(list.map((t) => (t.id === saved!.id ? { ...t, fixed } : t)));
      set({ ...saved!, fixed });
      outside?.changed();
      return fixed ? 'נסיעה קבועה · ' + fixedText(fixed) : 'הנסיעה נשארה שמורה, בלי יום קבוע';
    });
  const alarm = (minutes: number) =>
    run('alarm', async () => {
      const at = trip.leave - minutes * 60;
      const set = await outside!.addAlarm({ at, label: name + ' · יציאה ב־' + q.clock(trip.leave) });
      return set ? 'השעון יצלצל ב־' + q.clock(at, q.now()) : 'השעה ' + q.clock(at, q.now()) + ' כבר עברה';
    });
  const row = (key: string, icon: string, title: string, detail: string, action?: () => void, more?: React.ReactNode) => (
    <View key={key} style={s.sheetRow}>
      <Pressable
        accessibilityRole={action ? 'button' : undefined}
        accessibilityLabel={action ? title : undefined}
        disabled={!action || busy}
        onPress={action}
        style={({ pressed }) => [s.sheetButton, pressed && s.pressed]}
      >
        <Text style={s.sheetIcon}>{icon}</Text>
        <View style={s.grow}>
          <Text style={s.title}>{title}</Text>
          <Text style={s.small}>{detail}</Text>
          {done?.row === key && (
            <Text accessibilityLiveRegion="polite" style={done.bad ? s.warning : s.highlight}>
              {done.text}
            </Text>
          )}
        </View>
      </Pressable>
      {more}
    </View>
  );
  return (
    <>
      <Pressable
        accessibilityRole="button"
        onPress={() => {
          say(undefined);
          set(undefined);
          toggle(true);
        }}
        style={({ pressed }) => [s.wideButton, pressed && s.pressed]}
      >
        <Text style={s.wideLabel}>📤 שתף או שמור את הנסיעה</Text>
      </Pressable>
      {open && (
        <Modal visible transparent animationType="slide" onRequestClose={() => toggle(false)}>
          <View style={s.sheetBack}>
            <Pressable accessibilityLabel="סגירת החלון" style={s.sheetSpace} onPress={() => toggle(false)} />
            <View style={[s.sheet, { maxHeight: height * 0.88 }]}>
              <View style={s.between}>
                <Text style={[s.heading, { flex: 1 }]}>מה לעשות עם הנסיעה?</Text>
                <Pressable accessibilityRole="button" accessibilityLabel="סגירה" hitSlop={12} onPress={() => toggle(false)}>
                  <Feather name="x" size={24} color={c.text} />
                </Pressable>
              </View>
              <Text style={s.small}>{tripSubtitle(trip)}</Text>
              <ScrollView style={{ flexShrink: 1 }} keyboardShouldPersistTaps="handled">
                {row('share', '📤', 'שתף', 'הודעה מוכנה לוואטסאפ עם המסלול ושעת ההגעה', share)}
                {!!outside && row('task', '✅', 'הוסף למשימות', 'עם תאריך ותזכורת לפני היציאה', task)}
                {!!outside && row('note', '📝', 'שמור בפתק', 'כל שלבי הנסיעה, אפשר לערוך', note)}
                {row(
                  'save',
                  '⭐',
                  'שמור נסיעה',
                  'תופיע ב״נסיעות שמורות״, גם מכתובת',
                  keep,
                  saved && (
                    <FixedTrip
                      key={saved.id}
                      value={saved.fixed}
                      suggested={{ days: [weekday(trip.leave)], time: q.clock(trip.leave) }}
                      busy={busy}
                      save={fix}
                    />
                  ),
                )}
                {!!outside &&
                  row(
                    'alarm',
                    '⏰',
                    'שעון מעורר לנסיעה',
                    'כמה זמן צריך להתארגן?',
                    undefined,
                    <View style={s.wrap}>
                      {[30, 45, 60].map((n) => (
                        <Button key={n} label={n + ' דק׳'} disabled={busy} action={() => alarm(n)} />
                      ))}
                    </View>,
                  )}
              </ScrollView>
            </View>
          </View>
        </Modal>
      )}
    </>
  );
}
