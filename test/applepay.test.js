import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AP, parseAmount, readApplePay, matchApplePay, absorb } from '../src/applepay.js';

const bankOf = id => id.split('-')[0];
const tap = (id, date, amount, o = {}) => ({ id, date, amount, currency: 'MYR', source: AP, account_id: null, payee: 'Zus Coffee', category: 'Eating out', kind: 'spend', by_name: 'Trip', ...o });
const row = (date, amount, o = {}) => ({ date, amount, currency: 'MYR', account_id: 'maybank-1', payee: 'Card payment (Public Bank)', category: 'Other', kind: 'spend', ...o });

test('Apple Pay amounts as iPhones write them', () => {
  assert.deepEqual(parseAmount('RM12.34'), { amount: 12.34, currency: 'MYR' });
  assert.deepEqual(parseAmount('RM\u00a01,234.50'), { amount: 1234.5, currency: 'MYR' });
  assert.deepEqual(parseAmount('MYR 8'), { amount: 8, currency: 'MYR' });
  assert.deepEqual(parseAmount('₹1,23,456.00'), { amount: 123456, currency: 'INR' });
  assert.deepEqual(parseAmount('45.2'), { amount: 45.2, currency: 'MYR' });
  // Never guess: other currencies, refunds and blanks are left for a person.
  for (const s of ['SGD 5.00', '$5.00', 'US$5.00', '-RM5.00', '12,34 €', 'RM0.00', '', null]) assert.equal(parseAmount(s), null, String(s));
});

test('tells Apple Pay rows from bank SMS in the inbox', () => {
  assert.equal(readApplePay('{"via":"apple_pay","amount":"RM5","merchant":"Zus"}').merchant, 'Zus');
  assert.equal(readApplePay('Maybank: RM45.20 spent at GRABFOOD'), null);
  assert.equal(readApplePay('{broken'), null);
});

test('statement rows pair with the same purchase once, closest date first', () => {
  const taps = [tap('a', '2026-12-10', -12.5), tap('b', '2026-12-12', -12.5)];
  const m = matchApplePay([row('2026-12-12', -12.5), row('2026-12-11', -12.5), row('2026-12-12', -12.5)], taps, bankOf);
  assert.deepEqual([m.get(0).id, m.get(1).id, m.has(2)], ['b', 'a', false]);
});

test('no pairing across amount, currency, bank, direction, date range or source', () => {
  const t = [tap('a', '2026-12-10', -12.5, { account_id: 'cimb-2' })];
  const none = r => assert.equal(matchApplePay([r], t, bankOf).size, 0);
  none(row('2026-12-10', -12.51, { account_id: 'cimb-1' }));
  none(row('2026-12-10', -12.5, { account_id: 'cimb-1', currency: 'INR' }));
  none(row('2026-12-10', -12.5));
  none(row('2026-12-10', 12.5, { account_id: 'cimb-1' }));
  none(row('2026-12-16', -12.5, { account_id: 'cimb-1' }));
  none(row('2026-12-08', -12.5, { account_id: 'cimb-1' }));
  assert.equal(matchApplePay([row('2026-12-10', -12.5)], [{ ...t[0], account_id: null, source: 'manual' }], bankOf).size, 0);
  assert.equal(matchApplePay([row('2026-12-15', -12.5, { account_id: 'cimb-1' })], t, bankOf).size, 1);
});

test('the kept statement row takes the purchase name, category and person; holds stay uncounted', () => {
  const r = absorb(row('2026-12-11', -12.5, { key: 'k' }), tap('a', '2026-12-10', -12.5));
  assert.deepEqual([r.key, r.payee, r.category, r.by_name, r.date], ['k', 'Zus Coffee', 'Eating out', 'Trip', '2026-12-11']);
  const h = absorb(row('2026-12-11', -200, { category: 'Hold (not counted)', kind: 'transfer' }), tap('a', '2026-12-10', -200));
  assert.deepEqual([h.category, h.kind], ['Hold (not counted)', 'transfer']);
});
