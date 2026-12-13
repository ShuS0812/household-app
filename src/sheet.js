// Read investments (and bill reminders found in Gmail) from the Apps Script in Shu's Google Sheet.
// The script is in google/sheet-link.gs. It returns { investments: [...rows], suggestions: [...] }.

export async function fetchSheet(url, token, { mail = true } = {}) {
  if (!url || !token) throw new Error('Link your Google Sheet in Settings first.');
  const u = `${url}${url.includes('?') ? '&' : '?'}token=${encodeURIComponent(token)}${mail ? '' : '&mail=0'}`;
  let res;
  try { res = await fetch(u, { redirect: 'follow' }); } catch { throw new Error("Couldn't reach your Google Sheet. Check the link in Settings."); }
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { throw new Error('The sheet link answered with a web page, not data. Make sure the script is deployed as a Web app with access "Anyone".'); }
  if (data.error) throw new Error(`Sheet: ${data.error}`);
  return data;
}

const norm = s => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
const nOrNull = v => (v === null || v === undefined || v === '' || Number.isNaN(Number(v)) ? null : Number(v));

/**
 * Turn Investment-tab rows into app investments, one per Type + Platform (rows sharing both are added together,
 * e.g. 13 fixed deposits become one "Fixed Deposit · Fixed").
 * Value: Current Value (rupees), else the INR amount put in, else the MYR amount. Invested: the INR column.
 * Reading stops at the sheet's "Total" row (or the first gap in rows); rows marked Withdrawn are left out.
 */
// Indian platforms and products: always India, even when the sheet also shows an MYR amount.
const INDIA_RX = /\b(icici|groww|nro|npnro|nre|ppf|provident|ankush|dher|dh equity|dhfl|fundsindia|smallcase|zerodha|hdfc|sbi|lic|india)\b/i;
/** Where the money is from: India or Malaysia. Indian platforms -> India; else an MYR amount -> Malaysia; else India. */
export function countryOf({ type = '', platform = '', myr = null } = {}) {
  const t = `${type} ${platform}`;
  if (INDIA_RX.test(t)) return 'India';
  if (/\bmalaysia\b/i.test(t) || (myr !== null && myr !== undefined && Number(myr) > 0)) return 'Malaysia';
  return 'India';
}

export function sheetToInvestments(rows = []) {
  const groups = new Map(), skipped = [];
  let lastRow = null;
  for (const r of rows) {
    if (/^total$/i.test(String(r.mode || '').trim())) break;
    if (lastRow !== null && r.row && r.row !== lastRow + 1) break; // the Total row and notes below it
    lastRow = r.row ?? lastRow;
    const type = String(r.type || '').trim(), platform = String(r.platform || '').trim();
    const name = type || platform;
    if (!name) continue;
    if (r.withdrawn && !/^(n|no|-)$/i.test(String(r.withdrawn).trim())) { skipped.push(`${name} (withdrawn)`); continue; }
    const current = nOrNull(r.current), inr = nOrNull(r.inr), myr = nOrNull(r.myr);
    let value = null, currency = 'INR';
    if (current !== null) value = current;
    else if (inr !== null) value = inr;
    else if (myr !== null) { value = myr; currency = 'MYR'; }
    if (value === null) { skipped.push(`${name} (no amount)`); continue; }
    // Whose it is: the Mode column, or a name at the end of the platform ("SIP - Ankush - Tripti").
    const owner = String(r.mode || '').trim() || ((platform.match(/\s-\s.+\s-\s*([A-Z][a-z]+)\s*$/) || [])[1]) || null;
    const country = countryOf({ type, platform, myr });
    const key = `${norm(type)}|${norm(platform)}|${currency}|${norm(owner)}`;
    const g = groups.get(key) || { sheet_key: key, name, type: name, platform, currency, owner, country, value: 0, invested: 0, count: 0, investedKnown: true };
    if (country === 'Malaysia') g.country = 'Malaysia'; // a group with any Malaysian-funded row counts as Malaysia
    g.value += value; g.count++;
    const put = currency === 'INR' ? inr : myr;
    if (put !== null) g.invested += put; // a row without an amount put in counts as 0
    groups.set(key, g);
  }
  const items = [...groups.values()].map(g => ({
    sheet_key: g.sheet_key, name: g.name, type: g.type, currency: g.currency, owner: g.owner, country: g.country,
    value: Math.round(g.value * 100) / 100, invested: Math.round(g.invested * 100) / 100,
    notes: [g.platform && norm(g.platform) !== norm(g.name) ? g.platform.trim() : '', g.count > 1 ? `${g.count} holdings` : ''].filter(Boolean).join(' · '),
  }));
  return { items, skipped };
}

/** Sync sheet items into the store: update changed values (keeping history), add new ones, drop ones gone from the sheet. */
export async function applySheet(store, data, items, today) {
  // Before the investments.invested / country columns exist, save without them.
  const missing = new Set();
  const strip = o => { const r = { ...o }; for (const c of missing) delete r[c]; return r; };
  const tryWrite = async fn => {
    for (;;) {
      try { return await fn(); } catch (e) {
        const c = ['invested', 'country'].find(c => !missing.has(c) && new RegExp(c, 'i').test(e.message || ''));
        if (!c) throw e; missing.add(c);
      }
    }
  };
  const existing = data.investments.filter(i => i.sheet_key);
  let added = 0, changed = 0, removed = 0;
  const logValue = async (id, value) => {
    const v = data.investment_values.find(x => x.investment_id === id && x.date === today);
    if (v) await store.update('investment_values', v.id, { value });
    else await store.insert('investment_values', { investment_id: id, date: today, value });
  };
  for (const it of items) {
    const ex = existing.find(i => i.sheet_key === it.sheet_key);
    if (!ex) {
      const r = await tryWrite(() => store.insert('investments', strip({ ...it, value_date: today, prev_value: null })));
      await logValue(r.id, it.value); added++;
    } else if (Number(ex.value) !== it.value || ex.currency !== it.currency || ex.name !== it.name || ex.type !== it.type || (ex.owner ?? null) !== (it.owner ?? null) || (ex.notes || '') !== it.notes || (ex.invested ?? null) !== it.invested || (!missing.has('country') && 'country' in ex && (ex.country ?? null) !== it.country)) {
      const valueChanged = Number(ex.value) !== it.value;
      await tryWrite(() => store.update('investments', ex.id, strip({ ...it, ...(valueChanged ? { prev_value: ex.value, value_date: today } : {}) })));
      if (valueChanged) { await logValue(ex.id, it.value); changed++; }
    }
  }
  for (const ex of existing) if (!items.some(it => it.sheet_key === ex.sheet_key)) { await store.remove('investments', ex.id); removed++; }
  return { added, changed, removed };
}

/** Suggestions from Gmail -> rows for the suggestions table. Existing keys are kept as they are (status stays). */
export function suggestionRows(list = []) {
  return list.filter(s => s && s.key && s.name && s.due_date).map(s => ({
    key: s.key, kind: 'bill', name: String(s.name).slice(0, 80), amount: nOrNull(s.amount), currency: s.currency === 'INR' ? 'INR' : 'MYR',
    due_date: s.due_date, frequency: s.frequency || 'monthly', category: s.category || null,
    source: s.source || null, subject: s.subject || null, link: s.link || null, status: 'new',
  }));
}

/** An existing bill that looks like the same payment: same currency and amount within 1%, or a shared name word. */
export function matchingBill(s, bills) {
  const words = norm(s.name).replace(/…\d+/, '').split(' ').filter(w => w.length > 2);
  return bills.find(b => (s.amount && b.amount && b.currency === s.currency && Math.abs(b.amount - s.amount) <= Math.max(1, s.amount * 0.001)) ||
    words.some(w => norm(b.name).split(/[^a-z0-9]+/).includes(w))) || null;
}

/** The person whose investments make up the main total: whoever owns the most rows (the others are shown separately). */
export function mainOwner(investments) {
  const n = {};
  for (const i of investments) n[i.owner ?? ''] = (n[i.owner ?? ''] || 0) + 1;
  return Object.entries(n).sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
}
