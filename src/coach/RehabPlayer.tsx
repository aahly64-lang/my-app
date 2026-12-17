// 🩹 Guided rehab session (1.50.0): the exercises of a stage (or one exercise), set by set, with a clock and a voice.
// Never runs ahead of the user unless asked: by default every set waits for ▶️ (Avi's posing lesson, 1.49.1);
// with "עובר לבד" the next set starts by itself after the rest. ⏸ ⏮ ⏭ ⏹ at any moment; stop can save what was done.

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Linking, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { PaneModal as Modal } from '../perf';
import { GeoAlarm } from '../../modules/geo-alarm';
import { newId } from '../storage';
import { useTheme, withFonts } from '../theme';
import { countWord, secWord } from './feedback';
import { RELAX_SEC, REP_SEC, RehabExInfo, RehabItem, rehabEx, rehabYoutube, restOf } from './rehab';
import { RehabLog } from './rehabStore';
import { CoachPrefs } from './store';

interface Seg {
  it: RehabItem;
  info: RehabExInfo;
  item: number; // place in the list
  items: number;
  set: number;
  side: 'ימין' | 'שמאל' | null;
  first: boolean; // first set of this exercise
}
type Phase = 'ready' | 'work' | 'rest' | 'end';

const SIDE_REST = 5;

function buildSegs(items: RehabItem[]): Seg[] {
  const out: Seg[] = [];
  items.forEach((it, i) => {
    const info = rehabEx(it.ex);
    if (!info) return;
    for (let s = 1; s <= it.sets; s++)
      for (const side of it.each ? (['ימין', 'שמאל'] as const) : [null])
        out.push({ it, info, item: i, items: items.length, set: s, side, first: s === 1 && side !== 'שמאל' });
  });
  return out;
}

/** one work set in ms; Infinity = until ✓ (reps without counting) */
function workMs(it: RehabItem, count: boolean): number {
  if (it.sec) return it.sec * 1000;
  if (!count) return Infinity;
  const reps = it.reps ?? 10;
  return (it.hold ? reps * (it.hold + RELAX_SEC) : reps * (it.tempo ?? REP_SEC)) * 1000;
}

export default function RehabPlayer({
  title,
  items,
  auto,
  count,
  prefs,
  injury,
  stage,
  single,
  onPrefs,
  onSettings,
  onClose,
  onDone,
}: {
  title: string;
  items: RehabItem[];
  auto: boolean;
  count: boolean;
  prefs: CoachPrefs;
  injury: string;
  stage: number;
  single?: string;
  onPrefs: (p: Partial<CoachPrefs>) => void;
  onSettings: (p: { auto?: boolean; count?: boolean }) => void;
  onClose: () => void;
  onDone: (log: RehabLog) => void;
}) {
  const c = useTheme();
  const segs = useMemo(() => buildSegs(items), [items]);
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const autoRef = useRef(auto);
  autoRef.current = auto;
  const countRef = useRef(count);
  countRef.current = count;
  const speak = (t: string) => {
    const p = prefsRef.current;
    if (p.voice === 'off') return;
    GeoAlarm.coachSpeak(t, p.volume / 100, p.rate, p.pitch, p.voiceName);
  };

  // the clock lives in a ref; the screen re-renders a few times a second
  const ck = useRef({ k: 0, phase: 'ready' as Phase, elapsed: 0, dur: Infinity, paused: false, said: -1, last: Date.now() });
  const doneSets = useRef(new Set<number>());
  const [, setTick] = useState(0);
  const [pain, setPain] = useState<number | null>(null);
  const [showHow, setShowHow] = useState(true);
  const rerender = () => setTick((x) => x + 1);

  const readyDur = (k: number) => (autoRef.current ? (segs[k]?.first ? 8000 : 4000) : Infinity);

  const announce = (k: number) => {
    const g = segs[k];
    if (!g) return;
    const parts = [g.first ? g.info.he : ''];
    if (g.it.sets > 1) parts.push(`סט ${countWord(g.set)}`);
    if (g.side) parts.push(`צד ${g.side}`);
    if (!autoRef.current) parts.push('לחץ התחל כשאתה מוכן');
    speak(parts.filter(Boolean).join('. '));
  };

  const goReady = (k: number) => {
    const s = ck.current;
    s.k = Math.max(0, Math.min(segs.length - 1, k));
    s.phase = 'ready';
    s.elapsed = 0;
    s.dur = readyDur(s.k);
    s.said = -1;
    setShowHow(segs[s.k]?.first ?? false);
    announce(s.k);
    rerender();
  };
  const goWork = () => {
    const s = ck.current;
    const g = segs[s.k];
    s.phase = 'work';
    s.elapsed = 0;
    s.dur = workMs(g.it, countRef.current);
    s.said = -1;
    s.paused = false;
    setShowHow(false);
    speak(g.it.sec || g.it.hold ? 'החזק' : countRef.current ? 'מתחילים' : `${countWord(g.it.reps ?? 10)} חזרות בקצב שלך`);
    rerender();
  };
  const finish = () => {
    const s = ck.current;
    s.phase = 'end';
    s.paused = false;
    GeoAlarm.keepScreenOn(false);
    speak(doneSets.current.size >= segs.length ? 'סיימת את כל התרגילים. כל הכבוד' : 'סיימנו להיום');
    rerender();
  };
  const endWork = () => {
    const s = ck.current;
    doneSets.current.add(s.k);
    if (s.k >= segs.length - 1) return finish();
    const g = segs[s.k];
    const nextSameSet = segs[s.k + 1] && segs[s.k + 1].item === g.item && segs[s.k + 1].set === g.set;
    const rest = nextSameSet ? SIDE_REST : restOf(g.it);
    s.phase = 'rest';
    s.elapsed = 0;
    s.dur = rest * 1000;
    s.said = -1;
    const nx = segs[s.k + 1];
    speak(nextSameSet ? `יפה. עכשיו צד ${nx.side}` : nx.item !== g.item ? `יפה. מנוחה, ואחר כך ${nx.info.he}` : `יפה. מנוחה ${secWord(rest)}`);
    rerender();
  };

  // voice cues inside a set
  const cue = (prevMs: number, nowMs: number) => {
    const s = ck.current;
    const g = segs[s.k];
    const it = g.it;
    const crossed = (t: number) => prevMs < t && nowMs >= t;
    if (it.sec) {
      const total = it.sec * 1000;
      if (it.sec >= 20 && crossed(total - 10000)) speak('עוד עשר שניות');
      for (const n of [3, 2, 1]) if (crossed(total - n * 1000)) speak(countWord(n));
      return;
    }
    if (!countRef.current) return;
    const reps = it.reps ?? 10;
    if (it.hold) {
      const cyc = (it.hold + RELAX_SEC) * 1000;
      for (let n = 1; n <= reps; n++) {
        if (crossed((n - 1) * cyc + it.hold * 1000)) speak(`${countWord(n)}. שחרר`);
        if (n > 1 && crossed((n - 1) * cyc)) speak('החזק');
      }
      return;
    }
    const T = (it.tempo ?? REP_SEC) * 1000;
    for (let n = 1; n <= reps; n++) if (crossed(n * T)) speak(countWord(n));
    if (it.tempo && it.tempo >= 5 && crossed(1000)) speak('לאט');
  };

  useEffect(() => {
    GeoAlarm.keepScreenOn(true);
    goReady(0);
    const id = setInterval(() => {
      const s = ck.current;
      const now = Date.now();
      const dt = now - s.last;
      s.last = now;
      if (s.paused || s.phase === 'end') return;
      const prev = s.elapsed;
      s.elapsed += dt;
      if (s.phase === 'work') cue(prev, s.elapsed);
      if (s.elapsed >= s.dur) {
        if (s.phase === 'ready') goWork();
        else if (s.phase === 'work') endWork();
        else if (s.phase === 'rest') goReady(s.k + 1);
        return;
      }
      // the last seconds of a rest
      if (s.phase === 'rest') {
        const left = Math.ceil((s.dur - s.elapsed) / 1000);
        if (left <= 3 && left !== s.said && autoRef.current) {
          s.said = left;
          speak(countWord(left));
        }
      }
      rerender();
    }, 200);
    return () => {
      clearInterval(id);
      GeoAlarm.keepScreenOn(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // a setting changed in the middle: the clock of the current step follows it
  useEffect(() => {
    const s = ck.current;
    if (s.phase === 'ready') {
      s.elapsed = 0;
      s.dur = readyDur(s.k);
    } else if (s.phase === 'work' && segs[s.k]) s.dur = workMs(segs[s.k].it, count);
    rerender();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auto, count]);

  const togglePause = () => {
    const s = ck.current;
    s.paused = !s.paused;
    speak(s.paused ? 'הפסקה' : 'ממשיכים');
    rerender();
  };
  const prev = () => {
    const s = ck.current;
    if (s.phase === 'work' || s.phase === 'ready') goReady(s.phase === 'ready' ? s.k - 1 : s.k);
    else goReady(s.k);
  };
  const next = () => {
    const s = ck.current;
    if (s.phase === 'ready') {
      if (s.k >= segs.length - 1) return finish();
      return goReady(s.k + 1);
    }
    if (s.phase === 'work') return endWork();
    if (s.phase === 'rest') return goReady(s.k + 1);
  };
  const log = (): RehabLog => ({
    id: newId(),
    at: Date.now(),
    injury,
    stage,
    done: doneSets.current.size,
    total: segs.length,
    pain,
    single,
  });
  const stop = () => {
    const s = ck.current;
    if (s.phase === 'end') return onClose();
    if (!doneSets.current.size) return onClose();
    const was = s.paused;
    s.paused = true;
    rerender();
    Alert.alert('⏹ לעצור?', `עשית ${doneSets.current.size} מתוך ${segs.length} סטים.`, [
      {
        text: 'המשך',
        style: 'cancel',
        onPress: () => {
          s.paused = was;
          rerender();
        },
      },
      { text: 'צא בלי לשמור', style: 'destructive', onPress: onClose },
      { text: '✓ סיים כאן', onPress: finish },
    ]);
  };

  const s = ck.current;
  const g = segs[Math.min(s.k, segs.length - 1)];
  if (!g) return null;
  const it = g.it;
  const left = Number.isFinite(s.dur) ? Math.max(0, Math.ceil((s.dur - s.elapsed) / 1000)) : null;
  let big = '';
  let sub = '';
  if (s.phase === 'ready') {
    big = left != null ? String(left) : '▶️';
    sub = left != null ? 'מתחילים בעוד…' : 'לחץ "התחל" כשאתה מוכן';
  } else if (s.phase === 'rest') {
    big = String(left ?? 0);
    sub = 'מנוחה';
  } else if (s.phase === 'work') {
    if (it.sec) {
      big = String(left ?? 0);
      sub = 'שניות – החזק';
    } else if (!count) {
      big = String(it.reps ?? 10);
      sub = 'חזרות בקצב שלך – ✓ כשסיימת';
    } else if (it.hold) {
      const cyc = (it.hold + RELAX_SEC) * 1000;
      const n = Math.min((it.reps ?? 10), Math.floor(s.elapsed / cyc) + 1);
      const inHold = s.elapsed % cyc < it.hold * 1000;
      big = `${n}/${it.reps ?? 10}`;
      sub = inHold ? `החזק · ${Math.ceil((it.hold * 1000 - (s.elapsed % cyc)) / 1000)}` : 'שחרר';
    } else {
      const T = (it.tempo ?? REP_SEC) * 1000;
      big = `${Math.min(it.reps ?? 10, Math.floor(s.elapsed / T) + 1)}/${it.reps ?? 10}`;
      sub = it.tempo && it.tempo >= 5 ? 'חזרה – לאט' : 'חזרה';
    }
  }
  const nextSeg = segs[s.k + 1];

  return (
    <Modal visible animationType="slide" statusBarTranslucent onRequestClose={stop}>
      <View style={[st.root, { backgroundColor: c.bg }]}>
        <View style={st.top}>
          <TouchableOpacity style={[st.chip, { backgroundColor: c.subtle2 }]} onPress={stop} hitSlop={10}>
            <Text style={[st.chipText, { color: c.text }]}>✕</Text>
          </TouchableOpacity>
          <Text style={[st.title, { color: c.text }]} numberOfLines={1}>
            {title}
          </Text>
          <TouchableOpacity style={[st.chip, { backgroundColor: c.subtle2 }]} onPress={() => onPrefs({ voice: prefs.voice === 'off' ? 'rep' : 'off' })} hitSlop={10}>
            <Text style={[st.chipText, { color: c.text }]}>{prefs.voice === 'off' ? '🔇' : '🔊'}</Text>
          </TouchableOpacity>
        </View>

        {s.phase === 'end' ? (
          <ScrollView contentContainerStyle={st.endBox}>
            <Text style={[st.endTitle, { color: c.text }]}>{doneSets.current.size >= segs.length ? '🎉 כל הכבוד!' : '👍 סיימנו להיום'}</Text>
            <Text style={[st.sub, { color: c.text2 }]}>
              עשית {doneSets.current.size} מתוך {segs.length} סטים
            </Text>
            <Text style={[st.q, { color: c.text }]}>איך הכאב עכשיו? (0 = אין כאב, 10 = הכי חזק)</Text>
            <View style={st.painRow}>
              {Array.from({ length: 11 }, (_, n) => (
                <TouchableOpacity
                  key={n}
                  style={[st.painBtn, { backgroundColor: pain === n ? c.accent : c.subtle2 }]}
                  onPress={() => setPain(n)}
                >
                  <Text style={[st.painText, { color: pain === n ? c.onAccent : c.text }]}>{n}</Text>
                </TouchableOpacity>
              ))}
            </View>
            {pain != null && pain >= 6 ? (
              <Text style={[st.warn, { backgroundColor: c.warnBg, color: c.warnText }]}>
                כאב של {pain} הוא הרבה. בפעם הבאה כדאי פחות חזרות, משקל קל יותר או לחזור לשלב הקודם. אם הכאב לא נרגע עד מחר – להתייעץ עם רופא או פיזיותרפיסט.
              </Text>
            ) : null}
            <TouchableOpacity style={[st.mainBtn, { backgroundColor: c.accent }]} onPress={() => onDone(log())}>
              <Text style={[st.mainText, { color: c.onAccent }]}>💾 שמור ביומן השיקום</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[st.mainBtn, { backgroundColor: c.subtle2 }]} onPress={onClose}>
              <Text style={[st.mainText, { color: c.text }]}>סגור בלי לשמור</Text>
            </TouchableOpacity>
          </ScrollView>
        ) : (
          <>
            <ScrollView contentContainerStyle={st.body}>
              <Text style={[st.progress, { color: c.muted }]}>
                תרגיל {g.item + 1} מתוך {g.items} · סט {g.set} מתוך {it.sets}
                {g.side ? ` · צד ${g.side}` : ''}
              </Text>
              <Text style={[st.name, { color: c.text }]}>{g.info.he}</Text>
              <Text style={[st.dose, { color: c.text2 }]}>
                {it.sec ? `${it.sec} שנ׳ החזקה` : `${it.reps ?? 10} חזרות${it.hold ? ` · החזקה ${it.hold} שנ׳` : ''}`}
                {it.note ? ` · ${it.note}` : ''}
              </Text>
              <View style={[st.circle, { borderColor: s.phase === 'work' ? c.accent : c.border }]}>
                <Text style={[st.big, { color: s.phase === 'work' ? c.accentText : c.text }]}>{big}</Text>
                <Text style={[st.sub, { color: c.text2 }]}>{s.paused ? '⏸ הפסקה' : sub}</Text>
              </View>
              {s.phase === 'rest' && nextSeg ? (
                <Text style={[st.nextText, { color: c.text2 }]}>
                  הבא: {nextSeg.info.he}
                  {nextSeg.side ? ` (${nextSeg.side})` : ''}
                </Text>
              ) : null}
              <TouchableOpacity onPress={() => setShowHow(!showHow)} style={[st.howHead, { backgroundColor: c.subtle }]}>
                <Text style={[st.howHeadText, { color: c.text }]}>{showHow ? '▴' : '▾'} איך עושים</Text>
              </TouchableOpacity>
              {showHow ? (
                <View style={[st.howBox, { backgroundColor: c.subtle }]}>
                  <Text style={[st.howText, { color: c.text }]}>{g.info.how}</Text>
                  {g.info.eq ? <Text style={[st.howText, { color: c.text2, marginTop: 6 }]}>🧰 {g.info.eq}</Text> : null}
                  <TouchableOpacity onPress={() => Linking.openURL(rehabYoutube(g.info.en)).catch(() => {})} style={{ marginTop: 8 }}>
                    <Text style={[st.howText, { color: c.link, fontWeight: '700' }]}>▶️ סרטון ביוטיוב</Text>
                  </TouchableOpacity>
                </View>
              ) : null}
              <View style={st.setRow}>
                <TouchableOpacity style={[st.setChip, { backgroundColor: auto ? c.accent : c.subtle2 }]} onPress={() => onSettings({ auto: !auto })}>
                  <Text style={[st.setText, { color: auto ? c.onAccent : c.text }]}>{auto ? '⏩ עובר לבד אחרי המנוחה' : '✋ מחכה ל"התחל" בכל סט'}</Text>
                </TouchableOpacity>
                <TouchableOpacity style={[st.setChip, { backgroundColor: count ? c.accent : c.subtle2 }]} onPress={() => onSettings({ count: !count })}>
                  <Text style={[st.setText, { color: count ? c.onAccent : c.text }]}>{count ? '🔢 סופר חזרות בקול' : '🔢 בלי ספירה (בקצב שלי)'}</Text>
                </TouchableOpacity>
              </View>
            </ScrollView>

            <View style={st.bar}>
              <TouchableOpacity style={[st.barBtn, { backgroundColor: c.subtle2 }]} onPress={togglePause}>
                <Text style={[st.barText, { color: c.text }]}>{s.paused ? '▶️' : '⏸'}</Text>
                <Text style={[st.barSmall, { color: c.text2 }]}>{s.paused ? 'המשך' : 'הפסקה'}</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[st.barBtn, { backgroundColor: c.subtle2 }, s.k === 0 && s.phase === 'ready' && st.dim]} onPress={prev}>
                <Text style={[st.barText, { color: c.text }]}>⏮</Text>
                <Text style={[st.barSmall, { color: c.text2 }]}>אחורה</Text>
              </TouchableOpacity>
              {s.phase === 'ready' ? (
                <TouchableOpacity style={[st.barBtn, st.barMain, { backgroundColor: c.accent }]} onPress={goWork}>
                  <Text style={[st.barText, { color: c.onAccent }]}>▶️ התחל</Text>
                </TouchableOpacity>
              ) : (
                <TouchableOpacity style={[st.barBtn, st.barMain, { backgroundColor: c.accent }]} onPress={next}>
                  <Text style={[st.barText, { color: c.onAccent }]}>{s.phase === 'work' ? '✓ סיימתי' : '⏭ דלג'}</Text>
                  {s.phase === 'rest' ? <Text style={[st.barSmall, { color: c.onAccent }]}>על המנוחה</Text> : null}
                </TouchableOpacity>
              )}
              {s.phase === 'ready' ? (
                <TouchableOpacity style={[st.barBtn, { backgroundColor: c.subtle2 }]} onPress={next}>
                  <Text style={[st.barText, { color: c.text }]}>⏭</Text>
                  <Text style={[st.barSmall, { color: c.text2 }]}>דלג</Text>
                </TouchableOpacity>
              ) : null}
              <TouchableOpacity style={[st.barBtn, { backgroundColor: c.subtle2 }]} onPress={stop}>
                <Text style={[st.barText, { color: c.text }]}>⏹</Text>
                <Text style={[st.barSmall, { color: c.text2 }]}>עצור</Text>
              </TouchableOpacity>
            </View>
          </>
        )}
      </View>
    </Modal>
  );
}

const st = StyleSheet.create(withFonts({
  root: { flex: 1 },
  top: { paddingTop: 44, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', gap: 8 },
  chip: { borderRadius: 14, paddingHorizontal: 12, paddingVertical: 8 },
  chipText: { fontSize: 15, fontWeight: '700' },
  title: { flex: 1, fontSize: 15, fontWeight: '700', textAlign: 'center' },
  body: { padding: 16, paddingBottom: 140, alignItems: 'stretch' },
  progress: { fontSize: 13, textAlign: 'center' },
  name: { fontSize: 24, fontWeight: '800', textAlign: 'center', marginTop: 4 },
  dose: { fontSize: 15, textAlign: 'center', marginTop: 4 },
  circle: { alignSelf: 'center', width: 200, height: 200, borderRadius: 100, borderWidth: 6, alignItems: 'center', justifyContent: 'center', marginTop: 16 },
  big: { fontSize: 56, fontWeight: '800' },
  sub: { fontSize: 14, textAlign: 'center', marginTop: 2, paddingHorizontal: 10 },
  nextText: { fontSize: 15, textAlign: 'center', marginTop: 10, fontWeight: '700' },
  howHead: { marginTop: 16, borderRadius: 12, paddingVertical: 9, paddingHorizontal: 12 },
  howHeadText: { fontSize: 14.5, fontWeight: '700' },
  howBox: { marginTop: 4, borderRadius: 12, padding: 12 },
  howText: { fontSize: 14.5, lineHeight: 22 },
  setRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 14, justifyContent: 'center' },
  setChip: { borderRadius: 14, paddingHorizontal: 12, paddingVertical: 7 },
  setText: { fontSize: 13, fontWeight: '700' },
  bar: { position: 'absolute', bottom: 36, start: 12, end: 12, flexDirection: 'row', gap: 8 },
  barBtn: { flex: 1, minHeight: 68, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  barMain: { flex: 1.6 },
  barText: { fontSize: 18, fontWeight: '800' },
  barSmall: { fontSize: 11, marginTop: 2 },
  dim: { opacity: 0.4 },
  endBox: { padding: 20, gap: 12, alignItems: 'stretch' },
  endTitle: { fontSize: 28, fontWeight: '800', textAlign: 'center', marginTop: 20 },
  q: { fontSize: 16, fontWeight: '700', marginTop: 10 },
  painRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  painBtn: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  painText: { fontSize: 16, fontWeight: '800' },
  warn: { borderRadius: 12, padding: 12, fontSize: 14, lineHeight: 21 },
  mainBtn: { borderRadius: 16, paddingVertical: 15, alignItems: 'center' },
  mainText: { fontSize: 16, fontWeight: '800' },
}));
