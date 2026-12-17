// 🩹 Rehab tab of the coach (1.50.0): pick an injury → its 3-stage program, every exercise with how-to + video,
// 🎯 camera for the ones the camera can follow, ▶️ a guided session (clock + voice) for the whole stage or one
// exercise, and a pain log after each session. All exercises of an area are listed at the bottom.

import React, { useEffect, useState } from 'react';
import { Linking, Text, TouchableOpacity, View } from 'react-native';
import { useAppStyles } from '../appStyles';
import { Palette, useTheme, useThemedStyles } from '../theme';
import { confirm } from '../ui';
import { AREAS, INJURIES, RehabItem, areaExercises, defaultItem, doseText, injuryOf, rehabEx, rehabYoutube, stageMinutes } from './rehab';
import RehabPlayer from './RehabPlayer';
import { DEFAULT_REHAB, RehabData, RehabLog, loadRehab, saveRehab } from './rehabStore';
import { CoachPrefs } from './store';

const whenText = (at: number) => {
  const d = new Date(at);
  return `${d.getDate()}/${d.getMonth() + 1} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};
const STAGE_NO = ['1', '2', '3'];

export default function RehabPane({
  prefs,
  onPrefs,
  onCamera,
  dataVersion,
}: {
  prefs: CoachPrefs;
  onPrefs: (p: Partial<CoachPrefs>) => void;
  onCamera: (exId: string) => void;
  dataVersion?: number;
}) {
  const c = useTheme();
  const styles = useAppStyles();
  const s = useThemedStyles(makeStyles);
  const [d, setD] = useState<RehabData>(DEFAULT_REHAB);
  const [info, setInfo] = useState<string | null>(null);
  const [play, setPlay] = useState<{ items: RehabItem[]; title: string; single?: string; at: number } | null>(null);
  const [openArea, setOpenArea] = useState<string | null>(null);
  const [aboutOpen, setAboutOpen] = useState(false);
  useEffect(() => {
    loadRehab().then(setD);
  }, [dataVersion]);

  const save = (p: Partial<RehabData>) =>
    setD((old) => {
      const next = { ...old, ...p };
      saveRehab(next);
      return next;
    });

  const inj = injuryOf(d.injury);
  const stage = inj ? Math.min(2, d.stage[inj.id] ?? 0) : 0;
  const st = inj?.stages[stage];
  const myLog = inj ? d.log.filter((x) => x.injury === inj.id).slice(0, 6) : [];

  const exRow = (it: RehabItem | null, id: string, i: number) => {
    const ex = rehabEx(id);
    if (!ex) return null;
    const key = `${it ? 'p' : 'a'}_${i}_${id}`;
    const open = info === key;
    return (
      <View key={key}>
        <TouchableOpacity style={[s.row, i > 0 && s.sep]} onPress={() => setInfo(open ? null : key)} activeOpacity={0.7}>
          <View style={styles.flex1}>
            <Text style={s.name}>{ex.he}</Text>
            <Text style={s.sub}>
              {it ? doseText(it) : ex.eq ?? ''}
              {it?.note ? ` · ${it.note}` : ''}
            </Text>
          </View>
          <Text style={ex.cam ? s.camPill : s.clockPill}>{ex.cam ? '📷 מצלמה' : '⏱ שעון וקול'}</Text>
          <Text style={s.arrow}>{open ? '▴' : 'ℹ️'}</Text>
        </TouchableOpacity>
        {open ? (
          <View style={s.howBox}>
            <Text style={s.howText}>{ex.how}</Text>
            {ex.eq ? <Text style={s.howEq}>🧰 {ex.eq}</Text> : null}
            <View style={[s.wrap, { marginTop: 8 }]}>
              <TouchableOpacity
                style={[styles.chip, styles.chipActive]}
                onPress={() =>
                  setPlay({ items: [it ?? defaultItem(id)], title: `🩹 ${ex.he}`, single: id, at: Date.now() })
                }
              >
                <Text style={[styles.chipText, styles.chipTextActive]}>▶️ רק התרגיל הזה</Text>
              </TouchableOpacity>
              {ex.cam ? (
                <TouchableOpacity style={styles.chip} onPress={() => onCamera(id)}>
                  <Text style={styles.chipText}>🎯 עם מצלמה</Text>
                </TouchableOpacity>
              ) : null}
              <TouchableOpacity style={styles.chip} onPress={() => Linking.openURL(rehabYoutube(ex.en)).catch(() => {})}>
                <Text style={styles.chipText}>▶️ סרטון ביוטיוב</Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : null}
      </View>
    );
  };

  const onDone = (log: RehabLog) => {
    setPlay(null);
    save({ log: [log, ...d.log] });
  };
  const deleteLog = (id: string) =>
    confirm('למחוק את הרישום?', '', 'מחק', () => save({ log: d.log.filter((x) => x.id !== id) }));

  return (
    <>
      <View style={[styles.card, { backgroundColor: c.warnBg }]}>
        <Text style={[s.safety, { color: c.warnText }]}>
          ⚠️ זה לא מחליף רופא או פיזיותרפיסט. כאב עד 3 מתוך 10 בזמן התרגיל מותר, אם הוא נרגע עד למחרת. כאב חד, נפיחות חדשה, נימול או חולשה – לעצור ולהתייעץ.
        </Text>
      </View>

      <View style={styles.card}>
        <Text style={styles.subTitle}>🩹 מה כואב?</Text>
        {AREAS.map((area) => (
          <View key={area} style={{ marginTop: 8 }}>
            <Text style={s.area}>{area}</Text>
            <View style={s.wrap}>
              {INJURIES.filter((x) => x.area === area).map((x) => {
                const on = x.id === d.injury;
                return (
                  <TouchableOpacity
                    key={x.id}
                    style={[styles.chip, on && styles.chipActive]}
                    onPress={() => {
                      setInfo(null);
                      setAboutOpen(false);
                      save({ injury: on ? null : x.id });
                    }}
                  >
                    <Text style={[styles.chipText, on && styles.chipTextActive]}>
                      {x.icon} {x.he}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>
        ))}
      </View>

      {inj && st ? (
        <View style={styles.card}>
          <Text style={styles.subTitle}>
            {inj.icon} {inj.he}
          </Text>
          <Text style={s.about}>{inj.about}</Text>
          <TouchableOpacity onPress={() => setAboutOpen(!aboutOpen)} style={{ marginTop: 6 }}>
            <Text style={s.link}>{aboutOpen ? '▴ פחות' : '▾ טיפים ומתי לפנות לרופא'}</Text>
          </TouchableOpacity>
          {aboutOpen ? (
            <View style={{ marginTop: 6, gap: 6 }}>
              <Text style={s.about}>💡 {inj.tips}</Text>
              <Text style={[s.about, s.doctor]}>🚩 מתי לפנות לרופא: {inj.doctor}</Text>
            </View>
          ) : null}

          <View style={[styles.row, { marginTop: 12, gap: 6 }]}>
            {inj.stages.map((x, k) => (
              <TouchableOpacity
                key={k}
                style={[styles.segment, styles.flex1, k === stage && styles.segmentOn]}
                onPress={() => {
                  setInfo(null);
                  save({ stage: { ...d.stage, [inj.id]: k } });
                }}
              >
                <Text style={[styles.segmentText, styles.centerText, k === stage && styles.segmentTextOn]} numberOfLines={2}>
                  שלב {STAGE_NO[k]}
                  {'\n'}
                  {x.name}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
          <Text style={s.when}>🕒 מתי: {st.when}</Text>

          <View style={{ marginTop: 6 }}>{st.items.map((it, i) => exRow(it, it.ex, i))}</View>

          <TouchableOpacity
            style={[s.mainBtn, { backgroundColor: c.accent }]}
            onPress={() => setPlay({ items: st.items, title: `🩹 ${inj.he} · שלב ${STAGE_NO[stage]}`, at: Date.now() })}
          >
            <Text style={[s.mainText, { color: c.onAccent }]}>
              ▶️ התחל את שלב {STAGE_NO[stage]} ({st.items.length} תרגילים, כ-{stageMinutes(st)} דק׳)
            </Text>
          </TouchableOpacity>
          <View style={[s.wrap, { marginTop: 10 }]}>
            <TouchableOpacity style={[styles.chip, !d.auto && styles.chipActive]} onPress={() => save({ auto: false })}>
              <Text style={[styles.chipText, !d.auto && styles.chipTextActive]}>✋ בקצב שלי</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.chip, d.auto && styles.chipActive]} onPress={() => save({ auto: true })}>
              <Text style={[styles.chipText, d.auto && styles.chipTextActive]}>⏩ עובר לבד</Text>
            </TouchableOpacity>
          </View>
          <Text style={[styles.hintText, { marginTop: 4 }]}>
            {d.auto
              ? 'אחרי המנוחה הסט הבא מתחיל לבד. אפשר תמיד ⏸ להשהות או ⏹ לעצור.'
              : 'כל סט מתחיל רק כשלוחצים ▶️ התחל. בכל שלב: ⏸ השהה, ⏮ אחורה, ⏭ דלג, ⏹ עצור.'}
          </Text>
          <Text style={[styles.hintText, { marginTop: 4 }]}>📷 = אפשר גם עם המצלמה (🎯 סופרת ומעירה). ⏱ = שעון וקול, המצלמה לא רואה מספיק פרטים בתרגיל הזה.</Text>
        </View>
      ) : (
        <View style={styles.card}>
          <Text style={styles.hintText}>בחר למעלה מה כואב, ותקבל תוכנית בשלושה שלבים: הרגעה, חיזוק וחזרה לפעילות.</Text>
        </View>
      )}

      {inj ? (
        <View style={styles.card}>
          <Text style={styles.subTitle}>📈 יומן השיקום – {inj.he}</Text>
          {myLog.length ? (
            myLog.map((x) => (
              <TouchableOpacity key={x.id} onLongPress={() => deleteLog(x.id)} style={s.logRow} activeOpacity={0.7}>
                <Text style={s.logText}>
                  {whenText(x.at)} · {x.single ? rehabEx(x.single)?.he ?? '' : `שלב ${STAGE_NO[x.stage] ?? ''}`} · {x.done}/{x.total} סטים
                </Text>
                <Text style={[s.pain, { color: x.pain == null ? c.muted : x.pain >= 6 ? c.danger : x.pain >= 4 ? c.warnText : c.success }]}>
                  {x.pain == null ? '–' : `כאב ${x.pain}`}
                </Text>
              </TouchableOpacity>
            ))
          ) : (
            <Text style={styles.hintText}>אחרי כל אימון שיקום תדרג את הכאב (0–10) והוא יישמר כאן – כך רואים אם יש שיפור.</Text>
          )}
          {myLog.length ? <Text style={[styles.hintText, { marginTop: 4 }]}>לחיצה ארוכה – מחיקה.</Text> : null}
        </View>
      ) : null}

      <View style={styles.card}>
        <Text style={styles.subTitle}>📚 כל תרגילי השיקום</Text>
        {AREAS.map((area) => {
          const ids = areaExercises(area);
          const open = openArea === area;
          return (
            <View key={area}>
              <TouchableOpacity style={s.groupHead} onPress={() => setOpenArea(open ? null : area)} activeOpacity={0.7}>
                <Text style={s.groupName}>{area}</Text>
                <Text style={s.groupCount}>{ids.length}</Text>
                <Text style={s.arrow}>{open ? '▴' : '▾'}</Text>
              </TouchableOpacity>
              {open ? ids.map((id, i) => exRow(null, id, i)) : null}
            </View>
          );
        })}
      </View>

      {play ? (
        <RehabPlayer
          key={play.at}
          title={play.title}
          items={play.items}
          auto={d.auto}
          count={d.count}
          prefs={prefs}
          injury={inj?.id ?? ''}
          stage={stage}
          single={play.single}
          onPrefs={onPrefs}
          onSettings={(p) => save(p)}
          onClose={() => setPlay(null)}
          onDone={onDone}
        />
      ) : null}
    </>
  );
}

const makeStyles = (c: Palette) => ({
  safety: { fontSize: 13.5, lineHeight: 20 },
  area: { fontSize: 13, color: c.muted, marginBottom: 4 },
  wrap: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: 6 },
  about: { fontSize: 14.5, lineHeight: 21, color: c.text, marginTop: 4 },
  doctor: { color: c.danger },
  link: { fontSize: 14, color: c.link, fontWeight: '700' as const },
  when: { fontSize: 13.5, color: c.text2, marginTop: 8 },
  row: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 8, paddingVertical: 10 },
  sep: { borderTopWidth: 1, borderTopColor: c.borderSoft },
  name: { fontSize: 15.5, fontWeight: '700' as const, color: c.text },
  sub: { fontSize: 12.5, color: c.muted, marginTop: 2 },
  camPill: { fontSize: 11, color: c.onAccentSoft, backgroundColor: c.accentSoft, borderRadius: 8, paddingHorizontal: 7, paddingVertical: 3, overflow: 'hidden' as const },
  clockPill: { fontSize: 11, color: c.muted, backgroundColor: c.subtle, borderRadius: 8, paddingHorizontal: 7, paddingVertical: 3, overflow: 'hidden' as const },
  arrow: { fontSize: 16, color: c.muted, width: 24, textAlign: 'center' as const },
  howBox: { backgroundColor: c.subtle, borderRadius: 14, padding: 12, marginBottom: 6 },
  howText: { fontSize: 14.5, lineHeight: 21, color: c.text },
  howEq: { fontSize: 13, color: c.text2, marginTop: 6 },
  mainBtn: { borderRadius: 14, paddingVertical: 14, paddingHorizontal: 10, alignItems: 'center' as const, marginTop: 12 },
  mainText: { fontSize: 16, fontWeight: '800' as const, textAlign: 'center' as const },
  logRow: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 8, paddingVertical: 7, borderBottomWidth: 1, borderBottomColor: c.borderSoft },
  logText: { flex: 1, fontSize: 14, color: c.text },
  pain: { fontSize: 14, fontWeight: '800' as const },
  groupHead: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 8, paddingVertical: 12, borderTopWidth: 1, borderTopColor: c.borderSoft },
  groupName: { flex: 1, fontSize: 16, fontWeight: '700' as const, color: c.text },
  groupCount: { fontSize: 13, color: c.muted, backgroundColor: c.subtle, borderRadius: 10, paddingHorizontal: 8, paddingVertical: 2, overflow: 'hidden' as const },
});
