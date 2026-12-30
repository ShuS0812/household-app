// Pure helpers for the To-dos tab (goals and the daily summary). No DOM, so they can be tested.
const num = v => (v === '' || v === null || v === undefined || Number.isNaN(Number(v)) ? null : Number(v));

/** How far a goal is from its starting point to its target, 0 to 100. Works for goals that go down (weight). */
export function goalPct({ start, now, target }) {
  if (start == null || now == null || target == null) return 0;
  const span = target - start;
  if (!span) return now === target ? 100 : 0;
  return Math.max(0, Math.min(100, ((now - start) / span) * 100));
}

/** Check what was typed for a goal. Returns { goal } or { error }. */
export function readGoal(v) {
  const g = { start: num(v.start), now: num(v.now), target: num(v.target) };
  if (g.target === null) return { error: 'Add a target number.' };
  g.start ??= g.now;
  g.now ??= g.start;
  if (g.start !== null && g.start === g.target) return { error: 'The starting point and target need to be different.' };
  return { goal: g };
}

/**
 * How one thing went on one day.
 * limit: true means "stay under" (spending, screen time), otherwise "reach" (steps).
 * known: false means no number has arrived, which is not the same as zero.
 * Returns 'good' | 'over' | 'todo' (still possible today) | 'missed' | 'unknown'.
 */
export function dayStatus({ value, target, limit = false, known = true, isToday = false }) {
  if (limit) return !known ? 'unknown' : value <= target ? 'good' : 'over';
  if (value >= target) return 'good';
  return isToday ? 'todo' : 'missed';
}

/** Minutes as people say them: 45 min, 2h, 2h 15m. */
export function hm(min) {
  const m = Math.round(min), h = Math.floor(m / 60);
  return !h ? `${m} min` : m % 60 ? `${h}h ${m % 60}m` : `${h}h`;
}

// Regular commitments, not day-to-day spending.
const FIXED = /rent|insurance|takaful|subscription|\bemi\b|loan|mortgage|nach|bank charges|credit card|transfer|invest|hire purchase/i;
const low = s => String(s || '').trim().toLowerCase();
/** Is this payment day-to-day spending (not a bill, rent, insurance or subscription)? */
export const isDaily = (t, billNames) => t.kind === 'spend' && t.amount < 0 && !FIXED.test(t.category || '') && !billNames.has(low(t.payee)) && !billNames.has(low(t.category));
/**
 * A starting daily limit from the budget: day-to-day items, less the bills paid out of them, spread over the month.
 * items: [{name, limit}], bills: [{name, category, monthly}] in one currency.
 */
export function dailyLimit(items, bills, days) {
  const names = new Set(bills.map(b => low(b.name)));
  const daily = items.filter(i => !FIXED.test(i.name) && !names.has(low(i.name)));
  const kept = new Set(daily.map(i => low(i.name)));
  const total = daily.reduce((s, i) => s + (i.limit || 0), 0) - bills.filter(b => kept.has(low(b.category))).reduce((s, b) => s + (b.monthly || 0), 0);
  return total > 0 && days > 0 ? total / days : 0;
}
/** How far under (+) or over (−) a daily limit you are after so many days, in whole units. */
export const dayPace = (limit, days, spent) => Math.round(limit * days - spent) || 0;

/**
 * Is day-to-day spending keeping to its budget? Compared only up to the last day with payments in, because statements arrive late.
 * Up to a tenth of the budget ahead is 'near', so one big shop early in the month isn't a warning.
 * Returns { status: 'none' | 'ok' | 'near' | 'fast' | 'over', used, gone } with used and gone as shares of the budget and the month.
 */
export function spendPace({ spent, budget, daysIn, days }) {
  if (!(budget > 0) || !(daysIn > 0) || !(days > 0)) return { status: 'none', used: 0, gone: 0 };
  const used = spent / budget, gone = Math.min(1, daysIn / days);
  return { status: used > 1 ? 'over' : used > gone + 0.1 ? 'fast' : used > gone ? 'near' : 'ok', used, gone };
}
