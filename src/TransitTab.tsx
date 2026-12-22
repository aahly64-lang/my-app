// 🚌 The transit side of the tools tab. The screens and the search live in transit/src; this file opens the
// timetable that ships with the app (or a newer one the phone downloaded) and passes it on.
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Text, TouchableOpacity, View } from 'react-native';
import { SQLiteProvider, useSQLiteContext, type SQLiteDatabase } from 'expo-sqlite';
import TransitPane from '../transit/src/TransitPane';
import { OutsideContext, type Outside } from '../transit/src/Outside';
import { updater, type ScheduleSource } from '../transit/src/ScheduleControl';
import { addressName, addresses, scheduleName, schedule } from './transitData';
import { onTransitRestored } from './transitStore';
import { useTheme } from './theme';

const open = async (db: SQLiteDatabase) => {
  await db.execAsync('PRAGMA query_only=ON');
  if (!(await db.getFirstAsync('SELECT firstDay,lastDay FROM meta'))) throw Error('Missing schedule');
};
const version = 'תחבורה 0.23.0';

function WithAddresses({ db, source, active }: { db: SQLiteDatabase; source: ScheduleSource; active: boolean }) {
  return <TransitPane db={db} addresses={useSQLiteContext()} source={source} active={active} version={version} />;
}

function Screen({ source, active, onReady }: { source: ScheduleSource; active: boolean; onReady: () => void }) {
  const db = useSQLiteContext();
  const [noAddresses, setNoAddresses] = useState(false);
  useEffect(onReady, [onReady]);
  // Without the address list everything else still works.
  if (noAddresses) return <TransitPane db={db} source={source} active={active} version={version} />;
  return (
    <SQLiteProvider
      databaseName={addressName}
      assetSource={{ assetId: addresses }}
      onError={() => setTimeout(() => setNoAddresses(true), 0)}
    >
      <WithAddresses db={db} source={source} active={active} />
    </SQLiteProvider>
  );
}

function TransitTab({ active, outside }: { active: boolean; outside?: Outside }) {
  const c = useTheme();
  const [selected, setSelected] = useState<string>();
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [restored, setRestored] = useState(0);
  useEffect(() => onTransitRestored(() => setRestored((n) => n + 1)), []);
  const choose = useCallback(() => {
    setFailed(false);
    if (!updater) {
      setSelected(scheduleName);
      return;
    }
    updater.selected(scheduleName).then(
      (name) => setSelected(name || scheduleName),
      () => setSelected(scheduleName)
    );
  }, []);
  useEffect(choose, [choose]);
  const activate = useCallback(
    (name: string) => {
      if (name === selected) return;
      setReady(false);
      setFailed(false);
      setSelected(name);
    },
    [selected]
  );
  const onReady = useCallback(() => setReady(true), []);
  const source = useMemo(
    () => (selected ? { name: selected, base: scheduleName, activate } : undefined),
    [selected, activate]
  );
  if (failed)
    return (
      <View style={{ padding: 24, gap: 14, alignItems: 'center' }}>
        <Text style={{ color: c.text, fontSize: 16, textAlign: 'center' }}>
          לוח הנסיעות לא נפתח. ייתכן שאין מספיק מקום פנוי בטלפון.
        </Text>
        <TouchableOpacity
          accessibilityRole="button"
          onPress={choose}
          style={{ backgroundColor: c.accent, borderRadius: 12, paddingHorizontal: 18, paddingVertical: 11 }}
        >
          <Text style={{ color: c.onAccent, fontSize: 15, fontWeight: '700' }}>ניסיון נוסף</Text>
        </TouchableOpacity>
      </View>
    );
  return (
    <View style={{ flex: 1 }}>
      {!ready && (
        <View style={{ padding: 24, gap: 12, alignItems: 'center' }}>
          <ActivityIndicator color={c.accentText} />
          <Text style={{ color: c.text2, fontSize: 15, textAlign: 'center' }}>
            פותח את לוח הנסיעות… בפעם הראשונה זה לוקח קצת יותר זמן.
          </Text>
        </View>
      )}
      {source && (
        <SQLiteProvider
          key={source.name + '/' + restored}
          databaseName={source.name}
          assetSource={source.name === scheduleName ? { assetId: schedule } : undefined}
          onInit={open}
          onError={() =>
            setTimeout(() => (source.name === scheduleName ? setFailed(true) : activate(scheduleName)), 0)
          }
        >
          <OutsideContext.Provider value={outside}>
            <Screen source={source} active={active} onReady={onReady} />
          </OutsideContext.Provider>
        </SQLiteProvider>
      )}
    </View>
  );
}
// Hidden, it is not re-drawn with every change in the documents.
export default React.memo(TransitTab);
