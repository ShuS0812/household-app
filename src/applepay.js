// Apple Pay purchases sent by the iPhone Shortcuts automation, and matching them with the same
// purchase when it arrives again on a statement or screenshot. Pure functions, unit-tested.

export const AP = 'apple_pay';
const dayDiff = (a, b) => Math.round((Date.parse(a) - Date.parse(b)) / 86400000);
const amt = v => Number(v).toFixed(2);

/** "RM12.34", "MYR 1,234.50", "₹1,234", "12.34" -> {amount, currency}. Null when there is no amount, or it's in a currency the app doesn't hold. */
export function parseAmount(s) {
  const raw = String(s ?? '').replace(/[\u00a0\u202f]/g, ' ').trim();
  const m = raw.match(/^(RM|MYR|INR|Rs\.?|₹)?\s*(\d[\d,]*(?:\.\d{1,2})?)\s*(RM|MYR|INR|₹)?$/i);
  if (!m) return null;
  const amount = parseFloat(m[2].replace(/,/g, ''));
  if (!amount) return null;
  return { amount, currency: /INR|Rs|₹/i.test(m[1] || m[3] || '') ? 'INR' : 'MYR' };
}

/** An inbox row written by the log_apple_pay database function -> {amount, merchant, card}, or null if it is a bank SMS. */
export function readApplePay(text) {
  if (!String(text).startsWith('{')) return null;
  try { const o = JSON.parse(text); return o?.via === AP ? o : null; } catch { return null; }
}

/**
 * Pair each incoming row with an Apple Pay purchase already in the app: same amount and currency, not a different
 * bank, dated from a day before the tap to 5 days after it (banks post card payments late). Closest date wins,
 * and each purchase is used once. Returns Map(index in rows -> purchase).
 */
export function matchApplePay(rows, txs, bankOf) {
  const taps = txs.filter(t => t.source === AP);
  const pairs = [];
  rows.forEach((r, i) => {
    for (const t of taps) {
      if (amt(t.amount) !== amt(r.amount) || t.currency !== r.currency) continue;
      if (t.account_id && r.account_id && bankOf(t.account_id) !== bankOf(r.account_id)) continue;
      const d = dayDiff(r.date, t.date);
      if (d >= -1 && d <= 5) pairs.push({ i, t, d: Math.abs(d) });
    }
  });
  pairs.sort((a, b) => a.d - b.d || a.i - b.i);
  const out = new Map(), used = new Set();
  for (const { i, t } of pairs) if (!out.has(i) && !used.has(t.id)) { out.set(i, t); used.add(t.id); }
  return out;
}

/** The statement row is the one kept. It takes over who paid, and the name and category seen on the purchase. */
export function absorb(row, tap) {
  const out = { ...row, by_name: tap.by_name || null };
  if (row.kind !== 'spend') return out; // e.g. a card hold that was refunded: must stay uncounted
  if (tap.payee) out.payee = tap.payee;
  if (tap.category && tap.category !== 'Other') Object.assign(out, { category: tap.category, kind: tap.kind });
  return out;
}
