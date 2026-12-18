// 📲 "Update the app" card at the top of ⚙️ settings (1.55.0): checks the latest GitHub release, downloads the
// APK with a progress bar and hands it to Android's installer (same signature → the data stays).
import React, { useEffect, useState } from 'react';
import { Alert, AppState, Text, TouchableOpacity, View } from 'react-native';
import * as FileSystem from 'expo-file-system';
import { GeoAlarm } from '../modules/geo-alarm';
import { useTheme } from './theme';

const API = 'https://api.github.com/repos/aahly64-lang/my-app/releases/latest';
const FILE = `${FileSystem.cacheDirectory}update/personal-board.apk`;

interface Latest {
  version: string; // '' = the release doesn't say (builds before 1.55.0)
  url: string;
  size: number;
  publishedAt: string;
}

type State =
  | { k: 'checking' }
  | { k: 'error'; msg: string }
  | { k: 'ready'; latest: Latest }
  | { k: 'downloading'; latest: Latest; done: number; total: number }
  | { k: 'downloaded'; latest: Latest };

/** 1.55.0 → [1,55,0]; compare like numbers, not text. */
function cmpVersion(a: string, b: string): number {
  const pa = a.split('.').map((x) => parseInt(x, 10) || 0);
  const pb = b.split('.').map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

const mb = (n: number) => `${Math.round(n / 1048576)}MB`;

// The state lives outside the card, so a download keeps going (and its progress shows) when you open another
// settings page or close settings and come back. What was downloaded stays ready while the app is open.
let downloadedVersion: string | null = null;
let shared: State = { k: 'checking' };
let checkedAt = 0;
let dlTask: FileSystem.DownloadResumable | null = null;
let waitingPermission = false;
const subs = new Set<(s: State) => void>();
function setSt(s: State) {
  shared = s;
  subs.forEach((f) => f(s));
}

async function fetchLatest(): Promise<Latest> {
  const r = await fetch(API, { headers: { Accept: 'application/vnd.github+json' } });
  if (!r.ok) throw new Error(r.status === 403 ? 'יותר מדי בדיקות בשעה האחרונה. נסה שוב מאוחר יותר.' : `שגיאה ${r.status}`);
  const j = await r.json();
  const asset = (j.assets ?? []).find((a: any) => /\.apk$/i.test(a.name ?? ''));
  if (!asset) throw new Error('לא נמצא קובץ התקנה בגרסה האחרונה.');
  const m = String(j.name ?? '').match(/\d+\.\d+\.\d+/);
  return { version: m ? m[0] : '', url: asset.browser_download_url, size: asset.size ?? 0, publishedAt: j.published_at ?? '' };
}

export function AppUpdateCard({ visible }: { visible: boolean }) {
  const c = useTheme();
  const mine = GeoAlarm.appVersion().name;
  const [st, setLocal] = useState<State>(shared);
  useEffect(() => {
    subs.add(setLocal);
    setLocal(shared);
    return () => {
      subs.delete(setLocal);
    };
  }, []);

  const check = async () => {
    checkedAt = Date.now();
    setSt({ k: 'checking' });
    try {
      const latest = await fetchLatest();
      const have = downloadedVersion && downloadedVersion === (latest.version || latest.publishedAt) && (await FileSystem.getInfoAsync(FILE)).exists;
      setSt(have ? { k: 'downloaded', latest } : { k: 'ready', latest });
    } catch (e: any) {
      setSt({ k: 'error', msg: /[א-ת]/.test(e?.message ?? '') ? e.message : 'אין חיבור לאינטרנט?' });
    }
  };

  useEffect(() => {
    // once every few minutes is enough (GitHub allows 60 checks an hour); "🔄 בדוק שוב" checks right away
    const k = shared.k;
    if (visible && k !== 'downloading' && k !== 'downloaded' && (k !== 'ready' || Date.now() - checkedAt > 5 * 60_000)) check();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const install = (latest: Latest) => {
    if (!GeoAlarm.canInstallApps()) {
      Alert.alert(
        '📲 אישור חד-פעמי',
        'אנדרואיד צריך לאשר שהאפליקציה תתקין עדכונים.\n\nבמסך שייפתח הדלק את "אפשר ממקור זה" וחזור לכאן – ההתקנה תתחיל לבד.',
        [
          { text: 'ביטול', style: 'cancel' },
          {
            text: 'פתח',
            onPress: () => {
              waitingPermission = true;
              GeoAlarm.openInstallAppsSettings();
            },
          },
        ],
      );
      return;
    }
    FileSystem.getContentUriAsync(FILE)
      .then((u) => {
        if (!GeoAlarm.installApk(u)) Alert.alert('📲 עדכון', 'לא הצלחתי לפתוח את מסך ההתקנה.');
      })
      .catch(() => Alert.alert('📲 עדכון', 'הקובץ שהורד לא נמצא. הורד שוב.'));
    setSt({ k: 'downloaded', latest });
  };

  // back from "allow from this source" → continue to the installer
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s !== 'active' || !waitingPermission) return;
      waitingPermission = false;
      const cur = shared;
      if (cur.k === 'downloaded' && GeoAlarm.canInstallApps()) install(cur.latest);
    });
    return () => sub.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const download = async (latest: Latest) => {
    const run = async () => {
      setSt({ k: 'downloading', latest, done: 0, total: latest.size });
      try {
        await FileSystem.makeDirectoryAsync(`${FileSystem.cacheDirectory}update`, { intermediates: true }).catch(() => {});
        await FileSystem.deleteAsync(FILE, { idempotent: true });
        downloadedVersion = null;
        const d = FileSystem.createDownloadResumable(latest.url, FILE, {}, (p) =>
          setSt({ k: 'downloading', latest, done: p.totalBytesWritten, total: p.totalBytesExpectedToWrite > 0 ? p.totalBytesExpectedToWrite : latest.size }),
        );
        dlTask = d;
        const r = await d.downloadAsync();
        dlTask = null;
        if (!r) return; // cancelled
        if (r.status !== 200) throw new Error(`שגיאה ${r.status}`);
        downloadedVersion = latest.version || latest.publishedAt;
        install(latest);
      } catch (e: any) {
        const cancelled = !dlTask && shared.k !== 'downloading';
        dlTask = null;
        if (cancelled) return;
        setSt({ k: 'ready', latest });
        Alert.alert('📲 עדכון', `ההורדה נכשלה${e?.message ? ` (${e.message})` : ''}. נסה שוב.`);
      }
    };
    if (!GeoAlarm.isUnmetered()) {
      Alert.alert('📲 עדכון', `אתה לא מחובר ל-Wi-Fi. הקובץ שוקל ${mb(latest.size)} ויורד מחבילת הגלישה. להוריד בכל זאת?`, [
        { text: 'ביטול', style: 'cancel' },
        { text: 'הורד', onPress: run },
      ]);
    } else run();
  };

  const cancel = async () => {
    const d = dlTask;
    dlTask = null;
    setSt({ k: 'checking' });
    try {
      await d?.cancelAsync();
    } catch {}
    await FileSystem.deleteAsync(FILE, { idempotent: true }).catch(() => {});
    check();
  };

  // ---------------------------------------------------------------- look
  const newer = (l: Latest) => (l.version ? cmpVersion(l.version, mine) > 0 : true);
  const highlight = (st.k === 'ready' && newer(st.latest)) || st.k === 'downloading' || st.k === 'downloaded';
  const box = {
    backgroundColor: highlight ? c.okBg : c.card,
    borderWidth: 1.5,
    borderColor: highlight ? c.success : c.cardEdge,
    borderRadius: 16,
    padding: 14,
    marginBottom: 14,
  };
  const titleStyle = { fontSize: 16, fontWeight: '800' as const, color: highlight ? c.okText : c.text };
  const subStyle = { fontSize: 13, color: highlight ? c.okText : c.muted, marginTop: 4 };
  const mainBtn = (label: string, onPress: () => void) => (
    <TouchableOpacity onPress={onPress} style={{ backgroundColor: c.accent, borderRadius: 12, paddingVertical: 11, alignItems: 'center', marginTop: 10 }}>
      <Text style={{ color: c.onAccent, fontWeight: '700', fontSize: 15 }}>{label}</Text>
    </TouchableOpacity>
  );
  const softBtn = (label: string, onPress: () => void) => (
    <TouchableOpacity onPress={onPress} style={{ backgroundColor: c.card, borderWidth: 1.5, borderColor: c.border, borderRadius: 12, paddingVertical: 9, alignItems: 'center', marginTop: 8 }}>
      <Text style={{ color: c.text, fontWeight: '700', fontSize: 14 }}>{label}</Text>
    </TouchableOpacity>
  );
  const mineText = mine ? `אצלך: ${mine}` : '';

  if (st.k === 'checking')
    return (
      <View style={box}>
        <Text style={titleStyle}>📲 בודק אם יש גרסה חדשה…</Text>
        {mineText ? <Text style={subStyle}>{mineText}</Text> : null}
      </View>
    );
  if (st.k === 'error')
    return (
      <View style={box}>
        <Text style={titleStyle}>📲 לא הצלחתי לבדוק עדכון</Text>
        <Text style={subStyle}>{[st.msg, mineText].filter(Boolean).join(' · ')}</Text>
        {softBtn('🔄 בדוק שוב', check)}
      </View>
    );
  if (st.k === 'downloading') {
    const frac = st.total > 0 ? Math.min(1, st.done / st.total) : 0;
    return (
      <View style={box}>
        <Text style={titleStyle}>⬇️ מוריד {st.latest.version ? `גרסה ${st.latest.version}` : 'את הגרסה האחרונה'}…</Text>
        <View style={{ height: 10, backgroundColor: c.subtle2, borderRadius: 6, overflow: 'hidden', marginTop: 10 }}>
          <View style={{ height: '100%', width: `${Math.round(frac * 100)}%`, backgroundColor: c.success }} />
        </View>
        <Text style={subStyle}>
          {mb(st.done)} מתוך {mb(st.total)} · {Math.round(frac * 100)}%
        </Text>
        {softBtn('ביטול', cancel)}
      </View>
    );
  }
  if (st.k === 'downloaded')
    return (
      <View style={box}>
        <Text style={titleStyle}>📲 {st.latest.version ? `גרסה ${st.latest.version}` : 'הגרסה האחרונה'} הורדה</Text>
        <Text style={subStyle}>במסך של אנדרואיד לחץ "עדכון". הנתונים שלך נשארים.</Text>
        {mainBtn('📲 התקן עכשיו', () => install(st.latest))}
      </View>
    );

  const l = st.latest;
  if (l.version && !newer(l))
    return (
      <View style={box}>
        <Text style={titleStyle}>📲 גרסה {mine} – העדכנית ביותר ✓</Text>
        {softBtn('🔄 בדוק שוב', check)}
      </View>
    );
  return (
    <View style={box}>
      <Text style={titleStyle}>{l.version ? `📲 יש גרסה חדשה: ${l.version}` : '📲 הגרסה האחרונה מ-GitHub'}</Text>
      <Text style={subStyle}>{[mineText, l.size ? `${mb(l.size)} (עדיף ב-Wi-Fi)` : ''].filter(Boolean).join(' · ')}</Text>
      {mainBtn('⬇️ עדכן עכשיו', () => download(l))}
    </View>
  );
}
