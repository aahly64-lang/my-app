// ⏱️ The timers card in the alarms tab (1.53.0). Replaces the single timer of 1.27–1.52.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, AppState, Switch, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { GeoAlarm } from '../modules/geo-alarm';
import { useAppStyles } from './appStyles';
import { useTheme } from './theme';
import { PopupShell, confirm } from './ui';
import { WhenOpen } from './perf';
import { DurationWheels } from './Wheels';
import { Dial } from './RestCard';
import { AiAskPopup } from './AiUI';
import { aiDuration } from './aiTools';
import { parseDuration } from './duration';
import {
  DEFAULT_SETTINGS,
  RunTimer,
  Seg,
  TimerDef,
  TimerSettings,
  TimersData,
  addTime,
  applyTimerShortcut,
  cancelTimer,
  clock,
  defSub,
  defTitle,
  leftSec,
  loadTimers,
  nameFromSentence,
  newTid,
  pauseTimer,
  pushHistory,
  resumeTimer,
  ringIdOf,
  saveTimers,
  scheduleTimer,
  secUntil,
  setLeft,
  shortDur,
  simpleDef,
  startDef,
  syncWithPhone,
  totalSec,
  withEmoji,
} from './timers';

const EMPTY: TimersData = { running: [], favorites: [], history: [], settings: DEFAULT_SETTINGS };
const MAX_SEC = 99 * 3600 + 59 * 60 + 59;

interface Props {
  active: boolean;
  /** app-icon shortcut: "timer:q:300" / "timer:f:<id>" */
  command?: { id: string; at: number } | null;
}

export default function TimerCard({ active, command }: Props) {
  const styles = useAppStyles();
  const c = useTheme();
  const [data, setData] = useState<TimersData>(EMPTY);
  const [loaded, setLoaded] = useState(false);
  const [now, setNow] = useState(Date.now());
  const dataRef = useRef(data);
  dataRef.current = data;

  const [pickOpen, setPickOpen] = useState(false);
  const [editDef, setEditDef] = useState<TimerDef | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [adjust, setAdjust] = useState<{ tid: string; sec: number } | null>(null); // tap on a running timer

  useEffect(() => {
    loadTimers().then((d) => {
      setData(d);
      setLoaded(true);
      applyTimerShortcut(d);
    });
  }, []);

  const update = useCallback((fn: (d: TimersData) => TimersData) => {
    setData((d) => {
      const next = fn(d);
      saveTimers(next);
      return next;
    });
  }, []);

  /** Brings every timer in line with the phone (stage changes, +1 from the lock screen, a stopped repeat). */
  const sync = useCallback(() => {
    const d = dataRef.current;
    if (!d.running.length) return;
    const stopped = new Set(GeoAlarm.takeStoppedTimers());
    const ringing = GeoAlarm.timerRingingId();
    const t = Date.now();
    let changed = false;
    const running: RunTimer[] = [];
    for (const r of d.running) {
      if (stopped.has(ringIdOf(r.tid))) {
        changed = true;
        continue;
      }
      const s = syncWithPhone(r, d.settings, ringing, t);
      if (s !== r) changed = true;
      if (s) running.push(s);
    }
    if (changed) update((x) => ({ ...x, running }));
  }, [update]);

  const anyRunning = data.running.length > 0;
  useEffect(() => {
    if (!active || !anyRunning) return;
    sync();
    const id = setInterval(() => {
      setNow(Date.now());
      sync();
    }, 1000);
    return () => clearInterval(id);
  }, [active, anyRunning, sync]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'active') {
        setNow(Date.now());
        sync();
      }
    });
    return () => sub.remove();
  }, [sync]);

  // ---------------------------------------------------------------- actions

  const start = useCallback(
    (def: TimerDef, firstSec?: number) => {
      const d = dataRef.current;
      const t = startDef(def, d.settings, firstSec);
      setNow(Date.now());
      update((x) => ({ ...x, running: [...x.running, t], history: pushHistory(x, def) }));
    },
    [update],
  );

  const startSec = (sec: number, name = '', sleep = false) => {
    const s = Math.min(MAX_SEC, Math.max(1, Math.round(sec)));
    start(simpleDef(s, name, sleep));
  };

  const setOne = (tid: string, fn: (t: RunTimer) => RunTimer | null) =>
    update((x) => ({
      ...x,
      running: x.running.map((t) => (t.tid === tid ? fn(t) : t)).filter(Boolean) as RunTimer[],
    }));

  const stopOne = (t: RunTimer) => {
    cancelTimer(t);
    if (t.doneAt || GeoAlarm.timerRingingId() === ringIdOf(t.tid)) GeoAlarm.stopTimerRing();
    setOne(t.tid, () => null);
  };

  const again = (t: RunTimer) => {
    if (t.doneAt) GeoAlarm.stopTimerRing();
    cancelTimer(t);
    const fresh = startDef(t.def, data.settings);
    setNow(Date.now());
    update((x) => ({ ...x, running: x.running.map((r) => (r.tid === t.tid ? fresh : r)) }));
  };

  // app-icon shortcut
  useEffect(() => {
    if (!command || !loaded) return;
    const id = command.id.replace(/^timer:/, '');
    if (id.startsWith('f:')) {
      const f = dataRef.current.favorites.find((x) => x.id === id.slice(2));
      if (f) start(f);
    } else if (id.startsWith('q:')) {
      startSec(Number(id.slice(2)) || 300);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [command?.at, loaded]);

  // 🎙 "טיימר לאורז 18 דקות" → a timer named 🍚 אורז
  const byVoice = async () => {
    const said = await GeoAlarm.listen('לכמה זמן? למשל "ביצה רכה 6 דקות" או "רבע שעה"');
    if (said === null) {
      Alert.alert('הקלטה קולית', 'זיהוי דיבור לא זמין בטלפון. אפשר להתקין את אפליקציית Google.');
      return;
    }
    if (!said.trim()) return;
    const secs = parseDuration(said);
    if (!secs) {
      Alert.alert('⏱️ טיימר', `לא הבנתי לכמה זמן ("${said}"). נסה למשל "אורז 18 דקות" או "רבע שעה", או לחץ ✨ למשפט חופשי.`);
      return;
    }
    startSec(secs, withEmoji(nameFromSentence(said)));
  };
  const runAi = async (text: string) => {
    const secs = parseDuration(text) ?? (await aiDuration(text));
    setAiOpen(false);
    startSec(secs, withEmoji(nameFromSentence(text)));
  };

  const saveFavorite = (def: TimerDef) =>
    update((x) => {
      const exists = x.favorites.some((f) => f.id === def.id);
      const next = { ...x, favorites: exists ? x.favorites.map((f) => (f.id === def.id ? def : f)) : [...x.favorites, def] };
      applyTimerShortcut(next);
      return next;
    });

  const deleteFavorite = (def: TimerDef) =>
    update((x) => {
      const next = { ...x, favorites: x.favorites.filter((f) => f.id !== def.id) };
      if (next.settings.shortcut === `f:${def.id}`) next.settings = { ...next.settings, shortcut: 'q:300' };
      applyTimerShortcut(next);
      return next;
    });

  const setSettings = (s: TimerSettings) =>
    update((x) => {
      const next = { ...x, settings: s };
      // running timers take the new sound / volume / warning right away
      for (const t of next.running) if (t.endAt && !t.doneAt) scheduleTimer(t, s);
      applyTimerShortcut(next);
      return next;
    });

  // ---------------------------------------------------------------- render

  const chip = (key: string, label: string, onPress: () => void, onLong?: () => void, strong = false) => (
    <TouchableOpacity
      key={key}
      style={[styles.chip, styles.chipSpaced, strong && { backgroundColor: c.accentSoft, borderColor: c.accent }]}
      onPress={onPress}
      onLongPress={onLong}
      delayLongPress={450}
    >
      <Text style={[styles.chipText, strong && { color: c.onAccentSoft, fontWeight: '700' }, { fontSize: 14 }]}>{label}</Text>
    </TouchableOpacity>
  );

  return (
    <View style={styles.card}>
      <View style={styles.cardHeaderRow}>
        <Text style={styles.subTitle}>⏱️ טיימרים</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <TouchableOpacity style={styles.iconBtn} onPress={byVoice} hitSlop={6} accessibilityLabel="אמור כמה זמן">
            <Feather name="mic" size={20} color={c.text} />
          </TouchableOpacity>
          <TouchableOpacity style={styles.iconBtn} onPress={() => setAiOpen(true)} hitSlop={6} accessibilityLabel="טיימר במשפט">
            <Text style={{ fontSize: 19 }}>✨</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.iconBtn} onPress={() => setHistoryOpen(true)} hitSlop={6} accessibilityLabel="טיימרים אחרונים">
            <Text style={{ fontSize: 19 }}>🕘</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.iconBtn} onPress={() => setSettingsOpen(true)} hitSlop={6} accessibilityLabel="הגדרות טיימר">
            <Feather name="settings" size={19} color={c.text} />
          </TouchableOpacity>
        </View>
      </View>

      {data.running.length === 0 ? (
        <TouchableOpacity onPress={() => setPickOpen(true)} accessibilityLabel="בחר זמן לטיימר">
          <Text style={styles.timerText} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.5}>00:00</Text>
          <Text style={[styles.hintText, { textAlign: 'center', marginTop: -2 }]}>👆 לחץ כדי לבחור זמן</Text>
        </TouchableOpacity>
      ) : null}

      {data.running.map((t) => (
        <TimerRow
          key={t.tid}
          t={t}
          now={now}
          onPause={() => setOne(t.tid, (x) => pauseTimer(x))}
          onResume={() => {
            setNow(Date.now());
            setOne(t.tid, (x) => resumeTimer(x, data.settings));
          }}
          onAdd={() => {
            setNow(Date.now());
            setOne(t.tid, (x) => addTime(x, data.settings, 60));
          }}
          onStop={() => stopOne(t)}
          onAgain={() => again(t)}
          onTapTime={() => setAdjust({ tid: t.tid, sec: leftSec(t, Date.now()) })}
        />
      ))}

      <Text style={[styles.label, { marginTop: 8 }]}>⚡ התחלה בלחיצה אחת</Text>
      <View style={styles.chipsWrapRow}>{data.settings.quick.map((s) => chip(`q${s}`, shortDur(s), () => startSec(s)))}</View>

      <Text style={styles.label}>⭐ הטיימרים שלי</Text>
      <View style={styles.chipsWrapRow}>
        {data.favorites.map((f) =>
          chip(
            f.id,
            `${defTitle(f)} · ${f.loops !== 0 ? '🔁 ' : ''}${shortDur(totalSec(f))}`,
            () => start(f),
            () => setEditDef(f),
            true,
          ),
        )}
        {chip('new', '➕ חדש', () => setEditDef({ id: newTid(), name: '', segs: [{ name: '', sec: 300 }], loops: 0 }))}
      </View>
      {data.favorites.length ? <Text style={[styles.hintText, { marginTop: -4 }]}>לחיצה ארוכה על טיימר שלי = עריכה או מחיקה.</Text> : null}

      <TouchableOpacity style={[styles.grayBtn, { alignItems: 'center', marginTop: 4 }]} onPress={() => setPickOpen(true)}>
        <Text style={[styles.grayBtnText, { fontSize: 16 }]}>🕒 זמן אחר / עד שעה / 😴 שינה…</Text>
      </TouchableOpacity>

      <WhenOpen open={pickOpen} close={() => setPickOpen(false)}>
        <PickPopup
          visible={pickOpen}
          onClose={() => setPickOpen(false)}
          onStart={(sec, name, sleep) => {
            setPickOpen(false);
            startSec(sec, name, sleep);
          }}
          onSave={(def) => {
            setPickOpen(false);
            saveFavorite(def);
          }}
        />
      </WhenOpen>
      <WhenOpen open={!!editDef} close={() => setEditDef(null)}>
        {editDef ? (
          <EditPopup
            def={editDef}
            isNew={!data.favorites.some((f) => f.id === editDef.id)}
            onClose={() => setEditDef(null)}
            onSave={(d, run) => {
              setEditDef(null);
              saveFavorite(d);
              if (run) start(d);
            }}
            onDelete={(d) =>
              confirm('מחיקת טיימר', `למחוק את "${defTitle(d)}" מהטיימרים שלי?`, 'מחק', () => {
                setEditDef(null);
                deleteFavorite(d);
              })
            }
          />
        ) : (
          <View />
        )}
      </WhenOpen>
      <WhenOpen open={settingsOpen} close={() => setSettingsOpen(false)}>
        <SettingsPopup
          visible={settingsOpen}
          value={data.settings}
          favorites={data.favorites}
          onClose={() => setSettingsOpen(false)}
          onChange={setSettings}
          onTest={() => {
            setSettingsOpen(false);
            startSec(5, '🔔 בדיקה');
          }}
        />
      </WhenOpen>
      <WhenOpen open={historyOpen} close={() => setHistoryOpen(false)}>
        <PopupShell visible={historyOpen} title="🕘 טיימרים אחרונים" yellow={false} onClose={() => setHistoryOpen(false)}>
          {data.history.length === 0 ? <Text style={styles.emptyText}>עוד לא הופעלו טיימרים.</Text> : null}
          {data.history.map((h, i) => (
            <TouchableOpacity
              key={`${h.at}-${i}`}
              style={[styles.listRow, { paddingVertical: 12 }]}
              onPress={() => {
                setHistoryOpen(false);
                start({ ...h.def, id: h.def.id || newTid() });
              }}
            >
              <View style={styles.flex1}>
                <Text style={styles.itemTitle}>
                  ▶ {defTitle(h.def)} · {shortDur(totalSec(h.def))}
                </Text>
                <Text style={styles.itemSub}>
                  {[defSub(h.def), agoText(h.at)].filter(Boolean).join(' · ')}
                </Text>
              </View>
            </TouchableOpacity>
          ))}
          {data.history.length ? (
            <TouchableOpacity style={[styles.grayBtn, { alignItems: 'center', marginTop: 10 }]} onPress={() => update((x) => ({ ...x, history: [] }))}>
              <Text style={styles.grayBtnText}>🗑 נקה את הרשימה</Text>
            </TouchableOpacity>
          ) : null}
        </PopupShell>
      </WhenOpen>
      <WhenOpen open={!!adjust} close={() => setAdjust(null)}>
        {adjust ? (
          <PopupShell
            visible
            title="🕒 שינוי הזמן שנשאר"
            yellow={false}
            onClose={() => setAdjust(null)}
            footer={
              <View style={styles.row}>
                <TouchableOpacity
                  style={[styles.darkBtn, styles.flex1]}
                  onPress={() => {
                    if (adjust.sec <= 0) return Alert.alert('⏱️ טיימר', 'בחר זמן.');
                    setNow(Date.now());
                    setOne(adjust.tid, (x) => (x.doneAt ? x : setLeft(x, data.settings, Math.min(MAX_SEC, adjust.sec))));
                    setAdjust(null);
                  }}
                >
                  <Text style={[styles.whiteBtnText, styles.centerText]}>✓ שנה</Text>
                </TouchableOpacity>
                <TouchableOpacity style={[styles.grayBtn, styles.flex1]} onPress={() => setAdjust(null)}>
                  <Text style={[styles.grayBtnText, styles.centerText]}>ביטול</Text>
                </TouchableOpacity>
              </View>
            }
          >
            <DurationWheels value={adjust.sec} onChange={(v) => setAdjust((a) => (a ? { ...a, sec: v } : a))} />
            <Text style={[styles.hintText, { textAlign: 'center' }]}>הטיימר ממשיך לרוץ; הזמן החדש נספר מרגע הלחיצה על "✓ שנה".</Text>
          </PopupShell>
        ) : (
          <View />
        )}
      </WhenOpen>
      <WhenOpen open={aiOpen} close={() => setAiOpen(false)}>
        <AiAskPopup
          visible={aiOpen}
          title="✨ טיימר במשפט"
          placeholder='למשל: "טיימר לביצה רכה" או "כמה זמן לבשל אורז"'
          hint="ה-AI מבין כמה זמן, והטיימר מתחיל מיד עם השם."
          onClose={() => setAiOpen(false)}
          run={runAi}
        />
      </WhenOpen>
    </View>
  );
}

function agoText(at: number): string {
  const d = new Date(at);
  const today = new Date();
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  if (d.toDateString() === today.toDateString()) return `היום ${hm}`;
  const y = new Date(today);
  y.setDate(y.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return `אתמול ${hm}`;
  return `${d.getDate()}/${d.getMonth() + 1} ${hm}`;
}

// ---------------------------------------------------------------- one running timer

function TimerRow({
  t,
  now,
  onPause,
  onResume,
  onAdd,
  onStop,
  onAgain,
  onTapTime,
}: {
  t: RunTimer;
  now: number;
  onPause: () => void;
  onResume: () => void;
  onAdd: () => void;
  onStop: () => void;
  onAgain: () => void;
  onTapTime: () => void;
}) {
  const styles = useAppStyles();
  const c = useTheme();
  const left = leftSec(t, now);
  const paused = t.pausedMs !== null;
  const segs = t.def.segs;
  const seg = segs[t.step];
  const sub: string[] = [];
  if (!t.extra && segs.length > 1) sub.push(`שלב ${t.step + 1}/${segs.length}${seg?.name ? `: ${seg.name}` : ''}`);
  if (!t.extra && t.def.loops !== 0) sub.push(`סיבוב ${t.round}${t.def.loops > 0 ? `/${t.def.loops + 1}` : ''}`);
  if (t.extra) sub.push('תוספת זמן');
  if (t.def.sleep) sub.push('😴 בסוף עוצר מוזיקה');
  if (paused) sub.push('⏸ מושהה');

  const btn = (label: string, onPress: () => void, color?: string) => (
    <TouchableOpacity
      onPress={onPress}
      hitSlop={4}
      style={{ backgroundColor: color ?? c.subtle, borderRadius: 10, minWidth: 44, minHeight: 40, paddingHorizontal: 10, alignItems: 'center', justifyContent: 'center', marginStart: 6 }}
    >
      <Text style={{ fontSize: 15, fontWeight: '700', color: c.text }}>{label}</Text>
    </TouchableOpacity>
  );

  if (t.doneAt) {
    const over = Math.max(0, Math.floor((now - t.doneAt) / 1000));
    return (
      <View style={{ backgroundColor: c.dangerSoft, borderRadius: 14, padding: 12, marginBottom: 8 }}>
        <Text style={{ fontSize: 16, fontWeight: '700', color: c.onDangerSoft }}>⏰ {defTitle(t.def)} – הזמן נגמר</Text>
        <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.5} style={{ fontSize: 22, color: c.onDangerSoft, fontVariant: ['tabular-nums'], textAlign: 'left', writingDirection: 'ltr' }}>-{clock(over)}</Text>
        <View style={[styles.row, { marginTop: 6, marginBottom: 0 }]}>
          <TouchableOpacity style={[styles.darkBtn, styles.flex1, { backgroundColor: c.danger }]} onPress={onStop}>
            <Text style={[styles.whiteBtnText, { color: '#FFFFFF', textAlign: 'center' }]}>⏹ עצור</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.grayBtn} onPress={onAdd}>
            <Text style={styles.grayBtnText}>+1 דק'</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.grayBtn} onPress={onAgain}>
            <Text style={styles.grayBtnText}>🔁 שוב</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  const frac = t.segSec > 0 ? left / t.segSec : 0;
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        borderWidth: 1,
        borderColor: c.cardEdge,
        borderRadius: 14,
        padding: 10,
        marginBottom: 8,
        opacity: paused ? 0.75 : 1,
      }}
    >
      <TouchableOpacity onPress={onTapTime} accessibilityLabel="שנה את הזמן" hitSlop={4}>
        <Dial size={58} frac={frac} color={c.accent} track={c.border} />
      </TouchableOpacity>
      <TouchableOpacity style={{ flex: 1, marginStart: 10 }} onPress={onTapTime} activeOpacity={0.6}>
        <Text style={styles.itemTitle} numberOfLines={1}>
          {defTitle(t.def)}
        </Text>
        {/* 1.63.1: always one line – with a big phone font the time wrapped ("03:0" / "5"); it shrinks instead */}
        <Text
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.5}
          style={{ fontSize: 28, fontWeight: '300', color: c.text, fontVariant: ['tabular-nums'], textAlign: 'left', writingDirection: 'ltr' }}
        >
          {clock(left)}
        </Text>
        {sub.length ? (
          <Text style={styles.itemSub} numberOfLines={1}>
            {sub.join(' · ')}
          </Text>
        ) : null}
      </TouchableOpacity>
      {btn('+1', onAdd)}
      {btn(paused ? '▶' : '⏸', paused ? onResume : onPause)}
      {btn('⏹', onStop)}
    </View>
  );
}

// ---------------------------------------------------------------- 🕒 another time / until a time / sleep

function PickPopup({
  visible,
  onClose,
  onStart,
  onSave,
}: {
  visible: boolean;
  onClose: () => void;
  onStart: (sec: number, name: string, sleep: boolean) => void;
  onSave: (def: TimerDef) => void;
}) {
  const styles = useAppStyles();
  const c = useTheme();
  const [mode, setMode] = useState<'dur' | 'until'>('dur');
  const [dur, setDur] = useState(0); // starts at 0 – no "last time"
  const nowD = new Date(Date.now() + 30 * 60_000);
  const [until, setUntil] = useState(nowD.getHours() * 3600 + Math.ceil(nowD.getMinutes() / 5) * 5 * 60);
  const [name, setName] = useState('');
  const [sleep, setSleep] = useState(false);
  useEffect(() => {
    if (!visible) return;
    setMode('dur');
    setDur(0);
    setName('');
    setSleep(false);
  }, [visible]);

  const sec = mode === 'dur' ? dur : secUntil(Math.floor(until / 3600) % 24, Math.floor((until % 3600) / 60));
  const untilText = `${String(Math.floor(until / 3600) % 24).padStart(2, '0')}:${String(Math.floor((until % 3600) / 60)).padStart(2, '0')}`;
  const finalName = () => withEmoji(name.trim()) || (mode === 'until' ? `עד ${untilText}` : '');
  const go = () => {
    if (sec <= 0) return Alert.alert('⏱️ טיימר', 'בחר זמן.');
    onStart(sec, finalName(), sleep);
  };

  return (
    <PopupShell
      visible={visible}
      title="🕒 טיימר"
      yellow={false}
      onClose={onClose}
      footer={
        <View style={styles.row}>
          <TouchableOpacity style={[styles.darkBtn, styles.flex1]} onPress={go}>
            <Text style={[styles.whiteBtnText, styles.centerText]}>▶ התחל</Text>
          </TouchableOpacity>
          {mode === 'dur' ? (
            <TouchableOpacity
              style={[styles.grayBtn, styles.flex1]}
              onPress={() => {
                if (dur <= 0) return Alert.alert('⏱️ טיימר', 'בחר זמן.');
                onSave({ id: newTid(), name: withEmoji(name.trim()), segs: [{ name: '', sec: dur }], loops: 0, sleep });
              }}
            >
              <Text style={[styles.grayBtnText, styles.centerText]}>⭐ שמור</Text>
            </TouchableOpacity>
          ) : null}
          <TouchableOpacity style={[styles.grayBtn, styles.flex1]} onPress={onClose}>
            <Text style={[styles.grayBtnText, styles.centerText]}>ביטול</Text>
          </TouchableOpacity>
        </View>
      }
    >
      <View style={styles.row}>
        {(
          [
            ['dur', '⏳ משך'],
            ['until', '🕔 עד שעה'],
          ] as const
        ).map(([m, label]) => (
          <TouchableOpacity key={m} style={[styles.segment, mode === m && styles.segmentOn]} onPress={() => setMode(m)}>
            <Text style={[styles.segmentText, mode === m && styles.segmentTextOn]}>{label}</Text>
          </TouchableOpacity>
        ))}
      </View>
      {mode === 'dur' ? (
        <DurationWheels value={dur} onChange={setDur} />
      ) : (
        <>
          <DurationWheels value={until} onChange={setUntil} seconds={false} labels={['שעה', 'דקה', '']} />
          <Text style={[styles.hintText, { textAlign: 'center' }]}>
            עד {untilText} · {shortDur(sec)} מעכשיו
          </Text>
        </>
      )}
      <Text style={styles.label}>שם (לא חובה)</Text>
      <TextInput
        style={styles.input}
        value={name}
        onChangeText={setName}
        placeholder='למשל: ביצה רכה'
        placeholderTextColor={c.muted}
      />
      <View style={[styles.switchRowPlain, { marginTop: 12 }]}>
        <View style={styles.flex1}>
          <Text style={styles.itemTitle}>😴 טיימר שינה</Text>
          <Text style={styles.itemSub}>בסוף הזמן עוצר מוזיקה / יוטיוב / פודקאסט, בלי צלצול</Text>
        </View>
        <Switch trackColor={{ false: c.switchOff, true: c.accent }} thumbColor="#FFFFFF" value={sleep} onValueChange={setSleep} />
      </View>
    </PopupShell>
  );
}

// ---------------------------------------------------------------- ⭐ my timer: name, stages, repeat

function EditPopup({
  def,
  isNew,
  onClose,
  onSave,
  onDelete,
}: {
  def: TimerDef;
  isNew: boolean;
  onClose: () => void;
  onSave: (d: TimerDef, run: boolean) => void;
  onDelete: (d: TimerDef) => void;
}) {
  const styles = useAppStyles();
  const c = useTheme();
  const [name, setName] = useState(def.name);
  const [segs, setSegs] = useState<Seg[]>(def.segs.length ? def.segs : [{ name: '', sec: 300 }]);
  const [loops, setLoops] = useState(def.loops);
  const [sleep, setSleep] = useState(!!def.sleep);
  const [open, setOpen] = useState(0); // which stage's wheels are open (-1 = none)
  const repeatMode = loops === 0 ? 'once' : loops < 0 ? 'forever' : 'times';

  const build = (): TimerDef | null => {
    const ok = segs.filter((s) => s.sec > 0);
    if (!ok.length) {
      Alert.alert('⏱️ טיימר', 'צריך לפחות שלב אחד עם זמן.');
      return null;
    }
    return { id: def.id, name: withEmoji(name.trim()), segs: ok.map((s) => ({ name: s.name.trim(), sec: s.sec })), loops, sleep };
  };

  return (
    <PopupShell
      visible
      title={isNew ? '⭐ טיימר חדש' : '⭐ עריכת טיימר'}
      yellow={false}
      onClose={onClose}
      footer={
        <View style={styles.row}>
          <TouchableOpacity
            style={[styles.darkBtn, styles.flex1]}
            onPress={() => {
              const d = build();
              if (d) onSave(d, false);
            }}
          >
            <Text style={[styles.whiteBtnText, styles.centerText]}>✓ שמור</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.grayBtn, styles.flex1]}
            onPress={() => {
              const d = build();
              if (d) onSave(d, true);
            }}
          >
            <Text style={[styles.grayBtnText, styles.centerText]}>▶ שמור והתחל</Text>
          </TouchableOpacity>
          {!isNew ? (
            <TouchableOpacity style={styles.grayBtn} onPress={() => onDelete(def)}>
              <Text style={[styles.grayBtnText, { color: c.danger }]}>🗑</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      }
    >
      <Text style={styles.label}>שם</Text>
      <TextInput style={styles.input} value={name} onChangeText={setName} placeholder="למשל: אורז, קום מהכיסא" placeholderTextColor={c.muted} />

      <Text style={[styles.label, { marginTop: 12 }]}>{segs.length > 1 ? `🍳 שלבים (${shortDur(segs.reduce((a, s) => a + s.sec, 0))} בסך הכול)` : '⏳ זמן'}</Text>
      {segs.map((s, i) => (
        <View key={i} style={{ borderWidth: 1, borderColor: c.cardEdge, borderRadius: 12, padding: 8, marginBottom: 8 }}>
          <View style={[styles.row, { marginBottom: 0 }]}>
            {segs.length > 1 ? (
              <TextInput
                style={[styles.input, styles.flex1, { marginBottom: 0 }]}
                value={s.name}
                onChangeText={(v) => setSegs(segs.map((x, j) => (j === i ? { ...x, name: v } : x)))}
                placeholder={`שלב ${i + 1}, למשל: לבשל`}
                placeholderTextColor={c.muted}
              />
            ) : (
              <View style={styles.flex1} />
            )}
            <TouchableOpacity style={styles.grayBtn} onPress={() => setOpen(open === i ? -1 : i)}>
              <Text style={styles.grayBtnText}>🕒 {s.sec > 0 ? shortDur(s.sec) : 'זמן'}</Text>
            </TouchableOpacity>
            {segs.length > 1 ? (
              <TouchableOpacity
                style={styles.iconBtn}
                onPress={() => {
                  setSegs(segs.filter((_, j) => j !== i));
                  setOpen(-1);
                }}
              >
                <Text style={{ color: c.danger, fontSize: 18 }}>✕</Text>
              </TouchableOpacity>
            ) : null}
          </View>
          {open === i ? <DurationWheels value={s.sec} onChange={(v) => setSegs(segs.map((x, j) => (j === i ? { ...x, sec: v } : x)))} /> : null}
        </View>
      ))}
      <TouchableOpacity
        style={[styles.grayBtn, { alignItems: 'center' }]}
        onPress={() => {
          setSegs([...segs, { name: '', sec: 300 }]);
          setOpen(segs.length);
        }}
      >
        <Text style={styles.grayBtnText}>➕ הוסף שלב (למשל: לבשל ← לנוח)</Text>
      </TouchableOpacity>
      {segs.length > 1 ? <Text style={styles.hintText}>בכל מעבר שלב יש צפצוף והקראה של השלב הבא.</Text> : null}

      <Text style={[styles.label, { marginTop: 12 }]}>🔁 חזרה</Text>
      <View style={styles.row}>
        {(
          [
            ['once', 'פעם אחת', 0],
            ['times', 'כמה פעמים', 3],
            ['forever', 'עד שעוצרים', -1],
          ] as const
        ).map(([m, label, v]) => (
          <TouchableOpacity key={m} style={[styles.segment, repeatMode === m && styles.segmentOn]} onPress={() => setLoops(m === 'times' && loops > 0 ? loops : v)}>
            <Text style={[styles.segmentText, repeatMode === m && styles.segmentTextOn, { fontSize: 13 }]}>{label}</Text>
          </TouchableOpacity>
        ))}
      </View>
      {repeatMode === 'times' ? (
        <View style={[styles.row, { justifyContent: 'center' }]}>
          <TouchableOpacity style={styles.grayBtn} onPress={() => setLoops(Math.max(1, loops - 1))}>
            <Text style={styles.grayBtnText}>−</Text>
          </TouchableOpacity>
          <Text style={[styles.itemTitle, { minWidth: 90, textAlign: 'center' }]}>{loops + 1} פעמים</Text>
          <TouchableOpacity style={styles.grayBtn} onPress={() => setLoops(Math.min(98, loops + 1))}>
            <Text style={styles.grayBtnText}>+</Text>
          </TouchableOpacity>
        </View>
      ) : null}
      {repeatMode !== 'once' ? (
        <Text style={styles.hintText}>
          בסוף כל סיבוב: צפצוף קצר + השם בקול, והטיימר מתחיל שוב לבד. {repeatMode === 'forever' ? 'עוצרים ב-⏹ כאן או "עצור את החזרה" בהתראה.' : 'בסוף הסיבוב האחרון – צלצול רגיל.'}
        </Text>
      ) : null}

      <View style={[styles.switchRowPlain, { marginTop: 12 }]}>
        <View style={styles.flex1}>
          <Text style={styles.itemTitle}>😴 טיימר שינה</Text>
          <Text style={styles.itemSub}>בסוף עוצר מוזיקה / סרטון, בלי צלצול</Text>
        </View>
        <Switch trackColor={{ false: c.switchOff, true: c.accent }} thumbColor="#FFFFFF" value={sleep} onValueChange={setSleep} />
      </View>
    </PopupShell>
  );
}

// ---------------------------------------------------------------- ⚙️ settings (1–8 + flip + shortcut)

function SettingsPopup({
  visible,
  value,
  favorites,
  onClose,
  onChange,
  onTest,
}: {
  visible: boolean;
  value: TimerSettings;
  favorites: TimerDef[];
  onClose: () => void;
  onChange: (s: TimerSettings) => void;
  onTest: () => void;
}) {
  const styles = useAppStyles();
  const c = useTheme();
  const s = value;
  const set = (p: Partial<TimerSettings>) => onChange({ ...s, ...p });
  const [addOpen, setAddOpen] = useState(false);
  const [addSec, setAddSec] = useState(120);

  const seg = <T extends string | number>(cur: T, items: readonly (readonly [T, string])[], onPick: (v: T) => void) => (
    <View style={[styles.row, { flexWrap: 'wrap' }]}>
      {items.map(([v, label]) => (
        <TouchableOpacity key={String(v)} style={[styles.segment, { minWidth: 70 }, cur === v && styles.segmentOn]} onPress={() => onPick(v)}>
          <Text style={[styles.segmentText, cur === v && styles.segmentTextOn, { fontSize: 13, textAlign: 'center' }]}>{label}</Text>
        </TouchableOpacity>
      ))}
    </View>
  );
  const sw = (title: string, sub: string, v: boolean, onV: (b: boolean) => void) => (
    <View style={[styles.switchRowPlain, { marginBottom: 10 }]}>
      <View style={styles.flex1}>
        <Text style={styles.itemTitle}>{title}</Text>
        <Text style={styles.itemSub}>{sub}</Text>
      </View>
      <Switch trackColor={{ false: c.switchOff, true: c.accent }} thumbColor="#FFFFFF" value={v} onValueChange={onV} />
    </View>
  );

  const soundLabel = s.sound === '' ? '⏰ צליל השעון המעורר של הטלפון' : s.sound === 'beep' ? '🔔 צפצוף טיימר' : `🎵 ${s.soundName || 'צליל שבחרתי'}`;
  const shortcutItems: [string, string][] = [
    ['off', 'בלי'],
    ...s.quick.map((q) => [`q:${q}`, shortDur(q)] as [string, string]),
    ...favorites.map((f) => [`f:${f.id}`, defTitle(f)] as [string, string]),
  ];

  return (
    <PopupShell visible={visible} title="⚙️ הגדרות טיימר" yellow={false} onClose={onClose}>
      <Text style={styles.label}>1 · 🔔 צליל</Text>
      <Text style={[styles.itemTitle, { marginBottom: 6 }]}>{soundLabel}</Text>
      <View style={[styles.row, { flexWrap: 'wrap' }]}>
        <TouchableOpacity style={styles.grayBtn} onPress={() => set({ sound: '', soundName: '' })}>
          <Text style={styles.grayBtnText}>⏰ שעון מעורר</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.grayBtn} onPress={() => set({ sound: 'beep', soundName: '' })}>
          <Text style={styles.grayBtnText}>🔔 צפצוף</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.grayBtn}
          onPress={async () => {
            const picked = await GeoAlarm.pickSound(s.sound && s.sound !== 'beep' ? s.sound : null, 'צליל לטיימר');
            if (picked) set({ sound: picked.uri, soundName: picked.title });
          }}
        >
          <Text style={styles.grayBtnText}>🎵 מהטלפון…</Text>
        </TouchableOpacity>
      </View>

      <Text style={styles.label}>2 · 🔊 עוצמה</Text>
      {seg(s.volume, [['low', 'חלשה'], ['mid', 'בינונית'], ['full', 'מלאה']] as const, (v) => set({ volume: v }))}

      <Text style={styles.label}>3 · ⏳ כמה זמן לצלצל</Text>
      {seg(s.ringMin, [[1, 'דקה'], [3, '3 דק\''], [5, '5 דק\''], [0, 'עד שעוצרים']] as const, (v) => set({ ringMin: v }))}
      {s.ringMin === 0 ? <Text style={styles.hintText}>עד שעוצרים – לכל היותר חצי שעה.</Text> : null}

      <Text style={styles.label}>5 · 🖥 איך נגמר</Text>
      {seg(s.style, [['full', 'מסך מלא שמעיר'], ['short', 'צפצוף קצר + התראה']] as const, (v) => set({ style: v }))}

      <Text style={styles.label}>7 · ⚠️ אזהרה דקה לפני הסוף</Text>
      {seg(s.warn, [['off', 'בלי'], ['beep', 'צפצוף'], ['voice', '"עוד דקה" בקול']] as const, (v) => set({ warn: v }))}
      <Text style={styles.hintText}>רק לטיימר של יותר מ-2 דקות.</Text>

      <View style={{ height: 8 }} />
      {sw('4 · 📳 רטט', 'רטט יחד עם הצלצול', s.vibrate, (v) => set({ vibrate: v }))}
      {sw('6 · 🗣 הקראה בסוף', 'הטלפון אומר בקול: "ביצה רכה. הזמן נגמר"', s.speak, (v) => set({ speak: v }))}
      {sw('15 · 📳 השתקה בתנועה', 'הפיכת הטלפון על הפנים או ניעור עוצרים את הצלצול', s.flip, (v) => set({ flip: v }))}

      <Text style={styles.label}>8 · ⚡ הכפתורים המהירים</Text>
      <View style={styles.chipsWrapRow}>
        {s.quick.map((q) => (
          <TouchableOpacity
            key={q}
            style={[styles.chip, styles.chipSpaced, { flexDirection: 'row', alignItems: 'center' }]}
            onPress={() => {
              if (s.quick.length <= 1) return;
              set({ quick: s.quick.filter((x) => x !== q), shortcut: s.shortcut === `q:${q}` ? 'q:300' : s.shortcut });
            }}
          >
            <Text style={styles.chipText}>{shortDur(q)}</Text>
            <Text style={styles.removeX}>✕</Text>
          </TouchableOpacity>
        ))}
        {s.quick.length < 10 ? (
          <TouchableOpacity style={[styles.chip, styles.chipSpaced]} onPress={() => setAddOpen((v) => !v)}>
            <Text style={styles.chipText}>➕ הוסף</Text>
          </TouchableOpacity>
        ) : null}
      </View>
      {addOpen ? (
        <View>
          <DurationWheels value={addSec} onChange={setAddSec} />
          <TouchableOpacity
            style={[styles.darkBtn, { alignItems: 'center' }]}
            onPress={() => {
              if (addSec > 0 && !s.quick.includes(addSec)) set({ quick: [...s.quick, addSec].sort((a, b) => a - b) });
              setAddOpen(false);
            }}
          >
            <Text style={styles.whiteBtnText}>➕ הוסף {addSec > 0 ? shortDur(addSec) : ''}</Text>
          </TouchableOpacity>
        </View>
      ) : null}
      <Text style={styles.hintText}>לחיצה על כפתור מסירה אותו.</Text>

      <Text style={styles.label}>14 · 📱 קיצור באייקון של האפליקציה</Text>
      <View style={styles.chipsWrapRow}>
        {shortcutItems.map(([id, label]) => (
          <TouchableOpacity key={id} style={[styles.chip, styles.chipSpaced, s.shortcut === id && styles.chipActive]} onPress={() => set({ shortcut: id })}>
            <Text style={[styles.chipText, s.shortcut === id && styles.chipTextActive]}>{label}</Text>
          </TouchableOpacity>
        ))}
      </View>
      <Text style={styles.hintText}>לחיצה ארוכה על האייקון של האפליקציה ← הטיימר מתחיל מיד.</Text>

      <TouchableOpacity style={[styles.grayBtn, { alignItems: 'center', marginTop: 12 }]} onPress={onTest}>
        <Text style={[styles.grayBtnText, { fontSize: 15 }]}>🔔 בדיקה: טיימר של 5 שניות</Text>
      </TouchableOpacity>
    </PopupShell>
  );
}
