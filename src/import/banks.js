// Bank statement parsers: Maybank (PDF), CIMB (PDF, CSV), ICICI (PDF, XLS), plus a generic CSV fallback.
// Input is text lines (PDFs via pdfToLines) or rows (CSV/XLS). Output:
//   { bank, currency, transactions: [{ date, description, amount, balance }] }  (amount < 0 = money out)

import { parseCSV, rowsToTransactions } from '../statement.js';

const num = s => parseFloat(String(s).replace(/[^0-9.]/g, '')) || 0;
const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const pad = n => String(n).padStart(2, '0');
const STOP = /CLOSING BALANCE|ENDING BALANCE|BAKI LEGAR|LEDGER BALANCE|Important Notice|Perhatian|TOTAL DEBIT|Page \d|MUKA\/|ENTRY DATE|TARIKH MASUK|Statement Date|^\s*Date\s{2,}|Transaction\s*$|Legends|This is a computer/i;

/** Attach continuation lines (between one transaction row and the next) to the row's description. */
function collect(lines, rowRe, build, { titleBefore = false } = {}) {
  const rows = [];
  lines.forEach((ln, i) => { const m = ln.match(rowRe); if (m) rows.push({ i, m }); });
  const tx = [];
  rows.forEach((r, k) => {
    const end = k + 1 < rows.length ? rows[k + 1].i : Math.min(lines.length, r.i + 6);
    let extra = lines.slice(r.i + 1, end);
    const stopAt = extra.findIndex(l => !l.trim() || STOP.test(l));
    if (stopAt >= 0) extra = extra.slice(0, stopAt);
    if (titleBefore && k + 1 < rows.length && extra.length) extra = extra.slice(0, -1); // last line is next row's title
    const title = titleBefore ? (lines[r.i - 1] || '').trim() : '';
    const t = build(r.m, [title, ...extra.map(l => l.trim())].filter(Boolean).join(' | '));
    if (t) tx.push(t);
  });
  return tx;
}

export function parseMaybankPdf(lines) {
  const text = lines.join('\n');
  const sd = text.match(/(\d{2})\/(\d{2})\/(\d{2})\s*$/m) || text.match(/STATEMENT DATE\D*(\d{2})\/(\d{2})\/(\d{2})/);
  const stYear = sd ? 2000 + +sd[3] : new Date().getFullYear();
  const stMonth = sd ? +sd[2] : 12;
  const tx = collect(lines, /^\s{2,14}(\d{2})\/(\d{2})\s+(.*?)\s{2,}([\d,]*\.\d{2})([+-])\s+([\d,]*\.\d{2})/, (m, extra) => {
    const mon = +m[2];
    const year = mon > stMonth ? stYear - 1 : stYear; // statement spanning December/January
    const desc = [m[3].trim(), extra].filter(Boolean).join(' | ');
    return { date: `${year}-${m[2]}-${m[1]}`, description: desc, amount: num(m[4]) * (m[5] === '+' ? 1 : -1), balance: num(m[6]) };
  });
  return { bank: 'Maybank', currency: 'MYR', transactions: tx };
}

/** CIMB credit card: "29 SEP  27 SEP  DESCRIPTION  52.02 [CR]". Uses the transaction date. Card payments are left out
 * (they already show as the payment from your savings account). */
export function parseCimbCardPdf(lines) {
  const text = lines.join('\n');
  const sd = text.match(/(\d{2}) (JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC) (\d{4})/);
  const stYear = sd ? +sd[3] : new Date().getFullYear(), stMonth = sd ? MON[sd[2].toLowerCase()] : 12;
  const tx = [], seen = {};
  for (const l of lines) {
    const m = l.match(/^\s{2,20}(\d{2}) ([A-Z]{3})\s+(\d{2}) ([A-Z]{3})\s+(.+?)\s{2,}([\d,]+\.\d{2})(\s*CR)?\s*$/);
    if (!m || !MON[m[4].toLowerCase()]) continue;
    const desc = m[5].replace(/\s+/g, ' ').trim();
    if (m[7] && /AUTOPAYMENT|PAYMENT|BAYARAN/i.test(desc)) continue;
    const mon = MON[m[4].toLowerCase()];
    const date = `${mon > stMonth ? stYear - 1 : stYear}-${pad(mon)}-${m[3]}`;
    const amount = num(m[6]) * (m[7] ? 1 : -1);
    const k = `${date}|${desc}|${amount}`;
    seen[k] = (seen[k] || 0) + 1;
    tx.push({ date, description: desc, amount, uid: `${k}|${seen[k]}` });
  }
  return { bank: 'CIMB Card', currency: 'MYR', transactions: tx };
}

export function parseCimbPdf(lines) {
  let prev = null;
  for (const l of lines) { const m = l.match(/OPENING BALANCE\s+([\d,]+\.\d{2})/); if (m) { prev = num(m[1]); break; } }
  const tx = collect(lines, /^\s*(\d{2})\/(\d{2})\/(\d{4})\s+(\S.*?)\s{2,}.*?([\d,]+\.\d{2})\s*$/, (m, extra) => {
    const bal = num(m[5]);
    const nums = (m[0].match(/[\d,]+\.\d{2}/g) || []).map(num);
    let amount;
    if (prev !== null) amount = Math.round((bal - prev) * 100) / 100;
    else amount = -(nums.length > 1 ? nums[nums.length - 2] : 0);
    prev = bal;
    return { date: `${m[3]}-${m[2]}-${m[1]}`, description: [m[4].trim(), extra].filter(Boolean).join(' | '), amount, balance: bal };
  });
  return { bank: 'CIMB', currency: 'MYR', transactions: tx };
}

export function parseIciciPdf(lines) {
  let prev = null;
  const tx = collect(lines, /^\s*\d+\s+(\d{2})\.(\d{2})\.(\d{4})\s+.*?([\d,]+\.\d{2})\s+([\d,]+\.\d{2})\s*$/, (m, desc) => {
    const bal = num(m[5]); const a = num(m[4]);
    const amount = prev !== null ? Math.round((bal - prev) * 100) / 100 : (/deposit|credit|neft-in|ach\//i.test(desc) ? a : -a);
    prev = bal;
    return { date: `${m[3]}-${m[2]}-${m[1]}`, description: desc, amount, balance: bal };
  }, { titleBefore: true });
  const no = (lines.join('\n').match(/Account no\.?\s*(\d{6,})/i) || [])[1];
  return { bank: 'ICICI', currency: 'INR', transactions: tx, ...(no ? { accountNo: no.slice(-4) } : {}) };
}

/**
 * ICICI yearly / consolidated statement (one PDF, several accounts):
 * "Statement of transactions in Savings Account XXXXXXXX7257 in INR for the period ..."
 * Rows: DD-MM-YYYY  MODE  PARTICULARS  DEPOSITS  WITHDRAWALS  BALANCE. Particulars can wrap above and below the row.
 * Returns one result per account that has transactions.
 */
export function parseIciciMultiPdf(lines) {
  const types = {};
  for (const l of lines) { const m = l.match(/Savings\s*-\s*(NRE|NRO)\s*A\/c\s*X+(\d{4})/i); if (m) types[m[2]] = m[1].toUpperCase(); }
  const signed = s => { const v = num(s); return /^\s*-/.test(s) ? -v : v; };
  const rowRe = /^\s*(\d{2})-(\d{2})-(\d{4})\s+(.*?)\s+(-?[\d,]+\.\d{2})\s+(-?[\d,]+\.\d{2})\s*$/;
  const modeOnly = /^\s*(MOBILE BANKING|NET BANKING|ICICI DIRECT|DEBIT CARD|BRANCH|ATM|UPI|CASH)\s*$/i;
  const noise = /^\s*(DATE\s+MODE|Total:|Page \d+ of|SR\d{6,}\s*$|M-\d+)|Legends for|W\.e\.f\.|Never share/i;
  const out = [];
  let cur = null;
  const flush = () => { if (cur && cur.rows.length) out.push(cur); };
  for (const l of lines) {
    const h = l.match(/Statement of transactions in\s+(?:Savings\s+)?Account\s+X+(\d{4})\s+in\s+(INR|USD)/i);
    if (h) { flush(); cur = { last4: h[1], currency: h[2].toUpperCase(), rows: [], gap: [], prev: null }; continue; }
    if (!cur) continue;
    if (/Legends for transactions|W\.e\.f\./i.test(l)) { flush(); cur = null; continue; }
    const bf = l.match(/^\s*\d{2}-\d{2}-\d{4}\s+B\/F\s+(-?[\d,]+\.\d{2})\s*$/);
    if (bf) { cur.prev = signed(bf[1]); cur.gap = []; continue; }
    const m = l.match(rowRe);
    if (m) {
      const bal = signed(m[6]);
      const d = `${m[3]}-${m[2]}-${m[1]}`;
      const text = m[4].replace(/^(MOBILE BANKING|NET BANKING|ICICI DIRECT|DEBIT CARD)\s*/i, '').trim();
      if (/^B\/F$/i.test(text)) { cur.prev = bal; cur.gap = []; continue; }
      // Lines between the last row and this one: the first part belongs to the last row (when it also had a line above), the rest to this one.
      const g = cur.gap; cur.gap = [];
      const last = cur.rows.at(-1);
      let tailN = 0;
      if (last) tailN = g.length === 1 ? (last.above.length ? 1 : 0) : Math.floor(g.length / 2);
      if (last) last.below = g.slice(0, tailN);
      const above = g.slice(tailN);
      const amount = cur.prev !== null ? Math.round((bal - cur.prev) * 100) / 100 : signed(m[5]);
      cur.prev = bal;
      cur.rows.push({ date: d, text, above, below: [], amount, balance: bal });
      continue;
    }
    if (!l.trim() || noise.test(l)) { if (noise.test(l) && cur.rows.length) { const last = cur.rows.at(-1); if (!last.below.length && cur.gap.length && last.above.length) { last.below = cur.gap; } cur.gap = []; } continue; }
    if (modeOnly.test(l)) continue;
    cur.gap.push(l.trim());
  }
  flush();
  return out.map(a => {
    const type = types[a.last4] || 'OD';
    return {
      bank: 'ICICI', currency: a.currency, accountNo: a.last4, accountName: `ICICI ${type} …${a.last4}`,
      transactions: a.rows.filter(r => r.amount).map(r => ({ date: r.date, description: [...r.above, r.text, ...r.below].filter(Boolean).join(' | '), amount: r.amount, balance: r.balance })),
    };
  }).filter(a => a.transactions.length);
}

/** CIMB CSV export: Date,Transaction Details,Money In,Money Out,Balance with "MYR 1.00" values. */
export function parseCimbCsv(rows) {
  const tx = [];
  for (const r of rows.slice(1).reverse()) { // export is newest first
    if (r.length < 5) continue;
    const m = r[0].match(/(\d{2})-([A-Za-z]{3})-(\d{4})/);
    if (!m) continue;
    const amount = num(r[2]) - num(r[3]);
    tx.push({ date: `${m[3]}-${pad(MON[m[2].toLowerCase()])}-${m[1]}`, description: r[1].split('|').filter(Boolean).join(' | '), amount: Math.round(amount * 100) / 100, balance: num(r[4]) });
  }
  return { bank: 'CIMB', currency: 'MYR', transactions: tx };
}

/** ICICI XLS "Detailed statement": S No, Value Date, Transaction Date, Cheque, Remarks, Withdrawal, Deposit, Balance. */
export function parseIciciRows(rows) {
  const hi = rows.findIndex(r => r && r.some(c => /Transaction Remarks/i.test(String(c))) && r.some(c => /Balance/i.test(String(c))));
  if (hi < 0) return null;
  const h = Array.from(rows[hi], c => String(c ?? '').toLowerCase());
  const col = re => h.findIndex(c => re.test(c));
  const iDate = col(/transaction date/), iRem = col(/remarks/), iW = col(/withdrawal/), iD = col(/deposit/), iB = col(/balance/);
  const tx = [];
  for (const r of rows.slice(hi + 1)) {
    if (!r) continue;
    const m = String(r[iDate] || '').match(/(\d{2})\/(\d{2})\/(\d{4})/);
    if (!m) continue;
    tx.push({ date: `${m[3]}-${m[2]}-${m[1]}`, description: String(r[iRem] || '').trim(), amount: Math.round((num(r[iD]) - num(r[iW])) * 100) / 100, balance: num(r[iB]) });
  }
  const no = (rows.slice(0, hi).map(r => (r || []).join(' ')).join('\n').match(/Account (?:no\.?|Number)\s*(\d{6,})/i) || [])[1];
  return { bank: 'ICICI', currency: 'INR', transactions: tx, ...(no ? { accountNo: no.slice(-4) } : {}) };
}

/** Pick the right parser from the file's text. */
export function parseStatementLines(lines) {
  const text = lines.slice(0, 80).join('\n');
  if (/CREDIT CARD STATEMENT/i.test(text) && /CIMB/i.test(lines.join('\n'))) return parseCimbCardPdf(lines);
  if (/Maybank/i.test(text)) return parseMaybankPdf(lines);
  if (/CIMB/i.test(text)) return parseCimbPdf(lines);
  if (/Statement of transactions in\s+(Savings\s+)?Account\s+X+\d{4}\s+in INR/i.test(lines.join('\n'))) return parseIciciMultiPdf(lines);
  if (/ICICI|in INR for the period/i.test(lines.join('\n').slice(0, 5000))) return parseIciciPdf(lines);
  throw new Error("This PDF isn't a Maybank, CIMB or ICICI statement I can read yet.");
}

export function parseStatementRows(rows) {
  const head = rows.slice(0, 20).map(r => r.join(' ')).join('\n');
  if (/Transaction Remarks/i.test(head)) return parseIciciRows(rows);
  if (/Transaction Details/i.test(head) && /Money In/i.test(head)) return parseCimbCsv(rows);
  return { bank: 'Unknown', currency: 'MYR', transactions: rowsToTransactions(rows) };
}

export { parseCSV };
