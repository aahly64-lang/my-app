import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Keyboard, ScrollView, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { PaneModal as Modal } from './perf';
import { AI_SETUP_MSG, aiAvailable, aiNoteItems, aiNoteText } from './aiTools';
import { htmlToPlain, plainToHtml } from './richNote';
import { loadTasks, newId, saveTasks } from './storage';
import { useScreenFrame } from './ui';
import { Feather } from '@expo/vector-icons';
import { saveCrash } from './crashLog';
import { NoteColorPicker, NoteEditor, noteBg } from './richNote';
import { ReminderEditor, ReminderValue } from './ui';
import { Palette, useTheme, useThemedStyles } from './theme';

/**
 * Full-screen note editor: header and toolbar stay fixed, only the text scrolls.
 * Color, reminder and the other actions live under "⋯".
 */
export default function NoteScreen({
  visible,
  isNew,
  editorKey,
  title,
  autoTitle,
  onTitle,
  initialHtml,
  onHtml,
  color,
  onColor,
  reminder,
  onReminder,
  onSave,
  onClose,
  onShare,
  onDelete,
  extra,
}: {
  visible: boolean;
  isNew: boolean;
  editorKey: string;
  title: string;
  autoTitle: string; // what the note will be called when no title is typed ('' = nothing yet)
  onTitle: (t: string) => void;
  initialHtml: string;
  onHtml: (h: string) => void;
  color: string;
  onColor: (k: string) => void;
  reminder: ReminderValue;
  onReminder: (r: ReminderValue) => void;
  onSave: () => void;
  onClose: () => void;
  onShare?: () => void;
  onDelete?: () => void; // "🗑 מחק" next to save (asks first)
  extra?: React.ReactNode; // buttons for an existing note (done / to task / delete)
}) {
  const frame = useScreenFrame();
  const c = useTheme();
  const styles = useThemedStyles(makeStyles);
  const [options, setOptions] = useState(false);

  // ✨ AI on the note. Replacing the text remounts the editor with the new HTML (aiVer in its key).
  const lastHtml = useRef(initialHtml);
  const [aiHtml, setAiHtml] = useState<string | null>(null);
  const [aiVer, setAiVer] = useState(0);
  const [aiPrev, setAiPrev] = useState<string | null>(null);
  const [aiBusy, setAiBusy] = useState('');
  useEffect(() => {
    if (!visible) {
      setOptions(false);
      setAiHtml(null);
      setAiPrev(null);
    }
    lastHtml.current = initialHtml;
  }, [visible, editorKey]);
  const changeHtml = (h: string) => {
    lastHtml.current = h;
    onHtml(h);
  };
  const putHtml = (h: string) => {
    setAiPrev(lastHtml.current);
    setAiHtml(h);
    setAiVer((v) => v + 1);
    changeHtml(h);
  };
  const esc = (x: string) => x.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const runAi = async (kind: 'fix' | 'summary' | 'check' | 'tasks') => {
    const text = [title.trim(), htmlToPlain(lastHtml.current)].filter(Boolean).join('\n');
    if (!htmlToPlain(lastHtml.current).trim()) {
      Alert.alert('✨ בינה מלאכותית', 'הפתק ריק. כתוב משהו קודם.');
      return;
    }
    if (!(await aiAvailable())) {
      Alert.alert('✨ בינה מלאכותית', AI_SETUP_MSG);
      return;
    }
    setAiBusy(kind === 'fix' ? '✨ מסדר…' : kind === 'summary' ? '✨ מסכם…' : '✨ מכין רשימה…');
    try {
      if (kind === 'fix') {
        putHtml(plainToHtml(await aiNoteText(htmlToPlain(lastHtml.current), 'fix')));
      } else if (kind === 'summary') {
        const sum = await aiNoteText(text, 'summary');
        putHtml(`<div><b>✨ סיכום:</b> ${esc(sum)}</div><div><br></div>` + lastHtml.current);
      } else {
        const items = await aiNoteItems(text);
        if (kind === 'check') {
          putHtml(
            lastHtml.current +
              '<ol class="x-todo">' +
              items.map((x) => `<li><span class="x-todo-box"><input type="checkbox"></span>${esc(x)}</li>`).join('') +
              '</ol>'
          );
        } else {
          Alert.alert('✨ למשימות', items.map((x) => `• ${x}`).join('\n'), [
            { text: 'ביטול', style: 'cancel' },
            {
              text: `הוסף ${items.length} משימות`,
              onPress: async () => {
                const tasks = await loadTasks();
                const minOrder = tasks.reduce((m, t) => Math.min(m, t.order ?? 0), 0);
                const created = items.map((title, i) => ({
                  id: newId(),
                  title,
                  done: false,
                  createdAt: Date.now(),
                  order: minOrder - items.length + i,
                  subtasks: [],
                }));
                await saveTasks([...created, ...tasks]);
                Alert.alert('✓', `נוספו ${items.length} משימות בלשונית המשימות.`);
              },
            },
          ]);
        }
      }
    } catch (e: any) {
      Alert.alert('✨ בינה מלאכותית', e?.message ?? 'משהו השתבש. נסה שוב.');
    } finally {
      setAiBusy('');
    }
  };

  const bg = noteBg(color, c) ?? c.bg;

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={() => (options ? setOptions(false) : onClose())}>
      <View style={[styles.root, { backgroundColor: bg }, frame.root]}>
        <View style={styles.header}>
          <TouchableOpacity onPress={onClose} hitSlop={12} style={styles.iconBtn}>
            <Text style={styles.iconText}>✕</Text>
          </TouchableOpacity>
          <Text style={styles.headTitle} numberOfLines={1}>{isNew ? 'פתק חדש' : 'פתק'}</Text>
          {onShare ? (
            <TouchableOpacity onPress={onShare} hitSlop={8} style={styles.iconBtn}>
              <Feather name="share-2" size={18} color={c.text} />
            </TouchableOpacity>
          ) : null}
          <TouchableOpacity
            style={[styles.iconBtn, options && styles.moreBtnOn]}
            hitSlop={8}
            onPress={() => {
              Keyboard.dismiss();
              setOptions(!options);
            }}
          >
            <Text style={[styles.iconText, options && { color: c.onAccent }]}>⋯</Text>
          </TouchableOpacity>
          {onDelete ? (
            <TouchableOpacity
              onPress={() => {
                Keyboard.dismiss();
                onDelete();
              }}
              hitSlop={6}
              style={styles.delBtn}
              accessibilityLabel="מחק פתק"
            >
              <Text style={styles.delText}>🗑 מחק</Text>
            </TouchableOpacity>
          ) : null}
          <TouchableOpacity onPress={onSave} hitSlop={8} style={styles.saveBtn}>
            <Text style={styles.saveText}>✓ שמור</Text>
          </TouchableOpacity>
        </View>
        <TextInput
          style={styles.titleInput}
          value={title}
          onChangeText={onTitle}
          placeholder={autoTitle ? `✨ ${autoTitle}` : 'כותרת (אפשר להשאיר ריק)'}
          placeholderTextColor={c.muted}
        />

        {options ? (
          <ScrollView style={styles.sheet} contentContainerStyle={styles.sheetContent} keyboardShouldPersistTaps="handled">
            <Text style={styles.label}>צבע הפתק</Text>
            <NoteColorPicker value={color} onChange={onColor} />
            <ReminderEditor value={reminder} onChange={onReminder} />
            <Text style={[styles.label, { marginTop: 12 }]}>✨ בינה מלאכותית</Text>
            {aiBusy ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8 }}>
                <ActivityIndicator />
                <Text style={{ color: c.text }}>{aiBusy}</Text>
              </View>
            ) : (
              <View style={styles.aiRow}>
                {(
                  [
                    ['✨ סדר (כתיב וניסוח)', 'fix'],
                    ['✨ סכם', 'summary'],
                    ['✨ לרשימת ☐', 'check'],
                    ['✨ למשימות', 'tasks'],
                  ] as const
                ).map(([label, k]) => (
                  <TouchableOpacity key={k} style={styles.aiChip} onPress={() => runAi(k)}>
                    <Text style={styles.aiChipText}>{label}</Text>
                  </TouchableOpacity>
                ))}
                {aiPrev !== null ? (
                  <TouchableOpacity
                    style={styles.aiChip}
                    onPress={() => {
                      const p = aiPrev;
                      setAiPrev(null);
                      setAiHtml(p);
                      setAiVer((v) => v + 1);
                      changeHtml(p);
                    }}
                  >
                    <Text style={styles.aiChipText}>↩ החזר כמו שהיה</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            )}
            {extra}
          </ScrollView>
        ) : null}

        <View style={styles.flex1}>
          {visible ? (
            <EditorGuard onClose={onClose}>
            <NoteEditor
              key={`${editorKey}-${aiVer}`}
              fill
              initialHtml={aiHtml ?? initialHtml}
              onChange={changeHtml}
            />
            </EditorGuard>
          ) : null}
        </View>

      </View>
    </Modal>
  );
}

const makeStyles = (c: Palette) => ({
  root: { flex: 1 },
  flex1: { flex: 1 },
  header: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 8,
    paddingHorizontal: 14,
    paddingTop: 14,
    paddingBottom: 8,
  },
  headTitle: { flex: 1, fontSize: 18, fontWeight: '800' as const, color: c.noteText },
  iconBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: c.subtle,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  iconText: { fontSize: 16, fontWeight: '700' as const, color: c.text },
  saveBtn: { backgroundColor: c.accent, borderRadius: 18, paddingHorizontal: 16, height: 36, justifyContent: 'center' as const },
  saveText: { color: c.onAccent, fontWeight: '800' as const, fontSize: 15 },
  delBtn: {
    backgroundColor: c.dangerSoft,
    borderRadius: 18,
    paddingHorizontal: 10,
    height: 36,
    justifyContent: 'center' as const,
  },
  delText: { color: c.danger, fontWeight: '800' as const, fontSize: 14 },
  titleInput: {
    marginHorizontal: 14,
    marginBottom: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: c.noteInput,
    color: c.noteText,
    fontSize: 17,
    fontWeight: '700' as const,
    textAlign: 'right' as const,
  },
  moreBtn: { width: 44, height: 44, alignItems: 'center' as const, justifyContent: 'center' as const },
  moreBtnOn: { backgroundColor: c.accent },
  moreText: { fontSize: 22, fontWeight: '900' as const, color: c.text },
  sheet: { maxHeight: '50%' as const, backgroundColor: c.card, borderTopWidth: 1, borderBottomWidth: 1, borderColor: c.border },
  sheetContent: { padding: 14, paddingBottom: 24 },
  label: { fontSize: 13, fontWeight: '700' as const, color: c.muted, marginBottom: 2 },
  aiRow: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: 8, marginTop: 6, marginBottom: 6 },
  aiChip: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999, backgroundColor: c.subtle, borderWidth: 1, borderColor: c.border },
  aiChipText: { color: c.text, fontWeight: '700' as const, fontSize: 13.5 },
});

/** A JavaScript error inside the editor shows a message instead of closing the whole app. */
class EditorGuard extends React.Component<{ onClose: () => void; children: React.ReactNode }, { error: string | null }> {
  state = { error: null as string | null };
  static getDerivedStateFromError(e: Error) {
    return { error: String(e?.message ?? e) };
  }
  componentDidCatch(e: Error) {
    saveCrash('note-editor', e);
  }
  render() {
    if (this.state.error)
      return (
        <View style={{ padding: 20 }}>
          <Text style={{ fontSize: 16, marginBottom: 8 }}>העורך נתקל בשגיאה:</Text>
          <Text selectable style={{ fontSize: 13, color: '#D70015' }}>
            {this.state.error}
          </Text>
          <TouchableOpacity onPress={this.props.onClose} style={{ marginTop: 16 }}>
            <Text style={{ fontSize: 16, fontWeight: '700' }}>סגור</Text>
          </TouchableOpacity>
        </View>
      );
    return this.props.children;
  }
}
