// Read a screenshot on the phone (tesseract.js, nothing is uploaded) and pull out amounts.
// itemsFromText is pure so it can be unit-tested in Node.

export async function ocrImage(file, onProgress = () => {}) {
  const { createWorker } = await import('tesseract.js');
  const base = new URL('ocr/', document.baseURI).href;
  const worker = await createWorker('eng', 1, {
    workerPath: base + 'worker.min.js', corePath: base, langPath: base, gzip: true, workerBlobURL: false,
    logger: m => { if (m.status === 'recognizing text') onProgress(m.progress || 0); },
  });
  try {
    const { data } = await worker.recognize(file);
    return data.text || '';
  } finally {
    await worker.terminate();
  }
}

const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
const pad = n => String(n).padStart(2, '0');
const iso = (y, m, d) => `${y}-${pad(m + 1)}-${pad(d)}`;
const shift = (todayIso, days) => { const d = new Date(todayIso + 'T00:00:00'); d.setDate(d.getDate() + days); return iso(d.getFullYear(), d.getMonth(), d.getDate()); };

/** Find a date in a line. Returns ISO or null. */
export function dateIn(line, today) {
  const y0 = Number(today.slice(0, 4));
  const fixYear = y => (!y ? y0 : y < 100 ? 2000 + y : y);
  let m;
  if (/\btoday\b/i.test(line)) return today;
  if (/\byesterday\b/i.test(line)) return shift(today, -1);
  if ((m = line.match(/\b(\d{1,2})[\s-]+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?,?(?:[\s-]+(\d{2,4}))?\b/i))) {
    const d = iso(fixYear(Number(m[3]) || 0), MONTHS[m[2].toLowerCase()], Number(m[1]));
    return !m[3] && d > today ? iso(y0 - 1, MONTHS[m[2].toLowerCase()], Number(m[1])) : d;
  }
  if ((m = line.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:,?\s+(\d{4}))?\b/i))) {
    return iso(fixYear(Number(m[3]) || 0), MONTHS[m[1].toLowerCase()], Number(m[2]));
  }
  if ((m = line.match(/\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})\b/))) {
    const d = Number(m[1]), mo = Number(m[2]) - 1;
    if (mo >= 0 && mo < 12 && d >= 1 && d <= 31) return iso(fixYear(Number(m[3])), mo, d);
  }
  return null;
}

const AMT = /([+-])?\s*(RM|MYR|INR|Rs\.?|₹)\s*([+-])?\s*(\d{1,3}(?:,\d{2,3})*(?:\.\d{2})|\d+(?:\.\d{2})?)/i;
const BARE = /([+-])?\s*(\d{1,3}(?:,\d{3})*\.\d{2})\b/;
const SKIP = /balance|available|limit|points|cashback earned|rewards|reference|ref no|account no/i;
const INCOME = /received|refund|credited|cash ?in|top ?up|reload|salary|transfer from|\bfrom\b/i;
const NOISE = /^(?:[\W\d\s]|am|pm|successful|completed|success|pending|details|transactions?|history|view all)+$/i;

function cleanName(s) {
  return s.replace(AMT, '').replace(BARE, '')
    .replace(/\b\d{1,2}[\s-]+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?,?([\s-]+\d{2,4})?/ig, '')
    .replace(/\b\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}\b/g, '').replace(/\b\d{1,2}:\d{2}\s*(am|pm)?\b/ig, '')
    .replace(/\b(today|yesterday)\b/ig, '').replace(/[|•·>›]/g, ' ').replace(/\s{2,}/g, ' ').trim();
}

/**
 * Turn OCR text into items: {date, line, amount (negative = out), merchant, currency}.
 * Receipts (a TOTAL line) give one item; app transaction lists give one per amount.
 */
export function itemsFromText(text, today) {
  const lines = String(text).split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const curOf = s => (/INR|Rs\.?|₹/i.test(s) ? 'INR' : 'MYR');
  const docCur = /INR|Rs\.?\s*\d|₹/i.test(text) && !/\bRM\s*\d|MYR/i.test(text) ? 'INR' : 'MYR';

  // Receipt: take the grand total.
  const totalLine = [...lines].reverse().find(l => /\b(grand\s+)?total\b/i.test(l) && !/sub\s*-?total|total\s+(items|qty|savings|discount)/i.test(l) && (AMT.test(l) || BARE.test(l)));
  if (totalLine) {
    const m = totalLine.match(AMT) || totalLine.match(BARE);
    const amount = Number((m[4] || m[2]).replace(/,/g, ''));
    const date = lines.map(l => dateIn(l, today)).find(Boolean) || today;
    const merchant = lines.map(cleanName).find(l => l.length >= 3 && /[a-z]{3}/i.test(l) && !NOISE.test(l)) || 'Receipt';
    return [{ date, line: `${merchant} ${totalLine}`, amount: -amount, merchant, currency: curOf(totalLine) === 'INR' ? 'INR' : docCur }];
  }

  // Transaction list: one item per line with a currency amount (bare amounts if none have a currency).
  const withCur = lines.some(l => AMT.test(l) && !SKIP.test(l));
  // Lists that print "- RM 12.00" for money out (Maybank, CIMB web) show money in with no sign.
  const signOf = l => { const m = withCur ? l.match(AMT) : l.match(BARE); return m ? (withCur ? m[1] || m[3] : m[1]) || '' : null; };
  const signs = lines.filter(l => !SKIP.test(l)).map(signOf).filter(x => x !== null);
  const minusMeansOut = signs.includes('-') && signs.includes('') && !signs.includes('+');
  // OCR sometimes drops the decimal point ("23.74" read as "2374"); if the other amounts have cents, put it back.
  const cents = lines.filter(l => (withCur ? AMT : BARE).test(l)).map(l => (l.match(withCur ? AMT : BARE)[withCur ? 4 : 2]).includes('.'));
  const mostHaveCents = cents.length >= 3 && cents.filter(Boolean).length / cents.length >= 0.8;
  const items = [];
  let date = null, lastText = '';
  for (const l of lines) {
    const d = dateIn(l, today);
    if (d) date = d;
    const m = withCur ? l.match(AMT) : l.match(BARE);
    if (m && /PRE-?\s?AUTH/i.test(l)) continue; // card hold and its reversal: not a payment
    if (!m || SKIP.test(l)) { const n = cleanName(l); if (n.length >= 3 && /[a-z]{3}/i.test(n) && !NOISE.test(n)) lastText = n; continue; }
    let raw = (withCur ? m[4] : m[2]).replace(/,/g, '');
    if (mostHaveCents && !raw.includes('.') && raw.length >= 3) raw = `${raw.slice(0, -2)}.${raw.slice(-2)}`;
    const amount = Number(raw);
    if (!amount) continue;
    const sign = (withCur ? m[1] || m[3] : m[1]) || '';
    const name = cleanName(l);
    const merchant = name.length >= 3 && /[a-z]{2}/i.test(name) ? name : lastText || 'Unknown';
    const incoming = sign === '+' || (sign !== '-' && (minusMeansOut || INCOME.test(`${merchant} ${l}`)));
    items.push({ date: date || today, line: `${merchant} ${l}`, amount: incoming ? amount : -amount, merchant, currency: withCur ? curOf(m[2]) : docCur });
    lastText = '';
  }
  return items;
}
