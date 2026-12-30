// The to-do score: 0 to 100 for a day, from one person's habits and to-dos. No DOM, so it can be tested.
import { addDays, parseISO, toISO } from './logic.js';

export const WEIGHTS = { habits: 60, todos: 40 };
const kindOf = t => t.kind || 'task';
const local = at => (at ? toISO(new Date(at)) : null); // the day on this phone, not the UTC day
const mean = l => (l.length ? l.reduce((s, v) => s + v, 0) / l.length : null);
const mineOrShared = (t, person) => !t.assignee || t.assignee === 'Anyone' || t.assignee === person;

/**
 * Returns day => { score, habits, todos, done, due }, each part 0 to 100, or null when there was nothing to score.
 * Habits: how much of the goal was reached. Screen time is a maximum: over it, the share drops; no number, not counted.
 * To-dos: what this person ticked that day, against that plus everything due or overdue and still open.
 */
export function dayScorer({ tasks, log, person, today }) {
  const byId = new Map(tasks.map(t => [t.id, t]));
  const totals = new Map(), first = new Map(), ticks = new Map();
  for (const r of log) {
    const t = byId.get(r.task_id), day = r.day || local(r.at);
    if (!day) continue;
    if (t && kindOf(t) === 'habit') {
      const k = `${t.id}|${day}`;
      totals.set(k, (totals.get(k) || 0) + Number(r.amount ?? 1));
      if (!first.has(t.id) || day < first.get(t.id)) first.set(t.id, day);
    } else if (r.amount == null && !r.day && r.by_name === person) { // an amount with no task is a deleted habit
      if (!ticks.has(day)) ticks.set(day, new Set());
      ticks.get(day).add(r.task_id || r.id);
    }
  }
  const habits = tasks.filter(t => kindOf(t) === 'habit' && mineOrShared(t, person)).map(h => ({
    id: h.id, target: Number(h.target) || 1, limit: h.health === 'screentime',
    from: [local(h.created_at), first.get(h.id)].filter(Boolean).sort()[0] || today,
  }));
  // When each dated to-do was waiting: from its due date until the day it was done.
  const waiting = tasks.filter(t => ['task', 'plan'].includes(kindOf(t)) && t.due_date && mineOrShared(t, person)).map(t => ({
    id: t.id, from: [t.due_date, local(t.created_at)].filter(Boolean).sort().pop(), until: t.done ? local(t.done_at) || t.due_date : null,
  }));
  return day => {
    const h = mean(habits.filter(x => x.from <= day).map(x => {
      const v = totals.get(`${x.id}|${day}`) || 0;
      if (!x.limit) return Math.max(0, Math.min(1, v / x.target));
      return v > 0 ? Math.min(1, x.target / v) : null;
    }).filter(v => v !== null));
    const ticked = ticks.get(day) || new Set();
    const open = waiting.filter(t => !ticked.has(t.id) && t.from <= day && (!t.until || day < t.until)).length;
    const due = ticked.size + open, d = due ? ticked.size / due : null;
    const parts = [[h, WEIGHTS.habits], [d, WEIGHTS.todos]].filter(([v]) => v !== null);
    const weight = parts.reduce((s, [, w]) => s + w, 0);
    const pc = v => (v === null ? null : v * 100);
    return { score: weight ? (parts.reduce((s, [v, w]) => s + v * w, 0) / weight) * 100 : null, habits: pc(h), todos: pc(d), done: ticked.size, due };
  };
}

/** Today, and the average day so far this week (from Monday), calendar month and year. Days with nothing to score are left out. */
export function scores(input) {
  const { today } = input, at = dayScorer(input);
  const monday = addDays(today, -((parseISO(today).getDay() + 6) % 7));
  const starts = { week: monday, month: `${today.slice(0, 7)}-01`, year: `${today.slice(0, 4)}-01-01` };
  const all = [];
  for (let d = Object.values(starts).sort()[0]; d <= today; d = addDays(d, 1)) { const s = at(d).score; if (s !== null) all.push([d, s]); }
  const period = from => { const l = all.filter(([d]) => d >= from); return { score: mean(l.map(x => x[1])), days: l.length, since: l[0]?.[0] || null }; };
  return { today: at(today), week: period(starts.week), month: period(starts.month), year: period(starts.year) };
}
