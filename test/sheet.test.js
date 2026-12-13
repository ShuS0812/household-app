import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sheetToInvestments, applySheet, suggestionRows, matchingBill } from '../src/sheet.js';
import { LocalStore } from '../src/store.js';

const rows = [
  { type: 'Angel Investment', platform: 'Seedrs', kind: 'Angel Investment', inr: 44883, myr: 376, gbp: 98, current: 11698 },
  { type: 'Asset Funding', platform: 'Digital', kind: 'SmartCrowd', inr: 22155, myr: 1000, current: 22155 },
  { type: 'Old FD', platform: 'Bank', kind: 'FD', inr: 50000, withdrawn: 'Y' },
  { type: 'Malaysia gold', platform: 'Public Gold', kind: 'Gold', myr: 2000 },
  { type: '', platform: '' },
];

test('sheet rows become investments: current value first, withdrawn skipped', () => {
  const { items, skipped } = sheetToInvestments(rows);
  assert.equal(items.length, 3);
  assert.deepEqual(items.map(i => [i.name, i.value, i.currency, i.type]), [
    ['Angel Investment', 11698, 'INR', 'Angel Investment'], ['Asset Funding', 22155, 'INR', 'Asset Funding'], ['Malaysia gold', 2000, 'MYR', 'Malaysia gold']]);
  assert.match(skipped[0], /Old FD/);
  assert.equal(items[0].notes, 'Seedrs');
  assert.equal(items[0].invested, 44883);
});

test('refresh updates changed values, keeps history and removes rows gone from the sheet', async () => {
  globalThis.localStorage ??= { s: {}, getItem(k) { return this.s[k] ?? null; }, setItem(k, v) { this.s[k] = v; } };
  const store = new LocalStore('t1:');
  const load = async () => ({ investments: await store.list('investments'), investment_values: await store.list('investment_values') });
  let r = await applySheet(store, await load(), sheetToInvestments(rows).items, '2026-12-01');
  assert.deepEqual(r, { added: 3, changed: 0, removed: 0 });
  const next = [{ ...rows[0], current: 12000 }, rows[1]];
  r = await applySheet(store, await load(), sheetToInvestments(next).items, '2026-12-13');
  assert.deepEqual(r, { added: 0, changed: 1, removed: 1 });
  const inv = await store.list('investments');
  const seedrs = inv.find(i => i.name === 'Angel Investment');
  assert.equal(seedrs.value, 12000); assert.equal(seedrs.prev_value, 11698);
  assert.equal((await store.list('investment_values')).filter(v => v.investment_id === seedrs.id).length, 2);
  store.channel?.close();
});

test('email suggestions: rows and matching an existing bill', () => {
  const s = suggestionRows([{ key: 'gmail|tata aia life …1300|2026-12-26', name: 'Tata AIA Life …1300', amount: 19444, currency: 'INR', due_date: '2026-12-26', frequency: 'monthly', category: 'Insurance' }, { name: 'no key' }]);
  assert.equal(s.length, 1);
  assert.equal(s[0].status, 'new');
  const bills = [{ name: 'Policybazaar', amount: 19444, currency: 'INR' }, { name: 'Rent', amount: 5000, currency: 'MYR' }];
  assert.equal(matchingBill(s[0], bills).name, 'Policybazaar');
  assert.equal(matchingBill({ name: 'LIC …8724', amount: 14945, currency: 'INR' }, bills), null);
});

test('sheet: rows with the same Type and Platform add up; reading stops at the Total row; family rows keep their owner', async () => {
  const { sheetToInvestments, mainOwner } = await import('../src/sheet.js');
  const { items } = sheetToInvestments([
    { row: 2, mode: 'Shu', type: 'Fixed Deposit', platform: 'Fixed', inr: 100, current: 110 },
    { row: 3, mode: 'Shu', type: 'Fixed Deposit', platform: 'Fixed', inr: 200, current: 230 },
    { row: 4, mode: 'Tripti', type: 'Ankush MF', platform: 'SIP - Ankush - Tripti', inr: 50, current: 60 },
    { row: 5, mode: 'Total', type: '', platform: '' },
    { row: 9, mode: 'Shu', type: 'Mutual Fund', platform: 'Below total', inr: 1, current: 1 },
  ]);
  assert.equal(items.length, 2);
  assert.deepEqual([items[0].value, items[0].invested, items[0].notes], [340, 300, 'Fixed · 2 holdings']);
  assert.equal(items[1].owner, 'Tripti');
  assert.equal(mainOwner(items), 'Shu');
});

test('India or Malaysia: Indian platforms are India, else an MYR amount means Malaysia', async () => {
  const { countryOf } = await import('../src/sheet.js');
  assert.equal(countryOf({ type: 'Gold', platform: 'ICICI', myr: null }), 'India');
  assert.equal(countryOf({ type: 'India Shares', platform: 'GROWW', myr: 145 }), 'India');
  assert.equal(countryOf({ type: 'Gold', platform: 'Physical', myr: 1196 }), 'Malaysia');
  assert.equal(countryOf({ type: 'Malaysia MF', platform: 'Stashaway', myr: 5000 }), 'Malaysia');
  assert.equal(countryOf({ type: 'DH Equity', platform: 'DHER', myr: 120540 }), 'India');
  assert.equal(countryOf({ type: 'Fixed Deposit', platform: 'Fixed', myr: null }), 'India');
});
