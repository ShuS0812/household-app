// Pure logic: dates, bill schedules, reminder states, recurring tasks.
// No DOM, no storage, so it can be unit tested with `node --test`.

export const REMIND_DAYS = 3;

export function todayISO(now = new Date()) {
  return toISO(now);
}

export function toISO(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function parseISO(s) {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function daysBetween(fromISO, toISOStr) {
  return Math.round((parseISO(toISOStr) - parseISO(fromISO)) / 86400000);
}

export function addDays(iso, n) {
  const d = parseISO(iso);
  d.setDate(d.getDate() + n);
  return toISO(d);
}

function daysInMonth(y, m) {
  return new Date(y, m + 1, 0).getDate();
}

// Date in month (y, m) on `day`, clamped to the month's length (31st -> 28/29/30).
function clampedDate(y, m, day) {
  return new Date(y, m, Math.min(day, daysInMonth(y, m)));
}

export function addMonths(iso, n, day) {
  const d = parseISO(iso);
  const target = new Date(d.getFullYear(), d.getMonth() + n, 1);
  return toISO(clampedDate(target.getFullYear(), target.getMonth(), day ?? d.getDate()));
}

/**
 * Due dates for a bill between fromISO and toISO (inclusive), never before bill.start_date.
 * bill.frequency: 'monthly' | 'quarterly' | 'half-yearly' | 'yearly' | 'once'
 * bill.start_date: first due date (YYYY-MM-DD). Monthly bills repeat on its day of month.
 */
export function dueDates(bill, fromISO, toISOStr) {
  const out = [];
  if (!bill.start_date) return out;
  const start = bill.start_date;
  const lower = fromISO > start ? fromISO : start;
  if (bill.frequency === 'once') {
    if (start >= fromISO && start <= toISOStr) out.push(start);
    return out;
  }
  const step = { yearly: 12, 'half-yearly': 6, quarterly: 3 }[bill.frequency] || 1;
  const day = parseISO(start).getDate();
  // Jump close to the window, then walk forward.
  let i = 0;
  const monthsGap = monthsDiff(start, lower);
  if (monthsGap > 1) i = Math.floor((monthsGap - 1) / step);
  for (let guard = 0; guard < 500; guard++, i++) {
    const d = addMonths(start, i * step, day);
    if (d > toISOStr) break;
    if (d >= lower) out.push(d);
  }
  return out;
}

function monthsDiff(aISO, bISO) {
  const a = parseISO(aISO), b = parseISO(bISO);
  return (b.getFullYear() - a.getFullYear()) * 12 + (b.getMonth() - a.getMonth());
}

/**
 * Build the list of bill occurrences with a reminder state.
 * events: [{bill_id, due_date, status: 'funded'|'paid'|'skipped', by_name, at}]
 * Returns occurrences sorted by due date with state:
 *   'paid' | 'skipped' | 'funded' | 'action' (fund now: due in <= 3 days or overdue) | 'upcoming'
 * Unfunded past occurrences stay as 'action' (overdue) for up to `lookbackDays`.
 */
export function billOccurrences(bills, events, today, { aheadDays = 45, lookbackDays = 40 } = {}) {
  const from = addDays(today, -lookbackDays);
  const to = addDays(today, aheadDays);
  const byKey = new Map(events.map(e => [`${e.bill_id}|${e.due_date}`, e]));
  const occ = [];
  for (const bill of bills) {
    if (bill.active === false) continue;
    for (const due of dueDates(bill, from, to)) {
      const ev = byKey.get(`${bill.id}|${due}`);
      const daysLeft = daysBetween(today, due);
      let state;
      if (ev) state = ev.status;
      else if (daysLeft <= REMIND_DAYS) state = 'action';
      else state = 'upcoming';
      // Past occurrences that were handled are history; hide them from the upcoming list.
      if (daysLeft < 0 && ev) continue;
      occ.push({ bill, due_date: due, daysLeft, state, event: ev || null });
    }
  }
  occ.sort((a, b) => a.due_date.localeCompare(b.due_date) || a.bill.name.localeCompare(b.bill.name));
  return occ;
}

/** Next due date for a repeating task after it is completed. */
export function nextTaskDue(task, today) {
  const base = task.due_date || today;
  switch (task.repeat) {
    case 'daily': return addDays(base > today ? base : today, 1);
    case 'weekly': {
      let d = addDays(base, 7);
      while (d <= today) d = addDays(d, 7);
      return d;
    }
    case 'monthly': {
      let n = 1, d = addMonths(base, 1);
      while (d <= today) d = addMonths(base, ++n);
      return d;
    }
    default: return null;
  }
}

export function formatMoney(n, currency = 'MYR') {
  if (n === null || n === undefined || n === '' || isNaN(Number(n))) return '';
  try {
    return new Intl.NumberFormat('en-MY', { style: 'currency', currency }).format(Number(n));
  } catch {
    return `${currency} ${Number(n).toFixed(2)}`;
  }
}

export function relativeDay(daysLeft) {
  if (daysLeft === 0) return 'today';
  if (daysLeft === 1) return 'tomorrow';
  if (daysLeft === -1) return 'yesterday';
  if (daysLeft < 0) return `${-daysLeft} days overdue`;
  return `in ${daysLeft} days`;
}
