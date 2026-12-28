// Pure helpers for the To-dos tab (goals, calendar, year). No DOM, so they can be tested.
import { addDays, parseISO } from './logic.js';

const pad = n => String(n).padStart(2, '0');
const num = v => (v === '' || v === null || v === undefined || Number.isNaN(Number(v)) ? null : Number(v));

/** How far a goal is from its starting point to its target, 0 to 100. Works for goals that go down (weight). */
export function goalPct({ start, now, target }) {
  if (start == null || now == null || target == null) return 0;
  const span = target - start;
  if (!span) return now === target ? 100 : 0;
  return Math.max(0, Math.min(100, ((now - start) / span) * 100));
}
/** One tap on − or +. Never goes below zero. */
export const stepGoal = (g, dir) => Math.max(0, Math.round(((g.now || 0) + dir * (g.step || 1)) * 100) / 100);

/** Check what was typed for a goal. Returns { goal } or { error }. */
export function readGoal(v) {
  const g = { start: num(v.start), now: num(v.now), target: num(v.target), step: num(v.step) ?? 1 };
  if (g.target === null) return { error: 'Add a target number.' };
  if (!(g.step > 0)) return { error: 'The tap amount needs to be more than 0.' };
  g.start ??= g.now;
  g.now ??= g.start;
  if (g.start !== null && g.start === g.target) return { error: 'The starting point and target need to be different.' };
  return { goal: g };
}

/** Days of a month plus the Monday-first column the 1st falls in. ym = '2027-01'. */
export function monthDays(ym) {
  const [y, m] = ym.split('-').map(Number);
  const days = Array.from({ length: new Date(y, m, 0).getDate() }, (_, i) => `${ym}-${pad(i + 1)}`);
  return { days, offset: (new Date(y, m - 1, 1).getDay() + 6) % 7 };
}
export function shiftMonth(ym, n) {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, m - 1 + n, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
}
/** The year a "word for the year" belongs to: in December you pick next year's. */
export const wordYear = iso => { const d = parseISO(iso); return d.getFullYear() + (d.getMonth() === 11 ? 1 : 0); };

/** Days in a row, ending today (or yesterday if today isn't done yet), where hit(day) is true. */
export function streak(hit, today) {
  let n = 0;
  for (let d = hit(today) ? today : addDays(today, -1); hit(d); d = addDays(d, -1)) n++;
  return n;
}
