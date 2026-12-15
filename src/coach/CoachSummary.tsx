// Set summary: reps, depth per rep, tempo, what was found, what couldn't be judged, save to the workout log.

import React, { useEffect, useState } from 'react';
import { ScrollView, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { PaneModal as Modal } from '../perf';
import { useAppStyles } from '../appStyles';
import { Palette, useThemedStyles } from '../theme';
import { useScreenFrame } from '../ui';
import { CoachSetResult, SetTrace } from './analyzer';
import { profileOf } from './profiles';
import { amountText, bestSet, scoreWord } from './score';
import SkeletonReplay from './SkeletonReplay';
import CoachVideo from './CoachVideo';
import { hasVideo } from './videos';
import { calibFrom } from './calib';
import { CoachCalib, loadTrace, saveToJournal, updateCoachSet } from './store';

const dayText = (at: number) => {
  const d = new Date(at);
  return `${d.getDate()}/${d.getMonth() + 1}`;
};


const sec = (ms: number) => (ms / 1000).toFixed(1);

export default function CoachSummary({
  set,
  onClose,
  onChanged,
  onLogChanged,
  onAgain,
  allSets,
  calib,
  onCalibrate,
  next,
  restNote,
}: {
  set: CoachSetResult;
  onClose: () => void;
  onChanged: (s: CoachSetResult) => void;
  onLogChanged: () => void;
  onAgain: () => void;
  active: boolean;
  allSets: CoachSetResult[];
  calib?: CoachCalib;
  onCalibrate: (c: CoachCalib | null) => void;
  /** full workout: the next set / exercise */
  next?: { label: string; onPress: () => void } | null;
  restNote?: string | null;
}) {
  const styles = useAppStyles();
  const s = useThemedStyles(makeStyles);
  const frame = useScreenFrame();
  const prof = profileOf(set.ex);
  const [weight, setWeight] = useState(set.weight ? String(set.weight) : '');
  const [saved, setSaved] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [trace, setTrace] = useState<SetTrace | null>(null);
  const [replay, setReplay] = useState(false);
  const [calibMsg, setCalibMsg] = useState<string | null>(null);
  const [vid, setVid] = useState(false);
  const [watch, setWatch] = useState(false);
  useEffect(() => {
    loadTrace(set.id).then(setTrace);
    hasVideo(set.id).then(setVid);
  }, [set.id]);
  const hold = set.hold;
  const best = bestSet(allSets, set.ex, set.id);
  const isRecord = set.score != null && (!best || set.score > best.score! || (set.score === best.score && !hold && set.full > best.full));
  const newCalib = calibFrom(set);
  const title = set.name || prof.he;

  const save = async () => {
    if (busy) return;
    setBusy(true);
    const w = parseFloat(weight.replace(',', '.'));
    const r = await saveToJournal(set, Number.isFinite(w) && w > 0 ? w : undefined);
    const next = { ...set, entryId: r.entryId, weight: Number.isFinite(w) && w > 0 ? w : undefined };
    await updateCoachSet(next);
    setSaved(`✓ נשמר ביומן – ${r.exName}${r.created ? ' (תרגיל חדש ב"התרגילים שלי")' : ''}`);
    setBusy(false);
    onChanged(next);
    onLogChanged();
  };

  const outName = prof.rep.outPhase === 'ecc' ? 'ירידה' : 'הרמה';
  const backName = prof.rep.outPhase === 'ecc' ? 'עלייה' : 'הורדה';
  const confPct = Math.round(set.conf * 100);
  const confText = set.conf >= 0.8 ? 'גבוהה' : set.conf >= 0.65 ? 'בינונית' : 'נמוכה';
  const maxBar = Math.max(1.15, ...set.reps.map((r) => r.maxP));
  const partialNs = set.reps.filter((r) => !r.full).map((r) => r.n);

  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <View style={[s.root, frame.root]}>
        <View style={s.header}>
          <Text style={s.title} numberOfLines={1}>
            סיכום – {title}
          </Text>
          <TouchableOpacity onPress={onClose} hitSlop={12}>
            <Text style={s.close}>✕</Text>
          </TouchableOpacity>
        </View>
        <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: frame.bottomSpace }} keyboardShouldPersistTaps="handled">
          {restNote ? <Text style={s.restNote}>{restNote}</Text> : null}
          {set.score != null ? (
            <View style={[styles.card, s.scoreCard]}>
              <View style={s.scoreCircle}>
                <Text style={s.scoreNum}>{set.score}</Text>
              </View>
              <View style={styles.flex1}>
                <Text style={s.scoreTitle}>
                  ⭐ ציון טכניקה – {scoreWord(set.score)}
                  {isRecord ? '  🏆 שיא!' : ''}
                </Text>
                {best ? (
                  <Text style={s.line}>
                    השיא שלך: ציון {best.score} · {amountText(best)} ({dayText(best.at)})
                    {!hold && set.score != null ? (set.score > best.score! ? ' – עקפת אותו!' : set.score === best.score ? ' – השווית' : ` – חסרים ${best.score! - set.score} נק'`) : ''}
                  </Text>
                ) : (
                  <Text style={s.line}>הסט הראשון שנמדד בתרגיל הזה – מכאן משווים.</Text>
                )}
                <Text style={styles.hintText}>{hold ? 'הציון = כמה מהזמן הגוף היה בקו ישר.' : 'כל חזרה מתחילה ב-100: חלקית −30, כל הערה אחרת −12.'}</Text>
              </View>
            </View>
          ) : null}
          {set.goal || set.source === 'video' || set.calibrated ? (
            <Text style={s.tags}>
              {[set.goal ? `🎯 מטרה: ${set.goal}` : '', set.source === 'video' ? '🎞 מסרטון' : '', set.calibrated ? '📐 מכויל אישית' : ''].filter(Boolean).join('  ·  ')}
            </Text>
          ) : null}
          {hold ? (
            <View style={[styles.card, s.stats]}>
              <View style={s.stat}>
                <Text style={s.statNum}>{Math.round(hold.ms / 1000)}</Text>
                <Text style={s.statLabel}>שניות</Text>
              </View>
              <View style={s.stat}>
                <Text style={s.statNum}>{Math.round(hold.goodMs / 1000)}</Text>
                <Text style={s.statLabel}>בקו ישר</Text>
              </View>
            </View>
          ) : null}
          {hold ? null : (<>
          <View style={[styles.card, s.stats]}>
            <View style={s.stat}>
              <Text style={s.statNum}>{set.reps.length}</Text>
              <Text style={s.statLabel}>חזרות</Text>
            </View>
            <View style={s.stat}>
              <Text style={s.statNum}>{set.full}</Text>
              <Text style={s.statLabel}>מלאות</Text>
            </View>
            <View style={s.stat}>
              <Text style={s.statNum}>{sec(set.avgRepMs)}</Text>
              <Text style={s.statLabel}>שנ' לחזרה</Text>
            </View>
          </View>

          <View style={styles.card}>
            <Text style={styles.subTitle}>עומק בכל חזרה ({prof.primaryName})</Text>
            <View style={s.bars}>
              {set.reps.map((r) => (
                <View key={r.n} style={s.barCol}>
                  <Text style={s.barVal}>{r.peak}°</Text>
                  <View style={[s.bar, { height: `${Math.max(6, (r.maxP / maxBar) * 100)}%` }, !r.full && s.barPartial]} />
                  <Text style={s.barN}>{r.n}</Text>
                </View>
              ))}
            </View>
            <Text style={styles.hintText}>
              {partialNs.length ? `אפור = חזרה חלקית (${partialNs.join(', ')}). ` : 'כל החזרות הגיעו לטווח המלא. '}
              גובה העמודה = כמה מהטווח עברת.
            </Text>
          </View>

          <View style={styles.card}>
            <Text style={styles.subTitle}>קצב</Text>
            <Text style={s.line}>
              {outName}: {sec(set.avgOutMs)} שנ' · {backName}: {sec(set.avgBackMs)} שנ' (ממוצע)
            </Text>
            <Text style={s.line}>משך הסט: {Math.round(set.durationMs / 1000)} שנ'</Text>
            <Text style={styles.hintText}>זה זמן התנועה כפי שהמצלמה רואה. מאמץ השריר עצמו לא נמדד.</Text>
          </View>
          </>)}

          <View style={styles.card}>
            <Text style={styles.subTitle}>מה זוהה</Text>
            {set.issues.length === 0 && set.notes.length === 0 && !hold?.issues.length ? <Text style={s.line}>לא זוהו בעיות ✓</Text> : null}
            {hold?.issues.map((i) => (
              <View key={i.id} style={s.row}>
                <Text style={s.rowMain}>{i.label}</Text>
                <Text style={s.rowSide}>{Math.round(i.ms / 1000)} שנ'</Text>
              </View>
            ))}
            {set.issues.map((i) => (
              <View key={i.id} style={s.row}>
                <Text style={s.rowMain}>{i.label}</Text>
                <Text style={s.rowSide}>{i.reps.length === 1 ? `חזרה ${i.reps[0]}` : `חזרות ${i.reps.join(', ')}`}</Text>
              </View>
            ))}
            {set.notes.map((n) => (
              <View key={n} style={s.row}>
                <Text style={s.rowMain}>{n}</Text>
              </View>
            ))}
            {set.cannot.map((n) => (
              <View key={n} style={s.row}>
                <Text style={[s.rowMain, s.muted]}>{n}</Text>
                <Text style={s.rowSide}>לא ניתן להעריך</Text>
              </View>
            ))}
            <Text style={styles.hintText}>
              ביטחון בזיהוי הגוף: {confText} ({confPct}%). זו הערכה לפי מצלמה, לא בדיקה רפואית.
            </Text>
          </View>

          {set.entryId || saved ? (
            <Text style={s.saved}>{saved ?? '✓ הסט נשמר ביומן האימונים'}</Text>
          ) : (
            <>
              {prof.equipment !== 'משקל גוף' ? (
                <View style={[styles.row, { marginBottom: 10 }]}>
                  <Text style={[styles.label, { marginBottom: 0 }]}>משקל (ק"ג, לא חובה)</Text>
                  <TextInput
                    style={[styles.input, styles.flex1, { marginBottom: 0 }]}
                    value={weight}
                    onChangeText={setWeight}
                    keyboardType="decimal-pad"
                    placeholder="למשל 8"
                  />
                </View>
              ) : null}
              <TouchableOpacity style={s.mainBtn} onPress={save} disabled={busy}>
                <Text style={s.mainText}>💾 שמור ביומן האימונים</Text>
              </TouchableOpacity>
            </>
          )}
          {next ? (
            <TouchableOpacity style={s.mainBtn} onPress={next.onPress}>
              <Text style={s.mainText} numberOfLines={1}>
                ▶️ {next.label}
              </Text>
            </TouchableOpacity>
          ) : null}
          {vid ? (
            <TouchableOpacity style={[s.secBtn, { marginBottom: 10 }]} onPress={() => setWatch(true)}>
              <Text style={s.secText}>🎥 צפה בסרטון של הסט (עם השלד)</Text>
            </TouchableOpacity>
          ) : null}
          {trace && trace.t.length > 5 ? (
            <TouchableOpacity style={[s.secBtn, { marginBottom: 10 }]} onPress={() => setReplay(true)}>
              <Text style={s.secText}>🎞 צפה שוב בהילוך איטי</Text>
            </TouchableOpacity>
          ) : null}
          {newCalib || calib ? (
            <View style={[styles.card, { marginBottom: 10 }]}>
              <Text style={styles.subTitle}>📐 כיול אישי</Text>
              <Text style={styles.hintText}>
                {calib
                  ? `מכויל לפי הגוף שלך: ${calib.start}° → ${calib.target}° (ברירת המחדל ${prof.rep.start}° → ${prof.rep.target}°).`
                  : `לפי הסט הזה הטווח שלך הוא ${newCalib!.start}° → ${newCalib!.target}° (ברירת המחדל ${prof.rep.start}° → ${prof.rep.target}°). כיול משנה מה נחשב "חזרה מלאה" בשבילך.`}
              </Text>
              {calibMsg ? <Text style={s.saved}>{calibMsg}</Text> : null}
              <View style={[styles.row, { marginTop: 8 }]}>
                {newCalib ? (
                  <TouchableOpacity
                    style={[styles.grayBtn, styles.flex1]}
                    onPress={() => {
                      onCalibrate(newCalib);
                      setCalibMsg('✓ מהסט הבא החזרות נמדדות לפי הטווח שלך');
                    }}
                  >
                    <Text style={[styles.grayBtnText, styles.centerText]}>📐 כייל לפי הסט הזה</Text>
                  </TouchableOpacity>
                ) : null}
                {calib ? (
                  <TouchableOpacity
                    style={[styles.grayBtn, styles.flex1]}
                    onPress={() => {
                      onCalibrate(null);
                      setCalibMsg('✓ חזרה לברירת המחדל');
                    }}
                  >
                    <Text style={[styles.grayBtnText, styles.centerText]}>↩ בטל כיול</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            </View>
          ) : null}
          <TouchableOpacity style={s.secBtn} onPress={onAgain}>
            <Text style={s.secText}>🔁 סט נוסף</Text>
          </TouchableOpacity>
        </ScrollView>
      </View>
      {watch ? <CoachVideo id={set.id} title={title} onClose={() => setWatch(false)} onDeleted={() => setVid(false)} /> : null}
      {replay && trace ? <SkeletonReplay trace={trace} reps={set.reps} title={title} onClose={() => setReplay(false)} /> : null}
    </Modal>
  );
}

const makeStyles = (c: Palette) => ({
  root: { flex: 1, backgroundColor: c.bg },
  header: { flexDirection: 'row' as const, alignItems: 'center' as const, paddingHorizontal: 18, paddingTop: 16, paddingBottom: 4 },
  title: { flex: 1, fontSize: 22, fontWeight: '800' as const, color: c.text },
  close: { fontSize: 22, color: c.muted, paddingHorizontal: 4 },
  stats: { flexDirection: 'row' as const, justifyContent: 'space-around' as const },
  stat: { alignItems: 'center' as const },
  statNum: { fontSize: 34, fontWeight: '800' as const, color: c.text },
  statLabel: { fontSize: 13, color: c.muted },
  bars: { flexDirection: 'row' as const, alignItems: 'flex-end' as const, gap: 4, height: 120, marginTop: 4 },
  barCol: { flex: 1, alignItems: 'center' as const, justifyContent: 'flex-end' as const, height: '100%' as const },
  bar: { width: '100%' as const, backgroundColor: c.accent, borderTopLeftRadius: 4, borderTopRightRadius: 4 },
  barPartial: { backgroundColor: c.subtle2 },
  barVal: { fontSize: 9.5, color: c.muted, marginBottom: 2 },
  barN: { fontSize: 10, color: c.muted, marginTop: 2 },
  line: { fontSize: 14.5, color: c.text2, marginBottom: 4 },
  row: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 8, paddingVertical: 8, borderTopWidth: 1, borderTopColor: c.borderSoft },
  rowMain: { flex: 1, fontSize: 14.5, color: c.text },
  rowSide: { fontSize: 12.5, color: c.muted },
  muted: { color: c.muted },
  saved: { textAlign: 'center' as const, color: c.success, fontWeight: '700' as const, fontSize: 15, marginVertical: 10 },
  mainBtn: { backgroundColor: c.accent, borderRadius: 18, minHeight: 58, alignItems: 'center' as const, justifyContent: 'center' as const, marginBottom: 10 },
  mainText: { color: c.onAccent, fontSize: 18, fontWeight: '800' as const },
  secBtn: { borderWidth: 1, borderColor: c.border, borderRadius: 16, minHeight: 50, alignItems: 'center' as const, justifyContent: 'center' as const },
  secText: { color: c.text, fontSize: 15.5, fontWeight: '700' as const },
  scoreCard: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 12 },
  scoreCircle: { width: 64, height: 64, borderRadius: 32, borderWidth: 4, borderColor: c.accent, alignItems: 'center' as const, justifyContent: 'center' as const },
  scoreNum: { fontSize: 24, fontWeight: '800' as const, color: c.text },
  scoreTitle: { fontSize: 16, fontWeight: '800' as const, color: c.text, marginBottom: 2 },
  tags: { textAlign: 'center' as const, color: c.muted, fontSize: 13, marginBottom: 8 },
  restNote: { textAlign: 'center' as const, color: c.onAccentSoft, backgroundColor: c.accentSoft, borderRadius: 12, padding: 8, overflow: 'hidden' as const, fontSize: 14, fontWeight: '700' as const, marginBottom: 10 },
});
