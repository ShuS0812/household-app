import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cycleFor, parseSms, parseSmsBatch, summarise } from '../src/budget.js';

test('cycle from payday', () => {
  assert.deepEqual(cycleFor('2026-12-13', 25), { start: '2026-11-25', end: '2026-12-24' });
  assert.deepEqual(cycleFor('2026-12-26', 25), { start: '2026-12-25', end: '2027-01-24' });
  assert.deepEqual(cycleFor('2026-12-13', 1), { start: '2026-12-01', end: '2026-12-31' });
  assert.deepEqual(cycleFor('2026-12-13', 25, 1), { start: '2026-12-25', end: '2027-01-24' });
  assert.deepEqual(cycleFor('2027-02-15', 31), { start: '2027-01-31', end: '2027-02-27' });
});

test('parses bank SMS', () => {
  const a = parseSms('Maybank: RM45.20 spent at GRABFOOD on 12/12/26 using card ending 1234.', '2026-12-13');
  assert.equal(a.amount, -45.2); assert.equal(a.merchant, 'GRABFOOD'); assert.equal(a.category, 'Eating out'); assert.equal(a.date, '2026-12-12');
  const b = parseSms('CIMB: Your card 5432 was charged MYR 1,234.50 at LOTUS S KEPONG on 10-Dec-2026.', '2026-12-13');
  assert.equal(b.amount, -1234.5); assert.equal(b.category, 'Groceries'); assert.equal(b.date, '2026-12-10');
  const c = parseSms('You have received RM8,000.00 from ACME SDN BHD. Ref SALARY', '2026-12-13');
  assert.equal(c.amount, 8000); assert.equal(c.category, 'Income');
  assert.equal(parseSms('Your OTP is 123456', '2026-12-13'), null);
  assert.equal(parseSmsBatch('Maybank: RM10.00 spent at SHELL\nMaybank: RM20.00 spent at SHOPEE', '2026-12-13').length, 2);
});

test('summary', () => {
  const s = summarise({ income: 10000, categories: [{ name: 'Groceries', limit: 1000 }] },
    [{ date: '2026-12-01', amount: -200, category: 'Groceries' }, { date: '2026-12-02', amount: -50, category: 'Eating out' }, { date: '2026-10-01', amount: -999, category: 'Groceries' }],
    [{ due_date: '2026-12-05', bill: { amount: 2000 } }], { start: '2026-11-25', end: '2026-12-24' });
  assert.equal(s.spent, 250); assert.equal(s.billsTotal, 2000); assert.equal(s.left, 7750); assert.equal(s.unplanned, 7000);
  assert.equal(s.cats.find(c => c.name === 'Eating out').spent, 50);
});
