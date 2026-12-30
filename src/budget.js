// Budget cycles and bank SMS parsing. Pure functions, unit-tested.
import { addMonths, parseISO, toISO, addDays } from './logic.js';

export const DEFAULT_CATEGORIES = [
  { name: 'Groceries', limit: 1500 },
  { name: 'Eating out', limit: 1000 },
  { name: 'Car & transport', limit: 800 },
  { name: 'Shopping', limit: 800 },
  { name: 'Health & baby', limit: 800 },
  { name: 'Subscriptions & phone', limit: 300 },
  { name: 'Travel', limit: 1000 },
  { name: 'Cash', limit: 1000 },
  { name: 'Other', limit: 1000 },
];

/**
 * The budget cycle containing `today`, given the day of month the cycle starts (e.g. payday 25).
 * Returns {start, end} inclusive. Start days past month end clamp (31 -> 30/28).
 */
export function cycleFor(today, startDay, offset = 0) {
  const t = parseISO(today);
  const clampDay = (y, m) => Math.min(startDay, new Date(y, m + 1, 0).getDate());
  let y = t.getFullYear(), m = t.getMonth();
  if (t.getDate() < clampDay(y, m)) { m -= 1; if (m < 0) { m = 11; y -= 1; } }
  const base = toISO(new Date(y, m, clampDay(y, m)));
  const start = addMonths(base, offset, startDay);
  const end = addDays(addMonths(base, offset + 1, startDay), -1);
  return { start, end };
}

const RULES = [
  ['Groceries', /lotus|tesco|aeon|giant|mydin|jaya grocer|village grocer|99 ?speedmart|mercato|cold storage|nsk|econsave|grocer|pasar|market/i],
  ['Eating out', /grab ?food|foodpanda|mcd|mcdonald|kfc|starbucks|zus|tealive|restoran|restaurant|cafe|kopi|nasi|mamak|bakery|sushi|pizza|food/i],
  ['Transport & fuel', /petronas|shell|petron|caltex|bhp|grab(?! ?food)|touch ?n ?go|tng|parking|toll|plus|rapid|mrt|lrt|ktm|air ?asia|mas /i],
  ['Shopping', /shopee|lazada|zalora|uniqlo|ikea|mr ?diy|watsons|guardian(?! pharm)|parkson|amazon|taobao|mall/i],
  ['Health', /clinic|klinik|hospital|pharmacy|farmasi|caring|alpro|dental|guardian pharm/i],
  ['Bills', /tnb|tenaga|unifi|maxis|celcom|digi|u ?mobile|astro|syabas|air selangor|indah water|iwk|insurance|takaful|loan|astro/i],
];

export function guessCategory(text) {
  for (const [cat, re] of RULES) if (re.test(text)) return cat;
  return 'Other';
}

const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };

function smsDate(text, today) {
  let m = text.match(/\b(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})\b/);
  if (m) {
    let y = +m[3]; if (y < 100) y += 2000;
    return toISO(new Date(y, +m[2] - 1, +m[1]));
  }
  m = text.match(/\b(\d{1,2})[\s\-]?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[\s\-,]*(\d{2,4})?/i);
  if (m) {
    let y = m[3] ? +m[3] : parseISO(today).getFullYear(); if (y < 100) y += 2000;
    return toISO(new Date(y, MON[m[2].toLowerCase()] - 1, +m[1]));
  }
  return today;
}

/**
 * Parse one bank / e-wallet SMS or notification. Returns
 * {date, amount (negative = money out), merchant, category, raw} or null if no amount found.
 */
export function parseSms(text, today) {
  const raw = text.trim();
  if (!raw) return null;
  const am = raw.match(/(RM|MYR|INR|Rs\.?|₹)\s?([\d,]+(?:\.\d{1,2})?)/i);
  if (!am) return null;
  const currency = /RM|MYR/i.test(am[1]) ? 'MYR' : 'INR';
  const value = parseFloat(am[2].replace(/,/g, ''));
  if (!value) return null;
  const incoming = /\b(received|credited|credit(?:ed)? to|deposit(?:ed)?|refund(?:ed)?|incoming|transferred to you|salary)\b/i.test(raw)
    && !/\b(spent|charged|debited|purchase|paid|payment to|withdraw)/i.test(raw);
  const info = raw.match(/Info:\s*([^.]+)/i);
  // Merchant: text after "at"/"to"/"from"/"for" up to a delimiter.
  let merchant = '';
  const mm = raw.match(/\b(?:at|to|from|for|@)\s+([A-Za-z0-9*&'.\- ]{2,40}?)(?=\s+(?:on|using|with|via|ref|dated?|at\b)|[.,;]|\s*\(|$)/i);
  if (info) merchant = info[1].replace(/^UPI\//i, '').split('/')[0].trim();
  else if (mm) merchant = mm[1].replace(/\s+/g, ' ').trim();
  if (/^(your|card|account|a\/c)\b/i.test(merchant)) merchant = '';
  if (!merchant) {
    const bank = raw.match(/^([A-Za-z]+)\s*[:\-]/);
    merchant = bank ? bank[1] : 'Unknown';
  }
  return {
    currency,
    date: smsDate(raw, today),
    amount: incoming ? value : -value,
    merchant,
    category: incoming ? 'Income' : guessCategory(raw),
    raw,
  };
}

/** Split pasted text into messages (blank lines, or a new line starting a new bank prefix/"RM"). */
export function parseSmsBatch(text, today) {
  const chunks = text.split(/\n\s*\n|\n(?=[A-Za-z]{2,12}\s*:)/).map(s => s.replace(/\s*\n\s*/g, ' ').trim()).filter(Boolean);
  return chunks.map(c => parseSms(c, today)).filter(Boolean);
}

/**
 * Summarise a cycle: planned vs actual per category, bills due in the cycle, and money left.
 * plan: {income, categories:[{name, limit}]}; txs: [{date, amount, category}]; billOcc: [{due_date, bill:{amount}}]
 */
export function summarise(plan, txs, billOcc, cycle) {
  const inCycle = txs.filter(t => t.date >= cycle.start && t.date <= cycle.end);
  const spentBy = {};
  let income = 0, spent = 0;
  for (const t of inCycle) {
    if (t.amount > 0) { income += t.amount; continue; }
    spentBy[t.category || 'Other'] = (spentBy[t.category || 'Other'] || 0) - t.amount;
    spent -= t.amount;
  }
  const bills = billOcc.filter(o => o.due_date >= cycle.start && o.due_date <= cycle.end);
  const billsTotal = bills.reduce((s, o) => s + Number(o.bill.amount || 0), 0);
  const cats = (plan?.categories || []).map(c => ({ ...c, spent: spentBy[c.name] || 0 }));
  for (const [name, v] of Object.entries(spentBy)) {
    if (!cats.some(c => c.name === name)) cats.push({ name, limit: 0, spent: v });
  }
  const planned = cats.reduce((s, c) => s + Number(c.limit || 0), 0);
  const plannedIncome = Number(plan?.income || 0);
  return {
    cats, bills, billsTotal, planned, spent, income, plannedIncome,
    unplanned: plannedIncome - billsTotal - planned, // money not given a job yet
    left: plannedIncome - billsTotal - spent,          // what's left after bills and spending so far
  };
}

/**
 * Planned against actual for one or more months added together.
 * months: [{cats: [{name, limit, spent, moved}], planIncome, income, investTarget, invested}].
 * Items are matched by name whatever the capitals or spacing, and sorted most over budget first.
 */
export function budgetVsActual(months, isInsurance = () => false) {
  const by = new Map(), pair = () => ({ limit: 0, spent: 0 }), income = pair(), invest = pair(), expenses = pair();
  for (const m of months) {
    income.limit += m.planIncome || 0; income.spent += m.income || 0;
    invest.limit += m.investTarget || 0; invest.spent += m.invested || 0;
    for (const c of m.cats) {
      const k = c.name.trim().toLowerCase().replace(/\s+/g, ' ');
      const x = by.get(k) || { name: c.name, limit: 0, spent: 0, moved: false };
      x.limit += c.limit || 0; x.spent += c.spent || 0; x.moved ||= !!c.moved;
      by.set(k, x);
    }
  }
  const all = [...by.values()].filter(c => c.limit || c.spent).sort((a, b) => (b.spent - b.limit) - (a.spent - a.limit));
  const items = all.filter(c => !isInsurance(c.name)), insurance = all.filter(c => isInsurance(c.name));
  for (const c of items) { expenses.limit += c.limit; expenses.spent += c.spent; }
  return { items, insurance, expenses, income, invest };
}
