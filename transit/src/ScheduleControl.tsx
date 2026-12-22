import React, { useEffect, useRef, useState } from "react";
import { NativeModules, Pressable, Text, View } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import Feather from "@expo/vector-icons/Feather";
import { useThemedStyles, useTheme } from "../../src/theme";
import { styles } from "./styles";
import { Button } from "./Places";

type Probe = {
  kind: "new" | "same" | "unknown" | "unavailable";
  modified: number;
};
type Check = Probe & { at: number };
const cache = new Map<string, Check>();
const checks = new Map<string, Promise<Check>>();
const checkKey = (name: string) => "transit.scheduleCheck.v1." + name;
const unavailable: Probe = { kind: "unavailable", modified: 0 };
function bounded<T>(promise: Promise<T>, fallback: T, ms: number): Promise<T> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(fallback);
      },
    );
  });
}
async function stored(name: string): Promise<Check | undefined> {
  if (cache.has(name)) return cache.get(name);
  try {
    const raw = await bounded(AsyncStorage.getItem(checkKey(name)), null, 500);
    const record = JSON.parse(raw ?? "null") as Check | null;
    if (
      record &&
      ["new", "same", "unknown", "unavailable"].includes(record.kind) &&
      Number.isFinite(record.at) &&
      Number.isFinite(record.modified)
    ) {
      if (!cache.has(name)) cache.set(name, record);
      return cache.get(name);
    }
  } catch {}
}
async function checkStatus(name: string, manual: boolean): Promise<Check> {
  const ongoing = checks.get(name);
  if (ongoing) return ongoing;
  const task = (async () => {
    const prior = await stored(name);
    const now = Date.now();
    if (!manual && prior && now >= prior.at && now - prior.at < 86400000)
      return prior;
    // Native HEAD only. Never fall back to the download method.
    const result = updater?.probe
      ? await bounded(
          Promise.resolve().then(() => updater!.probe(name)),
          unavailable,
          4500,
        )
      : unavailable;
    const next = { ...result, at: now };
    cache.set(name, next);
    void AsyncStorage.setItem(checkKey(name), JSON.stringify(next)).catch(
      () => {},
    );
    return next;
  })();
  checks.set(name, task);
  try {
    return await task;
  } finally {
    checks.delete(name);
  }
}
type Updater = {
  probe: (name: string) => Promise<Probe>;
  selected: (base: string) => Promise<string>;
  rollback: (base: string) => Promise<string>;
  refresh: (name: string, auto: boolean) => Promise<string>;
  progress: () => Promise<string>;
  stop: () => void;
};
export const updater: Updater | undefined = NativeModules?.ScheduleUpdates;
export type ScheduleSource = {
  name: string;
  base: string;
  activate: (name: string) => void;
};
// A new timetable is published almost daily and weighs about 150 MB. Without the user it is fetched
// only on an unmetered network (checked natively), and only when the installed one is getting old.
const autoKey = "transit.autoUpdate.v2";
const autoTriedKey = "transit.autoUpdateTried.v1";
const day = 86400000;
export function needsUpdate(today: string, firstDay: string, lastDay: string) {
  const at = (v: string) => Date.parse(v + "T00:00:00Z");
  return at(today) - at(firstDay) >= 7 * day || at(lastDay) - at(today) <= 7 * day;
}
/**
 * The same update without the screen, for any opening of the app and for a background run. Downloads only on
 * Wi-Fi, when the timetable is getting old, and tries at most once a day. The new one is used from the next opening.
 */
export async function autoUpdate(name: string, days: { firstDay: string; lastDay: string }, today: string) {
  if (!updater || !needsUpdate(today, days.firstDay, days.lastDay)) return;
  if ((await AsyncStorage.getItem(autoKey)) === "off") return;
  const tried = Number(await AsyncStorage.getItem(autoTriedKey));
  if (Math.abs(Date.now() - tried) < day) return;
  const done = () => AsyncStorage.setItem(autoTriedKey, String(Date.now()));
  try {
    if ((await updater.refresh(name, true)) !== "skip") await done();
  } catch (e) {
    const code = (e as { code?: string })?.code;
    if (code !== "metered" && code !== "busy") await done();
  }
}
const errors: Record<string, string> = {
  network: "ההורדה ממשרד התחבורה נכשלה. בדקו את חיבור הרשת ונסו שוב.",
  storage: "אין אפשרות לשמור את העדכון.",
  old: "הלוח שהתקבל ישן יותר או מחוץ לטווח התאריכים.",
  space: "נדרשים לפחות 650 מ״ב פנויים לעדכון.",
  cancelled: "העדכון בוטל.",
  metered: "העדכון הופסק כי החיבור עבר לרשת מוגבלת.",
  busy: "עדכון כבר מתבצע.",
  memory: "אין די זיכרון פנוי. סגרו יישומים אחרים ונסו שוב.",
  invalid: "הלוח שהתקבל לא עבר את בדיקות התקינות.",
  unsafe: "גודל הקובץ אינו מתאים לעדכון.",
};
export function ScheduleControl({
  source,
  lastDay,
  firstDay,
  today,
  active,
}: {
  source?: ScheduleSource;
  lastDay?: string;
  firstDay?: string;
  today: string;
  active: boolean;
}) {
  const s = useThemedStyles(styles),
    c = useTheme();
  const [open, toggle] = useState(false),
    [busy, loading] = useState(false);
  const [message, show] = useState(""),
    [progress, report] = useState(""),
    [pending, ready] = useState("");
  const [confirmation, confirm] = useState(false),
    [error, fail] = useState(false);
  const name = source?.name;
  const [check, setCheck] = useState<Check | undefined>(() =>
    name ? cache.get(name) : undefined,
  );
  const [checking, setChecking] = useState(false);
  const [auto, setAuto] = useState(true);
  const alive = useRef(true);
  useEffect(() => {
    AsyncStorage.getItem(autoKey).then(
      (v) => {
        if (alive.current) setAuto(v !== "off");
      },
      () => {},
    );
  }, []);
  const checkingRef = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  async function verify(manual: boolean) {
    if (!name || !updater || checkingRef.current) return;
    checkingRef.current = true;
    setChecking(true);
    try {
      const result = await checkStatus(name, manual);
      if (alive.current) setCheck(result);
      return result;
    } finally {
      checkingRef.current = false;
      if (alive.current) setChecking(false);
    }
  }
  async function automatic() {
    const result = await verify(false);
    if (!alive.current || !result || !["new", "unknown"].includes(result.kind)) return;
    if (!firstDay || !lastDay || !needsUpdate(today, firstDay, lastDay)) return;
    try {
      if ((await AsyncStorage.getItem(autoKey)) === "off") return;
      const tried = Number(await AsyncStorage.getItem(autoTriedKey));
      if (Math.abs(Date.now() - tried) < day) return;
    } catch {
      return;
    }
    if (alive.current) await refresh(true);
  }
  useEffect(() => {
    if (!active || !name || !lastDay || !updater) return;
    let mounted = true;
    stored(name).then((v) => {
      if (mounted && v) setCheck(v);
    });
    const timer = setTimeout(() => {
      void automatic();
    }, 700);
    return () => {
      mounted = false;
      clearTimeout(timer);
    };
  }, [active, name, lastDay]);
  async function refresh(quiet = false) {
    if (!updater || !name || busy || checkingRef.current) return;
    loading(true);
    confirm(false);
    report("מוריד עדכון…");
    fail(false);
    show("");
    try {
      const response = await updater.refresh(name, quiet);
      // "skip" means that there is no Wi-Fi now, so the next opening may try again.
      if (quiet && response !== "skip")
        void AsyncStorage.setItem(autoTriedKey, String(Date.now())).catch(() => {});
      if (response === "same") {
        show("הלוח במכשיר זהה ללוח שפורסם.");
        const next: Check = { kind: "same", modified: 0, at: Date.now() };
        cache.set(name, next);
        setCheck(next);
        void AsyncStorage.setItem(checkKey(name), JSON.stringify(next)).catch(
          () => {},
        );
      } else if (response !== "skip") {
        ready(response);
        show("הלוח עבר בדיקת תקינות. הוא יופעל בפתיחה הבאה של האפליקציה.");
        if (!quiet) toggle(true);
      }
    } catch (e) {
      const code = (e as { code?: string })?.code;
      if (quiet) {
        if (code !== "metered" && code !== "busy")
          void AsyncStorage.setItem(autoTriedKey, String(Date.now())).catch(() => {});
        return;
      }
      fail(true);
      show(
        (errors[(e as { code: string }).code] ?? "לא ניתן לעדכן את הלוח.") +
          " הלוח הנוכחי נשמר.",
      );
    } finally {
      loading(false);
      report("");
    }
  }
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
  const date = lastDay?.split("-").reverse().join("/");
  const expired = !!lastDay && today > lastDay;
  const notStarted = !!firstDay && today < firstDay;
  const notice =
    check?.kind === "new"
      ? "קיים עדכון חדש ללוח"
      : check?.kind === "same"
        ? "לא זוהה עדכון חדש לפי נתוני השרת"
        : check
          ? "לא ניתן לקבוע אם קיים עדכון חדש"
          : "";
  async function rollback() {
    if (!source || !updater || busy) return;
    loading(true);
    try {
      const previous = await updater.rollback(source.base);
      ready("");
      fail(false);
      show("הלוח הקודם נבחר.");
      if (previous !== source.name) source.activate(previous);
    } catch {
      fail(true);
      show("שחזור הלוח נכשל.");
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
            name={
              busy
                ? "refresh-cw"
                : error || expired || check?.kind === "new"
                  ? "alert-circle"
                  : "clock"
            }
            color={c.onAccentSoft}
            size={15}
          />
          <Text style={s.statusLabel}>
            {busy ? "מעדכן לוח" : pending ? "עדכון מוכן" : "לוח מתוכנן בלבד"}
          </Text>
          {canUpdate && (
            <Feather
              name={open ? "chevron-up" : "chevron-down"}
              color={c.onAccentSoft}
              size={14}
            />
          )}
        </Pressable>
      </View>
      {!!date && (
        <Text
          accessibilityLiveRegion="polite"
          style={
            expired || notStarted || check?.kind === "new"
              ? s.warning
              : s.detail
          }
        >
          {expired
            ? "יש לעדכן: תוקף הלוח פג ב־"
            : notStarted
              ? "הלוח אינו בתוקף היום · עד "
              : "הלוח בתוקף עד "}
          {date}
          {check?.kind === "new" ? " · יש לעדכן" : ""}
        </Text>
      )}
      {!!notice && !open && (
        <Text style={check?.kind === "new" ? s.warning : s.small}>
          {notice}
        </Text>
      )}
      {canUpdate && open && (
        <View style={s.card}>
          <Text style={s.title}>
            לוח משרד התחבורה{date ? " · עד " + date : ""}
          </Text>
          <Button
            label={checking ? "בודק עדכונים…" : "בדיקת עדכונים"}
            icon="refresh-cw"
            disabled={busy || !!pending || checking}
            action={() => {
              void verify(true);
            }}
          />
          {!!notice && (
            <Text style={check?.kind === "new" ? s.warning : s.detail}>
              {notice}
            </Text>
          )}
          {!!check && (
            <Text style={s.small}>
              בדיקה אחרונה:{" "}
              {new Date(check.at).toLocaleString("he-IL", {
                timeZone: "Asia/Jerusalem",
              })}
            </Text>
          )}
          <Text style={s.small}>
            {auto
              ? "לוח בן שבוע מתעדכן לבד, רק ב־Wi-Fi, גם בלי להיכנס למסך התחבורה. כ־150 מ״ב."
              : "בדיקה אוטומטית עד פעם ביום, בלי הורדה."}
          </Text>
          <Button
            label="עדכון לבד ב־Wi-Fi"
            icon={auto ? "check-square" : "square"}
            on={auto}
            action={() => {
              setAuto(!auto);
              void AsyncStorage.setItem(autoKey, auto ? "off" : "on").catch(() => {});
            }}
          />
          {busy ? (
            <>
              <Text style={s.highlight}>{progress}</Text>
              <Button label="ביטול העדכון" action={() => updater?.stop()} />
            </>
          ) : pending ? (
            <>
              <Button
                on
                label="הפעלת הלוח החדש"
                action={() => source.activate(pending)}
              />
              <Text style={s.small}>
                הפעלה כעת תסגור את החיפוש הפתוח. תזכורות שנקבעו קודם נשארות
                בשעות המקוריות.
              </Text>
            </>
          ) : (
            <>
              <View style={s.wrap}>
                <Button
                  label={confirmation ? "אישור הורדה" : "הורדת עדכון"}
                  icon="download"
                  on={confirmation}
                  disabled={checking}
                  action={() => (confirmation ? refresh() : confirm(true))}
                />
                {confirmation && (
                  <Button label="ביטול" action={() => confirm(false)} />
                )}
              </View>
              {confirmation && (
                <Text style={s.small}>
                  כ־150 מ״ב להורדה. עדכון ידני עשוי להשתמש בחבילת הגלישה. השאירו
                  את האפליקציה פתוחה לסיום העיבוד.
                </Text>
              )}
            </>
          )}
          {!busy && (name?.startsWith("feed") || !!pending) && (
            <Button
              label="חזרה ללוח קודם"
              icon="rotate-ccw"
              action={rollback}
            />
          )}
          {!!message && (
            <Text
              accessibilityLiveRegion="polite"
              style={error ? s.warning : s.detail}
            >
              {message}
            </Text>
          )}
        </View>
      )}
    </>
  );
}
