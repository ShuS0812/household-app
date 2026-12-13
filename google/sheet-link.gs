/**
 * Household app link for your Google Sheet and Gmail.
 *
 * Paste this into the sheet: Extensions > Apps Script, replace everything, Save.
 * Then Deploy > New deployment > Web app: Execute as "Me", Who has access "Anyone".
 * Copy the Web app URL and the TOKEN below into the app (Settings > Google Sheet).
 *
 * It runs under your own Google account. Nothing is published: the app can only read
 * what this script returns, and only with the token.
 */

// Make this long and random. Anyone with the URL and this token can read the results.
const TOKEN = 'CHANGE-ME-to-something-long-and-random';

const INVEST_TAB = 'Investment';
const MAIL_DAYS = 60;

function doGet(e) {
  const p = (e && e.parameter) || {};
  if (!TOKEN || TOKEN.indexOf('CHANGE-ME') === 0 || p.token !== TOKEN) return json_({ error: 'Wrong or missing token' });
  const out = { at: new Date().toISOString() };
  try { out.investments = readInvestments_(); } catch (err) { out.investmentsError = String(err); }
  if (p.mail !== '0') { try { out.suggestions = scanGmail_(); } catch (err) { out.mailError = String(err); } }
  return json_(out);
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

// ---------- Investment tab ----------
// Columns by header name, so moving columns around is fine.
function readInvestments_() {
  const sh = SpreadsheetApp.getActive().getSheetByName(INVEST_TAB);
  if (!sh) throw new Error('No tab named ' + INVEST_TAB);
  const values = sh.getDataRange().getValues();
  const head = values[0].map(function (h) { return String(h).trim().toLowerCase(); });
  const col = function (name) { return head.indexOf(name); };
  const c = {
    mode: col('mode'), date: col('date'), type: col('type'), platform: col('platform'), kind: col('type of investment'),
    inr: col('inr'), myr: col('myr'), usd: col('usd'), eur: col('eur'), gbp: col('gbp'),
    current: col('current value'), updated: col('last update'), withdrawn: col('withdrawn'), pct: col('%increment'),
  };
  const get = function (r, k) { return c[k] >= 0 ? r[c[k]] : ''; };
  const rows = [];
  for (let i = 1; i < values.length; i++) {
    const r = values[i];
    const mode = String(get(r, 'mode')).trim();
    if (/^total$/i.test(mode)) break; // everything below the Total row is notes
    const type = String(get(r, 'type')).trim(), platform = String(get(r, 'platform')).trim();
    if (!type && !platform) continue;
    rows.push({
      row: i + 1, mode: mode, type: type, platform: platform, kind: String(get(r, 'kind')).trim(),
      inr: num_(get(r, 'inr')), myr: num_(get(r, 'myr')), usd: num_(get(r, 'usd')), eur: num_(get(r, 'eur')), gbp: num_(get(r, 'gbp')),
      current: num_(get(r, 'current')), withdrawn: String(get(r, 'withdrawn')).trim(),
      date: iso_(get(r, 'date')), updated: get(r, 'updated') instanceof Date ? iso_(get(r, 'updated')) : String(get(r, 'updated')).trim(),
    });
  }
  return rows;
}

function num_(v) {
  if (typeof v === 'number') return v;
  const s = String(v || '').replace(/[^\d.\-]/g, '');
  return s && !isNaN(Number(s)) ? Number(s) : null;
}
function iso_(v) {
  if (!(v instanceof Date)) return null;
  return Utilities.formatDate(v, Session.getScriptTimeZone(), 'yyyy-MM-dd');
}

// ---------- Gmail: bills and insurance premiums due ----------
const MAIL_QUERY = 'newer_than:' + MAIL_DAYS + 'd subject:(premium OR renewal OR bill OR "payment due" OR reminder OR "due") ' +
  '-subject:(save OR offer OR discount OR hurry OR "lock in" OR win OR sale OR cashback OR otp)';
const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };

function scanGmail_() {
  const threads = GmailApp.search(MAIL_QUERY, 0, 100);
  const best = {};
  threads.forEach(function (t) {
    t.getMessages().forEach(function (m) {
      const s = parseMail_(m);
      if (!s) return;
      const k = s.name.toLowerCase() + '|' + (s.ref || s.due_date);
      const old = best[k];
      if (!old) { best[k] = s; return; }
      const newer = old.mailDate < s.mailDate ? s : old, other = newer === s ? old : s;
      if (newer.amount == null && other.amount != null) { newer.amount = other.amount; newer.currency = other.currency; }
      best[k] = newer;
    });
  });
  return Object.keys(best).map(function (k) { return best[k]; });
}

function parseMail_(m) {
  const subject = m.getSubject() || '';
  const body = (m.getPlainBody() || '').replace(/\s+/g, ' ').slice(0, 6000);
  const text = subject + ' . ' + body;
  // Payment receipts and "thank you" mails are not reminders.
  if (/receipt|received (your )?(payment|premium)|payment success|thank you for (your )?payment/i.test(subject)) return null;
  const due = dueDate_(text);
  if (!due) return null;
  const amt = amount_(text);
  const from = m.getFrom();
  const name = providerName_(from, text);
  const ref = (text.match(/(?:policy|account|contract)\s*(?:no\.?|number|#)?\s*[:\-]?\s*([A-Z]*X*\d[\dX\-]{3,})/i) || [])[1] || '';
  const insurance = /insurance|policy|premium|takaful|assurance/i.test(text);
  const monthly = /\bmonthly|every month/i.test(text);
  const half = /half[\- ]?yearly|semi[\- ]?annual/i.test(text);
  const quarterly = /quarterly/i.test(text);
  const yearly = /annual|yearly|renewal/i.test(text);
  const indian = /\.in>?$|\.co\.in|\.in\b/i.test(from);
  const label = name + (ref ? ' …' + ref.replace(/\D/g, '').slice(-4) : '');
  return {
    key: 'gmail|' + label.toLowerCase() + '|' + due,
    name: label,
    ref: ref.replace(/\D/g, '').slice(-4),
    amount: amt ? amt.value : null, currency: amt ? amt.currency : (indian || /₹|Rs\.?|INR/.test(text) ? 'INR' : 'MYR'),
    due_date: due, frequency: half ? 'half-yearly' : quarterly ? 'quarterly' : monthly ? 'monthly' : (yearly || insurance) ? 'yearly' : 'monthly',
    category: insurance ? 'Insurance' : null,
    subject: subject.slice(0, 200), source: from.replace(/<.*>/, '').replace(/"/g, '').trim(),
    link: 'https://mail.google.com/mail/u/0/#all/' + m.getThread().getId(),
    mailDate: m.getDate().toISOString(),
  };
}

function amount_(text) {
  const re = /(₹|Rs\.?|INR|RM|MYR)\s?([\d,]+(?:\.\d{1,2})?)/gi;
  let m, found = null;
  while ((m = re.exec(text))) {
    const v = Number(m[2].replace(/,/g, ''));
    if (!v || v < 5) continue;
    const near = text.slice(Math.max(0, m.index - 80), m.index + 40);
    const cur = /RM|MYR/i.test(m[1]) ? 'MYR' : 'INR';
    // Prefer the amount mentioned next to "premium", "due" or "amount".
    if (/premium|due|amount|payable|total/i.test(near)) return { value: v, currency: cur };
    if (!found && !/cover|sum insured|bonus|claim|lakh|crore/i.test(near)) found = { value: v, currency: cur };
  }
  return found;
}

function dueDate_(text) {
  const re = /(?:due|renewal|expir\w*|pay(?:ment)? by|on or before)[^.]{0,40}?(\d{1,2})[\-\/ ]([A-Za-z]{3,9}|\d{1,2})[\-\/ ,]+(\d{2,4})/gi;
  let m;
  while ((m = re.exec(text))) {
    const d = Number(m[1]);
    const mo = isNaN(Number(m[2])) ? MONTHS[m[2].slice(0, 3).toLowerCase()] : Number(m[2]);
    let y = Number(m[3]); if (y < 100) y += 2000;
    if (!mo || d < 1 || d > 31 || y < 2020 || y > 2100) continue;
    return y + '-' + ('0' + mo).slice(-2) + '-' + ('0' + d).slice(-2);
  }
  return null;
}

function providerName_(from, text) {
  const known = [
    [/licindia/i, 'LIC'], [/tataaia/i, 'Tata AIA Life'], [/sbilife/i, 'SBI Life'], [/nivabupa/i, 'Niva Bupa'],
    [/allianz/i, 'Allianz'], [/prudential/i, 'Prudential'], [/etiqa/i, 'Etiqa'], [/aia\.com|aia\.my/i, 'AIA'],
    [/greateastern/i, 'Great Eastern'], [/careinsurance|carehealth/i, 'Care Health'], [/hdfclife/i, 'HDFC Life'],
    [/celcomdigi|digi\.com|celcom/i, 'CelcomDigi'], [/time\.com\.my|timedotcom/i, 'Time internet'],
    [/tnb|tenaga/i, 'TNB'], [/maxis/i, 'Maxis'], [/unifi|tm\.com\.my/i, 'Unifi'], [/policybazaar/i, 'Policybazaar'],
  ];
  for (let i = 0; i < known.length; i++) if (known[i][0].test(from)) {
    if (known[i][1] === 'Policybazaar') { // name the insurer instead of the broker when the mail says it
      const ins = text.match(/(Tata AIA|Niva Bupa|Care Health|HDFC Life|ICICI Pru\w*|Max Life|Star Health)/i);
      if (ins) return ins[1];
    }
    return known[i][1];
  }
  const disp = from.replace(/<.*>/, '').replace(/"/g, '').trim();
  return disp || from;
}

// Run this once from the editor (select it, press Run) to grant access and see what it finds.
function testRun() {
  Logger.log(JSON.stringify({ investments: readInvestments_().slice(0, 5), suggestions: scanGmail_() }, null, 2));
}
