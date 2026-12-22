import { DatabaseSync } from 'node:sqlite';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import * as q from '../src/queries.ts';

function connect(file) {
  const sqlite = new DatabaseSync(new URL('../.cache/' + file, import.meta.url), { readOnly: true });
  after(() => sqlite.close());
  return { getAllAsync: async (sql, ...args) => sqlite.prepare(sql).all(...args) };
}
const tiny = connect('tiny.db');
const m = await q.metadata(tiny);
const epoch = (iso) => Date.parse(iso) / 1000;
const tue = epoch('2027-01-05T21:55:00Z');
const wed = tue + 600;
test('Gregorian dates, Israel summer and winter clocks', () => {
  assert.equal(q.localDay(wed), '2027-01-06');
  assert.equal(q.clock(tue), '23:55');
  assert.equal(q.clock(wed, tue), '00:05 · 06/01');
  assert.equal(q.clock(epoch('2027-07-01T04:30Z')), '07:30');
});
test('Scheduled waits use visible clock minutes, including across midnight', () => {
  assert.equal(q.scheduledWait(tue + 973, tue), 'בעוד 16 דק׳');
  assert.equal(q.scheduledWait(tue + 73, tue), 'בעוד דקה');
  assert.equal(q.scheduledWait(tue + 73, tue + 55), 'בעוד פחות מדקה');
  assert.equal(q.scheduledWait(tue + 13, tue), 'בדקה זו');
  assert.equal(q.scheduledWait(tue - 10, tue), '');
});
test('Hebrew normalization, exact codes, ordered stop list and location', async () => {
  assert.equal(q.normalize('ת״א / בֵּית-אל'), 'תא בית אל');
  assert.equal((await q.findStops(tiny, 'ת"א צפון'))[0].code, '010');
  assert.equal((await q.findStops(tiny, '010'))[0].id, '1');
  assert.deepEqual(await q.findStops(tiny, '%_'), []);
  assert.equal((await q.findRoutes(tiny, '10 צפון'))[0].id, 'b');
  assert.deepEqual(await q.findRoutes(tiny, '1'), []);
  assert.deepEqual(
    (await q.calls(tiny, 1)).map((s) => s.code),
    ['010', '012', '013'],
  );
  assert.deepEqual(
    (await q.nearby(tiny, 32, 35)).map((s) => s.id),
    ['1', '2'],
  );
  assert.equal((await q.nearby(tiny, 32, 35))[0].meters, 0);
  assert.equal((await q.getStops(tiny, ['2', '1'])).length, 2);
});
test('Calendar removal, exception, no stale schedules', async () => {
  assert.deepEqual(await q.departures(tiny, m, '1', tue - 86400), []);
  assert.equal((await q.departures(tiny, m, '1', tue)).length, 2);
  await assert.rejects(q.departures(tiny, m, '1', tue + 172800), RangeError);
  await assert.rejects(q.plan(tiny, m, '1', '1', tue), RangeError);
});
test('Yesterday after midnight, departure distinct from arrival, route filter', async () => {
  const result = await q.departures(tiny, m, '2', wed, 'b');
  assert.deepEqual(
    result.map((r) => r.depart),
    [wed + 60, wed + 660],
  );
  assert.deepEqual(result.map((r) => r.atStop), [wed, wed + 600]);
  assert.deepEqual(await q.departures(tiny, m, '3', wed), []);
  assert.equal((await q.departures(tiny, m, '1', wed))[0].trip, 't2');
});
test('Direct routing and station transfer obey order, buffers and boarding', async () => {
  const direct = await q.plan(tiny, m, '1', '3', tue);
  assert.equal(direct[0].arrive, wed + 300);
  assert.equal(direct.length, 2);
  assert.deepEqual(await q.plan(tiny, m, '3', '1', tue), []);
  assert.deepEqual(await q.plan(tiny, m, '1', '4', tue, false), []);
  const via = await q.plan(tiny, m, '1', '4', tue);
  assert.equal(via.length, 1);
  assert.equal(via[0].change.code, '012');
  assert.equal(via[0].change.next.depart - via[0].change.at, 420);
  assert.equal(via[0].arrive, wed + 900);
  assert.deepEqual(await q.plan(tiny, m, '1', '4', tue + 60), []);
});
test('Six hours constrain first boarding only, including overnight changes', async () => {
  const since = tue - 6 * 3600;
  assert.deepEqual(await q.plan(tiny, m, '1', '3', since), []);
  const [ride] = await q.plan(tiny, m, '1', '3', since + 1);
  assert.equal(ride.trip, 't1');
  assert.ok(ride.arrive > since + 1 + 6 * 3600);
  const [via] = await q.plan(tiny, m, '1', '4', since + 1);
  assert.equal(via.change.next.trip, 't3');
  assert.ok(via.change.next.depart > since + 1 + 6 * 3600);
});
test('Merge across modes, keep different departures and sort on all five metrics', async () => {
  const [a, b] = await q.getStops(tiny, ['1', '3']);
  const [r1, r2] = await q.plan(tiny, m, a.id, b.id, tue);
  const bus = q.asItinerary(a, b, r1);
  const next = q.asItinerary(a, b, r2);
  const train = q.asItinerary(a, b, {
    ...r1,
    mode: 2,
    trip: 'different',
    depart: tue + 120,
    arrive: r1.arrive - 60,
  });
  const rows = q.mergeTrips([next, bus], [train, bus], tue);
  assert.deepEqual(
    rows.map((t) => t.key),
    [bus.key, train.key, next.key],
  );
  assert.equal(q.sortTrips(rows, 'arrive')[0].key, train.key);
  const [via] = await q.plan(tiny, m, '1', '4', tue);
  const [end] = await q.getStops(tiny, ['4']);
  const change = q.asItinerary(a, end, via);
  const walk = q.itinerary(a, end, next.legs);
  assert.equal(change.changes, 1);
  assert.equal(change.walkCount, 0);
  assert.ok(walk.walking > 0 && walk.walkCount === 1);
  const all = [walk, change, ...rows];
  for (const field of Object.keys(q.orders)) {
    const sorted = q.sortTrips(all, field);
    assert.ok(sorted.every((r, i) => !i || sorted[i - 1][field] <= r[field]));
  }
  assert.equal(all[0], walk);
});
test('Connections under five minutes and request-only stops are excluded', async () => {
  const d = new DatabaseSync(':memory:');
  try {
    d.exec(
      "ATTACH DATABASE '" +
        new URL('../.cache/tiny.db', import.meta.url).pathname.replaceAll("'", "''") +
        "' AS f",
    );
    for (const name of ['stops', 'routes', 'patterns', 'visits', 'runs'])
      d.exec('CREATE TABLE ' + name + ' AS SELECT * FROM f.' + name);
    const db = { getAllAsync: async (sql, ...args) => d.prepare(sql).all(...args) };
    d.exec("UPDATE runs SET start=start-180 WHERE trip='t3'");
    assert.deepEqual(await q.plan(db, m, '1', '4', tue), []);
    d.exec("UPDATE visits SET board=2 WHERE stop=1 OR stop='1'");
    assert.deepEqual(await q.plan(db, m, '1', '3', tue), []);
    d.exec('UPDATE visits SET board=0,alight=1');
    assert.deepEqual(await q.plan(db, m, '1', '3', tue), []);
  } finally {
    d.close();
  }
});
if (process.env.CHECK_MOT) {
  const real = connect('israel.db');
  const meta = await q.metadata(real);
  test('MOT feed has national coverage and directions', async () => {
    assert.ok((await real.getAllAsync('SELECT count(distinct stop) n FROM visits'))[0].n > 25000);
    const [r] = await q.findRoutes(real, '140 בית אל');
    assert.ok(r);
    const [p] = await q.patterns(real, r.id);
    assert.ok((await q.calls(real, p.id)).length > 5);
    const [a] = await q.findStops(real, '63566');
    const [b] = await q.findStops(real, '4218');
    const [c] = await q.findStops(real, '3014');
    // First Sunday in range. Use a local morning independent of machine TZ.
    let t = epoch(meta.firstDay + 'T04:00:00Z');
    while (new Date(t * 1000).getUTCDay() !== 0) t += 86400;
    const [jerusalem] = await q.findStops(real, '17118');
    const [telaviv] = await q.findStops(real, '17038');
    const { rows, warning } = await q.itineraries(real, meta, jerusalem, telaviv, t, true, 'none');
    assert.equal(warning, '');
    assert.ok(new Set(rows.filter((v) => v.legs[0].ride.mode === 2).map((v) => v.depart)).size > 6);
    assert.ok(
      rows.every((v, i) => v.depart >= t && v.depart < t + 21600 && (!i || v.depart >= rows[i - 1].depart)),
    );
    assert.equal(new Set(rows.map((v) => v.key)).size, rows.length);
    const rides = await q.departures(real, meta, a.id, t);
    const direct = await q.plan(real, meta, a.id, b.id, t, false);
    const changes = await q.plan(real, meta, a.id, c.id, t);
    assert.ok(rides.length && direct.length && changes.some((r) => r.change));
    for (const r of [...direct, ...changes]) {
      assert.ok(r.depart >= t && r.arrive >= r.depart);
      if (r.change) assert.ok(r.change.next.depart - r.change.at >= 300);
    }
  });
}

test('Nearby alternatives pair correct directions and permit drop-off-only destinations', async () => {
  const [source] = await q.findStops(tiny, '010');
  const [target] = await q.findStops(tiny, '013');
  const origin = { ...source, id: 'other-platform', lat: source.lat - 0.0004 };
  const dest = { ...target, id: 'other-exit', lat: target.lat + 0.0006 };
  const choices = await q.nearbyDirect(tiny, m, origin, dest, tue - 300);
  assert.equal((await q.nearbyDirect(tiny, m, origin, dest, tue))[0].ride.depart, tue + 600);
  assert.deepEqual(
    choices.map((s) => s.ride.trip),
    ['t1', 't2'],
  );
  const [choice] = choices;
  assert.equal(choice.start.code, source.code);
  assert.equal(choice.end.code, target.code);
  assert.equal(choice.ride.depart, tue);
  assert.equal(choice.ride.arrive, wed + 300);
  assert.ok(choice.start.meters > 35 && choice.start.meters < 50);
  assert.deepEqual(await q.nearbyDirect(tiny, m, source, target, tue), []);
  assert.deepEqual(await q.nearbyDirect(tiny, m, dest, origin, tue), []);
  assert.deepEqual(await q.nearbyDirect(tiny, m, origin, dest, tue + 601), []);
  assert.deepEqual(await q.nearbyDirect(tiny, m, { ...origin, lat: 31.9 }, dest, tue), []);
  await assert.rejects(q.nearbyDirect(tiny, m, origin, dest, tue - 3 * 86400), RangeError);
});

test('Changing platforms after midnight requires two active legs, enough time and nearby stops', async () => {
  const d = new DatabaseSync(':memory:');
  try {
    d.exec(
      "ATTACH DATABASE '" +
        new URL('../.cache/tiny.db', import.meta.url).pathname.replaceAll("'", "''") +
        "' AS f",
    );
    for (const name of ['stops', 'routes', 'patterns', 'visits', 'runs'])
      d.exec('CREATE TABLE ' + name + ' AS SELECT * FROM f.' + name);
    const db = { getAllAsync: async (sql, ...values) => d.prepare(sql).all(...values) };
    const [a] = await q.findStops(db, '010');
    const [b] = await q.findStops(db, '014');
    const from = { ...a, id: 'outward', lat: a.lat - 0.00035 };
    const to = { ...b, id: 'opposite', lat: b.lat + 0.0004 };
    d.exec("INSERT INTO stops SELECT '5','015','מרכז ב',city,lat,lon+0.001,search FROM stops WHERE id='2'");
    d.exec("UPDATE visits SET stop='5' WHERE pattern=(SELECT pattern FROM runs WHERE trip='t3') AND seq=1");
    // Keep the other drop-off away from the new interchange.
    d.exec("UPDATE stops SET lon=35.02 WHERE id='3'");
    const find = (at = tue - 300) => q.nearbyChanges(db, m, from, to, at);
    assert.deepEqual(await find(), []);
    d.exec("UPDATE runs SET start=start+600 WHERE trip='t3'");
    assert.deepEqual(await q.plan(db, m, a.id, b.id, tue - 300), []);
    const choices = await find();
    assert.equal(choices.length, 1);
    const { start, end, off, on, gap, ride } = choices[0];
    assert.deepEqual([start.code, off.code, on.code, end.code], ['010', '012', '015', '014']);
    assert.ok(gap > 90 && gap < 100);
    assert.equal(ride.change.at, wed);
    assert.equal(ride.change.next.depart, wed + 1020);
    assert.equal(ride.arrive, wed + 1500);
    assert.deepEqual(await find(tue - 30), []);
    assert.deepEqual(await find(tue - 86400), []);
    assert.deepEqual(await q.nearbyChanges(db, m, to, from, tue - 300), []);
    d.exec("UPDATE visits SET board=2 WHERE stop='5'");
    assert.deepEqual(await find(), []);
    d.exec("UPDATE visits SET board=0 WHERE stop='5';UPDATE visits SET alight=1 WHERE stop='2'");
    assert.deepEqual(await find(), []);
    d.exec("UPDATE visits SET alight=0 WHERE stop='2';UPDATE stops SET lon=35.01 WHERE id='5'");
    assert.deepEqual(await find(), []);
    d.exec("UPDATE stops SET lon=35.001 WHERE id='5';UPDATE runs SET start=start+2700 WHERE trip='t3'");
    assert.deepEqual(await find(), []);
  } finally {
    d.close();
  }
});

test('Walking guidance uses both selected pins, accepts no invalid coordinates and respects opt-out', async () => {
  const [a] = await q.findStops(tiny, '010'),
    [b] = await q.findStops(tiny, '014');
  const url = new URL(q.walkingUrl(a, b));
  assert.equal(url.origin, 'https://www.google.com');
  assert.equal(url.searchParams.get('origin'), '32,35');
  assert.equal(url.searchParams.get('destination'), '32.005,35');
  assert.equal(url.searchParams.get('travelmode'), 'walking');
  assert.throws(() => q.walkingUrl({ ...a, lat: NaN }, b), RangeError);
  assert.deepEqual(await q.nearbyChanges(tiny, m, a, b, tue, 'none'), []);
  assert.deepEqual(await q.nearbyDirect(tiny, m, a, b, tue, 'none'), []);
});
test('Walk estimates change transfer eligibility and unknown paths stay unmeasured', async () => {
  const d = new DatabaseSync(':memory:');
  try {
    d.exec(
      "ATTACH DATABASE '" +
        new URL('../.cache/tiny.db', import.meta.url).pathname.replaceAll("'", "''") +
        "' AS f",
    );
    for (const name of ['stops', 'routes', 'patterns', 'visits', 'runs'])
      d.exec('CREATE TABLE ' + name + ' AS SELECT * FROM f.' + name);
    const db = { getAllAsync: async (sql, ...args) => d.prepare(sql).all(...args) };
    const [a] = await q.findStops(db, '010'),
      [b] = await q.findStops(db, '014');
    d.exec("INSERT INTO stops SELECT '5','015','מרכז ב',city,lat,lon+0.001,search FROM stops WHERE id='2'");
    d.exec("UPDATE visits SET stop='5' WHERE pattern=(SELECT pattern FROM runs WHERE trip='t3') AND seq=1");
    d.exec("UPDATE stops SET lon=35.02 WHERE id='3';UPDATE runs SET start=start+420 WHERE trip='t3'");
    const find = (pace) => q.nearbyChanges(db, m, a, b, tue, pace);
    assert.equal((await find('normal'))[0].transfer, undefined);
    d.exec(
      "CREATE TABLE walks(a TEXT,b TEXT,meters INTEGER,flags INTEGER); INSERT INTO walks VALUES('2','5',240,0)",
    );
    const [option] = await find('normal');
    assert.equal(option.transfer.minutes, 4);
    assert.equal(option.transfer.meters, 240);
    assert.deepEqual(await find('slow'), []);
    d.exec('UPDATE walks SET flags=4');
    assert.deepEqual(await find('normal'), []);
  } finally {
    d.close();
  }
});
if (process.env.CHECK_MOT) {
  const db = connect('israel.db');
  test('Train, light rail, Carmelit and bus station results are distinct', async () => {
    assert.equal((await q.findStops(db, 'רכבת ישראל נבון'))[0].code, '17118');
    assert.deepEqual(await q.findStops(db, '17118', 'bus'), []);
    const light = await q.findStops(db, 'רכבת קלה יפו מרכז');
    assert.equal(light.length, 2);
    assert.ok(light.every((s) => s.modes === '0'));
    assert.ok((await q.findStops(db, 'ארלוזורוב', 'light')).length >= 2);
    const underground = await q.findStops(db, '', 'carmelit');
    assert.ok(underground.length && underground.every((s) => s.modes === '-1'));
    assert.ok((await q.findRoutes(db, '1', 'light')).every((r) => r.mode === 0));
    assert.ok((await q.findStops(db, '63566', 'bus')).length);
  });
}
test('Timetables retain different arrival and departure times across service days', async () => {
  const [run] = await q.departures(tiny, m, '2', wed, 'b');
  const calls = await q.calls(tiny, run.pattern);
  const times = q.callTimes(calls, run);
  assert.equal(times[0].depart, tue);
  assert.deepEqual(times[1], { arrive: wed, depart: wed + 60 });
  assert.equal(times[2].arrive, wed + 300);
  assert.throws(() => q.callTimes([], run), RangeError);
  assert.deepEqual(
    (await q.dailyRuns(tiny, m, 'b', tue)).map((r) => r.trip),
    ['t1'],
  );
  assert.deepEqual(
    (await q.dailyRuns(tiny, m, 'b', wed)).map((r) => r.trip),
    ['t2'],
  );
});
test('Rail planning includes access and onward buses without requiring rail endpoints', async () => {
  const d = new DatabaseSync(':memory:');
  try {
    d.exec(
      "ATTACH DATABASE '" +
        new URL('../.cache/tiny.db', import.meta.url).pathname.replaceAll("'", "''") +
        "' AS f",
    );
    for (const name of ['stops', 'routes', 'patterns', 'visits', 'runs'])
      d.exec('CREATE TABLE ' + name + ' AS SELECT * FROM f.' + name);
    const db = { getAllAsync: async (sql, ...values) => d.prepare(sql).all(...values) };
    d.exec("UPDATE stops SET lat=32.04 WHERE id='4';UPDATE stops SET lat=32.01 WHERE id='2'");
    d.exec("INSERT INTO stops SELECT '6','016','Train end',city,32.03,lon,search FROM stops WHERE id='2'");
    d.exec("INSERT INTO routes VALUES ('train','91','Rail','Rail',2,'91')");
    d.exec("INSERT INTO patterns VALUES (3,'train','Train end')");
    d.exec("INSERT INTO visits VALUES (3,1,'2',0,0,0,1),(3,2,'6',600,600,1,0)");
    d.exec("INSERT INTO runs VALUES (3,87600,2,'night-train')");
    d.exec(
      "UPDATE visits SET stop='6' WHERE pattern=2 AND seq=1;UPDATE runs SET start=88800 WHERE trip='t3'",
    );
    const a = (await q.getStops(db, ['1']))[0],
      b = (await q.getStops(db, ['4']))[0];
    const find = (direct = false, kind = 'all') => q.railPlans(db, m, a, b, tue, direct, 'none', kind);
    const [option] = await find(false, 'national');
    assert.deepEqual(
      option.legs.map((l) => l.ride.trip),
      ['t2', 'night-train', 't3'],
    );
    const [late] = await q.railPlans(db, m, a, b, tue + 600 - 21599, false, 'none', 'national');
    assert.deepEqual(
      late.legs.map((l) => l.ride.trip),
      ['t2', 'night-train', 't3'],
    );
    assert.equal(q.clock(option.train.depart, tue), '00:20 · 06/01');
    assert.equal(q.clock(option.trainArrival, tue), '00:30 · 06/01');
    assert.deepEqual(await find(true), []);
    assert.deepEqual(await find(false, 'urban'), []);
    d.exec("UPDATE runs SET start=88380 WHERE trip='t3'");
    assert.deepEqual(await find(), []);
    d.exec("UPDATE runs SET start=88800 WHERE trip='t3';UPDATE visits SET board=1 WHERE pattern=3 AND seq=1");
    assert.deepEqual(await find(), []);
    d.exec('UPDATE visits SET board=0 WHERE pattern=3 AND seq=1;UPDATE runs SET days=0 WHERE pattern=3');
    assert.deepEqual(await find(), []);
  } finally {
    d.close();
  }
});

test('Current location is a point and considers multiple reachable boarding stops', async () => {
  const point = q.locationPoint(32.0003, 35, 6.3);
  const [b] = await q.getStops(tiny, ['3']);
  assert.equal(point.name, 'המיקום שלי');
  assert.equal(point.accuracy, 7);
  assert.throws(() => q.locationPoint(NaN, 35), RangeError);
  assert.throws(() => q.locationPoint(32, 200), RangeError);
  const choices = await q.nearbyDirect(tiny, m, point, b, tue - 300);
  assert.ok(choices.some((s) => s.start.id === '1' && s.ride.trip === 't1'));
  assert.ok(choices.every((s) => !s.start.current && s.start.meters <= 1000));
  assert.deepEqual(await q.nearbyDirect(tiny, m, point, b, tue - 300, 'none'), []);
  assert.ok(
    !(await q.nearbyDirect(tiny, m, point, b, tue)).some((s) => s.start.id === '1' && s.ride.trip === 't1'),
  );
  const missing = q.locationPoint(0, 0);
  assert.deepEqual(await q.nearbyChanges(tiny, m, missing, b, tue), []);
  assert.deepEqual(await q.railPlans(tiny, m, missing, b, tue), []);
  assert.deepEqual(await q.nearbyDirect(tiny, m, missing, b, tue), []);
  assert.equal(await q.laterRail(tiny, m, missing, b, tue, false, 'normal', 'all', () => false), null);
});

test('Arrive-by respects deadlines, day changes, buffers and boundaries', async () => {
  const [a] = await q.getStops(tiny, ['1']),
    [b] = await q.getStops(tiny, ['4']);
  const arrive = wed + 900;
  const search = (at, opts = {}) =>
    q.searchTrips(tiny, m, a, b, at, { arriveBy: true, pace: 'none', ...opts });
  const found = await search(arrive);
  assert.equal(found.warning, '');
  assert.equal(found.rows[0].reach, arrive);
  assert.equal(found.rows[0].buffer, 7);
  assert.equal((await search(arrive - 1)).rows.length, 0);
  assert.equal((await search(arrive, { minBuffer: 10 })).rows.length, 0);
  assert.equal((await search(arrive, { direct: true })).rows.length, 0);
  assert.equal(
    q.searchStart(m, epoch(m.firstDay + 'T00:01:00+02:00'), true),
    epoch(m.firstDay + 'T00:00:00+02:00'),
  );
  assert.throws(() => q.searchStart(m, arrive + 86400 * 5, true));
  const [c] = await q.getStops(tiny, ['3']);
  const endpoint = { ...c, id: '@exit', lat: c.lat + 0.0005 };
  const early = await q.searchTrips(tiny, m, a, endpoint, wed + 300, { arriveBy: true, direct: true });
  assert.ok(!early.rows.some((r) => r.arrive === wed + 300));
  const later = await q.searchTrips(tiny, m, a, endpoint, wed + 600, { arriveBy: true, direct: true });
  assert.ok(later.rows.some((r) => r.estimated && r.reach > r.arrive && r.reach <= wed + 600));
  const r = found.rows[0];
  assert.ok(q.alertTimes(r, r.leave - 3600).length === 3);
  assert.deepEqual(q.alertTimes(r, r.reach), []);
  assert.equal(q.mappedLeg(await q.calls(tiny, r.legs[0].ride.pattern), r.legs[0]).length, 2);
  const ics = q.calendarEntry(r, tue);
  assert.ok(ics.includes('DTEND:20270105T222000Z'));
  assert.ok(ics.split('\r\n').every((line) => Buffer.byteLength(line) <= 75));
  assert.ok(!ics.includes('@device'));
});
test('Hebrew trip prompts require a clock and preserve place names', () => {
  const v = q.readRequest('מבית אל למחנה עמוס מחר עד 11:00 עם רכבת', tue);
  assert.equal(v.origin, 'בית אל');
  assert.equal(v.destination, 'מחנה עמוס');
  assert.equal(v.arriveBy, true);
  assert.equal(v.railOnly, true);
  assert.equal(q.clock(v.at), '11:00');
  assert.equal(q.localDay(v.at), '2027-01-06');
  assert.equal(q.readRequest('מבית אל לירושלים ב־25:77', tue), undefined);
  assert.equal(q.readRequest('מבית אל לירושלים', tue), undefined);
  assert.throws(() => q.addressPoint('bad', NaN, 0));
});
test('Three buses with two same-stop changes work overnight and obey restrictions', async () => {
  const sql = new DatabaseSync(':memory:');
  try {
    sql.exec(
      "ATTACH DATABASE '" +
        new URL('../.cache/tiny.db', import.meta.url).pathname.replaceAll("'", "''") +
        "' AS f",
    );
    for (const name of ['stops', 'routes', 'patterns', 'visits', 'runs'])
      sql.exec('CREATE TABLE ' + name + ' AS SELECT * FROM f.' + name);
    sql.exec(
      "INSERT INTO stops SELECT '6','016','Middle',city,32.03,lon,search FROM stops WHERE id='2'; INSERT INTO routes VALUES ('mid','91','Bus','Bus',3,'91'); UPDATE routes SET mode=3; INSERT INTO patterns VALUES (3,'mid','Middle'); INSERT INTO visits VALUES (3,1,'2',0,0,0,1),(3,2,'6',600,600,1,0); INSERT INTO runs VALUES (3,87600,2,'night-bus'); UPDATE visits SET stop='6' WHERE pattern=2 AND seq=1;UPDATE runs SET start=88800 WHERE trip='t3'",
    );
    const db = { getAllAsync: async (s, ...v) => sql.prepare(s).all(...v) };
    const [a] = await q.getStops(db, ['1']),
      [b] = await q.getStops(db, ['4']);
    const search = (opts = {}) => q.searchTrips(db, m, a, b, tue, { pace: 'none', ...opts });
    const journey = await search();
    assert.equal(journey.warning, '');
    assert.deepEqual(
      journey.rows[0].legs.map((l) => l.ride.trip),
      ['t2', 'night-bus', 't3'],
    );
    assert.equal((await search({ direct: true })).rows.length, 0);
    assert.equal((await search({ railOnly: true })).rows.length, 0);
    sql.exec('UPDATE visits SET board=1 WHERE pattern=3 AND seq=1');
    assert.equal((await search()).rows.length, 0);
  } finally {
    sql.close();
  }
});
if (process.env.CHECK_MOT) {
  const busy = connect('israel.db');
  test('A long trip to a busy place is found: arrivals of other lines do not push it out', async () => {
    const meta = await q.metadata(busy);
    const places = {
      haifa: q.addressPoint('חיפה', 32.794, 34.9896),
      dizengoff: q.addressPoint('דיזנגוף', 32.0777, 34.7741),
      jerusalem: q.addressPoint('ירושלים', 31.7857, 35.2007),
    };
    const at = epoch('2026-12-23T08:00:00+02:00');
    for (const [a, b] of [['haifa', 'dizengoff'], ['haifa', 'jerusalem'], ['jerusalem', 'dizengoff']]) {
      const { rows } = await q.searchTrips(busy, meta, places[a], places[b], at, {});
      assert.ok(rows.length, a + ' to ' + b);
      // Not only the first hour.
      assert.ok(Math.max(...rows.map((r) => r.leave)) > at + 3 * 3600, a + ' to ' + b);
    }
  });
}
if (process.env.CHECK_MOT) {
  const base = connect('israel.db');
  test('National arrive-by and departure results have working transfers and leg maps', async () => {
    const meta = await q.metadata(base);
    let morning = epoch(meta.firstDay + 'T06:00:00Z');
    while (new Date(morning * 1000).getUTCDay() !== 0) morning += 86400;
    const [from] = await q.findStops(base, '63542'),
      [to] = await q.findStops(base, '57919');
    for (const arriveBy of [true, false]) {
      const at = morning + (arriveBy ? 10800 : 0);
      const { rows, warning } = await q.searchTrips(base, meta, from, to, at, { arriveBy, extended: true });
      assert.equal(warning, '');
      assert.ok(rows.some((t) => t.legs.some((l) => l.ride.mode === 2)));
      assert.ok(rows.some((t) => t.legs.every((l) => l.ride.mode === 3)));
      assert.ok(
        rows.every((t, i) =>
          arriveBy
            ? t.reach <= at && (!i || t.leave <= rows[i - 1].leave)
            : t.leave >= at && (!i || t.leave >= rows[i - 1].leave),
        ),
      );
      for (const row of rows) {
        for (const leg of row.legs)
          assert.ok(q.mappedLeg(await q.calls(base, leg.ride.pattern), leg).length >= 2);
      }
    }
  });
}
if (process.env.CHECK_MOT) {
  const national = connect('israel.db');
  test('Late return reverses the trip, respects calendar boundaries and offers a different backup', async () => {
    const meta = await q.metadata(national);
    const [a] = await q.findStops(national, '63542'),
      [b] = await q.findStops(national, '57919');
    let after = epoch(meta.firstDay + 'T09:00:00Z');
    while (new Date(after * 1000).getUTCDay() !== 0) after += 86400;
    const { latest, backup, incomplete } = await q.eveningReturns(national, meta, a, b, after, {});
    assert.ok(!incomplete && latest && backup);
    assert.equal(q.localDay(latest.depart), q.localDay(after));
    assert.ok(latest.leave > backup.leave && backup.leave >= after);
    assert.notEqual(latest.legs[0].ride.trip, backup.legs[0].ride.trip);
    assert.ok(q.metersBetween(latest.legs[0].board, b) <= 300);
    assert.ok(q.metersBetween(latest.legs.at(-1).alight, a) <= 300);
    const cancel = await q.eveningReturns(national, meta, a, b, after, {}, () => false);
    assert.equal(cancel.latest, undefined);
  });
}

test('Group trips by route and stops, keep every departure, and list the next departures of the line', async () => {
  const [a, b] = await q.getStops(tiny, ['1', '4']);
  const [via] = await q.plan(tiny, m, a.id, b.id, tue);
  const one = q.completeTrip(q.asItinerary(a, b, via), a, b, 'normal');
  const change = (fields, platform = one.legs[1].board) => {
    const second = one.legs[1];
    const legs = [one.legs[0], { ...second, board: platform, ride: { ...second.ride, ...fields } }];
    return q.completeTrip(q.itinerary(a, b, legs), a, b, 'normal');
  };
  const duplicate = change({ trip: 'different-id' });
  const later = change({ trip: 'later', depart: one.legs[1].ride.depart + 60 });
  const groups = q.groupPlans([later, one, one, duplicate], 'depart');
  assert.equal(groups.length, 1);
  assert.deepEqual(groups[0].options, [one, later]);
  assert.equal(q.groupPlans([one, later], 'slack')[0].trip, later);
  const selected = new Map([[groups[0].key, later.key]]);
  assert.equal(q.groupPlans([one, later], 'depart', selected)[0].trip, later);
  assert.equal(q.groupPlans([one], 'depart', selected)[0].trip, one);
  assert.equal(q.groupPlans([], 'depart').length, 0);
  for (const other of [
    change({ line: 'other' }),
    change({ mode: 2 }),
    change({ agency: 'other' }),
    change({}, { ...one.legs[1].board, id: 'other' }),
  ])
    assert.equal(q.groupPlans([one, other], 'depart').length, 2);
  // Another departure of the same route belongs to the same card.
  const move = (p, by) => ({
    ...p,
    key: p.key + by,
    leave: p.leave + by,
    reach: p.reach + by,
    depart: p.depart + by,
    legs: p.legs.map((l) => ({ ...l, arrive: l.arrive + by, ride: { ...l.ride, depart: l.ride.depart + by } })),
  });
  const next = move(one, 600);
  for (const [order, first] of [['depart', one], ['arrive', one], ['latest', next]]) {
    const [card, ...rest] = q.groupPlans([next, one], order);
    assert.equal(rest.length, 0);
    assert.equal(card.trip, first, order);
    assert.deepEqual(card.options, [one, next]);
  }
  // Best first: a trip that another one beats is dropped, a slightly later simple trip wins.
  const trip = (leave, reach, changes, walkingTime = 0) => ({ ...one, key: [leave, reach, changes, walkingTime].join(), leave: leave * 60, reach: reach * 60, changes, walkingTime });
  const slow = trip(0, 130, 2), direct = trip(10, 40, 0), fast = trip(5, 38, 2), next2 = trip(30, 60, 0), stroll = trip(10, 39, 0, 25);
  const good = q.worthwhile([slow, direct, fast, next2, stroll]);
  assert.deepEqual(good, [direct, fast, next2, stroll]);
  assert.deepEqual(q.rankPlans(good, 'best'), [direct, fast, stroll, next2]);
  assert.equal(q.rankPlans(good, 'best', true)[0], next2, 'arriving by a time: the latest leave');
  assert.deepEqual(q.worthwhile([direct, { ...direct }]).length, 2, 'equal trips are both kept');
  const leg = one.legs[0];
  const rides = await q.lineDepartures(tiny, m, leg, tue);
  assert.ok(rides.some((r) => r.trip === leg.ride.trip && r.depart === leg.ride.depart));
  assert.ok(rides.every((r, i) => r.line === leg.ride.line && (!i || r.depart >= rides[i - 1].depart)));
  assert.equal((await q.lineDepartures(tiny, m, { ...leg, alight: { ...leg.alight, id: 'none' } }, tue)).length, 0);
  assert.equal((await q.patternRoute(tiny, leg.ride.pattern)).mode, leg.ride.mode);
  assert.equal((await q.stopRoutes(tiny, leg.board.id)).length > 0, leg.ride.mode !== 2);
});
