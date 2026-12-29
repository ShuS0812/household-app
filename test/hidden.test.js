import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fmt, show, mask, maskText, amountsHidden, setAmountsHidden } from '../src/money.js';

test('amounts start hidden and only show after Show', () => {
  assert.equal(amountsHidden(), true);
  assert.equal(fmt(-1234.5, 'MYR', { sign: true }), 'RM ••••');
  assert.deepEqual(show(100, 'INR', 'MYR'), { main: 'RM ••••', orig: '₹••••' });
  assert.equal(mask('12.3k'), '••••');
  assert.equal(fmt(null), '');
  assert.equal(fmt(50, 'MYR', { real: true }), 'RM 50.00'); // calendar export
  setAmountsHidden(false);
  assert.equal(fmt(1234.5), 'RM 1,235');
  assert.equal(mask('12.3k'), '12.3k');
  setAmountsHidden(true);
});

test('amounts quoted in bank messages are hidden, dates are not', () => {
  setAmountsHidden(true);
  assert.equal(maskText('RM45.20 spent at GRAB on 12/12/26, bal INR 1,20,000'), '•••• spent at GRAB on 12/12/26, bal ••••');
  assert.equal(maskText('Payment 1,250.00 received'), 'Payment •••• received');
});
