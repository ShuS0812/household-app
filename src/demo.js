// Sample data for the preview build (VITE_DEMO=1). Made-up numbers only, never real statements.
import { todayISO, addDays, addMonths } from './logic.js';
import { cycleFor, DEFAULT_CATEGORIES } from './budget.js';

export function seedDemo(store) {
  try {
    if (localStorage.getItem('hh:demo-v7')) return;
    Object.keys(localStorage).filter(k => k.startsWith('hh:')).forEach(k => localStorage.removeItem(k)); // older sample data
    localStorage.setItem('hh:demo-v7', '1');
  } catch { /* storage blocked: seed in memory */ }
  const t = todayISO();
  const id = () => (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2));
  try { localStorage.setItem('hh:settings', JSON.stringify({ names: ['Shu', 'Partner'], currentUser: 'Shu', startDay: 25, display: 'MYR' })); } catch {}

  const mb = id(), cimb = id(), icici = id();
  const accounts = [
    { id: mb, name: 'Maybank Islamic', bank: 'Maybank', currency: 'MYR', owner: 'Shu', balance: 8420.55, balance_date: addDays(t, -1) },
    { id: cimb, name: 'CIMB savings', bank: 'CIMB', currency: 'MYR', owner: 'Shu', balance: 3115.2, balance_date: addDays(t, -2) },
    { id: icici, name: 'ICICI savings', bank: 'ICICI', currency: 'INR', owner: 'Shu', balance: 186400, balance_date: addDays(t, -3) },
  ];

  // Bills: two land inside the 3-day window so the "needs funding" flow shows.
  const bill = (name, amount, currency, account_id, dueIn, extra = {}) => ({ id: id(), name, amount, currency, account_id, frequency: 'monthly', start_date: addDays(t, dueIn), active: true, variable: false, ...extra });
  const bills = [
    bill('Rent', 4200, 'MYR', mb, 2),
    bill('Credit card auto-debit', 2300, 'MYR', cimb, 3, { variable: true }),
    bill('Car hire purchase', 1180, 'MYR', mb, 9),
    bill('Life insurance', 310, 'MYR', mb, 12),
    bill('Mutual fund SIPs', 15000, 'INR', icici, 6),
    bill('Water purifier rental', 140, 'MYR', cimb, 16),
    bill('Health insurance (India)', 18500, 'INR', icici, 40, { frequency: 'yearly' }),
    bill('Broadband', 139, 'MYR', mb, 20),
  ];
  const bill_events = [{ id: id(), bill_id: bills[1].id, due_date: bills[1].start_date, status: 'funded', by_name: 'Partner', at: new Date().toISOString() }];

  const tasks = [
    { id: id(), title: 'Take out recycling', assignee: 'Shu', repeat: 'weekly', due_date: t, done: false, created_by_name: 'Partner' },
    { id: id(), title: 'Buy rice, eggs and nappies', assignee: 'Partner', repeat: 'none', due_date: t, done: false, created_by_name: 'Shu' },
    { id: id(), title: 'Book aircon service', assignee: 'Anyone', repeat: 'none', due_date: addDays(t, 3), done: false, created_by_name: 'Shu' },
    { id: id(), title: 'Set up the baby room', assignee: 'Anyone', repeat: 'none', due_date: addDays(t, 20), done: false, created_by_name: 'Partner',
      steps: [{ t: 'Paint the walls', done: true }, { t: 'Assemble the cot', done: true }, { t: 'Buy blackout curtains', done: false }, { t: 'Install the monitor', done: false }, { t: 'Wash baby clothes', done: false }] },
    { id: id(), title: 'Renew road tax', assignee: 'Shu', repeat: 'none', due_date: addDays(t, 12), done: false, created_by_name: 'Shu' },
    { id: id(), title: 'Water the plants', assignee: 'Partner', repeat: 'daily', due_date: addDays(t, 1), done: false, last_done_by: 'Partner', last_done_at: new Date().toISOString() },
    { id: id(), title: 'Pay maid agency deposit', assignee: 'Shu', repeat: 'none', done: true, done_by: 'Shu', done_at: new Date().toISOString() },
    { id: id(), kind: 'habit', title: 'Walking', target: 8000, unit: 'steps', assignee: 'Shu', repeat: 'daily', done: false },
    { id: id(), kind: 'habit', title: 'Running', target: 3, unit: 'km', assignee: 'Partner', repeat: 'daily', done: false },
    { id: id(), kind: 'shop', title: 'Kids', assignee: 'Anyone', repeat: 'none', done: false, steps: [{ t: 'Diapers size 3', done: false }, { t: 'Wet wipes', done: true, by: 'Partner', at: new Date().toISOString() }, { t: 'Milk powder', done: false }, { t: 'Swimming float', done: false }] },
    { id: id(), kind: 'shop', title: 'Groceries', assignee: 'Anyone', repeat: 'none', done: false, steps: [{ t: 'Rice 5kg', done: false }, { t: 'Eggs', done: false }] },
  ];

  tasks.push(
    { id: id(), kind: 'habit', title: 'Read a few pages', target: 1, unit: 'times', assignee: 'Shu', repeat: 'daily', done: false, created_by_name: 'Shu' },
    { id: id(), kind: 'habit', title: 'Screen time', target: 180, unit: 'minutes', health: 'screentime', assignee: 'Shu', repeat: 'daily', done: false, created_by_name: 'Shu' },
    { id: id(), kind: 'goal', title: 'Read 24 books', target: 24, unit: 'books', steps: { start: 0, now: 9, step: 1 }, assignee: 'Shu', repeat: 'none', done: false, created_by_name: 'Shu' },
    { id: id(), kind: 'goal', title: 'Run a half marathon', target: 21, unit: 'km', steps: { start: 3, now: 8, step: 0.5 }, assignee: 'Partner', repeat: 'none', done: false, created_by_name: 'Partner' },
    { id: id(), kind: 'goal', title: 'Holiday fund', target: 12000, unit: 'RM', steps: { start: 0, now: 4500, step: 100 }, assignee: 'Shu', repeat: 'none', done: false, created_by_name: 'Shu' },
    { id: id(), kind: 'plan', title: 'Dinner with friends', due_date: addDays(t, 2), steps: { time: '19:30' }, assignee: 'Anyone', repeat: 'none', done: false, created_by_name: 'Partner' },
    { id: id(), kind: 'plan', title: 'Dentist', due_date: t, steps: { time: '10:00' }, assignee: 'Anyone', repeat: 'none', done: false, created_by_name: 'Shu' },
  );

  // Eight weeks of ticked-off to-dos for the progress tracker.
  const task_log = [];
  const chores = ['Take out recycling', 'Water the plants', 'Groceries run', 'Laundry', 'Clean kitchen', 'Pay maid', 'Change bedsheets'];
  let s2 = 3; const r2 = () => ((s2 = (s2 * 9301 + 49297) % 233280) / 233280);
  for (let d = -55; d <= 0; d++) {
    const n = Math.floor(r2() * (d > -14 ? 3 : 2.4));
    for (let k = 0; k < n; k++) task_log.push({ id: id(), task_id: null, title: chores[Math.floor(r2() * chores.length)], by_name: r2() > 0.45 ? 'Partner' : 'Shu', at: `${addDays(t, d)}T${String(8 + k * 3).padStart(2, '0')}:00:00.000Z` });
  }
  for (let d = -6; d <= 0; d++) {
    task_log.push({ id: id(), task_id: tasks[7].id, title: 'Walking', by_name: 'Shu', day: addDays(t, d), at: `${addDays(t, d)}T12:00:00.000Z`, amount: [9200, 6400, 8100, 10400, 7300, 8800, 5200][d + 6] });
    if (d % 2 === 0) task_log.push({ id: id(), task_id: tasks[8].id, title: 'Running', by_name: 'Partner', day: addDays(t, d), at: `${addDays(t, d)}T07:00:00.000Z`, amount: 3.2 });
  }
  const screen = tasks.find(x => x.health === 'screentime'), read = tasks.find(x => x.title === 'Read a few pages');
  for (let d = -6; d <= 0; d++) {
    task_log.push({ id: id(), task_id: screen.id, title: screen.title, by_name: 'Shu', day: addDays(t, d), at: `${addDays(t, d)}T14:00:00.000Z`, amount: [150, 205, 170, 95, 240, 160, 128][d + 6] });
    if (d % 3) task_log.push({ id: id(), task_id: read.id, title: read.title, by_name: 'Shu', day: addDays(t, d), at: `${addDays(t, d)}T14:00:00.000Z`, amount: 1 });
  }
  for (const x of tasks.filter(x => x.done || x.last_done_at)) task_log.push({ id: id(), task_id: x.id, title: x.title, by_name: x.done_by || x.last_done_by, at: new Date().toISOString() });

  const cyc = cycleFor(t, 25);
  const budget_plans = [{ id: id(), cycle_start: cyc.start, income: 16000, currency: 'MYR', invest_target: 2500, categories: DEFAULT_CATEGORIES }];

  // Six months of spending so Insights has a trend.
  const transactions = [];
  const shops = [
    ['LOTUS S', 'Groceries', 180, mb, 'Partner'], ['JAYA GROCER', 'Groceries', 240, cimb, 'Partner'], ['GRABFOOD', 'Eating out', 48, mb, 'Shu'],
    ['PETRONAS', 'Car & transport', 95, mb, 'Shu'], ['SHOPEE', 'Shopping', 130, cimb, 'Partner'], ['CARING PHARMACY', 'Health & baby', 72, cimb, 'Partner'],
    ['NETFLIX', 'Subscriptions & phone', 55, mb, 'Shu'], ['TGI DINNER', 'Eating out', 165, mb, 'Shu'], ['GRAB', 'Car & transport', 28, mb, 'Partner'],
  ];
  let seed = 7; const rnd = () => ((seed = (seed * 9301 + 49297) % 233280) / 233280);
  for (let m = -5; m <= 0; m++) {
    const c = cycleFor(t, 25, m);
    transactions.push({ id: id(), date: c.start, amount: 16000, currency: 'MYR', payee: 'Salary', category: 'Income', kind: 'income', account_id: mb, source: 'statement' });
    transactions.push({ id: id(), date: addDays(c.start, 3), amount: -1500, currency: 'MYR', payee: 'Moomoo', category: 'Investments', kind: 'invest', account_id: mb, source: 'statement' });
    transactions.push({ id: id(), date: addDays(c.start, 5), amount: -2000, currency: 'MYR', payee: 'Instarem (to India)', category: 'Transfers', kind: 'transfer', account_id: cimb, source: 'statement' });
    for (const [payee, amount, d, category, account_id, currency] of [['Rent', 4200, 17, 'Rent & home', mb, 'MYR'], ['Car hire purchase', 1180, 24, 'Car & transport', mb, 'MYR'], ['Credit card auto-debit', 2100 + Math.round(rnd() * 600), 20, 'Credit card', cimb, 'MYR'], ['Life insurance', 310, 27, 'Insurance', mb, 'MYR']]) {
      const date = addDays(c.start, d);
      if (date <= t) transactions.push({ id: id(), date, amount: -amount, currency, payee, category, kind: category === 'Credit card' ? 'transfer' : 'spend', account_id, source: 'statement' });
    }
    if (m < 0) budget_plans.push({ id: id(), cycle_start: c.start, income: 16000, currency: 'MYR', invest_target: 2500, categories: DEFAULT_CATEGORIES.map(x => ({ ...x, limit: x.limit - (m % 2 ? 100 : 0) })) });
    for (let day = 0; day < 30; day += 2) {
      const [payee, category, base, account_id, by] = shops[Math.floor(rnd() * shops.length)];
      const date = addDays(c.start, day);
      if (date > t) break;
      transactions.push({ id: id(), date, amount: -Math.round(base * (0.6 + rnd() * (m === 0 ? 1.1 : 0.8)) * 100) / 100, currency: 'MYR', payee, category, kind: 'spend', account_id, source: rnd() > 0.5 ? 'sms' : 'statement', by_name: by });
    }
  }
  transactions.push({ id: id(), date: addDays(t, -4), amount: -3200, currency: 'INR', payee: 'Vi mobile', category: 'Subscriptions & phone', kind: 'spend', account_id: icici, source: 'statement' });

  const inv = (name, type, owner, currency, values, notes = '') => ({ id: id(), name, type, owner, currency, notes, values });
  const invs = [
    inv('EPF', 'EPF', 'Shu', 'MYR', [182000, 184900, 187600, 190300, 193100, 196200]),
    inv('Moomoo', 'Stocks & ETFs (US)', 'Shu', 'MYR', [21000, 23800, 22900, 25400, 27100, 28650], 'US ETFs'),
    inv('Public Gold', 'Gold', 'Partner', 'MYR', [9800, 10350, 10900, 11500, 11900, 12600]),
    inv('PPF', 'PPF', 'Shu', 'INR', [612000, 618000, 624000, 630000, 636000, 642000]),
    inv('Mutual fund SIPs', 'Mutual funds (India)', 'Shu', 'INR', [840000, 872000, 861000, 905000, 938000, 966000], '4 funds'),
    inv('ASB', 'ASB / ASNB', 'Partner', 'MYR', [30000, 30000, 30500, 30500, 31000, 31600]),
  ];
  const investments = [], investment_values = [];
  for (const i of invs) {
    const v = i.values;
    investments.push({ id: i.id, name: i.name, type: i.type, owner: i.owner, currency: i.currency, notes: i.notes, value: v[5], prev_value: v[4], value_date: addDays(t, -2) });
    v.forEach((value, k) => investment_values.push({ id: id(), investment_id: i.id, date: addMonths(t, k - 5), value }));
  }

  // The Email screen, linked to made-up mail (demoMail below).
  try { localStorage.setItem('hh:mail_link', JSON.stringify([{ id: id(), code: 'demo', senders: ['news@dailymarkets.example', 'jobs@careers.example'] }])); } catch {}

  store.importAll({ suggestions: [{ id: id(), key: 'setting|sheet', kind: 'setting', status: 'setting', name: 'Google Sheet link', link: 'https://example.com/demo', subject: '', source: new Date().toISOString() }], accounts, bills, bill_events, tasks, budget_plans, transactions, investments, investment_values, inbox: [], payee_rules: [], task_log });
}

/** Made-up answers in the shape google/email.gs gives. */
export async function demoMail(_url, _code, op, ids) {
  if (op !== 'list') return { ids };
  const t = todayISO(), at = n => `${addDays(t, -n)}T03:00:00.000Z`;
  let k = 0; const ids_ = n => Array.from({ length: n }, () => `demo${++k}`);
  const s = (name, email, n, subject) => ({ name, email, subject, ids: ids_(n) });
  const a = (name, subject, days, extra = {}) => ({ ids: ids_(1), name, subject, date: at(days), opened: false, link: 'https://mail.google.com/mail/u/0/#all/demo', ...extra });
  return {
    at: new Date().toISOString(), days: 14,
    actions: [
      a('Phone company', 'Reminder: your bill is due', 1, { ids: ids_(3), amount: 91.6, currency: 'MYR', due: addDays(t, -2) }),
      a('My bank', 'Your credit card e-statement is ready', 1, { amount: 1840.25, currency: 'MYR', due: addDays(t, 17) }),
      a('Investment platform', 'Action needed: please confirm your details', 6, { opened: true }),
    ],
    promos: [s('Clothing store', 'a@shop.example', 9, 'New looks are in'), s('Airline', 'b@fly.example', 8, 'Year-end fares'), s('Hotel club', 'c@stay.example', 6, 'Double points'), s('Pizza place', 'd@pizza.example', 5, 'Super Tuesday'), s('Travel site', 'e@trip.example', 4, 'One more getaway')],
    others: [s('Daily Markets', 'news@dailymarkets.example', 11, 'What moved today'), s('Career alerts', 'jobs@careers.example', 7, '12 new jobs for you'), s('Startup ideas', 'hi@ideas.example', 4, 'Idea of the day'), s('Internet provider', 'noreply@net.example', 1, 'Thank you for your payment')],
  };
}
