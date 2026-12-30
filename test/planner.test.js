import test from 'node:test';
import assert from 'node:assert/strict';
import { goalPct, readGoal, dayStatus, hm, isDaily, dailyLimit, spendPace, dayPace } from '../src/planner.js';

test('goal progress works upwards, downwards and before a starting point is set', () => {
  assert.equal(goalPct({ start: 0, now: 6, target: 24 }), 25);
  assert.equal(goalPct({ start: 80, now: 75, target: 70 }), 50);
  assert.equal(goalPct({ start: 80, now: 82, target: 70 }), 0);
  assert.equal(goalPct({ start: null, now: null, target: 70 }), 0);
});
test('goal form: blanks and mistakes', () => {
  assert.deepEqual(readGoal({ start: '', now: '78', target: '70' }).goal, { start: 78, now: 78, target: 70 });
  assert.deepEqual(readGoal({ start: '', now: '', target: '70' }).goal, { start: null, now: null, target: 70 });
  assert.ok(readGoal({ start: '1', now: '1', target: '' }).error);
  assert.ok(readGoal({ start: '5', now: '5', target: '5' }).error);
});
test('a day against its goal: reach it, stay under it, or no number yet', () => {
  assert.equal(dayStatus({ value: 10000, target: 10000 }), 'good');
  assert.equal(dayStatus({ value: 4000, target: 10000, isToday: true }), 'todo');
  assert.equal(dayStatus({ value: 4000, target: 10000 }), 'missed');
  assert.equal(dayStatus({ value: 90, target: 100, limit: true }), 'good');
  assert.equal(dayStatus({ value: 101, target: 100, limit: true }), 'over');
  assert.equal(dayStatus({ value: 0, target: 100, limit: true, known: false }), 'unknown');
});
test('minutes read naturally', () => {
  assert.deepEqual([45, 60, 135, 0].map(hm), ['45 min', '1h', '2h 15m', '0 min']);
});
test('day-to-day spending leaves out bills, rent, insurance and money in', () => {
  const bills = new Set(['car hire purchase', 'coway']);
  const t = (payee, category, amount = -10, kind = 'spend') => ({ payee, category, amount, kind });
  assert.ok(isDaily(t('LOTUS S', 'Groceries'), bills));
  assert.ok(!isDaily(t('Car hire purchase', 'Car & transport'), bills));
  assert.ok(!isDaily(t('Water', 'Coway'), bills));
  assert.ok(!isDaily(t('Landlord', 'Rent & home'), bills));
  assert.ok(!isDaily(t('Refund', 'Shopping', 10), bills));
  assert.ok(!isDaily(t('Moomoo', 'Investments', -10, 'invest'), bills));
});
test('daily limit comes from day-to-day budget items less the bills inside them', () => {
  const items = [{ name: 'Groceries', limit: 1500 }, { name: 'Car & transport', limit: 1800 }, { name: 'Rental', limit: 4200 }, { name: 'Car EMI', limit: 900 }];
  assert.equal(dailyLimit(items, [{ name: 'Car hire purchase', category: 'Car & transport', monthly: 1200 }], 30), 70);
  assert.equal(dailyLimit([], [], 30), 0);
});
test('pace against the daily limit', () => {
  assert.equal(dayPace(70, 3, 150), 60);
  assert.equal(dayPace(70, 3, 260), -50);
  assert.equal(dayPace(70, 1, 70.2), 0);
});
test('spending pace: compared with how far into the month it is', () => {
  const at = (spent, daysIn) => spendPace({ spent, budget: 3000, daysIn, days: 30 }).status;
  assert.equal(at(1000, 10), 'ok');
  assert.equal(at(1290, 10), 'near'); // less than a tenth ahead
  assert.equal(at(2400, 7), 'fast'); // most of it gone in the first week
  assert.equal(at(3100, 29), 'over');
  assert.equal(at(3000, 30), 'ok');
  assert.equal(at(0, 0), 'none');
  assert.equal(spendPace({ spent: 50, budget: 0, daysIn: 3, days: 30 }).status, 'none');
});
