import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { tabTimings, PaneModal as Modal } from './perf';

import {
  Alert,
  AppState,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useScreenFrame } from './ui';
import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';
import { AutoBackupConfig, beforeRestoreAt, listAutoBackups } from './backup';
import { DriveBackupConfig, listDriveBackups } from './driveBackup';
import { GeoAlarm, RingStatus } from '../modules/geo-alarm';
import { ringNow } from './rings';
import { displayYMD } from './pickers';
import {
  ACCENTS,
  BACKGROUNDS,
  Palette,
  ThemeMode,
  accentColorFor,
  accentFixed,
  accentTooClose,
  cardShadow,
  paletteFor,
  useTheme,
  withFonts,
} from './theme';
import { isHex } from './colorUtil';
import { ColorPicker } from './ColorPicker';
import { AiSettings } from './AiUI';
import { AiLinkSettings } from './AiLinkUI';
import { AppUpdateCard } from './AppUpdate';
import { SoundKind, SoundSettings, loadSounds, saveSounds } from './storage';

type Page = 'alarms' | 'sounds' | 'backup' | 'look' | 'ai' | 'link' | 'adv';
const PAGE_TITLES: Record<Page, string> = {
  alarms: '⏰ שעונים והרשאות',
  sounds: '🎵 צלילים',
  backup: '💾 גיבוי ושחזור',
  look: '🎨 מראה וצבעים',
  ai: '✨ בינה מלאכותית',
  link: '🔗 Claude ו-ChatGPT',
  adv: '🛠 מתקדם',
};

const TAB_NAMES: Record<string, string> = {
  notes: 'פתקים',
  tasks: 'משימות',
  workouts: 'כושר',
  alarms: 'שעונים',
  docs: 'מסמכים',
};

const SOUND_ROWS: [SoundKind, string][] = [
  ['alarm', '⏰ שעון מעורר'],
  ['reminder', '📝 תזכורות פתקים'],
  ['geo', '📍 התראת מיקום'],
];

interface Props {
  visible: boolean;
  onClose: () => void;
  onExport: () => void;
  onImport: () => void;
  autoBackup: AutoBackupConfig;
  onChooseBackupFolder: () => void;
  onBackupNow: () => void;
  onStopAutoBackup: () => void;
  onRestoreAuto: (uri: string) => void;
  onUndoRestore: () => void;
  driveBackup: DriveBackupConfig;
  onConnectDrive: () => void;
  onDriveBackupNow: () => void;
  driveFilesProgress: { done: number; total: number } | null;
  onDriveOption: (patch: { files?: boolean; wifiOnly?: boolean }) => void;
  onDisconnectDrive: () => void;
  onRestoreDrive: (id: string) => void;
  themeMode: ThemeMode;
  onThemeMode: (m: ThemeMode) => void;
  accent: string;
  onAccent: (k: string) => void;
  bg: string;
  onBg: (k: string) => void;
  /** 🩺 opens the alarm reliability wizard (1.62.0) */
  onWizard?: () => void;
}

/** A tiny sample of the app (button, task card, note) drawn with a given palette. */
function ThemeSample({ p }: { p: Palette }) {
  return (
    <View style={{ backgroundColor: p.bg, padding: 12, gap: 8 }}>
      <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
        <View style={{ backgroundColor: p.accent, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 9 }}>
          <Text style={{ color: p.onAccent, fontWeight: '700', fontSize: 14 }}>+ משימה חדשה</Text>
        </View>
        <Text style={{ color: p.accentText, fontSize: 13, fontWeight: '700' }}>קישור</Text>
      </View>
      <View
        style={{
          backgroundColor: p.card,
          borderRadius: 12,
          padding: 10,
          borderWidth: 1,
          borderColor: p.cardEdge === 'transparent' ? p.border : p.cardEdge,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
        }}
      >
        <View style={{ width: 20, height: 20, borderRadius: 6, borderWidth: 1.5, borderColor: p.checkLine }} />
        <View style={{ flex: 1 }}>
          <Text style={{ color: p.text, fontSize: 14, fontWeight: '600' }}>לקנות חלב</Text>
          <Text style={{ color: p.muted, fontSize: 12 }}>היום · 18:00</Text>
        </View>
        <Text style={{ color: p.onAccentSoft, backgroundColor: p.accentSoft, fontSize: 11, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8, overflow: 'hidden' }}>
          תזכורת
        </Text>
      </View>
    </View>
  );
}

function useStyles() {
  const c = useTheme();
  return useMemo(() => makeStyles(c), [c]);
}

interface Status {
  notifications: boolean;
  locationFg: boolean;
  locationBg: boolean;
  fullScreen: boolean;
  battery: boolean;
  exact: boolean;
}

const EMPTY: Status = {
  notifications: false,
  locationFg: false,
  locationBg: false,
  fullScreen: false,
  battery: false,
  exact: false,
};

export async function readPermissionStatus(): Promise<Status> {
  try {
    const [n, fg, bg] = await Promise.all([
      Notifications.getPermissionsAsync(),
      Location.getForegroundPermissionsAsync(),
      Location.getBackgroundPermissionsAsync(),
    ]);
    return {
      notifications: n.granted,
      locationFg: fg.granted,
      locationBg: bg.granted,
      fullScreen: GeoAlarm.canUseFullScreenIntent(),
      battery: GeoAlarm.isIgnoringBatteryOptimizations(),
      exact: GeoAlarm.ringStatus()?.exact ?? true,
    };
  } catch {
    return EMPTY;
  }
}

export async function allAlarmPermissionsOk(): Promise<boolean> {
  const s = await readPermissionStatus();
  return s.notifications && s.locationFg && s.locationBg && s.fullScreen && s.battery && s.exact;
}

function Step({
  n,
  title,
  text,
  ok,
  manual,
  button,
  onPress,
}: {
  n: number;
  title: string;
  text: string;
  ok?: boolean;
  manual?: boolean;
  button: string;
  onPress: () => void;
}) {
  const styles = useStyles();
  return (
    <View style={[styles.step, ok && styles.stepOk]}>
      <View style={styles.stepHeader}>
        <Text style={styles.stepNum}>{ok ? '✓' : n}</Text>
        <Text style={styles.stepTitle}>{title}</Text>
        <Text style={[styles.badge, ok ? styles.badgeOk : manual ? styles.badgeManual : styles.badgeTodo]}>
          {ok ? 'מאושר' : manual ? 'ידני' : 'צריך לאשר'}
        </Text>
      </View>
      <Text style={styles.stepText}>{text}</Text>
      {!ok ? (
        <TouchableOpacity style={styles.stepBtn} onPress={onPress}>
          <Text style={styles.stepBtnText}>{button}</Text>
        </TouchableOpacity>
      ) : null}
    </View>
  );
}

/** 🔧 Alarm check (1.49.2): what is registered with Android, the next ring and a log of rings / missed rings. */
function RingHealth({ refreshKey }: { refreshKey: number }) {
  const styles = useStyles();
  const [st, setSt] = useState<RingStatus | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    setSt(GeoAlarm.ringStatus());
  }, [refreshKey, open]);
  if (!st) return null;
  const when = (t: number) =>
    t ? `${new Date(t).toLocaleDateString('he-IL')} ${new Date(t).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' })}` : 'אין';
  // Android's own "next alarm" is earlier/equal when ours is registered; later or none = ours is missing.
  const registered = !st.exact || !st.nextAt || (st.systemNextAt > 0 && st.systemNextAt <= st.nextAt);
  return (
    <View style={styles.step}>
      <TouchableOpacity style={styles.stepHeader} onPress={() => setOpen((o) => !o)}>
        <Text style={styles.stepNum}>🔧</Text>
        <Text style={styles.stepTitle}>בדיקת שעונים ותזכורות</Text>
        <Text style={[styles.badge, registered ? styles.badgeOk : styles.badgeTodo]}>
          {registered ? 'רשום' : 'לא רשום'}
        </Text>
      </TouchableOpacity>
      <Text style={styles.stepText}>
        {`צלצולים שמורים: ${st.count}\nהבא: ${st.nextLabel ? `${st.nextLabel} – ` : ''}${when(st.nextAt)}\nהשעון הבא שאנדרואיד יודע עליו: ${when(st.systemNextAt)}`}
      </Text>
      {!registered ? (
        <Text style={[styles.stepText, { marginTop: 6 }]}>
          השעון הבא לא רשום אצל אנדרואיד. סגור ופתח את האפליקציה; אם זה חוזר – בדוק את שלב 6 (ניהול הפעלה).
        </Text>
      ) : null}
      <TouchableOpacity
        style={[styles.stepBtn, { marginTop: 10 }]}
        onPress={async () => {
          const snd = (await loadSounds()).alarm ?? '';
          GeoAlarm.testRing(60, snd);
          Alert.alert(
            '🔔 בדיקה במסך נעול',
            'בעוד דקה השעון יצלצל כמו שעון מעורר אמיתי.\n\nנעל עכשיו את המסך (ואפשר גם לשים את הטלפון במצב שקט) וחכה. אם לא שמעת צליל – צלם את היומן כאן ושלח לי.',
          );
          setTimeout(() => setSt(GeoAlarm.ringStatus()), 500);
        }}
      >
        <Text style={styles.stepBtnText}>🔔 בדיקה במסך נעול (צלצול בעוד דקה)</Text>
      </TouchableOpacity>
      <TouchableOpacity onPress={() => setOpen((o) => !o)}>
        <Text style={[styles.stepText, { marginTop: 8, fontWeight: '700' }]}>
          {open ? '▴ הסתר יומן צלצולים'  : '▾ יומן צלצולים (מה צלצל ומה הוחמץ)'}
        </Text>
      </TouchableOpacity>
      {open ? (
        <Text style={[styles.stepText, { marginTop: 6 }]}>
          {st.log.length ? st.log.join('\n') : 'עדיין אין רישומים. מכאן והלאה כל צלצול וכל צלצול שהוחמץ יירשם כאן.'}
        </Text>
      ) : null}
    </View>
  );
}

export default function SetupScreen({
  visible,
  onClose,
  onExport,
  onImport,
  autoBackup,
  onChooseBackupFolder,
  onBackupNow,
  onStopAutoBackup,
  onRestoreAuto,
  onUndoRestore,
  driveBackup,
  onConnectDrive,
  onDriveBackupNow,
  driveFilesProgress,
  onDriveOption,
  onDisconnectDrive,
  onRestoreDrive,
  themeMode,
  onThemeMode,
  accent,
  onAccent,
  bg,
  onBg,
  onWizard,
}: Props) {
  const [picker, setPicker] = useState<null | 'accent' | 'bg'>(null);
  const [page, setPage] = useState<Page | null>(null);
  const frame = useScreenFrame();
  const [undoAt, setUndoAt] = useState(0);
  useEffect(() => {
    if (visible && page === 'backup') beforeRestoreAt().then(setUndoAt);
  }, [visible, page]);
  const [autoList, setAutoList] = useState<{ uri: string; date: string }[] | null>(null);
  const [driveList, setDriveList] = useState<{ id: string; date: string }[] | null>(null);
  useEffect(() => {
    if (!visible) {
      setPage(null);
      setAutoList(null);
      setDriveList(null);
    }
  }, [visible]);
  const toggleDriveList = async () => {
    if (driveList) return setDriveList(null);
    try {
      setDriveList(await listDriveBackups());
    } catch (e: any) {
      Alert.alert('גוגל דרייב', e?.message ?? 'לא הצלחתי לקרוא את הגיבויים מהדרייב.');
    }
  };
  const stamp = (t?: number) =>
    t
      ? ` · אחרון: ${new Date(t).toLocaleDateString('he-IL')} ${new Date(t).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' })}`
      : '';
  const styles = useStyles();
  const c = useTheme();
  const [status, setStatus] = useState<Status>(EMPTY);
  const [sounds, setSounds] = useState<SoundSettings>({});

  useEffect(() => {
    if (visible) loadSounds().then(setSounds);
  }, [visible]);

  const chooseSound = async (kind: SoundKind, label: string) => {
    const picked = await GeoAlarm.pickSound(sounds[kind] ?? null, label);
    if (!picked) return;
    const next = { ...sounds, [kind]: picked.uri };
    setSounds(next);
    await saveSounds(next);
  };

  const [ringKey, setRingKey] = useState(0);
  const refresh = useCallback(async () => {
    setStatus(await readPermissionStatus());
    setRingKey((k) => k + 1);
  }, []);

  useEffect(() => {
    if (!visible) return;
    refresh();
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') refresh();
    });
    return () => sub.remove();
  }, [visible, refresh]);

  const askNotifications = async () => {
    const r = await Notifications.requestPermissionsAsync();
    if (!r.granted && !r.canAskAgain) GeoAlarm.openAppSettings();
    refresh();
  };

  const askLocationFg = async () => {
    const r = await Location.requestForegroundPermissionsAsync();
    if (!r.granted && !r.canAskAgain) GeoAlarm.openAppSettings();
    refresh();
  };

  const askLocationBg = async () => {
    const fg = await Location.requestForegroundPermissionsAsync();
    if (!fg.granted) {
      Alert.alert('קודם מיקום בזמן שימוש', 'אשר קודם את שלב 2.');
      return;
    }
    Alert.alert(
      'מיקום "כל הזמן"',
      'במסך שייפתח בחר "אפשר כל הזמן" (Allow all the time), ואז חזור לאפליקציה.',
      [
        {
          text: 'המשך',
          onPress: async () => {
            const r = await Location.requestBackgroundPermissionsAsync();
            if (!r.granted && !r.canAskAgain) GeoAlarm.openAppSettings();
            refresh();
          },
        },
      ]
    );
  };

  const testAlarm = () => {
    Alert.alert('בדיקת צלצול', 'השעון יצלצל עכשיו בעוצמה מרבית. לעצירה לחץ "עצור".', [
      { text: 'ביטול', style: 'cancel' },
      { text: 'צלצל', onPress: () => ringNow('alarm', 'בדיקת צלצול', 'כך ייראה השעון המעורר') },
    ]);
  };

  const allOk =
    status.notifications && status.locationFg && status.locationBg && status.fullScreen && status.battery && status.exact;
  const missing = [status.notifications, status.locationFg, status.locationBg, status.fullScreen, status.battery, status.exact].filter((x) => !x).length;

  // 1.55.0: the main page is a short menu; each row opens its own page with the same content as before
  const lastBackup = Math.max(driveBackup.enabled ? driveBackup.lastAt ?? 0 : 0, autoBackup.folderUri ? autoBackup.lastAt ?? 0 : 0);
  const backupSub =
    (driveBackup.enabled && driveBackup.lastError) || (autoBackup.folderUri && autoBackup.lastError)
      ? '⚠️ יש בעיה בגיבוי – לחץ לפרטים'
      : lastBackup
        ? `גיבוי אחרון: ${new Date(lastBackup).toLocaleDateString('he-IL')} ${new Date(lastBackup).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' })}`
        : 'גוגל דרייב, תיקייה בטלפון, קובץ';
  const menuRow = (key: Page, icon: string, title: string, sub: string, badge?: string, ok?: boolean) => (
    <TouchableOpacity key={key} style={styles.menuRow} onPress={() => setPage(key)} activeOpacity={0.7}>
      <Text style={styles.menuIcon}>{icon}</Text>
      <View style={{ flex: 1 }}>
        <Text style={styles.menuTitle}>{title}</Text>
        <Text style={styles.menuSub}>{sub}</Text>
      </View>
      {badge ? <Text style={[styles.badge, ok ? styles.badgeOk : styles.badgeTodo]}>{badge}</Text> : null}
      <Text style={styles.menuArrow}>‹</Text>
    </TouchableOpacity>
  );

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={() => (page ? setPage(null) : onClose())}>
      <SafeAreaView style={[styles.safe, frame.root]}>
        <View style={styles.header}>
          {page ? (
            <>
              <Text style={[styles.headerTitle, { fontSize: 21, flex: 1 }]} numberOfLines={1}>
                {PAGE_TITLES[page]}
              </Text>
              <TouchableOpacity onPress={() => setPage(null)} style={styles.backBtn} hitSlop={8}>
                <Text style={styles.backText}>→ חזרה</Text>
              </TouchableOpacity>
            </>
          ) : (
            <>
              <Text style={styles.headerTitle}>הגדרות וגיבוי</Text>
              <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
                <Text style={styles.closeText}>✕</Text>
              </TouchableOpacity>
            </>
          )}
        </View>
        <ScrollView key={page ?? 'main'} contentContainerStyle={[styles.content, { paddingBottom: frame.bottomSpace }]}>
          {page === null ? (
            <>
              <AppUpdateCard visible={visible} />
              {menuRow('alarms', '⏰', 'שעונים והרשאות', '7 שלבים · 🔧 בדיקת שעונים · 🔔 בדיקת צלצול', allOk ? '✓ הכול תקין' : `חסרים ${missing}`, allOk)}
              {menuRow('sounds', '🎵', 'צלילים', 'שעון מעורר, תזכורות, מיקום')}
              {menuRow('backup', '💾', 'גיבוי ושחזור', backupSub)}
              {menuRow('look', '🎨', 'מראה וצבעים', 'בהיר/כהה, צבע כפתורים, רקע')}
              {menuRow('ai', '✨', 'בינה מלאכותית', 'מפתח Gemini חינמי')}
              {menuRow('link', '🔗', 'חיבור ל-Claude ו-ChatGPT', 'גישה לנתוני האפליקציה מהצ\'אט')}
              {menuRow('adv', '🛠', 'מתקדם', 'מהירות מעבר בין טאבים')}
            </>
          ) : null}

          {page === 'look' ? (
            <>
          <View style={[styles.themeRow, isHex(bg) && styles.themeRowOff]}>
            {(
              [
                ['auto', '📱 אוטומטי'],
                ['light', '☀️ בהיר'],
                ['dark', '🌙 כהה'],
              ] as [ThemeMode, string][]
            ).map(([m, label]) => {
              const on = themeMode === m && !isHex(bg);
              return (
                <TouchableOpacity
                  key={m}
                  style={[styles.themeBtn, on && styles.themeBtnOn]}
                  onPress={() => {
                    onThemeMode(m);
                    if (isHex(bg)) onBg('default'); // back to the plain white / black background
                  }}
                >
                  <Text style={[styles.themeBtnText, on && styles.themeBtnTextOn]}>{label}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
          {isHex(bg) ? (
            <Text style={styles.intro}>הרקע שבחרת קובע אם המסך בהיר או כהה. לחיצה על אחד הכפתורים למעלה מחזירה את הרקע הרגיל.</Text>
          ) : null}

          <Text style={styles.subSection}>צבע ראשי – כפתורים</Text>
          <View style={styles.accentRow}>
            {ACCENTS.map((a) => {
              const col = c.dark ? a.dark.accent : a.light.accent;
              const on = accent === a.key;
              return (
                <TouchableOpacity key={a.key} style={styles.accentItem} onPress={() => onAccent(a.key)}>
                  <View style={[styles.accentDot, { backgroundColor: col }, on && styles.accentDotOn]}>
                    {on ? <Text style={[styles.accentCheck, { color: c.dark ? a.dark.onAccent : a.light.onAccent }]}>✓</Text> : null}
                  </View>
                  <Text style={[styles.accentName, on && styles.accentNameOn]}>{a.name}</Text>
                </TouchableOpacity>
              );
            })}
            <TouchableOpacity style={styles.accentItem} onPress={() => setPicker('accent')}>
              <View style={[styles.accentDot, styles.customDot, isHex(accent) && { backgroundColor: accent }, isHex(accent) && styles.accentDotOn]}>
                <Text style={[styles.accentCheck, isHex(accent) && { color: c.onAccent }]}>{isHex(accent) ? '✓' : '🎨'}</Text>
              </View>
              <Text style={[styles.accentName, isHex(accent) && styles.accentNameOn]}>משלי</Text>
            </TouchableOpacity>
          </View>

          <Text style={styles.subSection}>צבע משני – רקע</Text>
          <View style={styles.accentRow}>
            {BACKGROUNDS.map((b) => {
              const on = b.key === 'default' ? !isHex(bg) : bg.toUpperCase() === b.key;
              const col = b.key === 'default' && c.dark && !isHex(bg) ? '#000000' : b.color;
              return (
                <TouchableOpacity key={b.key} style={styles.accentItem} onPress={() => onBg(b.key)}>
                  <View style={[styles.accentDot, { backgroundColor: col }, on && styles.accentDotOn]}>
                    {on ? <Text style={[styles.accentCheck, { color: paletteFor(false, 'yellow', b.key === 'default' ? undefined : b.key).text }, col === '#000000' && { color: '#FFFFFF' }]}>✓</Text> : null}
                  </View>
                  <Text style={[styles.accentName, on && styles.accentNameOn]}>{b.key === 'default' && c.dark && !isHex(bg) ? 'רגיל' : b.name}</Text>
                </TouchableOpacity>
              );
            })}
            {(() => {
              const mine = isHex(bg) && !BACKGROUNDS.some((b) => b.key === bg.toUpperCase());
              return (
                <TouchableOpacity style={styles.accentItem} onPress={() => setPicker('bg')}>
                  <View style={[styles.accentDot, styles.customDot, mine && { backgroundColor: c.bg }, mine && styles.accentDotOn]}>
                    <Text style={styles.accentCheck}>{mine ? '✓' : '🎨'}</Text>
                  </View>
                  <Text style={[styles.accentName, mine && styles.accentNameOn]}>משלי</Text>
                </TouchableOpacity>
              );
            })()}
          </View>

          <Text style={styles.subSection}>כך זה ייראה</Text>
          <View style={styles.sampleBox}>
            <ThemeSample p={c} />
          </View>
          {accentTooClose(c.accent, c.bg) ? (
            <View style={styles.warnBox}>
              <Text style={styles.warnText}>⚠️ הכפתורים כמעט באותו צבע כמו הרקע, ולכן לא יבלטו.</Text>
              <TouchableOpacity style={styles.warnBtn} onPress={() => onAccent(accentFixed(c.accent, c.bg))}>
                <Text style={styles.warnBtnText}>תקן לגוון בולט</Text>
              </TouchableOpacity>
            </View>
          ) : null}
          {accent !== 'yellow' || bg !== 'default' ? (
            <TouchableOpacity
              style={styles.resetBtn}
              onPress={() => {
                onAccent('yellow');
                onBg('default');
              }}
            >
              <Text style={styles.resetText}>↺ חזרה לצבעים הרגילים</Text>
            </TouchableOpacity>
          ) : null}

          <ColorPicker
            visible={picker === 'accent'}
            title="בחירת צבע לכפתורים"
            initial={accentColorFor(accent, c.dark)}
            preview={(col) => <ThemeSample p={paletteFor(c.dark, col, isHex(bg) ? bg : undefined)} />}
            onPick={(col) => {
              onAccent(col);
              setPicker(null);
            }}
            onClose={() => setPicker(null)}
          />
          <ColorPicker
            visible={picker === 'bg'}
            title="בחירת צבע לרקע"
            initial={isHex(bg) ? bg : '#EDF7EE'}
            preview={(col) => <ThemeSample p={paletteFor(c.dark, accent, col)} />}
            onPick={(col) => {
              onBg(col);
              setPicker(null);
            }}
            onClose={() => setPicker(null)}
          />

            </>
          ) : null}

          {page === 'alarms' ? (
            <>
          {onWizard ? (
            <TouchableOpacity style={[styles.stepBtn, { marginBottom: 12 }]} onPress={onWizard}>
              <Text style={styles.stepBtnText}>🩺 אשף אמינות לשעון (HONOR + בדיקת עמידות)</Text>
            </TouchableOpacity>
          ) : null}
          <Text style={styles.section}>הרשאות לשעון המעורר לפי מיקום</Text>
          <Text style={styles.intro}>
            כדי שהשעון יצלצל גם כשהאפליקציה סגורה, צריך לאשר את כל השלבים. מספיק לעשות את זה פעם אחת.
          </Text>
          {allOk ? <Text style={styles.allOk}>✓ כל ההרשאות מאושרות</Text> : null}

          <Step
            n={1}
            title="התראות"
            text="מאפשר לאפליקציה להציג את הצלצול ואת התזכורות."
            ok={status.notifications}
            button="אשר התראות"
            onPress={askNotifications}
          />
          <Step
            n={2}
            title="מיקום בזמן שימוש"
            text="נדרש כדי להציג את המיקום שלך במפה."
            ok={status.locationFg}
            button="אשר מיקום"
            onPress={askLocationFg}
          />
          <Step
            n={3}
            title='מיקום "כל הזמן"'
            text='נדרש כדי לזהות כניסה לאזור גם כשהאפליקציה סגורה. בחר "אפשר כל הזמן".'
            ok={status.locationBg}
            button="פתח הגדרת מיקום"
            onPress={askLocationBg}
          />
          <Step
            n={4}
            title="התראות במסך מלא"
            text="מאפשר לשעון להידלק על כל המסך גם כשהטלפון נעול. הפעל את המתג במסך שייפתח."
            ok={status.fullScreen}
            button="פתח הגדרה"
            onPress={() => GeoAlarm.openFullScreenIntentSettings()}
          />
          <Step
            n={5}
            title="ביטול חיסכון בסוללה"
            text='מונע מהטלפון לעצור את האפליקציה ברקע. אשר "אפשר" בחלון שייפתח.'
            ok={status.battery}
            button="בטל חיסכון סוללה"
            onPress={() => GeoAlarm.requestIgnoreBatteryOptimizations()}
          />
          <Step
            n={6}
            title="Honor: ניהול הפעלת אפליקציות"
            text={
              'בטלפוני Honor חובה גם את זה:\n' +
              'במסך שייפתח מצא את "יומן ושולחן עבודה", כבה את "ניהול אוטומטי", ובחלון שקופץ הדלק את שלושת המתגים: הפעלה אוטומטית, הפעלה משנית, הפעלה ברקע.\n' +
              'אם נפתח מסך אחר: הגדרות ← סוללה ← הפעלת אפליקציות.'
            }
            manual
            button="פתח ניהול הפעלה"
            onPress={() => GeoAlarm.openAutoStartSettings()}
          />

          <Step
            n={7}
            title="שעונים ותזכורות מדויקים"
            text="מאפשר לשעון לצלצל בדיוק בזמן. הפעל את המתג במסך שייפתח."
            ok={status.exact}
            button="פתח הגדרה"
            onPress={() => GeoAlarm.openExactAlarmSettings()}
          />
          <RingHealth refreshKey={ringKey} />

          <TouchableOpacity style={styles.testBtn} onPress={testAlarm}>
            <Text style={styles.testBtnText}>🔔 בדיקת צלצול</Text>
          </TouchableOpacity>

            </>
          ) : null}

          {page === 'sounds' ? (
            <>
          <Text style={styles.intro}>
            בחר צליל לכל סוג צלצול מתוך הצלילים של הטלפון. ברירת המחדל: צליל השעון המעורר של הטלפון.
          </Text>
          {SOUND_ROWS.map(([kind, label]) => (
            <TouchableOpacity key={kind} style={styles.soundRow} onPress={() => chooseSound(kind, label)}>
              <Text style={styles.stepTitle}>{label}</Text>
              <Text style={styles.soundName} numberOfLines={1}>
                {GeoAlarm.getSoundTitle(sounds[kind] ?? null)} ◂
              </Text>
            </TouchableOpacity>
          ))}

            </>
          ) : null}

          {page === 'ai' ? <AiSettings styles={styles} visible={visible} /> : null}

          {page === 'link' ? <AiLinkSettings styles={styles} visible={visible} /> : null}

          {page === 'backup' ? (
            <>
          <Text style={styles.intro}>
            כל המידע (משימות, פתקים, שעונים, אזורים, סרטונים) שמור רק בטלפון. הגיבוי האוטומטי שומר עותק פעם ביום – בגוגל
            דרייב, בתיקייה בטלפון, או בשניהם. 7 הגיבויים האחרונים נשמרים בכל מקום.
          </Text>

          <Text style={[styles.stepTitle, { marginTop: 10 }]}>☁️ גוגל דרייב</Text>
          {driveBackup.enabled ? (
            <>
              <Text style={[styles.intro, driveBackup.lastError ? { color: c.danger } : null]}>
                {driveBackup.lastError
                  ? '⚠️ ' + driveBackup.lastError
                  : `✓ פעיל · ${driveBackup.email ?? ''}${stamp(driveBackup.lastAt)}`}
              </Text>
              <Text style={[styles.intro, driveBackup.files !== false && driveBackup.filesError ? { color: c.danger } : null]}>
                {driveBackup.files === false
                  ? '📄 קבצי המסמכים: לא מגובים'
                  : driveFilesProgress
                    ? `📄 קבצי המסמכים: ⏳ מעלה${driveFilesProgress.total ? ` ${driveFilesProgress.done} מתוך ${driveFilesProgress.total}` : '…'}`
                    : driveBackup.filesError
                      ? '📄 קבצי המסמכים: ⚠️ ' + driveBackup.filesError
                      : driveBackup.filesLastAt
                        ? `📄 קבצי המסמכים: ✓ ${driveBackup.filesCount ?? 0} קבצים בדרייב${stamp(driveBackup.filesLastAt)}`
                        : '📄 קבצי המסמכים: עוד לא גובו'}
                {driveBackup.files !== false && driveBackup.filesNote ? '\n' + driveBackup.filesNote : ''}
              </Text>
              <TouchableOpacity style={styles.soundRow} onPress={() => onDriveOption({ files: driveBackup.files === false })}>
                <Text style={styles.stepTitle}>{driveBackup.files === false ? '☐' : '☑'} לגבות גם את קבצי המסמכים</Text>
              </TouchableOpacity>
              {driveBackup.files !== false ? (
                <TouchableOpacity style={styles.soundRow} onPress={() => onDriveOption({ wifiOnly: driveBackup.wifiOnly === false })}>
                  <Text style={styles.stepTitle}>{driveBackup.wifiOnly === false ? '☐' : '☑'} להעלות קבצים רק ב-Wi-Fi</Text>
                </TouchableOpacity>
              ) : null}
              <Text style={styles.intro}>
                הקבצים נשמרים בדרייב בתיקייה "גיבוי יומן ושולחן עבודה › מסמכים", באותו סדר תיקיות כמו בטלפון. רק קבצים חדשים או ששונו עולים מחדש.
              </Text>
              <TouchableOpacity style={styles.backupBtn} onPress={onDriveBackupNow}>
                <Text style={styles.backupBtnText}>☁️ גבה לדרייב עכשיו</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.backupBtn, styles.restoreBtn]} onPress={toggleDriveList}>
                <Text style={[styles.backupBtnText, styles.restoreText]}>⬇️ שחזר מגוגל דרייב</Text>
              </TouchableOpacity>
              {driveList ? (
                driveList.length === 0 ? (
                  <Text style={styles.intro}>לא נמצאו גיבויים בדרייב.</Text>
                ) : (
                  driveList.map((b) => (
                    <TouchableOpacity key={b.id} style={styles.soundRow} onPress={() => onRestoreDrive(b.id)}>
                      <Text style={styles.stepTitle}>📅 {displayYMD(b.date)}</Text>
                      <Text style={styles.soundName}>שחזר ◂</Text>
                    </TouchableOpacity>
                  ))
                )
              ) : null}
              <TouchableOpacity onPress={onDisconnectDrive} style={{ alignSelf: 'center', padding: 8 }}>
                <Text style={styles.intro}>הפסק גיבוי לדרייב</Text>
              </TouchableOpacity>
            </>
          ) : (
            <TouchableOpacity style={styles.backupBtn} onPress={onConnectDrive}>
              <Text style={styles.backupBtnText}>☁️ התחבר לגוגל דרייב</Text>
            </TouchableOpacity>
          )}

          <Text style={[styles.stepTitle, { marginTop: 14 }]}>📱 תיקייה בטלפון</Text>
          {autoBackup.folderUri ? (
            <>
              <Text style={[styles.intro, autoBackup.lastError ? { color: c.danger } : null]}>
                {autoBackup.lastError
                  ? '⚠️ ' + autoBackup.lastError
                  : `✓ פעיל · תיקייה: ${autoBackup.folderName ?? ''}${stamp(autoBackup.lastAt)}`}
              </Text>
              <TouchableOpacity style={styles.backupBtn} onPress={onBackupNow}>
                <Text style={styles.backupBtnText}>💾 גבה לטלפון עכשיו</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.backupBtn, styles.restoreBtn]}
                onPress={async () => setAutoList(autoList ? null : await listAutoBackups())}
              >
                <Text style={[styles.backupBtnText, styles.restoreText]}>⬇️ שחזר מהטלפון</Text>
              </TouchableOpacity>
              {autoList ? (
                autoList.length === 0 ? (
                  <Text style={styles.intro}>לא נמצאו גיבויים בתיקייה.</Text>
                ) : (
                  autoList.map((b) => (
                    <TouchableOpacity key={b.uri} style={styles.soundRow} onPress={() => onRestoreAuto(b.uri)}>
                      <Text style={styles.stepTitle}>📅 {displayYMD(b.date)}</Text>
                      <Text style={styles.soundName}>שחזר ◂</Text>
                    </TouchableOpacity>
                  ))
                )
              ) : null}
              <TouchableOpacity style={[styles.backupBtn, styles.restoreBtn]} onPress={onChooseBackupFolder}>
                <Text style={[styles.backupBtnText, styles.restoreText]}>📁 החלף תיקייה</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={onStopAutoBackup} style={{ alignSelf: 'center', padding: 8 }}>
                <Text style={styles.intro}>הפסק גיבוי לטלפון</Text>
              </TouchableOpacity>
            </>
          ) : (
            <TouchableOpacity style={styles.backupBtn} onPress={onChooseBackupFolder}>
              <Text style={styles.backupBtnText}>📁 בחר תיקייה בטלפון</Text>
            </TouchableOpacity>
          )}
          <Text style={[styles.intro, { marginTop: 14 }]}>גיבוי ידני – קובץ אחד לשליחה או לשמירה:</Text>
          <TouchableOpacity style={styles.backupBtn} onPress={onExport}>
            <Text style={styles.backupBtnText}>⬆️ צור קובץ גיבוי ושתף</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.backupBtn, styles.restoreBtn]} onPress={onImport}>
            <Text style={[styles.backupBtnText, styles.restoreText]}>⬇️ שחזר מקובץ גיבוי</Text>
          </TouchableOpacity>
          {undoAt ? (
            <TouchableOpacity style={styles.soundRow} onPress={onUndoRestore}>
              <Text style={styles.stepTitle}>↩ חזור למה שהיה לפני השחזור</Text>
              <Text style={styles.soundName}>{new Date(undoAt).toLocaleDateString('he-IL')} ◂</Text>
            </TouchableOpacity>
          ) : null}

            </>
          ) : null}

          {page === 'adv' ? (
            <>
          <Text style={styles.section}>⏱ מהירות מעבר בין טאבים</Text>
          <Text style={styles.intro}>
            הזמן מהלחיצה על טאב עד שהוא מוצג, ב-15 המעברים האחרונים (החדש למעלה). 1000 = שנייה.
          </Text>
          {tabTimings().length === 0 ? (
            <Text style={styles.intro}>עדיין אין מדידות. עבור בין כמה טאבים ופתח שוב את ההגדרות.</Text>
          ) : (
            tabTimings().map((t) => (
              <Text key={t.at} style={styles.intro}>
                {TAB_NAMES[t.tab] ?? t.tab}: {t.ms} אלפיות שנייה{t.first ? ' (כניסה ראשונה)' : ''}
              </Text>
            ))
          )}
            </>
          ) : null}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

const makeStyles = (c: Palette) =>
  StyleSheet.create(
    withFonts({
      safe: { flex: 1, backgroundColor: c.bg },
      header: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: 20,
        paddingTop: 16,
        paddingBottom: 12,
        backgroundColor: c.bg,
      },
      headerTitle: { fontSize: 25, fontWeight: '800', color: c.text, letterSpacing: -0.3 },
      closeBtn: {
        width: 40,
        height: 40,
        borderRadius: 20,
        backgroundColor: c.card,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: c.border,
        alignItems: 'center',
        justifyContent: 'center',
      },
      closeText: { fontSize: 16, fontWeight: '700', color: c.text },
      backBtn: { paddingVertical: 8, paddingStart: 12 },
      backText: { fontSize: 16, fontWeight: '700', color: c.accentText },
      menuRow: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: c.card,
        borderWidth: 1,
        borderColor: c.cardEdge,
        borderRadius: 14,
        paddingVertical: 13,
        paddingHorizontal: 14,
        marginBottom: 9,
      },
      menuIcon: { fontSize: 22, width: 34, textAlign: 'center', marginEnd: 8 },
      menuTitle: { fontSize: 16, fontWeight: '700', color: c.text },
      menuSub: { fontSize: 12.5, color: c.muted, marginTop: 2 },
      menuArrow: { fontSize: 20, color: c.muted, marginStart: 8 },
      content: { padding: 16, paddingBottom: 56 },
      section: { fontSize: 19, fontWeight: '700', color: c.text, marginTop: 12, marginBottom: 6 },
      intro: { fontSize: 14, color: c.muted, marginBottom: 12, lineHeight: 21 },
      allOk: {
        fontSize: 14.5,
        fontWeight: '700',
        color: c.okText,
        backgroundColor: c.okBg,
        padding: 12,
        borderRadius: 14,
        overflow: 'hidden',
        marginBottom: 12,
      },
      step: {
        backgroundColor: c.card,
        borderRadius: 20,
        padding: 14,
        marginBottom: 10,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: c.border,
        ...cardShadow(c),
      },
      stepOk: { opacity: 0.85 },
      stepHeader: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 6 },
      stepNum: {
        width: 28,
        height: 28,
        borderRadius: 14,
        overflow: 'hidden',
        backgroundColor: c.accent,
        color: c.onAccent,
        textAlign: 'center',
        textAlignVertical: 'center',
        fontWeight: '700',
        fontSize: 14,
      },
      stepTitle: { flex: 1, fontSize: 15.5, fontWeight: '700', color: c.text },
      badge: { fontSize: 12, fontWeight: '600', paddingHorizontal: 9, paddingVertical: 3, borderRadius: 999, overflow: 'hidden' },
      badgeOk: { backgroundColor: c.okBg, color: c.okText },
      badgeTodo: { backgroundColor: c.dangerSoft, color: c.onDangerSoft },
      badgeManual: { backgroundColor: c.warnBg, color: c.warnText },
      stepText: { fontSize: 14, color: c.text2, lineHeight: 21 },
      stepBtn: {
        marginTop: 12,
        backgroundColor: c.accent,
        minHeight: 44,
        paddingVertical: 11,
        borderRadius: 14,
        alignItems: 'center',
        justifyContent: 'center',
      },
      stepBtnText: { color: c.onAccent, fontWeight: '700', fontSize: 14.5 },
      testBtn: {
        backgroundColor: c.primary,
        minHeight: 50,
        paddingVertical: 14,
        borderRadius: 16,
        alignItems: 'center',
        justifyContent: 'center',
        marginVertical: 14,
      },
      testBtnText: { color: c.onPrimary, fontWeight: '700', fontSize: 16 },
      soundRow: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: c.card,
        borderRadius: 16,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: c.border,
        padding: 14,
        marginBottom: 8,
        gap: 8,
      },
      soundName: { maxWidth: '55%', fontSize: 13, color: c.accentText, fontWeight: '600' },
      backupBtn: {
        backgroundColor: c.accent,
        minHeight: 50,
        paddingVertical: 14,
        borderRadius: 16,
        alignItems: 'center',
        justifyContent: 'center',
        marginBottom: 10,
      },
      backupBtnText: { color: c.onAccent, fontWeight: '700', fontSize: 15 },
      restoreBtn: { backgroundColor: c.card, borderWidth: 1.5, borderColor: c.border },
      restoreText: { color: c.text },
      themeRow: { flexDirection: 'row', gap: 4, marginBottom: 12, padding: 4, borderRadius: 18, backgroundColor: c.seg },
      themeBtn: {
        flex: 1,
        minHeight: 44,
        paddingVertical: 10,
        borderRadius: 14,
        alignItems: 'center',
        justifyContent: 'center',
      },
      themeBtnOn: { backgroundColor: c.accent },
      themeRowOff: { opacity: 0.6, marginBottom: 6 },
      customDot: { backgroundColor: c.subtle, borderStyle: 'dashed', borderWidth: 1.5, borderColor: c.muted },
      sampleBox: { borderRadius: 16, overflow: 'hidden', borderWidth: 1, borderColor: c.border, marginBottom: 10 },
      warnBox: { backgroundColor: c.warnBg, borderRadius: 14, padding: 12, marginBottom: 10, gap: 8 },
      warnText: { color: c.warnText, fontSize: 14, fontWeight: '600' },
      warnBtn: { alignSelf: 'flex-start', backgroundColor: c.primary, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 8 },
      warnBtnText: { color: c.onPrimary, fontWeight: '700', fontSize: 14 },
      resetBtn: { alignSelf: 'flex-start', paddingVertical: 8, paddingHorizontal: 12, borderRadius: 12, backgroundColor: c.subtle2, marginBottom: 6 },
      resetText: { color: c.text, fontWeight: '600', fontSize: 14 },
      subSection: { fontSize: 14, fontWeight: '700', color: c.muted, marginTop: 14, marginBottom: 8 },
      accentRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
      accentItem: { width: '18%', alignItems: 'center', marginBottom: 8 },
      accentDot: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: c.border },
      accentDotOn: { borderWidth: 3, borderColor: c.text },
      accentCheck: { fontSize: 16, fontWeight: '900' },
      accentName: { fontSize: 11, color: c.muted, marginTop: 3 },
      accentNameOn: { color: c.text, fontWeight: '700' },
      themeBtnText: { fontWeight: '500', color: c.muted, fontSize: 14 },
      themeBtnTextOn: { color: c.onAccent, fontWeight: '700' },
    })
  );
