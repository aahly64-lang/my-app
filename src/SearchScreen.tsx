import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, ScrollView, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { PaneModal as Modal } from './perf';
import { Feather } from '@expo/vector-icons';
import { useScreenFrame } from './ui';
import { useAppStyles } from './appStyles';
import { useTheme } from './theme';
import { GeoAlarm, DocEntry } from '../modules/geo-alarm';
import { htmlToPlain } from './richNote';
import { DocTextIndex, loadDocText } from './docText';
import { displayYMD, hhmm } from './pickers';
import { AI_SETUP_MSG, aiAvailable, aiSearch } from './aiTools';
import {
  AlarmArea,
  AlarmClock,
  StickyNote,
  Task,
  loadAlarmClocks,
  loadAreas,
  loadDocFolders,
  loadDocMeta,
  loadTasks,
} from './storage';

/**
 * One search for the whole app: tasks, notes, documents (file names + scanned text), alarm clocks and
 * location areas. Locked notes match by title only and never show their content.
 */
export interface SearchTargets {
  onTask: (t: Task) => void;
  onNote: (n: StickyNote) => void;
  onDoc: (d: DocEntry) => void;
  onAlarm: (a: AlarmClock) => void;
  onArea: (a: AlarmArea) => void;
}

const norm = (s: string) => s.toLowerCase().replace(/[֑-ׇ]/g, '');

export default function SearchScreen({
  visible,
  notes,
  onClose,
  targets,
}: {
  visible: boolean;
  notes: StickyNote[];
  onClose: () => void;
  targets: SearchTargets;
}) {
  const frame = useScreenFrame();
  const styles = useAppStyles();
  const c = useTheme();
  const [q, setQ] = useState('');
  const [tasks, setTasks] = useState<Task[]>([]);
  const [alarms, setAlarms] = useState<AlarmClock[]>([]);
  const [areas, setAreas] = useState<AlarmArea[]>([]);
  const [roots, setRoots] = useState<string[]>([]);
  const [lockedDocs, setLockedDocs] = useState<Set<string>>(new Set());
  const [docs, setDocs] = useState<DocEntry[] | null>(null);
  const [docsBusy, setDocsBusy] = useState(false);
  const [docText, setDocText] = useState<DocTextIndex>({});
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // ✨ smart search: only names/titles go to the AI (no note text, no locked documents)
  type AiHit = { icon: string; title: string; sub?: string; open: () => void };
  const [aiHits, setAiHits] = useState<AiHit[] | null>(null);
  const [aiBusy, setAiBusy] = useState(false);
  const smartSearch = async () => {
    const question = q.trim();
    if (!question) return;
    if (!(await aiAvailable())) {
      Alert.alert('✨ בינה מלאכותית', AI_SETUP_MSG);
      return;
    }
    setAiBusy(true);
    try {
      const hits: AiHit[] = [];
      tasks.filter((t) => !t.done).slice(0, 300).forEach((t) =>
        hits.push({ icon: '✅', title: t.title, sub: t.due ? `📅 ${displayYMD(t.due)}` : undefined, open: () => targets.onTask(t) })
      );
      notes.filter((n) => n.title).forEach((n) => hits.push({ icon: n.locked ? '🔒' : '📝', title: n.title, open: () => targets.onNote(n) }));
      const allDocs = roots.length ? await GeoAlarm.searchDocuments(roots, '.', 400) : [];
      allDocs
        .filter((d) => !d.isDir && !lockedDocs.has(d.uri))
        .forEach((d) => hits.push({ icon: '📄', title: d.name, sub: d.folder, open: () => targets.onDoc(d) }));
      alarms.filter((a) => a.label).forEach((a) => hits.push({ icon: '⏰', title: `${a.label} ${hhmm(a.hour, a.minute)}`, open: () => targets.onAlarm(a) }));
      const kind: Record<string, string> = { '✅': 'משימה', '📝': 'פתק', '🔒': 'פתק', '📄': 'מסמך', '⏰': 'שעון' };
      const idx = await aiSearch(question, hits.map((h) => `${kind[h.icon]}: ${h.title}${h.sub ? ` (${h.sub})` : ''}`));
      setAiHits(idx.map((i) => hits[i]));
    } catch (e: any) {
      Alert.alert('✨ בינה מלאכותית', e?.message ?? 'משהו השתבש. נסה שוב.');
    } finally {
      setAiBusy(false);
    }
  };

  useEffect(() => {
    if (!visible) {
      setQ('');
      setDocs(null);
      setAiHits(null);
      return;
    }
    (async () => {
      setTasks(await loadTasks());
      setAlarms(await loadAlarmClocks());
      setAreas(await loadAreas());
      setRoots((await loadDocFolders()).map((f) => f.uri));
      const meta = await loadDocMeta();
      setLockedDocs(new Set(Object.keys(meta).filter((k) => meta[k]?.locked)));
      setDocText(await loadDocText());
    })();
  }, [visible]);

  const query = norm(q.trim());

  // documents: searched in the connected folders (by file name), debounced
  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    if (query.length < 2 || roots.length === 0) {
      setDocs(null);
      setDocsBusy(false);
      return;
    }
    setDocsBusy(true);
    timer.current = setTimeout(async () => {
      const r = await GeoAlarm.searchDocuments(roots, q.trim(), 30);
      setDocs(r.filter((d) => !d.isDir));
      setDocsBusy(false);
    }, 400);
  }, [query, roots]);

  const found = useMemo(() => {
    if (query.length < 1) return null;
    const has = (...parts: (string | undefined)[]) => parts.some((p) => p && norm(p).includes(query));
    return {
      tasks: tasks
        .filter((t) => has(t.title, t.notes, t.contact?.name, ...(t.subtasks ?? []).map((s) => s.title)))
        .sort((a, b) => Number(a.done) - Number(b.done))
        .slice(0, 30),
      notes: notes
        .filter((n) => (n.locked ? has(n.title) : has(n.title, n.body, n.html ? htmlToPlain(n.html) : undefined)))
        .slice(0, 30),
      alarms: alarms.filter((a) => has(a.label)),
      areas: areas.filter((a) => !a.taskOnly && has(a.label)),
    };
  }, [query, tasks, notes, alarms, areas]);

  // documents whose scanned text has the words (not already found by their name)
  const textDocs = useMemo(() => {
    if (query.length < 2) return [];
    const byName = new Set((docs ?? []).map((d) => d.uri));
    return Object.entries(docText)
      .filter(([uri, e]) => !byName.has(uri) && !lockedDocs.has(uri) && e.t && norm(e.t).includes(query))
      .slice(0, 30)
      .map(([uri, e]) => ({ uri, ...e }));
  }, [query, docText, docs, lockedDocs]);

  const snippet = (text: string | undefined) => {
    if (!text) return '';
    const plain = text.replace(/\s+/g, ' ');
    const i = norm(plain).indexOf(query);
    if (i < 0) return plain.slice(0, 80);
    const start = Math.max(0, i - 30);
    return (start > 0 ? '…' : '') + plain.slice(start, i + 60);
  };

  const Row = ({ icon, title, sub, onPress }: { icon: string; title: string; sub?: string; onPress: () => void }) => (
    <TouchableOpacity style={styles.card} onPress={onPress}>
      <Text style={{ fontSize: 15.5, fontWeight: '600', color: c.text, textAlign: 'right' }} numberOfLines={1}>
        {icon} {title}
      </Text>
      {sub ? (
        <Text style={[styles.itemSub, { textAlign: 'right', marginTop: 3 }]} numberOfLines={2}>
          {sub}
        </Text>
      ) : null}
    </TouchableOpacity>
  );

  const Group = ({ title, count, children }: { title: string; count: number; children: React.ReactNode }) =>
    count ? (
      <View style={{ marginBottom: 8 }}>
        <Text style={[styles.sectionTitle, { fontSize: 17, marginTop: 6 }]}>
          {title} ({count})
        </Text>
        {children}
      </View>
    ) : null;

  const total =
    (found?.tasks.length ?? 0) +
    (found?.notes.length ?? 0) +
    (found?.alarms.length ?? 0) +
    (found?.areas.length ?? 0) +
    (docs?.length ?? 0) +
    textDocs.length;

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <View style={[{ flex: 1, backgroundColor: c.bg, paddingTop: 16 }, frame.root]}>
        <View style={[styles.row, { paddingHorizontal: 16, marginBottom: 10 }]}>
          <TextInput
            style={[styles.input, styles.flex1, styles.noMargin]}
            placeholder="🔍 חיפוש בכל האפליקציה..."
            placeholderTextColor={c.muted}
            value={q}
            onChangeText={(x) => {
              setQ(x);
              setAiHits(null);
            }}
            autoFocus
            returnKeyType="search"
          />
          <TouchableOpacity onPress={onClose} hitSlop={10} style={{ padding: 10 }}>
            <Feather name="x" size={22} color={c.text} />
          </TouchableOpacity>
        </View>
        <ScrollView
          contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: frame.bottomSpace }}
          keyboardShouldPersistTaps="handled"
        >
          {q.trim().length >= 2 ? (
            <TouchableOpacity style={[styles.grayBtn, { marginBottom: 8 }]} onPress={smartSearch} disabled={aiBusy}>
              <Text style={styles.grayBtnText}>{aiBusy ? '✨ מחפש…' : '✨ חיפוש חכם (במילים חופשיות)'}</Text>
            </TouchableOpacity>
          ) : null}
          {aiHits ? (
            <View style={{ marginBottom: 8 }}>
              <Text style={[styles.sectionTitle, { fontSize: 17, marginTop: 6 }]}>✨ אולי התכוונת ל… ({aiHits.length})</Text>
              {aiHits.length ? (
                aiHits.map((h, i) => <Row key={i} icon={h.icon} title={h.title} sub={h.sub} onPress={h.open} />)
              ) : (
                <Text style={styles.itemSub}>לא מצאתי משהו מתאים.</Text>
              )}
            </View>
          ) : null}
          {!found ? (
            <Text style={[styles.itemSub, { textAlign: 'center', marginTop: 30, fontSize: 14 }]}>
              מחפש במשימות, בפתקים, במסמכים (בשם ובטקסט שבתוך הסריקה), בשעונים ובאזורים.{'\n'}לשאלה חופשית ("איפה הביטוח של הרכב?") – כתוב ולחץ ✨.
            </Text>
          ) : null}
          {found && total === 0 && !docsBusy && !aiHits ? (
            <Text style={[styles.itemSub, { textAlign: 'center', marginTop: 30, fontSize: 14 }]}>לא נמצא כלום.</Text>
          ) : null}
          {found ? (
            <>
              <Group title="✅ משימות" count={found.tasks.length}>
                {found.tasks.map((t) => (
                  <Row
                    key={t.id}
                    icon={t.done ? '☑' : '○'}
                    title={t.title}
                    sub={[t.due ? `📅 ${displayYMD(t.due)}` : '', t.notes ? snippet(t.notes) : ''].filter(Boolean).join(' · ')}
                    onPress={() => targets.onTask(t)}
                  />
                ))}
              </Group>
              <Group title="📝 פתקים" count={found.notes.length}>
                {found.notes.map((n) => (
                  <Row
                    key={n.id}
                    icon={n.locked ? '🔒' : '📝'}
                    title={n.title || 'פתק'}
                    sub={n.locked ? 'פתק נעול' : snippet(n.html ? htmlToPlain(n.html) : n.body)}
                    onPress={() => targets.onNote(n)}
                  />
                ))}
              </Group>
              <Group title="📁 מסמכים" count={(docs ?? []).filter((d) => !lockedDocs.has(d.uri)).length}>
                {(docs ?? []).filter((d) => !lockedDocs.has(d.uri)).map((d) => (
                  <Row
                    key={d.uri}
                    icon={lockedDocs.has(d.uri) ? '🔒' : '📄'}
                    title={d.name}
                    sub={d.folder}
                    onPress={() => targets.onDoc(d)}
                  />
                ))}
              </Group>
              <Group title="📄 מסמכים – המילים בתוך הסריקה" count={textDocs.length}>
                {textDocs.map((d) => (
                  <Row
                    key={d.uri}
                    icon="📄"
                    title={d.name}
                    sub={snippet(d.t)}
                    onPress={() =>
                      targets.onDoc({ uri: d.uri, name: d.name, mime: d.mime, isDir: false, size: 0, modified: d.m, folder: d.folder })
                    }
                  />
                ))}
              </Group>
              {docsBusy ? <ActivityIndicator style={{ marginVertical: 10 }} color={c.accent} /> : null}
              <Group title="⏰ שעונים" count={found.alarms.length}>
                {found.alarms.map((a) => (
                  <Row key={a.id} icon="⏰" title={`${hhmm(a.hour, a.minute)}  ${a.label}`} onPress={() => targets.onAlarm(a)} />
                ))}
              </Group>
              <Group title="📍 אזורים" count={found.areas.length}>
                {found.areas.map((a) => (
                  <Row key={a.id} icon="📍" title={a.label} onPress={() => targets.onArea(a)} />
                ))}
              </Group>
            </>
          ) : null}
        </ScrollView>
      </View>
    </Modal>
  );
}
