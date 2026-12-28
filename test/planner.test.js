import test from 'node:test';
import assert from 'node:assert/strict';
import { goalPct, stepGoal, readGoal, monthDays, shiftMonth, wordYear, streak } from '../src/planner.js';

test('goal progress works upwards, downwards and before a starting point is set', () => {
  assert.equal(goalPct({ start: 0, now: 6, target: 24 }), 25);
  assert.equal(goalPct({ start: 80, now: 75, target: 70 }), 50);
  assert.equal(goalPct({ start: 80, now: 82, target: 70 }), 0);
  assert.equal(goalPct({ start: 0, now: 30, target: 24 }), 100);
  assert.equal(goalPct({ start: null, now: null, target: 70 }), 0);
});
test('goal taps keep decimals tidy and stop at zero', () => {
  assert.equal(stepGoal({ now: 0.2, step: 0.1 }, 1), 0.3);
  assert.equal(stepGoal({ now: 0, step: 5 }, -1), 0);
});
test('goal form: blanks and mistakes', () => {
  assert.deepEqual(readGoal({ start: '', now: '78', target: '70', step: '.5' }).goal, { start: 78, now: 78, target: 70, step: 0.5 });
  assert.deepEqual(readGoal({ start: '', now: '', target: '70', step: '' }).goal, { start: null, now: null, target: 70, step: 1 });
  assert.ok(readGoal({ start: '1', now: '1', target: '' }).error);
  assert.ok(readGoal({ start: '5', now: '5', target: '5' }).error);
  assert.ok(readGoal({ start: '1', now: '1', target: '5', step: '0' }).error);
});
test('months start on Monday and roll over the year', () => {
  const jan = monthDays('2027-01');
  assert.equal(jan.days.length, 31);
  assert.equal(jan.offset, 4); // Friday
  assert.equal(monthDays('2028-02').days.length, 29);
  assert.equal(shiftMonth('2026-12', 1), '2027-01');
  assert.equal(shiftMonth('2027-01', -1), '2026-12');
});
test('word year and streak', () => {
  assert.equal(wordYear('2026-12-27'), 2027);
  assert.equal(wordYear('2027-01-01'), 2027);
  const done = new Set(['2026-12-31', '2027-01-01']);
  assert.equal(streak(d => done.has(d), '2027-01-02'), 2);
  assert.equal(streak(d => done.has(d), '2027-01-03'), 0);
});
