// 1.68.0: tells the user when something could not be saved or read (before, it failed without a word).
import { Alert, AppState } from 'react-native';
import * as FileSystem from 'expo-file-system';

const GAP_MS = 5 * 60_000; // not more than one message every five minutes
const lastAt: Record<string, number> = {};
let waiting: { title: string; body: string } | null = null;

const show = (title: string, body: string) => {
  // from a background task there is no screen: shown when the app opens
  if (AppState.currentState === 'active') Alert.alert(title, body);
  else waiting = { title, body };
};
AppState.addEventListener('change', (s) => {
  if (s !== 'active' || !waiting) return;
  const w = waiting;
  waiting = null;
  Alert.alert(w.title, w.body);
});

function once(kind: string, title: string, body: string) {
  if (Date.now() - (lastAt[kind] ?? 0) < GAP_MS) return;
  lastAt[kind] = Date.now();
  show(title, body);
}

export function reportSaveFailure(e: unknown) {
  const full = /full|space|ENOSPC/i.test(String((e as Error)?.message ?? e));
  once(
    'save',
    '⚠️ השינוי האחרון לא נשמר',
    full
      ? 'אין מספיק מקום לשמור. פנה מקום בטלפון ואז עשה את השינוי שוב. מה שנשמר קודם לא נפגע.'
      : 'הטלפון לא הצליח לשמור. עשה את השינוי שוב, ואם זה חוזר – סגור ופתח את האפליקציה. מה שנשמר קודם לא נפגע.'
  );
}

export function reportReadFailure() {
  once(
    'read',
    '⚠️ חלק מהמידע לא נקרא',
    'כדי לא למחוק אותו, האפליקציה לא תשמור מעליו עכשיו. סגור ופתח אותה שוב. אם זה חוזר – אפשר לשחזר מגיבוי: הגדרות ⚙️ ← 💾 גיבוי ושחזור.'
  );
}

/** Damaged data: the text is kept in a file on the phone. False when even that failed. */
export async function keepBrokenCopy(key: string, raw: string): Promise<boolean> {
  try {
    await FileSystem.writeAsStringAsync(`${FileSystem.documentDirectory}broken_${key.replace(/\W/g, '_')}_${Date.now()}.txt`, raw);
    return true;
  } catch {
    return false;
  }
}
