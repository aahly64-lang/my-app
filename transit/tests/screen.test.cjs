// Run from the staged preview. Use the real screen + SQL on the bundled snapshot.
// Stub the native bridge only. This is not a test of Android layout or permissions.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const React = require('react');
const { act, create } = require('react-test-renderer');
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const storage = new Map();
let gpsQueries = 0;
let permissionChecks = 0;
let gpsAllowed = false;
let gpsEnabled = true;
let fix = { latitude: 31.787569, longitude: 35.203469, accuracy: 9 };
let pendingFix;
let picker;
const opened = [];
let mapFailure = false;
const reminders = new Map();
let updateResult = 'same';
const refreshLog = [];
const probeLog = [];
let probeResult = { kind: "new", modified: 1797638400000 };
const stubs = {
  'expo-file-system': {},
  'expo-sharing': {},
  'react-native-maps': {
    __esModule: true,
    default: 'MapView',
    PROVIDER_GOOGLE: 'google',
    Marker: 'Marker',
    Circle: 'Circle',
    Polyline: 'Polyline',
  },
  'expo-notifications': {
    AndroidImportance: { HIGH: 4 },
    SchedulableTriggerInputTypes: { DATE: 'date' },
    setNotificationChannelAsync: async () => {},
    requestPermissionsAsync: async () => ({ granted: true }),
    scheduleNotificationAsync: async (x) => {
      reminders.set(x.identifier, x);
      return x.identifier;
    },
    getAllScheduledNotificationsAsync: async () => [...reminders.values()],
    cancelScheduledNotificationAsync: async (id) => reminders.delete(id),
  },
  'react-native': {
    NativeModules: {
      ScheduleUpdates: {
        probe: async (name) => { probeLog.push(name); return probeResult; },
        refresh: async (name, automatic) => {
          refreshLog.push([name, automatic]);
          if (updateResult === 'invalid') throw { code: 'invalid' };
          return updateResult;
        },
        progress: async () => '',
        stop: () => {},
        rollback: async (base) => base,
      },
    },
    Linking: {
      openURL: async (url) => {
        if (mapFailure) throw Error('No maps');
        opened.push(url);
      },
    },
    Pressable: 'Pressable',
    ScrollView: 'ScrollView',
    Text: 'Text',
    View: 'View',
    Modal: 'Modal',
    useWindowDimensions: () => ({ height: 800, width: 400 }),
    TextInput: 'TextInput',
    ActivityIndicator: 'ActivityIndicator',
    StyleSheet: { create: (x) => x, hairlineWidth: 1 },
    BackHandler: { addEventListener: () => ({ remove() {} }) },
    Keyboard: { dismiss() {}, addListener: () => ({ remove() {} }) },
    AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) },
  },
  '@expo/vector-icons/Feather': 'Feather',
  '@expo/vector-icons/MaterialCommunityIcons': 'MaterialIcon',
  '@react-native-community/datetimepicker': {
    DateTimePickerAndroid: {
      open(args) {
        picker = args;
      },
    },
  },

  '@react-native-async-storage/async-storage': {
    getItem: async (k) => storage.get(k),
    setItem: async (k, v) => storage.set(k, v),
  },
  'expo-location': {
    geocodeAsync: async () => [fix],
    reverseGeocodeAsync: async () => [{ street: 'יפו', streetNumber: '1', city: 'ירושלים' }],
    getLastKnownPositionAsync: async () => null,
    watchPositionAsync: async (_, cb) => {
      gpsQueries++;
      if (pendingFix) cb({ ...(await pendingFix), timestamp: Date.now() });
      else cb({ coords: fix, timestamp: Date.now() });
      return { remove() {} };
    },
    Accuracy: { High: 4, Balanced: 3 },
    hasServicesEnabledAsync: async () => gpsEnabled,
    requestForegroundPermissionsAsync: async () => {
      permissionChecks++;
      return { granted: gpsAllowed, canAskAgain: false };
    },
    getCurrentPositionAsync: async () => {
      gpsQueries++;
      if (!gpsAllowed) throw Error('GPS denied');
      if (pendingFix) return { ...(await pendingFix), timestamp: Date.now() };
      return { coords: fix, timestamp: Date.now() };
    },
  },
  react: React,
};
// No test may reach the real service.
let liveAnswer = async () => { throw Object.assign(Error('503'), { code: '503' }); };
const liveAsked = [];
stubs['react-native'].NativeModules.LiveBuses = {
  vehicles: (routes) => {
    liveAsked.push(routes.split(','));
    return liveAnswer(routes);
  },
};
globalThis.fetch = () => { throw Error('Unexpected request'); };
const cache = new Map();
function load(file) {
  if (cache.has(file)) return cache.get(file);
  const src = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    fileName: file,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.React,
      esModuleInterop: true,
    },
  }).outputText;
  const exports = {};
  const resolve = (name) => {
    if (Object.hasOwn(stubs, name)) return stubs[name];
    if (!name.startsWith('.')) throw Error('Unexpected dependency ' + name);
    const target = path.resolve(path.dirname(file), name + '.ts');
    return load(fs.existsSync(target) ? target : target + 'x');
  };
  new Function('require', 'exports', src)(resolve, exports);
  cache.set(file, exports);
  return exports;
}
test('Search, favorite, plan, inspect direction and deny GPS', async (t) => {
  const rn = stubs['react-native'];
  rn.Platform = { OS: 'android' };
  let prompts = 0;
  rn.PermissionsAndroid = {
    check: async () => gpsAllowed,
    requestMultiple: async (permissions) => {
      prompts++;
      return Object.fromEntries(permissions.map((p) => [p, gpsAllowed ? 'granted' : 'never_ask_again']));
    },
  };
  rn.NativeModules.TransitPosition = {
    permissionLevel: async () => {
      permissionChecks++;
      return gpsAllowed ? 'fine' : 'none';
    },
    servicesEnabled: async () => gpsEnabled,
    locate: async () => null,
    cancel: () => {},
  };
  t.after(() => {
    delete rn.Platform;
    delete rn.PermissionsAndroid;
    delete rn.NativeModules.TransitPosition;
  });
  const d = new DatabaseSync('israel.db', { readOnly: true });
  const db = { getAllAsync: async (sql, ...values) => d.prepare(sql).all(...values) };
  const { firstDay } = d.prepare('SELECT firstDay FROM meta').get();
  let start = Date.parse(firstDay + 'T04:00:00Z');
  while (new Date(start).getUTCDay() !== 0) start += 86400000;
  const previous = Date.now;
  Date.now = () => start;
  let tree;
  t.after(() => {
    if (tree) act(() => tree.unmount());
    Date.now = previous;
    d.close();
  });
  const Pane = load(path.resolve('transit/src/TransitPane.tsx')).default;
  const mount = () =>
    act(() => {
      tree = create(React.createElement(Pane, { db }));
    });
  const content = (el) => (typeof el === 'string' ? el : el.children.map(content).join(''));
  const contains = (phrase) => content(tree.root).includes(phrase);
  async function waitFor(phrase) {
    for (let i = 0; i < 50; i++) {
      if (contains(phrase)) return;
      await act(async () => delay(25));
    }
    assert.fail('Missing ' + phrase + ' in ' + content(tree.root).slice(0, 520));
  }
  async function press(phrase) {
    await waitFor(phrase);
    const buttons = tree.root.findAllByType('Pressable');
    const el = buttons.find((e) => content(e) === phrase) ?? buttons.find((e) => content(e).includes(phrase));
    assert.ok(el, phrase + ' should be actionable');
    await act(async () => {
      await el.props.onPress();
    });
  }
  const buttons = () => tree.root.findAllByType('Pressable');
  const labels = () => buttons().map((e) => e.props.accessibilityLabel ?? '');
  const cards = () => labels().filter((s) => s.startsWith('יציאה '));
  const tapLabel = async (prefix, part = '') => {
    for (let i = 0; i < 60; i++) {
      const el = buttons().find(
        (e) => e.props.accessibilityLabel?.startsWith(prefix) && e.props.accessibilityLabel.includes(part),
      );
      if (el) {
        await act(async () => {
          await el.props.onPress();
        });
        return;
      }
      await act(async () => delay(25));
    }
    assert.fail(
      'Missing button ' +
        prefix +
        ' ' +
        part +
        ' in ' +
        labels().join('/').slice(0, 750) +
        ' ' +
        content(tree.root).slice(0, 300),
    );
  };
  const edit = () => tapLabel('עריכת חיפוש');
  const filter = async (label) => {
    await tapLabel('סינון מסלולים');
    await press(label);
  };
  const submit = () => press('הצגת מסלולים');
  async function type(value) {
    await act(async () => tree.root.findByType('TextInput').props.onChangeText(value));
  }
  async function pickDateTime(mode, value) {
    const control = tree.root
      .findAllByType('Pressable')
      .find(
        (e) => e.props.accessibilityLabel === (mode === 'date' ? 'בחירת תאריך יציאה' : 'בחירת שעת יציאה'),
      );
    assert.ok(control, 'picker is accessible for ' + mode);
    picker = null;
    await act(async () => control.props.onPress());
    assert.equal(picker.mode, mode);
    assert.equal(picker.timeZoneName, 'Asia/Jerusalem');
    if (mode === 'time') assert.equal(picker.is24Hour, true);
    await act(async () => picker.onChange({ type: value ? 'set' : 'dismissed' }, value));
  }
  mount();
  await press('תחנות');
  await type('63566');
  await press('מסוף בית אל');
  await waitFor('בנייני האומה');
  await press('שמירה');
  await waitFor('שמור');
  assert.equal(storage.size, 1);
  const editor = (label) => {
    const inputs = tree.root.findAllByType('TextInput');
    assert.equal(inputs.length, 1);
    assert.equal(inputs[0].props.accessibilityLabel, 'חיפוש תחנת ' + label);
    assert.equal(inputs[0].props.autoFocus, true);
  };
  const closed = () => assert.equal(tree.root.findAllByType('TextInput').length, 0);
  await press('מסלול מכאן');
  editor('יעד');
  await press('ביטול');
  closed();
  await waitFor('מתי יוצאים?');
  await pickDateTime('date', new Date(start + 86400000));
  assert.ok(picker.minimumDate && picker.maximumDate);
  await pickDateTime('time', new Date(start + 86400000 + (94 * 60 + 48) * 1000));
  const local = load(path.resolve('transit/src/queries.ts'));
  const chosen = local.clock(start / 1000 + 86400 + 94 * 60);
  await waitFor(chosen);
  await pickDateTime('time', null);
  assert.equal(picker.value.getSeconds(), 0);
  assert.ok(contains(chosen));
  await press('חיפוש תחנת יעד');
  editor('יעד');
  await type('4218');
  await press('בנייני האומה');
  await waitFor('נסיעה ישירה');
  assert.ok(contains(chosen) && !contains('מתי יוצאים?'));
  closed();
  await tapLabel('עריכת מוצא');
  editor('מוצא');
  await type('4218');
  await press('תחנה 4218');
  await waitFor('יש לבחור שתי תחנות שונות');
  await press('ביטול');
  closed();
  const intact = () =>
    assert.ok(
      contains(chosen) &&
        labels().some((l) => l.endsWith('63566')) &&
        labels().some((l) => l.endsWith('4218')),
    );
  intact();
  await tapLabel('עריכת יעד');
  editor('יעד');
  await type('123');
  await press('ביטול');
  intact();
  await tapLabel('היפוך כיוון');
  await tapLabel('עריכת מוצא', '4218');
  editor('מוצא');
  await press('ביטול');
  await tapLabel('היפוך כיוון');
  await edit();
  await press('עכשיו');
  await waitFor(local.clock(start / 1000));
  await press('ישיר בלבד');
  await submit();
  await waitFor('נסיעה ישירה');
  await tapLabel('יציאה ', 'קו 140');
  await tapLabel('זמני נסיעה · קו 140');
  await waitFor('אין עלייה רגילה');
  await press('חזרה');
  await press('קווים');
  await type('140 בית אל');
  await press('בנייני האומה');
  await waitFor('תחנות לפי סדר הנסיעה');
  await press('חזרה');
  act(() => tree.unmount());
  mount();
  await waitFor('מסוף בית אל');
  await press('מסלול');
  closed();
  await press('חיפוש תחנת מוצא');
  editor('מוצא');
  await type('63566');
  await press('תחנה 63566');
  editor('יעד');
  assert.equal(tree.root.findByType('TextInput').props.value, '');
  await type('4218');
  await press('תחנה 4218');
  closed();
  await waitFor('נסיעה ישירה');
  await press('תחנות');
  await press('תחנות קרובות');
  await waitFor('אין הרשאת מיקום');
  assert.equal(gpsQueries, 0);
  await press('רכבת ישראל');
  await type('סבידור');
  await press('תחנה 17038');
  await waitFor('הגעות לתחנה');
  await waitFor('שורה בלי סימון');
  await waitFor('בעוד ');
  await pickDateTime('time', new Date(start + 3600000));
  await waitFor('לכיוון');
  assert.ok(!contains('בעוד '), 'a fixed search has no countdown from an arbitrary hour');
  await press('עכשיו');
  await waitFor('בעוד ');
  await press('תחנות');
  await press('רכבת קלה');
  await type('יפו מרכז');
  await waitFor('לכיוון נווה יעקב');
  await press('כרמלית');
  await type('מסדה');
  await press('תחנה 17304');
  await waitFor('הגעות לתחנה');
  await press('קווים');
  await press('רכבת ישראל');
  await type('726');
  await press('726');
  await waitFor('תחנות לפי סדר הנסיעה');
  await waitFor('זמני הרכבת');
  await waitFor('09:26');
  await waitFor('10:07');
  await press('חזרה');
  act(() => tree.unmount());
  mount();
  await press('מסלול');
  await press('חיפוש תחנת מוצא');
  await type('63566');
  await press('תחנה 63566');
  await press('רכבת ישראל');
  await type('סבידור');
  await press('תחנה 17038');
  await waitFor('יציאות מ־');
  assert.equal(cards().length, 12);
  assert.ok(!contains('זמני הרכבת'));
  await press('עוד מסלולים');
  assert.ok(cards().length > 12);
  assert.ok(cards().every((v, i) => !i || v.slice(6, 11) >= cards()[i - 1].slice(6, 11)));
  for (const order of ['הגעה מוקדמת', 'פחות הליכה', 'משך הנסיעה', 'פחות החלפות', 'שעת יציאה']) {
    await tapLabel('מיון מסלולים');
    await press(order);
    assert.ok(contains(order));
  }
  await tapLabel('יציאה ', 'רכבת ');
  await waitFor('יצחק נבון');
  assert.ok(!contains('Google Maps') && !contains('הליכה להחלפה'));
  await tapLabel('הליכה להחלפה');
  await waitFor('הליכה להחלפה');
  assert.ok(contains('רכבת ישראל') && contains('לרציף'));
  assert.equal(labels().filter((l) => l.includes('Google Maps')).length, 1);
  assert.equal(opened.length, 0);
  const link = tree.root
    .findAllByType('Pressable')
    .find((e) => e.props.accessibilityLabel?.endsWith('לתחנה 17118'));
  assert.ok(link);
  await act(async () => link.props.onPress());
  const url = new URL(opened[0]);
  assert.equal(url.searchParams.get('travelmode'), 'walking');
  assert.equal(url.searchParams.get('destination'), '31.788062,35.202545');
  mapFailure = true;
  await act(async () => link.props.onPress());
  await waitFor('לא ניתן לפתוח מפות');
  mapFailure = false;
  await tapLabel('הליכה להחלפה');
  assert.ok(!contains('Google Maps'));
  await tapLabel('יציאה ', 'רכבת ');
  assert.ok(!contains('זמני הרכבת'));
  await edit();
  await press('הליכה');
  await press('ללא הליכה');
  await submit();
  await waitFor('אפשר לאפשר הליכה');
  assert.ok(!contains('הליכה להחלפה'));
  await edit();
  await press('ללא הליכה');
  await press('נינוחה');
  await pickDateTime('time', new Date(start + 7200000));
  await submit();
  await filter('עם רכבת');
  await waitFor('יציאות מ־');
  await filter('רכבת ישראל');
  await tapLabel('יציאה ', 'רכבת 726');
  assert.ok(cards().every((l) => l.includes('רכבת ')));
  await waitFor('רכבת 726');
  await waitFor('09:26');
  await waitFor('10:07');
  await tapLabel('הליכה להחלפה');
  await waitFor('הליכה להחלפה');
  await press('זמני הרכבת');
  await waitFor('תחנות לפי סדר הנסיעה');
  await waitFor('09:46');
  await waitFor('10:02');
  await press('חזרה');
  await waitFor('יציאות מ־');
  assert.ok(cards().some((l) => l.includes('רכבת 726')));
  await filter('ישיר בלבד');
  await waitFor('אין נסיעה ישירה');
  assert.equal(cards().length, 0);
  await filter('ישיר בלבד');
  await waitFor('יציאות מ־');
  await filter('כל המסלולים');
  await waitFor('יציאות מ־');
  assert.ok(cards().some((l) => l.includes('רכבת 726')));
  const before = JSON.stringify([...storage]);
  await edit();
  await press('המיקום שלי');
  await waitFor('אין הרשאת מיקום');
  assert.ok(contains('63566') && contains('17038') && contains('הרשאות האפליקציה'));
  assert.equal(gpsQueries, 0);
  const deniedPrompts = prompts;
  await press('אבחון מיקום');
  await waitFor('יש לאשר גישה בהגדרות האפליקציה');
  await waitFor('אין הרשאה');
  assert.equal(prompts, deniedPrompts);
  await press('סגירה');
  gpsAllowed = true;
  gpsEnabled = false;
  await press('המיקום שלי');
  await waitFor('שירותי המיקום כבויים');
  assert.equal(gpsQueries, 0);
  gpsEnabled = true;
  await press('המיקום שלי');
  await waitFor('יציאות מ־');
  await tapLabel('יציאה ', 'רכבת ');
  await waitFor('יצחק נבון');
  await waitFor('יפו 1, ירושלים');
  assert.ok(labels().some((l) => l.startsWith('עריכת מוצא') && l.includes('יפו 1, ירושלים')));
  assert.equal(gpsQueries, 1);
  assert.equal(prompts, deniedPrompts);
  await edit();
  await waitFor('מיקום חד־פעמי');
  assert.ok(contains('17038') && !contains('מסוף בית אל · 63566'));
  await press('הליכה נינוחה');
  await press('ללא הליכה');
  await submit();
  await waitFor('אפשר הליכה');
  await press('אפשר הליכה');
  await waitFor('יציאות מ־');
  await tapLabel('היפוך כיוון');
  assert.ok(labels().some((l) => l.startsWith('עריכת יעד') && l.includes('המיקום שלי')));
  await tapLabel('היפוך כיוון');
  await edit();
  const oldFix = fix;
  fix = { latitude: 0, longitude: 0, accuracy: 20 };
  await press('עדכון מיקום');
  await waitFor('לא נמצאה תחנת עלייה');
  assert.ok(contains('דיוק כ־9 מ׳'));
  fix = { latitude: 32.073346, longitude: 34.793256, accuracy: 5 };
  await press('עדכון מיקום');
  await waitFor('יציאות מ־');
  assert.ok(cards().some((l) => l.includes('רכבת ')));
  await edit();
  await waitFor('דיוק כ־5 מ׳');
  assert.ok(!contains('יצחק נבון · 17118'));
  assert.equal(JSON.stringify([...storage]), before);
  assert.equal(opened.length, 1);
  act(() => tree.unmount());
  const permissionCount = permissionChecks;
  mount();
  await press('מסלול');
  await waitFor('המיקום שלי');
  assert.equal(permissionChecks, permissionCount);
  await press('חיפוש תחנת מוצא');
  editor('מוצא');
  fix = oldFix;
  await press('המיקום שלי');
  editor('יעד');
  await type('17038');
  await press('תחנה 17038');
  await waitFor('יציאות מ־');
  await tapLabel('עריכת מוצא');
  editor('מוצא');
  let release;
  pendingFix = new Promise((resolve) => {
    release = resolve;
  });
  const selector = tree.root
    .findAllByType('Pressable')
    .find((e) => e.props.accessibilityLabel === 'עדכון מיקום');
  let stale;
  await act(async () => {
    stale = selector.props.onPress();
    await delay(10);
  });
  await press('ביטול');
  await act(async () => {
    release({ coords: { ...oldFix, accuracy: 77 } });
    await stale;
  });
  await edit();
  assert.ok(contains('דיוק כ־9 מ׳') && !contains('דיוק כ־77 מ׳'));
  assert.equal(JSON.stringify([...storage]), before);
  act(() => tree.unmount());
  mount();
  await press('מסלול');
  await press('תכנון במשפט אחד');
  await type('מ63542 ל57919 עד 11:00');
  await press('איתור תחנות');
  await press('ארץ חמדה');
  await press('מסעף מחנה עמוס · 57919');
  await waitFor('מסלולים · הגעה עד 11:00');
  assert.ok(cards().length > 0 && cards().every((card) => card.split('הגעה ')[1].slice(0, 5) <= '11:00'));
  await tapLabel('סינון מסלולים');
  await press('10 דק׳ לפחות');
  await press('עד 10 דק׳');
  await press('סיום');
  await waitFor('מרווח 10 דק׳');
  await tapLabel('יציאה ');
  await press('תזכורות יציאה וירידה');
  await waitFor('תזכורות לפי הלוח');
  assert.ok(reminders.size > 0);
  await press('מפה וליווי נסיעה');
  await waitFor('תחנות בדרך');
  await waitFor('Google Maps');
  const map = tree.root.findByType('MapView');
  assert.equal(map.props.provider, 'google');
  assert.equal(map.props.mapType, 'standard');
  assert.ok(tree.root.findAllByType('Polyline').length > 0);
  await press('הפעלת מיקום');
  await waitFor('מסלול חדש מכאן ועכשיו');
  await press('הפסקת מיקום');
  await press('חזרה למסלולים');
  await edit();
  await waitFor('מתי מגיעים?');
  await press('ביטול כל תזכורות הנסיעה');
  assert.equal(reminders.size, 0);
  await press('שמירת מוצא ויעד');
  await waitFor('נסיעות שמורות · 1');
  await submit();
  await tapLabel('יציאה ');
  await press('תכנון חזרה');
  await waitFor('מתי יוצאים?');
  await tapLabel('בחירת תחנת מוצא', '57919');
  await type('יפו 1 ירושלים');
  await press('איתור ככתובת או מקום');
  await press('בחירת כתובת');
  await edit();
  await waitFor('כתובת משוערת');
  assert.equal(prompts, deniedPrompts);
  assert.ok(!JSON.stringify([...storage]).includes('יפו 1'));

  act(() => tree.unmount());
  const testName = 'schedule-' + '0'.repeat(16) + '.db';
  const switched = [];
  storage.set('transit.autoUpdate.v1', 'on');
  await act(async () => {
    tree = create(
      React.createElement(Pane, {
        db,
        source: { name: testName, base: testName, activate: (n) => switched.push(n) },
      }),
    );
    await delay(20);
  });
  await tapLabel('לוח מתוכנן ועדכונים');
  assert.equal(refreshLog.length, 0);
  await press('בדיקת עדכונים');
  await waitFor('קיים עדכון חדש ללוח');
  assert.equal(probeLog.length, 1);
  assert.equal(refreshLog.length, 0);
  await act(async () => { await delay(850); });
  assert.equal(probeLog.length, 1);
  assert.equal(refreshLog.length, 0);
  await press('הורדת עדכון');
  assert.equal(refreshLog.length, 0);
  await press('אישור הורדה');
  await waitFor('הלוח במכשיר זהה');
  updateResult = 'invalid';
  await press('הורדת עדכון');
  await press('אישור הורדה');
  await waitFor('הלוח הנוכחי נשמר');
  assert.equal(switched.length, 0);
  updateResult = 'feed-' + '1'.repeat(64) + '.db';
  await press('הורדת עדכון');
  await press('אישור הורדה');
  await waitFor('הפעלת הלוח החדש');
  assert.equal(switched.length, 0);
  assert.deepEqual(refreshLog, [
    [testName, false],
    [testName, false],
    [testName, false],
  ]);
  await press('הפעלת הלוח החדש');
  assert.deepEqual(switched, [updateResult]);

  // Without the user: only an old timetable, on Wi-Fi, once a day, unless it is switched off.
  const { ScheduleControl, needsUpdate } = load(path.resolve('transit/src/ScheduleControl.tsx'));
  assert.equal(needsUpdate('2026-12-22', '2026-12-18', '2027-01-17'), false);
  assert.equal(needsUpdate('2026-12-25', '2026-12-18', '2027-01-17'), true);
  assert.equal(needsUpdate('2027-01-10', '2027-01-08', '2027-01-17'), true);
  const open = async (index, today) => {
    act(() => tree.unmount());
    refreshLog.length = 0;
    const name = 'schedule-' + String(index).repeat(16) + '.db';
    await act(async () => {
      tree = create(React.createElement(ScheduleControl, {
        source: { name, base: name, activate: (n) => switched.push(n) },
        firstDay: '2026-12-18', lastDay: '2027-01-17', today, active: true,
      }));
      await delay(850);
    });
    return refreshLog.map((x) => x[1]);
  };
  updateResult = 'skip';
  assert.deepEqual(await open(1, '2026-12-22'), [], 'fresh');
  assert.deepEqual(await open(2, '2026-12-26'), [true]);
  assert.deepEqual(await open(3, '2026-12-26'), [true], 'no Wi-Fi before, tries again');
  updateResult = 'invalid';
  assert.deepEqual(await open(4, '2026-12-26'), [true]);
  assert.ok(!contains('הלוח הנוכחי נשמר'), 'a silent failure');
  assert.deepEqual(await open(5, '2026-12-26'), [], 'once a day');
  storage.delete('transit.autoUpdateTried.v1');
  await press('לוח מתוכנן ועדכונים').catch(() => tapLabel('לוח מתוכנן ועדכונים'));
  await press('עדכון לבד ב־Wi-Fi');
  assert.equal(storage.get('transit.autoUpdate.v2'), 'off');
  assert.deepEqual(await open(6, '2026-12-26'), []);
  assert.equal(switched.length, 1, 'never replaces an open timetable');
  storage.delete('transit.autoUpdate.v2');
});

test('Decode, clip and validate published route and pedestrian geometry', async () => {
  const g = load(path.resolve('transit/src/Geometry.ts'));
  const q = load(path.resolve('transit/src/queries.ts'));
  assert.deepEqual(g.decodePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq\`@'), [
    { lat: 38.5, lon: -120.2 },
    { lat: 40.7, lon: -120.95 },
    { lat: 43.252, lon: -126.453 },
  ]);
  assert.throws(() => g.decodePolyline('~'));
  const p = [
    { lat: 32, lon: 35 },
    { lat: 32, lon: 35.01 },
    { lat: 32, lon: 35.02 },
  ];
  const clipped = g.clipShape(p, [p[0], { lat: 32, lon: 35.003 }, { lat: 32, lon: 35.017 }], 1, 2);
  assert.ok(
    clipped && Math.abs(clipped[0].lon - 35.003) < 1e-5 && Math.abs(clipped.at(-1).lon - 35.017) < 1e-5,
  );
  assert.equal(g.clipShape(p, [p[0], { lat: 33, lon: 35 }]), undefined);
  const d = new DatabaseSync('israel.db', { readOnly: true });
  try {
    const db = { getAllAsync: async (sql, ...values) => d.prepare(sql).all(...values) };
    assert.equal(d.prepare('select count(*) as n from shape_geometry').get().n, 6787);
    assert.equal(d.prepare('select count(*) as n from walk_geometry').get().n, 15520);
    let count = 0,
      verified = 0,
      trains = 0,
      buses = 0,
      inferred = 0;
    for (const row of d
      .prepare(
        'select r.trip,r.pattern,t.mode,t.agency,t.line from runs r join patterns p on p.id=r.pattern join routes t on t.id=p.route group by r.pattern',
      )
      .all()
      .filter((_, i) => i % 29 === 0)) {
      const calls = await q.calls(db, row.pattern);
      const mid = calls.length > 4 ? 1 : 0,
        end = calls.length - 1,
        first = calls[mid],
        last = calls[end];
      const leg = {
        ride: { ...row, seq: first.seq, depart: first.dep },
        board: first,
        alight: last,
        arrive: last.arr,
      };
      const seg = await g.routeSegment(db, leg, calls.slice(mid, end + 1), calls);
      count++;
      if (seg.inferredRail) inferred++;
      if (seg.verified) {
        assert.ok(
          q.metersBetween(seg.points[0], first) <= 180 && q.metersBetween(seg.points.at(-1), last) <= 180,
        );
        verified++;
        if (q.isTrain(row)) trains++;
        else buses++;
      }
    }
    assert.ok(
      verified / count > 0.8 && trains > 0 && buses > 0,
      JSON.stringify({ count, verified, trains, buses }),
    );
    const pair = d.prepare('select a,b from walk_geometry limit 1').get(),
      [a, b] = await q.getStops(db, [pair.a, pair.b]);
    const path = await g.walkSegments(db, a, b),
      reverse = await g.walkSegments(db, b, a);
    assert.ok(path.some((p) => p.verified));
    assert.deepEqual(
      path.find((p) => p.verified).points,
      reverse
        .find((p) => p.verified)
        .points.slice()
        .reverse(),
    );
    console.log({ count, verified, trains, buses, inferred });
    const n = d.prepare('select count(*) as n from rail_geometry').get().n;
    assert.equal(n, 98);
    const station = (await q.findStops(db, '17118'))[0],
      dest = (await q.findStops(db, '17046'))[0];
    const meta = await q.metadata(db);
    const { rows } = await q.searchTrips(
      db,
      meta,
      station,
      dest,
      Date.parse('2026-12-20T06:00:00+02:00') / 1000,
      { railOnly: true, kind: 'national' },
    );
    const rail = rows.flatMap((t) => t.legs).find((l) => l.ride.mode === 2);
    assert.ok(rail);
    const calls = await q.calls(db, rail.ride.pattern);
    assert.ok((await g.routeSegment(db, rail, q.mappedLeg(calls, rail), calls)).inferredRail);
  } finally {
    d.close();
  }
});

test('Offline address, direction-aware stops, final walk and timed feeder in both directions', async (t) => {
  const q = load(path.resolve('transit/src/queries.ts'));
  const a = load(path.resolve('transit/src/Addresses.ts'));
  const d = new DatabaseSync('israel.db', { readOnly: true });
  const names = new DatabaseSync('addresses.db', { readOnly: true });
  t.after(() => {
    d.close();
    names.close();
  });
  const db = { getAllAsync: async (sql, ...v) => d.prepare(sql).all(...v) };
  const index = { getAllAsync: async (sql, ...v) => names.prepare(sql).all(...v) };
  const street = names
    .prepare("select street,area from streets where town='עלי' and road like '%נרקיס%'")
    .get();
  assert.ok(street);
  const query = street.street + ' 9999, ' + street.area;
  const options = await a.suggestAddresses(index, query);
  assert.ok(options.length && options[0].missingHouse && !options[0].point.name.includes('9999'));
  assert.deepEqual(
    options,
    await a.suggestAddresses(index, street.area + ' רחוב ' + street.street + ' 9999'),
  );
  const exact = names
    .prepare("select * from addresses where number='12' and town='ירושלים' and length(road)>3 limit 1")
    .get();
  const exactOpts = await a.suggestAddresses(index, exact.street + ' ' + exact.number + ' ' + exact.area);
  assert.ok(exactOpts.some((x) => !x.streetOnly && x.point.lat === exact.lat));
  const p = options[0].point,
    be = (await q.findStops(db, '4218'))[0];
  const start = q.addressPoint('מוצא לבדיקה', be.lat + 0.0008, be.lon + 0.0006);
  const at = Date.parse('2026-12-20T06:30:00+02:00') / 1000;
  const meta = await q.metadata(db);
  for (const [origin, dest] of [
    [start, p],
    [p, start],
  ]) {
    for (const [point, role] of [
      [origin, 'board'],
      [dest, 'alight'],
    ]) {
      const nearby = await q.endpointStops(db, point, role);
      assert.ok(nearby.length > 1 && nearby[0].meters < 500);
      assert.ok(nearby.every((s, i) => !i || s.meters >= nearby[i - 1].meters));
      assert.ok(
        nearby.every((s) => d.prepare('select 1 from visits where stop=? and ' + role + '=0').get(s.id)),
      );
    }
    const result = await q.searchTrips(db, meta, origin, dest, at);
    assert.equal(result.warning, '');
    const rides = result.rows.filter(
      (r) => r.legs.length > 1 && r.legs.some((l) => ['461', '462'].includes(l.ride.line)),
    );
    assert.ok(rides.length);
    const best = q.rankPlans(rides, 'arrive')[0];
    assert.ok(best.reach > best.arrive && best.leave < best.depart && best.leave >= at);
    assert.equal(best.walkParts.length, best.legs.length + 1);
    assert.equal(
      best.walkingTime,
      best.walkParts.reduce((a, b) => a + b, 0),
    );
    assert.ok(best.walkParts[0] > 0 && best.walkParts.at(-1) > 0);
    const slow = await q.searchTrips(db, meta, origin, dest, at, { pace: 'slow', maxWalk: 20 });
    assert.ok(slow.rows.every((r) => r.walkingTime <= 20));
    const by = await q.searchTrips(db, meta, origin, dest, at + 10800, { arriveBy: true });
    assert.ok(by.rows.length && by.rows.every((r) => r.reach <= at + 10800));
    const direct = await q.searchTrips(db, meta, origin, dest, at, { direct: true });
    assert.ok(direct.rows.every((r) => r.legs.length === 1));
  }
});

test('Bounded fixes, stuck permission/cache/providers, cancellation, imprecise and old results', async (t) => {
  const bridge = stubs['react-native'].NativeModules;
  const geo = stubs['expo-location'];
  const saved = { ...geo };
  const pending = () => new Promise(() => {});
  let stopped = 0;
  const good = { coords: { latitude: 32.1, longitude: 35.1, accuracy: 24 }, timestamp: Date.now() };
  bridge.TransitPosition = {
    locate: async () => good,
    cancel: () => {
      stopped++;
    },
  };
  const file = path.resolve('transit/src/Position.ts');
  cache.delete(file);
  const pos = load(file);
  t.after(() => {
    Object.assign(geo, saved);
    delete bridge.TransitPosition;
    cache.delete(file);
  });
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  async function advance(n) {
    await new Promise(setImmediate);
    t.mock.timers.tick(n);
    await new Promise(setImmediate);
  }
  geo.requestForegroundPermissionsAsync = pending;
  const noPermission = assert.rejects(pos.acquirePosition(), (e) => e.kind === 'permissionsTimeout');
  await advance(12001);
  await noPermission;
  geo.requestForegroundPermissionsAsync = async () => ({ granted: true });
  geo.hasServicesEnabledAsync = pending;
  geo.getLastKnownPositionAsync = pending;
  geo.getCurrentPositionAsync = pending;
  const native = pos.acquirePosition();
  await advance(1601);
  await advance(2501);
  assert.equal(await native, good);
  assert.equal(stopped, 1);
  geo.hasServicesEnabledAsync = async () => true;
  bridge.TransitPosition.locate = pending;
  const timeout = assert.rejects(pos.acquirePosition(), (e) => e.kind === 'timeout');
  await advance(15001);
  await timeout;
  let active = true;
  const cancelled = assert.rejects(pos.acquirePosition(() => active));
  await advance(0);
  active = false;
  await advance(201);
  await cancelled;
  geo.getLastKnownPositionAsync = async () => ({ ...good, timestamp: Date.now() - 180000 });
  const stale = assert.rejects(pos.acquirePosition(), (e) => e.kind === 'old' && !!e.candidate);
  await advance(15001);
  await stale;
  geo.getLastKnownPositionAsync = async () => ({ ...good, coords: { ...good.coords, accuracy: 1000 } });
  const coarse = assert.rejects(pos.acquirePosition(), (e) => e.kind === 'accuracy' && !!e.candidate);
  await advance(15001);
  await coarse;
  geo.getCurrentPositionAsync = async () => good;
  assert.equal(await pos.acquirePosition(), good);
});

test('Type a street, refine on the map, inspect drop-off stops, confirm a door without GPS', async (t) => {
  const d = new DatabaseSync('israel.db', { readOnly: true }),
    names = new DatabaseSync('addresses.db', { readOnly: true });
  const reader = (d) => ({ getAllAsync: async (sql, ...p) => d.prepare(sql).all(...p) });
  const Pane = load(path.resolve('transit/src/TransitPane.tsx')).default;
  const previous = Date.now;
  Date.now = () => Date.parse('2026-12-20T06:30:00+02:00');
  const before = permissionChecks;
  let tree;
  t.after(() => {
    if (tree) act(() => tree.unmount());
    Date.now = previous;
    d.close();
    names.close();
  });
  const content = (el) => (typeof el === 'string' ? el : el.children.map(content).join(''));
  const wait = async (s) => {
    for (let i = 0; i < 80; i++) {
      if (content(tree.root).includes(s)) return;
      await act(async () => delay(25));
    }
    assert.fail('Missing ' + s + ' in ' + content(tree.root).slice(0, 450));
  };
  const press = async (label) => {
    await wait(label);
    const el = tree.root.findAllByType('Pressable').find((x) => content(x).includes(label));
    assert.ok(el, label);
    await act(async () => {
      await el.props.onPress();
    });
  };
  const type = async (s) => act(async () => tree.root.findByType('TextInput').props.onChangeText(s));
  await act(async () => {
    tree = create(React.createElement(Pane, { db: reader(d), addresses: reader(names) }));
  });
  await press('מסלול');
  await press('חיפוש תחנת מוצא');
  await type('63542');
  await press('תחנה 63542');
  const example = names
    .prepare("select street,area from streets where town='עלי' and road like '%נרקיס%'")
    .get();
  await type(example.street + ' 9999, ' + example.area);
  await wait('מספר הבית לא נמצא');
  await press('דיוק במפה');
  await wait('תחנות ירידה קרובות');
  const map = tree.root.findByType('MapView');
  assert.equal(map.props.provider, 'google');
  const region = map.props.initialRegion;
  await act(async () =>
    map.props.onPress({
      nativeEvent: { coordinate: { latitude: region.latitude + 0.0004, longitude: region.longitude } },
    }),
  );
  await wait('סיכה ליד');
  await press('אישור נקודת יעד');
  await wait('יציאות מ־');
  await wait('ברגל ליעד');
  assert.equal(permissionChecks, before);
  assert.ok(!JSON.stringify([...storage]).includes(example.street));
});

test('Android skips the hanging Expo permission dialog, recovers from missing OS callback and records no coordinates', async (t) => {
  const rn = stubs['react-native'],
    geo = stubs['expo-location'];
  const saved = { ...geo };
  const file = path.resolve('transit/src/Position.ts');
  const log = load(path.resolve('transit/src/PositionLog.ts'));
  const pending = () => new Promise(() => {});
  let permission = 'fine',
    requests = 0,
    expoPrompts = 0,
    fixes = 0,
    granted = false;
  const native = {
    permissionLevel: async () => permission,
    servicesEnabled: async () => true,
    locate: async () => null,
    cancel: () => {},
  };
  rn.NativeModules.TransitPosition = native;
  rn.Platform = { OS: 'android' };
  rn.PermissionsAndroid = {
    check: async () => granted,
    requestMultiple: async (permissions) => {
      requests++;
      assert.deepEqual(permissions, [
        'android.permission.ACCESS_COARSE_LOCATION',
        'android.permission.ACCESS_FINE_LOCATION',
      ]);
      return pending();
    },
  };
  geo.requestForegroundPermissionsAsync = () => {
    expoPrompts++;
    return pending();
  };
  geo.getForegroundPermissionsAsync = pending;
  geo.hasServicesEnabledAsync = pending;
  geo.getLastKnownPositionAsync = pending;
  geo.getCurrentPositionAsync = async (opts) => {
    fixes++;
    assert.equal(opts.accuracy, geo.Accuracy.Balanced);
    return { coords: { latitude: 31.887654, longitude: 34.56789, accuracy: 13 }, timestamp: Date.now() };
  };
  cache.delete(file);
  const pos = load(file);
  t.after(() => {
    cache.delete(file);
    delete rn.NativeModules.TransitPosition;
    delete rn.PermissionsAndroid;
    delete rn.Platform;
    Object.assign(geo, saved);
  });
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const tick = async (ms) => {
    await new Promise(setImmediate);
    t.mock.timers.tick(ms);
    await new Promise(setImmediate);
  };
  for (const level of ['fine', 'coarse']) {
    permission = level;
    const p = await pos.acquirePosition();
    assert.ok(p.coords.accuracy === 13);
    assert.equal(requests, 0);
    assert.deepEqual(
      log.snapshot().rows.map((r) => r.step),
      ['checking', level, 'provider', 'current', 'fresh'],
    );
  }
  assert.equal(expoPrompts, 0);
  assert.equal(fixes, 2);
  assert.doesNotMatch(
    JSON.stringify(log.snapshot()),
    /31\.887654|34\.56789|coords|accuracy|latitude|longitude|timestamp/,
  );
  permission = 'none';
  const missing = pos.acquirePosition();
  await tick(0);
  assert.equal(requests, 1);
  permission = 'fine';
  await tick(501);
  await missing;
  assert.equal(fixes, 3);
  assert.ok(log.snapshot().rows.some((r) => r.step === 'recovered'));
  await tick(12000);
  native.permissionLevel = pending;
  granted = true;
  const fallback = pos.acquirePosition();
  await tick(901);
  await fallback;
  assert.equal(fixes, 4);
  assert.equal(requests, 1);
  native.permissionLevel = async () => 'none';
  granted = false;
  const refused = assert.rejects(pos.acquirePosition(), (e) => e.kind === 'permissionsTimeout');
  await tick(12001);
  await refused;
  assert.equal(fixes, 4);
  assert.equal(requests, 2);
  assert.equal(log.snapshot().rows.at(-1).step, 'permissionsTimeout');
  rn.PermissionsAndroid.requestMultiple = async () => ({
    'android.permission.ACCESS_COARSE_LOCATION': 'denied',
    'android.permission.ACCESS_FINE_LOCATION': 'denied',
  });
  await assert.rejects(pos.acquirePosition(), (e) => e.kind === 'permission');
  assert.equal(fixes, 4);
  native.permissionLevel = async () => 'unknown';
  rn.PermissionsAndroid.check = pending;
  const failed = assert.rejects(pos.acquirePosition(), (e) => e.kind === 'checkFailed');
  await tick(1001);
  await failed;
  assert.equal(expoPrompts, 0);
  assert.equal(fixes, 4);
});

test('Reverse address uses reported precision, bounded device lookup and conservative offline landmarks', async (t) => {
  const { phoneLabel, resolvePointName } = load(path.resolve('transit/src/PositionAddress.ts'));
  const q = load(path.resolve('transit/src/queries.ts'));
  const geo = stubs['expo-location'],
    original = geo.reverseGeocodeAsync;
  const d = new DatabaseSync('addresses.db', { readOnly: true });
  t.after(() => {
    geo.reverseGeocodeAsync = original;
    d.close();
  });
  const db = { getAllAsync: async (sql, ...args) => d.prepare(sql).all(...args) };
  const row = d
    .prepare("select street,area,lat,lon from addresses where number='' and street='הנרקיס' and area='עלי'")
    .get();
  const p = q.locationPoint(row.lat, row.lon, 8);
  const v = { street: 'רחוב לדוגמה', streetNumber: '12א', city: 'עיר' };
  assert.equal(phoneLabel(v, p).street, 'רחוב לדוגמה 12א, עיר');
  assert.equal(phoneLabel({ ...v, street: 'רחוב לדוגמה 12א' }, p).street, 'רחוב לדוגמה 12א, עיר');
  assert.equal(phoneLabel(v, { ...p, accuracy: 110 }).street, 'באזור רחוב לדוגמה, עיר');
  assert.equal(phoneLabel({ ...v, streetNumber: null }, p).street, 'רחוב לדוגמה, עיר');
  assert.equal(
    phoneLabel({ ...v, street: 'רחוב לדוגמה 12א', streetNumber: null }, { ...p, accuracy: 90 }).street,
    'באזור רחוב לדוגמה, עיר',
  );
  let calls = 0;
  geo.reverseGeocodeAsync = async () => {
    calls++;
    return [{ street: null, streetNumber: '9', city: 'אזור' }];
  };
  const pinned = q.addressPoint('סיכה', p.lat, p.lon);
  assert.equal(await resolvePointName(pinned, db), 'סיכה');
  assert.equal(calls, 0);
  assert.equal(await resolvePointName(p, db), 'באזור אזור');
  geo.reverseGeocodeAsync = async () => {
    throw Error('no connection');
  };
  assert.equal(await resolvePointName(p, db), 'ליד רחוב ' + row.street + ', ' + row.area);
  assert.equal(
    await resolvePointName({ ...p, accuracy: 80, landmark: 'ליד תחנת בדיקה' }, db),
    'ליד תחנת בדיקה',
  );
  const junction = { getAllAsync: async () => [row, { ...row, street: 'רחוב אחר' }] };
  assert.match(await resolvePointName(p, junction), /כתובת לא זמינה/);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  geo.reverseGeocodeAsync = () => new Promise(() => {});
  const pending = resolvePointName(p, db);
  t.mock.timers.tick(4001);
  assert.equal(await pending, 'ליד רחוב ' + row.street + ', ' + row.area);
});

test('Origin displays the address in both layouts, supports correcting a pin and ignores an older answer', async (t) => {
  const d = new DatabaseSync('israel.db', { readOnly: true });
  const db = { getAllAsync: async (sql, ...args) => d.prepare(sql).all(...args) };
  const Pane = load(path.resolve('transit/src/TransitPane.tsx')).default;
  const geo = stubs['expo-location'],
    saved = { ...geo };
  const previous = Date.now;
  Date.now = () => Date.parse('2026-12-20T06:30:00+02:00');
  const values = JSON.stringify([...storage]);
  let tree,
    release,
    calls = [];
  const chosen = { latitude: 31.787569, longitude: 35.203469 };
  geo.getForegroundPermissionsAsync = async () => ({ granted: true });
  geo.getCurrentPositionAsync = async () => ({ coords: { ...chosen, accuracy: 9 }, timestamp: Date.now() });
  geo.reverseGeocodeAsync = async (p) => {
    calls.push(p);
    if (calls.length === 1)
      return new Promise((r) => {
        release = r;
      });
    return [{ street: 'רחוב מתוקן', streetNumber: '43', city: 'ירושלים' }];
  };
  t.after(() => {
    act(() => tree?.unmount());
    Date.now = previous;
    d.close();
    Object.assign(geo, saved);
    if (!saved.getForegroundPermissionsAsync) delete geo.getForegroundPermissionsAsync;
  });
  const content = (e) => (typeof e === 'string' ? e : e.children.map(content).join(''));
  const until = async (s) => {
    for (let i = 0; i < 100; i++) {
      if (content(tree.root).includes(s)) return;
      await act(async () => delay(25));
    }
    assert.fail('Missing ' + s + ' in ' + content(tree.root).slice(0, 440));
  };
  const press = async (label) => {
    const button = () =>
      tree.root
        .findAllByType('Pressable')
        .find((x) => x.props.accessibilityLabel === label || content(x) === label);
    for (let i = 0; i < 60 && !button(); i++) await act(async () => delay(25));
    assert.ok(button(), label);
    await act(async () => {
      await button().props.onPress();
    });
  };
  await act(async () => {
    tree = create(React.createElement(Pane, { db }));
  });
  await press('מסלול');
  await press('המיקום שלי');
  await until('מזהה כתובת…');
  assert.deepEqual(calls, [chosen]);
  await until('דיוק כ־9 מ׳');
  await press('תחנות ליד המוצא');
  await until('תחנות עלייה קרובות');
  await until('דק׳ הליכה');
  await press('תחנות ליד המוצא');
  await act(async () => tree.root.findByType('TextInput').props.onChangeText('17038'));
  await until('תחנה 17038');
  await act(async () => {
    tree.root
      .findAllByType('Pressable')
      .find((x) => content(x).includes('תחנה 17038'))
      .props.onPress();
  });
  await until('יציאות מ־');
  assert.ok(content(tree.root).includes('מזהה כתובת…'));
  await press('מפה ותיקון');
  const map = tree.root.findByType('MapView');
  assert.equal(map.props.mapType, 'standard');
  assert.equal(map.props.provider, 'google');
  assert.equal(tree.root.findByType('Circle').props.radius, 9);
  const marker = () => tree.root.findByType('Marker');
  assert.deepEqual(marker().props.coordinate, chosen);
  const corrected = { latitude: chosen.latitude + 0.00023, longitude: chosen.longitude };
  const move = async () =>
    act(async () => marker().props.onDragEnd({ nativeEvent: { coordinate: corrected } }));
  await move();
  await press('חזרה לנקודה המקורית');
  assert.deepEqual(marker().props.coordinate, chosen);
  await move();
  assert.equal(calls.length, 1);
  await press('אישור נקודת מוצא');
  await until('רחוב מתוקן 43, ירושלים');
  await until('יציאות מ־');
  await act(async () => release([{ street: 'תשובה ישנה', streetNumber: '3', city: 'ירושלים' }]));
  assert.ok(!content(tree.root).includes('תשובה ישנה'));
  assert.deepEqual(calls, [chosen, corrected]);
  await press('היפוך כיוון');
  await until('תחנות ליד היעד');
  await until('רחוב מתוקן 43, ירושלים');
  await press('תחנות ליד היעד');
  await until('תחנות ירידה קרובות');
  assert.equal(calls.length, 2);
  assert.equal(JSON.stringify([...storage]), values);
  assert.ok(
    !JSON.stringify(load(path.resolve('transit/src/PositionLog.ts')).snapshot()).includes('רחוב מתוקן'),
  );
});

test('New trip stays pinned with sort and filter and clears the whole search without deleting saved data', async (t) => {
  const d = new DatabaseSync('israel.db', { readOnly: true });
  const db = { getAllAsync: async (sql, ...args) => d.prepare(sql).all(...args) };
  const Pane = load(path.resolve('transit/src/TransitPane.tsx')).default;
  const originalNow = Date.now;
  const originalStorage = new Map(storage);
  const originalReminders = new Map(reminders);
  const geo = stubs['expo-location'];
  const savedGeo = { ...geo };
  const a = d.prepare("SELECT id,code FROM stops WHERE code='63566' LIMIT 1").get();
  const b = d.prepare("SELECT id,code FROM stops WHERE code='4218' LIMIT 1").get();
  storage.set('transit.favoriteStops.v1', JSON.stringify([a]));
  storage.set('transit.trips.v1', JSON.stringify([[a.id, b.id, a.code, b.code]]));
  reminders.set('new-trip-test', { identifier: 'new-trip-test' });
  const saved = JSON.stringify([...storage]);
  let time = Date.parse('2026-12-20T06:00:00+02:00');
  Date.now = () => time;
  let tree, finishGps;
  t.after(() => {
    if (tree) act(() => tree.unmount());
    Date.now = originalNow;
    d.close();
    storage.clear();
    originalStorage.forEach((v, k) => storage.set(k, v));
    reminders.clear();
    originalReminders.forEach((v, k) => reminders.set(k, v));
    Object.assign(geo, savedGeo);
    if (!savedGeo.getForegroundPermissionsAsync) delete geo.getForegroundPermissionsAsync;
  });
  const content = (e) => (typeof e === 'string' ? e : e.children.map(content).join(''));
  const buttons = () => tree.root.findAllByType('Pressable');
  const has = (phrase) => content(tree.root).includes(phrase);
  const until = async (phrase) => {
    for (let i = 0; i < 80; i++) {
      if (has(phrase)) return;
      await act(async () => delay(25));
    }
    assert.fail('Missing ' + phrase + ' in ' + content(tree.root).slice(0, 700));
  };
  const button = (label) => buttons().find((e) => e.props.accessibilityLabel === label || content(e) === label);
  const press = async (label) => {
    await until(label === 'עריכת חיפוש' ? 'עריכה' : label);
    const el = button(label) ?? buttons().find((e) => content(e).includes(label));
    assert.ok(el, label);
    await act(async () => { await el.props.onPress(); });
  };
  const tripCards = () => buttons().filter((e) => e.props.accessibilityLabel?.startsWith('יציאה '));
  const type = (value) =>
    act(async () => tree.root.findByType('TextInput').props.onChangeText(value));
  await act(async () => { tree = create(React.createElement(Pane, { db })); });
  await press('מסלול');
  await press('תכנון במשפט אחד');
  await type('מ63566 ל4218 מחר עד 11:00');
  await press('איתור תחנות');
  await press('63566');
  await press('4218');
  await until('הגעה עד 11:00');
  assert.ok(tripCards().length > 0);
  await press('עריכת חיפוש');
  await press('ישיר בלבד');
  await press('הליכה');
  await press('נינוחה');
  await press('עם רכבת');
  await press('הצגת מסלולים');
  const toolbar = tree.root.findByProps({ testID: 'trip-toolbar' });
  const scroller = toolbar.parent;
  assert.equal(scroller.type, 'ScrollView');
  assert.deepEqual(scroller.props.stickyHeaderIndices, [1]);
  assert.equal(React.Children.toArray(scroller.props.children)[1].props.testID, 'trip-toolbar');
  assert.deepEqual(toolbar.findAllByType('Pressable').map((e) => e.props.accessibilityLabel),
    ['סינון מסלולים', 'מיון מסלולים', 'נסיעה חדשה']);
  assert.equal(buttons().filter((e) => content(e) === 'נסיעה חדשה').length, 1);
  assert.ok(!has('תכנון מסלול'));
  time += 5 * 60000;
  await press('נסיעה חדשה');
  await until('חיפוש תחנת מוצא');
  await until('חיפוש תחנת יעד');
  await until('נסיעות שמורות · 1');
  assert.ok(!button('נסיעה חדשה'));
  assert.equal(tripCards().length, 0);
  assert.equal(tree.root.findAllByType('TextInput').length, 0);
  assert.ok(has('מתי יוצאים?') && !has('מתי מגיעים?'));
  assert.equal(button('עכשיו').props.accessibilityState.selected, true);
  assert.equal(button('בחירת שעת יציאה').props.accessibilityValue.text, '06:05');
  assert.equal(button('כל המסלולים').props.accessibilityState.selected, true);
  assert.ok(!has('הליכה נינוחה') && !has('מסלולים · הגעה עד 11:00'));
  assert.equal(JSON.stringify([...storage]), saved);
  assert.ok(reminders.has('new-trip-test'));
  await press('תכנון במשפט אחד');
  await type('חיפוש שטרם הושלם');
  await press('נסיעה חדשה');
  assert.equal(tree.root.findAllByType('TextInput').length, 0);
  await press('תכנון במשפט אחד');
  assert.equal(tree.root.findByType('TextInput').props.value, '');
  await press('תכנון במשפט אחד');
  // Reset during an outstanding GPS request; a late result must not restore an old origin.
  geo.getForegroundPermissionsAsync = async () => ({ granted: true });
  geo.hasServicesEnabledAsync = async () => true;
  geo.getCurrentPositionAsync = () => new Promise((r) => { finishGps = r; });
  const gps = button('המיקום שלי');
  assert.ok(gps);
  let locating;
  await act(async () => { locating = gps.props.onPress(); await delay(30); });
  assert.ok(finishGps, 'GPS request started');
  await press('נסיעה חדשה');
  await act(async () => {
    finishGps({ coords: { latitude: 31.787569, longitude: 35.203469, accuracy: 9 }, timestamp: Date.now() });
    await locating;
  });
  assert.ok(has('חיפוש תחנת מוצא') && has('חיפוש תחנת יעד'));
  assert.equal(tripCards().length, 0);
  assert.equal(JSON.stringify([...storage]), saved);
  await press('חיפוש תחנת מוצא');
  await type('63566');
  await press('תחנה 63566');
  await type('4218');
  await press('תחנה 4218');
  await until('נסיעה ישירה');
  assert.ok(tripCards().length > 0);
});

test('GPS origin: chronological door times, one card for three tram departures, correct active leg and reminders', async (t) => {
  const d = new DatabaseSync('israel.db', { readOnly: true });
  const db = { getAllAsync: async (sql, ...args) => d.prepare(sql).all(...args) };
  const previous = Date.now;
  Date.now = () => Date.parse('2026-12-20T08:26:00+02:00');
  const geo = stubs['expo-location'], saved = { ...geo };
  const priorAllowed = gpsAllowed;
  gpsAllowed = true;
  const stop = d.prepare("SELECT lat,lon FROM stops WHERE code='61467' LIMIT 1").get();
  geo.getForegroundPermissionsAsync = async () => ({ granted: true });
  geo.getCurrentPositionAsync = async () => ({
    coords: { latitude: stop.lat + 0.0008, longitude: stop.lon, accuracy: 8 },
    timestamp: Date.now(),
  });
  geo.reverseGeocodeAsync = async () => [];
  const Pane = load(path.resolve('transit/src/TransitPane.tsx')).default;
  const savedReminders = new Map(reminders);
  let tree;
  t.after(() => {
    if (tree) act(() => tree.unmount());
    Date.now = previous;
    gpsAllowed = priorAllowed;
    Object.assign(geo, saved);
    if (!saved.getForegroundPermissionsAsync) delete geo.getForegroundPermissionsAsync;
    reminders.clear();
    savedReminders.forEach((v, k) => reminders.set(k, v));
    d.close();
  });
  const content = (e) => typeof e === 'string' ? e : e.children.map(content).join('');
  const buttons = () => tree.root.findAllByType('Pressable');
  const cards = () => buttons().filter((e) => e.props.accessibilityLabel?.startsWith('יציאה '));
  const until = async (fn, msg) => {
    for (let i = 0; i < 100; i++) {
      if (fn()) return;
      await act(async () => delay(25));
    }
    assert.fail(msg + ': ' + content(tree.root).slice(0, 700));
  };
  const tap = async (label) => {
    const el = () => buttons().find((e) => e.props.accessibilityLabel === label || content(e) === label)
      ?? buttons().find((e) => content(e).includes(label));
    await until(el, label);
    await act(async () => { await el().props.onPress(); });
  };
  await act(async () => { tree = create(React.createElement(Pane, { db })); });
  await tap('מסלול');
  await tap('המיקום שלי');
  await act(async () => tree.root.findByType('TextInput').props.onChangeText('57919'));
  await tap('תחנה 57919');
  await until(() => cards().length, 'results');
  const labels = () => cards().map((e) => e.props.accessibilityLabel);
  // The best trip leaves half an hour later, arrives at the same time and has one change less.
  assert.match(labels()[0], /^יציאה 09:08, הגעה 12:12, קו 140, קו 953/);
  const shown = Number(content(tree.root).match(/(\d+) מסלולים · יציאות/)[1]);
  const note = tree.root.findAllByType('Text').map(content).find((v) => v.includes('מסלולים הוסתרו'));
  const hidden = parseInt(note, 10);
  assert.equal(shown + hidden, 21);
  assert.ok(!labels().some((v) => v.startsWith('יציאה 08:38, הגעה 12:33')));
  await tap('הצגת כל המסלולים');
  await tap('מיון מסלולים');
  await tap('שעת יציאה');
  assert.match(labels()[0], /^יציאה 08:38, הגעה 12:12, קו 141, רכבת קלה 1, קו 953/);
  assert.match(labels()[1], /^יציאה 08:38, הגעה 12:33, קו 141, רכבת 728/);
  assert.match(labels()[2], /^יציאה 09:08, הגעה 12:12, קו 140/);
  assert.equal(labels().filter((v) => v.startsWith('יציאה 08:38, הגעה 12:12')).length, 1);
  const count = Number(content(tree.root).match(/(\d+) מסלולים · יציאות/)[1]);
  assert.equal(count, 21);
  const times = () => cards()[0].findAllByProps({ testID: 'boarding-time' }).map(content);
  assert.equal(times().length, 3);
  assert.equal(times()[1], '09:32');
  assert.equal(times()[0], '08:42');
  await until(() => content(cards()[0]).includes('יוצא בעוד 16 דק׳ מתחנת'), 'next departures');
  assert.ok(times()[2] > '09:32');
  while (cards().length < count) await tap('עוד מסלולים');
  assert.equal(cards().length, count);
  assert.ok(labels().every((v, i, all) => !i || v.slice(6, 11) >= all[i - 1].slice(6, 11)));
  await tap('3 אפשרויות לרכבת הקלה');
  assert.deepEqual(buttons().map((e) => e.props.accessibilityLabel).filter((v) => v?.startsWith('בחירת חלופה')),
    ['בחירת חלופה · 09:32', 'בחירת חלופה · 09:38', 'בחירת חלופה · 09:44']);
  await tap('בחירת חלופה · 09:44');
  assert.equal(times()[1], '09:44');
  assert.ok(labels()[0].includes('רכבת קלה 1 ב־09:44'));
  assert.ok(content(tree.root).includes('כ־19 דק׳ אחרי הליכה'));
  await tap('תזכורות יציאה וירידה');
  assert.ok([...reminders.values()].some((n) => n.content?.body.includes('ירידה ב־10:19')));
  await tap('זמני נסיעה · רכבת קלה 1');
  await until(() => content(tree.root).includes('10:19'), 'chosen train timetable');
  await tap('חזרה');
  await until(() => labels()[0]?.includes('רכבת קלה 1 ב־09:44'), 'chosen departure retained');
  await tap('מיון מסלולים');
  await tap('הגעה מוקדמת');
  assert.match(labels()[0], /^יציאה 09:08, הגעה 12:12/);
  await tap('מיון מסלולים');
  await tap('שעת יציאה');
  assert.match(labels()[0], /^יציאה 08:38, הגעה 12:12/);
  await tap('סינון מסלולים');
  await tap('20 דק׳ לפחות');
  await until(() => labels()[0]?.includes('רכבת קלה 1 ב־09:38'), 'only feasible connection');
  assert.ok(!labels()[0].includes('אפשרויות לרכבת'));
});

test('Estimated arrival: delay, pace, early, passed, waiting and unusable reports', async () => {
  const live = load(path.resolve('transit/src/Live.ts'));
  const now = 1_797_900_000;
  // Ten stops about 1.1 km apart, three minutes between them.
  const calls = Array.from({ length: 10 }, (_, i) => ({ seq: i + 1, arr: i * 180, dep: i * 180, lat: 32 + i / 100, lon: 34.8 }));
  const bus = (extra) => ({ route: '9', origin: 0, seen: now, order: 5, lat: 32.04, lon: 34.8, ...extra });
  const at = (origin, extra, seq = 8) => live.estimate(calls, seq, origin, bus(extra), now);
  // Standing at the fifth stop, planned 12 minutes after departure.
  assert.equal(at(now - 720).eta, now + 540, 'on time');
  assert.equal(at(now - 720, { order: 6 }).eta, now + 540, 'the next stop is reported');
  assert.equal(at(now - 720, { lat: 32.045 }).eta, now + 450, 'between two stops');
  assert.equal(at(now - 792).eta, now + 594, 'ten percent slower than planned so far');
  assert.equal(at(now - 1720).eta, now + 702, 'the pace is limited');
  assert.equal(at(now - 600).eta, now + 540, 'early');
  assert.equal(at(now - 720, { seen: now - 60 }).eta, now + 480, 'an older report');
  assert.equal(at(now - 720, {}, 5).eta, now, 'at the stop');
  assert.equal(at(now - 720, {}, 5).gone, false);
  assert.equal(at(now - 720, {}, 3).gone, true);
  assert.equal(at(now + 300, { order: 1, lat: 32 }), undefined, 'not on its way');
  assert.equal(at(now - 240, { order: 1, lat: 32 }, 2).eta, now + 180, 'left late');
  assert.equal(at(now - 720, { seen: now - 500 }), undefined, 'old');
  assert.equal(at(now - 720, { lat: 31 }), undefined, 'far from the route');
  assert.equal(at(now - 9000), undefined, 'a different trip');
  const board = live.parseBuses('1;9,100,200,3,32.1,34.8;9,100,260,3,32.2,34.8;bad;8,1,x,1,2,3');
  assert.deepEqual([...board.keys()], ['9']);
  assert.equal(board.get('9')[0].seen, 260);
  assert.equal(live.parseBuses('1').size, 0);
  const ride = (depart) => ({ trip: 't', seq: 1, depart });
  const rides = [ride(now - 300), ride(now - 240), ride(now + 60), ride(now + 600), ride(now + 1200), ride(now + 1800)];
  const known = new Map([
    [live.liveKey(rides[0]), { eta: now + 120, scheduled: now - 300, gone: false }],
    [live.liveKey(rides[2]), { eta: now, scheduled: now + 60, gone: true }],
  ]);
  assert.deepEqual(live.nextDepartures(rides, known, now, now + 60).map((d) => [d.at - now, d.live]), [[120, true], [600, false], [1200, false]]);
  assert.equal(live.nextDepartures(rides, known, now, now + 180)[0].at, now + 60 + 540, 'a live bus that cannot be reached');
  // A bus that should have left and is not reported.
  const absent = async (started, rows, mode = 3) =>
    [...(await live.missingRides({ getAllAsync: async (sql) => (/visits/.test(sql) ? calls : [{ route: '9', mode }]) },
      live.parseBuses(['1', ...rows].join(';')), [{ trip: 't', seq: 8, depart: now - started + 1260, pattern: 1 }], now)).values()];
  const report = (origin) => ['9', origin, now, 3, 32.02, 34.8].join();
  assert.deepEqual(await absent(600, []), [now - 600], 'nothing reported');
  assert.deepEqual(await absent(300, []), [], 'too early to tell');
  assert.deepEqual(await absent(600, [report(now - 600)]), [], 'reported');
  assert.deepEqual(await absent(600, [report(now - 300)]), [], 'left five minutes late under another time');
  assert.deepEqual(await absent(600, [report(now - 2400)]), [now - 600], 'only an earlier trip');
  assert.deepEqual(await absent(600, [], 0), [], 'trams do not report');
  assert.deepEqual(await absent(1700, []), [], 'the trip is over');
  assert.match(live.missingText(now - 600, now), /^עוד לא רואים אוטובוס בדרך/);
  assert.match(live.missingText(now - 2400, now), /^לא מתקבל מיקום/);

  const { tripFare, fareText } = load(path.resolve('transit/src/Fares.ts'));
  // One degree of latitude is about 111 km.
  const leg = (mode, from, to, depart = now) => ({ ride: { mode, depart }, board: { lat: from, lon: 35 }, alight: { lat: to, lon: 35 } });
  const cost = (...legs) => tripFare(legs)?.price;
  assert.equal(cost(leg(3, 32, 32.1)), 8);
  assert.equal(cost(leg(3, 32, 32.2)), 14.5);
  assert.equal(cost(leg(3, 32, 32.9)), 19);
  assert.equal(cost(leg(3, 32, 29.6)), 74, 'Eilat');
  assert.equal(cost(leg(2, 32, 32.1)), 11.5);
  assert.equal(cost(leg(2, 32, 32.2), leg(2, 32.2, 32.5)), 27, 'a change of trains is one ride');
  assert.equal(cost(leg(3, 32, 32.1), leg(0, 32.1, 32.2, now + 5400)), 8, 'free transfer');
  assert.equal(cost(leg(3, 32, 32.1), leg(3, 32.1, 32.2, now + 5401)), 16, 'after ninety minutes');
  assert.equal(cost(leg(3, 32, 32.1), leg(2, 32.1, 32.2), leg(3, 32.2, 32.3, now + 3600)), 19.5, 'a train between two buses');
  assert.equal(cost(leg(3, 32, 32.1), leg(3, 32.1, 32.4)), 22.5, 'a long ride is paid by itself');
  assert.equal(cost(leg(5, 32, 32.1)), undefined, 'cable car');
  assert.equal(cost(leg(3, 32, 32.1), leg(715, 32.1, 32.2)), undefined);
  assert.equal(fareText({ price: 14.5 }), '₪14.5');
  assert.equal(tripFare([leg(3, 32, 32.1, Date.parse('2027-01-24T12:00:00+02:00') / 1000)]).dated, false);
  assert.equal(tripFare([leg(3, 32, 32.1, Date.parse('2027-01-25T06:00:00+02:00') / 1000)]).dated, true);
  assert.equal(live.delayText(now + 240, now), 'איחור 4 דק׳');
  assert.equal(live.delayText(now - 120, now), 'מקדים ב־2 דק׳');
  assert.equal(live.delayText(now + 20, now), 'בזמן');
});

test('Search opens at the top; live times, late and passed buses on the stop board and on a trip', async (t) => {
  const d = new DatabaseSync('israel.db', { readOnly: true });
  const db = { getAllAsync: async (sql, ...args) => d.prepare(sql).all(...args) };
  const previous = Date.now, priorAnswer = liveAnswer;
  const at = Date.parse('2026-12-20T08:26:00+02:00') / 1000;
  Date.now = () => at * 1000;
  const q = load(path.resolve('transit/src/queries.ts'));
  const meta = await q.metadata(db);
  const [stop] = await q.findStops(db, '61467');
  const info = d.prepare('SELECT p.route FROM patterns p WHERE p.id=?');
  // A bus on its way that is now where the timetable puts it `late` seconds ago.
  const bus = async (ride, late, position) => {
    const seen = q.now(), all = await q.calls(db, ride.pattern), stop = all.find((c) => c.seq === ride.seq);
    const origin = ride.depart - stop.dep, x = position ?? seen - late - origin;
    const i = all.findIndex((c, n) => all[n + 1]?.arr > x);
    if (x <= 0 || i < 0) return;
    const [m, n] = [all[i], all[i + 1]], f = Math.max(0, x - m.dep) / (n.arr - m.dep || 1);
    const pace = late > 0 && x >= 300 ? Math.min(1.3, 1 + late / x) : 1;
    return {
      ride,
      eta: seen + (stop.arr - x) * pace,
      row: [info.get(ride.pattern).route, origin, seen, m.seq, m.lat + f * (n.lat - m.lat), m.lon + f * (n.lon - m.lon)].join(','),
    };
  };
  const collect = async (rides, late) => (await Promise.all(rides.map((r) => bus(r, late)))).filter(Boolean);
  const upcoming = await q.departures(db, meta, stop.id, at);
  const earlier = (await q.departures(db, meta, stop.id, at - 3600)).filter((r) => r.depart < at - 60);
  assert.ok(upcoming.length > 4 && earlier.length, 'busy stop');
  const onWay = (await collect(upcoming.filter((r) => r.mode === 3 && r.depart > at + 120), 240))[0];
  const missed = (await collect(earlier.filter((r) => r.mode === 3), 900)).find((b) => b.eta > at + 60);
  const passed = upcoming.find((r) => r.mode === 3 && r !== onWay.ride && r.depart > at + 60);
  const beyond = (await q.calls(db, passed.pattern)).find((c) => c.seq === passed.seq + 2);
  const ahead = await bus(passed, 0, beyond.dep + 1);
  assert.ok(onWay && missed && ahead, 'buses for the test');
  let buses = [onWay, missed, ahead];
  liveAnswer = async () => [String(at), ...buses.map((b) => b.row)].join(';');
  let tree;
  t.after(() => {
    if (tree) act(() => tree.unmount());
    Date.now = previous;
    liveAnswer = priorAnswer;
    d.close();
  });
  const content = (e) => typeof e === 'string' ? e : e.children.map(content).join('');
  const buttons = () => tree.root.findAllByType('Pressable');
  const until = async (fn, msg) => {
    for (let i = 0; i < 100; i++) {
      if (fn()) return;
      await act(async () => delay(25));
    }
    assert.fail(msg + ': ' + content(tree.root).slice(0, 900));
  };
  const tap = async (label) => {
    const el = () => buttons().find((e) => e.props.accessibilityLabel === label || content(e) === label)
      ?? buttons().find((e) => content(e).includes(label));
    await until(el, label);
    await act(async () => { await el().props.onPress(); });
  };
  const type = (v) => act(async () => tree.root.findByType('TextInput').props.onChangeText(v));
  // Earlier tests used other clocks and a failing service.
  for (const name of ['useLive.ts', 'TransitPane.tsx']) cache.delete(path.resolve('transit/src/' + name));
  const Pane = load(path.resolve('transit/src/TransitPane.tsx')).default;
  await act(async () => { tree = create(React.createElement(Pane, { db })); });
  await tap('תחנות');
  await type('61467');
  await tap('תחנה 61467');
  await until(() => content(tree.root).includes('זמן אמת משוער'), 'live board');
  const rows = () => buttons().map(content).filter((x) => x.includes('זמן אמת · '));
  await until(() => rows().length, 'live rows');
  assert.equal(rows().length, 2);
  for (const b of [onWay, missed]) {
    const row = rows().find((x) => x.includes('בלוח ' + q.clock(b.ride.atStop)));
    assert.ok(row, rows().join('\n'));
    const shown = Number(row.match(/איחור (\d+) דק׳/)[1]);
    assert.ok(Math.abs(shown - (b.eta - b.ride.atStop) / 60) <= 1.1, row);
  }
  const stationRows = await load(path.resolve('transit/src/Live.ts')).stationRows(db, meta, stop.id, at, upcoming, load(path.resolve('transit/src/Live.ts')).parseBuses(await liveAnswer()), at);
  assert.ok(!stationRows.some((r) => r.ride.trip === passed.trip && r.ride.seq === passed.seq), 'a bus that already passed is not offered');
  assert.equal(stationRows.length, upcoming.length, 'one late bus is added and one passed bus removed');

  // The bus that was on its way stops reporting.
  assert.ok(!content(tree.root).includes('עוד לא רואים אוטובוס'));
  buses = [missed, ahead];
  await tap('חיפוש');
  await type('61467');
  await tap('תחנה 61467');
  await until(() => buttons().some((e) => /עוד לא רואים אוטובוס בדרך\. היה אמור לצאת מתחנת המוצא ב־\d\d:\d\d/.test(content(e))), 'missing bus');

  // The destination editor is the first visible thing on the page.
  await tap('מסלול מכאן');
  const hidden = (e) => {
    for (let p = e; p; p = p.parent) if ([p.props.style].flat(3).some((x) => x?.display === 'none')) return true;
    return false;
  };
  const input = tree.root.findByType('TextInput');
  assert.ok(!hidden(input));
  for (const label of ['תחנות', 'קווים']) assert.ok(hidden(buttons().find((e) => content(e) === label)), label);
  assert.ok(hidden(buttons().find((e) => e.props.accessibilityLabel?.startsWith('בחירת תחנת מוצא'))));
  await tap('ביטול');
  assert.ok(!hidden(buttons().find((e) => content(e) === 'קווים')));
  await tap('חיפוש תחנת יעד');

  // Direct trip from the same stop: the live time replaces the printed one.
  const all = await q.departures(db, meta, stop.id, at);
  buses = await collect(all.filter((r) => r.mode === 3 && r.depart > at + 300 && r.depart <= at + 3600), 180);
  const { ride, eta } = buses[0];
  const target = (await q.calls(db, ride.pattern)).find((c) => c.seq >= ride.seq + 8 && c.alight === 0);
  await type(target.code);
  await tap('תחנה ' + target.code);
  const cards = () => buttons().filter((e) => e.props.accessibilityLabel?.startsWith('יציאה '));
  await until(() => cards().some((e) => e.props.accessibilityLabel.includes('בזמן אמת')), 'live trip');
  const card = () => cards().find((e) => e.props.accessibilityLabel.includes('קו ' + ride.line + ' בזמן אמת ב־'));
  assert.ok(card(), cards().map((e) => e.props.accessibilityLabel).join('\n'));
  const board = content(card().findByProps({ testID: 'next-departures' }));
  assert.match(board, /^יוצא בעוד \d+ דק׳, \d\d:\d\d, \d\d:\d\d מתחנת /);
  assert.ok(Math.abs(Number(board.match(/בעוד (\d+)/)[1]) - (eta - at) / 60) <= 1.1, board);
  assert.match(content(card().findByProps({ testID: 'fare' })), /^₪(8|14\.5|19)$/);
  await act(async () => card().props.onPress());
  assert.ok(content(tree.root).includes('נסיעה בודדת לפי מרחק, לפני הנחות'));
  const chips = () => buttons().filter((e) => e.props.accessibilityLabel?.startsWith('בחירת חלופה')).length;
  assert.equal(chips(), 6);
  await act(async () => buttons().find((e) => /^כל \d+ המועדים$/.test(content(e))).props.onPress());
  assert.ok(chips() > 6);
  await until(() => /זמן אמת · מגיע לתחנה ב־\d\d:\d\d · איחור \d+ דק׳/.test(content(tree.root)), 'live leg');
  assert.ok(liveAsked.at(-1).every((r) => /^\d+$/.test(r)));

  // Reminders of a near trip are handed to the background follower, with everything it needs.
  const native = stubs['react-native'].NativeModules.LiveBuses;
  let plan, stopped = 0;
  native.watching = async () => (plan ? JSON.parse(plan).key : '');
  native.watch = async (p) => { plan = p; };
  native.unwatch = async () => { plan = undefined; stopped++; };
  const before = reminders.size;
  await tap('תזכורות יציאה וירידה');
  await until(() => content(tree.root).includes('התזכורות פועלות לפי זמן אמת'), 'live reminders');
  assert.equal(reminders.size, before, 'no second set of reminders');
  const [leg] = JSON.parse(plan).legs;
  assert.equal(leg.route, info.get(ride.pattern).route);
  assert.equal(leg.line, ride.line);
  assert.ok(leg.walk >= 120 && leg.alight > leg.board && leg.calls.every((c) => c.length === 5));
  assert.equal(leg.origin + leg.calls.find((c) => c[0] === leg.board)[2], leg.depart);
  assert.equal(leg.origin + leg.calls.find((c) => c[0] === leg.alight)[1], leg.arrive);
  await tap('הפסקת התזכורות');
  await until(() => content(tree.root).includes('התזכורות הופסקו'), 'stopped');
  assert.equal(stopped, 1);
  native.watch = async () => { throw Error('watch'); };
  await tap('תזכורות יציאה וירידה');
  await until(() => content(tree.root).includes('תזכורות לפי הלוח'), 'falls back to the timetable');
  delete native.watch; delete native.watching; delete native.unwatch;

  // The companion shows the bus, how far it is and when it comes.
  await tap('מפה וליווי נסיעה');
  await until(() => content(tree.root).includes('האוטובוס מגיע אליך בעוד'), 'live companion');
  assert.match(content(tree.root), /האוטובוס מגיע אליך בעוד \d+ דק׳ · (עוד \d+ תחנות|בתחנה שלפניך) · /);
  assert.match(content(tree.root), /מיקום האוטובוס נקלט לפני/);
  assert.ok(content(tree.root).includes('נותרו') === false, 'not on the bus yet');
  await until(() => tree.root.findAllByType('Marker').some((m) => m.props.title === 'קו ' + ride.line + ' · מיקום אחרון'), 'bus on the map');
  await tap('חזרה למסלולים');
  // A refusal must fall back to the timetable and say so.
  liveAnswer = async () => { throw Object.assign(Error('403'), { code: '403' }); };
  Date.now = () => (at + 180) * 1000;
  await tap('תחנות');
  await type('61467');
  await tap('תחנה 61467');
  await until(() => content(tree.root).includes('אין זמן אמת כרגע · שגיאה 403 · מוצגות שעות הלוח'), 'fallback');
  await until(() => buttons().some((e) => /בעוד \d+ דק׳/.test(content(e))), 'timetable rows');
});

test('Opening screen: add home and work, the next trip and price from here, stops with live times, and going back', async (t) => {
  const d = new DatabaseSync('israel.db', { readOnly: true });
  const db = { getAllAsync: async (sql, ...args) => d.prepare(sql).all(...args) };
  const previous = { now: Date.now, answer: liveAnswer, allowed: gpsAllowed, fix, stored: new Map(storage) };
  const at = Date.parse('2026-12-20T08:26:00+02:00') / 1000;
  Date.now = () => at * 1000;
  storage.clear();
  gpsAllowed = false;
  const rn = stubs['react-native'];
  // Earlier tests leave their own positions behind.
  const geo = stubs['expo-location'], savedGeo = { ...geo };
  geo.getLastKnownPositionAsync = async () => null;
  geo.getCurrentPositionAsync = async () => ({ coords: fix, timestamp: Date.now() });
  rn.Platform = { OS: 'android' };
  let prompts = 0;
  rn.PermissionsAndroid = {
    check: async () => gpsAllowed,
    requestMultiple: async (names) => {
      prompts++;
      gpsAllowed = true;
      return Object.fromEntries(names.map((n) => [n, 'granted']));
    },
  };
  for (const name of ['useLive.ts', 'Position.ts', 'Home.tsx', 'TransitPane.tsx']) cache.delete(path.resolve('transit/src/' + name));
  const q = load(path.resolve('transit/src/queries.ts'));
  const meta = await q.metadata(db);
  const [stop] = await q.findStops(db, '61467');
  liveAnswer = async () => String(at);
  let tree;
  let back;
  const addBack = rn.BackHandler.addEventListener;
  rn.BackHandler.addEventListener = (_, fn) => { back = fn; return { remove() {} }; };
  t.after(() => {
    if (tree) act(() => tree.unmount());
    Date.now = previous.now;
    liveAnswer = previous.answer;
    gpsAllowed = previous.allowed;
    fix = previous.fix;
    Object.assign(geo, savedGeo);
    storage.clear();
    previous.stored.forEach((v, k) => storage.set(k, v));
    delete rn.Platform;
    delete rn.PermissionsAndroid;
    rn.BackHandler.addEventListener = addBack;
    d.close();
  });
  const content = (e) => typeof e === 'string' ? e : e.children.map(content).join('');
  const buttons = () => tree.root.findAllByType('Pressable');
  const until = async (fn, msg) => {
    for (let i = 0; i < 160; i++) {
      if (fn()) return;
      await act(async () => delay(25));
    }
    assert.fail(msg + ': ' + content(tree.root).slice(0, 900));
  };
  const has = (v) => content(tree.root).includes(v);
  const tap = async (label) => {
    const el = () => buttons().find((e) => e.props.accessibilityLabel === label || content(e) === label)
      ?? buttons().find((e) => content(e).includes(label));
    await until(el, label);
    await act(async () => { await el().props.onPress(); });
  };
  const type = (v) => act(async () => tree.root.findByType('TextInput').props.onChangeText(v));
  const mount = async () => {
    const Pane = load(path.resolve('transit/src/TransitPane.tsx')).default;
    await act(async () => { tree = create(React.createElement(Pane, { db })); });
  };
  const card = (kind) => tree.root.findAllByProps({ testID: 'place-' + kind }).find((e) => e.type === 'Pressable');

  // First time: nothing saved, no location request.
  await mount();
  await until(() => has('המקומות שלך'), 'first time');
  assert.ok(has('לאן נוסעים?') && has('תחנה קבועה'));
  assert.equal(prompts, 0);

  // Home is a stop some way down a direct line. Cancelling keeps everything empty.
  const start = (await q.departures(db, meta, stop.id, at)).filter((r) => r.mode === 3 && r.depart > at + 900)[0];
  const target = (await q.calls(db, start.pattern)).find((c) => c.seq >= start.seq + 8 && c.alight === 0);
  await tap('הוספה בית');
  assert.ok(has('איפה הבית?'));
  await tap('ביטול');
  assert.ok(has('המקומות שלך'));
  await tap('הוספה בית');
  await type(target.code);
  await tap('תחנה ' + target.code);
  await until(() => has('נסיעות מהמיקום שלך'), 'saved');
  assert.equal(JSON.parse(storage.get('transit.places.v1')).home.code, target.code);

  // Without permission it explains, and asks only after a press.
  await until(() => has('איתור המיקום שלי'), 'asks for a press');
  assert.equal(prompts, 0);
  fix = { latitude: stop.lat, longitude: stop.lon, accuracy: 9 };
  await tap('איתור המיקום שלי');
  assert.equal(prompts, 1);
  await until(() => card('home')?.props.accessibilityLabel.includes('יציאה'), 'next trip');
  assert.match(card('home').props.accessibilityLabel, /^הביתה, .+, יציאה (בעוד|ב־|עכשיו).*, הגעה \d\d:\d\d, .+, מחיר ₪\d+/);

  // The place is the same as the best trip of the full search.
  const point = q.locationPoint(stop.lat, stop.lon, 9);
  const [saved] = await q.getStops(db, [target.id]);
  const { rows } = await q.searchTrips(db, meta, point, saved, at);
  const [best] = q.rankPlans(q.worthwhile(rows), 'best');
  assert.ok(card('home').props.accessibilityLabel.includes('הגעה ' + q.clock(best.reach, at)));

  // A saved stop, with a bus that is on its way.
  storage.set('transit.favoriteStops.v1', JSON.stringify([{ id: stop.id, code: stop.code }]));
  const ride = (await q.departures(db, meta, stop.id, at)).find((r) => r.mode === 3);
  const calls = await q.calls(db, ride.pattern), own = calls.find((c) => c.seq === ride.seq);
  const route = (await q.patternRoute(db, ride.pattern)).route;
  const origin = ride.depart - own.dep, near = calls.find((c) => c.seq === ride.seq - 2);
  liveAnswer = async () => [String(at), [route, origin, at, near.seq, near.lat, near.lon].join(',')].join(';');
  act(() => tree.unmount());
  await mount();
  const stopCard = () => tree.root.findAllByProps({ testID: 'home-stop' }).find((e) => e.type === 'Pressable');
  await until(() => stopCard() && /בעוד \d+ דק׳|עכשיו|בעוד דקה/.test(content(stopCard())), 'live stop');
  assert.match(content(stopCard()), new RegExp(stop.code + ' · 0 מ׳ ממך'));
  assert.equal(prompts, 1, 'permission is remembered');

  // Opening a stop and pressing back returns here, and so does a trip.
  await act(async () => stopCard().props.onPress());
  await until(() => has('הגעות לתחנה'), 'stop board');
  await act(async () => { back(); });
  await until(() => has('נסיעות מהמיקום שלך'), 'back home');
  await until(() => card('home')?.props.accessibilityLabel.includes('יציאה'), 'trip again');
  await act(async () => card('home').props.onPress());
  await until(() => buttons().some((e) => e.props.accessibilityLabel?.startsWith('יציאה ')), 'full results');
  await act(async () => { back(); });
  await until(() => has('נסיעות מהמיקום שלך'), 'back home again');
  await act(async () => { assert.equal(back(), false); });

  // Search starts from here. Work can be the present position, and a place can be removed.
  await tap('לאן נוסעים?');
  assert.equal(tree.root.findByType('TextInput').props.accessibilityLabel, 'חיפוש תחנת יעד');
  await tap('בית');
  await until(() => has('הוספה'), 'home tab');
  await tap('הוספה עבודה');
  await tap('המיקום הנוכחי שלי');
  await until(() => card('work')?.props.accessibilityLabel.includes('המקום הזה ממש לידך'), 'at work');
  assert.ok(JSON.parse(storage.get('transit.places.v1')).work.address);
  await tap('עריכת המקומות');
  await tap('הסרת בית');
  await until(() => !JSON.parse(storage.get('transit.places.v1')).home, 'removed');
  await tap('סיום עריכה');
  assert.ok(!card('home') && card('work'));
});

test('Plan B after a missed change, the last trip of the day and the shaded side', async (t) => {
  const d = new DatabaseSync('israel.db', { readOnly: true });
  const db = { getAllAsync: async (sql, ...args) => d.prepare(sql).all(...args) };
  const previous = Date.now;
  const clockAt = (text) => { const v = Date.parse(text) / 1000; Date.now = () => v * 1000; return v; };
  const q = load(path.resolve('transit/src/queries.ts'));
  const { backupTrip, waysOn, backupText, lastTrip, lastMatters, lastWhen, worstBackup } = load(path.resolve('transit/src/Plans.ts'));
  const { sun, sunnySide } = load(path.resolve('transit/src/Shade.ts'));
  let tree;
  t.after(() => {
    if (tree) act(() => tree.unmount());
    Date.now = previous;
    d.close();
  });
  const meta = await q.metadata(db);

  // The sun over Jerusalem: noon on the shortest and the longest day, and a winter sunset.
  const near = (got, want, by) => assert.ok(Math.abs(got - want) < by, got + ' is not ' + want);
  const noon = sun(Date.parse('2026-12-22T11:37+02:00') / 1000, 31.78, 35.22);
  near(noon.height, 34.8, 0.2);
  near(noon.azimuth, 180, 1);
  near(sun(Date.parse('2026-06-21T12:40+03:00') / 1000, 31.78, 35.22).height, 81.7, 0.2);
  near(sun(Date.parse('2026-12-22T16:40+02:00') / 1000, 31.78, 35.22).height, -0.8, 0.5);
  // Going north in the morning the sun is on the right. Going south it is on the left.
  const north = [{ lat: 31.7, lon: 35.2 }, { lat: 31.8, lon: 35.2 }];
  const morning = Date.parse('2026-12-22T08:30+02:00') / 1000, half = 1800;
  assert.equal(sunnySide(north, morning, morning + half), 'right');
  assert.equal(sunnySide([...north].reverse(), morning, morning + half), 'left');
  assert.equal(sunnySide([north[0], north[1], north[0]], morning, morning + half), undefined, 'there and back');
  assert.equal(sunnySide(north, morning, morning + 300), undefined, 'too short');
  assert.equal(sunnySide(north, morning + 12 * 3600, morning + 12 * 3600 + half), undefined, 'night');
  const midday = Date.parse('2026-12-22T11:25+02:00') / 1000;
  assert.equal(sunnySide(north, midday, midday + half), undefined, 'the sun is behind');

  // Service days end at four in the morning.
  const day = (v) => q.serviceDay(Date.parse(v) / 1000);
  assert.equal(day('2026-12-25T03:00+02:00').end, Date.parse('2026-12-25T04:00+02:00') / 1000);
  assert.equal(day('2026-12-25T05:00+02:00').end, Date.parse('2026-12-26T04:00+02:00') / 1000);
  assert.equal(day('2026-12-26T01:00+02:00').weekday, 5);

  // Find a recommended trip with a change between two ordinary places.
  const at = clockAt('2026-12-22T16:30:00+02:00');
  const pool = d.prepare("SELECT s.id,s.name,s.lat,s.lon FROM stops s WHERE s.city='ירושלים' AND EXISTS(SELECT 1 FROM visits v WHERE v.stop=s.id) ORDER BY (s.id*7919)%100003 LIMIT 120").all();
  let from, to, trip;
  for (let i = 0; i < 60 && !trip; i += 4) {
    const a = pool[i], b = pool.find((p, j) => j > i && q.metersBetween(a, p) > 6000);
    if (!b) continue;
    from = q.addressPoint('מוצא לבדיקה', a.lat, a.lon);
    to = q.addressPoint('יעד לבדיקה', b.lat, b.lon);
    const { rows } = await q.searchTrips(db, meta, from, to, at);
    const [best] = q.rankPlans(q.worthwhile(rows.filter((p) => p.leave >= at)), 'best');
    if (best?.changes === 1 && (await backupTrip(db, meta, best, 0, from, to))) trip = best;
  }
  assert.ok(trip, 'a trip with a change');
  const backup = await backupTrip(db, meta, trip, 0, from, to);
  const missed = trip.legs[1].ride;
  assert.equal(backup.trip.legs[0], trip.legs[0], 'the first ride stays');
  assert.equal(backup.trip.leave, trip.leave);
  assert.ok(backup.next.ride.depart > missed.depart && backup.next.ride.trip !== missed.trip);
  assert.ok(backup.trip.reach >= backup.next.arrive);
  assert.match(backupText(backup, at), /ב־\d\d:\d\d, הגעה \d\d:\d\d/);
  // A first bus that is an hour late moves the search with it.
  const late = await backupTrip(db, meta, trip, 0, from, to, {}, { arrive: trip.legs[0].arrive + 3600 });
  assert.ok(late.next.ride.depart >= trip.legs[0].arrive + 3600);
  // The follower takes several ways on: each can still be caught later than the one before it.
  const ways = await waysOn(db, meta, trip, 0, from, to, {}, {}, 4);
  assert.equal(ways[0].trip.key, backup.trip.key);
  assert.ok(ways.length > 1 && ways.every((w, i) => !i || w.leave > ways[i - 1].leave));
  const { watchPlan } = load(path.resolve('transit/src/Live.ts'));
  const plan = JSON.parse(await watchPlan(db, trip, [ways.map((w) => ({ ...w, text: 'x' }))]));
  assert.equal(plan.legs[0].ways.length, 0);
  assert.deepEqual(plan.legs[1].ways.map((w) => w.leave), ways.map((w) => w.leave));
  assert.ok(plan.legs[1].ways.every((w) => w.legs[0].depart >= w.leave && w.legs[0].calls.length > 1));
  assert.equal(worstBackup([backup, null]), null);
  assert.equal(worstBackup([backup, { ...backup, late: 999 }]).late, 999);

  // Nothing on the list may leave after "the last trip", and on Friday it is said early.
  const friday = Date.parse('2026-12-25T12:30:00+02:00') / 1000;
  const last = await lastTrip(db, meta, from, to, friday);
  assert.ok(last.trip && last.shabbat && lastMatters(last, friday));
  assert.ok(sun(last.trip.leave, from.lat, from.lon).height > 0);
  assert.equal(lastWhen(last), 'לפני שבת');
  const after = await q.searchTrips(db, meta, from, to, last.trip.leave + 60);
  const wide = 2 * (last.trip.reach - last.trip.leave);
  assert.ok(!after.rows.some((p) => p.depart < last.end && p.reach - p.leave < wide), 'nothing later');
  const tuesday = await lastTrip(db, meta, from, to, at);
  assert.ok(!tuesday.shabbat && lastWhen(tuesday) === 'להיום');
  assert.equal(lastMatters(tuesday, tuesday.trip.leave - 3600), true);
  assert.equal(lastMatters({ ...tuesday, trip: { ...tuesday.trip, leave: at + 6 * 3600 } }, at), false);
  assert.equal(await lastTrip(db, meta, from, to, Date.parse(meta.lastDay + 'T12:00:00Z') / 1000 + 86400), undefined);

  // On the screen: the first card says it without a press, and the companion can change to it.
  storage.set('transit.places.v1', '{}');
  for (const name of ['Home.tsx', 'TransitPane.tsx']) cache.delete(path.resolve('transit/src/' + name));
  liveAnswer = async () => { throw Object.assign(Error('503'), { code: '503' }); };
  const content = (e) => typeof e === 'string' ? e : e.children.map(content).join('');
  const has = (v) => content(tree.root).includes(v);
  const buttons = () => tree.root.findAllByType('Pressable');
  const until = async (fn, msg) => {
    for (let i = 0; i < 240; i++) {
      if (fn()) return;
      await act(async () => delay(25));
    }
    assert.fail(msg + ': ' + content(tree.root).slice(0, 1200));
  };
  const tap = async (label) => {
    const el = () => buttons().find((e) => e.props.accessibilityLabel === label || content(e) === label);
    await until(el, label);
    await act(async () => { await el().props.onPress(); });
  };
  const show = async (a, b) => {
    storage.set('transit.places.v1', JSON.stringify({ work: b }));
    storage.set('transit.favoriteStops.v1', '[]');
    const Pane = load(path.resolve('transit/src/TransitPane.tsx')).default;
    if (tree) act(() => tree.unmount());
    await act(async () => { tree = create(React.createElement(Pane, { db })); });
    const home = () => tree.root.findAll((e) => typeof e.type === 'function' && e.type.name === 'Home')[0];
    await until(home, 'home');
    await act(async () => home().props.openTrip(a, b));
  };
  await show(from, to);
  const cards = () => buttons().filter((e) => e.props.accessibilityLabel?.startsWith('יציאה '));
  await until(() => cards().length && cards()[0].props.accessibilityLabel.includes('אם ההחלפה מתפספסת: '), 'backup line');
  assert.ok(content(cards()[0]).includes(backupText(backup, at)), content(cards()[0]) + ' / ' + backupText(backup, at));
  await act(async () => cards()[0].props.onPress());
  await until(() => tree.root.findAllByProps({ testID: 'missed-change' }).some((e) => e.type === 'Text'), 'inside the card');
  await tap('מפה וליווי נסיעה');
  await until(() => has('תוכנית ב׳ אם ההחלפה מתפספסת'), 'companion');
  await tap('מעבר לתוכנית ב׳');
  await until(() => has('קו ' + backup.next.ride.line) || has('רכבת ' + backup.next.ride.line), 'the new trip');
  assert.ok(!has('קו ' + missed.line) || backup.next.ride.line === missed.line);
  await tap('חזרה למסלולים');

  // Friday noon: the end of service is said for both directions.
  clockAt('2026-12-25T12:30:00+02:00');
  await show(from, to);
  await until(() => tree.root.findAllByProps({ testID: 'last-there' }).length, 'last trip');
  assert.match(content(tree.root.findAllByProps({ testID: 'last-there' })[0]), /^הנסיעה האחרונה לפני שבת: יציאה ב־1\d:\d\d, /);
  assert.match(content(tree.root.findAllByProps({ testID: 'last-back' })[0]), /^לחזרה · /);
});

test('Share or save an open trip, a fixed trip, the alarm before getting off and "on my way"', async (t) => {
  const d = new DatabaseSync('israel.db', { readOnly: true });
  const db = { getAllAsync: async (sql, ...args) => d.prepare(sql).all(...args) };
  const previous = Date.now;
  Date.now = () => Date.parse('2026-12-20T08:26:00+02:00');
  const rn = stubs['react-native'], native = rn.NativeModules.LiveBuses;
  const messages = [], calls = [], savedStorage = new Map(storage);
  rn.Share = { share: async ({ message }) => { messages.push(message); } };
  const said = { tasks: [], notes: [], alarms: [], changed: 0 };
  const outside = {
    addTask: async (x) => { said.tasks.push(x); },
    addNote: async (x) => { said.notes.push(x); },
    addAlarm: async (x) => { said.alarms.push(x); return x.at > Date.now() / 1000; },
    changed: () => { said.changed++; },
  };
  let state = '';
  native.state = async () => state;
  native.watching = async () => state.split(',').slice(2).join(',');
  const keep = (kind) => async (plan, start) => {
    const p = JSON.parse(plan);
    calls.push([kind, p, start]);
    state = [p.remind ? 1 : 0, p.wake, p.key].join();
  };
  native.watch = keep('watch');
  native.prepare = keep('prepare');
  native.unwatch = async () => { calls.push(['unwatch']); state = ''; };
  storage.delete('transit.trips.v1');
  storage.delete('transit.trips.v2');
  storage.delete('transit.wakeStops.v1');
  let tree;
  t.after(() => {
    if (tree) act(() => tree.unmount());
    Date.now = previous;
    delete rn.Share;
    for (const k of ['state', 'watching', 'watch', 'prepare', 'unwatch']) delete native[k];
    storage.clear();
    savedStorage.forEach((v, k) => storage.set(k, v));
    d.close();
  });
  const content = (e) => (typeof e === 'string' ? e : e.children.map(content).join(''));
  const all = () => content(tree.root);
  const buttons = () => tree.root.findAllByType('Pressable');
  const until = async (fn, msg) => {
    for (let i = 0; i < 160; i++) {
      if (fn()) return;
      await act(async () => delay(25));
    }
    assert.fail(msg + ': ' + all().slice(-900));
  };
  const find = (label) => buttons().find((e) => e.props.accessibilityLabel === label || content(e) === label);
  const tap = async (label) => {
    await until(() => find(label), label);
    await act(async () => { await find(label).props.onPress(); });
  };
  const { OutsideContext } = load(path.resolve('transit/src/Outside.ts'));
  const Pane = load(path.resolve('transit/src/TransitPane.tsx')).default;
  await act(async () => {
    tree = create(React.createElement(OutsideContext.Provider, { value: outside }, React.createElement(Pane, { db })));
  });
  const type = (v) => act(async () => tree.root.findAllByType('TextInput')[0].props.onChangeText(v));
  await tap('מסלול');
  await tap('בחירת תחנת מוצא');
  await type('61467');
  await tap('תחנה 61467').catch(async () => {
    await act(async () => { await buttons().find((e) => content(e).includes('תחנה 61467')).props.onPress(); });
  });
  await type('57919');
  await until(() => buttons().some((e) => content(e).includes('תחנה 57919')), 'target');
  await act(async () => { await buttons().find((e) => content(e).includes('תחנה 57919')).props.onPress(); });
  const cards = () => buttons().filter((e) => e.props.accessibilityLabel?.startsWith('יציאה '));
  await until(() => cards().length, 'results');
  await act(async () => cards()[0].props.onPress());

  // One button, and a window with five choices.
  assert.ok(!all().includes('מה לעשות עם הנסיעה?'));
  await tap('📤 שתף או שמור את הנסיעה');
  for (const text of ['מה לעשות עם הנסיעה?', 'הודעה מוכנה לוואטסאפ', 'הוסף למשימות', 'שמור בפתק', 'שמור נסיעה', 'שעון מעורר לנסיעה'])
    assert.ok(all().includes(text), text);
  await tap('שתף');
  assert.match(messages[0], /^🚌 .+ ← .+\nיום ראשון 20\/12\nלצאת ב־\d\d:\d\d, הגעה ב־\d\d:\d\d\n/);
  assert.match(messages[0], /• \d\d:\d\d · קו 140 לכיוון /);
  assert.ok(!messages[0].includes('(תחנה '));
  const leave = messages[0].match(/לצאת ב־(\d\d:\d\d)/)[1];
  const unix = Date.parse('2026-12-20T' + leave + ':00+02:00') / 1000;
  await tap('הוסף למשימות');
  await until(() => said.tasks.length, 'task');
  assert.equal(said.tasks[0].day, '2026-12-20');
  const minute = (v) => Math.floor(v / 60) * 60;
  assert.equal(minute(said.tasks[0].remindAt), unix - 600);
  assert.ok(said.tasks[0].notes.includes('(תחנה '));
  await tap('שמור בפתק');
  assert.ok(said.notes[0].body.includes('ירידה ב־'));
  await tap('30 דק׳');
  assert.equal(minute(said.alarms[0].at), unix - 1800);
  assert.ok(all().includes(said.alarms[0].at > Date.now() / 1000 ? 'השעון יצלצל ב־' : 'כבר עברה'));

  // Saved, and taken every Sunday.
  await tap('שמור נסיעה');
  await until(() => all().includes('נשמר ב״נסיעות שמורות״'), 'saved');
  await tap('שמירת הנסיעה הקבועה');
  await until(() => all().includes('נסיעה קבועה · כל יום ראשון ב־' + leave), 'fixed');
  const [kept] = JSON.parse(storage.get('transit.trips.v2'));
  assert.deepEqual(kept.fixed, { days: [0], time: leave });
  assert.equal(said.changed, 1);
  await tap('סגירה');
  assert.ok(!all().includes('מה לעשות עם הנסיעה?'));

  // The alarm: two stops unless another number is chosen, alone or together with the reminders.
  await tap('🔔 העיר אותי לפני הירידה');
  await until(() => calls.length === 1, 'alarm');
  assert.equal(calls[0][0], 'watch');
  assert.equal(calls[0][1].wake, 2);
  assert.equal(calls[0][1].remind, false);
  await until(() => all().includes('אעיר אותך שתי תחנות לפני כל ירידה'), 'message');
  await tap('שלוש תחנות');
  assert.equal(calls[1][1].wake, 3);
  assert.equal(storage.get('transit.wakeStops.v1'), '3');
  await tap('תזכורות יציאה וירידה');
  await until(() => calls.length === 3, 'both');
  assert.deepEqual([calls[2][1].remind, calls[2][1].wake], [true, 3]);
  await tap('הפסקת התזכורות');
  await until(() => calls.length === 4, 'only the alarm');
  assert.deepEqual([calls[3][1].remind, calls[3][1].wake], [false, 3]);
  await tap('ביטול ההתראה לפני הירידה');
  await until(() => calls.at(-1)[0] === 'unwatch', 'off');

  await tap('מפה וליווי נסיעה');
  await tap('👋 אני בדרך');
  assert.match(messages.at(-1), /^👋 אני בדרך ל.+\nקו 140.*\nאגיע בערך ב־\d\d:\d\d \(לפי הלוח\)$/);
});

test('Late buses change the order, small delays do not, and a missed change goes last', () => {
  const live = load(path.resolve('transit/src/Live.ts'));
  const ride = (trip, depart) => ({ trip, seq: 1, depart });
  const card = (key, legs, walkParts = legs.map(() => 0).concat(0)) => ({
    key,
    options: [],
    trip: {
      key, changes: legs.length - 1, walkingTime: 0, walking: 0, walkParts, beforeMinutes: walkParts[0],
      leave: legs[0][1], reach: legs.at(-1)[2],
      legs: legs.map(([trip, depart, arrive]) => ({ ride: ride(trip, depart), arrive })),
    },
  });
  const a = card('a', [['a', 1000, 3000]]), b = card('b', [['b', 1000, 3300]]);
  const c = card('c', [['c1', 1000, 1600], ['c2', 1900, 2800]]);
  const call = (trip, depart, late, gone = false) =>
    [live.liveKey(ride(trip, depart)), { eta: depart + late, scheduled: depart, gone, stops: 1 }];
  const order = (...calls) => live.liveOrder([a, b, c], 'arrive', new Map(calls), 900).map((x) => x.key).join('');
  assert.equal(order(), 'cab');
  assert.equal(order(call('a', 1000, 120)), 'cab', 'two minutes are not a reason to move');
  assert.equal(order(call('a', 1000, 600)), 'cba');
  assert.equal(order(call('c1', 1000, 400)), 'abc', 'the change is missed');
  assert.equal(order(call('c1', 1000, 400), call('c2', 1900, 300)), 'acb', 'both are late');
  assert.equal(order(call('a', 1000, 0, true)), 'cba', 'already left');
});
