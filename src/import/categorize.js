// Classify imported transactions: payee name, category, and kind
// kind: 'spend' | 'income' | 'transfer' (between your own accounts or abroad to yourself) | 'invest'

const RULES = [
  // [category, kind, regex, nice payee name]
  ['Refunds', 'income', /FEE WAIVER|REVERSAL|REFUND|CASHBACK/i, null],
  ['Transfers', 'transfer', /INSTAREM|WISE PAYMENTS|REMITTANCE CR|TRF TO FD|ACCT CLOS TRAN/i, null],
  ['Transfers', 'transfer', /INF\/INFT\/.*\/SELF\b|CLOSURE PROCEEDS|\/SELF\s*$|RDA REMITTANCE|RDA VOSTRO|\bNIUM\b|TRANGLO|FD CLOS|OD CLOSURE|OD COMPLETE|TO FD\b|SWEEP/i, null],
  ['Credit card', 'transfer', /PYMT TO CCARD|CARD PAYMENT|CCARD/i, 'Credit card payment'],
  ['Investments', 'invest', /EBA\/EQ TRADE|REDEMPTION POOL|MOOMOO|PUBLIC GOLD|RAKUTEN TRADE|STASHAWAY|VERSA|ASNB|\bASB\b|EBA\/MFP|MUTUAL ?FUND|SBIMF|CAMS|\bPPF\b|INDIANESIGN|ZERODHA|GROWW|TICKERTAPE|PACIFIC TRUSTEES|\bBSE\b|ICCL|INDIAN CLEARING/i, null],
  ['Income', 'income', /DIV\d|INTDIV|FNLDIV|DIV20|SALARY|DELIVERY HERO|CREDIT INTEREST|INCENTIVE CR|DIVIDEND|INT\.PD|INTEREST/i, null],
  ['NACH auto-debits', 'spend', /INDIANESIGN|\bNACH\b|ACH\/TP ACH|\bECS\/(?!RTN)/i, null],
  ['Bank charges', 'spend', /ECSRTN|ECS RETURN|NACH RETURN|PINS (PENDING|CHARGES)|AMC PINS|PENAL CHARGES|^TRANSACTION CHARGE|^SERVICE CHARGE|^[SC]GST\d/i, null],
  ['Rent & home', 'spend', /TONG TAKE LEE|RENT|SDB PROPERTIES|MALAKOFF|COWAY|WONDERBOYS|CLEANING|ECO MART|INDAH WATER|AIR SELANGOR|TNB|TENAGA/i, null],
  ['Insurance', 'spend', /SBI LIFE|LIFE INSUR|AIA|ALLIANZ|PRUDENTIAL|POLICYBAZA|\bLIC\b|LIFE INSURANCE|GREAT EASTERN|ZURICH|ETIQA|TAKAFUL/i, null],
  ['Car & transport', 'spend', /HIRE PURCHASE|PETRONAS|SHELL|PETRON|CALTEX|BHP|PARKING|CARPARK|VALET|TOLL|TNG-EWALLET|TOUCH ?N ?GO|GRABPAY|GRAB(?!FOOD)|MRT|LRT|KTM|UBER|MGS FORD/i, null],
  ['Travel', 'spend', /MAKEMYTRIP|MAKE MY|AIRASIA|CTRIP|AGODA|BOOKING\.COM|IATA|MALAYSIA AIRLINES|INDIGO/i, null],
  ['Eating out', 'spend', /FOOD HALL|OISO|ROBERTO|FOODPANDA|GRABFOOD|ZOMATO|SWIGGY|MCDONALD|KFC|STARBUCKS|ZUS|TEALIVE|KRISPY|RESTORAN|RESTAURANT|CAFE|KOPI|BAKERY|SALAD|NAAN|IDLY|FLOUR FIRE|HAVANA|BAMBOO|DOUGHNUT|SOULED OUT|BEVERAGES/i, null],
  ['Groceries', 'spend', /LOTUS|TESCO|AEON|GIANT|MYDIN|JAYA GROCER|VILLAGE GROCER|SPEEDMART|MERCATO|COLD STORAGE|GROCER|FAMILYMART|7-ELEVEN|MODERN STORE|SAM'S/i, null],
  ['Health & baby', 'spend', /CRYOCORD|KIZTOPIA|PANTAI|HOSPITAL|CLINIC|KLINIK|PHARMACY|FARMASI|HEALTH LANE|WATSON|GUARDIAN|CARING|FETAL|GYNAE|CONFINEMENT|MEDNEFITS/i, null],
  ['Shopping', 'spend', /SHOPEE|LAZADA|AMAZON|UNIQLO|IKEA|MR ?DIY|ZALORA|BOOKXCESS|ELEBE|FNP/i, null],
  ['Subscriptions & phone', 'spend', /NETFLIX|SPOTIFY|APPLE\.COM|ICLOUD|YOUTUBE|DISNEY|VODAFONE|\bVI\b|VILPOS|AIRTEL|JIO|MAXIS|CELCOM|DIGI|UNIFI|\bTM\b|ASTRO|TIMES INTE|ECONOMICTIMES/i, null],
  ['Subscriptions & phone', 'spend', /TIMEDOTCOM|OPENAI|CHATGPT|ANTHROPIC|CLAUDE\.AI/i, null],
  ['Tax', 'spend', /LHDN/i, null],
  ['Transfers', 'transfer', /MMT\/IMPS/i, null],
  ['Cash', 'spend', /ATM WITHDRAWAL|FASTCASH|CASH WITHDRAWAL|WITHDRAWAL AT MEPS|\bNFS\/|\bVAT\/|\bMAT\/|OTHER ATMS|^ATW\//i, 'Cash withdrawal'],
];

const NICE = [
  [/PUBLIC BANK BERHAD/, 'Card payment (Public Bank)'], [/FASSPAY/, 'Online payment (Fasspay)'], [/IPAY88/, 'Online payment (iPay88)'],
  [/INF\/INFT\/.*\/SELF/i, 'Own transfer (ICICI)'], [/RDA REMITTANCE|RDA VOSTRO|\bNIUM\b|TRANGLO/i, 'Money from Malaysia'], [/:INT\.PD:/i, 'Interest'],
  [/:INT\.COLL:/i, 'Overdraft interest'], [/:WTAX\.PD:/i, 'Tax on interest'], [/^[SC]GST\d/i, 'Bank GST'], [/PINS (PENDING|CHARGES)|AMC PINS|PENAL CHARGES/i, 'Bank charges'],
  [/FD CLOS|CLOSURE PROCEEDS/i, 'FD closed'], [/BBPS\/VI POSTPAI/i, 'Vi mobile'], [/LIFEINSURA.*LIC|\bLIC\b/i, 'LIC'],
  [/TONG TAKE LEE|A-21-6RENT|RENT A216/i, 'Rent'], [/PUBLIC GOLD|DGAP2025/i, 'Public Gold'], [/\bTO PPF\b|\bPPF\b/i, 'PPF'],
  [/EBA\/MFP/i, 'Mutual fund SIPs (iDirect)'], [/SBI ?MUTUAL|SBIMF/i, 'SBI Mutual Fund'], [/INDIANESIGN/i, 'NACH auto-debit (eSign)'],
  [/NETFLIX/i, 'Netflix'], [/VILPOS|VODAFONE|\bUPI\/VI\//i, 'Vi mobile'], [/AIRTEL/i, 'Airtel'], [/POLICYBAZA/i, 'Policybazaar'],
  [/HIRE PURCHASE/i, 'Car hire purchase'], [/COWAY/i, 'Coway'], [/AIA VITALITY/i, 'AIA Vitality'], [/CMD\d/i, 'CIMB card auto-debit'],
  [/GRABEXPRESS/i, 'GrabExpress'], [/GRABPAY/i, 'GrabPay'], [/GRABFOOD/i, 'GrabFood'], [/GRAB\*|GRAB-EC|GRAB RIDES/i, 'Grab'],
  [/TNG-EWALLET|TOUCH ?N ?GO/i, "Touch 'n Go eWallet"], [/HEALTH LANE/i, 'Health Lane pharmacy'], [/SAM'?S GROCERIA/i, "Sam's Groceria"], [/APPLE\.COM/i, 'Apple'], [/OPENAI|CHATGPT/i, 'ChatGPT'], [/TIMEDOTCOM/i, 'Time internet'],
  [/LHDN/i, 'Income tax (LHDN)'], [/FETAL MEDICINE/i, 'Fetal medicine'], [/FEE WAIVER/i, 'Card fee waiver'],
  [/MALAKOFF/i, 'Malakoff Utilities'], [/ALLIANZ/i, 'Allianz Life'], [/MOOMOO/i, 'Moomoo'], [/INSTAREM/i, 'Instarem'],
];

const NOISE = /^(DUITNOW( TO (ACCOUNT|MOBILE\/ID))?|FUND TRANSFER|TRANSFER FR A\/C|PAYMENT FR A\/C|PAYMENT VIA MYDEBIT|MYDEBIT PURCHASE|SALE DEBIT|POS DEBIT|PRE-AUTH (DEBIT|REFUND)|JOMPAY|I-PAYMENT( CR)?|IBG CREDIT|TR IBG|DIRECT DEBIT|AUTOPAY CR|QR( PAYMENT)?|DUITNOW QR|CASAOFFUS|DEBIT TRXN|IDIRECT TRXN|NACH TRXN|UPI|MMT\/IMPS|NEFT|KUALA ?LUMPUR.*|KUALA L|KL|MYS?|PAYNET DIRECT DEBIT|BILLS PAYMENT|TRANSFER|=|\d.*)$/i;

/** Best human name for who was paid, from a bank description. */
export function payeeName(desc) {
  const up = desc.toUpperCase();
  for (const [re, n] of NICE) if (re.test(up)) return n;
  if (/FPXPAY\s+([A-Z0-9 &().'-]+)/.test(up)) return clean(up.match(/FPXPAY\s+([A-Z0-9 &().'-]+)/)[1]);
  if (/^UPI\//.test(up) || /\bUPI\//.test(up)) { const p = up.replace(/\s*\|\s*/g, ' ').split('UPI/')[1].split('/'); return clean(p[0]); }
  if (/ACH\/TP ACH/.test(up)) { const rest = up.replace(/ACH\/TP ACH\s*\|?\s*/g, '').trim(); if (rest && !/^ACH\b/.test(rest)) return clean(rest.split(/[/|]/)[0]); return 'NACH auto-debit'; }
  if (/ACH\/([^/]+)/.test(up)) return clean(up.match(/ACH\/([^/]+)/)[1]);
  const parts = desc.split(/\s*\|\s*|\s{2,}/).map(s => s.replace(/\*+$/, '').trim()).filter(Boolean);
  for (const p of parts.slice(1)) if (!NOISE.test(p) && /[A-Za-z]{3}/.test(p)) return clean(p);
  return clean(parts[0] || desc);
}

function clean(s) {
  s = s.split(/\s+/).filter(w => !/\d{3,}/.test(w)).join(' ');
  s = s.replace(/^WMS\/MUTUAL.*$/i, 'Mutual fund (WMS)').replace(/[\s\/-]*\d*[\s\/-]*$/, '');
  // Card merchant strings end in a channel code, city and country: "GRABPAY-EC PETALING JAYAMY", "SAM'S GROCERIA-NU SENT".
  s = s.replace(/-(EC|NU)\b.*$/i, '').replace(/\s+(PETALING ?J\w*|SHAH ALAM|SELANGOR|CYBERJAYA|PUTRAJAYA|SUBANG\w*|S SELANGOR|KUALA LUMP\w*|SINGAPORE|CORK|SAN FRANCIS\w*)\b.*$/i, '').replace(/\s+(MY|IE|SG|US|GB|IN)$/i, '');
  s = s.replace(/\s+(SDN\.? ?BHD\.?|BERHAD|BHD|SB|LTD|LIMITED|MALAYSIA|MAL|KUALA L.*|KL)\b.*$/i, '').replace(/[*()]/g, '').replace(/\s+/g, ' ').trim();
  return s.toLowerCase().replace(/\b[a-z]/g, c => c.toUpperCase()).slice(0, 40);
}

/**
 * ownNames: how your own names appear in transfers (e.g. ['SHUBHAM SARAN', 'SARAN SHUBHAM']).
 * familyNames: people whose transfers count as household transfers rather than spending.
 */
export function classify(t, { ownNames = [], familyNames = [] } = {}) {
  const d = t.description.toUpperCase();
  const flat = d.replace(/\s*\|\s*/g, '');
  const own = [...ownNames, ...familyNames].filter(Boolean).map(n => n.toUpperCase());
  if (own.some(n => d.includes(n) || flat.includes(n.replace(/\s+/g, '')))) return { ...t, payee: 'Own transfer', category: 'Transfers', kind: 'transfer' };
  for (const [category, kind, re, nice] of RULES) {
    if (re.test(d)) {
      const k = category === 'Income' && t.amount < 0 ? 'spend' : kind;
      return { ...t, payee: nice || payeeName(t.description), category: t.amount > 0 && k === 'spend' ? 'Refunds' : category, kind: t.amount > 0 && k === 'spend' ? 'income' : k };
    }
  }
  if (t.amount > 0) return { ...t, payee: payeeName(t.description), category: 'Income', kind: 'income' };
  return { ...t, payee: payeeName(t.description), category: 'Other', kind: 'spend' };
}

/** Stable id for de-duplicating the same transaction imported twice (CSV + PDF overlap). */
export function txKey(account, t) {
  if (t.uid) return `${account}|${t.uid}`; // card statements have no running balance
  return `${account}|${t.date}|${t.amount.toFixed(2)}|${(t.balance ?? '').toString()}`;
}

/**
 * Find repeating payments in classified transactions -> bill suggestions.
 * Groups by account + payee; needs 2+ different months with roughly monthly spacing.
 */
const NACH = /INDIANESIGN|\bNACH\b|ACH\/TP ACH|\bECS\/(?!RTN)/i;
const GATEWAY = /\b(card payment|online payment|public bank|fasspay|ipay88|billplz|razer|molpay|ghl|revenue monster|senangpay|stripe|paypal|adyen|duitnow qr|mydebit)\b/i;
const BILLED = /rent|insurance|utilit|subscript|bill|loan|phone|education|school|investment|nach/i;
export function detectBills(txs, today) {
  const groups = new Map();
  for (const t of txs) {
    if (t.amount >= 0 || t.kind === 'transfer' || t.kind === 'income' || t.category === 'Cash' || t.category === 'Bank charges') continue;
    const k = `${t.account_id || t.acct}|${t.payee}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(t);
  }
  const out = [];
  for (const list of groups.values()) {
    if (!list[0].payee) continue;
    const months = [...new Set(list.map(t => t.date.slice(0, 7)))].sort();
    // NACH / ACH mandates are recurring by definition (Shu: "anything which is NACH is recurring").
    const nach = list.some(t => NACH.test(t.description || '') || t.category === 'NACH auto-debits');
    // Payment gateways and card acquirers (e.g. "Payment via MyDebit · Public Bank Berhad") are many different shops, not one bill.
    if (!nach && GATEWAY.test(list[0].payee)) continue;
    if (!nach) {
    if (months.length < 2) continue;
    const amts = list.map(t => -t.amount);
    const stable = (Math.max(...amts) - Math.min(...amts)) / Math.max(...amts) < 0.15;
    if (months.length < 3 && !stable) continue;
    // Amounts that jump around are only bills for things that are billed (rent, insurance, utilities, loans, subscriptions).
    if (!stable && !BILLED.test(list[0].category || '')) continue;
    if (months.length < 3 && /Eating out|Groceries|Shopping|Car & transport/.test(list[0].category)) continue;
    if (list.length > months.length * 3) continue; // many per month = shopping, not a bill
    // consecutive months, mostly
    const idx = months.map(m => +m.slice(0, 4) * 12 + +m.slice(5, 7));
    const gaps = idx.slice(1).map((v, i) => v - idx[i]);
    if (gaps.filter(g => g === 1).length < Math.max(1, Math.floor(gaps.length / 2))) continue;
    }
    const perMonth = months.map(m => list.filter(t => t.date.startsWith(m)).reduce((s, t) => s - t.amount, 0));
    const sorted = [...perMonth].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    const days = list.map(t => +t.date.slice(8)).sort((a, b) => a - b);
    const day = days[Math.floor(days.length / 2)];
    const variable = (sorted.at(-1) - sorted[0]) / median > 0.1;
    const last = list.map(t => t.date).sort().at(-1);
    let [y, m] = [+last.slice(0, 4), +last.slice(5, 7)];
    let next;
    do { m++; if (m > 12) { m = 1; y++; } const dim = new Date(y, m, 0).getDate(); next = `${y}-${String(m).padStart(2, '0')}-${String(Math.min(day, dim)).padStart(2, '0')}`; } while (next < today);
    const t0 = list[0];
    out.push({ name: t0.payee, account_id: t0.account_id, currency: t0.currency, category: t0.category, amount: Math.round(median * 100) / 100,
      min: sorted[0], max: sorted.at(-1), variable, day, nextDue: next, months: months.length, kind: t0.kind, nach });
  }
  return out.sort((a, b) => (b.nach ? 1 : 0) - (a.nach ? 1 : 0) || b.months - a.months || b.amount - a.amount);
}

/** Card holds (saved as kind 'transfer' + category HOLD_CAT, so they never count): a pre-auth debit that gets refunded (same account, same amount, within 7 days) is not spending.
 * Returns the set of ids/indexes of both sides. A pre-auth with no refund is the real charge and stays. */
export const HOLD_CAT = 'Hold (not counted)';
const PREAUTH = /PRE-?\s?AUTH|PREAUTH/i;
export function holdPairs(list, idOf = (t, i) => t.id ?? i) {
  const out = new Set();
  const pre = list.map((t, i) => ({ t, i })).filter(({ t }) => PREAUTH.test(`${t.description || ''} ${t.payee || ''}`));
  const credits = pre.filter(x => x.t.amount > 0);
  for (const d of pre.filter(x => x.t.amount < 0)) {
    const m = credits.find(c => !out.has(idOf(c.t, c.i)) && (c.t.account_id || null) === (d.t.account_id || null) && Math.abs(c.t.amount + d.t.amount) < 0.005
      && Math.abs(new Date(c.t.date) - new Date(d.t.date)) <= 7 * 86400000);
    if (m) { out.add(idOf(d.t, d.i)); out.add(idOf(m.t, m.i)); }
  }
  return out;
}
