// Set summary: reps, depth per rep, tempo, what was found, what couldn't be judged, save to the workout log.

import React, { useState } from 'react';
import { Modal, ScrollView, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { useAppStyles } from '../appStyles';
import { Palette, useThemedStyles } from '../theme';
import { useScreenFrame } from '../ui';
import { CoachSetResult } from './analyzer';
import { profileOf } from './profiles';
import { saveToJournal, updateCoachSet } from './store';

const sec = (ms: number) => (ms / 1000).toFixed(1);

export default function CoachSummary({
  set,
  onClose,
  onChanged,
  onLogChanged,
  onAgain,
}: {
  set: CoachSetResult;
  onClose: () => void;
  onChanged: (s: CoachSetResult) => void;
  onLogChanged: () => void;
  onAgain: () => void;
  active: boolean;
}) {
  const styles = useAppStyles();
  const s = useThemedStyles(makeStyles);
  const frame = useScreenFrame();
  const prof = profileOf(set.ex);
  const [weight, setWeight] = useState(set.weight ? String(set.weight) : '');
  const [saved, setSaved] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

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
            סיכום – {prof.he}
          </Text>
          <TouchableOpacity onPress={onClose} hitSlop={12}>
            <Text style={s.close}>✕</Text>
          </TouchableOpacity>
        </View>
        <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: frame.bottomSpace }} keyboardShouldPersistTaps="handled">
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

          <View style={styles.card}>
            <Text style={styles.subTitle}>מה זוהה</Text>
            {set.issues.length === 0 && set.notes.length === 0 ? <Text style={s.line}>לא זוהו בעיות ✓</Text> : null}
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
          <TouchableOpacity style={s.secBtn} onPress={onAgain}>
            <Text style={s.secText}>🔁 סט נוסף</Text>
          </TouchableOpacity>
        </ScrollView>
      </View>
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
});
