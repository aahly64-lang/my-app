// ⚙️ settings section "✨ חיבור ל-Claude ו-ChatGPT" (1.31.0).
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Switch, Text, TouchableOpacity, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { useTheme } from './theme';
import { AiLinkConfig, loadAiLink, mcpUrl, registerAiLink, resetAiLinkCloud, syncAiLink, updateAiLink } from './aiLink';
import { setupAiLinkBackground } from './aiLinkTask';

type Styles = Record<'section' | 'intro' | 'stepTitle' | 'backupBtn' | 'backupBtnText' | 'restoreBtn' | 'restoreText', any>;

const TITLE = '✨ חיבור ל-Claude ו-ChatGPT';

export const AI_LINK_HOWTO =
  'Claude (באתר claude.ai או באפליקציה במחשב):\n' +
  '1. הגדרות ← Connectors (מחברים).\n' +
  '2. "Add custom connector" (הוסף מחבר מותאם).\n' +
  '3. שם: יומן ושולחן עבודה. כתובת: להדביק את מה שהעתקת. ← Add.\n' +
  '4. בצ\'אט חדש לוודא שהמחבר דולק (כפתור + או סמל הכלים).\n\n' +
  'ChatGPT (באתר chatgpt.com):\n' +
  '1. הגדרות ← Apps & Connectors ← Advanced settings ← להדליק Developer mode.\n' +
  '2. חזרה ל-Apps & Connectors ← Create (צור).\n' +
  '3. שם: יומן ושולחן עבודה. MCP Server URL: להדביק את הכתובת. Authentication: No authentication. לסמן שאתה סומך ← Create.\n' +
  '4. בצ\'אט: + ← Developer mode ← לבחור "יומן ושולחן עבודה".\n\n' +
  'אחר כך אפשר לשאול למשל: "מה המשימות שלי השבוע?", "תוסיף משימה לקנות חלב מחר ב-9", "תעביר את השעון של 6:30 ל-7", "איך התקדמתי בלחיצת חזה?", "תבנה לי תוכנית אימון ל-3 ימים בשבוע", "מה פג תוקף בחודשיים הקרובים?" (צריך להדליק "📄 גם מסמכים").';

function ago(at?: number): string {
  if (!at) return 'עוד לא';
  const m = Math.round((Date.now() - at) / 60000);
  if (m < 1) return 'עכשיו';
  if (m < 60) return `לפני ${m} דק׳`;
  const d = new Date(at);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function AiLinkSettings({ styles, visible }: { styles: Styles; visible: boolean }) {
  const c = useTheme();
  const [cfg, setCfg] = useState<AiLinkConfig>({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (visible) loadAiLink().then(setCfg);
  }, [visible]);

  const refresh = async () => setCfg(await loadAiLink());

  const syncNow = async (quiet = false) => {
    setBusy(true);
    try {
      await syncAiLink();
      const now = await loadAiLink();
      setCfg(now);
      if (!quiet) Alert.alert(TITLE, now.lastError ? '⚠️ ' + now.lastError : '✓ המידע עודכן בענן.');
    } finally {
      setBusy(false);
    }
  };

  const copy = async (key = cfg.key) => {
    if (!key) return;
    await Clipboard.setStringAsync(mcpUrl(key));
    Alert.alert(TITLE, '📋 הכתובת הועתקה.\nאל תשתף אותה עם אף אחד – מי שיש לו אותה יכול לראות את המשימות, הפתקים, השעונים והאימונים שלך.', [
      { text: 'סגור', style: 'cancel' },
      { text: '📖 איך מחברים', onPress: howto },
    ]);
  };

  const howto = () => Alert.alert('איך מחברים', AI_LINK_HOWTO);

  const turnOn = async (allowWrite: boolean) => {
    setBusy(true);
    try {
      const key = cfg.key ?? (await registerAiLink());
      await updateAiLink({ enabled: true, key, allowWrite, lastError: undefined });
      await syncAiLink();
      await setupAiLinkBackground();
      const now = await loadAiLink();
      setCfg(now);
      if (now.lastError) Alert.alert(TITLE, '⚠️ ' + now.lastError);
      else await copy(key);
    } catch (e: any) {
      Alert.alert(TITLE, 'ההפעלה נכשלה: ' + (e?.message ?? 'אין חיבור לאינטרנט?'));
    } finally {
      setBusy(false);
    }
  };

  const askOn = () =>
    Alert.alert(
      TITLE,
      'המשימות, הפתקים, השעונים והאימונים יישמרו גם בענן (Supabase, בחינם), כדי ש-Claude ו-ChatGPT יוכלו לקרוא אותם.\n\n' +
        'לא נשלחים: פתקים נעולים, פתקים שנמחקו, מסמכים, מיקומים ומפתח ה-AI.\n\n' +
        'לאפשר להם גם לשנות (להוסיף משימות ופתקים, לסמן בוצע, לשנות שעונים, לרשום אימונים ולבנות תוכנית אימון)? כל שינוי יופיע כאן עם כפתור ביטול.',
      [
        { text: 'ביטול', style: 'cancel' },
        { text: 'רק לקרוא', onPress: () => turnOn(false) },
        { text: 'גם לשנות', onPress: () => turnOn(true) },
      ]
    );

  const setDocs = (v: boolean) => {
    if (!v) {
      updateAiLink({ docs: false }).then((n) => {
        setCfg(n);
        syncAiLink().catch(() => {});
      });
      return;
    }
    Alert.alert(
      '📄 גם מסמכים',
      'יישלחו: שם, תיקייה, תגיות, הערה ותוקף של כל מסמך, וגם הטקסט שהטלפון קרא מתוך הסריקות (לחיפוש ולסיכום).\n\n' +
        'לא יישלחו אף פעם: הקבצים והתמונות עצמם, מסמכים נעולים ומסמכי "התיק האישי" (ת.ז., דרכון, רישיון…).\n\n' +
        'Claude ו-ChatGPT יוכלו גם לקבוע תוקף ותזכורת, להוסיף תגית/הערה ולסמן ⭐ (אם "מותר גם לשנות" דולק). הם לא מוחקים, לא מזיזים ולא משנים שם לקבצים.',
      [
        { text: 'ביטול', style: 'cancel' },
        {
          text: 'הדלק',
          onPress: async () => {
            setCfg(await updateAiLink({ docs: true }));
            syncAiLink().catch(() => {});
          },
        },
      ]
    );
  };
  // 🧹 1.61.0: the cleaner too, and small pictures of the candidates
  const setClean = (v: boolean) => {
    if (!v) {
      updateAiLink({ clean: false, cleanThumbs: false }).then((n) => {
        setCfg(n);
        syncAiLink().catch(() => {});
      });
      return;
    }
    Alert.alert(
      '🧹 גם ניקוי',
      'יישלחו: מקום פנוי, כמה יש בכל קטגוריה, ורשימות של קבצים ואפליקציות (שם, תיקייה, גודל, תאריך). מג׳ימייל ודרייב – מספרים, השולחים התכופים והקבצים הגדולים. התמונות עצמן לא נשלחות (אלא אם תדליק גם "👀 תמונות קטנות").\n\n' +
        'Claude ו-ChatGPT יוכלו לנקות לבד (אם "מותר גם לשנות" דולק): קבצים בטלפון עוברים לסל של האפליקציה ל-30 יום, מיילים וקבצי דרייב לאשפה של גוגל. ריקון סלים, כיווץ והסרת אפליקציות מחכים ל"✓ אשר" שלך בלשונית הניקוי.',
      [
        { text: 'ביטול', style: 'cancel' },
        {
          text: 'הדלק',
          onPress: async () => {
            setCfg(await updateAiLink({ clean: true, cleanSig: undefined }));
            syncAiLink().catch(() => {});
          },
        },
      ]
    );
  };
  const setThumbs = (v: boolean) => {
    if (!v) {
      updateAiLink({ cleanThumbs: false }).then((n) => {
        setCfg(n);
        syncAiLink().catch(() => {});
      });
      return;
    }
    Alert.alert(
      '👀 תמונות קטנות',
      'יישלחו תמונות קטנות מאוד (128 פיקסלים) של עד 240 תמונות וסרטונים שמועמדים לניקוי – צילומי מסך, מטושטשות, דומות, ברכות, תמונות מוואטסאפ. ככה Claude ו-ChatGPT יכולים להחליט לבד מה זבל ומה כדאי להשאיר.\n\nהן נשמרות בשרת הפרטי שלך ונמחקות כשמכבים.',
      [
        { text: 'ביטול', style: 'cancel' },
        {
          text: 'הדלק',
          onPress: async () => {
            setCfg(await updateAiLink({ cleanThumbs: true, cleanSig: undefined, cleanThumbSig: undefined }));
            syncAiLink().catch(() => {});
          },
        },
      ]
    );
  };
  // 🚌 1.67.0: home, work and the saved trips
  const setTransit = (v: boolean) => {
    const save = async () => {
      setCfg(await updateAiLink({ transit: v }));
      syncAiLink().catch(() => {});
    };
    if (!v) {
      save();
      return;
    }
    Alert.alert(
      '🚌 גם נסיעות',
      'יישלחו: כתובות הבית והעבודה ששמרת בתחבורה, הנסיעות השמורות ושורות "צא ב-". המיקום של הטלפון לא נשלח אף פעם.\n\n' +
        'ככה אפשר לשאול "מתי לצאת כדי להגיע לחיפה ב-09:00?" והחישוב יהיה מהבית. בלי זה אפשר לשאול רק כשאומרים מאיפה יוצאים.',
      [
        { text: 'ביטול', style: 'cancel' },
        { text: 'הדלק', onPress: save },
      ]
    );
  };
  const setWrite = async (v: boolean) => {
    setCfg(await updateAiLink({ allowWrite: v }));
    syncAiLink().then(refresh);
  };

  const turnOff = () =>
    Alert.alert(TITLE, 'לכבות את החיבור ולמחוק את המידע מהענן? Claude ו-ChatGPT לא יוכלו יותר לראות או לשנות כלום.', [
      { text: 'ביטול', style: 'cancel' },
      {
        text: 'כבה ומחק',
        style: 'destructive',
        onPress: async () => {
          setBusy(true);
          try {
            if (cfg.key) await resetAiLinkCloud(cfg.key).catch(() => {});
            setCfg(await updateAiLink({ enabled: false, key: undefined, pushToken: undefined, results: [], lastSync: undefined, lastError: undefined }));
            await setupAiLinkBackground();
          } finally {
            setBusy(false);
          }
        },
      },
    ]);

  const replaceKey = () =>
    Alert.alert(TITLE, 'להחליף מפתח? הכתובת הישנה תפסיק לעבוד, ותצטרך להדביק את החדשה ב-Claude וב-ChatGPT.', [
      { text: 'ביטול', style: 'cancel' },
      {
        text: '🔄 החלף',
        onPress: async () => {
          setBusy(true);
          try {
            if (cfg.key) await resetAiLinkCloud(cfg.key).catch(() => {});
            const key = await registerAiLink();
            await updateAiLink({ key, pushToken: undefined, results: [], lastError: undefined });
            await syncAiLink();
            await setupAiLinkBackground();
            await refresh();
            await copy(key);
          } catch (e: any) {
            Alert.alert(TITLE, 'ההחלפה נכשלה: ' + (e?.message ?? ''));
          } finally {
            setBusy(false);
          }
        },
      },
    ]);

  const on = !!(cfg.enabled && cfg.key);
  return (
    <>
      <Text style={styles.section}>{TITLE}</Text>
      <Text style={styles.intro}>
        מאפשר ל-Claude ול-ChatGPT לקרוא את המשימות, הפתקים, השעונים והאימונים שלך, לסכם (למשל "מה יש לי השבוע"), ואם תרצה גם להוסיף ולשנות.
        המידע נשמר בפרויקט חינמי שלך ב-Supabase. פתקים נעולים לא נשלחים.
      </Text>
      {on ? (
        <>
          <Text style={[styles.intro, { color: cfg.lastError ? c.muted : c.okText }]}>
            {cfg.lastError ? `⚠️ ${cfg.lastError}` : '✓ מחובר'} · עודכן: {ago(cfg.lastSync)}
            {cfg.pushToken ? ' · ⚡ שינויים מגיעים מיד' : ''}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
            <View style={{ flex: 1 }}>
              <Text style={styles.stepTitle}>✏️ מותר גם לשנות</Text>
              <Text style={[styles.intro, { marginBottom: 0 }]}>להוסיף משימות ופתקים, לסמן בוצע, להוסיף/לשנות/לכבות שעונים, לרשום אימונים ולבנות תוכנית אימון, לעדכן תוקף/תגיות של מסמכים, ולנקות (אם 🧹 דולק)</Text>
            </View>
            <Switch trackColor={{ false: c.switchOff, true: c.accent }} thumbColor="#FFFFFF" value={!!cfg.allowWrite} onValueChange={setWrite} />
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
            <View style={{ flex: 1 }}>
              <Text style={styles.stepTitle}>📄 גם מסמכים</Text>
              <Text style={[styles.intro, { marginBottom: 0 }]}>שמות, תוקפים, תגיות והטקסט מהסריקות – בלי הקבצים עצמם, בלי נעולים ובלי התיק האישי</Text>
            </View>
            <Switch trackColor={{ false: c.switchOff, true: c.accent }} thumbColor="#FFFFFF" value={!!cfg.docs} onValueChange={setDocs} />
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
            <View style={{ flex: 1 }}>
              <Text style={styles.stepTitle}>🧹 גם ניקוי</Text>
              <Text style={[styles.intro, { marginBottom: 0 }]}>מה תופס מקום בטלפון, בג׳ימייל ובדרייב, וניקוי לבד – לסל של 30 יום</Text>
            </View>
            <Switch trackColor={{ false: c.switchOff, true: c.accent }} thumbColor="#FFFFFF" value={!!cfg.clean} onValueChange={setClean} />
          </View>
          {cfg.clean ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
              <View style={{ flex: 1 }}>
                <Text style={styles.stepTitle}>👀 תמונות קטנות לניקוי</Text>
                <Text style={[styles.intro, { marginBottom: 0 }]}>כדי שיחליטו לבד מה זבל – רק של המועמדים לניקוי</Text>
              </View>
              <Switch trackColor={{ false: c.switchOff, true: c.accent }} thumbColor="#FFFFFF" value={!!cfg.cleanThumbs} onValueChange={setThumbs} />
            </View>
          ) : null}
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
            <View style={{ flex: 1 }}>
              <Text style={styles.stepTitle}>🚌 גם נסיעות</Text>
              <Text style={[styles.intro, { marginBottom: 0 }]}>"מתי לצאת מהבית כדי להגיע ב-09:00?" – שולח את הבית, העבודה והנסיעות השמורות, בלי המיקום שלך</Text>
            </View>
            <Switch trackColor={{ false: c.switchOff, true: c.accent }} thumbColor="#FFFFFF" value={!!cfg.transit} onValueChange={setTransit} />
          </View>
          <TouchableOpacity style={styles.backupBtn} onPress={() => copy()} disabled={busy}>
            <Text style={styles.backupBtnText}>📋 העתק כתובת חיבור</Text>
          </TouchableOpacity>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <TouchableOpacity style={[styles.backupBtn, styles.restoreBtn, { flex: 1 }]} onPress={howto}>
              <Text style={[styles.backupBtnText, styles.restoreText]}>📖 איך מחברים</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.backupBtn, styles.restoreBtn, { flex: 1 }]} onPress={() => syncNow()} disabled={busy}>
              {busy ? <ActivityIndicator color={c.text} /> : <Text style={[styles.backupBtnText, styles.restoreText]}>🔄 עדכן עכשיו</Text>}
            </TouchableOpacity>
          </View>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <TouchableOpacity style={[styles.backupBtn, styles.restoreBtn, { flex: 1 }]} onPress={replaceKey} disabled={busy}>
              <Text style={[styles.backupBtnText, styles.restoreText]}>🔑 החלף מפתח</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.backupBtn, styles.restoreBtn, { flex: 1 }]} onPress={turnOff} disabled={busy}>
              <Text style={[styles.backupBtnText, styles.restoreText]}>⏸ כבה ומחק</Text>
            </TouchableOpacity>
          </View>
        </>
      ) : (
        <TouchableOpacity style={styles.backupBtn} onPress={askOn} disabled={busy}>
          {busy ? <ActivityIndicator color={c.onAccent} /> : <Text style={styles.backupBtnText}>▶️ הפעל חיבור</Text>}
        </TouchableOpacity>
      )}
    </>
  );
}
