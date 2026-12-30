import test from 'node:test';
import assert from 'node:assert/strict';
import { dayScorer, scores } from '../src/score.js';

const today = '2026-12-30'; // a Wednesday
const at = d => new Date(`${d}T07:00:00`).toISOString(); // 7 am on this device
const habit = (id, target, x = {}) => ({ id, kind: 'habit', target, assignee: 'A', created_at: at('2026-12-28'), ...x });
const on = (task_id, day, amount) => ({ id: `${task_id}${day}`, task_id, day, amount, by_name: 'A', at: at(day) });
const tick = (task_id, day, by_name = 'A') => ({ id: `t${task_id}${day}`, task_id, by_name, at: at(day) });
const day = (tasks, log, d = today, person = 'A') => dayScorer({ tasks, log, person, today })(d);

test('habits count by how much of the goal was reached, never above 100', () => {
  const h = [habit('s', 8000), habit('r', 1)];
  assert.equal(day(h, [on('s', today, 4000), on('r', today, 3)]).score, 75);
  assert.equal(day(h, []).score, 0);
});
test('screen time: under is full, over drops, no number is left out', () => {
  const h = [habit('x', 180, { health: 'screentime' })];
  assert.equal(day(h, [on('x', today, 100)]).score, 100);
  assert.equal(day(h, [on('x', today, 360)]).score, 50);
  assert.equal(day(h, []).score, null);
});
test('to-dos: open ones hold the score down until done, and doing one never lowers it', () => {
  const a = { id: 'a', due_date: '2026-12-29' }, b = { id: 'b', due_date: today };
  assert.equal(day([a, b], []).score, 0);
  const done = { ...a, done: true, done_at: at(today) };
  assert.equal(day([done, b], [tick('a', today)]).score, 50);
  assert.equal(day([done, b], [tick('a', today)], '2026-12-29').score, 0);
  assert.equal(day([{ id: 'c' }], []).score, null); // no date: never counts against you
  assert.equal(day([{ id: 'c', done: true, done_at: at(today) }], [tick('c', today)]).score, 100);
});
test('habits weigh 60 and to-dos 40', () => {
  assert.equal(day([habit('r', 1), { id: 'b', due_date: today }], [on('r', today, 1)]).score, 60);
});
test('each person has their own score', () => {
  const t = [habit('r', 1), { id: 'b', due_date: today, assignee: 'B' }];
  assert.equal(day(t, [on('r', today, 1)]).score, 100);
  assert.equal(day(t, [], today, 'B').score, 0);
  const shared = [{ id: 'c', due_date: today, assignee: 'Anyone', done: true, done_at: at(today) }];
  assert.equal(day(shared, [tick('c', today, 'B')]).score, null);
});
test('a repeating to-do ticked today counts, and shopping and goals do not', () => {
  assert.equal(day([{ id: 'w', repeat: 'weekly', due_date: '2027-01-06' }], [tick('w', today)]).score, 100);
  assert.equal(day([{ id: 's', kind: 'shop', due_date: today }, { id: 'g', kind: 'goal', due_date: today }], []).score, null);
});
test('periods average the scored days; week starts Monday', () => {
  const s = scores({ tasks: [habit('r', 1, { created_at: at('2026-12-26') })], log: ['2026-12-26', '2026-12-28', '2026-12-29'].map(d => on('r', d, 1)), person: 'A', today });
  assert.equal(s.today.score, 0);
  assert.equal(Math.round(s.week.score), 67); assert.equal(s.week.days, 3);
  assert.equal(s.month.score, 60); assert.equal(s.year.days, 5); assert.equal(s.year.since, '2026-12-26');
});
test('a week that began in the old year is whole', () => {
  const s = scores({ tasks: [habit('r', 1)], log: [on('r', '2026-12-28', 1)], person: 'A', today: '2027-01-02' });
  assert.equal(s.week.days, 6); assert.equal(s.year.days, 2);
});
