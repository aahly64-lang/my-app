import React, { useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { useTheme, useThemedStyles } from '../../src/theme';
import { styles } from './styles';
import { Button } from './Places';
import type { SavedTrip } from './Saved';
import { dayName } from './TripText';

const letters = ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'ש׳'];
export function readTime(text: string) {
  const m = /^\s*(\d{1,2})[:.]?(\d{2})\s*$/.exec(text);
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return;
  return m[1].padStart(2, '0') + ':' + m[2];
}
export const fixedText = ({ days, time }: NonNullable<SavedTrip['fixed']>) =>
  (days.length === 1 ? 'כל ' + dayName(days[0]) : 'ימים ' + days.map((d) => letters[d]).join(' ')) + ' ב־' + time;

/** The days and the time of a weekly trip. */
export function FixedTrip({
  value,
  suggested,
  busy,
  save,
}: {
  value: SavedTrip['fixed'];
  suggested: NonNullable<SavedTrip['fixed']>;
  busy: boolean;
  save: (fixed: SavedTrip['fixed']) => void;
}) {
  const s = useThemedStyles(styles),
    c = useTheme();
  const [days, pick] = useState((value ?? suggested).days),
    [time, type] = useState((value ?? suggested).time);
  const right = readTime(time);
  return (
    <View style={s.section}>
      <Text style={s.small}>נסיעה קבועה מופיעה בסיכום הבוקר ביום שלה, עם שעת היציאה והקו.</Text>
      <View style={s.wrap}>
        {letters.map((label, d) => (
          <Button
            key={d}
            label={label}
            on={days.includes(d)}
            action={() => pick(days.includes(d) ? days.filter((x) => x !== d) : [...days, d].sort())}
          />
        ))}
      </View>
      <View style={s.field}>
        <Text style={s.detail}>יציאה מהשעה</Text>
        <TextInput
          accessibilityLabel="שעת היציאה הקבועה"
          keyboardType="numbers-and-punctuation"
          maxLength={5}
          placeholder="08:00"
          placeholderTextColor={c.muted}
          style={s.input}
          value={time}
          onChangeText={type}
        />
      </View>
      <View style={s.wrap}>
        <Button
          label="שמירת הנסיעה הקבועה"
          icon="check"
          on
          disabled={busy || !days.length || !right}
          action={() => right && save({ days, time: right })}
        />
        {!!value && <Button label="לא קבועה" disabled={busy} action={() => save(undefined)} />}
      </View>
    </View>
  );
}
