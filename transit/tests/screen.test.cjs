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
const stubs = {
  'react-native': {
    Pressable: 'Pressable',
    ScrollView: 'ScrollView',
    Text: 'Text',
    View: 'View',
    TextInput: 'TextInput',
    ActivityIndicator: 'ActivityIndicator',
    StyleSheet: { create: (x) => x, hairlineWidth: 1 },
    BackHandler: { addEventListener: () => ({ remove() {} }) },
    Keyboard: { dismiss() {} },
  },
  '@expo/vector-icons/Feather': 'Feather',
  '@react-native-async-storage/async-storage': {
    getItem: async (k) => storage.get(k),
    setItem: async (k, v) => storage.set(k, v),
  },
  'expo-location': {
    requestForegroundPermissionsAsync: async () => ({ granted: false }),
    getCurrentPositionAsync: async () => {
      gpsQueries++;
      throw Error('GPS denied');
    },
  },
  react: React,
};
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
    return load(path.resolve(path.dirname(file), name + '.ts'));
  };
  new Function('require', 'exports', src)(resolve, exports);
  cache.set(file, exports);
  return exports;
}
test('Search, favorite, plan, inspect direction and deny GPS', async (t) => {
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
    const el = tree.root.findAllByType('Pressable').find((e) => content(e).includes(phrase));
    assert.ok(el, phrase + ' should be actionable');
    await act(async () => {
      await el.props.onPress();
    });
  }
  async function type(value) {
    await act(async () => tree.root.findByType('TextInput').props.onChangeText(value));
  }
  mount();
  await type('63566');
  await press('מסוף בית אל');
  await waitFor('בנייני האומה');
  await press('שמירה');
  await waitFor('שמור');
  assert.equal(storage.size, 1);
  await press('מסלול מכאן');
  await type('4218');
  await press('בנייני האומה');
  await waitFor('נסיעה ישירה');
  await press('ישיר בלבד');
  await waitFor('נסיעה ישירה');
  await press('140');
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
  await press('תחנות קרובות');
  await waitFor('אין הרשאת מיקום');
  assert.equal(gpsQueries, 0);
});
