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
 * Turn Investment-tab rows into app investments.
 * Value: Current Value (rupees), else the INR amount invested, else the MYR amount.
 * Rows marked Withdrawn are left out. The "Mode" column is ignored.
 */
export function sheetToInvestments(rows = []) {
  const out = [], skipped = [], seen = {};
  for (const r of rows) {
    const name = String(r.type || r.platform || '').trim();
    if (!name) continue;
    if (r.withdrawn && !/^(n|no|-)$/i.test(String(r.withdrawn).trim())) { skipped.push(`${name} (withdrawn)`); continue; }
    const current = nOrNull(r.current), inr = nOrNull(r.inr), myr = nOrNull(r.myr);
    let value = null, currency = 'INR';
    if (current !== null) value = current;
    else if (inr !== null) value = inr;
    else if (myr !== null) { value = myr; currency = 'MYR'; }
    if (value === null) { skipped.push(`${name} (no amount)`); continue; }
    let key = `${norm(name)}|${norm(r.platform)}`;
    seen[key] = (seen[key] || 0) + 1;
    if (seen[key] > 1) key += `|${seen[key]}`;
    const base = currency === 'INR' ? inr : myr;
    const gain = base && current !== null && currency === 'INR' ? Math.round(((value - base) / base) * 100) : null;
    const invested = gain !== null && value !== base ? `${gain >= 0 ? '+' : ''}${gain}% on money put in` : '';
    out.push({
      sheet_key: key, name, type: String(r.kind || '').trim() || 'Other', currency, value: Math.round(value * 100) / 100,
      notes: [r.platform && norm(r.platform) !== norm(name) ? r.platform : '', invested].filter(Boolean).join(' · '),
    });
  }
  return { items: out, skipped };
}

/** Sync sheet items into the store: update changed values (keeping history), add new ones, drop ones gone from the sheet. */
export async function applySheet(store, data, items, today) {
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
      const r = await store.insert('investments', { ...it, owner: null, value_date: today, prev_value: null });
      await logValue(r.id, it.value); added++;
    } else if (Number(ex.value) !== it.value || ex.currency !== it.currency || ex.name !== it.name || ex.type !== it.type || (ex.notes || '') !== it.notes) {
      const valueChanged = Number(ex.value) !== it.value;
      await store.update('investments', ex.id, { ...it, ...(valueChanged ? { prev_value: ex.value, value_date: today } : {}) });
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
