import { test } from 'node:test';
import assert from 'node:assert/strict';
import { billOccurrences, dueDates, nextTaskDue, addMonths } from '../src/logic.js';
import { parseCSV, rowsToTransactions, detectRecurring, parseDate } from '../src/statement.js';

test('monthly due dates clamp to month end', () => {
  const b = { id: 'b', frequency: 'monthly', start_date: '2026-01-31' };
  assert.deepEqual(dueDates(b, '2026-01-01', '2026-04-30'), ['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30']);
});

test('yearly and once', () => {
  assert.deepEqual(dueDates({ frequency: 'yearly', start_date: '2025-03-10' }, '2026-01-01', '2027-12-31'), ['2026-03-10', '2027-03-10']);
  assert.deepEqual(dueDates({ frequency: 'once', start_date: '2026-12-20' }, '2026-12-01', '2026-12-31'), ['2026-12-20']);
});

test('reminder opens 3 days before and stays until funded', () => {
  const bills = [{ id: 'tnb', name: 'TNB', frequency: 'monthly', start_date: '2026-11-15' }];
  const at = (today, events = []) => billOccurrences(bills, events, today).find(o => o.due_date === '2026-12-15');
  assert.equal(at('2026-12-11').state, 'upcoming');   // 4 days before
  assert.equal(at('2026-12-12').state, 'action');     // 3 days before
  assert.equal(at('2026-12-17').state, 'action');     // overdue, still open
  const ev = [{ bill_id: 'tnb', due_date: '2026-12-15', status: 'funded' }];
  assert.equal(at('2026-12-13', ev).state, 'funded');
});

test('repeating chores move forward', () => {
  assert.equal(nextTaskDue({ repeat: 'weekly', due_date: '2026-12-01' }, '2026-12-12'), '2026-12-15');
  assert.equal(nextTaskDue({ repeat: 'monthly', due_date: '2026-10-31' }, '2026-12-12'), '2026-12-31');
  assert.equal(addMonths('2026-01-31', 1), '2026-02-28');
});

test('dates in bank formats', () => {
  assert.equal(parseDate('05/11/2026'), '2026-11-05');
  assert.equal(parseDate('05 Nov 2026'), '2026-11-05');
  assert.equal(parseDate('2026-11-05'), '2026-11-05');
});

test('detects recurring payments from a statement CSV', () => {
  const csv = `Account statement
Date,Description,Debit,Credit,Balance
03/10/2026,"JOMPAY TNB 220012345678",182.40,,5000
05/10/2026,SALARY ACME SDN BHD,,8000.00,13000
15/10/2026,FPX UNIFI 9988776,129.00,,12871
20/10/2026,GRAB FOOD 123,35.20,,12835
02/11/2026,"JOMPAY TNB 220012345678",201.10,,10000
05/11/2026,SALARY ACME SDN BHD,,8000.00,18000
15/11/2026,FPX UNIFI 9988776,129.00,,17871
28/11/2026,DUITNOW TO LANDLORD AHMAD,2200.00,,15671
`;
  const tx = rowsToTransactions(parseCSV(csv));
  assert.equal(tx.length, 8);
  const rec = detectRecurring(tx, '2026-12-12');
  const names = rec.map(r => r.name);
  assert.ok(names.includes('Tnb'), names.join());
  assert.ok(names.includes('Unifi'), names.join());
  assert.ok(!names.some(n => /Salary|Grab|Landlord/i.test(n)));
  const unifi = rec.find(r => r.name === 'Unifi');
  assert.equal(unifi.nextDue, '2026-12-15');
  assert.equal(unifi.amount, 129);
});
