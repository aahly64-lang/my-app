import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, AppState, SafeAreaView, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import { GeoAlarm } from '../modules/geo-alarm';
import { PaneModal as Modal } from './perf';
import { Palette, useTheme } from './theme';
import { useScreenFrame } from './ui';
import { loadSounds } from './storage';

/**
 * 🩺 1.62.0: the alarm reliability wizard. Walks through every phone setting an alarm needs (HONOR first),
 * then proves it: "clear all" in recents and come back – the app reads how its process ended (a force stop
 * deletes alarms; an ordinary close doesn't). Comes back by itself after a system update, since updates can
 * reset HONOR's launch settings.
 */
const KEY = '@avi_reliability_v1';
const BUILD_KEY = '@avi_sys_build_v1';

interface Saved {
  autostart?: boolean;
  recents?: boolean;
  flip?: boolean;
  /** "clear recents" test running since (ms) */
  testStart?: number;
  last?: { at: number; ok: boolean; text: string };
}

async function loadSaved(): Promise<Saved> {
  try {
    return JSON.parse((await AsyncStorage.getItem(KEY)) || '{}') as Saved;
  } catch {
    return {};
  }
}
async function save(s: Saved) {
  await AsyncStorage.setItem(KEY, JSON.stringify(s));
}

/**
 * On app start: should the wizard open by itself? 'update' after a system update (the manual HONOR steps
 * are asked again), 'test' when a "clear recents" test is waiting for its result, else null.
 */
export async function wizardOnStart(hasAlarms: boolean): Promise<'update' | 'test' | null> {
  const s = await loadSaved();
  if (s.testStart) return 'test';
  const build = GeoAlarm.systemBuild();
  if (!build) return null;
  const old = await AsyncStorage.getItem(BUILD_KEY);
  await AsyncStorage.setItem(BUILD_KEY, build);
  if (old && old !== build && hasAlarms) {
    await save({ ...s, autostart: false, recents: false, flip: false });
    return 'update';
  }
  return null;
}

type Status = { notif: boolean; exact: boolean; full: boolean; overlay: boolean; battery: boolean; registered: boolean };

export default function ReliabilityWizard({ visible, reason, onClose }: { visible: boolean; reason: 'update' | 'test' | 'manual'; onClose: () => void }) {
  const c = useTheme();
  const st = useMemo(() => makeStyles(c), [c]);
  const frame = useScreenFrame();
  const [saved, setSaved] = useState<Saved>({});
  const [status, setStatus] = useState<Status>({ notif: false, exact: false, full: false, overlay: false, battery: false, registered: true });

  const refresh = useCallback(async () => {
    let s = await loadSaved();
    // a "clear recents" test waiting for its result
    if (s.testStart) {
      const exits = GeoAlarm.appExitsSince(s.testStart);
      const forced = exits.find((e) => e.force);
      const last = forced
        ? { at: Date.now(), ok: false, text: '❌ הטלפון סגר את האפליקציה ומחק את השעונים (רשמתי אותם מחדש). חזור על שלבים 6 ו-7 ובדוק שוב.' }
        : exits.length && !(GeoAlarm.ringStatus()?.count ?? 0)
          ? { at: Date.now(), ok: true, text: '✅ האפליקציה נסגרה, אבל לא היה אף שעון פעיל לבדוק. כדאי לחזור על הבדיקה עם שעון דלוק.' }
          : exits.length
          ? { at: Date.now(), ok: true, text: '✅ האפליקציה נסגרה והשעונים נשארו רשומים. מצוין.' }
          : { at: Date.now(), ok: true, text: '✅ האפליקציה לא נסגרה בכלל – היא נעולה ומוגנת. מצוין.' };
      s = { ...s, testStart: undefined, last };
      await save(s);
      GeoAlarm.logRing(`🩺 בדיקת עמידות: ${last.ok ? 'עברה' : 'נכשלה'}`);
      if (!last.ok) GeoAlarm.rescheduleRings();
    }
    setSaved(s);
    let notif = false;
    try {
      notif = (await Notifications.getPermissionsAsync()).granted;
    } catch {}
    const rs = GeoAlarm.ringStatus();
    setStatus({
      notif,
      exact: rs?.exact ?? true,
      full: GeoAlarm.canUseFullScreenIntent(),
      overlay: GeoAlarm.canDrawOverlays(),
      battery: GeoAlarm.isIgnoringBatteryOptimizations(),
      registered: !rs || !rs.exact || !rs.nextAt || (rs.systemNextAt > 0 && rs.systemNextAt <= rs.nextAt),
    });
  }, []);

  useEffect(() => {
    if (!visible) return;
    refresh();
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') setTimeout(refresh, 800);
    });
    return () => sub.remove();
  }, [visible, refresh]);

  const mark = async (k: 'autostart' | 'recents' | 'flip', v: boolean) => {
    const s = { ...saved, [k]: v };
    setSaved(s);
    await save(s);
  };

  const startTest = async () => {
    const s = { ...saved, testStart: Date.now() };
    setSaved(s);
    await save(s);
    Alert.alert(
      '🧪 בדיקת עמידות',
      'עכשיו:\n1. פתח את מסך "האחרונים" (הכפתור המרובע / החלקה מלמטה והחזקה).\n2. לחץ על פח האשפה ("נקה הכול").\n3. פתח שוב את האפליקציה.\n\nהאפליקציה תגיד אם השעונים נשארו רשומים.'
    );
  };

  const items: { n: number; title: string; text: string; ok: boolean; manual?: boolean; btn: string; onPress: () => void; confirm?: () => void }[] = [
    {
      n: 1,
      title: '🔔 התראות',
      text: 'בלי התראות השעון לא מופיע על המסך.',
      ok: status.notif,
      btn: 'אשר התראות',
      onPress: async () => {
        const r = await Notifications.requestPermissionsAsync();
        if (!r.granted) GeoAlarm.openAppSettings();
        refresh();
      },
    },
    { n: 2, title: '⏰ שעון מדויק', text: '"שעונים ותזכורות" – כדי שהשעון יצלצל בדיוק בזמן.', ok: status.exact, btn: 'פתח הגדרה', onPress: () => GeoAlarm.openExactAlarmSettings() },
    { n: 3, title: '📺 מסך מלא', text: 'כדי שהשעון יופיע על כל המסך גם כשהטלפון נעול.', ok: status.full, btn: 'פתח הגדרה', onPress: () => GeoAlarm.openFullScreenIntentSettings() },
    {
      n: 4,
      title: '🪟 מסך גדול גם כשהטלפון בשימוש',
      text: 'הצגה מעל אפליקציות אחרות. בלי זה, כשאתה משתמש בטלפון השעון מופיע רק כהתראה למעלה. במסך שייפתח: מצא את "יומן ושולחן עבודה" והדלק.',
      ok: status.overlay,
      btn: 'פתח הגדרה',
      onPress: () => GeoAlarm.openOverlaySettings(),
    },
    { n: 5, title: '🔋 סוללה', text: 'האפליקציה לא תוגבל בחיסכון בסוללה ("אל תאפשר" אופטימיזציה).', ok: status.battery, btn: 'אשר', onPress: () => GeoAlarm.requestIgnoreBatteryOptimizations() },
    {
      n: 6,
      title: '🚀 הפעלת אפליקציות (HONOR)',
      text: 'הכי חשוב. במסך שייפתח: מצא את "יומן ושולחן עבודה", כבה "נהל אוטומטית", ובחלון שנפתח השאר דולקים את שלושת המתגים: הפעלה אוטומטית, הפעלה משנית, הפעלה ברקע.',
      ok: !!saved.autostart,
      manual: true,
      btn: 'פתח הפעלת אפליקציות',
      onPress: () => GeoAlarm.openAutoStartSettings(),
      confirm: () => mark('autostart', true),
    },
    {
      n: 7,
      title: '🔒 נעילה ב"אחרונים"',
      text: 'פתח את מסך האפליקציות האחרונות, והחלק את הכרטיס של האפליקציה כלפי מטה (או לחץ על המנעול) עד שמופיע מנעול קטן. כך "נקה הכול" לא סוגר אותה.',
      ok: !!saved.recents,
      manual: true,
      btn: '',
      onPress: () => {},
      confirm: () => mark('recents', true),
    },
    {
      n: 8,
      title: '🔄 היפוך משתיק שעונים',
      text: 'בהגדרות הטלפון ← "תכונות נגישות"/"תנועות" ← "היפוך": אם "השתקת טיימרים ושעונים" דלוק, הפיכת הטלפון משתיקה את השעון. מומלץ לכבות.',
      ok: !!saved.flip,
      manual: true,
      btn: '',
      onPress: () => {},
      confirm: () => mark('flip', true),
    },
  ];

  const done = items.filter((i) => i.ok).length;

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={[st.safe, frame.root]}>
        <View style={st.header}>
          <Text style={st.title}>🩺 אשף אמינות לשעון</Text>
          <TouchableOpacity onPress={onClose} hitSlop={10}>
            <Text style={st.close}>✕</Text>
          </TouchableOpacity>
        </View>
        <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: frame.bottomSpace }}>
          {reason === 'update' ? (
            <View style={st.notice}>
              <Text style={st.noticeText}>📲 הטלפון התעדכן. עדכונים לפעמים מחזירים את ההגדרות של HONOR למצב "אוטומטי" – בוא נוודא שהשעון עדיין מוגן.</Text>
            </View>
          ) : null}
          <Text style={st.intro}>{`${done} מתוך ${items.length} שלבים תקינים. כשהכול ✓ – עשה את בדיקת העמידות למטה.`}</Text>
          {!status.registered ? (
            <View style={[st.notice, { backgroundColor: c.dangerSoft }]}>
              <Text style={[st.noticeText, { color: c.danger }]}>⚠️ השעון הבא לא רשום אצל אנדרואיד – סגור ופתח את האפליקציה.</Text>
            </View>
          ) : null}
          {items.map((i) => (
            <View key={i.n} style={[st.step, i.ok && st.stepOk]}>
              <View style={st.stepHead}>
                <Text style={st.num}>{i.ok ? '✓' : i.n}</Text>
                <Text style={st.stepTitle}>{i.title}</Text>
              </View>
              <Text style={st.text}>{i.text}</Text>
              <View style={st.row}>
                {i.btn && !(i.ok && !i.manual) ? (
                  <TouchableOpacity style={st.btn} onPress={i.onPress}>
                    <Text style={st.btnText}>{i.btn}</Text>
                  </TouchableOpacity>
                ) : null}
                {i.confirm ? (
                  <TouchableOpacity style={[st.btn, i.ok ? st.btnDone : st.btnGray]} onPress={() => (i.ok ? mark(i.n === 6 ? 'autostart' : i.n === 7 ? 'recents' : 'flip', false) : i.confirm!())}>
                    <Text style={[st.btnText, !i.ok && { color: c.text }]}>{i.ok ? '✓ עשיתי' : 'עשיתי'}</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            </View>
          ))}

          <View style={st.step}>
            <View style={st.stepHead}>
              <Text style={st.num}>🧪</Text>
              <Text style={st.stepTitle}>בדיקת עמידות</Text>
            </View>
            <Text style={st.text}>
              בודק באמת שהטלפון לא סוגר את האפליקציה: לוחצים "התחל", מנקים את כל האפליקציות במסך "האחרונים", וחוזרים.
            </Text>
            {saved.last ? (
              <Text style={[st.text, { marginTop: 6, fontWeight: '700', color: saved.last.ok ? c.success : c.danger }]}>
                {saved.last.text} ({new Date(saved.last.at).toLocaleDateString('he-IL')})
              </Text>
            ) : null}
            <TouchableOpacity style={st.btn} onPress={startTest}>
              <Text style={st.btnText}>{saved.testStart ? '⏳ מחכה – נקה את "האחרונים" וחזור' : '▶️ התחל בדיקה'}</Text>
            </TouchableOpacity>
          </View>

          <View style={st.step}>
            <View style={st.stepHead}>
              <Text style={st.num}>🔔</Text>
              <Text style={st.stepTitle}>צלצול אמיתי במסך נעול</Text>
            </View>
            <Text style={st.text}>בעוד דקה השעון יצלצל. נעל את המסך (אפשר גם במצב שקט) וחכה.</Text>
            <TouchableOpacity
              style={st.btn}
              onPress={async () => {
                GeoAlarm.testRing(60, (await loadSounds()).alarm ?? '');
                Alert.alert('🔔 בעוד דקה', 'נעל עכשיו את המסך וחכה לצלצול.');
              }}
            >
              <Text style={st.btnText}>🔔 צלצול בעוד דקה</Text>
            </TouchableOpacity>
          </View>
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

const makeStyles = (c: Palette) =>
  StyleSheet.create({
    safe: { flex: 1, backgroundColor: c.bg },
    header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingTop: 16, paddingBottom: 10 },
    title: { fontSize: 22, fontWeight: '800', color: c.text },
    close: { fontSize: 22, color: c.text2, paddingHorizontal: 6 },
    intro: { color: c.text2, fontSize: 14, marginBottom: 10 },
    notice: { backgroundColor: c.infoBg, borderRadius: 12, padding: 12, marginBottom: 10 },
    noticeText: { color: c.infoText, fontSize: 14, lineHeight: 20, fontWeight: '600' },
    step: { backgroundColor: c.card, borderRadius: 14, borderWidth: 1, borderColor: c.cardEdge, padding: 14, marginBottom: 10 },
    stepOk: { backgroundColor: c.okBg },
    stepHead: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 6 },
    num: { fontSize: 16, fontWeight: '800', color: c.text, minWidth: 24, textAlign: 'center' },
    stepTitle: { fontSize: 16, fontWeight: '800', color: c.text, flex: 1 },
    text: { color: c.text2, fontSize: 14, lineHeight: 20 },
    row: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
    btn: { backgroundColor: c.primary, borderRadius: 10, paddingVertical: 10, paddingHorizontal: 14, marginTop: 10, alignSelf: 'flex-start' },
    btnGray: { backgroundColor: c.subtle },
    btnDone: { backgroundColor: c.success },
    btnText: { color: c.onPrimary, fontWeight: '700', fontSize: 14 },
  });
