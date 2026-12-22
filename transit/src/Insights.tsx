import React, { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { useTheme, useThemedStyles } from '../../src/theme';
import { styles } from './styles';
import * as q from './queries';
import { backupText, backupTrip, type Backup } from './Plans';
import { legSun, shadeText } from './Shade';
import { useRead } from './useRead';

export type Tips = { db: q.Reader; meta: q.Schedule; choices: Pick<q.Choices, 'pace' | 'avoidStairs'> };

/** What remains after each missed change of a trip, in order. Read only when it is wanted. */
export function useBackups(tips: Tips | undefined, trip: q.PlannedTrip | undefined, from: q.Stop, to: q.Stop, on: boolean) {
  const wanted = on && !!tips && !!trip?.changes;
  return useRead(
    async () =>
      wanted
        ? Promise.all(
            trip.legs.slice(1).map((_, i) => backupTrip(tips.db, tips.meta, trip, i, from, to, tips.choices)),
          )
        : undefined,
    [tips?.db, tips?.meta, tips?.choices.pace, tips?.choices.avoidStairs, trip?.key, from.id, to.id, wanted],
  ).value;
}

/** One line under a bus ride. Nothing when no side is clearly better. */
export function ShadeRow({ db, leg }: { db: q.Reader; leg: q.RailLeg }) {
  const s = useThemedStyles(styles),
    c = useTheme();
  const { value: sunny } = useRead(
    () => legSun(db, leg),
    [db, leg.ride.trip, leg.ride.depart, leg.board.id, leg.alight.id],
  );
  if (!sunny) return null;
  return (
    <View testID="shade" style={s.strip}>
      <Icon name="weather-sunny" size={16} color={c.text2} />
      <Text style={[s.detail, { flex: 1 }]}>{shadeText(sunny)}</Text>
    </View>
  );
}

/** The way on when a change is missed, ready to be taken during the trip. */
export function PlanB({
  tips,
  trip,
  index,
  from,
  to,
  time,
  live,
  title,
  take,
}: {
  tips: Tips;
  trip: q.PlannedTrip;
  index: number;
  from: q.Stop;
  to: q.Stop;
  time: number;
  live: { arrive?: number; leave?: number };
  title: string;
  take: (b: Backup) => Promise<void> | void;
}) {
  const s = useThemedStyles(styles),
    c = useTheme();
  const [busy, wait] = useState(false);
  // Live times move a little every minute. A new search is worth it only for a real difference.
  const step = (t?: number) => (t === undefined ? undefined : Math.ceil(t / 120) * 120);
  const arrive = step(live.arrive),
    leave = step(live.leave);
  const { value: backup } = useRead(
    () => backupTrip(tips.db, tips.meta, trip, index, from, to, tips.choices, { arrive, leave }),
    [tips.db, tips.meta, trip.key, index, from.id, to.id, (arrive ?? '') + '/' + (leave ?? '')],
    0,
    true,
  );
  if (backup === undefined) return null;
  return (
    <View testID="plan-b" style={s.transfer}>
      <Text style={s.title}>{title}</Text>
      <Text style={s.detail}>
        {backup ? backupText(backup, time) : 'לפי הלוח אין נסיעה אחרת משם בשש השעות הבאות.'}
      </Text>
      {backup && (
        <View style={s.wrap}>
          <Pressable
            accessibilityRole="button"
            disabled={busy}
            onPress={async () => {
              wait(true);
              await take(backup);
            }}
            style={({ pressed }) => [s.walkButton, pressed && s.pressed]}
          >
            <Feather name="shuffle" size={16} color={c.onAccentSoft} />
            <Text style={s.walkLabel}>מעבר לתוכנית ב׳</Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}
