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
import databaseName from './db-name';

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
};
function Screen() {
  return <TransitPane db={useSQLiteContext()} />;
}
function Loaded({ ready }) {
  useEffect(() => {
    ready(true);
  }, [ready]);
  return <Screen />;
}
function Preview() {
  const c = useColorScheme() === 'dark' ? DARK : LIGHT;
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
        ) : fonts ? (
          <SQLiteProvider
            databaseName={databaseName}
            assetSource={source}
            onInit={init}
            onError={() => setTimeout(() => setError(true), 0)}
          >
            <Loaded ready={setReady} />
          </SQLiteProvider>
        ) : null}
      </ThemeContext.Provider>
    </SafeAreaView>
  );
}
registerRootComponent(Preview);
