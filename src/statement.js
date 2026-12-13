// Bank statement CSV import and recurring-payment detection.
// Runs entirely in the browser: statement data never leaves the device.

import { toISO, addMonths, parseISO } from './logic.js';

/** Minimal RFC 4180 CSV parser (quotes, escaped quotes, CRLF). */
export function parseCSV(text) {
  const rows = [];
  let row = [], field = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else q = false;
      } else field += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some(f => f.trim() !== '')) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some(f => f.trim() !== '')) rows.push(row);
  return rows;
}

const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };

/** Parse common Malaysian bank date formats: DD/MM/YYYY, DD-MM-YY, DD MMM YYYY, YYYY-MM-DD. */
export function parseDate(s) {
  if (!s) return null;
  s = s.trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return toISO(new Date(+m[1], +m[2] - 1, +m[3]));
  m = s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})$/);
  if (m) {
    let y = +m[3]; if (y < 100) y += 2000;
    return toISO(new Date(y, +m[2] - 1, +m[1]));
  }
  m = s.match(/^(\d{1,2})[\s\-]([A-Za-z]{3})[A-Za-z]*[\s\-,]*(\d{2,4})$/);
  if (m && MONTHS[m[2].toLowerCase()] !== undefined) {
    let y = +m[3]; if (y < 100) y += 2000;
    return toISO(new Date(y, MONTHS[m[2].toLowerCase()], +m[1]));
  }
  return null;
}

function parseAmount(s) {
  if (s === undefined || s === null) return null;
  let t = String(s).trim();
  if (!t) return null;
  let neg = false;
  if (/^\(.*\)$/.test(t) || /-$/.test(t) || /^-/.test(t) || /\bDR\b/i.test(t)) neg = true;
  t = t.replace(/[^0-9.]/g, '');
  if (!t) return null;
  const n = parseFloat(t);
  return isNaN(n) ? null : (neg ? -n : n);
}

/**
 * Turn CSV rows into transactions [{date, description, amount}] where amount < 0 is money out.
 * Detects columns by header names; supports either one signed Amount column or Debit/Credit columns.
 */
export function rowsToTransactions(rows) {
  const headerIdx = rows.findIndex(r => r.some(c => /date/i.test(c)) && r.some(c => /desc|detail|particular|transaction|narrat|reference/i.test(c)));
  if (headerIdx < 0) throw new Error('Could not find a header row with Date and Description columns.');
  const h = rows[headerIdx].map(c => c.trim().toLowerCase());
  const find = re => h.findIndex(c => re.test(c));
  const iDate = find(/date/);
  const iDesc = find(/desc|detail|particular|narrat|transaction(?! date)|reference/);
  const iDebit = find(/debit|withdraw|money out|dr\b/);
  const iCredit = find(/credit|deposit|money in|cr\b/);
  const iAmt = find(/^amount|amount$/);
  const tx = [];
  for (const r of rows.slice(headerIdx + 1)) {
    const date = parseDate(r[iDate]);
    if (!date) continue;
    const description = (r[iDesc] || '').trim();
    let amount = null;
    if (iDebit >= 0 || iCredit >= 0) {
      const d = parseAmount(r[iDebit]);
      const c = parseAmount(r[iCredit]);
      if (d) amount = -Math.abs(d);
      else if (c) amount = Math.abs(c);
    } else if (iAmt >= 0) amount = parseAmount(r[iAmt]);
    if (amount === null) continue;
    tx.push({ date, description, amount });
  }
  return tx;
}

/** Normalise a description so the same payee groups together across months. */
export function payeeKey(desc) {
  return desc
    .toUpperCase()
    .replace(/\d{2}[\/\-]\d{2}([\/\-]\d{2,4})?/g, ' ')    // embedded dates
    .replace(/\b[A-Z]*\d[A-Z0-9]*\b/g, ' ')                // refs/ids containing digits
    .replace(/[^A-Z&@ ]/g, ' ')
    .replace(/\b(DUITNOW|IBG|GIRO|JOMPAY|FPX|IBK|TRF|TRANSFER|PAYMENT|PYMT|DEBIT|DR|FUND|TO|A\/C|ACC|INSTANT|ONLINE|MAE|SA|CA)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Find recurring outgoing payments: same payee seen in at least 2 different months,
 * with dates roughly a month apart. Returns bill suggestions with a predicted next due date.
 */
export function detectRecurring(transactions, today) {
  const groups = new Map();
  for (const t of transactions) {
    if (t.amount >= 0) continue;
    const key = payeeKey(t.description);
    if (key.length < 3) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(t);
  }
  const out = [];
  for (const [key, list] of groups) {
    list.sort((a, b) => a.date.localeCompare(b.date));
    const months = new Set(list.map(t => t.date.slice(0, 7)));
    if (months.size < 2) continue;
    // Gaps between consecutive payments should look monthly (20-40 days).
    const gaps = [];
    for (let i = 1; i < list.length; i++) {
      gaps.push((parseISO(list[i].date) - parseISO(list[i - 1].date)) / 86400000);
    }
    const monthlyish = gaps.filter(g => g >= 20 && g <= 40).length;
    if (monthlyish < Math.max(1, Math.floor(gaps.length / 2))) continue;
    const amounts = list.map(t => -t.amount);
    const avg = amounts.reduce((a, b) => a + b, 0) / amounts.length;
    const spread = (Math.max(...amounts) - Math.min(...amounts)) / avg;
    const days = list.map(t => parseISO(t.date).getDate()).sort((a, b) => a - b);
    const typicalDay = days[Math.floor(days.length / 2)];
    const last = list[list.length - 1].date;
    let next = addMonths(last, 1, typicalDay);
    let n = 1;
    while (next < today) next = addMonths(last, ++n, typicalDay);
    out.push({
      key,
      name: titleCase(key),
      sampleDescription: list[list.length - 1].description,
      count: list.length,
      amount: Math.round(amounts[amounts.length - 1] * 100) / 100,
      averageAmount: Math.round(avg * 100) / 100,
      variable: spread > 0.1,
      day: typicalDay,
      nextDue: next,
    });
  }
  out.sort((a, b) => a.nextDue.localeCompare(b.nextDue));
  return out;
}

function titleCase(s) {
  return s.toLowerCase().replace(/\b\w/g, c => c.toUpperCase());
}
