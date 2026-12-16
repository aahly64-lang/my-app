// Unit checks for supabase/functions/board/activity.ts (run: node --experimental-strip-types scripts/test-activity.mjs)
import assert from 'node:assert/strict';
import * as A from '../supabase/functions/board/activity.ts';

const hours = (n) => { const h = Array(24).fill(0); h[10] = n; return h; };
const steps = [
  { date: '2026-11-29', steps: 1000 }, // Sunday, first day
  { date: '2026-11-30', steps: 12000, hours: hours(12000) },
  // 12-01 missing
  { date: '2026-12-02', steps: 8000, goal: 8000, km: 5.5, active_kcal: 300, active_min: 40, walk_min: 80 },
  { date: '2026-12-06', steps: 9000 }, // Sunday
  { date: '2026-12-07', steps: 4000 },
];
const ctx = { today: '2026-12-07', nowMinutes: 720, steps, walks: [{ start: '2026-12-06 08:00', minutes: 30, run: true, floors: 3, brisk_min: 25 }], workouts: [], profile: null, deviceLastSync: null };

// ranges
const R = (a, d = 'last_7_days') => A.resolveRange(a, '2026-12-07', '2026-11-29', d);
assert.deepEqual(R({ range: 'this_week' }), { from: '2026-12-06', to: '2026-12-07', label: 'this_week' });
assert.deepEqual(R({ range: 'last_week' }), { from: '2026-11-29', to: '2026-12-05', label: 'last_week' });
assert.deepEqual(R({ range: 'last_month' }), { from: '2026-11-01', to: '2026-11-30', label: 'last_month' });
assert.deepEqual(R({ range: 'this_month' }), { from: '2026-12-01', to: '2026-12-07', label: 'this_month' });
assert.deepEqual(R({ range: 'yesterday' }), { from: '2026-12-06', to: '2026-12-06', label: 'yesterday' });
assert.deepEqual(R({ range: 'all' }), { from: '2026-11-29', to: '2026-12-07', label: 'all' });
assert.deepEqual(R({ range: 'this_year' }).from, '2026-01-01');
assert.deepEqual(R({ from: '2026-12-01', to: '2027-01-01' }).to, '2026-12-07'); // cut at today
assert.deepEqual(R({ range: null, from: null }, 'this_week').label, 'this_week'); // nulls ignored
assert.equal(typeof R({ range: 'bogus' }), 'string');
assert.equal(typeof R({ from: '2026-02-30' }), 'string');
assert.equal(typeof R({ to: '2026-12-01' }), 'string');
assert.equal(typeof R({ from: '2026-12-05', to: '2026-12-01' }), 'string');
assert.equal(typeof R({ from: '2020-01-01' }), 'string'); // > 800 days
// month / year boundaries
assert.deepEqual(A.resolveRange({ range: 'last_month' }, '2027-01-01', null, 'today'), { from: '2026-12-01', to: '2026-12-31', label: 'last_month' });
assert.deepEqual(A.resolveRange({ range: 'this_week' }, '2026-12-05', null, 'today'), { from: '2026-11-29', to: '2026-12-05', label: 'this_week' }); // Saturday
assert.deepEqual(A.resolveRange({ range: 'last_week' }, '2026-12-06', null, 'today'), { from: '2026-11-29', to: '2026-12-05', label: 'last_week' }); // Sunday

// days
const days = A.buildDays(ctx, '2026-11-28', '2026-12-07');
const by = Object.fromEntries(days.map((d) => [d.date, d]));
assert.equal(by['2026-11-28'].data_status, 'before_tracking');
assert.equal(by['2026-11-28'].steps, null);
assert.equal(by['2026-11-29'].data_status, 'partial'); // first day
assert.equal(by['2026-11-30'].data_status, 'complete');
assert.equal(by['2026-12-01'].data_status, 'missing');
assert.equal(by['2026-12-01'].active_calories_kcal, null); // never invented
assert.equal(by['2026-12-07'].data_status, 'partial'); // today
assert.equal(by['2026-11-30'].distance_km, 8.4); // 12000 × 70 cm
assert.equal(by['2026-11-30'].active_calories_kcal, Math.round(8.4 * 0.57 * 70));
assert.equal(by['2026-11-30'].active_minutes, Math.round((12000 - 500) / 110 > 60 ? 60 : 0)); // capped per hour
assert.equal(by['2026-11-29'].active_minutes, null); // no hours
assert.equal(by['2026-12-02'].distance_km, 5.5); // from the app
assert.equal(by['2026-12-02'].active_calories_kcal, 300);
assert.equal(by['2026-12-06'].running_minutes, 30);
assert.equal(by['2026-12-06'].floors_climbed, 3);
assert.equal(by['2026-12-07'].running_minutes, null);
assert.equal(by['2026-12-07'].resting_calories_kcal, null); // no profile

// summary
const s = A.summary(ctx, R({ range: 'this_week' }));
assert.equal(s.total_steps, 13000);
assert.equal(s.days_with_data, 2);
assert.equal(s.most_active_day.date, '2026-12-06');
assert.equal(s.least_active_day.date, '2026-12-06'); // today excluded
assert.equal(s.previous_period.from, '2026-12-04');
const sw = A.summary(ctx, R({ range: 'last_week' }));
assert.equal(sw.days_missing_count, 4); // 12-01, 12-03, 12-04, 12-05
assert.equal(sw.step_goal.days_goal_met, 2); // 12000, 8000 (complete days)
// profile + BMR
const ctx2 = { ...ctx, profile: { stride_cm: 80, weight_kg: 90, bmr_kcal: 1800, goal: 10000 } };
const d2 = A.buildDays(ctx2, '2026-12-06', '2026-12-07');
assert.equal(d2[0].distance_km, 7.2);
assert.equal(d2[0].goal, 10000);
assert.equal(d2[0].resting_calories_kcal, 1800);
assert.equal(d2[1].resting_calories_kcal, 900); // half the day passed
assert.equal(d2[0].total_calories_kcal, 1800 + d2[0].active_calories_kcal);
// goals / trends / overview
const g = A.goals(ctx);
assert.equal(g.daily_step_goal, 8000);
assert.equal(g.today.steps_left, 4000);
assert.equal(g.active_calories_goal, null);
const t = A.trends(ctx, 3, 2);
assert.equal(t.personal_records.best_day.date, '2026-11-30');
assert.equal(t.current_goal_streak_days, 1); // 12-06 met, today not yet (not breaking)
assert.equal(t.weekly.length, 2);
const o = A.overviewExtra(ctx);
assert.equal(o.steps_today, 4000);
assert.equal(o.steps_this_week, 13000);
assert.equal(o.steps_this_month, 21000);
assert.equal(o.daily_goal_progress_percent, 50);
console.log('activity: all checks passed');
