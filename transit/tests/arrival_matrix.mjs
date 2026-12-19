import { DatabaseSync } from 'node:sqlite';
import * as q from '../src/queries.ts';
import assert from 'node:assert/strict';
const d = new DatabaseSync(process.argv[2], { readOnly: true });
const db = { getAllAsync: async (sql, ...arg) => d.prepare(sql).all(...arg) };
const meta = await q.metadata(db);
const pairs = [
  ['63542', '57919'],
  ['57919', '63542'],
  ['17118', '17046'],
  ['17038', '17118'],
  ['6177', '6169'],
  ['17300', '17306'],
  ['63566', '17038'],
  ['63542', '17112'],
  ['17046', '57919'],
  ['21472', '4216'],
  ['59566', '4216'],
  ['17020', '17038'],
];
const cache = Object.fromEntries(
  await Promise.all([...new Set(pairs.flat())].map(async (code) => [code, (await q.findStops(db, code))[0]])),
);
const since = Date.parse(meta.firstDay + 'T00:00:00+02:00') / 1000;
const runs = d.prepare('select start,days from runs where pattern=? and trip=?');
const board = d.prepare('select dep from visits where pattern=? and seq=? and stop=? and board=0');
const end = d.prepare('select 1 from visits where pattern=? and seq>? and stop=? and arr=? and alight=0');
let count = 0,
  total = 0,
  segments = 0,
  solutions = 0;
for (const [from, to] of pairs) {
  for (const [day, minutes, opts] of [
    [0, 10, {}],
    [1, 660, { extended: true }],
    [1, 780, { maxWalk: 10, minBuffer: 10, avoidStairs: true }],
    [1, 720, { railOnly: true, kind: 'national' }],
    [2, 1439, { direct: true }],
    [4, 740, { pace: 'none' }],
    [6, 970, { pace: 'slow' }],
    [7, 1110, {}],
    [30, 1350, {}],
    [30, 0, { extended: true }],
  ]) {
    const at = since + day * 86400 + minutes * 60,
      choices = { ...opts, arriveBy: true };
    const a = cache[from],
      b = cache[to];
    const { rows, warning, start } = await q.searchTrips(db, meta, a, b, at, choices);
    assert.equal(warning, '');
    assert.equal(rows.length, new Set(rows.map((t) => t.key)).size);
    if (rows.length) solutions++;
    count++;
    for (const [idx, t] of rows.entries()) {
      total++;
      assert.ok(t.leave >= start && t.leave <= t.depart && t.reach <= at && t.reach >= t.arrive);
      assert.ok(!idx || rows[idx - 1].leave >= t.leave);
      if (opts.minBuffer) assert.ok((t.buffer ?? Infinity) >= opts.minBuffer);
      if (opts.avoidStairs) assert.ok(!t.finish?.stairs && !t.legs.some((l) => l.before?.stairs));
      if (opts.railOnly) assert.ok(t.legs.some((l) => l.ride.mode === 2));
      if (opts.direct) assert.equal(t.changes, 0);
      if (opts.maxWalk) assert.ok(t.walkingTime <= opts.maxWalk);
      if (opts.pace === 'none') assert.equal(t.walkCount, 0);
      for (const [i, l] of t.legs.entries()) {
        const r = l.ride,
          service = runs.get(r.pattern, r.trip),
          v = board.get(r.pattern, r.seq, l.board.id);
        const base = r.depart - v.dep - service.start,
          dayIndex = (base - since) / 86400;
        assert.ok(
          Number.isInteger(dayIndex) && dayIndex >= 0 && dayIndex <= 30 && service.days & (1 << dayIndex),
        );
        assert.ok(end.get(r.pattern, r.seq, l.alight.id, l.arrive - base - service.start));
        if (i > 0) {
          let gap = r.depart - t.legs[i - 1].arrive;
          assert.ok(gap >= 300 && gap <= 2700);
        }
        segments++;
      }
    }
  }
}
console.log({ count, total, segments, solutions });
