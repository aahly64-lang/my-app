// "🎯 מאמן" sub-tab of the fitness tab (1.44.0): pick an exercise, start the live camera, see recent sets.

import * as ImagePicker from 'expo-image-picker';
import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Linking, ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { useAppStyles } from '../appStyles';
import { Palette, useThemedStyles } from '../theme';
import { confirm } from '../ui';
import { CoachSetResult } from './analyzer';
import CoachLive from './CoachLive';
import CoachSummary from './CoachSummary';
import { VoiceMode } from './feedback';
import { poseCameraAvailable, poseRelease, poseWarmup } from './PoseCamera';
import { PROFILES, profileOf } from './profiles';
import { CoachPrefs, DEFAULT_COACH_PREFS, deleteCoachSet, loadCoachPrefs, loadCoachSets, saveCoachPrefs } from './store';

const VOICE: [VoiceMode, string][] = [
  ['rep', 'בכל חזרה'],
  ['end', 'בסוף הסט'],
  ['off', 'כבוי'],
];

function whenText(at: number): string {
  const d = new Date(at);
  const now = new Date();
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const days = Math.round((new Date(now.toDateString()).getTime() - new Date(d.toDateString()).getTime()) / 86400000);
  if (days === 0) return `היום ${hm}`;
  if (days === 1) return 'אתמול';
  return `${d.getDate()}/${d.getMonth() + 1}`;
}

/** Ask for the camera; if the phone holds the answer back (see start()), check again after 2.5 s. */
async function askCamera(): Promise<ImagePicker.PermissionResponse> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (r: ImagePicker.PermissionResponse) => {
      if (done) return;
      done = true;
      resolve(r);
    };
    ImagePicker.requestCameraPermissionsAsync().then(finish, () => ImagePicker.getCameraPermissionsAsync().then(finish));
    const poll = (n: number) =>
      setTimeout(() => {
        if (done) return;
        ImagePicker.getCameraPermissionsAsync().then((r) => {
          if (r.granted || n >= 60) finish(r);
          else poll(n + 1);
        });
      }, n === 0 ? 2500 : 1000);
    poll(0);
  });
}

export default function CoachPane({ active, dataVersion, onLogChanged }: { active: boolean; dataVersion: number; onLogChanged: () => void }) {
  const styles = useAppStyles();
  const s = useThemedStyles(makeStyles);
  const [prefs, setPrefs] = useState<CoachPrefs>(DEFAULT_COACH_PREFS);
  const [sets, setSets] = useState<CoachSetResult[]>([]);
  const [live, setLive] = useState(false);
  const [shown, setShown] = useState<CoachSetResult | null>(null);
  const [tapAt, setTapAt] = useState(0);

  // The body model takes a few seconds to get ready: prepare it as soon as this tab is shown,
  // and free its memory a minute after leaving the tab.
  useEffect(() => {
    if (active) {
      poseWarmup();
      return;
    }
    const t = setTimeout(poseRelease, 60000);
    return () => clearTimeout(t);
  }, [active]);

  const reload = useCallback(() => {
    loadCoachSets().then(setSets);
  }, []);
  useEffect(() => {
    loadCoachPrefs().then(setPrefs);
    reload();
  }, [dataVersion, reload]);

  const setP = (p: Partial<CoachPrefs>) => {
    const next = { ...prefs, ...p };
    setPrefs(next);
    saveCoachPrefs(next);
  };

  const start = async () => {
    const t0 = Date.now();
    if (!poseCameraAvailable) {
      Alert.alert('🎯 מאמן', 'צריך להתקין את הגרסה החדשה של האפליקציה כדי להשתמש במצלמה.');
      return;
    }
    // 1.44.6: only check when it was already allowed. Asking again every time made some phones (HONOR)
    // hold the answer until the app was left and reopened – that was the "camera opens only after leaving".
    let perm = await ImagePicker.getCameraPermissionsAsync();
    if (!perm.granted) perm = await askCamera();
    if (!perm.granted) {
      Alert.alert('🎯 מאמן', 'בלי הרשאת מצלמה אי אפשר לנתח את התנועה. אפשר לאשר בהגדרות הטלפון.', [
        { text: 'סגור', style: 'cancel' },
        { text: 'להגדרות', onPress: () => Linking.openSettings() },
      ]);
      return;
    }
    setTapAt(t0);
    setLive(true);
  };

  const prof = profileOf(prefs.ex);
  const recent = sets.slice(0, 6);

  return (
    <ScrollView contentContainerStyle={styles.deskContent} keyboardShouldPersistTaps="handled">
      <View style={styles.card}>
        <Text style={styles.subTitle}>איזה תרגיל?</Text>
        {PROFILES.map((p, i) => {
          const on = p.id === prefs.ex;
          return (
            <TouchableOpacity key={p.id} style={[s.exRow, i > 0 && !on && s.exSep, on && s.exOn]} onPress={() => setP({ ex: p.id })} activeOpacity={0.7}>
              <View style={s.exIcon}>
                <Text style={s.exIconText}>{p.icon}</Text>
              </View>
              <View style={styles.flex1}>
                <Text style={s.exName}>{p.he}</Text>
                <Text style={s.exFocus}>{p.focus}</Text>
              </View>
              <Text style={s.viewPill}>📷 {p.view === 'side' ? 'מהצד' : 'מלפנים'}</Text>
            </TouchableOpacity>
          );
        })}
      </View>

      <TouchableOpacity style={s.startBtn} onPress={start} activeOpacity={0.8}>
        <Text style={s.startText}>▶️ התחל – מצלמה חיה</Text>
      </TouchableOpacity>
      <Text style={s.placeHint}>{prof.placeHint}</Text>
      <Text style={s.privacy}>הכול בטלפון, בלי אינטרנט. הסרטון לא נשמר.</Text>

      <View style={styles.card}>
        <Text style={styles.subTitle}>🔊 הערות קוליות</Text>
        <View style={s.segRow}>
          {VOICE.map(([m, label]) => (
            <TouchableOpacity key={m} style={[styles.segment, prefs.voice === m && styles.segmentOn]} onPress={() => setP({ voice: m })}>
              <Text style={[styles.segmentText, prefs.voice === m && styles.segmentTextOn]}>{label}</Text>
            </TouchableOpacity>
          ))}
        </View>
      </View>

      <View style={styles.card}>
        <Text style={styles.subTitle}>אחרונים</Text>
        {recent.length === 0 ? (
          <Text style={styles.hintText}>עוד אין סטים. אחרי סט מופיע כאן סיכום.</Text>
        ) : (
          recent.map((x) => (
            <TouchableOpacity
              key={x.id}
              style={s.recentRow}
              onPress={() => setShown(x)}
              onLongPress={() =>
                confirm('🗑 מחיקה', 'למחוק את הניתוח הזה? (מה שנשמר ביומן האימונים נשאר)', 'מחק', async () => {
                  await deleteCoachSet(x.id);
                  reload();
                })
              }
            >
              <Text style={s.recentText} numberOfLines={1}>
                {profileOf(x.ex).he} · {x.reps.length} חזרות{x.partial ? ` (${x.full} מלאות)` : ''} · {whenText(x.at)}
              </Text>
              {x.entryId ? <Text style={s.savedMark}>✓ ביומן</Text> : null}
            </TouchableOpacity>
          ))
        )}
        {recent.length ? <Text style={styles.hintText}>לחיצה – הסיכום. לחיצה ארוכה – מחיקה.</Text> : null}
      </View>

      {live ? (
        <CoachLive
          prof={prof}
          prefs={prefs}
          tapAt={tapAt}
          onPrefs={setP}
          onClose={() => setLive(false)}
          onDone={(r) => {
            setLive(false);
            reload();
            setShown(r);
          }}
        />
      ) : null}
      {shown ? (
        <CoachSummary
          set={shown}
          onClose={() => setShown(null)}
          onChanged={(r) => {
            setShown(r);
            reload();
          }}
          onLogChanged={onLogChanged}
          onAgain={() => {
            setShown(null);
            setP({ ex: shown.ex });
            start();
          }}
          active={active}
        />
      ) : null}
    </ScrollView>
  );
}

const makeStyles = (c: Palette) => ({
  exRow: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 10, paddingVertical: 10, paddingHorizontal: 8, marginHorizontal: -8, borderRadius: 14, borderWidth: 2, borderColor: 'transparent' },
  exSep: { borderTopWidth: 1, borderTopColor: c.borderSoft },
  exOn: { borderColor: c.accent },
  exIcon: { width: 44, height: 44, borderRadius: 12, backgroundColor: c.subtle, alignItems: 'center' as const, justifyContent: 'center' as const },
  exIconText: { fontSize: 22 },
  exName: { fontSize: 16, fontWeight: '700' as const, color: c.text },
  exFocus: { fontSize: 12.5, color: c.muted, marginTop: 2 },
  viewPill: { fontSize: 11.5, color: c.onAccentSoft, backgroundColor: c.accentSoft, borderRadius: 8, paddingHorizontal: 7, paddingVertical: 3, overflow: 'hidden' as const },
  startBtn: { backgroundColor: c.accent, borderRadius: 18, minHeight: 64, alignItems: 'center' as const, justifyContent: 'center' as const, paddingVertical: 16 },
  startText: { color: c.onAccent, fontSize: 20, fontWeight: '800' as const },
  placeHint: { textAlign: 'center' as const, color: c.text2, fontSize: 13.5, lineHeight: 19, marginTop: 10, marginHorizontal: 8 },
  privacy: { textAlign: 'center' as const, color: c.muted, fontSize: 12.5, marginTop: 4, marginBottom: 14 },
  segRow: { flexDirection: 'row' as const, gap: 6 },
  recentRow: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 8, paddingVertical: 8, borderTopWidth: 1, borderTopColor: c.borderSoft },
  recentText: { flex: 1, color: c.text2, fontSize: 14 },
  savedMark: { color: c.success, fontSize: 12, fontWeight: '700' as const },
});
