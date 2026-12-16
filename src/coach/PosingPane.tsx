// 🏆 Posing tab of the coach (1.48.0): the stage routine (order of your own), practising one pose,
// "my best pose", your own poses and the last results.

import React, { useEffect, useMemo, useState } from 'react';
import { Switch, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { useAppStyles } from '../appStyles';
import { newId } from '../storage';
import { Palette, useTheme, useThemedStyles } from '../theme';
import { confirm } from '../ui';
import CoachVideo from './CoachVideo';
import { videoSaveAvailable } from './PoseCamera';
import PosingLive from './PosingLive';
import { MANDATORY, POSES, POSING_CANNOT, PoseDef, QUARTER_TURNS, customPoseDef } from './posing';
import { DEFAULT_POSING, PoseResult, PosingData, loadPosing, savePosing } from './posingStore';
import { CoachPrefs } from './store';

const pct = (r: PoseResult) => Math.round((r.goodMs / Math.max(1, r.ms)) * 100);

export default function PosingPane({
  prefs,
  onPrefs,
  cameraOk,
  dataVersion,
}: {
  prefs: CoachPrefs;
  onPrefs: (p: Partial<CoachPrefs>) => void;
  cameraOk: () => Promise<boolean>;
  dataVersion?: number;
}) {
  const c = useTheme();
  const styles = useAppStyles();
  const s = useThemedStyles(makeStyles);
  const [d, setD] = useState<PosingData>(DEFAULT_POSING);
  const [live, setLive] = useState<{ defs: PoseDef[]; routine: boolean; at: number } | null>(null);
  const [last, setLast] = useState<{ res: PoseResult[]; routine: boolean; vid: string | null } | null>(null);
  const [watch, setWatch] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [info, setInfo] = useState<string | null>(null);
  useEffect(() => {
    loadPosing().then(setD);
  }, [dataVersion]);

  const all: PoseDef[] = useMemo(() => [...POSES, ...d.custom.map((x) => customPoseDef(x.id, x.name))], [d.custom]);
  const byId = useMemo(() => new Map(all.map((p) => [p.id, p])), [all]);
  const routine = d.routine.map((id) => byId.get(id)).filter((x): x is PoseDef => !!x);

  const save = (p: Partial<PosingData>) => {
    setD((old) => {
      const next = { ...old, ...p };
      savePosing(next);
      return next;
    });
  };
  const start = async (defs: PoseDef[], isRoutine: boolean) => {
    if (!defs.length) return;
    if (!(await cameraOk())) return;
    setLast(null);
    setLive({ defs, routine: isRoutine, at: Date.now() });
  };
  const best = (id: string) => {
    const l = d.results.filter((r) => r.pose === id);
    return l.length ? Math.max(...l.map(pct)) : null;
  };
  const move = (k: number, dir: -1 | 1) => {
    const r = [...d.routine];
    const j = k + dir;
    if (j < 0 || j >= r.length) return;
    [r[k], r[j]] = [r[j], r[k]];
    save({ routine: r });
  };

  return (
    <>
      <View style={styles.card}>
        <Text style={styles.subTitle}>🏆 שגרת במה</Text>
        <Text style={styles.hintText}>
          הקול קורא לכל פוזה לפי הסדר, סופר 3-2-1 ואת שניות ההחזקה, ואומר מה לתקן. אחרי כל השגרה – כמה מהזמן היית בפוזה בלי הערות.
        </Text>
        <TouchableOpacity style={[s.mainBtn, { backgroundColor: c.accent }]} onPress={() => start(routine, true)} disabled={!routine.length}>
          <Text style={[s.mainText, { color: c.onAccent }]}>▶️ התחל שגרה ({routine.length} פוזות)</Text>
        </TouchableOpacity>
        <Text style={s.optLabel}>הסדר שלי</Text>
        {routine.map((p, k) => (
          <View key={`${p.id}_${k}`} style={s.rRow}>
            <Text style={s.rNum}>{k + 1}</Text>
            <Text style={[s.rName, styles.flex1]} numberOfLines={1}>
              {p.he}
            </Text>
            <TouchableOpacity onPress={() => move(k, -1)} hitSlop={6} style={s.rBtn}>
              <Text style={s.rBtnText}>▲</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => move(k, 1)} hitSlop={6} style={s.rBtn}>
              <Text style={s.rBtnText}>▼</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => save({ routine: d.routine.filter((_, x) => x !== k) })} hitSlop={6} style={s.rBtn}>
              <Text style={s.rBtnText}>✕</Text>
            </TouchableOpacity>
          </View>
        ))}
        <View style={[s.wrap, { marginTop: 8 }]}>
          <TouchableOpacity style={styles.chip} onPress={() => save({ routine: MANDATORY })}>
            <Text style={styles.chipText}>8 פוזות החובה</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.chip} onPress={() => save({ routine: [...QUARTER_TURNS, ...MANDATORY] })}>
            <Text style={styles.chipText}>רבעי סיבוב + 8 החובה</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.chip} onPress={() => save({ routine: QUARTER_TURNS })}>
            <Text style={styles.chipText}>רק רבעי סיבוב</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.chip, adding && styles.chipActive]} onPress={() => setAdding(!adding)}>
            <Text style={[styles.chipText, adding && styles.chipTextActive]}>➕ הוסף פוזה</Text>
          </TouchableOpacity>
        </View>
        {adding ? (
          <View style={[s.wrap, { marginTop: 8 }]}>
            {all.map((p) => (
              <TouchableOpacity key={p.id} style={styles.chip} onPress={() => save({ routine: [...d.routine, p.id] })}>
                <Text style={styles.chipText}>+ {p.he}</Text>
              </TouchableOpacity>
            ))}
          </View>
        ) : null}
        <View style={[styles.row, { marginTop: 10, alignItems: 'center' }]}>
          <Text style={[s.optText, styles.flex1]}>החזקה בכל פוזה</Text>
          <TouchableOpacity style={s.stepBtn} onPress={() => save({ holdSec: Math.max(3, d.holdSec - 1) })}>
            <Text style={s.stepText}>−</Text>
          </TouchableOpacity>
          <Text style={s.stepVal}>{d.holdSec} שנ'</Text>
          <TouchableOpacity style={s.stepBtn} onPress={() => save({ holdSec: Math.min(30, d.holdSec + 1) })}>
            <Text style={s.stepText}>+</Text>
          </TouchableOpacity>
        </View>
        <Text style={[s.optText, { marginTop: 10 }]}>מעבר לפוזה הבאה</Text>
        <View style={[s.wrap, { marginTop: 6 }]}>
          <TouchableOpacity style={[styles.chip, d.auto && styles.chipActive]} onPress={() => save({ auto: true })}>
            <Text style={[styles.chipText, d.auto && styles.chipTextActive]}>עובר לבד כשהחזקת</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.chip, !d.auto && styles.chipActive]} onPress={() => save({ auto: false })}>
            <Text style={[styles.chipText, !d.auto && styles.chipTextActive]}>בקצב שלי (⏭)</Text>
          </TouchableOpacity>
        </View>
        <Text style={[styles.hintText, { marginTop: 4 }]}>
          {d.auto
            ? 'השעון מתחיל רק כשהמצלמה רואה אותך בפוזה, וסופר רק את הזמן שבאמת החזקת. אחרי ההחזקה עובר לבד לפוזה הבאה.'
            : 'נשאר על כל פוזה כמה שתרצה. עוברים רק בלחיצה על ⏭.'}
          {' '}בכל שלב: ⏸ השהה, ⏮ חזרה, ⏹ עצור (ואפשר לשמור את מה שעשית).
        </Text>
        {videoSaveAvailable ? (
          <View style={[styles.row, { marginTop: 10, alignItems: 'center' }]}>
            <Text style={[s.optText, styles.flex1]}>🎥 שמור וידאו</Text>
            <Switch trackColor={{ false: c.switchOff, true: c.accent }} thumbColor="#FFFFFF" value={prefs.saveVideo} onValueChange={(v) => onPrefs({ saveVideo: v })} />
          </View>
        ) : null}
      </View>

      {last ? (
        <View style={styles.card}>
          <Text style={styles.subTitle}>{last.routine ? '📋 סיכום השגרה' : '📋 התוצאה'}</Text>
          {last.res.length ? (
            last.res.map((r) => (
              <Text key={r.id} style={s.resLine}>
                {r.name}: {pct(r)}% נכון · {Math.round(r.ms / 1000)} שנ' בפוזה
              </Text>
            ))
          ) : (
            <Text style={styles.hintText}>לא זוהתה פוזה – נסה להתרחק כך שכל הגוף בתמונה.</Text>
          )}
          {last.vid ? (
            <TouchableOpacity style={[styles.grayBtn, { marginTop: 8 }]} onPress={() => setWatch(last.vid)}>
              <Text style={[styles.grayBtnText, styles.centerText]}>🎥 צפה בסרטון (עם השלד)</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      ) : null}

      <View style={styles.card}>
        <Text style={styles.subTitle}>🎯 תרגול פוזה אחת</Text>
        <Text style={styles.hintText}>
          לחיצה על פוזה – פותח מצלמה. ⭐ "הפוזה הכי טובה שלי": כשהפוזה יצאה לך הכי טוב, שומרים אותה פעם אחת – מאז היא מצוירת שקופה על הגוף שלך ומשווים אליה.
        </Text>
        {all.map((p) => {
          const b = best(p.id);
          return (
            <View key={p.id}>
              <TouchableOpacity
                style={s.pRow}
                onPress={() => start([p], false)}
                onLongPress={
                  p.custom
                    ? () =>
                        confirm('🗑 מחיקה', `למחוק את "${p.he}"?`, 'מחק', () =>
                          save({ custom: d.custom.filter((x) => x.id !== p.id), routine: d.routine.filter((x) => x !== p.id) })
                        )
                    : undefined
                }
              >
                <View style={styles.flex1}>
                  <Text style={s.pName}>
                    {p.mandatory ? '🏅 ' : ''}
                    {p.he}
                    {d.refs[p.id] ? '  ⭐' : ''}
                  </Text>
                  <Text style={s.pSub}>
                    {p.view === 'back' ? 'גב למצלמה' : p.view === 'side' ? 'צד למצלמה' : 'פנים למצלמה'}
                    {b != null ? ` · שיא ${b}% נכון` : ''}
                  </Text>
                </View>
                <TouchableOpacity onPress={() => setInfo(info === p.id ? null : p.id)} hitSlop={8} style={s.infoBtn}>
                  <Text style={s.infoText}>ℹ️</Text>
                </TouchableOpacity>
              </TouchableOpacity>
              {info === p.id ? (
                <View style={s.howBox}>
                  <Text style={s.howText}>{p.how}</Text>
                  {d.refs[p.id] ? (
                    <TouchableOpacity
                      onPress={() =>
                        confirm('⭐', 'למחוק את "הפוזה הכי טובה שלי" של הפוזה הזאת?', 'מחק', () => {
                          const refs = { ...d.refs };
                          delete refs[p.id];
                          save({ refs });
                        })
                      }
                    >
                      <Text style={[s.howText, { color: c.danger, marginTop: 6 }]}>🗑 מחק את הפוזה השמורה</Text>
                    </TouchableOpacity>
                  ) : null}
                </View>
              ) : null}
            </View>
          );
        })}
        <View style={[styles.row, { marginTop: 10 }]}>
          <TextInput
            style={[styles.input, styles.flex1]}
            value={name}
            onChangeText={setName}
            placeholder="➕ הפוזה שלי – שם"
            placeholderTextColor={c.muted}
          />
          <TouchableOpacity
            style={[styles.grayBtn, { justifyContent: 'center' }]}
            onPress={() => {
              const n = name.trim();
              if (!n) return;
              save({ custom: [...d.custom, { id: `my_${newId()}`, name: n }] });
              setName('');
            }}
          >
            <Text style={styles.grayBtnText}>הוסף</Text>
          </TouchableOpacity>
        </View>
        <Text style={styles.hintText}>פוזה משלך נבדקת רק מול "הפוזה הכי טובה שלי" – שמור אותה בפעם הראשונה. לחיצה ארוכה – מחיקה.</Text>
      </View>

      <View style={styles.card}>
        <Text style={styles.subTitle}>📏 מה המצלמה בודקת</Text>
        <Text style={styles.hintText}>
          גובה וזווית הזרועות, סימטריה בין ימין לשמאל, מיקום הידיים, פתיחת הרגליים ונטיית הגוף – ובנוסף ההשוואה לפוזה השמורה שלך.
        </Text>
        <Text style={[styles.hintText, { marginTop: 4 }]}>לא בודקת: {POSING_CANNOT.join('. ')}.</Text>
        <Text style={[styles.hintText, { marginTop: 4 }]}>הטלפון בגובה החזה, 3 מטר ממך, כל הגוף בתמונה. 🔄 מחליף מצלמה.</Text>
      </View>

      {live ? (
        <PosingLive
          key={live.at}
          defs={live.defs}
          routine={live.routine}
          prefs={prefs}
          refs={d.refs}
          holdSec={d.holdSec}
          auto={d.auto}
          tapAt={live.at}
          onPrefs={onPrefs}
          onSaveRef={(id, ref) => save({ refs: { ...d.refs, [id]: ref } })}
          onClose={() => setLive(null)}
          onDone={(res, vid) => {
            const isRoutine = live.routine;
            setLive(null);
            setLast({ res, routine: isRoutine, vid });
            if (res.length) setD((old) => {
              const next = { ...old, results: [...res, ...old.results] };
              savePosing(next);
              return next;
            });
          }}
        />
      ) : null}
      {watch ? <CoachVideo id={watch} title="🏆 פוזינג" onClose={() => setWatch(null)} /> : null}
    </>
  );
}

const makeStyles = (c: Palette) => ({
  mainBtn: { borderRadius: 14, paddingVertical: 14, alignItems: 'center' as const, marginTop: 10 },
  mainText: { fontSize: 17, fontWeight: '800' as const },
  optLabel: { fontSize: 13, color: c.muted, marginTop: 12, marginBottom: 4 },
  optText: { fontSize: 14.5, color: c.text },
  wrap: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: 6 },
  rRow: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 6, paddingVertical: 5, borderBottomWidth: 1, borderBottomColor: c.borderSoft },
  rNum: { width: 22, fontSize: 14, fontWeight: '800' as const, color: c.accent, textAlign: 'center' as const },
  rName: { fontSize: 15, color: c.text },
  rBtn: { paddingHorizontal: 8, paddingVertical: 2 },
  rBtnText: { fontSize: 15, color: c.muted },
  stepBtn: { width: 34, height: 34, borderRadius: 17, backgroundColor: c.subtle2, alignItems: 'center' as const, justifyContent: 'center' as const },
  stepText: { fontSize: 18, fontWeight: '800' as const, color: c.text },
  stepVal: { minWidth: 56, textAlign: 'center' as const, fontSize: 15, fontWeight: '700' as const, color: c.text },
  resLine: { fontSize: 15, color: c.text, paddingVertical: 2 },
  pRow: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 8, paddingVertical: 9, borderBottomWidth: 1, borderBottomColor: c.borderSoft },
  pName: { fontSize: 15.5, fontWeight: '700' as const, color: c.text },
  pSub: { fontSize: 12.5, color: c.muted, marginTop: 1 },
  infoBtn: { paddingHorizontal: 6 },
  infoText: { fontSize: 18 },
  howBox: { backgroundColor: c.subtle2, borderRadius: 10, padding: 10, marginVertical: 6 },
  howText: { fontSize: 14, color: c.text, lineHeight: 20 },
});
