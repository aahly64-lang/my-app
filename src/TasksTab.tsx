import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Image, Linking, ScrollView, Share, Switch, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { PaneModal as Modal } from './perf';
import * as ImagePicker from 'expo-image-picker';
import * as FileSystem from 'expo-file-system';
import * as Location from 'expo-location';
import * as Clipboard from 'expo-clipboard';
import MapPicker, { MapSelection } from './MapPicker';
import { GeoAlarm } from '../modules/geo-alarm';
import { Parsed, normalizeSpokenTime, parseQuickTask } from './taskParse';
import { AI_SETUP_MSG, AiTask, aiAvailable, aiSubtasks, aiTasks, aiToday } from './aiTools';
import {
  applyRemindersDone,
  doneThisTime,
  doneThisTimeToday,
  hasRepeat,
  nextRepeatDue,
  noRepeat,
  repeatSummary,
  scheduleTaskReminder,
  undoDoneThisTime,
  yearDateOf,
} from './repeat';
import { scheduleMorning } from './morning';
import { CalendarSettings, MeetingsCard } from './CalendarUI';
import DraggableFlatList, { RenderItemParams } from 'react-native-draggable-flatlist';
import ReanimatedSwipeable from 'react-native-gesture-handler/ReanimatedSwipeable';
import { Feather } from '@expo/vector-icons';
import { useAppStyles } from './appStyles';
import { useTheme } from './theme';
import { PopupShell, ReminderEditor, ReminderValue, confirm, emptyReminder } from './ui';
import { DAY_LETTERS, displayYMD, hhmm, parseHHMM, parseYMD, pickDate, pickTimeWheels } from './pickers';
import { cancelRing, taskRingId } from './rings';
import { leaveLines, taskKey } from './leaveAt';
import { syncGeofences } from './geoTask';
import { DocChips } from './docLinks';
import { scanAndSave, useSaveDocs } from './SaveDocs';
import {
  AlarmArea,
  Task,
  TaskList,
  TaskTemplate,
  loadAreas,
  MorningConfig,
  loadMorning,
  loadTaskLists,
  loadTaskTemplates,
  loadTasks,
  localDateString,
  newId,
  pruneTaskAreas,
  saveAreas,
  saveMorning,
  saveTaskLists,
  saveTaskTemplates,
  saveTasks,
} from './storage';

const HISTORY_DAYS = 365;

const waLink = (phone: string) => {
  let d = phone.replace(/[^\d+]/g, '');
  if (d.startsWith('+')) d = d.slice(1);
  else if (d.startsWith('0')) d = '972' + d.slice(1);
  return `https://wa.me/${d}`;
};

const PHOTO_DIR = `${FileSystem.documentDirectory}task-photos/`;

const DAY_NAMES = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
/** "חמישי 10/12" – the next date of a recurring task. */
function nextLabel(ymd: string): string {
  const d = parseYMD(ymd);
  return d ? `${DAY_NAMES[d.getDay()]} ${d.getDate()}/${d.getMonth() + 1}` : '';
}

function addDays(ymd: string, n: number): string {
  const d = parseYMD(ymd) ?? new Date();
  d.setDate(d.getDate() + n);
  return localDateString(d);
}

type SectionKey = 'overdue' | 'today' | 'tomorrow' | 'week' | 'later' | 'nodate';
const SECTION_TITLES: Record<SectionKey, string> = {
  overdue: '🔴 באיחור',
  today: 'היום',
  tomorrow: 'מחר',
  week: 'השבוע',
  later: 'בהמשך',
  nodate: 'בלי תאריך',
};
const SECTION_ORDER: SectionKey[] = ['overdue', 'today', 'tomorrow', 'week', 'later', 'nodate'];

function sectionOf(t: Task, today: string): SectionKey {
  if (!t.due) return 'nodate';
  if (t.due < today) return 'overdue';
  if (t.due === today) return 'today';
  if (t.due === addDays(today, 1)) return 'tomorrow';
  if (t.due <= addDays(today, 7)) return 'week';
  return 'later';
}

export function countDueToday(tasks: Task[]): number {
  const today = localDateString();
  return tasks.filter((t) => !t.done && t.due && t.due <= today && t.onceDone?.day !== today).length;
}

type Row = { kind: 'header'; key: string; title: string; count: number } | { kind: 'task'; key: string; task: Task };

interface Props {
  dataVersion: number;
  onCountChange: (n: number) => void;
  onConvertToNote: (t: Task) => void;
  openTaskId?: string | null; // from the global search: open this task's editor
  onOpenedTask?: () => void;
  /** the tab is on screen (it stays mounted in the background after the first visit) */
  active?: boolean;
}

function TasksTab({ dataVersion, onCountChange, onConvertToNote, openTaskId, onOpenedTask, active = true }: Props) {
  const styles = useAppStyles();
  const c = useTheme();
  const [tasks, setTasks] = useState<Task[]>([]);
  const [areas, setAreas] = useState<AlarmArea[]>([]);
  const [leave, setLeave] = useState<Map<string, string>>(); // 🚌 1.66.0: "צא ב-" for tasks with a place
  /** Map for picking a task's own place ("📍 בחר מקום על המפה"). */
  const [placeMap, setPlaceMap] = useState<{ initial: MapSelection | null; fallback: { lat: number; lon: number } | null } | null>(null);
  const [quick, setQuick] = useState('');
  const [quickDue, setQuickDue] = useState<string | undefined>(undefined);
  const [quickStar, setQuickStar] = useState(false);
  /** ✨ AI: tasks understood from the sentence, waiting for approval */
  const [aiList, setAiList] = useState<AiTask[] | null>(null);
  const [aiBusy, setAiBusy] = useState(false);
  const [showDone, setShowDone] = useState(false);
  const [undo, setUndo] = useState<{ msg: string; prev: Task[] } | null>(null);
  const [menuTask, setMenuTask] = useState<Task | null>(null);
  const undoTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // edit popup
  const [edit, setEdit] = useState<Task | null>(null);
  const saver = useSaveDocs();
  const [reminder, setReminder] = useState<ReminderValue>(emptyReminder());
  const [newSub, setNewSub] = useState('');

  // lists, search, templates, history, settings
  const [lists, setLists] = useState<TaskList[]>([]);
  const [listId, setListId] = useState<string>('all');
  const [listForm, setListForm] = useState<{ id: string | null; name: string } | null>(null);
  const [listMenu, setListMenu] = useState<TaskList | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [smartOff, setSmartOff] = useState(false);
  const [snooze, setSnooze] = useState<Task | null>(null);
  const [templates, setTemplates] = useState<TaskTemplate[]>([]);
  const [tplOpen, setTplOpen] = useState(false);
  const [tplForm, setTplForm] = useState<{ name: string; items: string } | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [morning, setMorning] = useState<MorningConfig>({ enabled: false, time: '07:30' });
  const [photo, setPhoto] = useState<string | null>(null);
  const [phoneForm, setPhoneForm] = useState<{ phone: string; name: string } | null>(null);

  const today = localDateString();

  useEffect(() => {
    (async () => {
      const cutoff = Date.now() - HISTORY_DAYS * 24 * 3600 * 1000;
      await applyRemindersDone();
      const loaded = await loadTasks();
      const all = loaded.filter((t) => !t.done || (t.doneAt ?? 0) > cutoff);
      setTasks(all);
      if (all.length !== loaded.length) saveTasks(all); // write only when old done tasks were dropped
      setAreas(await pruneTaskAreas(loaded));
      setLeave(await leaveLines());
      setLists(await loadTaskLists());
      setTemplates(await loadTaskTemplates());
      setMorning(await loadMorning());
    })();
  }, [dataVersion]);

  // Coming back to the tab: re-read the tasks only (the documents tab can attach a document to a task).
  const wasActive = useRef(active);
  useEffect(() => {
    if (active && !wasActive.current) leaveLines().then(setLeave);
    if (active && !wasActive.current)
      applyRemindersDone().then(loadTasks).then((fresh) =>
        // only when something changed, so the morning summary isn't re-scheduled for nothing
        setTasks((cur) => (JSON.stringify(fresh) === JSON.stringify(cur) ? cur : fresh))
      );
    wasActive.current = active;
  }, [active]);

  // Morning summary follows the tasks (debounced).
  const morningTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (morningTimer.current) clearTimeout(morningTimer.current);
    morningTimer.current = setTimeout(() => scheduleMorning(tasks, morning), 1500);
  }, [tasks, morning]);

  useEffect(() => {
    onCountChange(countDueToday(tasks));
  }, [tasks, onCountChange]);

  const persist = useCallback((next: Task[]) => {
    setTasks(next);
    saveTasks(next);
  }, []);

  const showUndo = (msg: string, prev: Task[]) => {
    if (undoTimer.current) clearTimeout(undoTimer.current);
    setUndo({ msg, prev });
    undoTimer.current = setTimeout(() => setUndo(null), 5000);
  };

  const doUndo = async () => {
    if (!undo) return;
    persist(undo.prev);
    for (const t of undo.prev) await scheduleTaskReminder(t);
    setUndo(null);
  };

  // ---------- actions ----------
  const parsed = useMemo(() => (smartOff || !quick.trim() ? null : parseQuickTask(quick)), [quick, smartOff]);
  const smartFound = !!parsed && (!!parsed.due || !!parsed.time || !!parsed.repeat || !!parsed.lead);

  // 🎤 voice: the spoken text goes into the add field (with the smart preview), then "הוסף".
  const dictate = async () => {
    const said = await GeoAlarm.listen('אמור את המשימה, למשל "להתקשר לספק מחר בעשר"');
    if (said === null) {
      Alert.alert('הקלטה קולית', 'זיהוי דיבור לא זמין בטלפון. אפשר להתקין את אפליקציית Google או להשתמש במיקרופון שבמקלדת.');
      return;
    }
    if (!said.trim()) return;
    setSmartOff(false);
    setQuick((q) => (q.trim() ? q.trim() + ' ' : '') + normalizeSpokenTime(said.trim()));
  };

  /** a new task from a title + date/time/repeat (used by "הוסף" and by ✨) */
  const makeTask = (p: { title: string; due?: string; time?: string; repeat?: AiTask['repeat'] }, order: number, list?: string, star = false): Task => {
    const rep = {
      repeatDays: p.repeat?.days,
      repeatMonthDay: p.repeat?.monthDay,
      repeatEvery: p.repeat?.every,
      repeatYearDate: p.repeat?.yearDate !== undefined ? p.repeat.yearDate || yearDateOf(p.due ?? today) : undefined,
    };
    const due = hasRepeat(rep) ? nextRepeatDue(rep, p.due ?? today, true) : p.due ?? (p.time ? today : undefined);
    return {
      id: newId(),
      title: p.title,
      done: false,
      createdAt: Date.now(),
      order,
      star,
      due,
      ...rep,
      reminder: !!p.time,
      reminderTime: p.time,
      subtasks: [],
      list: list ?? (listId !== 'all' ? listId : undefined),
    };
  };

  // ✨ AI: the sentence in the add field → one or more tasks, shown for approval
  const askAiTasks = async () => {
    if (!(await aiAvailable())) {
      Alert.alert('✨ בינה מלאכותית', AI_SETUP_MSG);
      return;
    }
    let text = quick.trim();
    if (!text) {
      // empty field: listen first – one long recording can hold several tasks
      const said = await GeoAlarm.listen('אמור את המשימות, אפשר כמה ביחד: "מחר בעשר להתקשר לרופא, וכל ראשון בשבע לשלם ועד בית"');
      if (said === null) {
        Alert.alert('הקלטה קולית', 'זיהוי דיבור לא זמין בטלפון. אפשר לכתוב את המשפט בשדה ואז ללחוץ ✨.');
        return;
      }
      text = said.trim();
      if (!text) return;
      setQuick(text);
    }
    setAiBusy(true);
    try {
      const list = await aiTasks(text, lists.map((l) => l.name));
      if (!list.length) Alert.alert('✨', 'לא מצאתי משימה במשפט. נסה לנסח אחרת.');
      else setAiList(list);
    } catch (e: any) {
      Alert.alert('✨ בינה מלאכותית', e?.message ?? 'משהו השתבש. נסה שוב.');
    } finally {
      setAiBusy(false);
    }
  };
  const addAiTasks = async () => {
    if (!aiList?.length) return;
    const minOrder = tasks.reduce((m, t) => Math.min(m, t.order), 0);
    const created = aiList.map((p, i) => makeTask(p, minOrder - aiList.length + i, p.list ? lists.find((l) => l.name === p.list)?.id : undefined));
    persist([...created, ...tasks]);
    setAiList(null);
    setQuick('');
    setSmartOff(false);
    for (const t of created) if (t.reminder) await scheduleTaskReminder(t);
  };
  const aiLine = (p: AiTask) => {
    const due = p.due ?? (p.time ? today : undefined);
    return [
      due && !p.repeat ? `📅 ${due === today ? 'היום' : due === addDays(today, 1) ? 'מחר' : displayYMD(due)}` : '',
      p.time ? `🔔 ${p.time}` : '',
      p.repeat ? `🔁 ${repeatSummary({ repeatDays: p.repeat.days, repeatMonthDay: p.repeat.monthDay, repeatEvery: p.repeat.every, repeatYearDate: p.repeat.yearDate || (p.repeat.yearDate === '' ? yearDateOf(today) : undefined) })}` : '',
      p.list ? `📋 ${p.list}` : '',
    ]
      .filter(Boolean)
      .join('  ');
  };

  /** What was understood, in words: "🔁 א, ב, ג  🔔 13:00". */
  const parsedLine = (p: Parsed) =>
    [
      p.due ? `📅 ${p.due === today ? 'היום' : displayYMD(p.due)}` : '',
      p.time ? `🔔 ${p.time}` : '',
      p.repeat
        ? `🔁 ${repeatSummary({ repeatDays: p.repeat.days, repeatMonthDay: p.repeat.monthDay, repeatEvery: p.repeat.every, repeatYearDate: p.repeat.yearDate })}`
        : '',
    ]
      .filter(Boolean)
      .join('  ');

  const addQuick = async (sure?: unknown) => {
    if (!quick.trim()) return;
    // read again now: "בעוד שעה" counts from the moment it is added
    const fresh = smartFound ? parseQuickTask(quick) : null;
    // 1.68.0: days that weren't understood for sure are asked about, not guessed
    if (fresh?.unsure && sure !== true) {
      Alert.alert(
        'רגע, לא בטוח שהבנתי את הימים',
        `כתבת: "${fresh.unsure}"\nהבנתי: ${parsedLine(fresh) || 'בלי תאריך'}\n\nלשמור ככה?`,
        [
          { text: 'אתקן', style: 'cancel' },
          { text: 'כן, שמור', onPress: () => addQuick(true) },
        ]
      );
      return;
    }
    const p = fresh ?? { title: quick.trim(), due: undefined, time: undefined, repeat: undefined };
    const minOrder = tasks.reduce((m, t) => Math.min(m, t.order), 0);
    const rep = {
      repeatDays: p.repeat?.days,
      repeatMonthDay: p.repeat?.monthDay,
      repeatEvery: p.repeat?.every,
      repeatYearDate: p.repeat?.yearDate !== undefined ? p.repeat.yearDate || yearDateOf(p.due ?? today) : undefined,
    };
    // A recurring task starts on its first occurrence (today included).
    const due = quickDue ?? (hasRepeat(rep) ? nextRepeatDue(rep, p.due ?? today, true) : p.due);
    const t: Task = {
      id: newId(),
      title: p.title,
      done: false,
      createdAt: Date.now(),
      order: minOrder - 1,
      star: quickStar,
      due,
      ...rep,
      reminder: !!p.time,
      reminderTime: p.time,
      subtasks: [],
      list: listId !== 'all' ? listId : undefined,
    };
    persist([t, ...tasks]);
    setQuick('');
    setQuickStar(false);
    setSmartOff(false);
    if (t.reminder) await scheduleTaskReminder(t);
  };

  // ---------- snooze ----------
  const doSnooze = async (t: Task, due: string) => {
    const updated = { ...t, due };
    persist(tasks.map((x) => (x.id === t.id ? updated : x)));
    await scheduleTaskReminder(updated);
    setSnooze(null);
  };

  // ---------- lists ----------
  const saveList = () => {
    if (!listForm) return;
    const name = listForm.name.trim();
    if (!name) return;
    let next: TaskList[];
    if (listForm.id) next = lists.map((l) => (l.id === listForm.id ? { ...l, name } : l));
    else {
      const l = { id: newId(), name };
      next = [...lists, l];
      setListId(l.id);
    }
    setLists(next);
    saveTaskLists(next);
    setListForm(null);
  };
  const deleteList = (l: TaskList) =>
    confirm('מחיקת רשימה', `למחוק את הרשימה "${l.name}"? המשימות שבה יישארו ב"הכל".`, 'מחק', () => {
      const next = lists.filter((x) => x.id !== l.id);
      setLists(next);
      saveTaskLists(next);
      persist(tasks.map((t) => (t.list === l.id ? { ...t, list: undefined } : t)));
      setListId('all');
    });

  // ---------- templates ----------
  const useTemplate = (tpl: TaskTemplate) => {
    const minOrder = tasks.reduce((m, t) => Math.min(m, t.order), 0);
    const created: Task[] = tpl.items.map((title, i) => ({
      id: newId(),
      title,
      done: false,
      createdAt: Date.now(),
      order: minOrder - tpl.items.length + i,
      subtasks: [],
      list: listId !== 'all' ? listId : undefined,
    }));
    persist([...created, ...tasks]);
    setTplOpen(false);
  };
  const saveTemplate = (name: string, items: string[]) => {
    if (!name.trim() || !items.length) return;
    const next = [...templates, { id: newId(), name: name.trim(), items }];
    setTemplates(next);
    saveTaskTemplates(next);
    setTplForm(null);
  };
  const deleteTemplate = (tpl: TaskTemplate) =>
    confirm('מחיקת תבנית', `למחוק את התבנית "${tpl.name}"?`, 'מחק', () => {
      const next = templates.filter((x) => x.id !== tpl.id);
      setTemplates(next);
      saveTaskTemplates(next);
    });

  // ---------- contact & photos (edit popup) ----------
  const attachContact = async () => {
    if (!edit) return;
    const ct = await GeoAlarm.pickContact();
    if (ct && ct.phone) setEdit({ ...edit, contact: ct });
  };
  /** Pasted / typed number: opens the small form, pre-filled from the clipboard when it holds a phone number. */
  const openPhoneForm = async () => {
    let phone = '';
    try {
      const clip = (await Clipboard.getStringAsync()) ?? '';
      const m = clip.match(/\+?\d[\d\s\-().]{6,}\d/);
      if (m) phone = m[0].replace(/[^\d+]/g, '');
    } catch {}
    setPhoneForm({ phone, name: '' });
  };
  const savePhoneForm = () => {
    if (!edit || !phoneForm) return;
    const phone = phoneForm.phone.replace(/[^\d+*#]/g, '');
    if (phone.replace(/\D/g, '').length < 3) {
      Alert.alert('מספר טלפון', 'צריך לכתוב או להדביק מספר טלפון.');
      return;
    }
    setEdit({ ...edit, contact: { name: phoneForm.name.trim() || phone, phone } });
    setPhoneForm(null);
  };
  const addPhoto = async (camera: boolean) => {
    if (!edit) return;
    try {
      if (camera) {
        const perm = await ImagePicker.requestCameraPermissionsAsync();
        if (!perm.granted) {
          Alert.alert('מצלמה', 'צריך לאשר גישה למצלמה.');
          return;
        }
      }
      const r = camera
        ? await ImagePicker.launchCameraAsync({ quality: 0.6 })
        : await ImagePicker.launchImageLibraryAsync({ quality: 0.6, mediaTypes: ['images'] });
      if (r.canceled || !r.assets?.length) return;
      await FileSystem.makeDirectoryAsync(PHOTO_DIR, { intermediates: true }).catch(() => {});
      const to = `${PHOTO_DIR}${newId()}.jpg`;
      await FileSystem.copyAsync({ from: r.assets[0].uri, to });
      setEdit((e) => (e ? { ...e, photos: [...(e.photos ?? []), to] } : e));
    } catch {
      Alert.alert('תמונה', 'לא הצלחתי לצרף את התמונה.');
    }
  };

  /** Scan a document straight into the task being edited. */
  const scanToTask = async () => {
    const r = await scanAndSave(saver);
    const d = r ? { uri: r.uri, name: r.name, mime: r.mime } : null;
    if (d) setEdit((e) => (e ? { ...e, docs: [...(e.docs ?? []).filter((x) => x.uri !== d.uri), d] } : e));
  };

  const complete = async (t: Task) => {
    const prev = tasks;
    if (t.done) {
      const next = tasks.map((x) => (x.id === t.id ? { ...x, done: false, doneAt: undefined } : x));
      persist(next);
      await scheduleTaskReminder({ ...t, done: false });
      return;
    }
    if (hasRepeat(t)) {
      // "✓ הפעם": done for this occurrence only; pressing again the same day takes it back
      const again = doneThisTimeToday(t, today);
      const updated = again ? undoDoneThisTime(t) : doneThisTime(t, today);
      persist(tasks.map((x) => (x.id === t.id ? updated : x)));
      await scheduleTaskReminder(updated);
      if (again) showUndo('↩ בוטל', prev);
      else showUndo(`✓ בוצע הפעם · הבא: ${nextLabel(updated.due!)}`, prev);
      return;
    }
    cancelRing(taskRingId(t.id));
    persist(tasks.map((x) => (x.id === t.id ? { ...x, done: true, doneAt: Date.now() } : x)));
    showUndo('✓ סומנה כבוצעה', prev);
  };

  /** "⏹ הפסק את החזרה": the recurring task ends for good (done, no more repeats). */
  const stopRepeat = (t: Task) => {
    const prev = tasks;
    cancelRing(taskRingId(t.id));
    persist(
      tasks.map((x) => (x.id === t.id ? { ...x, ...noRepeat, onceDone: undefined, done: true, doneAt: Date.now() } : x))
    );
    showUndo('⏹ החזרה הופסקה · המשימה הסתיימה', prev);
  };

  const remove = (t: Task) => {
    const prev = tasks;
    cancelRing(taskRingId(t.id));
    persist(tasks.filter((x) => x.id !== t.id));
    if (t.areaId) loadAreas().then((a) => syncGeofences(a));
    showUndo('🗑️ המשימה נמחקה', prev);
  };

  const toggleStar = (t: Task) => persist(tasks.map((x) => (x.id === t.id ? { ...x, star: !x.star } : x)));

  const clearDone = () =>
    confirm('ניקוי', 'למחוק את כל המשימות שבוצעו?', 'מחק', () => persist(tasks.filter((t) => !t.done)));

  const shareOpen = () => {
    const open = tasks.filter((t) => !t.done && inList(t));
    if (!open.length) return;
    const lines = open.flatMap((t) => [
      `☐ ${t.star ? '⭐ ' : ''}${t.title}${t.due ? ` (${displayYMD(t.due)})` : ''}`,
      ...(t.subtasks ?? []).map((x) => `    ${x.done ? '☑' : '☐'} ${x.title}`),
    ]);
    const name = listId === 'all' ? 'המשימות שלי' : lists.find((l) => l.id === listId)?.name ?? 'המשימות שלי';
    Share.share({ message: `${name}:\n${lines.join('\n')}` });
  };

  const shareOne = (t: Task) => {
    const subs = (t.subtasks ?? []).map((x) => `  ${x.done ? '☑' : '☐'} ${x.title}`);
    const lines = [`${t.star ? '⭐ ' : ''}${t.title}${t.due ? ` (${displayYMD(t.due)})` : ''}`, ...subs];
    Share.share({ message: lines.join('\n') });
  };

  // ✨ break a task into steps (subtasks), after approval
  const [aiWorking, setAiWorking] = useState('');
  const splitTask = async (t: Task) => {
    if (!(await aiAvailable())) {
      Alert.alert('✨ בינה מלאכותית', AI_SETUP_MSG);
      return;
    }
    setAiWorking('✨ מפרק לשלבים…');
    try {
      const steps = await aiSubtasks(t.title, t.notes);
      Alert.alert('✨ פרק לשלבים', steps.map((x, i) => `${i + 1}. ${x}`).join('\n'), [
        { text: 'ביטול', style: 'cancel' },
        {
          text: 'הוסף כתתי-משימות',
          onPress: () => {
            const subs = [...(t.subtasks ?? []), ...steps.map((title) => ({ id: newId(), title, done: false }))];
            persist(tasks.map((x) => (x.id === t.id ? { ...x, subtasks: subs } : x)));
          },
        },
      ]);
    } catch (e: any) {
      Alert.alert('✨ בינה מלאכותית', e?.message ?? 'משהו השתבש. נסה שוב.');
    } finally {
      setAiWorking('');
    }
  };
  // ✨ what matters today (open tasks: titles, dates, ⭐, overdue)
  const whatToday = async () => {
    if (!(await aiAvailable())) {
      Alert.alert('✨ בינה מלאכותית', AI_SETUP_MSG);
      return;
    }
    const open = tasks.filter((t) => !t.done);
    if (!open.length) {
      Alert.alert('✨ מה חשוב היום', 'אין משימות פתוחות 🎉');
      return;
    }
    const lines = open
      .sort((a, b) => (a.due ?? '9999').localeCompare(b.due ?? '9999'))
      .slice(0, 60)
      .map((t) => `- ${t.title}${t.due ? ` | ${t.due < today ? `באיחור (${t.due})` : t.due}` : ''}${t.reminderTime ? ` ${t.reminderTime}` : ''}${t.star ? ' | ⭐ חשוב' : ''}`);
    setAiWorking('✨ חושב מה חשוב היום…');
    try {
      Alert.alert('✨ מה חשוב היום', await aiToday(lines));
    } catch (e: any) {
      Alert.alert('✨ בינה מלאכותית', e?.message ?? 'משהו השתבש. נסה שוב.');
    } finally {
      setAiWorking('');
    }
  };

  const fromMenu = (fn: (t: Task) => void) => {
    const t = menuTask;
    setMenuTask(null);
    if (t) fn(t);
  };

  // ---------- edit ----------
  const openEdit = (t: Task) => {
    setEdit({ ...t, subtasks: [...(t.subtasks ?? [])] });
    setPhoneForm(null);
    setReminder({
      ...emptyReminder(),
      enabled: !!t.reminder,
      date: t.due ?? today,
      time: t.reminderTime ?? '09:00',
      mode: t.reminderMode ?? 'ring',
    });
    setNewSub('');
  };
  // opened from the global search
  useEffect(() => {
    if (!openTaskId) return;
    const t = tasks.find((x) => x.id === openTaskId);
    if (!t) return;
    openEdit(t);
    onOpenedTask?.();
  }, [openTaskId, tasks]);


  const saveEdit = async () => {
    if (!edit) return;
    const title = edit.title.trim();
    if (!title) return;
    // a number typed in the phone box counts even if its own "✓ שמור" wasn't pressed
    const typedPhone = phoneForm ? phoneForm.phone.replace(/[^\d+*#]/g, '') : '';
    const contact =
      typedPhone.replace(/\D/g, '').length >= 3
        ? { name: phoneForm!.name.trim() || typedPhone, phone: typedPhone }
        : edit.contact;
    setPhoneForm(null);
    const updated: Task = {
      ...edit,
      contact,
      title,
      reminder: reminder.enabled,
      reminderTime: reminder.enabled ? reminder.time : undefined,
      reminderMode: reminder.mode,
      due: reminder.enabled ? reminder.date : edit.due,
    };
    if (hasRepeat(updated) && !updated.due) updated.due = nextRepeatDue(updated, today, true);
    if (updated.repeatYearDate && updated.due) updated.repeatYearDate = yearDateOf(updated.due); // yearly follows the task's date
    const before = tasks.find((t) => t.id === updated.id);
    persist(tasks.map((t) => (t.id === updated.id ? updated : t)));
    await scheduleTaskReminder(updated);
    const placeChanged =
      (before?.areaId ?? '') !== (updated.areaId ?? '') || areas.some((a) => a.id === updated.areaId && a.taskOnly);
    setEdit(null);
    if (placeChanged) {
      const r = await syncGeofences(await loadAreas(), updated.areaId ? { resetIds: [updated.areaId] } : {});
      if (updated.areaId && r === 'no-permission') {
        Alert.alert('חסרות הרשאות מיקום', 'המקום נשמר, אבל כדי שהמשימה תצלצל כשתגיע צריך לאשר מיקום "כל הזמן" והתראות. אפשר לסדר את זה ב-⚙️ הגדרות → הרשאות.');
      } else if (updated.areaId && r === 'error') {
        Alert.alert('שגיאה', 'לא הצלחתי להפעיל את מעקב המיקום. בדוק שה-GPS דלוק.');
      }
    }
  };

  const deleteFromEdit = () => {
    if (!edit) return;
    const t = tasks.find((x) => x.id === edit.id);
    setEdit(null);
    if (t) remove(t);
  };

  const toNote = () => {
    if (!edit) return;
    const t = edit;
    confirm('העברה לפתקים', `להפוך את "${t.title}" לפתק? המשימה תוסר מהרשימה.`, 'העבר', () => {
      cancelRing(taskRingId(t.id));
      persist(tasks.filter((x) => x.id !== t.id));
      setEdit(null);
      onConvertToNote(t);
    });
  };

  // ---------- rows ----------
  const inList = (t: Task) => listId === 'all' || t.list === listId;
  const q = search.trim().toLowerCase();
  const matches = (t: Task) =>
    !q ||
    t.title.toLowerCase().includes(q) ||
    (t.notes ?? '').toLowerCase().includes(q) ||
    (t.subtasks ?? []).some((s) => s.title.toLowerCase().includes(q)) ||
    (t.contact?.name ?? '').toLowerCase().includes(q);

  const rows: Row[] = useMemo(() => {
    const visible = tasks.filter((t) => inList(t) && matches(t));
    const open = visible.filter((t) => !t.done);
    const out: Row[] = [];
    for (const key of SECTION_ORDER) {
      const list = open
        .filter((t) => sectionOf(t, today) === key)
        .sort((a, b) => Number(!!b.star) - Number(!!a.star) || a.order - b.order);
      if (!list.length) continue;
      out.push({ kind: 'header', key: `h-${key}`, title: SECTION_TITLES[key], count: list.length });
      for (const t of list) out.push({ kind: 'task', key: t.id, task: t });
    }
    const done = visible.filter((t) => t.done).sort((a, b) => (b.doneAt ?? 0) - (a.doneAt ?? 0));
    if (done.length) {
      out.push({ kind: 'header', key: 'h-done', title: `✓ בוצעו`, count: done.length });
      if (showDone) for (const t of done) out.push({ kind: 'task', key: t.id, task: t });
    }
    return out;
  }, [tasks, today, showDone, listId, q]); // eslint-disable-line react-hooks/exhaustive-deps

  const onDragEnd = ({ data }: { data: Row[] }) => {
    let i = 0;
    const orderMap = new Map<string, number>();
    for (const r of data) if (r.kind === 'task') orderMap.set(r.task.id, i++);
    persist(tasks.map((t) => (orderMap.has(t.id) ? { ...t, order: orderMap.get(t.id)! } : t)));
  };

  const renderRow = ({ item, drag, isActive }: RenderItemParams<Row>) => {
    if (item.kind === 'header') {
      const isDone = item.key === 'h-done';
      return (
        <View style={styles.taskHeaderRow}>
          <TouchableOpacity disabled={!isDone} onPress={() => setShowDone(!showDone)} style={styles.flex1}>
            <Text style={[styles.taskHeader, item.key === 'h-overdue' && styles.taskHeaderLate]}>
              {item.title} ({item.count}) {isDone ? (showDone ? '▾' : '◂') : ''}
            </Text>
          </TouchableOpacity>
          {isDone && showDone ? (
            <TouchableOpacity onPress={clearDone}>
              <Text style={styles.linkText}>נקה</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      );
    }
    const t = item.task;
    const subs = t.subtasks ?? [];
    const subsDone = subs.filter((s) => s.done).length;
    const area = t.areaId ? areas.find((a) => a.id === t.areaId) : undefined;
    const rep = hasRepeat(t) && !t.done;
    const onceToday = rep && doneThisTimeToday(t, today);
    return (
      <ReanimatedSwipeable
        friction={1.2}
        leftThreshold={40}
        rightThreshold={40}
        // physical directions (gesture-handler reports by movement, also in RTL):
        // finger to the right → red ✕ deletes at once (undo bar); finger to the left → green ✓ done
        renderLeftActions={() => (
          <View style={[styles.swipeAction, styles.swipeDelete]}>
            <Text style={styles.swipeText}>✕</Text>
          </View>
        )}
        renderRightActions={() => (
          <View style={[styles.swipeAction, styles.swipeDone]}>
            <Text style={styles.swipeText}>{t.done ? '↩' : '✓'}</Text>
          </View>
        )}
        onSwipeableOpen={(direction, sw) => {
          sw.close();
          if (direction === 'left') remove(t);
          else complete(t);
        }}
      >
        {/* opaque backing: while pressed the row fades, and the swipe buttons behind it must not show through */}
        <View style={{ backgroundColor: c.bg, borderRadius: 16 }}>
        <TouchableOpacity
          style={[styles.taskRow, isActive && styles.listRowActive]}
          activeOpacity={0.7}
          onPress={() => openEdit(t)}
          onLongPress={() => setMenuTask(t)}
          delayLongPress={350}
        >
          <TouchableOpacity
            onPress={() => complete(t)}
            hitSlop={10}
            style={[styles.checkbox, styles.taskCheckbox, (t.done || onceToday) && styles.checkboxOn]}
          >
            {t.done || onceToday ? <Feather name="check" size={16} color="#FFFFFF" /> : null}
          </TouchableOpacity>
          <View style={styles.flex1}>
            <Text style={[styles.taskTitle, t.done && styles.strike]} numberOfLines={2}>
              {t.title}
            </Text>
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <Text style={[styles.itemSub, { flexShrink: 1 }]} numberOfLines={1}>
              {[
                t.due && !t.done ? `📅 ${displayYMD(t.due)}` : '',
                t.reminder && !t.done ? `${t.reminderMode === 'silent' ? '🔕' : '🔔'} ${t.reminderTime}` : '',
                hasRepeat(t) ? `🔁 ${repeatSummary(t)}` : '',
                area ? `📍 ${area.label}` : '',
                subs.length ? `☑ ${subsDone}/${subs.length}` : '',
                t.docs?.length ? `📎 ${t.docs.length}` : '',
                t.contact ? `👤 ${t.contact.name}` : '',
                t.photos?.length ? `📷 ${t.photos.length}` : '',
                listId === 'all' && t.list ? `🗂 ${lists.find((l) => l.id === t.list)?.name ?? ''}` : '',
              ]
                .filter(Boolean)
                .join('  ')}
            </Text>
            {onceToday ? (
              <Text style={[styles.itemSub, { marginStart: 6 }]}>✓ בוצע היום</Text>
            ) : rep ? (
              <TouchableOpacity
                onPress={() => complete(t)}
                hitSlop={{ top: 10, bottom: 10, left: 6, right: 6 }}
                style={{
                  marginStart: 6,
                  paddingHorizontal: 8,
                  paddingVertical: 1,
                  borderRadius: 10,
                  backgroundColor: c.accentSoft,
                }}
              >
                <Text style={{ fontSize: 12, fontWeight: 'bold', color: c.onAccentSoft }}>✓ הפעם</Text>
              </TouchableOpacity>
            ) : null}
            </View>
            {!t.done && leave?.has(taskKey(t)) ? <Text style={styles.itemSub}>🚌 {leave.get(taskKey(t))}</Text> : null}
          </View>
          {t.contact && !t.done ? (
            <TouchableOpacity onPress={() => Linking.openURL(`tel:${t.contact!.phone}`)} hitSlop={8} style={{ paddingHorizontal: 4 }}>
              <Text style={styles.starText}>📞</Text>
            </TouchableOpacity>
          ) : null}
          <TouchableOpacity onPress={() => toggleStar(t)} hitSlop={10}>
            <Text style={[styles.starText, !t.star && styles.starOff]}>{t.star ? '⭐' : '☆'}</Text>
          </TouchableOpacity>
          {!t.done ? (
            <TouchableOpacity onLongPress={drag} delayLongPress={120} hitSlop={10} style={styles.dragHandle}>
              <Text style={styles.dragHandleText}>☰</Text>
            </TouchableOpacity>
          ) : null}
        </TouchableOpacity>
        </View>
      </ReanimatedSwipeable>
    );
  };

  /** Opens the map for the task being edited (at its own place, or near the current position). */
  const openPlaceMap = async () => {
    const own = areas.find((a) => a.id === edit?.areaId && a.taskOnly);
    let fallback: { lat: number; lon: number } | null = null;
    if (!own) {
      try {
        const last = await Location.getLastKnownPositionAsync();
        if (last) fallback = { lat: last.coords.latitude, lon: last.coords.longitude };
      } catch {
        // no position yet: the map starts at the center of Israel
      }
    }
    setPlaceMap({
      initial: own ? { lat: own.latitude, lon: own.longitude, radius: own.radiusMeters } : null,
      fallback,
    });
  };

  /** Short place name from the phone's own geocoder (free); falls back to a generic name. */
  const placeName = async (sel: MapSelection) => {
    try {
      const [r] = await Location.reverseGeocodeAsync({ latitude: sel.lat, longitude: sel.lon });
      const street = [r?.street, r?.streetNumber].filter(Boolean).join(' ');
      const name = [street || r?.name, r?.city].filter(Boolean).join(', ');
      if (name) return name;
    } catch {
      // offline or no result
    }
    return 'מקום שבחרתי';
  };

  const onPlaceSaved = async (sel: MapSelection) => {
    setPlaceMap(null);
    const label = await placeName(sel);
    const all = await loadAreas();
    const ownId = all.find((a) => a.id === edit?.areaId && a.taskOnly)?.id;
    const id = ownId ?? newId();
    const place: AlarmArea = {
      id,
      label,
      latitude: sel.lat,
      longitude: sel.lon,
      radiusMeters: sel.radius,
      enabled: false, // rings through its open task, not as a clock
      mode: 'every',
      taskOnly: true,
    };
    const next = ownId ? all.map((a) => (a.id === id ? place : a)) : [...all, place];
    await saveAreas(next);
    setAreas(next);
    setEdit((e) => (e ? { ...e, areaId: id } : e));
  };

  const chip = (label: string, active: boolean, onPress: () => void) => (
    <TouchableOpacity style={[styles.chip, styles.chipSpaced, active && styles.chipActive]} onPress={onPress}>
      <Text style={[styles.chipText, active && styles.chipTextActive]}>{label}</Text>
    </TouchableOpacity>
  );

  return (
    <View style={styles.flex1}>
      <DraggableFlatList
        data={rows}
        keyExtractor={(r) => r.key}
        renderItem={renderRow}
        onDragEnd={onDragEnd}
        contentContainerStyle={styles.deskContent}
        keyboardShouldPersistTaps="handled"
        ListHeaderComponent={
          <View>
            <View style={styles.cardHeaderRow}>
              <Text style={styles.sectionTitle}>משימות</Text>
              <View style={{ flexDirection: 'row', gap: 14 }}>
                {(
                  [
                    ['🔍', () => setSearchOpen(!searchOpen)],
                    ['📋', () => setTplOpen(true)],
                    ['📜', () => setHistoryOpen(true)],
                    ['⚙️', () => setSettingsOpen(true)],
                    ['📤', shareOpen],
                  ] as [string, () => void][]
                ).map(([icon, fn]) => (
                  <TouchableOpacity key={icon} onPress={fn} hitSlop={8}>
                    <Text style={{ fontSize: 19 }}>{icon}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.navChips} keyboardShouldPersistTaps="handled">
              {[{ id: 'all', name: 'הכל' }, ...lists].map((l) => (
                <TouchableOpacity
                  key={l.id}
                  style={[styles.chip, styles.chipSpaced, listId === l.id && styles.chipActive]}
                  onPress={() => setListId(l.id)}
                  onLongPress={() => l.id !== 'all' && setListMenu(l as TaskList)}
                >
                  <Text style={[styles.chipText, listId === l.id && styles.chipTextActive]}>
                    {l.name}
                    {l.id !== 'all' ? ` ${tasks.filter((t) => !t.done && t.list === l.id).length}` : ''}
                  </Text>
                </TouchableOpacity>
              ))}
              <TouchableOpacity style={[styles.chip, styles.chipSpaced]} onPress={() => setListForm({ id: null, name: '' })}>
                <Text style={styles.chipText}>+ רשימה</Text>
              </TouchableOpacity>
            </ScrollView>
            {searchOpen ? (
              <TextInput
                style={styles.input}
                placeholder="🔍 חיפוש במשימות..."
                placeholderTextColor={c.muted}
                value={search}
                onChangeText={setSearch}
                autoFocus
              />
            ) : null}
            <View style={styles.card}>
              <View style={styles.row}>
                <TextInput
                  style={[styles.input, styles.flex1, styles.noMargin]}
                  placeholder='משימה חדשה... (למשל "להתקשר לספק מחר ב-10")'
                  placeholderTextColor={c.muted}
                  value={quick}
                  onChangeText={setQuick}
                  onSubmitEditing={addQuick}
                  returnKeyType="done"
                  blurOnSubmit={false}
                />
                <TouchableOpacity style={styles.iconBtn} onPress={dictate} hitSlop={6}>
                  <Feather name="mic" size={20} color={c.text} />
                </TouchableOpacity>
                <TouchableOpacity style={styles.iconBtn} onPress={askAiTasks} hitSlop={6} disabled={aiBusy}>
                  {aiBusy ? <ActivityIndicator color={c.text} /> : <Text style={{ fontSize: 19 }}>✨</Text>}
                </TouchableOpacity>
                <TouchableOpacity style={styles.darkBtn} onPress={addQuick}>
                  <Text style={styles.whiteBtnText}>הוסף</Text>
                </TouchableOpacity>
              </View>
              {smartFound && parsed ? (
                <View style={[styles.row, { marginBottom: 6 }]}>
                  <Text style={[styles.itemSub, styles.flex1]}>
                    {parsed.unsure ? '❔ לא בטוח' : '✨ זוהה'}: {parsedLine(parsed)} · "{parsed.title}"
                  </Text>
                  <TouchableOpacity onPress={() => setSmartOff(true)} hitSlop={8}>
                    <Text style={styles.linkText}>✕ בלי זיהוי</Text>
                  </TouchableOpacity>
                </View>
              ) : null}
              <View style={styles.chipsWrapRow}>
                {chip('היום', quickDue === today, () => setQuickDue(quickDue === today ? undefined : today))}
                {chip('מחר', quickDue === addDays(today, 1), () =>
                  setQuickDue(quickDue === addDays(today, 1) ? undefined : addDays(today, 1))
                )}
                {chip(
                  quickDue && quickDue !== today && quickDue !== addDays(today, 1) ? `📅 ${displayYMD(quickDue)}` : '📅 תאריך',
                  !!quickDue && quickDue !== today && quickDue !== addDays(today, 1),
                  () => pickDate(quickDue, (d) => setQuickDue(d))
                )}
                {chip('⭐ חשוב', quickStar, () => setQuickStar(!quickStar))}
              </View>
              <Text style={styles.hintText}>
                לחיצה ארוכה על משימה פותחת תפריט. החלקה ימינה ✓, החלקה שמאלה ⏭ דחייה או 🗑️ מחיקה. לסידור, החזק את ☰ וגרור. לחיצה ארוכה על רשימה: שינוי שם או מחיקה.
              </Text>
            </View>
            <TouchableOpacity onPress={whatToday} disabled={!!aiWorking} style={{ alignSelf: 'flex-start', paddingVertical: 6, marginBottom: 4 }}>
              <Text style={styles.linkText}>{aiWorking || '✨ מה חשוב היום?'}</Text>
            </TouchableOpacity>
            <MeetingsCard active={active} />
            {rows.length === 0 ? <Text style={styles.emptyText}>אין משימות. כתוב משימה ולחץ "הוסף".</Text> : null}
          </View>
        }
      />

      {undo ? (
        <View style={styles.snackbar}>
          <Text style={styles.snackbarText}>{undo.msg}</Text>
          <TouchableOpacity onPress={doUndo} hitSlop={10}>
            <Text style={styles.snackbarUndo}>בטל</Text>
          </TouchableOpacity>
        </View>
      ) : null}

      {/* ✨ tasks understood by the AI – approve before adding */}
      <PopupShell
        visible={!!aiList}
        title="✨ המשימות שהבנתי"
        onClose={() => setAiList(null)}
        yellow={false}
        footer={
          aiList?.length ? (
            <TouchableOpacity style={styles.greenBtnWide} onPress={addAiTasks}>
              <Text style={styles.whiteBtnText}>➕ הוסף {aiList.length === 1 ? 'משימה' : `${aiList.length} משימות`}</Text>
            </TouchableOpacity>
          ) : undefined
        }
      >
        <Text style={styles.hintText}>בדוק שזה נכון. ✕ מוחק משימה מהרשימה. אחרי ההוספה אפשר לשנות כל משימה כרגיל.</Text>
        {(aiList ?? []).map((p, i) => (
          <View key={i} style={[styles.row, { alignItems: 'center', paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: c.borderSoft }]}>
            <View style={styles.flex1}>
              <Text style={styles.itemTitle}>{p.title}</Text>
              {aiLine(p) ? <Text style={styles.itemSub}>{aiLine(p)}</Text> : <Text style={styles.itemSub}>בלי תאריך</Text>}
            </View>
            <TouchableOpacity onPress={() => setAiList(aiList!.filter((_, k) => k !== i))} hitSlop={8} style={{ paddingHorizontal: 8 }}>
              <Text style={{ fontSize: 18, color: c.danger }}>✕</Text>
            </TouchableOpacity>
          </View>
        ))}
        {aiList && !aiList.length ? <Text style={styles.itemSub}>לא נשארו משימות.</Text> : null}
      </PopupShell>

      <PopupShell visible={!!menuTask} title={menuTask?.title ?? ''} onClose={() => setMenuTask(null)} yellow={false}>
        {menuTask ? (
          <>
            {(
              [
                ['✏️  עריכה', () => fromMenu(openEdit)],
                hasRepeat(menuTask) && !menuTask.done
                  ? [doneThisTimeToday(menuTask, today) ? '↩  בטל "בוצע הפעם"' : '✓  בוצע הפעם', () => fromMenu(complete)]
                  : [menuTask.done ? '↩  החזר לפתוחות' : '✓  סמן כבוצעה', () => fromMenu(complete)],
                ...(hasRepeat(menuTask) && !menuTask.done
                  ? ([
                      [
                        '⏹  הפסק את החזרה (סיים לגמרי)',
                        () =>
                          fromMenu((t) =>
                            confirm('הפסק את החזרה', `"${t.title}" לא תחזור יותר ותעבור ל"בוצעו".`, 'הפסק', () => stopRepeat(t))
                          ),
                      ],
                    ] as [string, () => void][])
                  : []),
                [menuTask.star ? '☆  הסר סימון חשוב' : '⭐  סמן כחשובה', () => fromMenu(toggleStar)],
                ['⏭  דחה', () => fromMenu(setSnooze)],
                ['📤  שיתוף (וואטסאפ ועוד)', () => fromMenu(shareOne)],
                ['✨  פרק לשלבים', () => fromMenu(splitTask)],
              ] as [string, () => void][]
            ).map(([label, fn]) => (
              <TouchableOpacity key={label} style={styles.menuItem} onPress={fn}>
                <Text style={styles.menuItemText}>{label}</Text>
              </TouchableOpacity>
            ))}
            <TouchableOpacity style={styles.menuItem} onPress={() => fromMenu(remove)}>
              <Text style={[styles.menuItemText, styles.menuItemDanger]}>🗑️  מחיקה</Text>
            </TouchableOpacity>
          </>
        ) : null}
      </PopupShell>

      <PopupShell
        visible={!!edit}
        title="משימה"
        onClose={() => setEdit(null)}
        yellow={false}
        actions={
          <TouchableOpacity style={styles.headerSaveBtn} onPress={saveEdit}>
            <Text style={styles.headerSaveText}>✓ שמור</Text>
          </TouchableOpacity>
        }
        footer={
          edit ? (
            <View style={styles.actionRow}>
              <TouchableOpacity style={styles.greenBtn} onPress={saveEdit}>
                <Text style={styles.whiteBtnText}>שמור</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.blueBtnFlex} onPress={toNote}>
                <Text style={styles.softBtnText}>→ לפתק</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.redBtn} onPress={deleteFromEdit}>
                <Text style={styles.dangerBtnText}>מחק</Text>
              </TouchableOpacity>
            </View>
          ) : null
        }
      >
        {edit ? (
          <>
            <TextInput
              style={styles.input}
              value={edit.title}
              onChangeText={(t) => setEdit({ ...edit, title: t })}
              placeholder="כותרת"
              placeholderTextColor={c.muted}
            />
            <TextInput
              style={[styles.input, styles.notesInput]}
              value={edit.notes ?? ''}
              onChangeText={(t) => setEdit({ ...edit, notes: t })}
              placeholder="פרטים (לא חובה)"
              placeholderTextColor={c.muted}
              multiline
            />
            {edit.docs?.length ? <Text style={styles.label}>📎 מסמכים מצורפים</Text> : null}
            <DocChips
              docs={edit.docs}
              onRemove={(d) => setEdit({ ...edit, docs: (edit.docs ?? []).filter((x) => x.uri !== d.uri) })}
            />
            <TouchableOpacity style={[styles.pickerBtnPlain, { marginTop: 8, marginBottom: 8 }]} onPress={scanToTask}>
              <Text style={styles.pickerBtnPlainText}>📄 סרוק מסמך וצרף למשימה</Text>
            </TouchableOpacity>
            <View style={styles.switchRowPlain}>
              <Text style={styles.label}>⭐ חשובה</Text>
              <Switch
                trackColor={{ false: c.switchOff, true: c.accent }}
                thumbColor="#FFFFFF" value={!!edit.star} onValueChange={(v) => setEdit({ ...edit, star: v })} />
            </View>

            <Text style={styles.label}>תאריך יעד (לא חובה)</Text>
            <View style={styles.row}>
              <TouchableOpacity
                style={[styles.pickerBtnPlain, styles.flex1]}
                onPress={() => pickDate(edit.due, (d) => setEdit({ ...edit, due: d }), false)}
              >
                <Text style={styles.pickerBtnPlainText}>📅 {edit.due ? displayYMD(edit.due) : 'בחר תאריך'}</Text>
              </TouchableOpacity>
              {edit.due ? (
                <TouchableOpacity onPress={() => setEdit({ ...edit, due: undefined })} hitSlop={8}>
                  <Text style={styles.linkText}>הסר</Text>
                </TouchableOpacity>
              ) : null}
            </View>

            <ReminderEditor
              value={{ ...reminder, date: reminder.enabled ? reminder.date : edit.due ?? today }}
              onChange={setReminder}
              allowRepeat={false}
            />

            <Text style={styles.label}>🔁 משימה חוזרת (לא חובה)</Text>
            <View style={styles.chipsWrapRow}>
              {chip('לא חוזרת', !hasRepeat(edit), () => setEdit({ ...edit, ...noRepeat }))}
              {chip('ימים בשבוע', !!edit.repeatDays?.length, () =>
                setEdit({ ...edit, ...noRepeat, repeatDays: [(parseYMD(edit.due ?? today) ?? new Date()).getDay()] })
              )}
              {chip('כל חודש', !!edit.repeatMonthDay, () =>
                setEdit({ ...edit, ...noRepeat, repeatMonthDay: (parseYMD(edit.due ?? today) ?? new Date()).getDate() })
              )}
              {chip('כל X ימים', !!edit.repeatEvery, () => setEdit({ ...edit, ...noRepeat, repeatEvery: 2 }))}
              {chip('כל שנה', !!edit.repeatYearDate, () => setEdit({ ...edit, ...noRepeat, repeatYearDate: yearDateOf(edit.due ?? today) }))}
            </View>
            {edit.repeatDays?.length ? (
              <View style={styles.daysRow}>
                {DAY_LETTERS.map((letter, d) => {
                  const on = (edit.repeatDays ?? []).includes(d);
                  return (
                    <TouchableOpacity
                      key={d}
                      style={[styles.dayChip, on && styles.dayChipOn]}
                      onPress={() =>
                        setEdit({
                          ...edit,
                          repeatDays: on
                            ? (edit.repeatDays ?? []).filter((x) => x !== d)
                            : [...(edit.repeatDays ?? []), d].sort(),
                        })
                      }
                    >
                      <Text style={[styles.dayChipText, on && styles.dayChipTextOn]}>{letter}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            ) : null}
            {edit.repeatMonthDay ? (
              <Stepper
                label={`ב-${edit.repeatMonthDay} בכל חודש`}
                onMinus={() => setEdit({ ...edit, repeatMonthDay: edit.repeatMonthDay! <= 1 ? 31 : edit.repeatMonthDay! - 1 })}
                onPlus={() => setEdit({ ...edit, repeatMonthDay: edit.repeatMonthDay! >= 31 ? 1 : edit.repeatMonthDay! + 1 })}
              />
            ) : null}
            {edit.repeatEvery ? (
              <Stepper
                label={repeatSummary({ repeatEvery: edit.repeatEvery })}
                onMinus={() => setEdit({ ...edit, repeatEvery: Math.max(1, edit.repeatEvery! - 1) })}
                onPlus={() => setEdit({ ...edit, repeatEvery: Math.min(365, edit.repeatEvery! + 1) })}
              />
            ) : null}
            {edit.repeatYearDate ? (
              <Text style={styles.hintText}>🔁 {repeatSummary({ repeatYearDate: edit.repeatYearDate })} – לפי התאריך של המשימה (📅 למעלה).</Text>
            ) : null}
            {hasRepeat(edit) ? (
              <Text style={styles.hintText}>
                אחרי סימון ✓ המשימה תחזור לבד בתאריך הבא. אפשר גם לכתוב בשורת ההוספה, למשל "לשלם ארנונה כל חודש ב-10".
              </Text>
            ) : null}

            <Text style={styles.label}>📍 הזכר לי כשאני מגיע ל... (לא חובה)</Text>
            {(() => {
              const own = areas.find((a) => a.id === edit.areaId && a.taskOnly);
              const shared = areas.filter((a) => !a.taskOnly);
              return (
                <>
                  <TouchableOpacity style={[styles.grayBtn, { alignItems: 'center', marginBottom: 6 }]} onPress={openPlaceMap}>
                    <Text style={styles.grayBtnText}>{own ? '🗺️ שנה את המקום במפה' : '🗺️ בחר מקום על המפה'}</Text>
                  </TouchableOpacity>
                  <View style={styles.chipsWrapRow}>
                    {chip('ללא', !edit.areaId, () => setEdit({ ...edit, areaId: undefined }))}
                    {own ? chip('📍 ' + own.label, true, openPlaceMap) : null}
                    {shared.map((a) => chip(a.label, edit.areaId === a.id, () => setEdit({ ...edit, areaId: a.id })))}
                  </View>
                  {edit.areaId ? (
                    <Text style={styles.hintText}>
                      {own ? `רדיוס ${own.radiusMeters >= 1000 ? (own.radiusMeters / 1000).toFixed(1).replace('.0', '') + ' ק"מ' : own.radiusMeters + ' מ\''} · ` : ''}
                      יצלצל עם שם המשימה כשתגיע, כל עוד היא לא סומנה ✓.
                    </Text>
                  ) : null}
                </>
              );
            })()}

            {lists.length ? (
              <>
                <Text style={styles.label}>🗂 רשימה</Text>
                <View style={styles.chipsWrapRow}>
                  {chip('ללא', !edit.list, () => setEdit({ ...edit, list: undefined }))}
                  {lists.map((l) => chip(l.name, edit.list === l.id, () => setEdit({ ...edit, list: l.id })))}
                </View>
              </>
            ) : null}

            <Text style={styles.label}>👤 איש קשר</Text>
            {edit.contact ? (
              <View style={styles.row}>
                <Text style={[styles.subtaskText, styles.flex1]}>
                  {edit.contact.name} · {edit.contact.phone}
                </Text>
                <TouchableOpacity onPress={() => Linking.openURL(`tel:${edit.contact!.phone}`)} hitSlop={6}>
                  <Text style={{ fontSize: 20 }}>📞</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => Linking.openURL(waLink(edit.contact!.phone))} hitSlop={6}>
                  <Text style={[styles.linkText, { fontSize: 15 }]}>WhatsApp</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => setEdit({ ...edit, contact: undefined })} hitSlop={8}>
                  <Text style={styles.removeX}>✕</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <>
                <TouchableOpacity style={[styles.pickerBtnPlain, { marginBottom: 8 }]} onPress={attachContact}>
                  <Text style={styles.pickerBtnPlainText}>👤 בחר איש קשר מהטלפון</Text>
                </TouchableOpacity>
                {phoneForm ? (
                  <>
                    <TextInput
                      style={styles.input}
                      value={phoneForm.phone}
                      onChangeText={(t) => setPhoneForm({ ...phoneForm, phone: t })}
                      placeholder="מספר טלפון"
                      placeholderTextColor={c.muted}
                      keyboardType="phone-pad"
                      autoFocus={!phoneForm.phone}
                    />
                    <TextInput
                      style={styles.input}
                      value={phoneForm.name}
                      onChangeText={(t) => setPhoneForm({ ...phoneForm, name: t })}
                      placeholder="שם (לא חובה)"
                      placeholderTextColor={c.muted}
                      onSubmitEditing={savePhoneForm}
                    />
                    <View style={[styles.row, { marginBottom: 8 }]}>
                      <TouchableOpacity style={[styles.pickerBtnPlain, styles.flex1]} onPress={savePhoneForm}>
                        <Text style={styles.pickerBtnPlainText}>✓ שמור</Text>
                      </TouchableOpacity>
                      <TouchableOpacity onPress={() => setPhoneForm(null)} hitSlop={8} style={{ paddingHorizontal: 8 }}>
                        <Text style={styles.removeX}>✕</Text>
                      </TouchableOpacity>
                    </View>
                  </>
                ) : (
                  <TouchableOpacity style={[styles.pickerBtnPlain, { marginBottom: 8 }]} onPress={openPhoneForm}>
                    <Text style={styles.pickerBtnPlainText}>📋 הדבק או הקלד מספר</Text>
                  </TouchableOpacity>
                )}
              </>
            )}

            <Text style={styles.label}>📷 תמונות</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 8 }}>
              {(edit.photos ?? []).map((u) => (
                <TouchableOpacity
                  key={u}
                  onPress={() => setPhoto(u)}
                  onLongPress={() =>
                    confirm('הסרת תמונה', 'להסיר את התמונה מהמשימה?', 'הסר', () => {
                      setEdit((e) => (e ? { ...e, photos: (e.photos ?? []).filter((x) => x !== u) } : e));
                      FileSystem.deleteAsync(u, { idempotent: true }).catch(() => {});
                    })
                  }
                >
                  <Image source={{ uri: u }} style={{ width: 72, height: 72, borderRadius: 10, marginEnd: 8 }} />
                </TouchableOpacity>
              ))}
              <TouchableOpacity style={[styles.pickerBtnPlain, { marginEnd: 8, justifyContent: 'center' }]} onPress={() => addPhoto(true)}>
                <Text style={styles.pickerBtnPlainText}>📷 צלם</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.pickerBtnPlain, { justifyContent: 'center' }]} onPress={() => addPhoto(false)}>
                <Text style={styles.pickerBtnPlainText}>🖼️ מהגלריה</Text>
              </TouchableOpacity>
            </ScrollView>

            <Text style={styles.label}>☑ תת-משימות</Text>
            {(edit.subtasks ?? []).map((s) => (
              <View key={s.id} style={styles.subtaskRow}>
                <TouchableOpacity
                  onPress={() =>
                    setEdit({
                      ...edit,
                      subtasks: (edit.subtasks ?? []).map((x) => (x.id === s.id ? { ...x, done: !x.done } : x)),
                    })
                  }
                  style={[styles.checkbox, styles.taskCheckbox, s.done && styles.checkboxOn]}
                >
                  {s.done ? <Feather name="check" size={16} color="#FFFFFF" /> : null}
                </TouchableOpacity>
                <Text style={[styles.flex1, styles.subtaskText, s.done && styles.strike]}>{s.title}</Text>
                <TouchableOpacity
                  onPress={() => setEdit({ ...edit, subtasks: (edit.subtasks ?? []).filter((x) => x.id !== s.id) })}
                  hitSlop={8}
                >
                  <Text style={styles.removeX}>✕</Text>
                </TouchableOpacity>
              </View>
            ))}
            <View style={styles.row}>
              <TextInput
                style={[styles.input, styles.flex1, styles.noMargin]}
                placeholder="שלב חדש..."
                placeholderTextColor={c.muted}
                value={newSub}
                onChangeText={setNewSub}
                onSubmitEditing={() => {
                  if (!newSub.trim()) return;
                  setEdit({ ...edit, subtasks: [...(edit.subtasks ?? []), { id: newId(), title: newSub.trim(), done: false }] });
                  setNewSub('');
                }}
                blurOnSubmit={false}
              />
              <TouchableOpacity
                style={styles.grayBtn}
                onPress={() => {
                  if (!newSub.trim()) return;
                  setEdit({ ...edit, subtasks: [...(edit.subtasks ?? []), { id: newId(), title: newSub.trim(), done: false }] });
                  setNewSub('');
                }}
              >
                <Text style={styles.grayBtnText}>+</Text>
              </TouchableOpacity>
            </View>

          </>
        ) : null}
      </PopupShell>

      {placeMap ? (
        <MapPicker
          visible
          initial={placeMap.initial}
          fallbackCenter={placeMap.fallback}
          onClose={() => setPlaceMap(null)}
          onSave={onPlaceSaved}
        />
      ) : null}

      {/* snooze */}
      <PopupShell visible={!!snooze} title={`⏭ לדחות את "${snooze?.title ?? ''}"`} onClose={() => setSnooze(null)} yellow={false}>
        {snooze ? (
          <>
            {(
              [
                ['מחר', addDays(today, 1)],
                ['בעוד 3 ימים', addDays(today, 3)],
                ['בעוד שבוע', addDays(today, 7)],
                ['בעוד חודש', addDays(today, 30)],
              ] as [string, string][]
            ).map(([label, d]) => (
              <TouchableOpacity key={label} style={styles.menuItem} onPress={() => doSnooze(snooze, d)}>
                <Text style={styles.menuItemText}>
                  {label} · {displayYMD(d)}
                </Text>
              </TouchableOpacity>
            ))}
            <TouchableOpacity style={styles.menuItem} onPress={() => pickDate(snooze.due, (d) => doSnooze(snooze, d))}>
              <Text style={styles.menuItemText}>📅 בחר תאריך…</Text>
            </TouchableOpacity>
          </>
        ) : null}
      </PopupShell>

      {/* list create / rename */}
      <PopupShell visible={!!listForm} title={listForm?.id ? 'שינוי שם רשימה' : 'רשימה חדשה'} onClose={() => setListForm(null)} yellow={false}>
        {listForm ? (
          <>
            <TextInput
              style={styles.input}
              value={listForm.name}
              onChangeText={(t) => setListForm({ ...listForm, name: t })}
              placeholder="למשל: בית, עבודה, קניות"
              placeholderTextColor={c.muted}
              autoFocus
              onSubmitEditing={saveList}
            />
            <TouchableOpacity style={styles.greenBtnWide} onPress={saveList}>
              <Text style={styles.whiteBtnText}>שמור</Text>
            </TouchableOpacity>
          </>
        ) : null}
      </PopupShell>

      <PopupShell visible={!!listMenu} title={listMenu?.name ?? ''} onClose={() => setListMenu(null)} yellow={false}>
        <TouchableOpacity
          style={styles.menuItem}
          onPress={() => {
            const l = listMenu;
            setListMenu(null);
            if (l) setListForm({ id: l.id, name: l.name });
          }}
        >
          <Text style={styles.menuItemText}>✏️  שינוי שם</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.menuItem}
          onPress={() => {
            const l = listMenu;
            setListMenu(null);
            if (l) deleteList(l);
          }}
        >
          <Text style={[styles.menuItemText, styles.menuItemDanger]}>🗑️  מחיקת הרשימה</Text>
        </TouchableOpacity>
      </PopupShell>

      {/* templates */}
      <PopupShell visible={tplOpen} title="📋 תבניות" onClose={() => { setTplOpen(false); setTplForm(null); }} yellow={false}>
        {tplForm ? (
          <>
            <TextInput
              style={styles.input}
              value={tplForm.name}
              onChangeText={(t) => setTplForm({ ...tplForm, name: t })}
              placeholder="שם התבנית (למשל: אריזה לטיול)"
              placeholderTextColor={c.muted}
            />
            <TextInput
              style={[styles.input, styles.notesInput, { minHeight: 140 }]}
              value={tplForm.items}
              onChangeText={(t) => setTplForm({ ...tplForm, items: t })}
              placeholder={'משימה בכל שורה'}
              placeholderTextColor={c.muted}
              multiline
            />
            <TouchableOpacity
              style={styles.greenBtnWide}
              onPress={() =>
                saveTemplate(
                  tplForm.name,
                  tplForm.items.split('\n').map((x) => x.trim()).filter(Boolean)
                )
              }
            >
              <Text style={styles.whiteBtnText}>שמור תבנית</Text>
            </TouchableOpacity>
          </>
        ) : (
          <>
            {templates.length === 0 ? <Text style={styles.hintText}>אין עדיין תבניות.</Text> : null}
            {templates.map((tpl) => (
              <TouchableOpacity key={tpl.id} style={styles.menuItem} onPress={() => useTemplate(tpl)} onLongPress={() => deleteTemplate(tpl)}>
                <Text style={styles.menuItemText}>
                  📋  {tpl.name} ({tpl.items.length})
                </Text>
              </TouchableOpacity>
            ))}
            {templates.length ? (
              <Text style={styles.hintText}>לחיצה מוסיפה את כל המשימות{listId !== 'all' ? ' לרשימה הנוכחית' : ''}. לחיצה ארוכה מוחקת.</Text>
            ) : null}
            <TouchableOpacity style={styles.menuItem} onPress={() => setTplForm({ name: '', items: '' })}>
              <Text style={styles.menuItemText}>➕  תבנית חדשה</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.menuItem}
              onPress={() => {
                const open = tasks.filter((t) => !t.done && inList(t));
                if (!open.length) return;
                setTplForm({
                  name: listId === 'all' ? '' : lists.find((l) => l.id === listId)?.name ?? '',
                  items: open.map((t) => t.title).join('\n'),
                });
              }}
            >
              <Text style={styles.menuItemText}>💾  צור תבנית מהמשימות הפתוחות</Text>
            </TouchableOpacity>
          </>
        )}
      </PopupShell>

      {/* history */}
      <PopupShell visible={historyOpen} title="📜 היסטוריה" onClose={() => setHistoryOpen(false)} yellow={false}>
        {(() => {
          const done = tasks
            .filter((t) => t.done && t.doneAt && inList(t))
            .sort((a, b) => (b.doneAt ?? 0) - (a.doneAt ?? 0));
          if (!done.length) return <Text style={styles.hintText}>עוד אין משימות שבוצעו.</Text>;
          const groups: { day: string; items: Task[] }[] = [];
          for (const t of done) {
            const day = localDateString(new Date(t.doneAt!));
            const g = groups[groups.length - 1];
            if (g && g.day === day) g.items.push(t);
            else groups.push({ day, items: [t] });
          }
          return groups.map((g) => (
            <View key={g.day} style={{ marginBottom: 10 }}>
              <Text style={styles.label}>
                {g.day === today ? 'היום' : displayYMD(g.day)} · {g.items.length}
              </Text>
              {g.items.map((t) => (
                <Text key={t.id} style={[styles.subtaskText, { marginBottom: 4 }]}>
                  ✓ {t.title}
                </Text>
              ))}
            </View>
          ));
        })()}
        <Text style={styles.hintText}>נשמרת שנה אחורה.</Text>
      </PopupShell>

      {/* settings */}
      <PopupShell visible={settingsOpen} title="⚙️ הגדרות משימות" onClose={() => setSettingsOpen(false)} yellow={false}>
        <View style={styles.switchRowPlain}>
          <Text style={styles.label}>☀️ סיכום בוקר</Text>
          <Switch
            trackColor={{ false: c.switchOff, true: c.accent }}
            thumbColor="#FFFFFF"
            value={morning.enabled}
            onValueChange={(v) => {
              const m = { ...morning, enabled: v };
              setMorning(m);
              saveMorning(m);
            }}
          />
        </View>
        {morning.enabled ? (
          <TouchableOpacity
            style={styles.pickerBtnPlain}
            onPress={() => {
              const [h, m] = parseHHMM(morning.time);
              pickTimeWheels(h, m, (hh, mm) => {
                const next = { ...morning, time: hhmm(hh, mm) };
                setMorning(next);
                saveMorning(next);
              });
            }}
          >
            <Text style={styles.pickerBtnPlainText}>🕒 {morning.time}</Text>
          </TouchableOpacity>
        ) : null}
        {morning.enabled ? (
          <>
            <Text style={[styles.label, { marginTop: 10 }]}>📊 סיכום שבועי (בתוך סיכום הבוקר)</Text>
            <View style={styles.chipsWrapRow}>
              {[...['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'ש׳'].map((l, i) => ({ l: `יום ${l}`, v: i })), { l: 'בלי', v: -1 }].map(({ l, v }) => {
                const on = (morning.weeklyDay ?? 0) === v;
                return (
                  <TouchableOpacity
                    key={v}
                    style={[styles.chip, styles.chipSpaced, on && styles.chipActive]}
                    onPress={() => {
                      const next = { ...morning, weeklyDay: v };
                      setMorning(next);
                      saveMorning(next);
                    }}
                  >
                    <Text style={[styles.chipText, on && styles.chipTextActive]}>{l}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </>
        ) : null}
        <Text style={styles.hintText}>
          התראה בכל בוקר עם המשימות של היום, מה שבאיחור, הפגישות מהיומן (אם הופעל למטה), ומסמכים שתוקפם מסתיים בשבועיים הקרובים. ביום בלי כל אלה לא תגיע התראה.
        </Text>
        <CalendarSettings />
      </PopupShell>

      <Modal visible={!!photo} transparent animationType="fade" onRequestClose={() => setPhoto(null)}>
        <TouchableOpacity activeOpacity={1} style={{ flex: 1, backgroundColor: '#000', justifyContent: 'center' }} onPress={() => setPhoto(null)}>
          {photo ? <Image source={{ uri: photo }} style={{ width: '100%', height: '85%' }} resizeMode="contain" /> : null}
        </TouchableOpacity>
      </Modal>
      {saver.element}
    </View>
  );
}

function Stepper({ label, onMinus, onPlus }: { label: string; onMinus: () => void; onPlus: () => void }) {
  const styles = useAppStyles();
  return (
    <View style={[styles.row, { justifyContent: 'center', marginVertical: 8 }]}>
      <TouchableOpacity style={[styles.dayChip, { width: 44 }]} onPress={onPlus} hitSlop={6}>
        <Text style={styles.dayChipText}>+</Text>
      </TouchableOpacity>
      <Text style={[styles.label, { marginHorizontal: 14, marginTop: 0, marginBottom: 0 }]}>{label}</Text>
      <TouchableOpacity style={[styles.dayChip, { width: 44 }]} onPress={onMinus} hitSlop={6}>
        <Text style={styles.dayChipText}>−</Text>
      </TouchableOpacity>
    </View>
  );
}

export default React.memo(TasksTab);
