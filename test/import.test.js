import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseStatementLines, parseStatementRows } from '../src/import/banks.js';
import { classify, detectBills, payeeName } from '../src/import/categorize.js';
import { itemsFromText, dateIn } from '../src/ocr.js';
import { convert, fmt , setAmountsHidden } from '../src/money.js';

// Made-up statement lines in the shape the PDF reader produces.
test('Maybank PDF rows: trailing sign, balance, continuation lines', () => {
  const lines = [
    'Maybank Islamic Berhad', '                                   STATEMENT DATE :     31/10/26',
    '      01/10      TRANSFER FROM A/C             5,000.00+      7,000.00', '                 SALARY OCT',
    '      03/10      SALE DEBIT                       .65-        6,999.35', '                 GRAB*FOOD 1234',
  ];
  const r = parseStatementLines(lines);
  assert.equal(r.bank, 'Maybank');
  assert.equal(r.transactions.length, 2);
  assert.deepEqual([r.transactions[0].date, r.transactions[0].amount], ['2026-10-01', 5000]);
  assert.equal(r.transactions[1].amount, -0.65);
});

test('CIMB CSV is read oldest first', () => {
  const rows = [
    ['Date', 'Transaction Details', 'Money In', 'Money Out', 'Balance'],
    ['05-Sep-2026', 'DUITNOW | RENT SEPT', '', 'MYR 5,000.00', 'MYR 10,000.00'],
    ['01-Sep-2026', 'SALARY', 'MYR 15,000.00', '', 'MYR 15,000.00'],
  ];
  const r = parseStatementRows(rows);
  assert.equal(r.bank, 'CIMB');
  assert.equal(r.transactions[0].date, '2026-09-01');
  assert.equal(r.transactions[1].amount, -5000);
});

test('own-name transfers are not spending', () => {
  const c = classify({ date: '2026-09-02', description: 'DUITNOW TRANSFER | JANE DOE | savings', amount: -800 }, { ownNames: ['JANE DOE'] });
  assert.equal(c.kind, 'transfer');
});

test('monthly bills need two months and a steady day', () => {
  const txs = ['2026-07-11', '2026-08-11', '2026-09-11', '2026-10-12'].map(date => ({ account_id: 'a', currency: 'MYR', date, amount: -1200, payee: 'Landlord', category: 'Rent & home', kind: 'spend' }));
  txs.push({ account_id: 'a', currency: 'MYR', date: '2026-09-20', amount: -40, payee: 'Cafe', category: 'Eating out', kind: 'spend' });
  const bills = detectBills(txs, '2026-11-01');
  assert.equal(bills.length, 1);
  assert.equal(bills[0].name, 'Landlord');
  assert.equal(bills[0].amount, 1200);
  assert.equal(bills[0].nextDue, '2026-11-11');
});

test('payee names lose reference numbers and trailing dashes', () => {
  assert.equal(payeeName('TNG-EWALLET ECOM 3-'), "Touch 'n Go eWallet");
  assert.equal(payeeName('PYXBOLT SERVICES MY S SELANGOR MY'), 'Pyxbolt Services');
});

test('screenshot text: transaction list with dates, signs and balance skipped', () => {
  const text = 'Transaction history\nToday\nGRABFOOD -RM 32.50\n10 Dec 2026\nReceived from AMIRA +RM 50.00\nTNB ELECTRICITY RM 212.35\nAvailable balance RM 1,204.11';
  const items = itemsFromText(text, '2026-12-12');
  assert.deepEqual(items.map(i => [i.merchant, i.amount, i.date]), [
    ['GRABFOOD', -32.5, '2026-12-12'], ['Received from AMIRA', 50, '2026-12-10'], ['TNB ELECTRICITY', -212.35, '2026-12-10'],
  ]);
});

test('screenshot text: receipt gives one item at the total, INR detected', () => {
  const items = itemsFromText('Big Bazaar\nRice 2kg ₹ 180.00\nSubtotal ₹ 420.00\nTOTAL ₹ 441.00\n04/12/2026', '2026-12-12');
  assert.equal(items.length, 1);
  assert.deepEqual([items[0].merchant, items[0].amount, items[0].currency, items[0].date], ['Big Bazaar', -441, 'INR', '2026-12-04']);
  assert.equal(dateIn('5 Jan', '2026-12-12'), '2026-01-05');
});

test('MYR and INR conversion and formatting', () => {
  setAmountsHidden(false);
  assert.equal(convert(100, 'MYR', 'MYR'), 100);
  assert.ok(convert(100, 'MYR', 'INR') > 1000);
  assert.equal(fmt(150000, 'INR'), '₹1,50,000');
  assert.equal(fmt(12.5, 'MYR'), 'RM 12.50');
});

test('CIMB credit card statement: transaction dates, CR refunds, payments left out, duplicates kept', () => {
  const lines = [
    '      CREDIT CARD STATEMENT', '      CIMB', '         27 OCT 2026          16 NOV 2026',
    '            29 SEP            27 SEP             Grab* A-1 PetalingJ MY                                        52.02',
    '            29 SEP            27 SEP             Grab* A-1 PetalingJ MY                                        11.66 CR',
    '            24 OCT            22 OCT             GRAB RIDES-EC PETALING JAYAMY                                  4.60',
    '            24 OCT            22 OCT             GRAB RIDES-EC PETALING JAYAMY                                  4.60',
    '            19 OCT            19 OCT             AUTOPAYMENT                                                3,873.61 CR',
  ];
  const r = parseStatementLines(lines);
  assert.equal(r.bank, 'CIMB Card');
  assert.deepEqual(r.transactions.map(t => [t.date, t.amount]), [['2026-09-27', -52.02], ['2026-09-27', 11.66], ['2026-10-22', -4.6], ['2026-10-22', -4.6]]);
  assert.notEqual(r.transactions[2].uid, r.transactions[3].uid);
  assert.equal(classify(r.transactions[0], {}).payee, 'Grab');
});

test('ICICI yearly statement: several accounts, wrapped particulars, B/F opening balance', async () => {
  const { parseStatementLines } = await import('../src/import/banks.js');
  const lines = [
    'Savings - NRO A/c XXXXXXXX1111        100.00   Registered',
    '        Statement of transactions in  Savings  Account XXXXXXXX1111 in INR for the period April 01, 2025 - March 31, 2026',
    '         DATE      MODE           PARTICULARS                         DEPOSITS      WITHDRAWALS            BALANCE',
    '        01-04-2025                B/F                                                                    1,000.00',
    '        01-04-2025                BIL/ONL/0001/Vodafone/VILTD                                 100.00       900.00',
    '                                  ACH/TP ACH',
    '        02-04-2025                                                                             200.00       700.00',
    '                                  INDIANESIGN/ICIC70122/176',
    '                                  MMT/IMPS/5118/RDA remittance /NIUM PTY L/Yes',
    '                   MOBILE BANKING',
    '        28-04-2025                                                          5,000.00                      5,700.00',
    '                                  Bank Ltd',
    '        29-04-2025 NET BANKING    INF/INFT/000064625050/Self                                 5,000.00       700.00',
    '        Statement of transactions in Account XXXXXXXX2222 in INR for the period April 01, 2025 - March 31, 2026',
    '        01-04-2025                B/F                                                                   -2,000.00',
    '        07-04-2025 NET BANKING    INF/INFT/000064625256/Self                  2,000.00                        0.00',
  ];
  const r = parseStatementLines(lines);
  assert.equal(r.length, 2);
  assert.equal(r[0].accountName, 'ICICI NRO …1111');
  assert.deepEqual(r[0].transactions.map(t => t.amount), [-100, -200, 5000, -5000]);
  assert.match(r[0].transactions[1].description, /ACH\/TP ACH \| INDIANESIGN/);
  assert.match(r[0].transactions[2].description, /NIUM.*\| Bank Ltd/);
  assert.equal(classify(r[0].transactions[2]).kind, 'transfer');
  assert.equal(classify(r[0].transactions[3]).kind, 'transfer');
  assert.equal(r[1].accountName, 'ICICI OD …2222');
  assert.equal(r[1].transactions[0].amount, 2000);
});

test('Maybank PDF: balance under RM 1 printed without a leading zero', () => {
  const r = parseStatementLines([
    'Maybank Islamic Berhad', '                                   STATEMENT DATE :     30/11/25',
    '    27/11                        TRANSFER FR A/C                                    70.00-                .92',
    '                                   Safety Driving Cent*',
  ]);
  assert.equal(r.transactions.length, 1);
  assert.equal(r.transactions[0].amount, -70);
  assert.equal(r.transactions[0].balance, 0.92);
});

test('ICICI XLS (internet banking export) reads account number from header rows', () => {
  const r = parseStatementRows([
    [null, 'Account Number', null, '055801510543 ( INR )  - X'],
    [null, 'S No.', 'Value Date', 'Transaction Date', 'Cheque Number', 'Transaction Remarks', 'Withdrawal Amount(INR)', 'Deposit Amount(INR)', 'Balance(INR)'],
    [null, '1', '01/12/2026', '01/12/2026', null, 'ACH/TP ACH INDIANESIGN/X', '525.00', '0.00', '9444.71'],
  ]);
  assert.equal(r.bank, 'ICICI');
  assert.equal(r.accountNo, '0543');
  assert.equal(r.transactions[0].amount, -525);
});

test('screenshot list with "- RM" for money out: unsigned amounts are money in; lost decimal restored; pre-auth skipped', () => {
  const items = itemsFromText([
    '28 Nov 2026 THB 684.80SUKHUMVIT CITY MALL*BANGKOK RM 85.15',
    '27 Nov 2026 THB225.00 7-11 SUKHUMVIT-22 - RM 27.94',
    '27 Nov 2026 TNG-EWALLET ECOM 2-*KUALA LUMPUR, - RM 200.00',
    '10 Dec 2026 DUITNOW QR HEXTAR LUCKIN (M) S*QR75798796 - RM 2374',
    '8 Dec 2026 PRE-AUTH MYDEBIT *PUBLIC BANK BERHAD - RM 15.50',
  ].join('\n'), '2026-12-23');
  assert.equal(items.length, 4);
  assert.equal(items[0].amount, 85.15);
  assert.equal(items[1].amount, -27.94);
  assert.equal(items[3].amount, -23.74);
});

test('card holds: refunded pre-auth pairs are found, unrefunded pre-auth is a real charge', async () => {
  const { holdPairs } = await import('../src/import/categorize.js');
  const tx = [
    { id: 'a', date: '2025-12-28', amount: -4.14, description: 'PRE-AUTH DEBIT', account_id: 'm' },
    { id: 'b', date: '2025-12-28', amount: 4.14, description: 'PRE-AUTH REFUND', account_id: 'm' },
    { id: 'c', date: '2025-12-28', amount: -58.13, description: 'PRE-AUTH DEBIT', account_id: 'm' },
    { id: 'd', date: '2025-12-16', amount: -200, description: 'PRE-AUTH DEBIT', account_id: 'm' },
    { id: 'e', date: '2025-12-16', amount: 200, description: 'PRE-AUTH REFUND', account_id: 'm' },
  ];
  assert.deepEqual([...holdPairs(tx)].sort(), ['a', 'b', 'd', 'e']);
});
