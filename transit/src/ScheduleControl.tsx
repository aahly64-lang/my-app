import React, { useEffect, useState } from 'react';
import { NativeModules, Pressable, Text, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Feather from '@expo/vector-icons/Feather';
import { useThemedStyles, useTheme } from '../../src/theme';
import { styles } from './styles';
import { Button } from './Places';

type Updater = {
  selected: (base: string) => Promise<string>;
  rollback: (base: string) => Promise<string>;
  refresh: (name: string, auto: boolean) => Promise<string>;
  progress: () => Promise<string>;
  stop: () => void;
};
export const updater: Updater | undefined = NativeModules?.ScheduleUpdates;
export type ScheduleSource = { name: string; base: string; activate: (name: string) => void };
const pref = 'transit.autoUpdate.v1';
const errors: Record<string, string> = {
  network: 'ההורדה ממשרד התחבורה נכשלה. בדקו את חיבור הרשת ונסו שוב.',
  storage: 'אין אפשרות לשמור את העדכון.',
  old: 'הלוח שהתקבל ישן יותר או מחוץ לטווח התאריכים.',
  space: 'נדרשים לפחות 550 מ״ב פנויים לעדכון.',
  cancelled: 'העדכון בוטל.',
  metered: 'העדכון הופסק כי החיבור עבר לרשת מוגבלת.',
  busy: 'עדכון כבר מתבצע.',
  memory: 'אין די זיכרון פנוי. סגרו יישומים אחרים ונסו שוב.',
  invalid: 'הלוח שהתקבל לא עבר את בדיקות התקינות.',
  unsafe: 'גודל הקובץ אינו מתאים לעדכון.',
};
export function ScheduleControl({ source, lastDay }: { source?: ScheduleSource; lastDay?: string }) {
  const s = useThemedStyles(styles),
    c = useTheme();
  const [open, toggle] = useState(false),
    [busy, loading] = useState(false),
    [enabled, enable] = useState(false);
  const [message, show] = useState(''),
    [progress, report] = useState(''),
    [pending, ready] = useState('');
  const [confirmation, confirm] = useState(false),
    [error, fail] = useState(false);
  const name = source?.name;
  async function refresh(auto: boolean) {
    if (!updater || !name || busy) return;
    loading(true);
    confirm(false);
    report('בודק עדכונים…');
    fail(false);
    show('');
    try {
      const response = await updater.refresh(name, auto);
      if (response === 'same') {
        if (!auto) show('הלוח במכשיר זהה ללוח שפורסם.');
      } else if (response !== 'skip') {
        ready(response);
        show('הלוח עבר בדיקת תקינות. הוא יופעל בפתיחה הבאה של האפליקציה.');
        toggle(true);
      }
    } catch (e) {
      fail(true);
      show((errors[(e as { code: string }).code] ?? 'לא ניתן לעדכן את הלוח.') + ' הלוח הנוכחי נשמר.');
    } finally {
      loading(false);
      report('');
    }
  }
  useEffect(() => {
    if (!updater || !name) return;
    let mounted = true;
    AsyncStorage.getItem(pref)
      .then((v) => {
        if (mounted && v === 'on') {
          enable(true);
          refresh(true);
        }
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [name]);
  useEffect(() => {
    if (!busy || !updater) return;
    let active = true;
    const id = setInterval(() => {
      updater
        ?.progress()
        .then((v) => {
          if (active && v) report(v);
        })
        .catch(() => {});
    }, 850);
    return () => {
      active = false;
      clearInterval(id);
    };
  }, [busy]);
  const canUpdate = !!updater && !!source;
  const date = lastDay?.split('-').reverse().join('/');
  async function automatic() {
    try {
      await AsyncStorage.setItem(pref, enabled ? 'off' : 'on');
      enable(!enabled);
      show('');
      fail(false);
      if (!enabled) refresh(true);
    } catch {
      fail(true);
      show('לא ניתן לשמור את הגדרות העדכון.');
    }
  }
  async function rollback() {
    if (!source || !updater || busy) return;
    loading(true);
    try {
      await AsyncStorage.setItem(pref, 'off');
      const previous = await updater.rollback(source.base);
      ready('');
      enable(false);
      fail(false);
      show('הלוח הקודם נבחר. העדכון האוטומטי כבוי.');
      if (previous !== source.name) source.activate(previous);
    } catch {
      fail(true);
      show('שחזור הלוח נכשל.');
    } finally {
      loading(false);
    }
  }
  return (
    <>
      <View style={s.between}>
        <Text style={s.hero}>תחבורה</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="לוח מתוכנן ועדכונים"
          accessibilityState={{ expanded: open }}
          disabled={!canUpdate}
          style={s.status}
          onPress={() => toggle(!open)}
        >
          <Feather
            name={busy ? 'refresh-cw' : error ? 'alert-circle' : 'clock'}
            color={c.onAccentSoft}
            size={15}
          />
          <Text style={s.statusLabel}>{busy ? 'מעדכן לוח' : pending ? 'עדכון מוכן' : 'לוח מתוכנן בלבד'}</Text>
          {canUpdate && (
            <Feather name={open ? 'chevron-up' : 'chevron-down'} color={c.onAccentSoft} size={14} />
          )}
        </Pressable>
      </View>
      {canUpdate && open && (
        <View style={s.card}>
          <Text style={s.title}>לוח משרד התחבורה{date ? ' · עד ' + date : ''}</Text>
          <Text style={s.detail}>
            כ־150 מ״ב להורדה. גודל הקובץ עשוי להשתנות. השאירו את האפליקציה פתוחה לסיום העיבוד.
          </Text>
          {busy ? (
            <>
              <Text style={s.highlight}>{progress}</Text>
              <Button label="ביטול העדכון" action={() => updater?.stop()} />
            </>
          ) : pending ? (
            <>
              <Button on label="הפעלת הלוח החדש" action={() => source.activate(pending)} />
              <Text style={s.small}>
                הפעלה כעת תסגור את החיפוש הפתוח. תזכורות שנקבעו קודם נשארות בשעות המקוריות.
              </Text>
            </>
          ) : (
            <>
              <View style={s.wrap}>
                <Button
                  label={confirmation ? 'אישור הורדה' : 'עדכון כעת'}
                  icon="download"
                  on={confirmation}
                  action={() => (confirmation ? refresh(false) : confirm(true))}
                />
                {confirmation && <Button label="ביטול" action={() => confirm(false)} />}
              </View>
              {confirmation && <Text style={s.small}>עדכון ידני עשוי להשתמש בחבילת הגלישה.</Text>}
              <Button
                label="עדכון אוטומטי ברשת לא מוגבלת"
                on={enabled}
                icon={enabled ? 'check-square' : 'square'}
                action={automatic}
              />
              <Text style={s.small}>
                בפתיחת האפליקציה, אחת לשישה ימים לכל היותר לאחר בדיקה מוצלחת. חיפוש מסלולים פעיל לא ייסגר.
              </Text>
            </>
          )}
          {!busy && (name?.startsWith('feed-') || !!pending) && (
            <Button label="חזרה ללוח קודם" icon="rotate-ccw" action={rollback} />
          )}
          {!!message && (
            <Text accessibilityLiveRegion="polite" style={error ? s.warning : s.detail}>
              {message}
            </Text>
          )}
        </View>
      )}
    </>
  );
}
