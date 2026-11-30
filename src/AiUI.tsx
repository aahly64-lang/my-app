// 🤖 settings section (inside "הגדרות וגיבוי"): the user's own free Gemini key.
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Linking, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { useTheme } from './theme';
import { AiConfig, DAILY_CAP, loadAi, saveAi, testAi, usageToday } from './ai';

const KEY_URL = 'https://aistudio.google.com/apikey';

export const AI_HOWTO =
  '1. לחץ "פתח את Google AI Studio" ותתחבר עם החשבון שלך.\n' +
  '2. לחץ "Create API key".\n' +
  '3. בחר "Create API key in new project" (פרויקט חדש – לא My Maps Project!).\n' +
  '4. העתק את המפתח (מתחיל ב-AQ. או ב-AIza) והדבק כאן.\n\n' +
  'כדי שזה יישאר בחינם תמיד: לא לוחצים "Set up billing" / "Upgrade" ולא מחברים כרטיס אשראי לפרויקט הזה. ' +
  'בלי חיוב מחובר גוגל לא יכולה לחייב – כשהמכסה החינמית נגמרת הבקשה פשוט לא עובדת עד מחר.';

type Styles = Record<'section' | 'intro' | 'stepTitle' | 'backupBtn' | 'backupBtnText' | 'restoreBtn' | 'restoreText', any>;

export function AiSettings({ styles, visible }: { styles: Styles; visible: boolean }) {
  const c = useTheme();
  const [cfg, setCfg] = useState<AiConfig>({});
  const [draft, setDraft] = useState('');
  const [used, setUsed] = useState(0);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!visible) return;
    loadAi().then(setCfg);
    usageToday().then(setUsed);
  }, [visible]);

  const put = async (next: AiConfig) => {
    setCfg(next);
    await saveAi(next);
  };

  const check = async (quiet = false) => {
    setBusy(true);
    try {
      await testAi();
      if (!quiet) Alert.alert('🤖 בינה מלאכותית', '✓ החיבור עובד.');
      return true;
    } catch (e: any) {
      Alert.alert('🤖 בינה מלאכותית', e?.message ?? 'החיבור נכשל.');
      return false;
    } finally {
      setBusy(false);
      usageToday().then(setUsed);
    }
  };

  const saveKey = async () => {
    const key = draft.trim().replace(/\s+/g, '');
    // old keys start with AIza, new ones (since mid-2026) with AQ. – accept any long key without spaces
    if (key.length < 20) {
      Alert.alert('מפתח', 'המפתח קצר מדי. בדוק שהעתקת את כולו (לחיצה על סמל ההעתקה ליד המפתח ב-AI Studio).');
      return;
    }
    await put({ key, enabled: true });
    setDraft('');
    if (await check(true)) Alert.alert('🤖 בינה מלאכותית', '✓ המפתח נשמר והחיבור עובד.\nעכשיו בלשונית 🥗 תזונה ← ✍️ אני בונה יש "🤖 כתוב מה אכלת" בכל ארוחה.');
  };

  const howto = () =>
    Alert.alert('איך מקבלים מפתח חינמי', AI_HOWTO, [
      { text: 'סגור', style: 'cancel' },
      { text: 'פתח את Google AI Studio', onPress: () => Linking.openURL(KEY_URL) },
    ]);

  const removeKey = () =>
    Alert.alert('מחיקת המפתח', 'למחוק את המפתח מהטלפון? (המפתח עצמו נשאר בחשבון הגוגל שלך.)', [
      { text: 'ביטול', style: 'cancel' },
      { text: 'מחק', style: 'destructive', onPress: () => put({}) },
    ]);

  const on = cfg.enabled !== false;
  return (
    <>
      <Text style={styles.section}>🤖 בינה מלאכותית (חינם)</Text>
      <Text style={styles.intro}>
        עוזר חכם של גוגל (Gemini), עם מפתח חינמי שלך. אין חיוב: בפרויקט בלי כרטיס אשראי גוגל לא יכולה לחייב, וכשהמכסה היומית נגמרת זה פשוט
        מפסיק לעבוד עד מחר. צריך אינטרנט. שום דבר לא נשלח לבד – רק כשלוחצים על כפתור 🤖. בגרסה החינמית גוגל רשאית להשתמש במה שנשלח
        לשיפור השירות שלה, אז לא לכתוב שם דברים פרטיים.
      </Text>
      {cfg.key ? (
        <>
          <Text style={[styles.intro, { color: on ? c.okText : c.muted }]}>
            {on ? '✓ מחובר' : '⏸ כבוי'} · מפתח …{cfg.key.slice(-4)} · היום: {used} מתוך {DAILY_CAP} בקשות
          </Text>
          {on ? (
            <TouchableOpacity style={styles.backupBtn} onPress={() => check()} disabled={busy}>
              {busy ? <ActivityIndicator color={c.onAccent} /> : <Text style={styles.backupBtnText}>🔌 בדוק חיבור</Text>}
            </TouchableOpacity>
          ) : null}
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <TouchableOpacity style={[styles.backupBtn, styles.restoreBtn, { flex: 1 }]} onPress={() => put({ ...cfg, enabled: !on })}>
              <Text style={[styles.backupBtnText, styles.restoreText]}>{on ? '⏸ כבה' : '▶️ הפעל'}</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.backupBtn, styles.restoreBtn, { flex: 1 }]} onPress={removeKey}>
              <Text style={[styles.backupBtnText, styles.restoreText]}>🗑 מחק מפתח</Text>
            </TouchableOpacity>
          </View>
        </>
      ) : (
        <>
          <TouchableOpacity style={[styles.backupBtn, styles.restoreBtn]} onPress={howto}>
            <Text style={[styles.backupBtnText, styles.restoreText]}>📖 איך מקבלים מפתח חינמי (2 דקות)</Text>
          </TouchableOpacity>
          <TextInput
            value={draft}
            onChangeText={setDraft}
            placeholder="הדבק כאן את המפתח (AQ.… או AIza…)"
            placeholderTextColor={c.muted}
            autoCapitalize="none"
            autoCorrect={false}
            style={{
              borderWidth: 1.5,
              borderColor: c.border,
              backgroundColor: c.card,
              color: c.text,
              borderRadius: 14,
              paddingHorizontal: 12,
              paddingVertical: 10,
              fontSize: 15,
              marginBottom: 10,
              textAlign: 'left',
            }}
          />
          <TouchableOpacity style={styles.backupBtn} onPress={saveKey} disabled={busy || !draft.trim()}>
            {busy ? <ActivityIndicator color={c.onAccent} /> : <Text style={styles.backupBtnText}>💾 שמור ובדוק</Text>}
          </TouchableOpacity>
        </>
      )}
      <Text style={styles.intro}>המפתח נשמר רק בטלפון – לא בגיבוי ולא בשום מקום אחר.</Text>
    </>
  );
}
