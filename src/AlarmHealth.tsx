import React, { useCallback, useEffect, useState } from 'react';
import { AppState, Text, TouchableOpacity, View } from 'react-native';
import * as Notifications from 'expo-notifications';
import { GeoAlarm } from '../modules/geo-alarm';
import { useAppStyles } from './appStyles';

/**
 * ⚠️ 1.54.0: a red warning at the top of the alarms tab when the next alarm is at risk: the phone
 * deleted the app's alarms (1.66.0: only when they were really found missing), Android doesn't know the next alarm, or a permission
 * that alarms need is off. Shown only when something is wrong.
 */
export default function AlarmHealthBanner({
  active,
  hasAlarms,
  onFix,
}: {
  active: boolean;
  hasAlarms: boolean;
  onFix: () => void;
}) {
  const styles = useAppStyles();
  const [issues, setIssues] = useState<string[]>([]);
  const [kills, setKills] = useState<number[]>([]);

  const check = useCallback(async () => {
    const out: string[] = [];
    try {
      const n = await Notifications.getPermissionsAsync();
      if (!n.granted) out.push('ההתראות של האפליקציה כבויות – השעון לא יופיע על המסך');
    } catch {}
    const st = GeoAlarm.ringStatus();
    if (st && !st.exact) out.push('אין הרשאה ל"שעונים ותזכורות" (שעון מדויק)');
    if (!GeoAlarm.canUseFullScreenIntent()) out.push('אין הרשאה להציג את השעון על כל המסך');
    if (!GeoAlarm.isIgnoringBatteryOptimizations()) out.push('חיסכון בסוללה מגביל את האפליקציה');
    if (st && st.exact && st.nextAt > Date.now() && !(st.systemNextAt > 0 && st.systemNextAt <= st.nextAt)) {
      out.push('השעון הבא לא רשום אצל אנדרואיד');
    }
    setIssues(out);
    setKills(GeoAlarm.appKills().map((k) => k.at));
  }, []);

  // a moment after the app re-registers its rings on open, so a ring just set again isn't reported
  useEffect(() => {
    if (!active) return;
    const t = setTimeout(check, 1500);
    return () => clearTimeout(t);
  }, [active, check]);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') setTimeout(check, 1500);
    });
    return () => sub.remove();
  }, [check]);

  const showIssues = hasAlarms && issues.length > 0;
  if (!showIssues && kills.length === 0) return null;
  const when = (t: number) =>
    `${new Date(t).toLocaleDateString('he-IL')} ${new Date(t).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' })}`;

  return (
    <View>
      {kills.length ? (
        <View style={styles.dangerBox}>
          <Text style={styles.dangerText}>📵 הטלפון מחק את השעונים של האפליקציה ({when(kills[kills.length - 1])})</Text>
          <Text style={styles.dangerSub}>
            רשמתי אותם מחדש, והם יצלצלו. כדי שזה לא יקרה בלילה: ב-HONOR → "הפעלת אפליקציות" → כבה את "נהל אוטומטית"
            ליומן ושולחן עבודה ← השאר את שלושת המתגים דולקים. אם הם כבר דולקים, הרץ את 🧪 בדיקת העמידות באשף
            האמינות (הגדרות ⚙️ ← שעונים והרשאות).
          </Text>
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
            <TouchableOpacity style={[styles.grayBtn, { flex: 1 }]} onPress={() => GeoAlarm.openAutoStartSettings()}>
              <Text style={styles.grayBtnText}>פתח הפעלת אפליקציות</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.grayBtn, { flex: 1 }]}
              onPress={() => {
                GeoAlarm.ackAppKills();
                setKills([]);
              }}
            >
              <Text style={styles.grayBtnText}>הבנתי</Text>
            </TouchableOpacity>
          </View>
        </View>
      ) : null}
      {showIssues ? (
        <TouchableOpacity style={styles.dangerBox} onPress={onFix}>
          <Text style={styles.dangerText}>⚠️ השעון הבא בסיכון</Text>
          {issues.map((t) => (
            <Text key={t} style={styles.dangerSub}>
              • {t}
            </Text>
          ))}
          <Text style={[styles.dangerSub, { fontWeight: '700' }]}>לחץ כאן לתיקון</Text>
        </TouchableOpacity>
      ) : null}
    </View>
  );
}
