import React, { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useThemedStyles } from '../../src/theme';
import { styles } from './styles';
import { Button } from './Places';
import { FixedTrip, fixedText } from './FixedTrip';
import { useOutside } from './Outside';
import { loadSaved, maxSaved, newSaved, onSaved, samePlaces, storeSaved, type SavedTrip } from './Saved';
import * as q from './queries';

const detail = (p: q.Stop) => p.code || 'כתובת';
/** The saved trips on the search form. An address is saved as well as a stop. */
export function SavedTrips({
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
  const outside = useOutside();
  const [rows, set] = useState<SavedTrip[]>(),
    [msg, show] = useState(''),
    [open, toggle] = useState(false),
    [editing, edit] = useState<string>(),
    [busy, wait] = useState(false);
  useEffect(() => {
    let active = true;
    const read = () =>
      loadSaved(db).then(
        (list) => {
          if (active) set(list);
        },
        () => {
          if (active) show('טעינת המסלולים השמורים נכשלה.');
        },
      );
    void read();
    const stop = onSaved(read);
    return () => {
      active = false;
      stop();
    };
  }, [db]);
  async function save(next: SavedTrip[]) {
    if (next.length > maxSaved) {
      show('הגעת ל־' + maxSaved + ' מסלולים. אפשר להסיר מסלול שמור.');
      return;
    }
    wait(true);
    try {
      await storeSaved(next);
      set(next);
      edit(undefined);
      show('');
      outside?.changed();
    } catch {
      show('השמירה במכשיר נכשלה.');
    } finally {
      wait(false);
    }
  }
  const device = (p: q.Stop) => p.current && !p.address;
  const add = from && to && !device(from) && !device(to) && rows && !rows.some((t) => samePlaces(t, from, to));
  if (!add && !rows?.length && !msg) return null;
  return (
    <View style={s.section}>
      <View style={s.wrap}>
        {add && (
          <Button
            label="שמירת מוצא ויעד"
            icon="bookmark"
            disabled={busy}
            action={() => save([newSaved(from, to), ...rows])}
          />
        )}
        {!!rows?.length && (
          <Button label={'נסיעות שמורות · ' + rows.length} on={open} action={() => toggle(!open)} />
        )}
      </View>
      {open &&
        rows?.map((t) => (
          <View key={t.id} style={s.section}>
            <Pressable style={s.grow} accessibilityRole="button" onPress={() => apply(t.from, t.to)}>
              <Text style={s.title}>
                {t.from.name} ← {t.to.name}
              </Text>
              <Text style={s.small}>
                {t.fixed ? fixedText(t.fixed) : detail(t.from) + ' · ' + detail(t.to)}
              </Text>
            </Pressable>
            <View style={s.wrap}>
              <Button
                label={t.fixed ? 'שינוי הנסיעה הקבועה' : 'נסיעה קבועה'}
                icon="repeat"
                on={editing === t.id}
                disabled={busy}
                action={() => edit(editing === t.id ? undefined : t.id)}
              />
              <Button label="הסרה" disabled={busy} action={() => save(rows.filter((x) => x !== t))} />
            </View>
            {editing === t.id && (
              <FixedTrip
                value={t.fixed}
                suggested={{ days: [], time: '08:00' }}
                busy={busy}
                save={(fixed) => save(rows.map((x) => (x === t ? { ...t, fixed } : x)))}
              />
            )}
          </View>
        ))}
      {!!msg && <Text style={s.warning}>{msg}</Text>}
    </View>
  );
}
