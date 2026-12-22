import React, { useEffect, useState, useSyncExternalStore } from 'react';
import { AppState, Linking, Pressable, ScrollView, Text, View } from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import { useTheme, useThemedStyles } from '../../src/theme';
import { PaneModal as Modal } from '../../src/perf';
import { styles } from './styles';
import { readGrant, readServices, type Grant } from './Position';
import { listen, snapshot, steps, originNames } from './PositionLog';

const grants: Record<Grant, string> = {
  fine: 'מיקום מדויק',
  coarse: 'מיקום משוער בלבד',
  none: 'אין הרשאה',
  unknown: 'לא התקבלה תשובה',
};
function Report({ close }: { close: () => void }) {
  const s = useThemedStyles(styles),
    c = useTheme();
  const [state, set] = useState<{ permission: Grant; enabled?: boolean }>();
  const [version, refresh] = useState(0);
  const [error, fail] = useState(false);
  const report = useSyncExternalStore(listen, snapshot, snapshot);
  useEffect(() => {
    let mounted = true;
    set(undefined);
    Promise.all([readGrant(), readServices()]).then(([permission, enabled]) => {
      if (mounted) set({ permission, enabled });
    });
    const sub = AppState?.addEventListener?.('change', (next) => {
      if (next === 'active') refresh((i) => i + 1);
    });
    return () => {
      mounted = false;
      sub?.remove();
    };
  }, [version]);
  return (
    <View style={[s.page, { paddingTop: 18 }]}>
      <View style={[s.between, { paddingHorizontal: 16, paddingBottom: 10 }]}>
        <Text style={s.heading}>אבחון מיקום</Text>
        <Pressable style={s.action} accessibilityRole="button" onPress={close}>
          <Text style={s.actionLabel}>סגירה</Text>
          <Feather name="x" size={18} color={c.text} />
        </Pressable>
      </View>
      <ScrollView contentContainerStyle={s.content}>
        <View style={s.card}>
          <Text style={s.title}>תחבורה · גרסה 0.17.0</Text>
          <View style={s.between}>
            <Text style={s.detail}>הרשאה לאפליקציה</Text>
            <Text style={s.highlight}>{state ? grants[state.permission] : 'בודק…'}</Text>
          </View>
          <View style={s.between}>
            <Text style={s.detail}>שירותי מיקום בטלפון</Text>
            <Text style={s.highlight}>
              {!state
                ? 'בודק…'
                : state.enabled == null
                  ? 'לא התקבלה תשובה'
                  : state.enabled
                    ? 'פועלים'
                    : 'כבויים'}
            </Text>
          </View>
          <View style={s.wrap}>
            <Pressable style={s.action} accessibilityRole="button" onPress={() => refresh((i) => i + 1)}>
              <Feather name="refresh-cw" color={c.text} size={16} />
              <Text style={s.actionLabel}>רענון מצב</Text>
            </Pressable>
            {state && state.permission !== 'fine' && (
              <Pressable
                style={s.action}
                accessibilityRole="button"
                onPress={() => Linking.openSettings().catch(() => fail(true))}
              >
                <Text style={s.actionLabel}>הרשאות האפליקציה</Text>
              </Pressable>
            )}
          </View>
          {error && <Text style={s.warning}>פתחו את ההגדרות בטלפון כדי לבדוק הרשאות.</Text>}
        </View>
        {report ? (
          <View style={s.card}>
            <Text style={s.title}>ניסיון אחרון · {originNames[report.origin]}</Text>
            {report.rows.map(({ step, ms }, i) => (
              <View style={[s.strip, { paddingVertical: 3 }]} key={i}>
                <Feather
                  name={i === report.rows.length - 1 ? 'arrow-left' : 'circle'}
                  size={12}
                  color={i === report.rows.length - 1 ? c.accentText : c.muted}
                />
                <Text selectable style={[i === report.rows.length - 1 ? s.highlight : s.detail, { flex: 1 }]}>
                  {steps[step]}
                </Text>
                <Text style={s.small}>{(ms / 1000).toFixed(1)} שנ׳</Text>
              </View>
            ))}
          </View>
        ) : (
          <Text style={s.detail}>עדיין לא בוצע ניסיון איתור. לחצו על ״המיקום שלי״ במסך המסלול.</Text>
        )}
        <Text style={s.small}>
          האבחון מציג רק את שלבי הבדיקה ואת הזמן שחלף. הוא נשמר בזיכרון עד לסגירת האפליקציה, ללא כתובות או
          קואורדינטות.
        </Text>
      </ScrollView>
    </View>
  );
}

export function LocationDiagnostics({ link = false }: { link?: boolean }) {
  const [opened, toggle] = useState(false);
  const s = useThemedStyles(styles),
    c = useTheme();
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="אבחון מיקום"
        style={link ? [s.strip, { justifyContent: 'center', minHeight: 44 }] : s.action}
        onPress={() => toggle(true)}
      >
        <Feather name="activity" size={16} color={link ? c.muted : c.text} />
        <Text style={link ? s.small : s.actionLabel}>אבחון מיקום</Text>
      </Pressable>
      {opened && (
        <Modal visible animationType="slide" onRequestClose={() => toggle(false)}>
          <Report close={() => toggle(false)} />
        </Modal>
      )}
    </>
  );
}
