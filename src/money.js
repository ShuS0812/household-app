// Currencies: everything is stored in its own currency (MYR or INR) and converted for display.

const KEY = 'hh:fx';
let fx = load();

function load() {
  try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; }
}
function save() { try { localStorage.setItem(KEY, JSON.stringify(fx)); } catch {} }

/** MYR -> INR rate: your own rate if set, else the last fetched daily rate, else a fallback. */
export function rate() { return Number(fx.manual) || Number(fx.daily) || 21.5; }
export function rateInfo() { return { rate: rate(), manual: !!Number(fx.manual), date: fx.date || null }; }
export function setManualRate(v) { fx.manual = v ? Number(v) : null; save(); }

/** Fetch the daily ECB reference rate once a day (free, no key). Fails quietly offline. */
export async function refreshRate(today) {
  if (fx.date === today && fx.daily) return false;
  for (const url of ['https://api.frankfurter.dev/v1/latest?base=MYR&symbols=INR', 'https://api.frankfurter.app/latest?from=MYR&to=INR']) {
    try {
      const j = await (await fetch(url)).json();
      if (j?.rates?.INR) { fx.daily = j.rates.INR; fx.date = today; save(); return true; }
    } catch {}
  }
  return false;
}

export function convert(amount, from, to) {
  if (amount === null || amount === undefined || amount === '') return null;
  const n = Number(amount);
  if (from === to || !from) return n;
  if (from === 'MYR' && to === 'INR') return n * rate();
  if (from === 'INR' && to === 'MYR') return n / rate();
  return n;
}

// Amounts are hidden until you tap Show. Kept in memory only, so every fresh open starts hidden.
const DOTS = '••••';
let hidden = true;
export const amountsHidden = () => hidden;
export function setAmountsHidden(v) { hidden = !!v; }
/** For numbers formatted outside fmt (tables, chart labels): the text, or dots while hidden. */
export const mask = text => (hidden ? DOTS : text);
/** Bank SMS and email text can quote amounts: hide those too. */
export const maskText = s => (hidden ? String(s ?? '').replace(/(RM|MYR|INR|Rs\.?|₹)\s?\d[\d,]*(\.\d+)?|\b\d[\d,]*\.\d{2}\b/gi, DOTS) : String(s ?? ''));

/** Format an amount. While amounts are hidden this gives dots; pass real: true for files you export. */
export function fmt(amount, cur = 'MYR', { decimals, sign = false, real = false } = {}) {
  if (amount === null || amount === undefined || isNaN(Number(amount))) return '';
  if (hidden && !real) return `${cur === 'INR' ? '₹' : 'RM '}${DOTS}`;
  const n = Number(amount);
  const d = decimals ?? (Math.abs(n) >= 1000 ? 0 : 2);
  const s = new Intl.NumberFormat(cur === 'INR' ? 'en-IN' : 'en-MY', { minimumFractionDigits: d, maximumFractionDigits: d }).format(Math.abs(n));
  const sym = cur === 'INR' ? '₹' : 'RM ';
  return `${n < 0 ? '−' : sign && n > 0 ? '+' : ''}${sym}${s}`;
}

/** Display an amount in the chosen currency; returns {main, orig} where orig is the native amount if converted. */
export function show(amount, cur, display, opts) {
  const main = fmt(convert(amount, cur, display), display, opts);
  return { main, orig: cur && cur !== display ? fmt(amount, cur, opts) : '' };
}
