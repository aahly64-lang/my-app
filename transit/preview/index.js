import React, { useState, useEffect } from 'react';
import * as Notifications from 'expo-notifications';
import { registerRootComponent } from 'expo';
import { I18nManager, SafeAreaView, StatusBar, Text, useColorScheme } from 'react-native';
import { SQLiteProvider, useSQLiteContext } from 'expo-sqlite';
import {
  useFonts,
  Heebo_400Regular,
  Heebo_500Medium,
  Heebo_600SemiBold,
  Heebo_700Bold,
  Heebo_800ExtraBold,
} from '@expo-google-fonts/heebo';
import { DARK, LIGHT, ThemeContext } from './src/theme';
import TransitPane from './transit/src/TransitPane';
import { updater } from './transit/src/ScheduleControl';
import databaseName from './db-name';
import addressName from './address-name';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});
I18nManager.allowRTL(true);
I18nManager.forceRTL(true);
const source = { assetId: require('./israel.db') };
const init = async (db) => {
  await db.execAsync('PRAGMA query_only=ON');
  if (!(await db.getFirstAsync('SELECT firstDay,lastDay FROM meta'))) throw Error('Missing schedule');
};
const directory = { assetId: require('./addresses.db') };
function AddressScreen({ settings, db }) {
  return <TransitPane db={db} addresses={useSQLiteContext()} source={settings} />;
}
function Screen({ settings }) {
  const db = useSQLiteContext();
  const [failed, fail] = useState(false);
  if (failed) return <TransitPane db={db} source={settings} />;
  return (
    <SQLiteProvider
      databaseName={addressName}
      assetSource={directory}
      onError={() => setTimeout(() => fail(true), 0)}
    >
      <AddressScreen db={db} settings={settings} />
    </SQLiteProvider>
  );
}
function Loaded({ ready, settings }) {
  useEffect(() => {
    ready(true);
  }, [ready]);
  return <Screen settings={settings} />;
}
function Preview() {
  const c = useColorScheme() === 'dark' ? DARK : LIGHT;
  const [selected, select] = useState();
  useEffect(() => {
    if (!updater) {
      select(databaseName);
      return;
    }
    updater.selected(databaseName).then(
      (name) => select(name || databaseName),
      () => select(databaseName),
    );
  }, []);
  function activate(name) {
    setReady(false);
    setError(false);
    select(name);
  }
  const [ready, setReady] = useState(false);
  const [error, setError] = useState(false);
  const [fonts, fontError] = useFonts({
    Heebo_400Regular,
    Heebo_500Medium,
    Heebo_600SemiBold,
    Heebo_700Bold,
    Heebo_800ExtraBold,
  });
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <StatusBar barStyle={c.dark ? 'light-content' : 'dark-content'} backgroundColor={c.bg} />
      <ThemeContext.Provider value={c}>
        {!ready && !error && !fontError && (
          <Text style={{ color: c.text, padding: 24 }}>טוען לוח נסיעות…</Text>
        )}
        {error || fontError ? (
          <Text style={{ color: c.text, padding: 24 }}>
            טעינת גרסת הבדיקה נכשלה. יש לבדוק את חבילת הנתונים.
          </Text>
        ) : fonts && selected ? (
          <SQLiteProvider
            key={selected}
            databaseName={selected}
            assetSource={selected === databaseName ? source : undefined}
            onInit={init}
            onError={() =>
              setTimeout(() => (selected === databaseName ? setError(true) : activate(databaseName)), 0)
            }
          >
            <Loaded ready={setReady} settings={{ name: selected, base: databaseName, activate }} />
          </SQLiteProvider>
        ) : null}
      </ThemeContext.Provider>
    </SafeAreaView>
  );
}
registerRootComponent(Preview);
