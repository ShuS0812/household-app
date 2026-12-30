import './styles.css';
import { scores, WEIGHTS } from './score.js';
import { createStore } from './store.js';
import { todayISO, billOccurrences, nextTaskDue, relativeDay, parseISO, addMonths, dueDates, addDays, REMIND_DAYS } from './logic.js';
import { cycleFor, parseSmsBatch, DEFAULT_CATEGORIES, budgetVsActual } from './budget.js';
import { classify, txKey, detectBills, holdPairs, HOLD_CAT } from './import/categorize.js';
import { AP, parseAmount, readApplePay, matchApplePay, absorb } from './applepay.js';
import { convert, fmt, show, mask, maskText, amountsHidden, setAmountsHidden, rate, rateInfo, setManualRate, refreshRate } from './money.js';
import { icon } from './icons.js';
import { createTodos } from './todos.js';
import { isDaily, dailyLimit, spendPace, dayPace } from './planner.js';
import { fetchSheet, sheetToInvestments, applySheet, suggestionRows, matchingBill, mainOwner, countryOf } from './sheet.js';

const store = createStore();
const app = document.getElementById('app');
const TABLE_NAMES = ['bills', 'bill_events', 'tasks', 'transactions', 'budget_plans', 'accounts', 'investments', 'investment_values', 'inbox', 'payee_rules', 'task_log', 'members', 'suggestions'];
const state = {
  view: 'home',
  data: Object.fromEntries(TABLE_NAMES.map(t => [t, []])),
  me: { name: 'Me' },
  cycleOffset: 0, taskFilter: 'all',
  review: null, importResult: null,
  busy: null, error: null, toast: null,
};

// ---------- helpers ----------
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const D = iso => parseISO(iso);
const fmtDate = iso => iso ? D(iso).toLocaleDateString('en-MY', { weekday: 'short', day: 'numeric', month: 'short' }) : '';
const fmtShort = iso => iso ? D(iso).toLocaleDateString('en-MY', { day: 'numeric', month: 'short' }) : '';
// Preferences that change the numbers (month start, your names for own transfers, your exchange rate) are shared
// between all devices through a 'setting' row in the suggestions table. The rest stays on this device.
const SHARED_PREFS = ['startDay', 'ownNames', 'manualRate', 'invNames', 'dayLimit'];
const PREFS_KEY = 'setting|prefs';
const localSettings = () => { try { return JSON.parse(localStorage.getItem('hh:settings') || '{}'); } catch { return {}; } };
const prefsRow = () => (state.data.suggestions || []).find(r => r.key === PREFS_KEY);
const sharedPrefs = () => { try { return JSON.parse(prefsRow()?.subject || '{}'); } catch { return {}; } };
const settings = () => ({ ...localSettings(), ...sharedPrefs() });
const saveSettings = s => {
  try { localStorage.setItem('hh:settings', JSON.stringify({ ...localSettings(), ...s })); } catch {}
  const shared = Object.fromEntries(Object.entries(s).filter(([k]) => SHARED_PREFS.includes(k)));
  if (Object.keys(shared).length) saveSharedPrefs(shared).catch(() => {});
};
async function saveSharedPrefs(patch) {
  if (store.kind !== 'supabase') return;
  const subject = JSON.stringify({ ...sharedPrefs(), ...patch });
  const r = prefsRow();
  if (r) { r.subject = subject; await store.update('suggestions', r.id, { subject }); }
  else await store.insertMany('suggestions', [{ key: PREFS_KEY, kind: 'setting', status: 'setting', name: 'Shared settings', subject }]);
}
// First device to load after this change shares what it has; afterwards every device follows the shared copy.
async function syncPrefs() {
  if (store.kind !== 'supabase' || !store.signedIn) return;
  const sh = sharedPrefs();
  // A sheet link saved on this device before it could be shared: share it now so the other phone gets it.
  const ls = localSettings();
  if (!sheetRow() && ls.sheetUrl && ls.sheetToken && !state.sheetShareTried) { state.sheetShareTried = true; await saveSheetConf({}); }
  if (!prefsRow()) {
    const local = localSettings(), mine = {};
    for (const k of SHARED_PREFS) if (local[k] !== undefined) mine[k] = local[k];
    const m = rateInfo(); if (m.manual) mine.manualRate = m.rate;
    if (Object.keys(mine).length) await saveSharedPrefs(mine).catch(() => {});
    return;
  }
  if ('manualRate' in sh && (rateInfo().manual ? rate() : null) !== (sh.manualRate || null)) setManualRate(sh.manualRate || null);
}
const disp = () => settings().display || 'MYR';
const money = (amount, cur, opts) => { const s = show(amount, cur || 'MYR', disp(), opts); return `${esc(s.main)}${s.orig ? `<small class="orig">${esc(s.orig)}</small>` : ''}`; };
const inDisp = (amount, cur) => convert(amount, cur || 'MYR', disp()) || 0;
const F = (v, o) => esc(fmt(v, disp(), o));
const people = () => {
  if (store.kind === 'supabase' && state.data.members.length) return state.data.members.map(m => m.display_name);
  return settings().names || ['Shu', 'Partner'];
};
const initial = n => (n || '?').trim()[0]?.toUpperCase() || '?';
// Each person's colour: Shu blue, Trip pink (by name; otherwise first person blue, second pink).
const personIdx = n => { if (!n) return -1; if (/^shu/i.test(n)) return 0; if (/^trip/i.test(n)) return 1; return people().indexOf(n); };
const personColor = n => (personIdx(n) === 0 ? 'var(--blue)' : personIdx(n) === 1 ? 'var(--pink)' : 'var(--grey)');
// Group items by who added them: one section per person, the rest last.
function byAdder(list, render) {
  const groups = people().slice(0, 2).map(n => [n, []]), other = [];
  for (const x of list) { const i = personIdx(x.created_by_name); (i >= 0 && groups[i] ? groups[i][1] : other).push(x); }
  if (other.length) groups.push(['Added earlier', other]);
  return groups.filter(g => g[1].length).map(([n, l]) => `<h2 class="sm who"><span class="dot" style="background:${personColor(n)}"></span>${esc(n)}</h2>${l.map(render).join('')}`).join('');
}
const pname = n => `<b style="color:${personColor(n)}">${esc(n || '')}</b>`;
const adderStyle = t => `style="border-left:4px solid ${personColor(t.created_by_name)}"`;
const acct = id => state.data.accounts.find(a => a.id === id);
const find = (t, id) => state.data[t].find(r => r.id === id);
const today = () => todayISO();
const pct = (a, b) => (b > 0 ? Math.max(0, Math.min(100, (a / b) * 100)) : 0).toFixed(1);
const ord = n => (n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th');
function go(view) { if (location.hash.slice(1) === view) route(); else location.hash = view; }

async function refresh() {
  try {
    if (store.kind === 'supabase' && !store.signedIn) { render(); return; }
    const res = await Promise.all(TABLE_NAMES.map(t => store.list(t).catch(() => [])));
    TABLE_NAMES.forEach((t, i) => (state.data[t] = res[i]));
    state.me = await store.whoami();
    state.loaded = true;
    if (!state.push) { state.push = 'checking'; checkPush(); }
    await processInbox();
    await syncPrefs();
  } catch (e) { state.error = e.message || String(e); }
  render();
  notifyDueBills();
  autoSheet();
  showSuggestions();
}

async function act(fn, okMsg) {
  try { await fn(); if (okMsg) toast(okMsg); } catch (e) { state.error = e.message || String(e); render(); }
}
function toast(msg) { state.toast = msg; render(); setTimeout(() => { state.toast = null; render(); }, 2200); }

// ---------- money model ----------
const startDay = () => Number(settings().startDay || 25);
const cycleAt = (off = 0) => cycleFor(today(), startDay(), state.cycleOffset + off);
// The plan for a budget month: the one saved for that start date, or (after the start day was changed)
// the one saved within a few weeks of it.
const planFor = start => state.data.budget_plans.find(p => p.cycle_start === start)
  || [...state.data.budget_plans].filter(p => p.cycle_start > addDays(start, -20) && p.cycle_start < addDays(start, 20)).sort((a, b) => b.cycle_start.localeCompare(a.cycle_start))[0];
const catKey = c => String(c || 'Other').trim().toLowerCase().replace(/\s+/g, ' ');
const lastPlan = () => [...state.data.budget_plans].sort((a, b) => b.cycle_start.localeCompare(a.cycle_start))[0];
const spends = () => state.data.transactions.filter(t => t.kind === 'spend' && t.amount < 0);
const occurrences = opts => billOccurrences(state.data.bills, state.data.bill_events, today(), opts);

// Bills marked Paid in the app before the bank statement that shows the payment has been imported.
// They count as spending until a matching transaction (same name, or same amount within 10 days) arrives.
function paidWithoutTx(from, to) {
  const days = Math.round((D(to) - D(from)) / 86400000) + 1;
  return billOccurrences(state.data.bills, state.data.bill_events, from, { aheadDays: days, lookbackDays: 0 })
    .filter(o => o.state === 'paid' && o.due_date >= from && o.due_date <= to && o.bill.amount)
    .filter(o => !state.data.transactions.some(t => t.amount < 0 && Math.abs(daysBetweenISO(t.date, o.due_date)) <= 10 &&
      ((t.payee || '').toLowerCase() === o.bill.name.toLowerCase() || (t.currency === o.bill.currency && Math.abs(Math.abs(t.amount) - o.bill.amount) <= Math.max(1, o.bill.amount * 0.01)))))
    .map(o => ({ name: o.bill.name, due: o.due_date, category: billCat(o.bill), currency: o.bill.currency, v: inDisp(o.bill.amount, o.bill.currency) }));
}
// Budget category for a bill: the one you picked, else the category its statement payments have, else a guess from the name.
function billCat(b) {
  if (b.category) return b.category;
  const n = (b.name || '').toLowerCase();
  const t = state.data.transactions.find(x => x.kind === 'spend' && (x.payee || '').toLowerCase() === n && x.category && x.category !== 'Other');
  if (t) return t.category;
  const c = classify({ description: b.name || '', amount: -1 }).category;
  return c && c !== 'Other' ? c : 'Bills';
}
const daysBetweenISO = (a, b) => Math.round((D(a) - D(b)) / 86400000);

// Plan items; the India investing goal (in ₹) is kept as a hidden entry so no database change is needed.
const IN_KEY = '__invest_india';
// Moving money between your own accounts ("Transfer to self") is never a budget item and never counts.
const isSelfTransfer = c => /transfer.*\bself\b|\bself\b.*transfer|own accounts?|between (my )?accounts/i.test(String(c || ''));
const planItems = plan => (plan?.categories || DEFAULT_CATEGORIES).filter(c => !String(c.name).startsWith('__') && !isSelfTransfer(c.name));
// One investment budget (plan.invest_target, in the plan's currency) with the share sent to India kept as a hidden entry.
const SHARE_KEY = '__india_share';
const INV_IN = 'Invest in India'; // map Instarem transfers meant for investing here
const indiaShare = plan => Number((plan?.categories || []).find(c => c.name === SHARE_KEY)?.limit || 0);
const indiaGoal = plan => Number((plan?.categories || []).find(c => c.name === IN_KEY)?.limit || 0);
function cycleSummary(cyc) {
  const plan = planFor(cyc.start);
  const spentBy = {}, names = {}, movedBy = {};
  let spent = 0, spentMY = 0, income = 0, invested = 0, investedMY = 0, investedInr = 0, moved = 0, sentIndia = 0;
  const bySide = {}; // per item: { India: {v, inr}, Malaysia: {v} } so Insurance can be split by country
  for (const t of state.data.transactions) {
    if (t.date < cyc.start || t.date > cyc.end) continue;
    const v = inDisp(t.amount, t.currency);
    const inIndia = t.currency === 'INR';
    if (isSelfTransfer(t.category)) continue;
    if (catKey(t.category) === catKey(INV_IN)) { if (v < 0) { sentIndia -= v; moved -= v; } continue; } // sent to India to invest: part of the investment budget
    if (t.kind === 'spend' && v < 0) { const c0 = catKey(t.category), side = inIndia ? 'India' : 'Malaysia'; const bs = (bySide[c0] = bySide[c0] || {})[side] = bySide[c0]?.[side] || { v: 0, raw: 0 }; bs.v -= v; bs.raw -= Number(t.amount); const c = c0; spentBy[c] = (spentBy[c] || 0) - v; spent -= v; if (!inIndia) spentMY -= v; names[c] = names[c] || t.category || 'Other'; }
    else if (t.kind === 'income' && v > 0) income += v;
    else if (t.kind === 'invest' && v < 0) { invested -= v; if (inIndia) investedInr -= Number(t.amount); else investedMY -= v; }
    else if (t.kind === 'transfer' && v < 0 && t.category && t.category !== 'Transfers' && t.category !== HOLD_CAT && !isSelfTransfer(t.category)) { const c = catKey(t.category); movedBy[c] = (movedBy[c] || 0) - v; moved -= v; names[c] = names[c] || t.category; }
  }
  for (const p of paidWithoutTx(cyc.start, cyc.end)) { const c = catKey(p.category); spentBy[c] = (spentBy[c] || 0) + p.v; spent += p.v; if (p.currency !== 'INR') spentMY += p.v; names[c] = names[c] || p.category; }
  // Bills still to pay this cycle. Paid ones appear as spending (from the statement, or above until it's imported).
  const occ = billOccurrences(state.data.bills, state.data.bill_events, cyc.start, { aheadDays: 40, lookbackDays: 0 }).filter(o => o.due_date <= cyc.end);
  const billsDue = occ.filter(o => o.state !== 'paid' && o.state !== 'skipped').reduce((s, o) => s + inDisp(o.bill.amount, o.bill.currency), 0);
  const billsAll = occ.reduce((s, o) => s + inDisp(o.bill.amount, o.bill.currency), 0);
  const billList = occ.map(o => ({ bill: o.bill, v: inDisp(o.bill.amount, o.bill.currency) }));
  const pc = plan?.currency || 'MYR';
  const planIncome = plan ? convert(plan.income, pc, disp()) : income;
  // Money moved to an item like "Transfer to India" counts against that item but isn't spending.
  const cats = planItems(plan).map(c => ({ name: c.name, limit: convert(c.limit, pc, disp()), spent: (spentBy[catKey(c.name)] || 0) + (movedBy[catKey(c.name)] || 0), moved: !!movedBy[catKey(c.name)] }));
  for (const [k, v] of Object.entries(spentBy)) if (!cats.some(c => catKey(c.name) === k)) cats.push({ name: names[k], limit: 0, spent: v });
  for (const [k, v] of Object.entries(movedBy)) if (!cats.some(c => catKey(c.name) === k)) cats.push({ name: names[k], limit: 0, spent: v, moved: true });
  const planned = cats.reduce((s, c) => s + (c.limit || 0), 0);
  const investTarget = plan?.invest_target ? convert(plan.invest_target, pc, disp()) : 0;
  const investTargetInr = indiaGoal(plan);
  const indiaTarget = Math.min(investTarget, convert(indiaShare(plan), pc, disp())), myTarget = investTarget - indiaTarget;
  return { plan, cats, bySide, spent, spentMY, income, invested, investedMY, investedInr, moved, sentIndia, indiaTarget, myTarget, billsDue, billsAll, billList, planIncome, investTarget, investTargetInr,
    // Shu: the budget is planned vs actually paid. Bills are paid out of the planned items, so pending bills aren't subtracted.
    // Malaysian money: India spending and investing are paid from what was moved to India.
    left: planIncome - spentMY - investedMY - moved, unplanned: planIncome - planned - investTarget };
}
const thisCycle = () => cycleFor(today(), startDay());

// ---------- reminders ----------
async function notifyDueBills() {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  let sent = {}; try { sent = JSON.parse(localStorage.getItem('hh:notified') || '{}'); } catch {}
  const reg = await navigator.serviceWorker?.getRegistration();
  for (const o of occurrences().filter(o => o.state === 'action')) {
    const key = `${o.bill.id}|${o.due_date}`;
    if (sent[key] === today()) continue;
    const body = `${fmt(o.bill.amount, o.bill.currency)} due ${relativeDay(o.daysLeft)}. Fund ${acct(o.bill.account_id)?.name || 'the account'} and tap "Account funded".`;
    const opts = { body, tag: key, icon: 'icon-192.png', requireInteraction: true };
    try { if (reg) reg.showNotification(`Fund: ${o.bill.name}`, opts); else new Notification(`Fund: ${o.bill.name}`, opts); } catch {}
    sent[key] = today();
  }
  try { localStorage.setItem('hh:notified', JSON.stringify(sent)); } catch {}
}

function icsForBills() {
  const end = addMonths(today(), 12);
  const stamp = new Date().toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
  const e = s => String(s).replace(/[,;]/g, m => '\\' + m);
  const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//household-app//bills//EN'];
  for (const b of state.data.bills.filter(b => b.active !== false)) {
    for (const d of dueDates(b, today(), end)) {
      const ymd = d.replace(/-/g, '');
      L.push('BEGIN:VEVENT', `UID:${b.id}-${ymd}@household`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${ymd}`, `DTEND;VALUE=DATE:${addDays(d, 1).replace(/-/g, '')}`,
        `SUMMARY:${e(`Bill: ${b.name} ${fmt(b.amount, b.currency, { real: true })}`)}`, `DESCRIPTION:${e('Fund the account and tap Account funded in the app.')}`,
        'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${e(`Fund ${b.name}`)}`, `TRIGGER:-P${REMIND_DAYS}D`, 'END:VALARM', 'END:VEVENT');
    }
  }
  L.push('END:VCALENDAR');
  return L.join('\r\n');
}

function download(name, text, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1500);
}

// ---------- shared UI pieces ----------
const TABS = [['home', 'Home', 'home'], ['budget', 'Budget', 'pie'], ['bills', 'Bills', 'card'], ['invest', 'Invest', 'trend'], ['todos', 'To-dos', 'check']];
const TAB_OF = { actual: 'budget', insights: 'budget', compare: 'budget', accounts: 'home', prefs: 'home' };

// Show / hide every amount. Sits beside the MYR / INR switch, or in the header where there is no switch.
const eyeBtn = (cls = '') => `<button type="button" class="eye ${cls}" data-act="eye" aria-pressed="${!amountsHidden()}" aria-label="${amountsHidden() ? 'Show amounts' : 'Hide amounts'}">${icon(amountsHidden() ? 'eyeoff' : 'eye', 18)}<span>${amountsHidden() ? 'Show' : 'Hide'}</span></button>`;
function showAmounts(on) {
  setAmountsHidden(!on);
  document.documentElement.classList.toggle('masked', !on);
  document.dispatchEvent(new Event('hh:amounts')); // open dialogs update themselves
}
function curToggle(cls = '') {
  return `<div class="curwrap">${eyeBtn(cls)}<div class="cur ${cls}" role="group" aria-label="Show amounts in">${['MYR', 'INR'].map(c =>
    `<button data-act="cur" data-c="${c}" class="${disp() === c ? 'on' : ''}" aria-pressed="${disp() === c}">${c}</button>`).join('')}</div></div>`;
}
const back = (to, label) => `<a class="back" href="#${to}">${icon('left', 16)}${esc(label)}</a>`;
const bankTag = a => a ? `<span class="bank b-${esc((a.bank || '').toLowerCase())}">${esc(a.bank || a.name)}</span>` : '';

// A live update from the other phone must not wipe what's being typed: hold the redraw until the field is left.
const typingNow = () => { const f = document.activeElement; return state.view === 'todos' && f?.matches?.('main.v-todos [data-keep]') && f.value ? f : null; };
let held = false;
function render() {
  if (typingNow()) { held = true; return; }
  held = false;
  document.documentElement.classList.remove('cover');
  if (store.kind === 'supabase' && !store.signedIn) { app.innerHTML = loginView(); return; }
  const views = { map: mapView, home: homeView, budget: budgetView, actual: actualView, insights: insightsView, compare: compareView, bills: billsView, invest: investView, todos: todos.view, accounts: accountsView, add: addView, review: reviewView, prefs: prefsView };
  const v = views[state.view] ? state.view : 'home';
  const active = TAB_OF[v] || v;
  const badge = occurrences().filter(o => o.state === 'action').length;
  const noTabs = v === 'add' || v === 'review';
  const typing = document.activeElement?.hasAttribute?.('data-mapsearch');
  app.innerHTML = `
    ${state.error ? `<div class="banner error" role="alert">${esc(state.error)} <button class="link" data-act="dismiss">Dismiss</button></div>` : ''}
    ${state.busy ? `<div class="banner busy" role="status">${esc(state.busy)}</div>` : ''}
    <main class="v-${v} ${noTabs ? 'notabs' : ''}">${views[v]()}</main>
    ${state.toast ? `<div class="toast" role="status">${esc(state.toast)}</div>` : ''}
    ${v === 'home' ? `<a class="fab" href="#add" aria-label="Add">${icon('plus', 26)}</a>` : ''}
    ${noTabs ? '' : `<nav class="tabs">${TABS.map(([id, label, ic]) => `<a href="#${id}" class="${active === id ? 'on' : ''}" ${active === id ? 'aria-current="page"' : ''}><span class="ic">${icon(ic, 24)}${id === 'bills' && badge ? `<b class="badge">${badge}</b>` : ''}</span>${label}</a>`).join('')}</nav>`}`;
  enhanceCatSelects();
  if (v === 'map') { filterMap(); if (typing) { const i = app.querySelector('[data-mapsearch]'); i?.focus(); i?.setSelectionRange?.(i.value.length, i.value.length); } }
}
app.addEventListener('input', e => { if (e.target.hasAttribute?.('data-mapsearch')) { state.mapQ = e.target.value; filterMap(); } });

function loginView() {
  return `<main class="login"><div class="card"><h1>Our Household</h1><p class="muted">Sign in with the account set up for you.</p>
    <form data-form="login"><label>Email<input name="email" type="email" autocomplete="username" required></label>
    <label>Password<input name="password" type="password" autocomplete="current-password" required></label>
    <button class="primary wide">Sign in</button></form>${state.error ? `<p class="red">${esc(state.error)}</p>` : ''}</div></main>`;
}

// ---------- Home ----------
// Your own to-do score: today, and the average day this week, month and year so far.
function scoreCard() {
  const s = scores({ tasks: state.data.tasks, log: state.data.task_log, person: state.me.name, today: today() });
  const n = v => (v === null ? '–' : Math.round(v)), t = s.today;
  const cell = (label, x) => `<div><small>${label}</small><b>${n(x.score)}</b><small>${x.days ? `${x.days} day${x.days === 1 ? '' : 's'}` : 'no days yet'}</small></div>`;
  const line = (label, v, note) => `<div class="row sm"><span>${label}</span><span class="b">${v === null ? 'Nothing to score' : `${n(v)}${note}`}</span></div>`;
  return `<section class="card score">
    <div class="row"><h2>Your score today</h2><span class="big">${n(t.score)}${t.score === null ? '' : '<span class="muted md"> / 100</span>'}</span></div>
    <span class="bar"><i style="width:${n(t.score ?? 0)}%"></i></span>
    <div class="periods">${cell('This week', s.week)}${cell('This month', s.month)}${cell('This year', s.year)}</div>
    <details class="sm" data-open="score" ${state.open?.score ? 'open' : ''}><summary>How it adds up</summary>
      ${line(`Habits (${WEIGHTS.habits}%)`, t.habits, ' / 100')}${line(`To-dos (${WEIGHTS.todos}%)`, t.todos, ` / 100 · ${t.done} of ${t.due} done`)}
      <p class="muted">Habits score by how much of each daily goal you reach. To-dos score by how many you finish out of those due or overdue. If you only have one kind, it counts for everything.</p>
      <p class="muted">Week (from Monday), month and year are the average of your days so far, today included${s.year.since ? `. Counting since ${fmtShort(s.year.since)}` : ''}.</p></details>
  </section>`;
}
// Day-to-day money this budget month, by the same rules as To-dos: the same daily limit, with bills, rent, insurance and investing left out.
// daysIn counts up to the newest payment that's in, because statements arrive late and missing days aren't days without spending.
function dayToDay(cyc = thisCycle()) {
  const names = billNameSet(), days = daysBetweenISO(cyc.end, cyc.start) + 1;
  const paid = state.data.transactions.filter(t => t.date >= cyc.start && t.date <= today() && t.amount < 0);
  const last = paid.reduce((m, t) => (t.date > m ? t.date : m), '');
  return { days, last, daysIn: last ? daysBetweenISO(last, cyc.start) + 1 : 0, budget: dayLimit() * days,
    spent: paid.filter(t => isDaily(t, names)).reduce((s, t) => s - inDisp(t.amount, t.currency), 0) };
}
// Is this month's spending on track?
function paceLine(cyc, sum) {
  if (sum.left < 0) return '<div class="sm"><b class="red">Over plan</b></div>';
  const d = dayToDay(cyc), { last } = d, p = spendPace(d);
  if (p.status === 'none') return last ? '' : '<div class="sm muted">No payments in yet this month</div>';
  const [cls, text] = { ok: ['green', 'On track'], near: ['', 'A little ahead'], fast: ['amber', 'Spending fast'], over: ['red', 'Over day-to-day budget'] }[p.status];
  const pc = v => `${Math.round(v * 100)}%`;
  return `<div class="sm"><b class="${cls}">${text}</b> <span class="muted">· ${pc(p.used)} of day-to-day budget used, ${pc(p.gone)} of the month gone${daysBetweenISO(today(), last) > 1 ? ` (payments up to ${fmtShort(last)})` : ''}</span></div>`;
}
function homeView() {
  const now = new Date(), h = now.getHours();
  const greet = h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
  const action = occurrences().filter(o => o.state === 'action');
  const actionTotal = action.reduce((s, o) => s + inDisp(o.bill.amount, o.bill.currency), 0);
  const cyc = thisCycle();
  const sum = cycleSummary(cyc);
  const daysToPay = Math.round((D(addDays(cyc.end, 1)) - D(today())) / 86400000);
  const inv = investTotals();
  const tasks = plainTasks().filter(t => (!t.done && (!t.due_date || t.due_date <= today())) || (t.done && (t.done_at || '').slice(0, 10) === today())).slice(0, 4);
  const notif = 'Notification' in window && Notification.permission === 'default';
  return `
    <header class="top">
      <div><div class="muted sm">${now.toLocaleDateString('en-MY', { weekday: 'long', day: 'numeric', month: 'short' })}</div><h1>${greet}, ${esc(state.me.name)}</h1></div>
      <div class="row gap homebar">${curToggle('sm')}<a href="#prefs" class="avatars" aria-label="Settings">${people().map(p => `<span style="background:${personColor(p)}">${esc(initial(p))}</span>`).join('')}</a></div>
    </header>
    ${notif ? `<div class="banner">Get an alert when a bill needs funding. <button data-act="notify">Turn on</button></div>` : ''}
    ${action.length ? `<section class="alert">
      <div class="row"><h2>${action.length} bill${action.length > 1 ? 's need' : ' needs'} funding</h2><b>${F(actionTotal)}</b></div>
      ${action.map(o => `<div class="mini">
        <div><div class="b">${esc(o.bill.name)} · ${o.bill.variable ? '~' : ''}${money(o.bill.amount, o.bill.currency)}</div><div class="sm muted">Due ${fmtDate(o.due_date)}${acct(o.bill.account_id) ? ` · from ${esc(acct(o.bill.account_id).name)}` : ''}</div></div>
        <button class="primary" data-act="funded" data-bill="${o.bill.id}" data-due="${o.due_date}">Funded</button></div>`).join('')}
    </section>` : `<a class="card ok row" href="#bills"><span class="row gap">${icon('check', 20)}Nothing to fund in the next ${REMIND_DAYS} days</span>${icon('right', 16)}</a>`}
    ${scoreCard()}
    <a class="card link-card" href="#budget">
      <div class="row sm muted"><span>Left this month</span><span>${daysToPay} day${daysToPay === 1 ? '' : 's'} to payday</span></div>
      ${sum.plan ? `<div class="big">${F(sum.left, { decimals: 0 })} <span class="muted md">of ${F(sum.planIncome, { decimals: 0 })}</span></div>
      <div class="stack"><i style="width:${pct(sum.spent, sum.planIncome)}%;background:var(--brand)"></i><i style="width:${pct(sum.invested, sum.planIncome)}%;background:var(--blue)"></i></div>
      <div class="row sm muted wrap"><span>Spent ${F(sum.spent, { decimals: 0 })}</span><span>Invested ${F(sum.invested, { decimals: 0 })}</span></div>${paceLine(cyc, sum)}`
      : `<div class="big">Plan this month</div><div class="sm muted">Spent so far ${F(sum.spent, { decimals: 0 })}. Set income and limits to see what's left.</div>`}
    </a>
    <a class="card dark row" href="#invest">
      <div><div class="sm dim">Investments${inv.fam.length ? ' · with family' : ''}</div><div class="big2">${F(inv.total, { decimals: 0 })}</div>
      ${inv.fam.length ? `<div class="xs dim">${esc(inv.main || 'Yours')} ${F(inv.own, { decimals: 0 })} · ${inv.fam.map(([o, v]) => `${esc(o)} ${F(v, { decimals: 0 })}`).join(' · ')}</div>` : ''}</div>
      <div class="right"><div class="${inv.change >= 0 ? 'mint' : 'salmon'} b">${F(inv.change, { sign: true, decimals: 0 })}</div><div class="sm dim">since last update</div></div>
    </a>
    <section>
      <div class="row"><h2>Today</h2><a href="#todos" class="sm b">All to-dos</a></div>
      ${tasks.length ? tasks.map(taskItem).join('') : '<p class="empty">Nothing due today.</p>'}
    </section>`;
}

// ---------- Budget ----------
function budgetView() {
  const cyc = cycleAt();
  const sum = cycleSummary(cyc);
  const daysLeft = Math.max(0, Math.round((D(cyc.end) - D(today())) / 86400000) + 1);
  // The same daily limit as To-dos: day-to-day items only, so money still needed for bills and investing isn't offered as spendable.
  const perDay = state.cycleOffset === 0 ? dayLimit() : 0;
  // Up to the newest payment that's in, the same as Home's "On track".
  const { last: lastIn, daysIn, spent: dailySpent } = dayToDay(cyc);
  const pace = perDay && lastIn ? dayPace(perDay, daysIn, dailySpent) : 0;
  const hot = sum.cats.filter(c => c.limit && c.spent / c.limit > 0.85).sort((a, b) => b.spent / b.limit - a.spent / a.limit)[0];
  const txs = state.data.transactions.filter(t => t.date >= cyc.start && t.date <= cyc.end && t.kind !== 'transfer').sort((a, b) => b.date.localeCompare(a.date));
  return `
    <header class="top wrap"><h1>Budget</h1>${curToggle('sm')}<div class="row gap toplinks"><a class="b row" href="#actual">Budget vs actual</a><a class="b row" href="#map">Map</a><a class="b row" href="#compare">Compare</a><a class="b row" href="#insights">Insights${icon('right', 16)}</a></div></header>
    ${state.cycleOffset === 0 && unmappedCount() ? `<a class="card row sm maplink" href="#map"><span><b>${unmappedCount()} payee${unmappedCount() > 1 ? 's' : ''}</b> this month not mapped to your budget</span><span class="b">Map ${icon('right', 14)}</span></a>` : ''}
    <div class="cycle">
      <button data-act="cyc" data-d="-1" aria-label="Previous month">${icon('left', 18)}</button>
      <div><b>${fmtShort(cyc.start)} – ${fmtShort(cyc.end)}</b><div class="sm muted">Starts on the ${startDay()}${ord(startDay())} · <button class="link sm" data-act="start-day">change</button></div></div>
      <button data-act="cyc" data-d="1" aria-label="Next month">${icon('right', 18)}</button>
    </div>
    ${sum.plan ? `
    <section class="hero">
      <div class="sm dim">Left to spend</div>
      <div class="huge">${F(sum.left, { decimals: 0 })}</div>
      ${perDay ? `<div class="sm">Up to ${F(perDay, { decimals: 0 })} a day for day-to-day spending</div>
      <div class="xs dim">${!lastIn ? 'No payments in yet this month' : `${pace ? `${F(Math.abs(pace), { decimals: 0 })} ${pace > 0 ? 'under' : 'over'} that` : 'Right on that'}, with payments in up to ${fmtShort(lastIn)}`}. Bills, rent, insurance, subscriptions and investing aren't in the daily amount.</div>` : state.cycleOffset === 0 ? `<div class="sm dim">${daysLeft} day${daysLeft === 1 ? '' : 's'} left this month</div>` : ''}
      <div class="tri">
        <div><small>Income</small><b>${F(sum.planIncome, { decimals: 0 })}</b></div>
        <div><small>Invested</small><b>${F(sum.invested, { decimals: 0 })}</b></div>
        <div><small>Spent</small><b>${F(sum.spent, { decimals: 0 })}</b></div>
      </div>
    </section>
    ${ledgerCard(sum)}
    <section class="card">
      <div class="row"><h2>Expenses</h2><button class="link b" data-act="plan">Edit plan</button></div>
      ${catTable(sum)}
    </section>
    ${investInsCard(sum)}
    ${hot ? `<div class="tip">${hot ? `${esc(hot.name)} is at ${Math.round((hot.spent / hot.limit) * 100)}%${state.cycleOffset === 0 ? ` with ${daysLeft} days left` : ''}. ` : ''}</div>` : ''}
    ` : `<section class="card"><h2>Plan this month</h2><p class="muted">Set expected income, an investing goal and a limit per item, bills included (rent, car EMI…). The plan ledger (how much isn't planned yet) shows while you plan and here afterwards.</p>
      <button class="primary" data-act="plan">${lastPlan() ? 'Plan (copy last month)' : 'Start planning'}</button>
      <p class="sm muted">Spent so far: ${F(sum.spent)}</p></section>`}
    <section>
      <div class="row"><h2>Spending</h2><a class="chip" href="#add">${icon('plus', 14)} Add</a></div>
      ${txs.slice(0, 60).map(txRow).join('') || '<p class="empty">Nothing logged in this period yet. Import a statement or paste bank SMS from Add.</p>'}
      ${txs.length > 60 ? `<p class="sm muted">Showing 60 of ${txs.length}.</p>` : ''}
    </section>`;
}

// Plan ledger: income minus everything given a job (bills, budget items, investing) = not planned yet.
// Two master groups: Expenses (real spending) and Investments & insurance (money set aside).
const isInsurance = name => /insurance/i.test(String(name || ''));
// Budget items as a sortable table: name, budget, actual, share of the whole budget, share of all spending.
const CAT_SORTS = [['name', 'Item'], ['limit', 'Budget'], ['spent', 'Actual'], ['bpct', '% of budget'], ['spct', '% of spend']];
function catTable(sum, opts = {}) {
  const rows = sum.cats.filter(c => (c.limit || c.spent) && (opts.only ? opts.only(c) : !isInsurance(c.name)));
  if (!rows.length) return '';
  const totB = rows.reduce((a, c) => a + (c.limit || 0), 0), totS = rows.reduce((a, c) => a + (c.spent || 0), 0);
  const list = rows.map(c => ({ ...c, bpct: totB ? (c.limit || 0) / totB : 0, spct: totS ? (c.spent || 0) / totS : 0 }));
  const [key, dir] = (state.catSort || 'spent:desc').split(':');
  list.sort((a, b) => (key === 'name' ? a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) : (a[key] || 0) - (b[key] || 0)) * (dir === 'asc' ? 1 : -1));
  const n = v => mask(Math.round(v).toLocaleString('en-MY'));
  const pc = v => `${Math.round(v * 100)}%`;
  // Insurance is shown split into India and Malaysia payments underneath its row.
  const splitRows = c => {
    if (!/insurance/i.test(c.name)) return '';
    const sides = sum.bySide?.[catKey(c.name)] || {};
    return [['India', '🇮🇳'], ['Malaysia', '🇲🇾']].map(([k, f]) => { const x = sides[k] || { v: 0, raw: 0 }; return `<tr class="subrow tap" data-act="cat-tx" data-c="${esc(c.name)}"><td>${f} ${k}${k === 'India' && x.raw ? ` <small class="muted">${esc(fmt(x.raw, 'INR', { decimals: 0 }))}</small>` : ''}</td><td class="num muted">–</td><td class="num">${n(x.v)}</td><td class="num muted"></td><td class="num muted">${pc(totS ? x.v / totS : 0)}</td></tr>`; }).join('');
  };
  const th = ([k, l]) => `<th class="${k === 'name' ? '' : 'num'}"><button class="sortbtn ${key === k ? 'on' : ''}" data-act="cat-sort" data-k="${k}" aria-label="Sort by ${l}">${l}${key === k ? (dir === 'asc' ? ' ▲' : ' ▼') : ''}</button></th>`;
  return `<div class="tblwrap"><table class="cattbl"><thead><tr>${CAT_SORTS.map(th).join('')}</tr></thead><tbody>
    ${list.map(c => { const p = c.limit ? c.spent / c.limit : null; return `<tr class="tap" data-act="cat-tx" data-c="${esc(c.name)}" title="See the payments under ${esc(c.name)}">
      <td><span class="b5">${esc(c.name)}</span>${c.moved ? '<br><small class="muted">moved, not spent</small>' : ''}<div class="bar thin"><i style="width:${Math.min(100, (p ?? 1) * 100)}%" class="${p > 1 ? 'over' : p > 0.85 ? 'warn' : ''}"></i></div></td>
      <td class="num">${n(c.limit || 0)}</td><td class="num ${p > 1 && !c.moved ? 'red' : p > 0.85 && !c.moved ? 'amber' : ''}">${n(c.spent || 0)}</td><td class="num muted">${pc(c.bpct)}</td><td class="num muted">${pc(c.spct)}</td></tr>${splitRows(c)}`; }).join('')}
    </tbody><tfoot><tr><td class="b5">Total <small class="muted">${esc(disp() === 'INR' ? '₹' : 'RM')}</small></td><td class="num b5">${n(totB)}</td><td class="num b5">${n(totS)}</td><td class="num muted">100%</td><td class="num muted">100%</td></tr></tfoot></table></div>`;
}
// Investments & insurance as a small table: Malaysia / India / Total, actual against plan.
function investInsCard(sum) {
  const ins = sum.cats.filter(c => isInsurance(c.name) && (c.limit || c.spent));
  if (!ins.length && !sum.investTarget && !sum.invested) return '';
  const insSide = k => ins.reduce((a, c) => { const x = sum.bySide?.[catKey(c.name)]?.[k] || { v: 0, raw: 0 }; return { v: a.v + x.v, raw: a.raw + x.raw }; }, { v: 0, raw: 0 });
  const insPlan = ins.reduce((a, c) => a + (c.limit || 0), 0);
  const invIN = sum.invested - sum.investedMY, insMY = insSide('Malaysia'), insIN = insSide('India');
  const n = v => mask(Math.round(v).toLocaleString('en-MY'));
  const inr = v => v ? `<br><small class="muted">${esc(fmt(v, 'INR', { decimals: 0 }))}</small>` : '';
  const cell = (v, target, extra = '') => { const cls = target && v > target ? 'red' : ''; return `<td class="num"><span class="${cls}">${n(v)}</span>${target ? `<small class="muted"> / ${n(target)}</small>` : ''}${extra}</td>`; };
  const tot = { my: sum.investedMY + insMY.v, in: invIN + insIN.v };
  const noShare = !sum.indiaTarget && invIN > 0 && sum.investTarget;
  return `<section class="card"><div class="row"><h2>Investments &amp; insurance</h2><button class="link b" data-act="plan">Edit plan</button></div>
    <p class="xs muted">Money set aside for the future, kept apart from day-to-day expenses. Actual / plan in ${esc(disp() === 'INR' ? '₹' : 'RM')}; India also in ₹.</p>
    <div class="tblwrap"><table class="cattbl invtbl"><thead><tr><th></th><th class="num">🇲🇾 Malaysia</th><th class="num">🇮🇳 India</th><th class="num">Total</th></tr></thead><tbody>
      <tr class="tap" data-act="cat-tx" data-c="Investments"><td class="b5">Investment ›</td>${cell(sum.investedMY, sum.myTarget)}${cell(invIN, sum.indiaTarget, inr(sum.investedInr))}${cell(sum.investedMY + invIN, sum.investTarget)}</tr>
      ${ins.length ? `<tr class="tap" data-act="cat-tx" data-c="${esc(ins[0].name)}"><td class="b5">Insurance ›</td>${cell(insMY.v, 0)}${cell(insIN.v, 0, inr(insIN.raw))}${cell(insMY.v + insIN.v, insPlan)}</tr>` : ''}
    </tbody><tfoot><tr><td class="b5">Total</td><td class="num b5">${n(tot.my)}</td><td class="num b5">${n(tot.in)}</td><td class="num b5">${n(tot.my + tot.in)}${sum.investTarget + insPlan ? `<small class="muted"> / ${n(sum.investTarget + insPlan)}</small>` : ''}</td></tr></tfoot></table></div>
    ${noShare ? `<p class="xs amber">India is investing but your plan puts the whole investment budget in Malaysia. Set "Of which to India" in Edit plan.</p>` : ''}
    ${sum.sentIndia ? `<p class="xs muted">Sent to India via Instarem for investing: ${F(sum.sentIndia, { decimals: 0 })}</p>` : ''}</section>`;
}
// Investment card: one budget, Malaysia part and India part (sent via Instarem, then ₹ invested from ICICI).
function investBlock(sum) {
  if (!sum.investTarget && !sum.investedMY && !sum.sentIndia && !sum.investedInr) return '';
  // India counts what was actually invested from ICICI (₹, shown in your display currency); Instarem transfers are how it got there.
  const indiaDone = sum.invested - sum.investedMY;
  const done = sum.investedMY + indiaDone;
  const part = (label, flag, v, target, c, color, extra = '') => `<div class="cat tap sub" data-act="cat-tx" data-c="${c}" role="button" tabindex="0"><div class="row sm"><span>${flag} ${label} <span class="muted">›</span></span><span class="muted">${F(v, { decimals: 0 })}${target ? ` of ${F(target, { decimals: 0 })}` : ''}</span></div>
    <div class="bar thin"><i style="width:${pct(v, target || v || 1)}%;background:${color}"></i></div>${extra}</div>`;
  return `<div class="cat invblock"><div class="row sm"><span class="b5">Investment</span><span class="muted">${F(done, { decimals: 0 })}${sum.investTarget ? ` of ${F(sum.investTarget, { decimals: 0 })}` : ''}</span></div>
    <div class="bar"><i style="width:${pct(done, sum.investTarget || done || 1)}%;background:var(--blue)"></i></div>
    ${part('Malaysia', '🇲🇾', sum.investedMY, sum.myTarget, 'Investments', 'var(--blue)')}
    ${part('India', '🇮🇳', indiaDone, sum.indiaTarget, 'Investments', '#E08A2E', `<div class="xs muted">${sum.investedInr ? `${esc(fmt(sum.investedInr, 'INR', { decimals: 0 }))} invested from ICICI` : 'Nothing invested from ICICI yet'}${sum.sentIndia ? ` · ${F(sum.sentIndia, { decimals: 0 })} sent via Instarem` : ''}</div>`)}</div>`;
}
function ledgerLines({ income, cats, invest, india = 0, ins = 0 }) {
  const left = income - cats - invest - ins;
  return { left, html: `<div class="ledger">
    <div class="row"><span>Income</span><b>${F(income, { decimals: 0 })}</b></div>
    <div class="row muted"><span>− Expenses</span><span>${F(cats, { decimals: 0 })}</span></div>
    <div class="row muted"><span>− Investments & insurance${invest || ins ? ` <small>(investment ${F(invest, { decimals: 0 })}${india ? `: Malaysia ${F(invest - india, { decimals: 0 })}, India ${F(india, { decimals: 0 })}` : ''} · insurance ${F(ins, { decimals: 0 })})</small>` : ''}</span><span>${F(invest + ins, { decimals: 0 })}</span></div>
    <div class="row total ${left < 0 ? 'red' : left > 0 ? 'amber' : 'green'}"><span>${left < 0 ? 'Planned more than income' : left > 0 ? 'Not planned yet' : 'All of it is planned'}</span><b>${F(Math.abs(left), { decimals: 0 })}</b></div>
  </div>` };
}
function ledgerCard(sum) {
  const lim = c => convert(Number(c.limit) || 0, sum.plan.currency || 'MYR', disp());
  const cats = planItems(sum.plan).filter(c => !isInsurance(c.name)).reduce((s, c) => s + lim(c), 0);
  const ins = planItems(sum.plan).filter(c => isInsurance(c.name)).reduce((s, c) => s + lim(c), 0);
  const { left, html } = ledgerLines({ income: sum.planIncome, cats, invest: sum.investTarget, india: sum.indiaTarget, ins });
  return `<section class="card"><div class="row"><h2>Plan ledger</h2><button class="link b" data-act="plan">${left > 0 ? 'Plan the rest' : 'Edit plan'}</button></div>${html}
    ${left > 0 ? '<p class="xs muted">Give it a job: add to a budget item, raise investing, or add a "Savings" item.</p>' : left < 0 ? '<p class="xs muted">Lower some limits or the investing goal so the plan fits your income.</p>' : ''}</section>`;
}

function txRow(t) {
  const a = acct(t.account_id);
  const src = { sms: ' · SMS', screenshot: ' · screenshot', [AP]: ' · Apple Pay' }[t.source] || '';
  return `<button class="line" data-act="tx-edit" data-id="${t.id}">
    <span class="grow"><span class="b5">${esc(t.payee || maskText(t.description).slice(0, 40) || t.category)}</span><br>
    <small class="muted">${fmtShort(t.date)} · ${esc(t.category)}${a ? ` · ${esc(a.bank || a.name)}` : ''}${src}${t.by_name ? ` · ${esc(t.by_name)}` : ''}</small></span>
    <span class="amt ${t.amount > 0 ? 'green' : ''}">${t.amount > 0 ? '+' : ''}${money(Math.abs(t.amount), t.currency)}</span></button>`;
}

// ---------- Budget vs actual ----------
// One month, or the last six finished months added up. Months without a plan are left out: there is nothing to compare them with.
function monthActuals(cyc) {
  const sum = cycleSummary(cyc);
  const refunds = state.data.transactions.filter(t => t.date >= cyc.start && t.date <= cyc.end && t.kind === 'income' && t.category === 'Refunds' && t.amount > 0).reduce((s, t) => s + inDisp(t.amount, t.currency), 0);
  return { cyc, plan: sum.plan, cats: sum.cats, planIncome: sum.planIncome, income: sum.income - refunds, investTarget: sum.investTarget, invested: sum.invested };
}
function actualView() {
  const six = state.actMode === 'six';
  const seg = `<div class="seg">${[['one', 'One month'], ['six', 'Last 6 months']].map(([k, l]) => `<button class="${(six ? 'six' : 'one') === k ? 'on' : ''}" data-act="act-mode" data-m="${k}">${l}</button>`).join('')}</div>`;
  const head = `${back('budget', 'Budget')}<header class="top wrap"><h1>Budget vs actual</h1>${curToggle('sm')}</header>${seg}`;
  if (six) {
    const all = [-6, -5, -4, -3, -2, -1].map(i => monthActuals(cycleFor(today(), startDay(), i)));
    const months = all.filter(m => m.plan);
    if (!months.length) return `${head}<section class="card"><p class="muted">None of the last six months has a plan. Open an earlier month on Budget and set one to compare it.</p></section>`;
    return `${head}<p class="sm muted">${months.length === 6 ? 'The last six finished months added up.' : `${months.length} of the last six finished months ${months.length === 1 ? 'has' : 'have'} a plan. Only ${months.length === 1 ? 'that one is' : 'those are'} counted.`}</p>
      ${actualBody(months, false)}
      <section class="card"><h2>Expenses, month by month</h2><div class="tblwrap"><table class="cattbl still acttbl"><thead><tr><th>Month</th><th class="num">Budget</th><th class="num">Actual</th><th class="num">Difference</th></tr></thead><tbody>
      ${all.map(m => { const l = `${fmtShort(m.cyc.start)} – ${fmtShort(m.cyc.end)}`; if (!m.plan) return `<tr><td>${l}</td><td class="num muted" colspan="3">no plan</td></tr>`;
        const x = budgetVsActual([m], isInsurance).expenses; return `<tr><td>${l}</td>${actualCells(x, 'spend', false)}</tr>`; }).join('')}
      </tbody></table></div></section>`;
  }
  const cyc = cycleAt(), m = monthActuals(cyc), open = cyc.end >= today();
  const days = daysBetweenISO(cyc.end, cyc.start) + 1, day = daysBetweenISO(today(), cyc.start) + 1;
  return `${head}<div class="cycle"><button data-act="cyc" data-d="-1" aria-label="Previous month">${icon('left', 18)}</button>
      <div><b>${fmtShort(cyc.start)} – ${fmtShort(cyc.end)}</b><div class="sm muted">${day < 1 ? 'Not started' : open ? `Day ${day} of ${days}` : 'Finished'}</div></div>
      <button data-act="cyc" data-d="1" aria-label="Next month">${icon('right', 18)}</button></div>
    ${m.plan ? actualBody([m], open) : `<section class="card"><h2>No plan for this month</h2><p class="muted">Set one to see it against what you actually spent.</p><button class="primary" data-act="plan">${lastPlan() ? 'Plan (copy last month)' : 'Start planning'}</button></section>`}`;
}
// Budget, actual and the gap in words. Going over is only bad for spending; for income and investing it's extra.
function actualCells({ limit, spent }, kind, open) {
  const n = v => mask(Math.round(v).toLocaleString('en-MY')), gap = Math.round(limit) - Math.round(spent);
  const word = gap === 0 ? '' : kind === 'spend' ? (gap > 0 ? (open ? 'left' : 'under') : 'over') : gap < 0 ? 'extra' : open ? 'to go' : 'short';
  const cls = kind === 'spend' ? (gap < 0 ? 'red' : 'green') : gap < 0 ? 'green' : gap > 0 && !open ? 'red' : '';
  return `<td class="num">${n(limit)}</td><td class="num">${n(spent)}</td><td class="num ${cls}">${n(Math.abs(gap))}${word ? ` <small>${word}</small>` : ''}</td>`;
}
function actualBody(months, open) {
  const r = budgetVsActual(months, isInsurance), gap = r.expenses.limit - r.expenses.spent, over = r.items.filter(c => c.spent - c.limit >= 1);
  const tap = c => months.length === 1 ? `class="tap" data-act="cat-tx" data-c="${esc(c)}"` : '';
  const row = c => { const p = c.limit ? c.spent / c.limit : c.spent ? 2 : 0; return `<tr ${tap(c.name)}><td><span class="b5">${esc(c.name)}</span>${!c.limit ? '<br><small class="muted">not planned</small>' : c.moved ? '<br><small class="muted">moved, not spent</small>' : ''}<div class="bar thin"><i style="width:${Math.min(100, p * 100).toFixed(1)}%" class="${p > 1 ? 'over' : p > 0.85 ? 'warn' : ''}"></i></div></td>${actualCells(c, 'spend', open)}</tr>`; };
  const table = (first, body, foot = '') => `<div class="tblwrap"><table class="cattbl acttbl ${months.length === 1 ? '' : 'still'}"><thead><tr><th>${first}</th><th class="num">Budget</th><th class="num">Actual</th><th class="num">Difference</th></tr></thead><tbody>${body}</tbody>${foot}</table></div>`;
  return `<section class="hero"><div class="sm dim">Expenses against budget</div>
      <div class="huge">${F(Math.abs(gap), { decimals: 0 })} ${gap < 0 ? 'over' : open ? 'left' : 'under'}</div>
      <div class="sm dim">${F(r.expenses.spent, { decimals: 0 })} spent of ${F(r.expenses.limit, { decimals: 0 })}${over.length ? ` · ${over.length} item${over.length > 1 ? 's' : ''} over` : ' · nothing over'}</div></section>
    <section class="card"><div class="row"><h2>Expenses</h2><span class="xs muted">${disp() === 'INR' ? '₹' : 'RM'}, most over first</span></div>
      ${r.items.length ? table('Item', r.items.map(row).join(''), `<tfoot><tr><td class="b5">Total</td>${actualCells(r.expenses, 'spend', open)}</tr></tfoot>`) : '<p class="empty">No items planned or spent on.</p>'}</section>
    <section class="card"><h2>Income, investing and insurance</h2>
      ${table('', `<tr><td class="b5">Income</td>${actualCells(r.income, 'income', open)}</tr>
        <tr ${tap('Investments')}><td class="b5">Investment</td>${actualCells(r.invest, 'invest', open)}</tr>${r.insurance.map(row).join('')}`)}</section>`;
}

// ---------- Insights ----------
function insightsView() {
  const cyc = cycleAt();
  const months = [];
  for (let i = -5; i <= 0; i++) {
    const c = cycleAt(i);
    const total = spends().filter(t => t.date >= c.start && t.date <= c.end).reduce((s, t) => s - inDisp(t.amount, t.currency), 0);
    months.push({ total, label: D(c.end).toLocaleDateString('en-MY', { month: 'short' }) });
  }
  const max = Math.max(1, ...months.map(m => m.total));
  const elapsed = Math.round((Math.min(D(today()), D(cyc.end)) - D(cyc.start)) / 86400000);
  const prev = cycleAt(-1);
  const prevCut = state.cycleOffset === 0 ? addDays(prev.start, elapsed) : prev.end;
  const by = (from, to) => { const o = {}; for (const t of spends()) if (t.date >= from && t.date <= to) o[t.category] = (o[t.category] || 0) - inDisp(t.amount, t.currency); return o; };
  const now = by(cyc.start, cyc.end), then = by(prev.start, prevCut);
  const rows = Object.keys({ ...now, ...then }).map(k => ({ k, v: now[k] || 0, p: then[k] || 0 })).sort((a, b) => b.v - a.v).slice(0, 7);
  const big = rows.filter(r => r.p > 50 && r.v > 50).map(r => ({ ...r, ch: (r.v - r.p) / r.p })).sort((a, b) => Math.abs(b.ch) - Math.abs(a.ch))[0];
  const places = {}, who = {};
  for (const t of spends()) {
    if (t.date < cyc.start || t.date > cyc.end) continue;
    const v = -inDisp(t.amount, t.currency);
    const k = t.payee || t.category; places[k] = places[k] || { n: 0, v: 0 }; places[k].n++; places[k].v += v;
    const w = t.by_name || acct(t.account_id)?.owner || 'Shared'; who[w] = (who[w] || 0) + v;
  }
  const top = Object.entries(places).sort((a, b) => b[1].v - a[1].v).slice(0, 5);
  const whoTotal = Object.values(who).reduce((a, b) => a + b, 0) || 1;
  const past = months.slice(0, 5).filter(m => m.total);
  const avg = past.reduce((s, m) => s + m.total, 0) / Math.max(1, past.length);
  const days = Math.round((D(cyc.end) - D(cyc.start)) / 86400000) + 1;
  const pace = elapsed > 3 && state.cycleOffset === 0 ? (months[5].total / Math.max(1, elapsed)) * days : null;
  const short = v => F(v, { decimals: 0 }).replace(/(RM |₹)/, '');
  return `
    <div class="row">${back('budget', 'Budget')}${eyeBtn()}</div>
    <div class="sm muted">Insights · ${fmtShort(cyc.start)} – ${fmtShort(cyc.end)}${state.cycleOffset === 0 ? ' so far' : ''}</div>
    <h1 class="h1b">${big ? `${esc(big.k)} is ${big.ch >= 0 ? 'up' : 'down'} ${Math.abs(Math.round(big.ch * 100))}% on this point last month` : 'Where the money went'}</h1>
    <section class="card">
      <h2 class="sm muted">Spending each month, excluding transfers and investments</h2>
      <div class="cols">${months.map((m, i) => `<div class="colw"><span class="xs">${m.total >= 1000 ? mask((m.total / 1000).toFixed(1) + 'k') : short(m.total)}</span><i style="height:${Math.max(2, (m.total / max) * 90)}px" class="${i === 5 ? 'now' : ''}"></i><span class="xs muted">${m.label}</span></div>`).join('')}</div>
      ${pace ? `<p class="sm muted">At this pace this month ends near ${F(pace, { decimals: 0 })}, against a ${F(avg, { decimals: 0 })} monthly average.</p>` : ''}
    </section>
    <section class="card">
      <h2 class="sm muted">Versus ${state.cycleOffset === 0 ? 'same point ' : ''}last month</h2>
      ${rows.map(r => { const d = r.p ? (r.v - r.p) / r.p : null; return `<div class="row line3 sm"><span>${esc(r.k)}</span><span><b>${F(r.v, { decimals: 0 })}</b> <span class="delta ${d > 0 ? 'red' : 'green'}">${d === null ? 'new' : `${d > 0 ? '+' : ''}${Math.round(d * 100)}%`}</span></span></div>`; }).join('') || '<p class="empty">No spending yet.</p>'}
    </section>
    <div class="grid2">
      <section class="card sm"><h2 class="sm muted">Top places</h2>${top.map(([k, v]) => `<div>${esc(k)}${v.n > 1 ? ` ×${v.n}` : ''} · ${F(v.v, { decimals: 0 })}</div>`).join('') || '<div class="muted">None yet</div>'}</section>
      <section class="card sm"><h2 class="sm muted">Who paid</h2>
        <div class="stack">${Object.entries(who).map(([w, v]) => `<i style="width:${pct(v, whoTotal)}%;background:${personColor(w)}"></i>`).join('')}</div>
        ${Object.entries(who).map(([w, v]) => `<div>${esc(w)} ${F(v, { decimals: 0 })} · ${Math.round((v / whoTotal) * 100)}%</div>`).join('') || '<div class="muted">None yet</div>'}</section>
    </div>`;
}


// ---------- Compare: MTD, YTD, month by month ----------
// Totals for any date range, in the display currency.
function totals(from, to) {
  const r = { income: 0, spent: 0, bills: 0, invested: 0, byCat: {} };
  const billNames = new Set(state.data.bills.map(b => b.name.toLowerCase()));
  const hasCard = state.data.accounts.some(a => /card/i.test(a.bank || ''));
  for (const t of state.data.transactions) {
    if (t.date < from || t.date > to) continue;
    const v = inDisp(t.amount, t.currency);
    // A card payment counts as a bill only while card statements aren't imported; otherwise the card's own spending is counted.
    const namedBill = v < 0 && t.kind !== 'invest' && !(t.kind === 'transfer' && hasCard) && billNames.has((t.payee || '').toLowerCase());
    if (namedBill) { r.bills -= v; continue; }
    if (t.category === 'Refunds' && v > 0) { r.spent -= v; continue; } // refunds reduce spending, not income
    if (t.kind === 'income' && v > 0) r.income += v;
    else if (t.kind === 'invest' && v < 0) r.invested -= v;
    else if (t.kind === 'spend' && v < 0) {
      const isBill = /Rent|Insurance/.test(t.category || '');
      if (isBill) r.bills -= v; else { r.spent -= v; const c = t.category || 'Other'; r.byCat[c] = (r.byCat[c] || 0) - v; }
    }
  }
  for (const p of paidWithoutTx(from, to)) r.bills += p.v;
  r.out = r.spent + r.bills;
  r.saved = r.income - r.out - r.invested;
  r.rate = r.income > 0 ? (r.saved + r.invested) / r.income : null;
  return r;
}
// Investment portfolio value on a date, from the value history.
function portfolioOn(date) {
  let sum = 0;
  for (const i of state.data.investments) {
    const vals = state.data.investment_values.filter(v => v.investment_id === i.id && v.date <= date).sort((a, b) => a.date.localeCompare(b.date));
    const v = vals.length ? vals.at(-1).value : (i.value_date && i.value_date <= date ? i.value : null);
    if (v !== null && v !== undefined) sum += inDisp(v, i.currency);
  }
  return sum;
}
const pctCh = (a, b) => (b > 0 ? (a - b) / b : null);
const chip = (now, then, goodUp) => {
  const d = pctCh(now, then);
  if (d === null || !isFinite(d)) return '<span class="delta muted">–</span>';
  const good = goodUp ? d >= 0 : d <= 0;
  return `<span class="delta ${good ? 'green' : 'red'}">${d > 0 ? '+' : ''}${Math.round(d * 100)}%</span>`;
};
const K = v => { const a = Math.abs(v); const s = disp() === 'INR' ? (a >= 1e5 ? `${(a / 1e5).toFixed(1)}L` : a >= 1e3 ? `${(a / 1e3).toFixed(0)}k` : a.toFixed(0)) : (a >= 1e3 ? `${(a / 1e3).toFixed(1)}k` : a.toFixed(0)); return mask((v < 0 ? '-' : '') + s); };

function kpiRows(now, then, thenLabel) {
  const row = (label, a, b, goodUp, cls = '') => `<div class="kpi ${cls}"><span>${label}</span><b>${F(a, { decimals: 0 })}</b><span class="xs muted">${F(b, { decimals: 0 })}</span>${chip(a, b, goodUp)}</div>`;
  return `<div class="kpi head xs muted"><span></span><span>Now</span><span>${esc(thenLabel)}</span><span></span></div>
    ${row('Income', now.income, then.income, true)}
    ${row('Day-to-day spending', now.spent, then.spent, false)}
    ${row('Bills paid', now.bills, then.bills, false)}
    ${row('Invested', now.invested, then.invested, true)}
    ${row('Left over', now.saved, then.saved, true, 'strong')}
    <div class="kpi"><span>Saving rate</span><b>${now.rate === null ? '–' : Math.round(now.rate * 100) + '%'}</b><span class="xs muted">${then.rate === null ? '–' : Math.round(then.rate * 100) + '%'}</span><span></span></div>`;
}

function compareView() {
  const mode = state.cmp || 'mtd';
  const seg = `<div class="seg">${[['mtd', 'This month'], ['ytd', 'Year to date'], ['mom', 'Month by month']].map(([k, l]) => `<button class="${mode === k ? 'on' : ''}" data-act="cmp" data-m="${k}">${l}</button>`).join('')}</div>`;
  const head = `${back('budget', 'Budget')}<header class="top"><h1>Compare</h1>${curToggle('sm')}</header>${seg}`;
  return head + (mode === 'ytd' ? ytdBody() : mode === 'mom' ? momBody() : mtdBody());
}

function mtdBody() {
  const cyc = thisCycle(), prev = cycleFor(today(), startDay(), -1);
  const elapsed = Math.round((D(today()) - D(cyc.start)) / 86400000);
  const prevCut = addDays(prev.start, elapsed);
  const now = totals(cyc.start, today()), then = totals(prev.start, prevCut);
  const sum = cycleSummary(cyc);
  const days = Math.round((D(cyc.end) - D(cyc.start)) / 86400000) + 1;
  const through = (elapsed + 1) / days;
  const pv0 = portfolioOn(addDays(cyc.start, -1)), pv1 = portfolioOn(today());
  const cats = sum.cats.filter(c => c.limit || (c.spent && !/Rent|Insurance|Credit card/.test(c.name))).sort((a, b) => (b.spent / (b.limit || 1)) - (a.spent / (a.limit || 1)));
  return `
    <section class="hero">
      <div class="sm dim">Month to date · ${fmtShort(cyc.start)} – ${fmtShort(today())} · day ${elapsed + 1} of ${days}</div>
      <div class="huge">${F(now.out, { decimals: 0 })}</div>
      <div class="sm dim">spent including bills, against ${F(then.out, { decimals: 0 })} by this day last month</div>
      <div class="pace"><i style="width:${(through * 100).toFixed(1)}%"></i><b style="left:${Math.min(100, sum.planIncome ? (now.out / sum.planIncome) * 100 : 0).toFixed(1)}%"></b></div>
      <div class="xs dim">Bar: how far through the month. Marker: share of income spent.</div>
    </section>
    <section class="card">${kpiRows(now, then, 'Last month')}</section>
    ${sum.plan ? `<section class="card"><div class="row"><h2>Budget vs actual</h2><span class="xs muted">${Math.round(through * 100)}% of month gone</span></div>
      ${cats.map(c => { const p = c.limit ? c.spent / c.limit : null; return `<div class="cat"><div class="row sm"><span class="b5">${esc(c.name)}</span><span>${F(c.spent, { decimals: 0 })} <span class="muted">/ ${F(c.limit, { decimals: 0 })}</span> ${p === null ? '<span class="pill">no plan</span>' : `<span class="delta ${p > through + 0.1 ? 'red' : 'green'}">${Math.round(p * 100)}%</span>`}</span></div>
        <div class="bar mark"><i style="width:${Math.min(100, (p ?? 1) * 100)}%" class="${p > 1 ? 'over' : p > through + 0.1 ? 'warn' : ''}"></i><b style="left:${(through * 100).toFixed(1)}%"></b></div></div>`; }).join('')}
      <p class="xs muted">The line in each bar is where you'd be if spending evenly through the month.</p></section>` : `<section class="card"><p class="muted">Set this month's plan on Budget to see budget vs actual.</p></section>`}
    <section class="card row"><span><span class="sm muted">Investments this month</span><br><b class="big2">${F(pv1 - pv0, { sign: true, decimals: 0 })}</b></span><span class="right sm muted">Invested ${F(now.invested, { decimals: 0 })}${sum.investTarget ? ` of ${F(sum.investTarget, { decimals: 0 })}` : ''}<br>Portfolio ${F(pv1, { decimals: 0 })}</span></section>`;
}

function ytdBody() {
  // Year to date in budget months: from the budget month that contains 1 January.
  const y = today().slice(0, 4), start = cycleFor(`${y}-01-01`, startDay()).start;
  const lyStart = cycleFor(`${+y - 1}-01-01`, startDay()).start, lyCut = `${+y - 1}${today().slice(4)}`;
  const now = totals(start, today()), then = totals(lyStart, lyCut);
  const hasLy = state.data.transactions.some(t => t.date >= lyStart && t.date <= lyCut);
  const months = [];
  for (let c = cycleFor(start, startDay()); c.start <= today(); c = cycleFor(addDays(c.end, 1), startDay())) {
    months.push({ label: D(c.end).toLocaleDateString('en-MY', { month: 'short' }), ...totals(c.start, c.end < today() ? c.end : today()) });
  }
  const max = Math.max(1, ...months.map(m => Math.max(m.income, m.out + m.invested)));
  const n = months.filter(m => m.income || m.out).length || 1;
  const cats = Object.entries(now.byCat).sort((a, b) => b[1] - a[1]).slice(0, 8);
  const catTotal = cats.reduce((s, [, v]) => s + v, 0) || 1;
  const firstVal = state.data.investment_values.map(v => v.date).sort()[0];
  const base = firstVal && firstVal > start ? firstVal : addDays(start, -1);
  const pv0 = portfolioOn(base), pv1 = portfolioOn(today());
  return `
    <section class="hero">
      <div class="sm dim">Year to date · ${fmtShort(start)} – ${fmtShort(today())} (budget months)</div>
      <div class="huge">${F(now.saved + now.invested, { decimals: 0 })}</div>
      <div class="sm dim">kept or invested · ${now.rate === null ? '' : `${Math.round(now.rate * 100)}% of income`}</div>
      <div class="tri"><div><small>Income</small><b>${F(now.income, { decimals: 0 })}</b></div><div><small>Spent + bills</small><b>${F(now.out, { decimals: 0 })}</b></div><div><small>Invested</small><b>${F(now.invested, { decimals: 0 })}</b></div></div>
    </section>
    <section class="card"><h2 class="sm muted">Each month: income vs where it went</h2>
      <div class="cols two">${months.map(m => `<div class="colw"><span class="xs">${K(m.income - m.out - m.invested)}</span><span class="pairbar"><i class="inc" style="height:${Math.max(2, (m.income / max) * 100)}px"></i><i class="outs" style="height:${Math.max(2, ((m.out + m.invested) / max) * 100)}px"><em style="height:${(m.out + m.invested) ? (m.invested / (m.out + m.invested)) * 100 : 0}%"></em></i></span><span class="xs muted">${m.label}</span></div>`).join('')}</div>
      <div class="legend"><span><i style="background:#CFE3DB"></i>Income</span><span><i style="background:var(--slate)"></i>Spent + bills</span><span><i style="background:var(--blue)"></i>Invested</span><span>Number on top: left over</span></div>
      <p class="sm muted">Monthly average: income ${F(now.income / n, { decimals: 0 })}, spending ${F(now.out / n, { decimals: 0 })}, investing ${F(now.invested / n, { decimals: 0 })}.</p></section>
    ${hasLy ? `<section class="card">${kpiRows(now, then, `${+y - 1} same point`)}</section>` : ''}
    <section class="card"><h2 class="sm muted">Day-to-day spending by category, ${y}</h2>
      ${cats.map(([k, v]) => `<div class="cat"><div class="row sm"><span class="b5">${esc(k)}</span><span>${F(v, { decimals: 0 })} <span class="muted">· ${F(v / n, { decimals: 0 })}/mo</span></span></div><div class="bar"><i style="width:${pct(v, cats[0][1])}%"></i></div></div>`).join('') || '<p class="empty">No spending yet this year.</p>'}
      ${cats.length ? `<p class="xs muted">Top ${cats.length} categories, ${F(catTotal, { decimals: 0 })} in all. Bills are counted separately: ${F(now.bills, { decimals: 0 })}.</p>` : ''}</section>
    <section class="card row"><span><span class="sm muted">Investments since ${fmtShort(base === addDays(start, -1) ? start : base)}</span><br><b class="big2">${F(pv1 - pv0, { sign: true, decimals: 0 })}</b></span><span class="right sm muted">${pv0 ? `${chip(pv1, pv0, true)}<br>` : ''}Portfolio ${F(pv1, { decimals: 0 })}<br>of which you put in ${F(now.invested, { decimals: 0 })}</span></section>`;
}

function momBody() {
  const cols = [];
  for (let i = -5; i <= 0; i++) {
    const c = cycleFor(today(), startDay(), i);
    const to = c.end < today() ? c.end : today();
    const t = totals(c.start, to);
    const plan = planFor(c.start);
    const pc = plan?.currency || 'MYR';
    const planned = plan ? planItems(plan).reduce((s, x) => s + convert(x.limit || 0, pc, disp()), 0) : null;
    cols.push({ label: D(c.end).toLocaleDateString('en-MY', { month: 'short' }), cur: i === 0, ...t, planned, pv: portfolioOn(to), pv0: portfolioOn(addDays(c.start, -1)) });
  }
  const cats = [...new Set(cols.flatMap(c => Object.keys(c.byCat)))].map(k => ({ k, tot: cols.reduce((s, c) => s + (c.byCat[k] || 0), 0) })).sort((a, b) => b.tot - a.tot).slice(0, 8).map(x => x.k);
  const cell = (v, prev, goodUp, cur) => `<td class="${cur ? 'cur' : ''}">${K(v)}${prev !== undefined && prev > 0 && Math.abs((v - prev) / prev) >= 0.15 ? `<i class="${(v > prev) === goodUp ? 'up' : 'dn'}">${v > prev ? '▲' : '▼'}</i>` : ''}</td>`;
  const line = (label, key, goodUp, cls = '') => `<tr class="${cls}"><th>${label}</th>${cols.map((c, i) => cell(c[key] ?? 0, i ? cols[i - 1][key] : undefined, goodUp, c.cur)).join('')}</tr>`;
  return `
    <p class="sm muted">Each column is one budget month (starting on the ${startDay()}${ord(startDay())}). Amounts in ${disp()}, ▲▼ marks a change of 15% or more. This month is so far.</p>
    <div class="card flush tablewrap"><table class="mom">
      <thead><tr><th></th>${cols.map(c => `<th class="${c.cur ? 'cur' : ''}">${c.label}</th>`).join('')}</tr></thead>
      <tbody>
        ${line('Income', 'income', true)}
        ${line('Day-to-day', 'spent', false)}
        <tr class="sub"><th>Budget</th>${cols.map(c => `<td class="${c.cur ? 'cur' : ''}">${c.planned === null ? '–' : K(c.planned)}</td>`).join('')}</tr>
        <tr class="sub"><th>vs budget</th>${cols.map(c => c.planned ? `<td class="${c.cur ? 'cur ' : ''}${c.spent > c.planned ? 'red' : 'green'}">${Math.round((c.spent / c.planned) * 100)}%</td>` : `<td class="${c.cur ? 'cur' : ''}">–</td>`).join('')}</tr>
        ${line('Bills', 'bills', false)}
        ${line('Invested', 'invested', true)}
        ${line('Left over', 'saved', true, 'strong')}
        <tr><th>Saving rate</th>${cols.map(c => `<td class="${c.cur ? 'cur' : ''}">${c.rate === null ? '–' : Math.round(c.rate * 100) + '%'}</td>`).join('')}</tr>
        <tr class="sec"><th colspan="${cols.length + 1}">Investments</th></tr>
        <tr><th>Portfolio</th>${cols.map(c => `<td class="${c.cur ? 'cur' : ''}">${K(c.pv)}</td>`).join('')}</tr>
        <tr><th>Change</th>${cols.map(c => `<td class="${c.cur ? 'cur ' : ''}${c.pv - c.pv0 >= 0 ? 'green' : 'red'}">${c.pv0 ? (c.pv - c.pv0 >= 0 && !amountsHidden() ? '+' : '') + K(c.pv - c.pv0) : '–'}</td>`).join('')}</tr>
        <tr class="sec"><th colspan="${cols.length + 1}">Categories</th></tr>
        ${cats.map(k => `<tr><th>${esc(k)}</th>${cols.map((c, i) => cell(c.byCat[k] || 0, i ? cols[i - 1].byCat[k] || 0 : undefined, false, c.cur)).join('')}</tr>`).join('')}
      </tbody></table></div>`;
}

// ---------- Bills ----------
function occCard(o) {
  const b = o.bill, ev = o.event, a = acct(b.account_id);
  const who = ev?.by_name ? ` by ${esc(ev.by_name)}` : '';
  const amt = `${b.variable ? '~' : ''}${money(b.amount, b.currency)}`;
  const sub = `${fmtDate(o.due_date)}${a ? ` · ${esc(a.name)}` : ''}${b.variable ? ' · varies' : ''}`;
  if (o.state === 'action') return `<div class="card occ action">
    <div class="row"><b>${esc(b.name)}</b><b class="amt">${amt}</b></div>
    <div class="row sm muted"><span>${sub}</span><span class="pill red">${o.daysLeft < 0 ? `${-o.daysLeft}d overdue` : o.daysLeft === 0 ? 'today' : `in ${o.daysLeft} day${o.daysLeft > 1 ? 's' : ''}`}</span></div>
    <div class="actions"><button class="primary grow" data-act="funded" data-bill="${b.id}" data-due="${o.due_date}">Account funded</button><button data-act="paid" data-bill="${b.id}" data-due="${o.due_date}">Paid</button></div></div>`;
  const pill = { funded: `<span class="pill green">Funded${who}</span>`, paid: `<span class="pill">Paid${who}</span>`, skipped: '<span class="pill">Skipped</span>' }[o.state] || `<span class="xs muted">${relativeDay(o.daysLeft)}</span>`;
  return `<div class="line2 occ ${o.state}">
    <div class="row gap grow">${bankTag(a)}<div><b>${esc(b.name)}</b><div class="sm muted">${sub}</div></div></div>
    <div class="right"><b>${amt}</b><div>${pill}</div>
    <div>${o.state === 'upcoming' ? `<button class="link xs" data-act="funded" data-bill="${b.id}" data-due="${o.due_date}">Mark funded</button>` : ''}${o.state === 'funded' ? `<button class="link xs" data-act="paid" data-bill="${b.id}" data-due="${o.due_date}">Paid</button>` : ''}${ev ? `<button class="link xs" data-act="undo-event" data-id="${ev.id}">Undo</button>` : ''}</div></div></div>`;
}

function billsView() {
  const occ = occurrences();
  const action = occ.filter(o => o.state === 'action');
  const rest = occ.filter(o => o.state !== 'action' && o.daysLeft >= 0);
  const total = action.reduce((s, o) => s + inDisp(o.bill.amount, o.bill.currency), 0);
  return `
    <header class="top"><div><h1>Bills</h1><div class="sm muted">Red ${REMIND_DAYS} days before it's due, until someone taps Account funded</div></div>${curToggle('sm')}</header>
    ${next30Card()}
    ${action.length ? `<h2 class="red">Fund now · ${F(total)}</h2>${action.map(occCard).join('')}` : ''}
    <div class="row"><h2>Coming up</h2><span class="row gap"><button class="chip" data-act="bill-new">${icon('plus', 14)} Bill</button><button class="chip" data-act="ics">${icon('cal', 14)} Calendar</button></span></div>
    <div class="card flush">${rest.map(occCard).join('') || '<p class="empty pad">No bills yet. Add your bank statements from a computer and repeating bills are suggested here.</p>'}</div>
    <details class="allbills"><summary><h2>All bills (${state.data.bills.length})</h2></summary>
      ${state.data.bills.slice().sort((a, b) => a.name.localeCompare(b.name)).map(b => `<button class="line" data-act="bill-edit" data-id="${b.id}"><span class="grow"><span class="b5">${esc(b.name)}</span>${b.active === false ? ' <span class="pill">paused</span>' : ''}<br><small class="muted">${freqLabel(b)}${acct(b.account_id) ? ` · ${esc(acct(b.account_id).name)}` : ''}</small></span><span class="amt">${b.variable ? '~' : ''}${money(b.amount, b.currency)}</span></button>`).join('') || '<p class="empty">None yet.</p>'}
    </details>`;
}
// Everything due in the next 30 days: total, how much each account needs, and a dated list.
function next30Card() {
  const end = addDays(today(), 30);
  const occ = billOccurrences(state.data.bills.filter(b => b.active !== false), state.data.bill_events, today(), { aheadDays: 31, lookbackDays: 0 })
    .filter(o => o.due_date >= today() && o.due_date <= end && o.state !== 'paid' && o.state !== 'skipped').sort((a, b) => a.due_date.localeCompare(b.due_date));
  if (!state.data.bills.length) return '';
  const total = occ.reduce((s, o) => s + inDisp(o.bill.amount, o.bill.currency), 0);
  const byAcct = {};
  for (const o of occ) { const a = acct(o.bill.account_id); const k = `${a ? a.name : 'Account not set'}|${o.bill.currency}`; const x = byAcct[k] = byAcct[k] || { cur: o.bill.currency, v: 0 }; x.v += Number(o.bill.amount) || 0; }
  const weeks = [0, 1, 2, 3].map(w => { const f = addDays(today(), w * 7 + (w ? 1 : 0)), t = addDays(today(), w * 7 + 7 + (w === 3 ? 2 : 0)); return { f, t, v: occ.filter(o => o.due_date >= f && o.due_date <= t).reduce((s, o) => s + inDisp(o.bill.amount, o.bill.currency), 0) }; });
  const max = Math.max(1, ...weeks.map(w => w.v));
  return `<section class="card next30"><div class="row"><h2>Next 30 days</h2><b>${F(total, { decimals: 0 })}</b></div>
    <p class="xs muted">${occ.length} payment${occ.length === 1 ? '' : 's'} due by ${esc(fmtShort(end))}, from your bills</p>
    <div class="wk" role="img" aria-label="${esc(weeks.map((w, i) => `Week ${i + 1}: ${fmt(w.v, disp(), { decimals: 0 })}`).join(', '))}">${weeks.map((w, i) => `<span><i style="height:${Math.max(3, (w.v / max) * 44).toFixed(0)}px" title="${esc(fmtShort(w.f))}–${esc(fmtShort(w.t))}: ${esc(fmt(w.v, disp(), { decimals: 0 }))}"></i><small class="xs muted">${i === 0 ? 'This wk' : `Wk ${i + 1}`}</small><small class="xs">${esc(shortAmt(w.v))}</small></span>`).join('')}</div>
    ${Object.keys(byAcct).length ? `<h3 class="sm">Needed in each account</h3>${Object.entries(byAcct).map(([n, x]) => `<div class="row sm"><span>${esc(n.split('|')[0])}</span><b>${money(x.v, x.cur)}</b></div>`).join('')}` : ''}
    <details><summary class="sm b">See each payment</summary>${occ.map(o => `<button class="line" data-act="bill-edit" data-id="${o.bill.id}"><span class="grow"><span class="b5">${esc(o.bill.name)}</span><br><small class="muted">${esc(fmtShort(o.due_date))} · in ${o.daysLeft} day${o.daysLeft === 1 ? '' : 's'}${acct(o.bill.account_id) ? ` · ${esc(acct(o.bill.account_id).name)}` : ''}</small></span><span class="amt">${o.bill.variable ? '~' : ''}${money(o.bill.amount, o.bill.currency)}</span></button>`).join('') || '<p class="sm muted">Nothing due.</p>'}</details></section>`;
}
function freqLabel(b) {
  if (b.frequency === 'once') return `Once on ${fmtDate(b.start_date)}`;
  if (b.frequency === 'yearly') return `Yearly on ${fmtShort(b.start_date)}`;
  if (b.frequency === 'half-yearly') return `Every 6 months from ${fmtShort(b.start_date)}`;
  if (b.frequency === 'quarterly') return `Every 3 months from ${fmtShort(b.start_date)}`;
  const d = D(b.start_date).getDate();
  return `Monthly on the ${d}${ord(d)}`;
}

// ---------- Invest ----------
const INV_TYPES = ['EPF', 'ASB / ASNB', 'Stocks (Malaysia)', 'Stocks & ETFs (US)', 'Mutual funds (India)', 'PPF', 'Fixed deposit', 'Gold', 'Insurance savings', 'Other'];
const INV_COLORS = ['#1F5C4D', '#2F6BD8', '#C98A00', '#8A93A6', '#D9472B', '#6A4FB3', '#2B8A9E', '#B08D2E', '#5E6661', '#A9AFAB'];
const invColor = k => INV_COLORS[Math.max(0, INV_TYPES.indexOf(k))];
// Your own investments only: Tripti/Ryka rows from the sheet are shown as Family on Invest and left out of the total.
function invSplit() {
  const all = state.data.investments;
  const main = mainOwner(all.filter(i => i.sheet_key));
  const isMain = i => !i.sheet_key || (i.owner ?? '') === main;
  const fam = {};
  for (const i of all) if (!isMain(i)) fam[i.owner || 'Family'] = (fam[i.owner || 'Family'] || 0) + inDisp(i.value, i.currency);
  return { main, mine: all.filter(isMain), fam: Object.entries(fam).sort((a, b) => b[1] - a[1]) };
}
// Home shows the household total (yours + family) and calls out the family part.
function investTotals() {
  const { main, mine, fam } = invSplit();
  let own = 0, prev = 0;
  for (const i of mine) { own += inDisp(i.value, i.currency); prev += inDisp(i.prev_value ?? i.value, i.currency); }
  const famTotal = fam.reduce((s, [, v]) => s + v, 0);
  return { total: own + famTotal, own, main, fam, change: own - prev };
}
// ---------- Google Sheet + Gmail reminders ----------
// The sheet link is kept in the shared data (a 'setting' row in suggestions) so every phone and browser has it.
const SHEET_KEY = 'setting|sheet';
const sheetRow = () => (state.data.suggestions || []).find(r => r.key === SHEET_KEY);
function sheetConf() {
  const r = sheetRow(), s = settings();
  return r ? { url: r.link || '', token: r.subject || '', at: r.source || s.sheetAt || null } : { url: s.sheetUrl || '', token: s.sheetToken || '', at: s.sheetAt || null };
}
async function saveSheetConf(patch) {
  const c = { ...sheetConf(), ...patch };
  saveSettings({ sheetUrl: c.url, sheetToken: c.token, sheetAt: c.at });
  const row = { link: c.url, subject: c.token, source: c.at };
  const r = sheetRow();
  try {
    if (r) await store.update('suggestions', r.id, row);
    else await store.insertMany('suggestions', [{ key: SHEET_KEY, kind: 'setting', status: 'setting', name: 'Google Sheet link', ...row }]);
  } catch (e) { // stays on this device only
    console.warn('Sheet link not shared', e);
    if (!state.sheetShareWarned) { state.sheetShareWarned = true; toast(`Sheet link saved on this device only: ${e.message || e}`); }
  }
}
const sheetLinked = () => !!(sheetConf().url && sheetConf().token);
async function syncSheet({ quiet = false } = {}) {
  if (state.sheetBusy) return;
  if (!sheetLinked()) { if (!quiet) { location.hash = '#prefs'; toast('Add your sheet link first'); } return; }
  state.sheetBusy = true; render();
  try {
    const data = await fetchSheet(sheetConf().url, sheetConf().token);
    const msgs = [];
    if (data.investments) {
      const { items, skipped } = sheetToInvestments(data.investments);
      const r = await applySheet(store, state.data, items, today());
      msgs.push(`${items.length} investments${r.added || r.changed || r.removed ? ` (${[r.added && `${r.added} new`, r.changed && `${r.changed} updated`, r.removed && `${r.removed} removed`].filter(Boolean).join(', ')})` : ''}`);
      if (skipped.length) msgs.push(`skipped ${skipped.join(', ')}`);
    } else if (data.investmentsError) msgs.push(`Investments: ${data.investmentsError}`);
    if (data.suggestions) {
      const rows = suggestionRows(data.suggestions);
      // Reminders for a bill you already have under the same name don't need asking about.
      const known = new Set(state.data.bills.map(b => b.name.toLowerCase()));
      for (const r of rows) if (known.has(r.name.toLowerCase())) r.status = 'known';
      if (rows.length) await store.insertMany('suggestions', rows);
    } else if (data.mailError) msgs.push(`Gmail: ${data.mailError}`);
    await saveSheetConf({ at: new Date().toISOString() });
    state.sheetBusy = false;
    state.sugShown = false;
    await refresh();
    if (!quiet) toast(`Read ${msgs.join('; ')}`);
  } catch (e) {
    state.sheetBusy = false;
    if (!quiet) { state.error = e.message || String(e); }
    render();
  }
}
// Read the sheet and Gmail by itself at most every 12 hours.
function autoSheet() {
  if (!sheetLinked() || state.autoSheetDone) return;
  state.autoSheetDone = true;
  const at = sheetConf().at;
  if (!at || Date.now() - new Date(at).getTime() > 12 * 3600e3) syncSheet({ quiet: true });
}
const pendingSuggestions = () => (state.data.suggestions || []).filter(s => s.status === 'new').sort((a, b) => (a.due_date || '').localeCompare(b.due_date || ''));
function showSuggestions() {
  if (state.sugShown || document.querySelector('dialog[open]')) return;
  const list = pendingSuggestions();
  if (!list.length) return;
  state.sugShown = true;
  suggestionDialog(list[0], list.length);
}
function suggestionDialog(sg, total) {
  const match = matchingBill(sg, state.data.bills);
  const freq = sg.frequency === 'half-yearly' ? 'every 6 months' : sg.frequency === 'quarterly' ? 'every 3 months' : sg.frequency;
  const next = () => { const rest = pendingSuggestions().filter(x => x.id !== sg.id); if (rest.length) suggestionDialog(rest[0], rest.length); };
  const mark = status => store.update('suggestions', sg.id, { status });
  openDialog(() => `<h2>Found in your email</h2>
    ${total > 1 ? `<p class="xs muted">1 of ${total}</p>` : ''}
    <div class="card"><b>${esc(sg.name)}</b><br>
      <span class="big">${sg.amount ? esc(fmt(sg.amount, sg.currency)) : 'Amount not in the email'}</span><br>
      <small class="muted">Due ${esc(fmtDate(sg.due_date))}${sg.due_date < today() ? ' (already passed)' : ''} · ${esc(freq)}${sg.category ? ` · ${esc(sg.category)}` : ''}</small></div>
    ${sg.subject ? `<p class="sm muted">${esc(sg.source || '')}: “${esc(maskText(sg.subject))}”${sg.link ? ` <a href="${esc(sg.link)}" target="_blank" rel="noopener">Open email</a>` : ''}</p>` : ''}
    ${match ? `<p class="sm">This may be your bill <b>${esc(match.name)}</b> (${esc(fmt(match.amount, match.currency))}). Ignore it if it's the same one.</p>` : ''}
    <div class="actions wrap"><button class="primary" value="add">Add to Bills</button><button value="edit">Edit first</button><button value="ignore">Ignore</button><button value="cancel" formnovalidate>Later</button></div>`,
  async btn => {
    if (btn === 'ignore') { await mark('ignored'); return next(); }
    const row = { name: sg.name, amount: sg.amount, currency: sg.currency, variable: sg.amount === null, frequency: sg.frequency || 'monthly', start_date: sg.due_date, account_id: null, active: true, notes: `From email: ${sg.subject || sg.source || ''}`.trim() };
    if (sg.category) row.category = sg.category;
    if (btn === 'add') { await withoutMissingCategory(row, x => store.insert('bills', x)); await mark('added'); toast(`${sg.name} added to Bills`); return next(); }
    if (btn === 'edit') billDialog(row, async () => { await mark('added'); next(); });
  });
}

// Indian-style short amounts for chart labels: ₹1.81 Cr, ₹45.5 L; RM 12.3k.
function shortAmt(v, cur = disp()) {
  if (amountsHidden()) return fmt(v, cur);
  const a = Math.abs(v), sgn = v < 0 ? '-' : '';
  if (cur === 'INR') return a >= 1e7 ? `${sgn}₹${(a / 1e7).toFixed(2)} Cr` : a >= 1e5 ? `${sgn}₹${(a / 1e5).toFixed(1)} L` : `${sgn}₹${Math.round(a).toLocaleString('en-IN')}`;
  return a >= 1e6 ? `${sgn}RM ${(a / 1e6).toFixed(2)}M` : a >= 1e3 ? `${sgn}RM ${(a / 1e3).toFixed(1)}k` : `${sgn}RM ${Math.round(a)}`;
}
// India or Malaysia: saved from the sheet; for older rows and ones added by hand, worked out the same way.
const invCountry = i => i.country || countryOf({ type: i.type || i.name, platform: i.notes || '', myr: i.currency === 'MYR' ? 1 : null });
// Your own names for sheet types and platforms (shared between devices, kept on every refresh).
const invNames = () => settings().invNames || {};
const invLabel = k => invNames()[k] || k;
const COUNTRIES = [{ c: 'India', color: '#E08A2E' }, { c: 'Malaysia', color: '#2F6BD8' }];
function investView() {
  const all = state.data.investments;
  const main = mainOwner(all.filter(i => i.sheet_key));
  const isMain = i => !i.sheet_key ? true : (i.owner ?? '') === main;
  const mineAll = all.filter(isMain), family = all.filter(i => !isMain(i));
  const cf = state.invCountry || '';
  const mine = cf ? mineAll.filter(i => invCountry(i) === cf) : mineAll;
  const val = i => inDisp(i.value, i.currency);
  const total = mineAll.reduce((s, i) => s + val(i), 0);
  const totalInr = mineAll.reduce((s, i) => s + convert(i.value, i.currency, 'INR'), 0);
  // Same as the sheet: money put in = the INR column (ESOPs count as 0), gain = total value minus that.
  const cost = mineAll.reduce((s, i) => s + inDisp(i.invested || 0, i.currency), 0);
  // India vs Malaysia: value, share, put in, gain.
  const byC = COUNTRIES.map(({ c, color }) => {
    const list = mineAll.filter(i => invCountry(i) === c);
    const v = list.reduce((s, i) => s + val(i), 0);
    const wc = list.filter(i => Number(i.invested) > 0);
    const put = wc.reduce((s, i) => s + inDisp(i.invested, i.currency), 0), pv = wc.reduce((s, i) => s + val(i), 0);
    return { c, color, n: list.length, v, put: list.reduce((s, i) => s + inDisp(i.invested || 0, i.currency), 0), g: put ? (pv - put) / put : null };
  });
  const shownTotal = mine.reduce((s, i) => s + val(i), 0);
  const gain = total - cost, gainPct = cost ? gain / cost : null;
  // Value over time (your total), from the values saved at each refresh.
  const hist = {};
  for (const v of state.data.investment_values) { const i = find('investments', v.investment_id); if (!i || !isMain(i)) continue; const m = v.date.slice(0, 10); (hist[m] = hist[m] || {})[i.id] = inDisp(v.value, i.currency); }
  const lastV = {};
  const series = Object.keys(hist).sort().slice(-24).map(m => { Object.assign(lastV, hist[m]); return Object.values(lastV).reduce((a, b) => a + b, 0); });
  // Group by Type (the sheet's Type column); platforms inside.
  const groups = {};
  for (const i of mine) { const k = i.name || i.type || 'Other'; (groups[k] = groups[k] || []).push(i); }
  const rows = Object.entries(groups).map(([k, list]) => {
    const v = list.reduce((s, i) => s + val(i), 0);
    const wc = list.filter(i => Number(i.invested) > 0); // gain % only where the sheet says what was put in
    const c = wc.reduce((s, i) => s + inDisp(i.invested, i.currency), 0), cv = wc.reduce((s, i) => s + val(i), 0);
    return { k, list: list.sort((a, b) => val(b) - val(a)), v, g: c ? (cv - c) / c : null };
  }).sort((a, b) => b.v - a.v);
  const max = Math.max(1, ...rows.map(r => r.v));
  const pctTxt = p => p === null ? '' : `${p >= 0 ? '+' : ''}${Math.round(p * 100)}%`;
  const sum = cycleSummary(thisCycle());
  const fam = {};
  for (const i of family) (fam[i.owner || 'Other'] = fam[i.owner || 'Other'] || []).push(i);
  return `
    <section class="darkhead">
      <div class="row"><h1>Investments</h1><div class="row gap">${curToggle('sm dark')}<button class="ghost" data-act="sheet-sync" aria-label="Refresh from Google Sheet" title="Refresh from Google Sheet" ${state.sheetBusy ? 'disabled' : ''}>${state.sheetBusy ? '…' : '↻'}</button><button class="ghost" data-act="inv-new" aria-label="Add investment">${icon('plus', 16)}</button></div></div>
      <div class="sm dim">Total value${main ? ` · ${esc(main)}` : ''}</div>
      <div class="huge">${F(total, { decimals: 0 })}</div>
      ${disp() !== 'INR' ? `<div class="sm dim">${esc(fmt(totalInr, 'INR', { decimals: 0 }))}</div>` : ''}
      ${family.length ? (() => { const fs = invSplit().fam, ft = fs.reduce((a, [, v]) => a + v, 0); return `<div class="sm dim famline">With family <b>${F(total + ft, { decimals: 0 })}</b> · ${fs.map(([o, v]) => `${esc(o)} ${F(v, { decimals: 0 })}`).join(' · ')} <span class="xs">(not in your total)</span></div>`; })() : ''}
      ${cost ? `<div class="invstats"><span><small class="dim">Put in</small><b>${esc(shortAmt(cost))}</b></span><span><small class="dim">Gain</small><b class="${gain >= 0 ? 'mint' : 'salmon'}">${esc(shortAmt(gain))} (${pctTxt(gainPct)})</b></span></div>` : ''}
      ${series.length > 1 ? spark(series) : ''}
      <div class="xs dim">${sheetLinked() ? (sheetConf().at ? `From your Google Sheet · read ${esc(new Date(sheetConf().at).toLocaleString('en-MY', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }))}${series.length < 2 ? ' · the trend line starts after the next refresh' : ''}` : 'Tap ↻ to read your Google Sheet') : `<a href="#prefs" class="dim">Link your Google Sheet</a> to read investments from it`}</div>
    </section>
    ${mineAll.length && byC.every(x => x.n) ? `<section class="card"><h2>India or Malaysia</h2><p class="xs muted">Where the money is from · anything ICICI or Indian counts as India · tap to filter</p>
      <div class="cbar" role="img" aria-label="${esc(byC.map(x => `${x.c} ${Math.round((x.v / (total || 1)) * 100)}%`).join(', '))}">${byC.map(x => `<i style="flex:${Math.max(0.5, x.v)};background:${x.color}" title="${esc(x.c)}: ${esc(fmt(x.v, disp(), { decimals: 0 }))}"></i>`).join('')}</div>
      ${byC.map(x => `<button class="line2 full crow ${cf === x.c ? 'on' : ''}" data-act="inv-country" data-c="${x.c}" aria-pressed="${cf === x.c}"><span class="dot" style="background:${x.color}"></span><span class="grow"><b>${x.c}</b> <small class="muted">${Math.round((x.v / (total || 1)) * 100)}%</small><br><small class="muted">${x.put ? `put in ${esc(shortAmt(x.put))}` : ''}${x.g !== null ? ` · <span class="${x.g >= 0 ? 'green' : 'red'}">${pctTxt(x.g)}</span>` : ''}</small></span><span class="right"><b>${esc(shortAmt(x.v))}</b></span></button>`).join('')}
    </section>` : ''}
    ${rows.length ? `<section class="card"><div class="row"><h2>Where it is${cf ? ` · ${esc(cf)}` : ''}</h2>${cf ? `<button class="link sm" data-act="inv-country" data-c="">Show all</button>` : ''}</div><p class="xs muted">By type · bar = value · % = gain on money put in</p>
      <div class="hbars" role="list">${rows.map(r => `<details class="hb" role="listitem"><summary>
        <span class="hbl">${esc(invLabel(r.k))}</span>
        <span class="hbt"><i style="width:${Math.max(1.5, (r.v / max) * 100).toFixed(1)}%" title="${esc(invLabel(r.k))}: ${esc(fmt(r.v, disp(), { decimals: 0 }))}"></i></span>
        <span class="hbv"><b>${esc(shortAmt(r.v))}</b><small class="muted">${Math.round((r.v / (shownTotal || 1)) * 100)}%${r.g !== null ? ` · <span class="${r.g >= 0 ? 'green' : 'red'}">${pctTxt(r.g)}</span>` : ''}</small></span></summary>
        <div class="hbd"><button class="link hbren" data-act="inv-rename" data-k="${esc(r.k)}">✎ Rename "${esc(invLabel(r.k))}"</button>${r.list.map(i => `<button class="line2 full" data-act="inv-edit" data-id="${i.id}"><span class="grow"><b>${esc(invLabel(i.notes || i.name))}</b> <small class="ctag ${invCountry(i) === 'India' ? 'in' : 'my'}">${invCountry(i) === 'India' ? 'India' : 'Malaysia'}</small>${Number(i.invested) > 0 ? `<br><small class="muted">put in ${esc(shortAmt(inDisp(i.invested, i.currency)))} · <span class="${val(i) >= inDisp(i.invested, i.currency) ? 'green' : 'red'}">${pctTxt((i.value - i.invested) / i.invested)}</span></small>` : ''}</span><span class="right"><b>${money(i.value, i.currency)}</b></span></button>`).join('')}</div>
      </details>`).join('')}</div></section>` : `<p class="empty pad">Link your Google Sheet in Settings, or add EPF, ASB, stocks, mutual funds, PPF, fixed deposits or gold by hand.</p>`}
    ${Object.keys(fam).length ? `<section class="card"><h2>Family</h2><p class="xs muted">Kept in your sheet, not in the total above</p>
      ${Object.entries(fam).map(([o, list]) => `<div class="row"><span><b>${esc(o)}</b><br><small class="muted">${esc(list.map(i => i.notes || i.name).join(', '))}</small></span><span class="right"><b>${esc(shortAmt(list.reduce((s, i) => s + val(i), 0)))}</b></span></div>`).join('')}</section>` : ''}
    <div class="card row sm"><span>Invested this month: Malaysia <b>${F(sum.investedMY, { decimals: 0 })}</b>${sum.myTarget ? ` of ${F(sum.myTarget, { decimals: 0 })}` : ''} · India <b>${F(sum.invested - sum.investedMY, { decimals: 0 })}</b>${sum.indiaTarget ? ` of ${F(sum.indiaTarget, { decimals: 0 })}` : ''}${sum.investedInr ? ` (${esc(fmt(sum.investedInr, 'INR', { decimals: 0 }))})` : ''}</span><a href="#budget" class="b">Plan</a></div>`;
}
function spark(vals) {
  const w = 340, h = 70, min = Math.min(...vals), max = Math.max(...vals), r = max - min || 1;
  const pts = vals.map((v, i) => `${((i / (vals.length - 1)) * w).toFixed(1)},${(h - 6 - ((v - min) / r) * (h - 12)).toFixed(1)}`).join(' ');
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" role="img" aria-label="Total over the last ${vals.length} months"><polyline points="${pts}" fill="none" stroke="#7FE0B4" stroke-width="2.5" stroke-linejoin="round" vector-effect="non-scaling-stroke"/></svg>`;
}

// ---------- To-dos ----------
function taskItem(t) {
  const overdue = t.due_date && t.due_date < today() && !t.done;
  const meta = [t.due_date ? `<span class="${overdue ? 'red' : ''}">${fmtShort(t.due_date)}</span>` : '', t.repeat && t.repeat !== 'none' ? t.repeat : '',
    t.done ? `Done by ${pname(t.done_by)}` : t.last_done_by ? `Last done by ${pname(t.last_done_by)}` : t.created_by_name ? `Added by ${pname(t.created_by_name)}` : ''].filter(Boolean).join(' · ');
  const who = t.assignee && t.assignee !== 'Anyone' ? t.assignee : null;
  return `<div class="card task ${t.done ? 'done' : ''}" ${adderStyle(t)}>
    <div class="yn" role="group" aria-label="Done?"><button class="${t.done ? 'on yes' : ''}" data-act="task-yes" data-id="${t.id}" aria-pressed="${!!t.done}">Yes</button><button class="${!t.done ? 'on no' : ''}" data-act="task-no" data-id="${t.id}" aria-pressed="${!t.done}">No</button></div>
    <button class="grow plain" data-act="task-edit" data-id="${t.id}"><span class="t">${esc(t.title)}</span>${meta ? `<small class="muted">${meta}</small>` : ''}${stepsBar(t)}</button>
    ${t.done ? `<button class="ghost del" data-act="task-del" data-id="${t.id}" aria-label="Delete ${esc(t.title)}" title="Delete">${icon('x', 16)}</button>` : `<span class="av sm" style="background:${who ? personColor(who) : 'var(--grey)'}" title="${esc(who || 'Anyone')}">${who ? esc(initial(who)) : '+'}</span>`}</div>`;
}
function stepsBar(t) {
  const st = t.steps || [];
  if (!st.length) return '';
  const d = st.filter(x => x.done).length;
  return `<span class="steps"><span class="bar"><i style="width:${pct(d, st.length)}%"></i></span><small class="muted">${d}/${st.length} steps</small></span>`;
}
const kindOf = t => t.kind || 'task';
const plainTasks = () => state.data.tasks.filter(t => ['task', 'plan'].includes(kindOf(t))); // 'plan': dated plans from the old Calendar page
const habits = () => state.data.tasks.filter(t => kindOf(t) === 'habit');
const shopLists = () => state.data.tasks.filter(t => kindOf(t) === 'shop');
const logDay = r => r.day || (r.at || '').slice(0, 10);
const habitTotal = (h, day) => state.data.task_log.filter(r => r.task_id === h.id && logDay(r) === day).reduce((s, r) => s + Number(r.amount ?? 1), 0);
// Which Apple Health number fills a habit in: steps, exercise, distance, or '' for by hand. Same rule as log_health in schema.sql.
const healthOf = h => h.health ?? (h.unit === 'steps' ? 'steps' : '');
// The health column arrives with setup/8-health.sql. Until that has run, saving it would fail.
const healthReady = () => store.kind === 'local' || state.data.tasks.some(t => 'health' in t);
const fmtNum = n => Number(n || 0).toLocaleString('en-MY', { maximumFractionDigits: 1 });

// ---------- Accounts ----------
function accountsView() {
  const accts = state.data.accounts;
  const total = accts.reduce((s, a) => s + inDisp(a.balance || 0, a.currency), 0);
  const year = today().slice(0, 4);
  const abroad = state.data.transactions.filter(t => t.date.startsWith(year) && t.currency === 'MYR' && t.amount < 0 && /instarem|wise|remit/i.test(`${t.payee} ${t.description}`));
  const abroadMyr = abroad.reduce((s, t) => s - t.amount, 0);
  const ri = rateInfo();
  return `${back('home', 'Home')}
    <header class="top"><h1>Accounts</h1>${curToggle()}</header>
    <section class="darkcard">
      <div class="sm dim">Cash across ${accts.length} account${accts.length === 1 ? '' : 's'}, shown in ${disp()}</div>
      <div class="huge">${F(total, { decimals: 0 })}</div>
      <div class="sm dim">1 MYR = ₹${rate().toFixed(2)}${ri.manual ? ' (your rate)' : ri.date ? `, updated ${fmtShort(ri.date)}` : ' (approximate)'} · <button class="link mint sm" data-act="rate">${ri.manual ? 'change' : 'use my own rate'}</button></div>
    </section>
    ${accts.map(a => `<button class="card row full" data-act="acct-edit" data-id="${a.id}">
      <span class="row gap"><span class="curbadge b-${esc((a.bank || '').toLowerCase())}">${esc(a.currency)}</span><span><b>${esc(a.name)}</b><br><small class="muted">${esc(a.owner || '')}${a.balance_date ? ` · balance on ${fmtShort(a.balance_date)}` : ''}</small></span></span>
      <span class="right"><b>${F(convert(a.balance || 0, a.currency, disp()), { decimals: 0 })}</b>${a.currency !== disp() ? `<br><small class="muted">${esc(fmt(a.balance || 0, a.currency, { decimals: 0 }))}</small>` : ''}</span></button>`).join('') || '<p class="empty">Import a statement and the account appears here.</p>'}
    <button class="chip" data-act="acct-new">${icon('plus', 14)} Add account</button>
    ${abroad.length ? `<section class="card"><h2 class="sm muted">Money sent Malaysia to India, ${year}</h2>
      <div class="row"><span class="big2">${F(convert(abroadMyr, 'MYR', disp()), { decimals: 0 })}</span><span class="sm muted">${esc(fmt(abroadMyr, 'MYR', { decimals: 0 }))} · ${abroad.length} transfers</span></div>
      <div class="sm muted">Counted as transfers, not spending, so budgets stay accurate.</div></section>` : ''}
    <p class="sm muted">Every screen follows the MYR / INR switch. Amounts in the other currency show their original underneath.</p>`;
}

// ---------- Add ----------
function addView() {
  const waiting = state.data.inbox.filter(i => !i.processed && !readApplePay(i.text)).length;
  const recent = state.data.transactions.filter(t => t.source === 'sms' || t.source === 'screenshot' || t.source === AP).sort((a, b) => (b.created_at || '').localeCompare(a.created_at || '') || b.date.localeCompare(a.date)).slice(0, 4);
  const shared = store.kind === 'supabase';
  return `<header class="top"><h1>Add</h1><div class="row gap">${eyeBtn()}<a href="#home" class="iconbtn" aria-label="Close">${icon('x', 22)}</a></div></header>
    ${state.importResult ? importResultView() : ''}
    <section class="darkcard">
      <div class="row gap">${icon('sms', 26, '#7FE0B4')}<span><b>Bank SMS</b><br><small class="dim">${shared ? `Arrive automatically once set up on each iPhone${waiting ? ` · ${waiting} waiting` : ''}` : 'Paste messages here. Automatic capture comes with the shared version.'}</small></span></div>
      <button class="mintbtn" data-act="sms">Paste bank SMS</button>
      <details class="dim sm"><summary>Set up automatic capture on iPhone</summary>
        <ol>
          <li>Open Shortcuts, then Automation, then New Automation, then Message.</li>
          <li>Message contains <b>RM</b>. Make a second one for <b>INR</b>. Pick your banks as senders and choose Run Immediately.</li>
          <li>Add the action Get Contents of URL with URL <code>${esc(smsEndpoint())}</code>, method POST, JSON body: <code>token</code> = <code>${esc(state.me.sms_token || '(shown here once the shared version is set up)')}</code>, <code>text</code> = Shortcut Input.</li>
          <li>New bank messages then land in the app and get filed on their own.</li>
        </ol></details>
    </section>
    ${applePayCard()}
    <label class="tile wide-tile" tabindex="0">${icon('camera', 26, 'var(--blue)')}<b>Screenshots</b><span class="sm muted">Receipt, banking or e-wallet app, investment app. Pick several at once${onPhone() ? '' : `, drop them here, or press ${/Mac/.test(navigator.platform) ? '⌘' : 'Ctrl'}+V to paste one`}. Read on this device, not uploaded.</span><input type="file" accept="image/*" data-act="shot" multiple hidden></label>
    <label class="tile wide-tile" tabindex="0">${icon('doc', 26, 'var(--brand)')}<b>Bank statements</b><span class="sm muted">Maybank, CIMB, ICICI: PDF, CSV or XLS. Pick several at once${onPhone() ? ' from Files' : ''}. Read on this device, not uploaded. Finds repeating bills.</span><input type="file" accept=".pdf,.csv,.xls,.xlsx,application/pdf" data-act="statement" multiple hidden></label>
    <section><h2 class="sm muted">Or type it in</h2>
      <div class="grid4"><button data-act="tx-new">Spend</button><button data-act="bill-new">Bill</button><button data-act="task-new">To-do</button><button data-act="inv-new">Invest</button></div></section>
    ${recent.length ? `<section class="card flush"><h2 class="sm muted pad">Just came in</h2>${recent.map(txRow).join('')}</section>` : ''}`;
}
// Apple Pay: an automation in the iPhone's Shortcuts app sends each tap to the log_apple_pay database function.
const applePayUrl = () => `${import.meta.env?.VITE_SUPABASE_URL || 'https://YOUR-PROJECT.supabase.co'}/rest/v1/rpc/log_apple_pay`;
const applePayStuck = () => state.data.inbox.filter(i => !i.processed && readApplePay(i.text));
function applePayCard() {
  const last = state.data.inbox.filter(i => readApplePay(i.text)).sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  const stuck = applePayStuck();
  const copy = (label, value) => `<span class="copyrow"><code>${esc(value)}</code><button class="chip" data-act="copy" data-text="${esc(value)}" aria-label="Copy ${label}">Copy</button></span>`;
  const code = state.me.sms_token, key = import.meta.env?.VITE_SUPABASE_ANON_KEY;
  return `<section class="card applepay">
      <h2>Apple Pay</h2>
      <p class="sm muted">${last ? `Last purchase received ${fmtShort(todayISO(new Date(last.created_at)))}${last.by_name ? ` from ${esc(last.by_name)}` : ''}.` : 'Tap to pay in a shop and it appears here, once set up on each iPhone.'}</p>
      ${stuck.map(i => { const p = readApplePay(i.text); return `<div class="row sm stuck"><span class="grow"><b>${esc(p.merchant || 'Apple Pay')}</b> · <span class="amt">${esc(p.amount ? mask(p.amount) : 'no amount sent')}</span><br><small class="muted">${fmtShort(todayISO(new Date(i.created_at)))} · not counted yet, needs an amount in RM or ₹</small></span>
        <button class="chip" data-act="ap-add" data-id="${i.id}">Add</button><button class="chip" data-act="ap-drop" data-id="${i.id}">Dismiss</button></div>`; }).join('')}
      <details data-open="applePay" ${state.open?.applePay ? 'open' : ''}><summary>Set up on this iPhone</summary>
        ${code && key ? `<ol class="sm">
          <li>Open <b>Shortcuts</b>, tap <b>Automation</b>, then <b>+</b> (at the bottom on newer iPhones). Search <b>Wallet</b> and pick <b>When I tap a Wallet card or pass</b>. On iOS 18 and older it is called <b>Transaction</b>.</li>
          <li>Pick only your payment cards. Set it to <b>Run Immediately</b> if you are asked. If you then see a choice of shortcuts, pick <b>New Blank Automation</b>.</li>
          <li>In the editor, add the action <b>Get Contents of URL</b>. It is the only action you need. Paste this as the URL: ${copy('address', applePayUrl())}</li>
          <li>Tap the arrow on the action. Set Method to <b>POST</b>. Under Headers add <code>apikey</code> with this value: ${copy('key', key)}</li>
          <li>Set Request Body to <b>JSON</b> and add four <b>Text</b> fields. The names on the left are typed in small letters, exactly as here:
            <ul><li><code>token</code>: paste your personal code ${copy('code', code)}</li>
            <li><code>amount</code>: don't type a value. Tap the empty box, pick <b>Transaction</b> (or <b>Shortcut Input</b>) from the variables above the keyboard, then tap the coloured bubble and choose <b>Amount</b></li>
            <li><code>merchant</code>: the same, but choose <b>Merchant</b></li>
            <li><code>card</code>: the same, but choose <b>Card or Pass</b></li></ul></li>
          <li>Press play once. If it asks to connect to a website, choose <b>Always Allow</b>. If you see an answer, it should say "Connected". Then close the editor and check the automation is on.</li>
          <li>Pay for something small with a tap, then open this app. The purchase should be under Just came in.</li>
        </ol>
        <p class="sm muted">This code is ${esc(state.me.name)}'s. On the other iPhone, sign in as the other person and use the code shown there. Payments in apps and on websites don't run the automation. They still arrive with your statements.</p>`
        : '<p class="sm muted">The steps appear here once you are signed in to the shared version.</p>'}
      </details>
    </section>`;
}
// Phone (installed app or touch screen): screenshots. Computer browser: bank statements.
const onPhone = () => !!(navigator.standalone || matchMedia('(display-mode: standalone)').matches || matchMedia('(pointer: coarse) and (max-width: 900px)').matches);
const appLink = () => location.origin + location.pathname;
const healthEndpoint = () => `${import.meta.env?.VITE_SUPABASE_URL || 'https://YOUR-PROJECT.supabase.co'}/rest/v1/rpc/log_health`;
const publicKey = () => import.meta.env?.VITE_SUPABASE_ANON_KEY || '';
function smsEndpoint() { const u = import.meta.env?.VITE_SUPABASE_URL; return u ? `${u}/functions/v1/sms` : 'https://YOUR-PROJECT.supabase.co/functions/v1/sms'; }

function importResultView() {
  const r = state.importResult;
  return `<section class="card">
    <div class="row"><h2>Statements read</h2><button class="link" data-act="import-close">Close</button></div>
    ${r.files.map(f => `<div class="sm">${icon('check', 14)} ${esc(f.name)}: ${esc(f.bank)} ${f.currency}, ${f.added} new${f.dupes ? `, ${f.dupes} already in` : ''} (${fmtShort(f.from)} – ${fmtShort(f.to)})</div>`).join('')}
    ${r.errors.map(e => `<div class="sm red">${esc(e)}</div>`).join('')}
    ${r.files.some(f => f.added) ? `<a class="primary wide big-btn maplink" href="#map">Map this month's spending to your budget${unmappedCount() ? ` (${unmappedCount()} to do)` : ''}</a>` : ''}
    ${r.bills.length ? `<form data-form="bill-suggest"><h2>Repeating payments found</h2><p class="sm muted">Tick the ones you want reminders for.</p>
      ${r.bills.map((b, i) => `<label class="sugg"><input type="checkbox" name="b${i}" ${b.pre ? 'checked' : ''}><span><b>${esc(b.name)}</b> · ${b.variable ? '~' : ''}${money(b.amount, b.currency)} ${bankTag(acct(b.account_id))}<br>
        <small class="muted">${b.months} months · usually the ${b.day}${ord(b.day)} · next ${fmtShort(b.nextDue)}${b.variable ? ` · ${esc(fmt(b.min, b.currency, { decimals: 0 }))} to ${esc(fmt(b.max, b.currency, { decimals: 0 }))}` : ''}</small></span></label>`).join('')}
      <button class="primary wide">Add selected bills</button></form>` : ''}
  </section>`;
}

// ---------- Review (SMS, screenshot) ----------
function reviewView() {
  const r = state.review;
  if (!r) return `${back('add', 'Add')}<p class="empty">Nothing to review.</p>`;
  const cats = catNames();
  return `<div class="row">${back('add', 'Add')}${eyeBtn()}</div>
    <h1 class="h1b">${!r.items.length && r.existing?.length ? 'Already in the app' : `Found ${r.items.length} item${r.items.length === 1 ? '' : 's'} ${r.source === 'screenshot' ? ([].concat(r.preview || []).length > 1 ? `in your ${[].concat(r.preview).length} screenshots` : 'in your screenshot') : 'in those messages'}`}</h1>
    ${r.preview ? `<div class="row gap top-al"><div class="thumbs">${[].concat(r.preview).map((u, i) => `<img class="thumb" src="${u}" alt="Your screenshot ${i + 1}">`).join('')}</div><div class="sm muted">Read on this device. The picture isn't uploaded or kept.${r.items.some(i => i.asBill) ? '<br>Items that look like monthly bills are set to go to Bills.' : ''}</div></div>` : ''}
    <form data-form="review">
      <div class="card flush">
      ${r.items.map((t, i) => `<div class="rv">
        <label class="ck"><input type="checkbox" name="k${i}" ${t.skip ? '' : 'checked'} aria-label="Include"></label>
        <div class="grow"><input class="inl b" name="p${i}" value="${esc(t.payee)}" aria-label="Name"><input class="inl xs muted" type="date" name="d${i}" value="${esc(t.date)}" aria-label="Date"></div>
        <div class="right"><span class="row gap"><button type="button" class="dc ${t.amount > 0 ? 'cr' : 'db'}" data-act="rvflip" data-i="${i}" title="Tap to switch money in / out">${t.amount > 0 ? 'In' : 'Out'}</button><span class="xs muted">${t.currency === 'INR' ? '₹' : 'RM'}</span><input class="inl amt-in secret" name="a${i}" value="${Math.abs(t.amount).toFixed(2)}" inputmode="decimal" aria-label="Amount"></span>
        <select name="c${i}" class="inl xs" aria-label="Category"><option value="__bill" ${t.asBill ? 'selected' : ''}>Bill, monthly</option>${cats.map(c => `<option ${!t.asBill && c === t.category ? 'selected' : ''}>${esc(c)}</option>`).join('')}<option value="__new">+ New budget item…</option></select></div>
      </div>`).join('') || (r.existing?.length ? '<p class="empty pad">Nothing new: everything here is already in the app.</p>' : '<p class="empty pad">No amounts found. Try a clearer screenshot, or type it in.</p>')}
      </div>
      ${r.existing?.length ? `<p class="sm muted">${r.existing.length} of the payments in ${[].concat(r.preview || []).length > 1 ? 'these screenshots' : 'this screenshot'} are already in the app, so they're not listed again.${r.existing.some(id => !find('transactions', id)?.account_id) ? ' The bank you pick below is set on them too.' : ''}</p>` : ''}
      ${r.items.length || r.existing?.length ? `<label class="sm">Paid from<select name="account"><option value="">Not sure</option>${state.data.accounts.map(a => `<option value="${a.id}" ${a.id === (localSettings().lastShotAcct || (r.source === 'screenshot' ? maybankAccount()?.id : '')) ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select></label>
      <button class="primary wide big-btn">${r.items.length ? `Add ${r.items.length === 1 ? 'it' : `all ${r.items.length}`}` : 'Save the bank'}</button>` : ''}
    </form>
    <p class="sm muted">Change a category to move an item, or pick "Bill, monthly" to add it to Bills.</p>`;
}
// Screenshot payments added twice (same day, payee and amount): keep the first, offer to remove the rest.
function shotDupes() {
  const seen = new Map(), extra = [];
  for (const t of [...state.data.transactions].filter(t => t.source === 'screenshot').sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')))) {
    const k = `${t.date}|${Number(t.amount).toFixed(2)}|${(t.payee || '').toLowerCase()}`;
    if (seen.has(k)) extra.push(t); else seen.set(k, t);
  }
  return extra;
}
// ---------- Map spending to budget ----------
// Shu's three banks. Every account (ICICI NRE/NRO/OD, CIMB savings/card, Maybank) rolls up to one of them.
const BANKS = [['icici', 'ICICI', /icici/i], ['cimb', 'CIMB', /cimb/i], ['maybank', 'Maybank', /maybank|mbb/i]];
function bankKey(accountId) {
  const a = accountId && state.data.accounts.find(x => x.id === accountId);
  if (!a) return 'none';
  const b = BANKS.find(([, , re]) => re.test(`${a.bank || ''} ${a.name || ''}`));
  return b ? b[0] : 'other';
}
const bankLabel = k => (BANKS.find(b => b[0] === k) || [, k === 'none' ? 'No bank' : 'Other'])[1];
const maybankAccount = () => state.data.accounts.find(a => /maybank/i.test(`${a.bank || ''} ${a.name || ''}`));
// Every payee in the chosen period with a budget dropdown. A choice files all of that payee's items
// in the period and is remembered for future statements, screenshots and SMS.
function mapScope() {
  const sc = state.mapScope || 'cycle';
  const y = addDays(today(), -1);
  if (sc === 'yesterday') return { sc, from: y, to: y, label: 'Yesterday' };
  if (sc === 'week') return { sc, from: addDays(today(), -7), to: today(), label: 'Last 7 days' };
  const off = state.mapOff || 0;
  const c = cycleFor(today(), startDay(), off); return { sc, off, from: c.start, to: c.end, label: `${fmtShort(c.start)} – ${fmtShort(c.end)}` };
}
function mapGroups() {
  const { from, to } = mapScope();
  const dir = state.mapDir || 'all';
  const acct = state.mapAcct || 'all';
  const known = new Set(catNames().filter(c => c !== 'Other'));
  const g = {};
  for (const t of state.data.transactions) {
    if (t.date < from || t.date > to || !t.amount) continue;
    if (acct !== 'all' && bankKey(t.account_id) !== acct) continue;
    if (state.mapCat && catKey(t.category) !== catKey(state.mapCat)) continue;
    const credit = t.amount > 0;
    if ((dir === 'out' && credit) || (dir === 'in' && !credit)) continue;
    const name = t.payee || t.description || 'Unknown';
    const cur = t.currency || 'MYR';
    const k = `${name}|${credit ? 'in' : 'out'}|${cur}`;
    // Amounts stay in the payment's own currency (ICICI in ₹, Malaysian banks in RM) so they match the statement.
    const x = g[k] = g[k] || { key: k, payee: name, credit, cur, moved: t.kind === 'transfer' && t.category !== HOLD_CAT, list: [], total: 0, raw: 0, cats: {} };
    x.list.push(t); x.total += inDisp(Math.abs(t.amount), t.currency); x.raw += Math.abs(t.amount); x.cats[t.category || 'Other'] = (x.cats[t.category || 'Other'] || 0) + 1;
  }
  return Object.values(g).map(x => {
    const cat = Object.entries(x.cats).sort((a, b) => b[1] - a[1])[0][0];
    x.list.sort((a, b) => b.date.localeCompare(a.date));
    return { ...x, cat, mixed: Object.keys(x.cats).length > 1, mapped: known.has(cat) };
  }).sort((a, b) => (a.mapped - b.mapped) || b.total - a.total);
}
function mapView() {
  const { sc, label, off = 0 } = mapScope();
  const dir = state.mapDir || 'all';
  const groups = mapGroups(), cats = catNames();
  // Which bank/account each payment came from, so Shu can map one statement at a time.
  const { from: f0, to: t0 } = mapScope();
  const acctCount = {};
  for (const t of state.data.transactions) if (t.date >= f0 && t.date <= t0 && t.amount) { const k = bankKey(t.account_id); acctCount[k] = (acctCount[k] || 0) + 1; }
  const acct = state.mapAcct || 'all';
  // Always the three banks (even with nothing this month), plus No bank / Other only when there are some.
  const order = ['icici', 'cimb', 'maybank', 'other', 'none'];
  const acctChips = true ? `<div class="chips" role="group" aria-label="Bank">${[['all', 'All banks', Object.values(acctCount).reduce((a, b) => a + b, 0)], ...order.filter(k => acctCount[k] || ['icici', 'cimb', 'maybank'].includes(k)).map(k => [k, bankLabel(k), acctCount[k] || 0])].map(([id, l, n]) => `<button class="chip ${acct === id ? 'on' : ''}" data-act="map-acct" data-s="${esc(id)}">${esc(l)} <small>${n}</small></button>`).join('')}</div>
    ${acctCount.none ? `<div class="card sm row gap"><span class="grow">${acctCount.none} payment${acctCount.none > 1 ? 's have' : ' has'} no bank (from screenshots).</span><button class="sm" data-act="map-none-mbb">Set to Maybank</button></div>` : ''}` : '';
  const holdsLeft = [...holdPairs(state.data.transactions)].map(id => find('transactions', id)).filter(t => t && t.category !== HOLD_CAT);
  const holdCard = holdsLeft.length ? `<div class="card sm row gap"><span class="grow">${holdsLeft.length} card hold${holdsLeft.length > 1 ? 's' : ''} found (pre-auth and the refund that cancels it). They shouldn't count as spending.</span><button class="sm" data-act="fix-holds">Don't count them</button></div>` : '';
  const dupes = shotDupes();
  const dupeCard = dupes.length ? `<div class="card sm row gap"><span class="grow">${dupes.length} screenshot payment${dupes.length > 1 ? 's were' : ' was'} added twice.</span><button class="sm" data-act="rm-dupes">Remove duplicates</button></div>` : '';
  const monthNav = sc === 'cycle' ? `<div class="row gap center monthnav"><button class="sm" data-act="map-month" data-d="-1" aria-label="Earlier budget month">‹ Earlier</button><b class="grow tc">${esc(label)}${off ? '' : ' · this month'}</b><button class="sm" data-act="map-month" data-d="1" ${off >= 0 ? 'disabled' : ''} aria-label="Later budget month">Later ›</button></div>` : '';
  const open = groups.filter(x => !x.mapped);
  const opts = (sel, placeholder) => `${placeholder ? '<option selected>Choose…</option>' : ''}${cats.map(c => `<option ${!placeholder && c === sel ? 'selected' : ''}>${esc(c)}</option>`).join('')}<option value="__new">+ New budget item…</option>`;
  const tag = (credit, moved) => `<span class="dc ${credit ? 'cr' : 'db'}">${credit ? 'Credit' : 'Debit'}</span>${moved ? ' <span class="dc tr">Transfer</span>' : ''}`;
  const row = (x, i) => {
    const isOpen = state.mapOpen?.has(x.key) || (!!state.mapCat && !state.mapClosed?.has(x.key));
    return `<div class="maprow-wrap" data-q="${esc(`${x.payee} ${x.cat} ${x.credit ? 'credit' : 'debit'} ${Math.round(x.raw)} ${Math.round(x.total)}`.toLowerCase())}">
    <div class="rv maprow"><button class="grow plain" data-act="map-open" data-k="${esc(x.key)}" aria-expanded="${!!isOpen}"><b>${esc(x.payee)}</b> ${tag(x.credit, x.moved)}<br><small class="muted">${x.list.length} item${x.list.length > 1 ? 's' : ''} · ${esc(fmtShort(x.list[0].date))}${x.mixed ? ' · mixed' : ''} · ${isOpen ? 'hide' : 'tap to see each'}</small></button>
    <div class="right"><b class="${x.credit ? 'green' : ''}">${x.credit ? '+' : ''}${esc(fmt(x.raw, x.cur, { decimals: 0 }))}</b><select class="inl xs ${x.mapped ? '' : 'unmapped'}" data-map="${i}" aria-label="Budget item for all ${esc(x.payee)}">${opts(x.cat, !x.mapped)}</select></div></div>
    ${isOpen ? `<div class="mapitems">${x.list.map(t => `<div class="row sm"><span class="grow">${esc(fmtShort(t.date))} · <span class="${t.amount > 0 ? 'green' : ''}">${t.amount > 0 ? '+' : '−'}${esc(money(Math.abs(t.amount), t.currency))}</span>${t.description && t.description !== x.payee ? `<br><small class="muted">${esc(maskText(t.description).slice(0, 80))}</small>` : ''}</span>
      <select class="inl xs" data-maptx="${t.id}" aria-label="Budget item for this one">${opts(t.category || 'Other', false)}</select></div>`).join('')}<p class="xs muted">Changing one here only moves that payment. The dropdown above moves them all and is remembered.</p></div>` : ''}</div>`;
  };
  state.mapList = groups;
  return `${back('budget', 'Budget')}
    <header class="top"><h1>${state.mapCat ? esc(state.mapCat) : "Where's the money going?"}</h1>${eyeBtn()}</header>
    ${state.mapCat ? `<div class="card sm row gap"><span class="grow">Every payment filed under <b>${esc(state.mapCat)}</b> in ${esc(label)}. Change any payment's item below and it moves out of this list.</span><button class="sm" data-act="cat-clear">Show all</button></div>` : ''}
    <div class="seg">${[['cycle', 'Budget month'], ['week', 'Last 7 days'], ['yesterday', 'Yesterday']].map(([k, l]) => `<button class="${sc === k ? 'on' : ''}" data-act="map-scope" data-s="${k}">${l}</button>`).join('')}</div>
    ${holdCard}${dupeCard}
    ${monthNav}
    ${acctChips}
    <div class="seg">${[['all', 'All'], ['out', 'Debits (out)'], ['in', 'Credits (in)']].map(([k, l]) => `<button class="${dir === k ? 'on' : ''}" data-act="map-dir" data-s="${k}">${l}</button>`).join('')}</div>
    <label class="search"><span class="sr">Search</span><input type="search" data-mapsearch placeholder="Search payee, budget item or amount" value="${esc(state.mapQ || '')}" autocomplete="off"></label>
    <p class="sm muted">${esc(label)}. Pick the budget item for each payee; the app remembers it. Tap a payee to change single payments.</p>
    ${open.length ? `<h2 class="sm">Not mapped yet · ${open.length}</h2><div class="card flush">${groups.map((x, i) => x.mapped ? '' : row(x, i)).join('')}</div>` : groups.length ? '<p class="sm green">Everything here is mapped to your budget.</p>' : `<p class="empty">No ${acct === 'all' ? '' : `${esc(bankLabel(acct))} `}payments in ${esc(label)}.${acct === 'maybank' && acctCount.none ? ' Your screenshot payments are under No bank. Tap Set to Maybank above.' : acct !== 'all' ? ' Upload that bank\'s statement in Add.' : ''}</p>`}
    ${groups.some(x => x.mapped) ? `<h2 class="sm">Mapped · change any</h2><div class="card flush">${groups.map((x, i) => x.mapped ? row(x, i) : '').join('')}</div>` : ''}
    ${groups.length ? '<p class="sm muted nomatch" hidden>Nothing matches your search.</p>' : '<p class="empty">Nothing in this period yet. Add a statement, screenshot or SMS first.</p>'}`;
}
function filterMap() {
  const q = (state.mapQ || '').trim().toLowerCase();
  let shown = 0;
  document.querySelectorAll('.maprow-wrap').forEach(el => { const ok = !q || el.dataset.q.includes(q); el.hidden = !ok; if (ok) shown++; });
  const nm = document.querySelector('.nomatch'); if (nm) nm.hidden = shown > 0;
}
// Add an item to this budget month's plan (copying last month's plan if there isn't one yet).
function newCategory(onAdded, forWhat) {
  openDialog(`<h2>New budget item</h2>${forWhat ? `<p class="sm muted">For ${esc(forWhat)}</p>` : ''}
    <label>Name<input name="n" required placeholder="e.g. Touch 'n Go, Kids' classes" autocomplete="off"></label>
    <label>Monthly limit (optional)<input name="l" type="number" step="1" inputmode="numeric" placeholder="0"></label>${btns(false)}`,
  async (_b, fd) => {
    const name = (fd.n || '').trim(); if (!name) return;
    const cyc = thisCycle(), ex = planFor(cyc.start), base = ex || lastPlan() || { income: 0, categories: DEFAULT_CATEGORIES, currency: disp(), invest_target: 0 };
    const cats = [...(base.categories || [])];
    if (!cats.some(c => c.name.toLowerCase() === name.toLowerCase())) cats.push({ name, limit: Number(fd.l || 0) });
    if (ex) { ex.categories = cats; await store.update('budget_plans', ex.id, { categories: cats }); }
    else await store.insert('budget_plans', { cycle_start: cyc.start, income: Number(base.income || 0), currency: base.currency || disp(), invest_target: Number(base.invest_target || 0), categories: cats });
    await onAdded(cats.find(c => c.name.toLowerCase() === name.toLowerCase()).name);
    toast(`${name} added to your budget`);
  });
}
async function mapPayee(x, category) {
  const kind = kindFor(category, !!x.credit);
  for (const t of x.list) if (t.category !== category || t.kind !== kind) await store.update('transactions', t.id, { category, kind });
  await rememberPayee(x.payee, category, kind);
}
async function rememberPayee(payee, category, kind) {
  if (!payee || category === HOLD_CAT) return; // a hold is a one-off, not a rule for the payee
  const ex = state.data.payee_rules.find(r => r.payee === payee);
  if (ex) { if (ex.category !== category || ex.kind !== kind) await store.update('payee_rules', ex.id, { category, kind }); }
  else await store.insert('payee_rules', { payee, category, kind });
}
const unmappedCount = () => { const k = state.mapScope, o = state.mapOff; state.mapScope = 'cycle'; state.mapOff = 0; const n = mapGroups().filter(x => !x.mapped).length; state.mapScope = k; state.mapOff = o; return n; };

function catNames() {
  const p = planFor(cycleAt().start) || lastPlan();
  return [...new Set([...planItems(p).map(c => c.name), 'Rent & home', 'Insurance', 'NACH auto-debits', 'Bank charges', 'Refunds', 'Transfers', state.data.transactions.find(t => isSelfTransfer(t.category))?.category || 'Transfer to self', 'Investments', INV_IN, 'Income', HOLD_CAT, 'Other'])];
}

// ---------- Settings ----------
function prefsView() {
  const s = settings();
  const [a, b] = people();
  const ri = rateInfo();
  return `${back('home', 'Home')}<header class="top"><h1>Settings</h1></header>
    <p class="xs muted">App version ${typeof __BUILD__ !== 'undefined' ? esc(new Date(__BUILD__).toLocaleString('en-MY', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })) : 'dev'}</p>
    ${store.kind === 'local' ? `<form class="card" data-form="names"><h2>Who uses this app</h2>
      <div class="pair"><label>Your name<input name="a" value="${esc(a)}"></label><label>Partner's name<input name="b" value="${esc(b)}"></label></div>
      <label>Using the app now as<select name="me">${[a, b].map(n => `<option ${state.me.name === n ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></label>
      <button class="primary">Save</button></form>` : `<div class="card"><h2>Signed in</h2><p>${esc(state.me.email)}</p><button data-act="signout">Sign out</button></div>`}
    <form class="card" data-form="own"><h2>Transfers between your own accounts</h2>
      <p class="sm muted">Your names exactly as banks print them, one per line. Money moved to these names counts as a transfer, not spending.</p>
      <textarea name="own" rows="3" placeholder="e.g. YOUR NAME&#10;NAME YOUR">${esc((s.ownNames || []).join('\n'))}</textarea><button class="primary">Save and re-sort</button></form>
    <div class="card"><h2>Money</h2>
      <div class="row"><span>Show amounts in</span>${curToggle()}</div>
      <div class="row"><span>1 MYR = ₹${rate().toFixed(2)} ${ri.manual ? '(your rate)' : '(daily)'}</span><button class="link" data-act="rate">Change</button></div>
      <div class="row"><span>Month starts on the ${startDay()}${ord(startDay())}</span><button class="link" data-act="start-day">Change</button></div></div>
    <form class="card" data-form="sheet"><h2>Google Sheet</h2>
      <p class="sm muted">Reads the Investment tab of your sheet, and bill and insurance reminders from your Gmail. Paste the Web app link and token from the script once; it's shared with every phone and browser you sign in on.</p>
      <label>Web app link<input name="url" value="${esc(sheetConf().url)}" placeholder="https://script.google.com/macros/s/…/exec" inputmode="url" autocomplete="off"></label>
      <label>Token<input name="token" value="${esc(sheetConf().token)}" autocomplete="off"></label>
      <div class="actions"><button class="primary">Save and read now</button>${sheetConf().url ? '<button type="button" data-act="sheet-unlink">Unlink</button>' : ''}</div></form>
    <div class="card"><h2>Reminders</h2><p class="sm muted">Bills show as Needs funding ${REMIND_DAYS} days before they're due and stay until someone taps Account funded.</p>
      <div class="actions wrap">${'Notification' in window ? `<button data-act="notify">${Notification.permission === 'granted' ? 'Alerts on ✓' : 'Turn on alerts'}</button>` : ''}<button data-act="ics">Add bills to calendar</button></div></div>
    ${store.kind === 'local' ? `<div class="card"><h2>Data on this device</h2><p class="sm muted">Saved in this browser only until the shared version is set up.</p>
      <div class="actions wrap"><button data-act="export">Back up</button><label class="button">Restore<input type="file" accept=".json" data-act="restore" hidden></label></div></div>` : ''}
    ${true ? `<div class="card danger-zone"><h2>Start over</h2><p class="sm muted">Delete all household data${store.kind === 'supabase' ? ' for both of you' : ' on this device'}: transactions, budget plans, bills, accounts, investments, to-dos and rules. Your logins stay.</p>
      <div class="actions wrap"><button data-act="export">Back up first</button><button class="danger" data-act="reset">Reset all data…</button></div></div>` : ''}
    <p class="xs muted">Version 1.0</p>`;
}

// ---------- dialogs ----------
// Budget-item dropdowns (Map and screenshot review): a searchable, A–Z picker instead of the long native list.
// The original <select> stays (hidden) so the existing change handlers keep working.
function enhanceCatSelects() {
  for (const sel of app.querySelectorAll('select[data-map], select[data-maptx], form[data-form="review"] select[name^="c"]')) {
    sel.hidden = true;
    const opt = sel.selectedOptions[0];
    const b = document.createElement('button');
    b.type = 'button'; b.className = `pickbtn ${sel.classList.contains('unmapped') ? 'unmapped' : ''}`;
    b.textContent = `${opt ? opt.textContent : 'Choose…'} ▾`;
    b.setAttribute('aria-label', sel.getAttribute('aria-label') || 'Budget item');
    b.addEventListener('click', e => { e.stopPropagation(); catPicker(sel); });
    sel.after(b);
  }
}
function catPicker(sel) {
  const opts = [...sel.options].map(o => ({ v: o.value, t: o.textContent })).filter(o => o.t !== 'Choose…');
  const special = opts.filter(o => o.v.startsWith('__')), items = opts.filter(o => !o.v.startsWith('__')).sort((a, b) => a.t.localeCompare(b.t, undefined, { sensitivity: 'base' }));
  const cur = sel.value;
  const dlg = document.createElement('dialog');
  dlg.className = 'picker';
  const btn = o => `<button type="button" class="pickopt ${o.v === cur && cur !== 'Choose…' ? 'on' : ''}" data-v="${esc(o.v)}">${esc(o.t)}</button>`;
  dlg.innerHTML = `<div class="dlg"><div class="row"><h2 class="grow">Budget item</h2><button type="button" class="link" data-x>Close</button></div>
    <input type="search" placeholder="Search budget items" autocomplete="off" aria-label="Search budget items">
    <div class="picklist">${special.filter(o => o.v === '__bill').map(btn).join('')}${items.map(btn).join('')}<p class="sm muted pad none" hidden>No match.</p>${special.filter(o => o.v === '__new').map(btn).join('')}</div></div>`;
  document.body.appendChild(dlg);
  const q = dlg.querySelector('input');
  q.addEventListener('input', () => {
    const k = q.value.trim().toLowerCase(); let n = 0;
    for (const b of dlg.querySelectorAll('.pickopt')) { const show = b.dataset.v.startsWith('__') || b.textContent.toLowerCase().includes(k); b.hidden = !show; if (show && !b.dataset.v.startsWith('__')) n++; }
    dlg.querySelector('.none').hidden = n > 0;
  });
  q.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); dlg.querySelector('.pickopt:not([hidden]):not([data-v^="__"])')?.click(); } });
  dlg.addEventListener('click', e => {
    if (e.target === dlg || e.target.closest('[data-x]')) return dlg.close();
    const o = e.target.closest('.pickopt'); if (!o) return;
    dlg.close();
    sel.value = o.dataset.v;
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  });
  dlg.addEventListener('close', () => dlg.remove());
  dlg.showModal();
  if (!matchMedia('(pointer: coarse)').matches) q.focus(); // don't pop the phone keyboard straight away
}
const AMOUNT_FIELDS = 'input[name="amount"], input[name="value"], input[name="balance"], input[name="income"], input[name="invest_target"], input[name="india_share"], input[aria-label="Limit"]';
// html can be a function when the dialog shows amounts as text: it is drawn again on Show / Hide.
function openDialog(html, onSubmit) {
  const dlg = document.createElement('dialog'), live = typeof html === 'function';
  dlg.innerHTML = `<form method="dialog" class="dlg">${live ? html() : html}</form>`;
  document.body.appendChild(dlg);
  const form = dlg.querySelector('form');
  // Amounts already saved are dotted out until Show, or until you tap into the field. What you type fresh stays readable.
  const saved = [...form.querySelectorAll(AMOUNT_FIELDS)].filter(i => i.value !== '');
  saved.forEach(i => i.classList.add('secret'));
  const texts = [...form.querySelectorAll('[data-mask]')]; // amounts quoted as text in a dialog that isn't redrawn
  if (live || saved.length || texts.length) {
    const eye = document.createElement('div');
    eye.className = 'dlgeye'; dlg.prepend(eye);
    const draw = () => { eye.innerHTML = eyeBtn(); texts.forEach(x => { x.textContent = mask(x.dataset.mask); }); };
    const sync = () => { draw(); if (live) form.innerHTML = html(); else form.dispatchEvent(new Event('input')); };
    draw();
    eye.addEventListener('click', e => { if (e.target.closest('button')) { showAmounts(amountsHidden()); render(); } });
    document.addEventListener('hh:amounts', sync);
    dlg.addEventListener('close', () => document.removeEventListener('hh:amounts', sync));
  }
  dlg.addEventListener('close', () => dlg.remove());
  dlg.querySelector('form').addEventListener('submit', async e => {
    const btn = e.submitter?.value;
    if (btn === 'cancel') return;
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(e.target));
    dlg.close();
    await act(() => onSubmit(btn, fd));
  });
  dlg.showModal();
  return dlg;
}
const btns = del => `<div class="actions"><button class="primary" value="save">Save</button><button value="cancel" formnovalidate>Cancel</button>${del ? '<button class="danger" value="delete" formnovalidate>Delete</button>' : ''}</div>`;
const curSel = (v = 'MYR') => `<select name="currency">${['MYR', 'INR'].map(c => `<option ${v === c ? 'selected' : ''}>${c}</option>`).join('')}</select>`;
const acctSel = (v, label = 'Account') => `<label>${label}<select name="account_id"><option value="">None</option>${state.data.accounts.map(a => `<option value="${a.id}" ${v === a.id ? 'selected' : ''}>${esc(a.name)} (${a.currency})</option>`).join('')}</select></label>`;
const ownerSel = v => `<select name="owner">${[...people(), 'Joint'].map(p => `<option ${v === p ? 'selected' : ''}>${esc(p)}</option>`).join('')}</select>`;

// Until the database has the bills.category column, save without it rather than fail.
async function withoutMissingCategory(row, fn) {
  try { return await fn(row); } catch (e) {
    if (!/category/i.test(e.message || '')) throw e;
    const { category, ...rest } = row; return fn(rest);
  }
}
const FREQS = ['monthly', 'quarterly', 'half-yearly', 'yearly', 'once'];
function billDialog(b = {}, onSaved) {
  openDialog(`<h2>${b.id ? 'Edit bill' : 'Add bill'}</h2>
    <label>Name<input name="name" value="${esc(b.name)}" required placeholder="e.g. Rent"></label>
    <div class="pair"><label>Amount<input name="amount" type="number" step="0.01" value="${esc(b.amount)}"></label><label>Currency${curSel(b.currency || disp())}</label></div>
    <label class="inline"><input type="checkbox" name="variable" ${b.variable ? 'checked' : ''}> Amount changes each time</label>
    <div class="pair"><label>How often<select name="frequency">${FREQS.map(f => `<option ${b.frequency === f ? 'selected' : ''}>${f}</option>`).join('')}</select></label>
    <label>Next due<input name="start_date" type="date" value="${esc(b.start_date || today())}" required></label></div>
    ${acctSel(b.account_id, 'Fund from')}
    <label>Budget category<select name="category">${[...new Set([...catNames(), 'Bills'])].map(c => `<option ${c === billCat(b) ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></label>
    <label>Notes<textarea name="notes">${esc(b.notes)}</textarea></label>
    ${b.id ? `<label class="inline"><input type="checkbox" name="active" ${b.active !== false ? 'checked' : ''}> Active</label>
    ${state.data.bills.length > 1 ? `<fieldset class="stepsf"><legend>Merge another bill into this one</legend>
      <select name="merge" aria-label="Bill to merge"><option value="">Don't merge</option>${state.data.bills.filter(x => x.id !== b.id).sort((x, y) => x.name.localeCompare(y.name)).map(x => `<option value="${x.id}">${esc(x.name)}${amountsHidden() ? '' : ` · ${esc(fmt(x.amount, x.currency))}`}</option>`).join('')}</select>
      <label class="inline"><input type="radio" name="mode" value="add" checked> Add its amount to this one (e.g. instalment + interest)</label>
      <label class="inline"><input type="radio" name="mode" value="keep"> Keep this amount (it was a duplicate)</label>
      <small class="muted">Its past payments are grouped under this name, and future statements use it too.</small></fieldset>` : ''}` : ''}${btns(!!b.id)}`,
  async (btn, fd) => {
    if (btn === 'delete') return store.remove('bills', b.id);
    const row = { name: fd.name.trim(), amount: fd.amount === '' ? null : Number(fd.amount), currency: fd.currency, variable: !!fd.variable, frequency: fd.frequency, start_date: fd.start_date, account_id: fd.account_id || null, category: fd.category || null, notes: fd.notes, active: b.id ? !!fd.active : true };
    if (!b.id) { const r = await withoutMissingCategory(row, x => store.insert('bills', x)); if (onSaved) await onSaved(r); return; }
    const other = fd.merge && find('bills', fd.merge);
    if (other) {
      if (fd.mode === 'add' && other.amount) { row.amount = Math.round(((row.amount || 0) + convert(other.amount, other.currency, row.currency)) * 100) / 100; row.variable = row.variable || other.variable; }
      row.notes = [row.notes, `Merged with ${other.name}`].filter(Boolean).join('\n');
    }
    await withoutMissingCategory(row, x => store.update('bills', b.id, x));
    await renamePayee(b.name, row.name);
    if (other) {
      await renamePayee(other.name, row.name);
      for (const e of state.data.bill_events.filter(x => x.bill_id === other.id)) await store.remove('bill_events', e.id);
      await store.remove('bills', other.id);
    }
  });
}

// Add a to-do and tell the other person. The to-do is saved even if the notification can't be sent.
async function addTask(row) {
  const t = await store.insert('tasks', { ...row, created_by_name: state.me.name });
  store.tellOther?.(t.id);
  return t;
}
function taskDialog(t = {}) {
  openDialog(`<h2>${t.id ? 'Edit to-do' : 'New to-do'}</h2>
    <label>What<input name="title" value="${esc(t.title)}" required></label>
    <div class="pair"><label>Who<select name="assignee">${['Anyone', ...people()].map(o => `<option ${t.assignee === o ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select></label>
    <label>Due<input name="due_date" type="date" value="${esc(t.due_date)}"></label></div>
    <label>Repeats<select name="repeat">${['none', 'daily', 'weekly', 'monthly'].map(r => `<option ${(t.repeat || 'none') === r ? 'selected' : ''}>${r}</option>`).join('')}</select></label>
    <label>Notes<textarea name="notes">${esc(t.notes)}</textarea></label>${btns(!!t.id)}`,
  async (btn, fd) => {
    if (btn === 'delete') return store.remove('tasks', t.id);
    const row = { title: fd.title.trim(), assignee: fd.assignee, due_date: fd.due_date || null, repeat: fd.repeat, notes: fd.notes };
    return t.id ? store.update('tasks', t.id, row) : addTask({ ...row, done: false });
  });
}

const HEALTH = [['', 'By hand'], ['steps', 'Steps'], ['exercise', 'Exercise minutes'], ['distance', 'Walking + running distance (km)'], ['screentime', 'iPhone screen time']];
const HEALTH_UNIT = { steps: 'steps', exercise: 'minutes', distance: 'km', screentime: 'minutes' };
const UNITS = ['steps', 'km', 'minutes', 'times', 'glasses', 'pages'];
function habitDialog(h = {}) {
  openDialog(`<h2>${h.id ? 'Edit habit' : 'New habit'}</h2>
    <label>What<input name="title" value="${esc(h.title)}" required placeholder="e.g. Walking"></label>
    <div class="pair"><label>Daily goal<input name="target" type="number" step="any" min="0" value="${esc(h.target ?? '')}" required placeholder="8000"></label>
    <label>Measured in<select name="unit">${UNITS.map(u => `<option ${(h.unit || 'steps') === u ? 'selected' : ''}>${u}</option>`).join('')}</select></label></div>
    <label>Whose<select name="assignee">${['Anyone', ...people()].map(o => `<option ${(h.assignee || state.me.name) === o ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select></label>
    ${healthReady() ? `<label>Filled in by<select name="health">${HEALTH.map(([k, l]) => `<option value="${k}" ${(h.id ? healthOf(h) : '') === k ? 'selected' : ''}>${k && k !== 'screentime' ? `Apple Health: ${l}` : l}</option>`).join('')}</select></label>` : ''}${btns(!!h.id)}`,
  async (btn, fd) => {
    if (btn === 'delete') return store.remove('tasks', h.id);
    const row = { title: fd.title.trim(), target: Number(fd.target), unit: fd.unit, assignee: fd.assignee };
    if (fd.health !== undefined) row.health = fd.health;
    // Apple Health numbers come from one person's phone, in a fixed unit.
    // Picking a different unit on a linked habit means it's no longer that number.
    if (h.id && fd.health && fd.health === healthOf(h) && fd.unit !== h.unit) fd.health = row.health = '';
    if (fd.health) { row.unit = HEALTH_UNIT[fd.health]; if (row.assignee === 'Anyone') row.assignee = state.me.name; }
    return h.id ? store.update('tasks', h.id, row) : store.insert('tasks', { ...row, kind: 'habit', repeat: 'daily', done: false, created_by_name: state.me.name });
  });
}
async function habitSet(h, value, { add = false, day = today() } = {}) {
  const mine = state.data.task_log.filter(r => r.task_id === h.id && logDay(r) === day);
  if (add) return store.insert('task_log', { task_id: h.id, title: h.title, by_name: state.me.name, at: new Date().toISOString(), day, amount: value });
  for (const r of mine) await store.remove('task_log', r.id);
  if (value) await store.insert('task_log', { task_id: h.id, title: h.title, by_name: state.me.name, at: new Date().toISOString(), day, amount: value });
}
function habitLogDialog(h, day = today()) {
  openDialog(`<h2>${esc(h.title)}</h2><p class="sm muted">Total for the day. This replaces what's logged for that day.</p>
    <div class="pair"><label>${esc(h.unit || 'times')}<input name="v" type="number" step="any" min="0" value="${habitTotal(h, day) || ''}" required inputmode="decimal"></label>
    <label>Day<input name="day" type="date" value="${day}" max="${today()}" required></label></div>
    ${btns(false)}<button class="link" value="edit" formnovalidate>Change the goal (${fmtNum(h.target)} ${esc(h.unit || 'times')})</button>`,
  (b, fd) => (b === 'edit' ? habitDialog(h) : habitSet(h, Number(fd.v), { day: fd.day })));
}
function shopDialog(l = {}) {
  openDialog(`<h2>${l.id ? 'Edit list' : 'New shopping list'}</h2>
    <label>List name<input name="title" value="${esc(l.title)}" required placeholder="e.g. Kids"></label>
    ${l.id ? '' : '<label>Items (one per line, optional)<textarea name="items" rows="4" placeholder="Diapers&#10;Wet wipes&#10;Milk powder"></textarea></label>'}${btns(!!l.id)}`,
  async (btn, fd) => {
    if (btn === 'delete') return store.remove('tasks', l.id);
    if (l.id) return store.update('tasks', l.id, { title: fd.title.trim() });
    const steps = (fd.items || '').split('\n').map(x => x.trim()).filter(Boolean).map(t => ({ t, done: false, who: state.me.name }));
    return store.insert('tasks', { title: fd.title.trim(), kind: 'shop', steps, assignee: 'Anyone', repeat: 'none', done: false, created_by_name: state.me.name });
  });
}
async function setItem(listId, i, patch) {
  const l = find('tasks', listId); if (!l) return;
  const steps = (l.steps || []).map((x, k) => (k === i ? { ...x, ...patch } : x));
  l.steps = steps; render();
  await store.update('tasks', listId, { steps });
}

// Items with "transfer" in the name (e.g. "Transfer to India") are money moved, not spent.
const kindFor = (cat, incoming) => cat === HOLD_CAT || cat === INV_IN ? 'transfer' : cat === 'Transfers' || /transfer/i.test(cat || '') ? 'transfer' : cat === 'Investments' ? 'invest' : cat === 'Income' || cat === 'Refunds' || incoming ? 'income' : 'spend';

function txDialog(t = {}, onSaved) {
  const out = t.amount === undefined ? true : t.amount < 0;
  openDialog(`<h2>${t.id ? 'Edit' : 'Add spending'}</h2>
    <div class="seg2"><label class="inline"><input type="radio" name="dir" value="out" ${out ? 'checked' : ''}> Money out</label><label class="inline"><input type="radio" name="dir" value="in" ${!out ? 'checked' : ''}> Money in</label></div>
    <div class="pair"><label>Amount<input name="amount" type="number" step="0.01" value="${t.amount !== undefined ? Math.abs(t.amount) : ''}" required></label><label>Currency${curSel(t.currency || disp())}</label></div>
    <label>Where / what<input name="payee" value="${esc(t.payee)}"></label>
    <div class="pair"><label>Category<select name="category">${catNames().map(c => `<option ${c === (t.category || 'Groceries') ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></label>
    <label>Date<input name="date" type="date" value="${esc(t.date || today())}" required></label></div>
    ${acctSel(t.account_id)}
    ${t.id && t.payee ? `<label class="inline"><input type="checkbox" name="rule"> Always file ${esc(t.payee)} under this category</label>` : ''}
    ${t.sent ? `<p class="sm muted">Apple Pay sent: <b data-mask="${esc(t.sent)}"></b></p>` : ''}
    ${t.description ? `<p class="xs muted">${esc(maskText(t.description))}</p>` : ''}${btns(!!t.id)}`,
  async (btn, fd) => {
    if (btn === 'delete') return store.remove('transactions', t.id);
    const kind = kindFor(fd.category, fd.dir === 'in');
    const row = { amount: Math.abs(Number(fd.amount)) * (fd.dir === 'in' ? 1 : -1), currency: fd.currency, payee: fd.payee.trim(), category: fd.category, kind, date: fd.date, account_id: fd.account_id || null };
    if (!t.id) { await store.insert('transactions', { ...row, source: t.source || 'manual', by_name: t.by_name || state.me.name }); return onSaved?.(); }
    await store.update('transactions', t.id, row);
    if (fd.rule && t.payee) {
      const ex = state.data.payee_rules.find(r => r.payee === t.payee);
      if (ex) await store.update('payee_rules', ex.id, { category: fd.category, kind }); else await store.insert('payee_rules', { payee: t.payee, category: fd.category, kind });
      for (const o of state.data.transactions.filter(x => x.payee === t.payee && x.id !== t.id)) await store.update('transactions', o.id, { category: fd.category, kind });
    }
  });
}

// Reset: two confirmations, the second needs RESET typed.
const RESET_ORDER = ['investment_values', 'investments', 'bill_events', 'bills', 'task_log', 'tasks', 'transactions', 'accounts', 'budget_plans', 'inbox', 'payee_rules', 'suggestions', 'day_notes'];
function resetStep1() {
  openDialog(`<h2>Reset all data?</h2>
    <p>This deletes everything in the app for <b>both</b> of you: transactions, budget plans, bills and reminders, accounts, investments, to-dos, habits, shopping lists, goals, plans and mapping rules. It also deletes your own mood and journal, but not the other person's.</p>
    <p class="sm muted">Your logins stay. Tap "Back up first" in Settings if you might want it back.</p>
    <label class="inline"><input type="checkbox" name="keep" checked> Keep settings (Google Sheet link, month start day, exchange rate, names)</label>
    <div class="actions"><button class="danger" value="next">Continue</button><button value="cancel" formnovalidate>Cancel</button></div>`,
  async (_b, fd) => resetStep2(!!fd.keep));
}
function resetStep2(keepSettings) {
  openDialog(`<h2>Are you sure?</h2><p>This can't be undone. Type <b>RESET</b> to delete everything.</p>
    <label>Type RESET<input name="c" autocomplete="off" autocapitalize="characters" required></label>
    <div class="actions"><button class="danger" value="go">Delete everything</button><button value="cancel" formnovalidate>Cancel</button></div>`,
  async (_b, fd) => {
    if ((fd.c || '').trim().toUpperCase() !== 'RESET') { toast('Not reset: RESET wasn\'t typed'); return; }
    state.busy = 'Deleting all data…'; render();
    try {
      for (const t of RESET_ORDER) await store.clear(t, t === 'suggestions' && keepSettings ? { col: 'status', val: 'setting' } : null);
      if (!keepSettings) { try { const s = localSettings(); localStorage.setItem('hh:settings', JSON.stringify({ display: s.display })); } catch {} }
      state.importResult = null; state.review = null;
    } finally { state.busy = null; }
    await refresh(); go('home'); toast('All data deleted');
  });
}
function invRename(k) {
  openDialog(`<h2>Rename</h2><p class="sm muted">In your sheet: <b>${esc(k)}</b>. The app shows your name instead, on every phone, and keeps it each time it reads the sheet.</p>
    <label>Show as<input name="n" value="${esc(invNames()[k] || '')}" placeholder="${esc(k)}" autocomplete="off"></label>
    <p class="xs muted">Leave empty to use the sheet's name.</p>${btns(false)}`,
  async (_b, fd) => {
    const names = { ...invNames() }, n = (fd.n || '').trim();
    if (n && n !== k) names[k] = n; else delete names[k];
    saveSettings({ invNames: names }); render();
  });
}
function invDialog(i = {}) {
  openDialog(`<h2>${i.id ? 'Update investment' : 'Add investment'}</h2>
    <label>Name<input name="name" value="${esc(i.name)}" required placeholder="e.g. EPF"></label>
    <div class="pair"><label>Type<select name="type">${[...new Set([...(i.type ? [i.type] : []), ...INV_TYPES])].map(t => `<option ${i.type === t ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label><label>Whose${ownerSel(i.owner)}</label></div>
    <div class="pair"><label>Value today<input name="value" type="number" step="0.01" value="${esc(i.value)}" required></label><label>Currency${curSel(i.currency || disp())}</label></div>
    <div class="pair"><label>Notes<input name="notes" value="${esc(i.notes)}" placeholder="e.g. 4 holdings, Rakuten Trade"></label><label>Money from<select name="country">${COUNTRIES.map(({ c }) => `<option ${invCountry(i.id ? i : { currency: i.currency || disp() }) === c ? 'selected' : ''}>${c}</option>`).join('')}</select></label></div>
    ${i.sheet_key ? `<p class="xs muted">This comes from your Google Sheet. Change it there: Refresh replaces edits made here. To show it under another name, open it in Invest and tap Rename.</p>` : ''}${btns(!!i.id)}`,
  async (btn, fd) => {
    if (btn === 'delete') return store.remove('investments', i.id);
    const value = Number(fd.value);
    const row = { name: fd.name.trim(), type: fd.type, owner: fd.owner, currency: fd.currency, notes: fd.notes, country: fd.country, value, value_date: today() };
    // Before the country column exists, save without it.
    const save = async fn => { try { return await fn(row); } catch (e) { if (!/country/i.test(e.message || '')) throw e; const { country, ...r } = row; return fn(r); } };
    let id = i.id;
    if (i.id) await save(r => store.update('investments', i.id, { ...r, prev_value: Number(i.value) !== value ? i.value : i.prev_value ?? null }));
    else id = (await save(r => store.insert('investments', { ...r, prev_value: null }))).id;
    await store.insert('investment_values', { investment_id: id, date: today(), value });
  });
}

function acctDialog(a = {}) {
  openDialog(`<h2>${a.id ? 'Edit account' : 'Add account'}</h2>
    <label>Name<input name="name" value="${esc(a.name)}" required placeholder="e.g. Maybank joint"></label>
    <div class="pair"><label>Bank<input name="bank" value="${esc(a.bank)}" placeholder="Maybank"></label><label>Currency${curSel(a.currency)}</label></div>
    <div class="pair"><label>Balance<input name="balance" type="number" step="0.01" value="${esc(a.balance)}"></label><label>Whose${ownerSel(a.owner)}</label></div>${btns(!!a.id)}`,
  async (btn, fd) => {
    if (btn === 'delete') return store.remove('accounts', a.id);
    const row = { name: fd.name.trim(), bank: fd.bank.trim(), currency: fd.currency, balance: fd.balance === '' ? null : Number(fd.balance), owner: fd.owner, balance_date: Number(fd.balance) !== Number(a.balance) ? today() : a.balance_date || today() };
    return a.id ? store.update('accounts', a.id, row) : store.insert('accounts', row);
  });
}

function planDialog() {
  const cyc = cycleAt();
  const ex = planFor(cyc.start);
  const base = ex || lastPlan() || { income: '', categories: DEFAULT_CATEGORIES, currency: disp() };
  // Every item with spending this month shows up here (limit 0 if it isn't planned yet), A–Z.
  const have = new Set(planItems(base).map(c => catKey(c.name)));
  const actualOnly = cycleSummary(cyc).cats.filter(c => c.spent && !have.has(catKey(c.name)) && !isSelfTransfer(c.name) && ![HOLD_CAT, 'Transfers', 'Income', INV_IN].includes(c.name))
    .map(c => ({ name: c.name, limit: 0, actual: true }));
  const rows = [...planItems(base), ...actualOnly].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })).concat([{ name: '', limit: '' }, { name: '', limit: '' }]);
  const dlg = openDialog(`<h2>Plan ${fmtShort(cyc.start)} – ${fmtShort(cyc.end)}</h2>
    <div class="pair"><label>Expected income<input name="income" type="number" step="0.01" value="${esc(base.income)}" placeholder="Take-home, both"></label><label>Currency${curSel(base.currency || disp())}</label></div>
    <div class="pair"><label>Investment budget each month<input name="invest_target" type="number" step="1" value="${esc(base.invest_target)}" placeholder="Malaysia + India"></label>
    <label>Of which to India<input name="india_share" type="number" step="1" value="${esc(indiaShare(base) || '')}" placeholder="Sent via Instarem"></label></div>
    <p class="xs muted invsplit"></p>
    <p class="sm muted">Monthly limit per item, including bills like rent and car EMI: the budget compares this plan with what was actually paid. Clear a name to remove it.</p>
    ${rows.map((c, i) => `<div class="pair"><input name="n${i}" value="${esc(c.name)}" placeholder="New category" aria-label="Category name"><input name="l${i}" type="number" step="1" value="${c.actual ? '' : esc(c.limit)}" placeholder="${c.actual ? 'Not planned yet' : 'Limit'}" aria-label="Limit"></div>`).join('')}
    <div class="planledger" aria-live="polite"></div>
    ${btns(false)}`,
  async (_b, fd) => {
    const categories = rows.map((_, i) => ({ name: (fd[`n${i}`] || '').trim(), limit: Number(fd[`l${i}`] || 0) })).filter(c => c.name && !c.name.startsWith('__'));
    if (Number(fd.india_share) > 0) categories.push({ name: SHARE_KEY, limit: Math.min(Number(fd.india_share), Number(fd.invest_target || 0)) });
    const row = { cycle_start: cyc.start, income: Number(fd.income || 0), currency: fd.currency, invest_target: Number(fd.invest_target || 0), categories };
    return ex ? store.update('budget_plans', ex.id, row) : store.insert('budget_plans', row);
  });
  // Live ledger while typing, in the plan's currency.
  const form = dlg.querySelector('form'), box = dlg.querySelector('.planledger');
  const upd = () => {
    const fd = Object.fromEntries(new FormData(form)), cur = fd.currency || disp();
    const toDisp = v => convert(Number(v || 0), cur, disp());
    const nm = i => (fd[`n${i}`] || '').trim();
    const cats = rows.reduce((s, _, i) => s + (nm(i) && !isInsurance(nm(i)) ? toDisp(fd[`l${i}`]) : 0), 0);
    const ins = rows.reduce((s, _, i) => s + (nm(i) && isInsurance(nm(i)) ? toDisp(fd[`l${i}`]) : 0), 0);
    const inv = Number(fd.invest_target || 0), ind = Math.min(Number(fd.india_share || 0), inv);
    dlg.querySelector('.invsplit').textContent = inv ? `Malaysia ${fmt(inv - ind, cur, { decimals: 0 })} · India ${fmt(ind, cur, { decimals: 0 })}` : '';
    box.innerHTML = ledgerLines({ income: toDisp(fd.income), cats, invest: toDisp(inv), india: toDisp(ind), ins }).html;
  };
  form.addEventListener('input', upd); upd();
}

function smsDialog() {
  openDialog(`<h2>Paste bank SMS</h2><p class="sm muted">Copy one or more bank or e-wallet messages and paste them. Leave a blank line between messages.</p>
    <textarea name="text" rows="7" required placeholder="Maybank: RM45.20 spent at GRABFOOD on 12/12/26…"></textarea>
    <div class="actions"><button class="primary" value="read">Read messages</button><button value="cancel" formnovalidate>Cancel</button></div>`,
  async (_b, fd) => startReview('sms', smsToItems(fd.text)));
}

// ---------- imports ----------
// An Apple Pay purchase whose amount couldn't be read (another currency, or none sent): a person fills it in.
function applePayAdd(m) {
  const p = readApplePay(m.text);
  txDialog({ payee: p.merchant, date: todayISO(new Date(m.created_at)), currency: 'MYR', category: 'Other', source: AP, by_name: m.by_name, account_id: cardAccount(p.card),
    sent: p.amount }, () => store.update('inbox', m.id, { processed: true }));
}
const ownOpts = () => ({ ownNames: settings().ownNames || [] });
const applyRules = t => {
  const r = state.data.payee_rules.find(x => x.payee === t.payee);
  return r ? { ...t, payee: r.rename_to || t.payee, category: r.category || t.category, kind: r.kind || t.kind } : t;
};
// Rename a payee on past transactions and remember it for future imports.
async function renamePayee(from, to) {
  if (!from || !to || from === to) return;
  for (const t of state.data.transactions.filter(x => x.payee === from)) await store.update('transactions', t.id, { payee: to });
  const ex = state.data.payee_rules.find(r => r.payee === from);
  if (ex) await store.update('payee_rules', ex.id, { rename_to: to });
  else await store.insert('payee_rules', { payee: from, rename_to: to, category: null, kind: null });
  for (const r of state.data.payee_rules.filter(x => x.rename_to === from)) await store.update('payee_rules', r.id, { rename_to: to });
}
const billish = t => /Rent|Insurance|Subscriptions/.test(t.category);

function smsToItems(text) {
  return parseSmsBatch(text, today()).map(s => {
    const c = applyRules(classify({ date: s.date, description: s.raw, amount: s.amount }, ownOpts()));
    const payee = s.merchant && s.merchant !== 'Unknown' && !/^(Maybank|CIMB|ICICI)$/i.test(s.merchant) ? s.merchant : c.payee;
    return { ...c, payee, currency: s.currency, raw: s.raw };
  });
}

function startReview(source, items, preview) { state.review = { source, items, preview }; go('review'); }

async function saveReview(fd) {
  const r = state.review;
  const account_id = fd.account || null;
  if (account_id) saveSettings({ lastShotAcct: account_id });
  let n = 0, fixed = 0;
  // Payments already in (e.g. an earlier upload without a bank): give them this bank.
  if (account_id) for (const id of r.existing || []) { const t = find('transactions', id); if (t && !t.account_id) { await store.update('transactions', id, { account_id }); fixed++; } }
  for (const [i, t] of r.items.entries()) {
    if (!fd[`k${i}`]) continue;
    const amount = Math.abs(Number(fd[`a${i}`] || t.amount)) * (t.amount > 0 ? 1 : -1);
    const payee = (fd[`p${i}`] || t.payee).trim();
    const date = fd[`d${i}`] || t.date;
    n++;
    if (fd[`c${i}`] === '__bill') {
      await store.insert('bills', { name: payee, amount: Math.abs(amount), currency: t.currency, variable: false, frequency: 'monthly', start_date: addMonths(date, 1), account_id, active: true, notes: `From ${r.source}` });
      continue;
    }
    const category = fd[`c${i}`] || t.category;
    if (category !== t.category && category !== 'Other') await rememberPayee(t.payee, category, kindFor(category, amount > 0));
    await store.insert('transactions', { date, amount, currency: t.currency, payee, category, kind: kindFor(category, amount > 0), description: t.raw || t.description || '', account_id, source: r.source, by_name: state.me.name });
  }
  const acctName = account_id ? find('accounts', account_id)?.name || 'that bank' : '';
  state.review = null;
  state.mapAcct = account_id ? bankKey(account_id) : state.mapAcct;
  go(account_id ? 'map' : 'budget');
  toast([n ? `Added ${n}` : '', fixed ? `${fixed} already in now set to ${acctName}` : ''].filter(Boolean).join(' · ') || 'Nothing new to add');
}

// An Apple Pay row from the inbox as a transaction, or null when the amount can't be read (it then waits on the Add screen).
function applePayTx(m) {
  const p = readApplePay(m.text), a = parseAmount(p.amount);
  if (!a) return null;
  const shop = p.merchant || 'Apple Pay';
  const c = applyRules(classify({ date: todayISO(new Date(m.created_at)), description: shop, amount: -a.amount }, ownOpts()));
  // Apple Pay already writes names properly ("McDonald's"): keep its spelling unless the payee was renamed.
  const payee = c.payee.toLowerCase() === shop.toLowerCase() && /[a-z]/.test(shop) ? shop : c.payee;
  return { key: `${AP}|${m.id}`, date: c.date, amount: c.amount, currency: a.currency, payee, category: c.category, kind: c.kind,
    description: ['Apple Pay', shop, p.card].filter(Boolean).join(' · '), source: AP, by_name: m.by_name || null, account_id: cardAccount(p.card), created_at: m.created_at };
}
// CIMB's Apple Pay cards are credit cards, so prefer the card account over the savings one.
const cardAccount = card => (/cimb/i.test(card || '') && state.data.accounts.find(a => a.bank === 'CIMB Card')?.id) || guessAccount(card || '');

async function processInbox() {
  for (const m of state.data.inbox.filter(i => !i.processed)) {
    if (readApplePay(m.text)) {
      const t = applePayTx(m);
      if (!t) continue;
      await store.insertMany('transactions', [t]);
      await store.update('inbox', m.id, { processed: true });
      continue;
    }
    // Keyed by inbox id so both phones processing at once can't add it twice.
    await store.insertMany('transactions', smsToItems(m.text).map((t, i) => ({ key: `sms|${m.id}|${i}`, date: t.date, amount: t.amount, currency: t.currency, payee: t.payee, category: t.category, kind: t.kind, description: t.raw, source: 'sms', by_name: m.by_name || null, account_id: guessAccount(m.text) })));
    await store.update('inbox', m.id, { processed: true });
  }
}
const guessAccount = text => state.data.accounts.find(a => a.bank && text.toUpperCase().includes(a.bank.toUpperCase()))?.id || null;

async function importStatements(files) {
  const result = { files: [], errors: [], bills: [] };
  const keys = new Set(state.data.transactions.map(t => t.key).filter(Boolean));
  const fresh = [];
  for (const f of files) {
    try {
      state.busy = `Reading ${f.name}…`; render();
      const got = await parseFile(f);
      const parts = Array.isArray(got) ? got : [got];
      if (!parts.some(p => p.transactions.length)) throw new Error('no transactions found');
      for (const parsed of parts) {
      let a = await accountFor(parsed);
      let added = 0, dupes = 0;
      const sorted = parsed.transactions.slice().sort((x, y) => x.date.localeCompare(y.date));
      for (const raw of sorted) {
        const key = txKey(a.id, raw);
        if (keys.has(key)) { dupes++; continue; }
        keys.add(key);
        const c = applyRules(classify(raw, ownOpts()));
        fresh.push({ key, account_id: a.id, currency: parsed.currency, date: c.date, amount: c.amount, balance: raw.balance ?? c.balance ?? null, description: c.description, payee: c.payee, category: c.category, kind: c.kind, source: 'statement' });
        added++;
      }
      const last = sorted.at(-1);
      const cur = state.data.accounts.find(x => x.id === a.id) || a;
      if (last?.balance !== undefined && (!cur.balance_date || last.date >= cur.balance_date)) {
        await store.update('accounts', a.id, { balance: last.balance, balance_date: last.date });
        Object.assign(cur, { balance: last.balance, balance_date: last.date });
      }
      result.files.push({ name: parts.length > 1 ? `${f.name} · ${a.name}` : f.name, bank: parsed.bank, currency: parsed.currency, added, dupes, from: sorted[0].date, to: last.date });
      }
    } catch (e) { result.errors.push(`${f.name}: ${e.message || e}`); }
  }
  // Card holds and their refunds don't count anywhere.
  const holds = holdPairs(fresh, (t, i) => i);
  fresh.forEach((t, i) => { if (holds.has(i)) Object.assign(t, { category: HOLD_CAT, kind: 'transfer' }); });
  // Purchases already in from Apple Pay: keep the statement's row and drop the Apple Pay one, so each counts once.
  const taps = matchApplePay(fresh, state.data.transactions, bankKey);
  for (const [i, tap] of taps) fresh[i] = absorb(fresh[i], tap);
  state.busy = `Saving ${fresh.length} transactions…`; render();
  // One batch can't mix rows with and without a column, so every row says who paid.
  await store.insertMany('transactions', fresh.map(t => ({ by_name: null, ...t })));
  for (const tap of taps.values()) await store.remove('transactions', tap.id);
  const existing = new Set(state.data.bills.map(b => b.name.toLowerCase()));
  result.bills = detectBills([...state.data.transactions, ...fresh], today()).filter(b => !existing.has(b.name.toLowerCase())).slice(0, 25)
    .map(b => ({ ...b, pre: b.nach || b.months >= 4 && !/Shopping|Eating out|Groceries|Car & transport|Health|Travel/.test(b.category) }));
  state.busy = null;
  state.importResult = result;
  await refresh();
}

// Which of your accounts a statement belongs to. Statements that name the account number (…1234) get their own account;
// an older account imported without a number is claimed by the statement whose payees look like its own.
async function accountFor(parsed) {
  const same = state.data.accounts.filter(x => x.bank === parsed.bank && x.currency === parsed.currency);
  if (!parsed.accountNo) {
    const a = same[0];
    if (a) return a;
  } else {
    const tag = `…${parsed.accountNo}`;
    const byNo = same.find(x => (x.name || '').includes(tag));
    if (byNo) return byNo;
    const payees = new Set(parsed.transactions.map(t => applyRules(classify(t, ownOpts())).payee).filter(p => p && !/^Own transfer/.test(p)));
    let best = null, score = 0;
    for (const x of same.filter(x => !/…\d{4}/.test(x.name || ''))) {
      const mine = new Set(state.data.transactions.filter(t => t.account_id === x.id).map(t => t.payee));
      const n = [...payees].filter(p => mine.has(p)).length;
      if (n > score) { best = x; score = n; }
    }
    if (best && score >= 3) {
      const name = parsed.accountName || `${best.name} ${tag}`;
      await store.update('accounts', best.id, { name });
      best.name = name;
      return best;
    }
  }
  const a = await store.insert('accounts', { name: parsed.accountName || parsed.bank, bank: parsed.bank, currency: parsed.currency, owner: people()[0], balance: null });
  state.data.accounts.push(a);
  return a;
}

async function parseFile(f) {
  const { parseStatementLines, parseStatementRows, parseCSV } = await import('./import/banks.js');
  const name = f.name.toLowerCase();
  if (name.endsWith('.pdf')) {
    const { pdfToLines } = await import('./import/pdftext.js');
    return parseStatementLines(await pdfToLines(new Uint8Array(await f.arrayBuffer())));
  }
  if (name.endsWith('.csv')) return parseStatementRows(parseCSV(await f.text()));
  const XLSX = await import('xlsx');
  const wb = XLSX.read(await f.arrayBuffer());
  return parseStatementRows(XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: false }));
}

async function readScreenshot(input) {
  const files = (Array.isArray(input) ? input : [input]).filter(Boolean);
  if (!files.length) return;
  const many = files.length > 1;
  state.busy = `Reading ${many ? `${files.length} screenshots` : 'screenshot'} on this device…`; render();
  try {
    const { ocrImage, itemsFromText } = await import('./ocr.js');
    const items = [], dup = new Set(), errors = [];
    for (const [n, file] of files.entries()) {
      try {
        const text = await ocrImage(file, p => { state.busy = `Reading screenshot${many ? ` ${n + 1} of ${files.length}` : ''}… ${Math.round(p * 100)}%`; render(); });
        for (const it of itemsFromText(text, today())) {
          const c = applyRules(classify({ date: it.date, description: it.line, amount: it.amount }, ownOpts()));
          const x = { ...c, payee: it.merchant || c.payee, currency: it.currency };
          // Overlapping screenshots of the same list: keep each payment once.
          const k = `${x.payee.toLowerCase()}|${x.amount}|${x.date}`;
          if (dup.has(k)) continue; dup.add(k); items.push(x);
        }
      } catch (e) { errors.push(`${file.name || `Picture ${n + 1}`}: ${e.message || e}`); }
    }
    // Already in from a statement (same day, same amount, same direction): leave it out.
    const have = new Map(state.data.transactions.map(t => [`${t.date}|${Number(t.amount).toFixed(2)}`, t]));
    const existing = items.map(it => have.get(`${it.date}|${Number(it.amount).toFixed(2)}`)).filter(Boolean);
    const fresh = items.filter(it => !have.has(`${it.date}|${Number(it.amount).toFixed(2)}`));
    // Or already in from Apple Pay, which the bank may list a few days later.
    const taps = matchApplePay(fresh, state.data.transactions.filter(t => !existing.includes(t)), bankKey);
    existing.push(...taps.values());
    items.length = 0; items.push(...fresh.filter((_, i) => !taps.has(i)));
    const billNames = state.data.bills.map(b => (b.name || '').toLowerCase()).filter(n => n.length >= 4);
    for (const it of items) it.asBill = it.amount < 0 && (/Insurance|Subscriptions/.test(it.category) || billNames.some(n => it.payee.toLowerCase().includes(n)));
    state.busy = null;
    if (errors.length && !items.length) throw new Error(errors.join('; '));
    startReview('screenshot', items, files.map(f => URL.createObjectURL(f)));
    state.review.existing = existing.map(t => t.id); render();
    if (errors.length) toast(`Couldn't read ${errors.length} picture${errors.length > 1 ? 's' : ''}`);
  } catch (e) { state.busy = null; state.error = `Couldn't read that picture: ${e.message || e}`; render(); }
}

// ---------- To-dos tab ----------
// Day-to-day spending against a daily limit: yours if you set one, else worked out from this month's budget.
const billNameSet = () => new Set(state.data.bills.map(b => (b.name || '').trim().toLowerCase()));
const spendOn = day => { const names = billNameSet(); return state.data.transactions.filter(t => t.date === day && isDaily(t, names)).reduce((s, t) => s - inDisp(t.amount, t.currency), 0); };
// No payment on or after a day means it hasn't been imported yet, which isn't the same as spending nothing.
const spendKnown = day => state.data.transactions.some(t => t.date >= day && t.date <= today() && t.amount < 0);
function budgetDayLimit() {
  const cyc = thisCycle(), plan = planFor(cyc.start);
  if (!plan) return 0;
  const every = { monthly: 1, quarterly: 3, 'half-yearly': 6, yearly: 12 };
  const bills = state.data.bills.filter(b => b.active !== false && every[b.frequency]).map(b => ({ name: b.name, category: billCat(b), monthly: inDisp(b.amount, b.currency) / every[b.frequency] }));
  return dailyLimit(planItems(plan).map(i => ({ name: i.name, limit: inDisp(i.limit, plan.currency) })), bills, daysBetweenISO(cyc.end, cyc.start) + 1);
}
const dayLimit = () => { const l = settings().dayLimit; return l?.amount ? inDisp(l.amount, l.currency) : budgetDayLimit(); };
function dayLimitDialog() {
  const own = settings().dayLimit?.amount, auto = budgetDayLimit(), v = dayLimit();
  openDialog(`<h2>Daily spending</h2><p class="sm muted">The most to spend in a day for both of you. Bills, rent, insurance and subscriptions aren't counted.</p>
    <label>Daily limit (${disp()})<input class="secret" name="v" type="number" step="1" min="0" inputmode="decimal" value="${own && v ? Math.round(v) : ''}" placeholder="${auto ? 'From your budget' : 'e.g. 200'}"></label>
    ${auto ? '<p class="xs muted">Leave empty to use the amount worked out from your budget.</p>' : ''}
    ${btns(false)}<button class="link" value="add" formnovalidate>Add something you spent</button>`,
  async (b, fd) => { if (b === 'add') { go('add'); return; } saveSettings({ dayLimit: Number(fd.v) > 0 ? { amount: Number(fd.v), currency: disp() } : null }); render(); });
}
const screenEndpoint = () => healthEndpoint().replace('log_health', 'log_screen_time');
const todos = createTodos({ state, store, esc, D, F, fmtShort, today, people, personColor, pname, byAdder, find, act, render, openDialog, btns, stepsBar,
  kindOf, plainTasks, habits, shopLists, logDay, habitTotal, habitSet, habitDialog, habitLogDialog, healthOf, healthReady, healthEndpoint, screenEndpoint, publicKey, fmtNum,
  spendOn, spendKnown, dayLimit, dayLimitDialog, eyeBtn, pushOffer, pushOn, checkPush });
app.addEventListener('focusout', e => {
  if (!e.target.hasAttribute?.('data-keep')) return;
  setTimeout(() => { if (held) render(); }, 300); // after the tap that moved the focus has landed
});

// ---------- events ----------
// Sections marked data-open stay open when the screen redraws (e.g. after switching to Shortcuts and back).
app.addEventListener('toggle', e => { const k = e.target.dataset?.open; if (k) state.open = { ...state.open, [k]: e.target.open }; }, true);
app.addEventListener('click', e => {
  const el = e.target.closest('[data-act]');
  if (!el || el.tagName === 'INPUT') return;
  const { act: a, id, bill, due } = el.dataset;
  typingNow()?.blur(); // iPhones keep the field focused when a button is tapped
  const me = state.me.name, now = new Date().toISOString();
  const ev = status => act(async () => {
    const ex = state.data.bill_events.find(x => x.bill_id === bill && x.due_date === due);
    if (ex) await store.update('bill_events', ex.id, { status, by_name: me, at: now });
    else await store.insert('bill_events', { bill_id: bill, due_date: due, status, by_name: me, at: now });
  }, status === 'funded' ? 'Marked as funded' : 'Marked as paid');
  const H = {
    dismiss: () => { state.error = null; render(); },
    rvflip: () => { const t = state.review?.items[+el.dataset.i]; if (t) { t.amount = -t.amount; if (t.amount > 0) t.asBill = false; render(); } },
    eye: () => { showAmounts(amountsHidden()); render(); },
    cur: () => { saveSettings({ display: el.dataset.c }); render(); },
    funded: () => ev('funded'), paid: () => ev('paid'),
    'undo-event': () => act(() => store.remove('bill_events', id)),
    'bill-new': () => billDialog(), 'bill-edit': () => billDialog(find('bills', id)),
    ics: () => download('household-bills.ics', icsForBills(), 'text/calendar'),
    notify: async () => { if ('Notification' in window) { await Notification.requestPermission(); await checkPush(); } render(); notifyDueBills(); },
    'task-yes': () => act(async () => {
      const t = find('tasks', id);
      if (!t.done) await store.insert('task_log', { task_id: id, title: t.title, by_name: me, at: now });
      if (t.repeat && t.repeat !== 'none') await store.update('tasks', id, { due_date: nextTaskDue(t, today()), last_done_by: me, last_done_at: now, done: false });
      else await store.update('tasks', id, { done: true, done_by: me, done_at: now });
    }),
    'task-del': () => act(async () => { const t = find('tasks', id); await store.remove('tasks', id); toast(`Deleted "${t?.title || 'to-do'}"`); }),
    'task-no': () => act(async () => {
      const t = find('tasks', id);
      if (!t.done) return;
      const last = state.data.task_log.filter(r => r.task_id === id).sort((a, b) => (b.at || '').localeCompare(a.at || ''))[0];
      if (last) await store.remove('task_log', last.id);
      await store.update('tasks', id, { done: false, done_by: null, done_at: null });
    }),
    'task-edit': () => taskDialog(find('tasks', id)), 'task-new': () => taskDialog(),
    'task-filter': () => { state.taskFilter = el.dataset.f; render(); },
    'habit-new': () => habitDialog(), 'habit-edit': () => habitDialog(find('tasks', id)),
    'shop-new': () => shopDialog(), 'shop-edit': () => shopDialog(find('tasks', id)),
    'shop-clear': () => act(async () => { const l = find('tasks', id); await store.update('tasks', id, { steps: (l.steps || []).filter(x => !x.done) }); }),
    'item-yes': () => act(() => setItem(id, Number(el.dataset.i), { done: true, by: me, at: new Date().toISOString() })),
    'item-no': () => act(() => setItem(id, Number(el.dataset.i), { done: false, by: null, at: null })),
    'act-mode': () => { state.actMode = el.dataset.m; render(); },
    cmp: () => { state.cmp = el.dataset.m; render(); },
    cyc: () => { state.cycleOffset += Number(el.dataset.d); render(); },
    'start-day': () => openDialog(`<h2>When does your month start?</h2><p class="sm muted">Usually payday. The budget runs from this day to the day before it next month.</p>
      <label>Day of month<input name="d" type="number" min="1" max="31" value="${startDay()}" required></label>${btns(false)}`,
      async (_b, fd) => { saveSettings({ startDay: Math.min(31, Math.max(1, Number(fd.d))) }); state.cycleOffset = 0; render(); }),
    rate: () => openDialog(`<h2>MYR to INR rate</h2><p class="sm muted">Leave empty to use the daily rate.</p>
      <label>1 MYR = ₹<input name="r" type="number" step="0.01" value="${rateInfo().manual ? rate() : ''}" placeholder="${rate().toFixed(2)}"></label>${btns(false)}`,
      async (_b, fd) => { setManualRate(fd.r || null); saveSettings({ manualRate: fd.r ? Number(fd.r) : null }); render(); }),
    plan: () => planDialog(),
    'ap-add': () => applePayAdd(find('inbox', id)), 'ap-drop': () => act(() => store.update('inbox', id, { processed: true })),
    copy: () => act(async () => { await navigator.clipboard.writeText(el.dataset.text); el.textContent = 'Copied'; setTimeout(() => { el.textContent = 'Copy'; }, 1500); }),
    'tx-new': () => txDialog(), 'tx-edit': () => txDialog(find('transactions', id)),
    sms: () => smsDialog(),
    'sheet-sync': () => syncSheet(),
    'sheet-unlink': () => act(() => saveSheetConf({ url: '', token: '', at: null })),
    'inv-new': () => invDialog(), 'map-scope': () => { state.mapScope = el.dataset.s; render(); }, 'fix-holds': () => { const ids = [...holdPairs(state.data.transactions)]; act(async () => { for (const id of ids) { const t = find('transactions', id); if (t && t.category !== HOLD_CAT) await store.update('transactions', id, { category: HOLD_CAT, kind: 'transfer' }); } }, 'Holds no longer counted'); }, 'rm-dupes': () => { const list = shotDupes(); act(async () => { for (const t of list) await store.remove('transactions', t.id); }, `Removed ${list.length} duplicates`); }, 'cat-tx': () => { Object.assign(state, { mapCat: el.dataset.c, mapScope: 'cycle', mapOff: state.cycleOffset || 0, mapAcct: 'all', mapDir: 'all', mapQ: '', mapOpen: null, mapClosed: null }); go('map'); },
    'cat-sort': () => { const k = el.dataset.k, [ck, cd] = (state.catSort || 'spent:desc').split(':'); state.catSort = `${k}:${ck === k ? (cd === 'asc' ? 'desc' : 'asc') : k === 'name' ? 'asc' : 'desc'}`; render(); }, 'cat-clear': () => { state.mapCat = null; render(); }, 'map-none-mbb': () => { const { from, to } = mapScope(); const list = state.data.transactions.filter(t => t.date >= from && t.date <= to && t.amount && bankKey(t.account_id) === 'none'); act(async () => { const mb = maybankAccount() || await store.insert('accounts', { name: 'Maybank', bank: 'Maybank', currency: 'MYR', owner: people()[0], balance: null }); for (const t of list) await store.update('transactions', t.id, { account_id: mb.id }); }, `Moved ${list.length} to Maybank`); }, 'map-acct': () => { state.mapAcct = el.dataset.s; state.mapOpen = null; render(); }, 'map-month': () => { state.mapOff = Math.min(0, (state.mapOff || 0) + Number(el.dataset.d)); state.mapOpen = null; render(); }, 'map-dir': () => { state.mapDir = el.dataset.s; render(); },
    'map-open': () => { const k = el.dataset.k; if (state.mapCat) { state.mapClosed = state.mapClosed || new Set(); state.mapClosed.has(k) ? state.mapClosed.delete(k) : state.mapClosed.add(k); return render(); } state.mapOpen = state.mapOpen || new Set(); state.mapOpen.has(k) ? state.mapOpen.delete(k) : state.mapOpen.add(k); render(); }, 'inv-rename': () => invRename(el.dataset.k), 'inv-country': () => { state.invCountry = state.invCountry === el.dataset.c ? '' : el.dataset.c; render(); }, 'inv-edit': () => invDialog(find('investments', id)),
    'acct-new': () => acctDialog(), 'acct-edit': () => acctDialog(find('accounts', id)),
    'import-close': () => { state.importResult = null; render(); },
    export: async () => download(`household-backup-${today()}.json`, JSON.stringify(await store.exportAll()), 'application/json'),
    reset: () => resetStep1(),
    wipe: () => openDialog(`<h2>Erase everything on this device?</h2><p>This can't be undone. Back up first if unsure.</p><div class="actions"><button class="danger" value="save">Erase</button><button value="cancel" formnovalidate>Cancel</button></div>`,
      async () => { store.importAll(Object.fromEntries(TABLE_NAMES.map(t => [t, []]))); await refresh(); }),
    signout: () => store.signOut(),
    ...todos.actions(el),
  };
  H[a]?.();
});

app.addEventListener('change', async e => {
  const sug = e.target.closest('form[data-form="bill-suggest"]');
  if (sug && state.importResult && /^b\d+$/.test(e.target.name)) { state.importResult.bills[+e.target.name.slice(1)].pre = e.target.checked; return; }
  if (e.target.dataset.map !== undefined) {
    const x = state.mapList?.[+e.target.dataset.map], c = e.target.value;
    if (c === '__new') { render(); return x && newCategory(n => mapPayee(x, n), x.payee); }
    if (x && c && c !== 'Choose…') await act(() => mapPayee(x, c), `${x.payee} → ${c}`);
    return;
  }
  if (e.target.dataset.maptx !== undefined) {
    const t = find('transactions', e.target.dataset.maptx), c = e.target.value;
    if (!t) return;
    const save = n => store.update('transactions', t.id, { category: n, kind: kindFor(n, t.amount > 0) });
    if (c === '__new') { render(); return newCategory(save, t.payee); }
    await act(() => save(c), `Moved to ${c}`);
    return;
  }
  // Review: keep edits in state so a re-render (e.g. after adding a budget item) doesn't lose them.
  if (e.target.closest('form[data-form="review"]') && state.review) {
    const m = /^([pdack])(\d+)$/.exec(e.target.name || ''); const t = m && state.review.items[+m[2]];
    if (t) {
      const v = e.target.value;
      if (m[1] === 'p') t.payee = v;
      else if (m[1] === 'd') t.date = v;
      else if (m[1] === 'a') t.amount = Math.abs(Number(v) || 0) * (t.amount > 0 ? 1 : -1);
      else if (m[1] === 'k') t.skip = !e.target.checked;
      else if (v === '__bill') t.asBill = true;
      else if (v === '__new') { render(); newCategory(n => { t.asBill = false; t.category = n; render(); }, t.payee); }
      else { t.asBill = false; t.category = v; }
    }
    return;
  }
  const a = e.target.dataset.act;
  const files = [...(e.target.files || [])];
  if (!files.length || !a) return;
  e.target.value = '';
  if (a === 'statement') await importStatements(files);
  else if (a === 'shot') await readScreenshot(files.filter(f => !f.type || f.type.startsWith('image/')));
  else if (a === 'restore') { try { store.importAll(JSON.parse(await files[0].text())); await refresh(); } catch (err) { state.error = `Backup not readable: ${err.message}`; render(); } }
});

app.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.classList?.contains('tile')) { e.preventDefault(); e.target.querySelector('input')?.click(); } });

app.addEventListener('submit', e => {
  const form = e.target, kind = form.dataset.form;
  if (!kind) return;
  e.preventDefault();
  const fd = Object.fromEntries(new FormData(form));
  const me = state.me.name;
  if (kind === 'login') store.signIn(fd.email, fd.password).then(refresh).catch(err => { state.error = err.message; render(); });
  else if (kind === 'item-add') {
    const l = find('tasks', form.dataset.id);
    const items = fd.t.split(',').map(x => x.trim()).filter(Boolean).map(t => ({ t, done: false, who: state.me.name }));
    form.reset();
    const keep = document.activeElement?.name === 't';
    l.steps = [...(l.steps || []), ...items]; render();
    if (keep) app.querySelector(`form[data-form="item-add"][data-id="${l.id}"] input`)?.focus();
    act(async () => { await store.update('tasks', l.id, { steps: l.steps }); if (items.length) store.tellOther?.(l.id); });
  }
  else if (kind === 'task-quick') { form.reset(); act(() => addTask({ title: fd.title.trim(), assignee: 'Anyone', repeat: 'none', done: false, due_date: null })); }
  else if (kind === 'sheet') act(async () => { await saveSheetConf({ url: fd.url.trim(), token: fd.token.trim() }); await refresh(); await syncSheet(); });
  else if (kind === 'names') { saveSettings({ names: [fd.a.trim() || 'Me', fd.b.trim() || 'Partner'], currentUser: fd.me }); refresh(); }
  else if (kind === 'own') {
    const ownNames = fd.own.split('\n').map(s => s.trim()).filter(Boolean);
    saveSettings({ ownNames });
    act(async () => {
      for (const t of state.data.transactions.filter(t => t.source === 'statement')) {
        const c = applyRules(classify(t, { ownNames }));
        if (c.kind !== t.kind || c.category !== t.category) await store.update('transactions', t.id, { kind: c.kind, category: c.category });
      }
    }, 'Saved');
  } else if (kind === 'review') act(() => saveReview(fd));
  else if (kind === 'bill-suggest') {
    const picked = state.importResult.bills.filter((_, i) => fd[`b${i}`]);
    state.importResult = null;
    act(async () => {
      for (const b of picked) await store.insert('bills', { name: b.name, amount: b.amount, currency: b.currency, variable: b.variable, frequency: 'monthly', start_date: b.nextDue, account_id: b.account_id, active: true, notes: `Found in statements (${b.months} months)` });
      go('bills');
    }, `${picked.length} bills added`);
  }
});

// ---------- routing, push, start ----------
function route() {
  if (location.hash.startsWith('#habit?')) { habitFromUrl(new URLSearchParams(location.hash.slice(7))); return; }
  if (location.hash.startsWith('#planner?')) { plannerFromUrl(location.hash.slice(9)); return; }
  if (location.hash.startsWith('#todos-')) state.todoTab = location.hash.slice(7); // from a notification
  state.view = (location.hash.slice(1) || 'home').split('-')[0];
  if (state.view !== 'map') state.mapCat = null; // the "payments under one item" view ends when you leave Map
  state.error = null;
  render();
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', route);
// On a computer, a screenshot can also be pasted (Ctrl/⌘+V) or dropped on the Add page.
const imageFrom = list => [...(list || [])].find(f => f.type?.startsWith('image/'));
document.addEventListener('paste', e => {
  if (state.view !== 'add' || e.target.closest?.('input, textarea')) return;
  const f = imageFrom([...(e.clipboardData?.items || [])].map(i => i.kind === 'file' ? i.getAsFile() : null).filter(Boolean));
  if (f) { e.preventDefault(); readScreenshot(f); }
});
document.addEventListener('dragover', e => { if (state.view === 'add') e.preventDefault(); });
document.addEventListener('drop', e => {
  if (state.view !== 'add') return;
  e.preventDefault();
  const files = [...(e.dataTransfer?.files || [])];
  const imgs = files.filter(f => f.type?.startsWith('image/'));
  if (imgs.length) readScreenshot(imgs);
  else if (files.length) importStatements(files);
});
// Shortcut link: #habit?name=Walking&set=8234 (or add=500). Waits for data, then logs today and opens Habits.
async function habitFromUrl(q, tries = 0) {
  const name = (q.get('name') || '').trim().toLowerCase();
  const h = habits().find(x => x.title.trim().toLowerCase() === name);
  if (!h && tries < 20 && !(state.data.tasks || []).length) return setTimeout(() => habitFromUrl(q, tries + 1), 500);
  state.todoTab = 'today'; state.day = null;
  history.replaceState(null, '', '#todos');
  state.view = 'todos';
  if (!h) { state.error = `No habit called "${q.get('name')}". Check the name in the Shortcut.`; render(); return; }
  const v = Number(q.get('set') ?? q.get('add'));
  if (!Number.isNaN(v)) await act(() => habitSet(h, Math.round(v * 100) / 100, { add: q.has('add') }), `${h.title}: ${fmtNum(v)} ${h.unit || ''} logged`);
  render();
}
// Planner link: #planner?d=<json>. Waits until you're signed in and data has loaded, then asks before adding.
function plannerFromUrl(raw, tries = 0) {
  if (!state.loaded) { if (!tries) render(); if (tries < 600) setTimeout(() => plannerFromUrl(raw, tries + 1), 500); return; }
  history.replaceState(null, '', '#todos');
  state.view = 'todos'; render();
  todos.importLink(raw);
}
// After a new version is deployed, old pages can't load parts of the old one: reload once to pick up the new version.
window.addEventListener('vite:preloadError', e => {
  try { if (sessionStorage.getItem('hh:reloaded') === String(Math.floor(Date.now() / 60000))) return; sessionStorage.setItem('hh:reloaded', String(Math.floor(Date.now() / 60000))); } catch {}
  e.preventDefault(); location.reload();
});
document.addEventListener('visibilitychange', () => { if (document.hidden) hideOnLeave(); else refresh(); });
// Leaving the app hides amounts again, so it never reopens with them showing.
function hideOnLeave() {
  if (amountsHidden()) return;
  showAmounts(false);
  // Add and Review may have a file picker open or edits in progress: cover their amounts without redrawing the page.
  if (state.view === 'add' || state.view === 'review') document.documentElement.classList.add('cover');
  else render();
}
document.documentElement.classList.add('masked');
setInterval(notifyDueBills, 60 * 60 * 1000);

// Notifications on this device. The `notify` function in Supabase holds the keys; until it is deployed this stays off.
function canPush() { return store.kind === 'supabase' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window; }
// What the To-dos page says about notifications here: { can: true } offers the button, { why } explains why it isn't offered, null says nothing.
function pushOffer() {
  if (store.kind !== 'supabase' || state.push === 'on' || state.push === 'checking') return null;
  if (!canPush()) return { why: /iPhone|iPad/.test(navigator.userAgent) ? 'To get notifications, open this app from its Home Screen icon, not in Safari.' : 'This browser can\'t show notifications. Use the app on your iPhone\'s Home Screen.' };
  if (Notification.permission === 'denied') return { why: 'Notifications are blocked on this device. Allow them in its settings: on iPhone, Settings → Notifications → this app.' };
  return state.push === 'off' ? { can: true } : { why: `Notifications aren't ready: ${state.pushWhy || 'setup isn\'t finished'}.`, retry: true };
}
const bytes = k => Uint8Array.from(atob(k.replace(/-/g, '+').replace(/_/g, '/')), x => x.charCodeAt(0));
async function subscribePush() {
  if (!canPush()) return false;
  const key = await store.pushKey();
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  const same = sub && btoa(String.fromCharCode(...new Uint8Array(sub.options.applicationServerKey || []))) === btoa(String.fromCharCode(...bytes(key)));
  if (sub && !same) { await sub.unsubscribe(); sub = null; }
  sub ||= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(key) });
  await store.savePush(sub.toJSON());
  return true;
}
async function pushOn() {
  if (await Notification.requestPermission() !== 'granted') { checkPush(); return; }
  try { await subscribePush(); state.push = 'on'; toast('Notifications are on'); }
  catch (e) { state.error = `Couldn't turn notifications on: ${e.message || e}`; render(); }
}
// Once per opening: keep this device's sign-up fresh, or find out whether to offer it.
async function checkPush() {
  if (!canPush() || !store.signedIn) { state.push = 'none'; return; }
  try {
    if (Notification.permission === 'granted') { await subscribePush(); state.push = 'on'; }
    else { await store.pushKey(); state.push = 'off'; }
  } catch (e) { state.push = 'none'; state.pushWhy = e.message || String(e); }
  if (state.view === 'todos') render();
}

if ('serviceWorker' in navigator && import.meta.env.PROD) navigator.serviceWorker.register('sw.js').catch(() => {});
let refreshTimer;
store.onChange(() => { clearTimeout(refreshTimer); refreshTimer = setTimeout(refresh, 500); }); // many rows can sync at once
(async () => {
  if (import.meta.env.VITE_DEMO) (await import('./demo.js')).seedDemo(store);
  refreshRate(today()).then(changed => changed && render());
  route();
  await store.init();
  refresh();
})();
