// The To-dos tab: Today (the day against its goals), To-dos and Shopping.
// Longer-term goals live in the tasks table (kind 'goal', numbers in `steps`), so both phones share them.
import { addDays } from './logic.js';
import { icon } from './icons.js';
import { mask } from './money.js';
import { goalPct, readGoal, dayStatus, hm } from './planner.js';

const TABS = [['today', 'Today'], ['list', 'To-dos'], ['shop', 'Shopping']];

export function createTodos(c) {
  const { state, store, esc, D, F, fmtShort, today, people, personColor, pname, byAdder, find, act, render, openDialog, btns, stepsBar,
    kindOf, plainTasks, habits, shopLists, logDay, habitTotal, habitSet, habitDialog, habitLogDialog, healthOf, healthReady, healthEndpoint, screenEndpoint, publicKey, fmtNum, spendOn, spendKnown, dayLimit } = c;

  const goals = () => state.data.tasks.filter(t => kindOf(t) === 'goal');
  const viewDay = () => (state.day && state.day < today() ? state.day : today());
  const owner = t => (t.assignee && t.assignee !== 'Anyone' ? t.assignee : null);
  const box = on => `<span class="box ${on ? 'on' : ''}">${on ? icon('check', 16) : ''}</span>`;
  const tick = (on, action, attrs, body) => `<button class="tick" role="checkbox" aria-checked="${!!on}" data-act="${action}" ${attrs}>${box(on)}<span class="grow">${body}</span></button>`;
  const pen = (action, id, label) => `<button class="pen" data-act="${action}" data-id="${id}" aria-label="Edit ${esc(label)}">${icon('pen', 18)}</button>`;

  // ---------- Today: each number against its goal ----------
  const who = () => (people().includes(state.dayWho) ? state.dayWho : state.me.name);
  const forPerson = p => t => !owner(t) || owner(t) === p;
  const isScreen = h => healthOf(h) === 'screentime';
  const targetOf = h => Number(h.target) || 1;
  const isTick = h => (h.unit || 'times') === 'times' && targetOf(h) === 1;
  // Everything measured on one day: spending first, then this person's habits.
  function dayItems(day) {
    const isToday = day === today(), lim = dayLimit(), out = [];
    if (lim) {
      const value = spendOn(day);
      out.push({ kind: 'spend', title: 'Spending', value, target: lim, status: dayStatus({ value, target: lim, limit: true, known: spendKnown(day) }) });
    }
    for (const h of habits().filter(forPerson(who()))) {
      const value = habitTotal(h, day), target = targetOf(h), limit = isScreen(h);
      out.push({ kind: 'habit', h, title: h.title, value, target, limit, status: dayStatus({ value, target, limit, isToday, known: value > 0 }) });
    }
    return out;
  }
  const say = (x, v) => (x.kind === 'spend' ? F(v, { decimals: 0 }) : x.h.unit === 'minutes' ? hm(v) : `${fmtNum(v)} ${esc(x.h.unit || 'times')}`);
  function verdict(x) {
    const gap = Math.abs(x.target - x.value), limit = x.kind === 'spend' || x.limit;
    if (x.status === 'unknown') return ['muted', 'No number yet'];
    if (x.status === 'good') return ['green b', limit ? `${say(x, gap)} under` : 'Done'];
    if (x.status === 'over') return ['red b', `${say(x, gap)} over`];
    return x.status === 'todo' ? ['muted', `${say(x, gap)} to go`] : ['red', 'Missed'];
  }
  function dayRow(x) {
    const [cls, text] = verdict(x);
    if (x.kind === 'habit' && isTick(x.h)) return `<li class="trow">${tick(x.status === 'good', 'habit-tick', `data-id="${x.h.id}"`, `<span class="t">${esc(x.title)}</span>`)}${pen('habit-edit', x.h.id, x.title)}</li>`;
    const w = x.status === 'unknown' ? 0 : Math.min(100, (x.value / x.target) * 100);
    return `<li><button class="drow" data-act="${x.kind === 'spend' ? 'day-limit' : 'habit-log'}" ${x.h ? `data-id="${x.h.id}"` : ''}>
      <span class="row"><b>${esc(x.title)}</b><span class="${cls}">${text}</span></span>
      <span class="bar"><i class="${x.status === 'over' ? 'over' : ''}" style="width:${w.toFixed(1)}%"></i></span>
      <span class="muted sm">${x.status === 'unknown' ? '' : `${x.kind === 'habit' && x.h.unit !== 'minutes' ? fmtNum(x.value) : say(x, x.value)} of `}${x.kind === 'spend' || x.limit ? 'max ' : ''}${say(x, x.target)}</span></button></li>`;
  }
  function todayPage() {
    const day = viewDay(), t0 = today(), items = dayItems(day), good = l => l.filter(x => x.status === 'good').length, counted = l => l.filter(x => x.status !== 'unknown').length;
    const n = good(items), m = counted(items), others = people().filter(p => habits().some(h => owner(h) === p));
    const week = Array.from({ length: 7 }, (_, i) => addDays(t0, i - 6));
    const noScreen = who() === state.me.name && !habits().some(h => isScreen(h) && forPerson(state.me.name)(h));
    return `${others.length > 1 ? `<div class="pills" role="group" aria-label="Whose day">${people().map(p => `<button class="${who() === p ? 'on' : ''}" data-act="day-who" data-p="${esc(p)}" aria-pressed="${who() === p}">${esc(p)}</button>`).join('')}</div>` : ''}
      <section class="card">
        <div class="row"><h2 class="h1s">${day === t0 ? 'Today' : D(day).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'short' })}</h2>${c.eyeBtn()}</div>
        ${m ? `<p class="${n === m ? 'green b' : 'muted'}">${n === m ? 'Everything is on track' : `${n} of ${m} on track`}</p>` : ''}
        <ul class="day">${items.map(dayRow).join('')}
        ${noScreen ? `<li class="trow"><button class="plan" data-act="screen-setup"><span class="grow">Screen time</span><span class="b green">Set up</span></button></li>` : ''}</ul>
        <div class="week" role="group" aria-label="Last 7 days">${week.map(d => { const l = dayItems(d), g = good(l), k = counted(l); return `<button data-act="day" data-day="${d}" class="${d === day ? 'on' : ''}" aria-pressed="${d === day}" aria-label="${fmtShort(d)}: ${g} of ${k} on track"><small>${'SMTWTFS'[D(d).getDay()]}</small><span class="${k && g === k ? 'full' : ''}">${k ? `${g}/${k}` : '–'}</span></button>`; }).join('')}</div>
        <div class="row"><button class="link sm" data-act="habit-new">+ Track something else</button></div>
      </section>
      ${goalCard()}
      ${healthSetup()}${screenSetup()}`;
  }

  // ---------- longer-term goals ----------
  const numbers = g => (g.steps && !Array.isArray(g.steps) ? g.steps : {});
  const goalOf = g => ({ ...numbers(g), target: Number(g.target) });
  const fmtNum2 = v => Number(v || 0).toLocaleString('en-MY', { maximumFractionDigits: 2 });
  const isMoney = g => /^(rm|myr|inr|rs\.?|₹)$/i.test((g?.unit || '').trim());
  const goalNum = (g, v) => (isMoney(g) ? mask(fmtNum2(v)) : fmtNum2(v));
  function goalCard() {
    const list = goals().filter(forPerson(who()));
    return `<section class="card"><div class="row"><h2>Bigger goals</h2><button class="link sm" data-act="goal-new">+ Add</button></div>
      <ul class="day">${list.map(g => { const n = goalOf(g), p = Math.round(goalPct(n)), u = g.unit ? ` ${esc(g.unit)}` : '';
        return `<li><button class="drow" data-act="goal-edit" data-id="${g.id}"><span class="row"><span class="b">${esc(g.title)}</span><span class="muted">${p}%</span></span><span class="bar"><i style="width:${p}%"></i></span>
          <span class="muted sm">${n.start == null ? 'Tap to set your starting point' : `${goalNum(g, n.now)} of ${goalNum(g, n.target)}${u}`}</span></button></li>`; }).join('') || '<li class="empty">Nothing yet, for example a target weight or books to read.</li>'}</ul></section>`;
  }
  function goalDialog(g) {
    const v = g ? goalOf(g) : { start: 0, now: 0, target: '' }, cls = isMoney(g) ? 'class="secret"' : '';
    const dlg = openDialog(`<h2>${g ? 'Update goal' : 'New goal'}</h2>
      <label>Where you are now<input ${cls} name="now" type="number" step="any" inputmode="decimal" value="${esc(v.now)}"></label>
      <label>Goal<input name="title" value="${esc(g?.title)}" required maxlength="300" placeholder="e.g. Read 24 books"></label>
      <div class="pair"><label>Started at<input ${cls} name="start" type="number" step="any" inputmode="decimal" value="${esc(v.start)}"></label>
      <label>Target<input ${cls} name="target" type="number" step="any" inputmode="decimal" value="${esc(v.target)}" required></label>
      <label>Unit<input name="unit" value="${esc(g?.unit)}" placeholder="kg, books, RM" maxlength="20"></label>
      <label>Whose<select name="assignee">${[...people(), 'Anyone'].map(p => `<option value="${esc(p)}" ${(g?.assignee || state.me.name) === p ? 'selected' : ''}>${p === 'Anyone' ? 'Together' : esc(p)}</option>`).join('')}</select></label></div>
      <p class="red" role="alert" data-err hidden></p>${btns(!!g)}`,
    async (btn, fd) => {
      if (btn === 'delete') return store.remove('tasks', g.id);
      const { target, ...steps } = readGoal(fd).goal;
      const row = { title: fd.title.trim(), target, unit: fd.unit.trim() || null, assignee: fd.assignee, steps };
      return g ? store.update('tasks', g.id, row) : store.insert('tasks', { ...row, kind: 'goal', repeat: 'none', done: false, created_by_name: state.me.name });
    });
    // Check the numbers before the dialog closes, so nothing typed is lost.
    dlg.addEventListener('submit', e => {
      if (e.submitter?.value !== 'save') return;
      const { error } = readGoal(Object.fromEntries(new FormData(e.target)));
      if (!error) return;
      e.preventDefault(); e.stopPropagation();
      const p = dlg.querySelector('[data-err]'); p.textContent = error; p.hidden = false;
    }, true);
  }

  // ---------- automatic numbers from the iPhone ----------
  function healthSetup() {
    const wrap = body => `<details class="sm healthsetup" ${state.healthOpen ? 'open' : ''}><summary data-act="health-open">Connect Apple Watch and Health</summary>${body}</details>`;
    if (!state.data.tasks.length) return wrap('<p>Add a habit first, such as walking 8,000 steps, then come back here.</p>');
    if (!healthReady()) return wrap('<p>This needs a one-time database step first. Run <b>8-health.sql</b> in Supabase, then reopen the app.</p>');
    const mine = habits().filter(h => healthOf(h) && !isScreen(h) && owner(h) === state.me.name);
    const copy = (label, text) => `<button class="chip" data-act="health-copy" data-t="${esc(text)}">Copy ${label}</button>`;
    return wrap(`<p>${mine.length ? `Your linked habits: <b>${mine.map(h => esc(h.title)).join(', ')}</b>.` : 'First link a habit: tap its pen, then choose an Apple Health number under "Filled in by".'} Then make this Shortcut once on your iPhone. Copy each value from here as you go.</p>
      <ol>
        <li>Shortcuts app → <b>+</b>. Name it <b>Send Health</b>.</li>
        <li>Add <b>Find Health Samples</b>. Type is <b>Steps</b>, Start Date is <b>today</b>. Add a filter: Source is <b>your Apple Watch</b> (or your iPhone if you have no Watch). Without it, steps can be counted twice. Turn Limit off.</li>
        <li>Add <b>Calculate Statistics</b>: <b>Sum</b> of the Health Samples.</li>
        <li>Add <b>Get Contents of URL</b> and paste the address. ${copy('address', healthEndpoint())}</li>
        <li>Open its arrow. Method <b>POST</b>. Under Headers add <code>apikey</code> and paste the key. ${copy('key', publicKey())}</li>
        <li>Request Body <b>JSON</b>, three Text fields:<br><code>token</code>: paste your token ${copy('token', state.me.sms_token || '')}<br><code>day</code>: Current Date, then tap it and set Date Format to <b>ISO 8601</b><br><code>steps</code>: the Statistics result</li>
        <li>Add <b>Show Result</b> and press play. Allow Health and the website when asked. It should name your habit and today's number. Then delete Show Result.</li>
        <li>Automation → <b>+</b> → <b>App</b> → an app you open all day, such as WhatsApp → <b>Is Opened</b> → <b>Run Immediately</b> → Send Health.</li>
      </ol>
      <p class="muted">Use an app rather than a time of day, because the iPhone hides Health data while it is locked. For exercise minutes or distance (km), repeat steps 2 and 3 with that type and add a field called <code>exercise</code> or <code>distance</code>. Keep your token private: anyone who has it could add numbers to your habits.</p>`);
  }
  function screenSetup() {
    const h = habits().find(x => isScreen(x) && owner(x) === state.me.name);
    if (!h) return '';
    const copy = (label, text) => `<button class="chip" data-act="health-copy" data-t="${esc(text)}">Copy ${label}</button>`;
    return `<details class="sm healthsetup" data-open="screen" ${state.open?.screen ? 'open' : ''}><summary>Connect iPhone screen time</summary>
      <p>Needs iOS 26 or later. Run <b>10-daily.sql</b> in Supabase once first. Then make this Shortcut on your iPhone, much like the one for steps.</p>
      <ol>
        <li>Shortcuts app → <b>+</b>. Name it <b>Send screen time</b>.</li>
        <li>Add <b>Get App &amp; Website Activity</b>. Set the day to <b>today</b>, and Device to <b>this iPhone</b> if it asks.</li>
        <li>Add <b>Get Contents of URL</b> and paste the address. ${copy('address', screenEndpoint())}</li>
        <li>Open its arrow. Method <b>POST</b>. Under Headers add <code>apikey</code> and paste the key. ${copy('key', publicKey())}</li>
        <li>Request Body <b>JSON</b>, two Text fields:<br><code>token</code>: paste your token ${copy('token', state.me.sms_token || '')}<br><code>apps</code>: pick the App &amp; Website Activity result from the bar above the keyboard (don't type it)</li>
        <li>Press play and allow what it asks. The answer should name your screen time total. Check it against Settings → Screen Time.</li>
        <li>Open the automation you made for steps and add <b>Run Shortcut</b> → Send screen time.</li>
      </ol><p class="muted">Only the total is saved, never which apps you used. You can also tap Screen time above and type the number.</p></details>`;
  }
  function screenDialog() {
    const old = habits().find(h => /screen ?time/i.test(h.title) && forPerson(state.me.name)(h));
    openDialog(`<h2>Screen time</h2><p class="sm muted">Your most for a whole day. The iPhone only shares a daily total, not certain hours.</p>
      <div class="pair"><label>Hours<input name="h" type="number" min="0" max="23" value="3" required inputmode="numeric"></label><label>Minutes<input name="m" type="number" min="0" max="59" value="0" required inputmode="numeric"></label></div>
      ${old ? `<p class="sm muted">This replaces "${esc(old.title)}" and clears its past ticks.</p>` : ''}${btns(false)}`,
    async (_b, fd) => {
      const row = { title: 'Screen time', target: Math.max(1, Number(fd.h) * 60 + Number(fd.m)), unit: 'minutes', assignee: state.me.name, health: 'screentime' };
      state.open = { ...state.open, screen: true };
      if (!old) return store.insert('tasks', { ...row, kind: 'habit', repeat: 'daily', done: false, created_by_name: state.me.name });
      // Its old ticks were counted as 1, which would now read as one minute.
      if (old.unit !== 'minutes') for (const r of state.data.task_log.filter(r => r.task_id === old.id)) await store.remove('task_log', r.id);
      return store.update('tasks', old.id, row);
    });
  }

  // ---------- To-dos ----------
  // Dated plans from the old Calendar page show here too.
  const timeOf = p => (p.steps && !Array.isArray(p.steps) ? p.steps.time || '' : '');
  function todoRow(t) {
    const late = t.due_date && t.due_date < today() && !t.done;
    const meta = [t.due_date && !t.done ? `<span class="${late ? 'red b' : ''}">${fmtShort(t.due_date)}${timeOf(t) ? ` ${esc(timeOf(t))}` : ''}</span>` : '', t.repeat && t.repeat !== 'none' ? t.repeat : '',
      t.done ? `done by ${pname(t.done_by)}` : owner(t) ? `for ${pname(owner(t))}` : t.created_by_name && t.created_by_name !== state.me.name ? `from ${pname(t.created_by_name)}` : ''].filter(Boolean).join(' · ');
    return `<li class="trow ${t.done ? 'done' : ''}">${tick(t.done, t.done ? 'task-no' : 'task-yes', `data-id="${t.id}"`, `<span class="t">${esc(t.title)}</span>${meta ? `<small class="muted">${meta}</small>` : ''}${stepsBar(t)}`)}
      ${t.done ? `<button class="pen" data-act="task-del" data-id="${t.id}" aria-label="Delete ${esc(t.title)}">${icon('x', 18)}</button>` : pen('task-edit', t.id, t.title)}</li>`;
  }
  function listPage() {
    const t0 = today(), tasks = plainTasks(), byDue = (x, y) => (x.due_date || '').localeCompare(y.due_date || '');
    const now = tasks.filter(t => !t.done && (!t.due_date || t.due_date <= t0)).sort(byDue), later = tasks.filter(t => !t.done && t.due_date > t0).sort(byDue);
    const done = tasks.filter(t => t.done).sort((x, y) => (y.done_at || '').localeCompare(x.done_at || '')).slice(0, 10);
    const other = people().find(p => p !== state.me.name), push = c.pushOffer();
    return `${!push ? '' : push.can ? `<div class="banner">Get a notification when ${esc(other || 'the other person')} adds a to-do. <button data-act="push-on">Turn on</button></div>` : `<div class="banner"><span>${esc(push.why)}</span>${push.retry ? '<button data-act="push-check">Check again</button>' : ''}</div>`}
      <section class="card"><form class="quick" data-form="task-quick"><label class="grow"><span class="sr">New to-do</span><input name="title" placeholder="Add a to-do" required autocomplete="off" maxlength="300" data-keep></label><button class="primary">Add</button></form>
      <ul>${now.map(todoRow).join('') || '<li class="empty">Nothing to do right now.</li>'}</ul>
      ${later.length ? `<h3>Coming up</h3><ul>${later.map(todoRow).join('')}</ul>` : ''}
      ${done.length ? `<details data-open="done" ${state.open?.done ? 'open' : ''}><summary>Done (${done.length})</summary><ul>${done.map(todoRow).join('')}</ul></details>` : ''}</section>`;
  }

  // ---------- Shopping ----------
  function shopPage() {
    return `${byAdder(shopLists(), l => {
      const items = l.steps || [], left = items.filter(x => !x.done), got = items.filter(x => x.done);
      return `<section class="card shop"><div class="row top-al"><div><h2>${esc(l.title)}</h2><small class="muted">${left.length} to buy${got.length ? ` · ${got.length} bought` : ''}</small></div>${pen('shop-edit', l.id, l.title)}</div>
        <form class="quick" data-form="item-add" data-id="${l.id}"><label class="grow"><span class="sr">Add item to ${esc(l.title)}</span><input name="t" placeholder="Add an item" required autocomplete="off" data-keep></label><button class="primary">Add</button></form>
        <ul>${[...left, ...got].map(x => `<li class="trow ${x.done ? 'done' : ''}">${tick(x.done, x.done ? 'item-no' : 'item-yes', `data-id="${l.id}" data-i="${items.indexOf(x)}"`, `<span class="t">${esc(x.t)}</span>`)}${x.done && x.by ? `<small>${pname(x.by)}</small>` : x.who ? `<span class="dot" style="background:${personColor(x.who)}" title="Added by ${esc(x.who)}"></span>` : ''}</li>`).join('')}</ul>
        ${got.length ? `<button class="quiet" data-act="shop-clear" data-id="${l.id}">Clear bought</button>` : ''}</section>`;
    }) || '<p class="empty">Make a list, like "Kids" or "Groceries", and tick items as they\'re bought.</p>'}
      <button class="quiet" data-act="shop-new">${icon('plus', 16)} New list</button>`;
  }

  // ---------- the tab ----------
  function view() {
    const tab = TABS.some(t => t[0] === state.todoTab) ? state.todoTab : 'today';
    return `<header class="top"><h1>To-dos</h1></header>
      <div class="seg ptabs">${TABS.map(([k, l]) => `<button class="${tab === k ? 'on' : ''}" ${tab === k ? 'aria-current="page"' : ''} data-act="todo-tab" data-t="${k}">${l}</button>`).join('')}</div>${{ today: todayPage, list: listPage, shop: shopPage }[tab]()}`;
  }
  const actions = el => {
    const { id, day } = el.dataset;
    return {
      'todo-tab': () => { state.todoTab = el.dataset.t; render(); },
      day: () => { state.day = day >= today() ? null : day; render(); },
      'day-who': () => { state.dayWho = el.dataset.p; render(); },
      'day-limit': () => c.dayLimitDialog(),
      'screen-setup': () => screenDialog(),
      'push-on': () => c.pushOn(), 'push-check': () => c.checkPush(),
      'habit-tick': () => { const h = find('tasks', id), d = viewDay(), tot = habitTotal(h, d);
        if (!tot) return act(() => habitSet(h, 1, { add: true, day: d }));
        return act(async () => { for (const r of state.data.task_log.filter(r => r.task_id === id && logDay(r) === d)) await store.remove('task_log', r.id); }); },
      'habit-new': () => habitDialog({ assignee: who() }), 'habit-edit': () => habitDialog(find('tasks', id)),
      'habit-log': () => habitLogDialog(find('tasks', id), viewDay()),
      // The browser opens and closes the section itself; this only remembers it for the next redraw.
      'health-open': () => { state.healthOpen = !state.healthOpen; },
      'health-copy': async () => { const was = el.textContent; try { await navigator.clipboard.writeText(el.dataset.t); el.textContent = 'Copied'; } catch { el.textContent = 'Could not copy'; } setTimeout(() => { el.textContent = was; }, 1500); },
      'goal-new': () => goalDialog(), 'goal-edit': () => goalDialog(find('tasks', id)),
    };
  };

  // Link that fills in goals and habits from another planner: #planner?d=<json>. Asks before adding.
  function importLink(raw) {
    let d; try { d = JSON.parse(new URLSearchParams(raw).get('d')); } catch { return; }
    const have = new Set([...goals(), ...habits()].map(t => t.title.trim().toLowerCase()));
    const fresh = v => (Array.isArray(v) ? v : []).filter(x => x?.title && !have.has(String(x.title).trim().toLowerCase()));
    const gs = fresh(d?.goals), hs = fresh(d?.habits);
    openDialog(`<h2>Add from your planner?</h2>
      ${gs.length ? `<p><b>Goals</b><br>${gs.map(g => esc(g.title)).join('<br>')}</p>` : ''}${hs.length ? `<p><b>Habits</b><br>${hs.map(h => esc(h.title)).join('<br>')}</p>` : ''}
      ${gs.length + hs.length ? '' : '<p>Everything in this link is already in the app.</p>'}
      <div class="actions"><button class="primary" value="save">Add for ${esc(state.me.name)}</button><button value="cancel" formnovalidate>Cancel</button></div>`,
    async () => {
      const base = { repeat: 'none', done: false, assignee: state.me.name, created_by_name: state.me.name };
      for (const g of gs) { const r = readGoal(g); if (r.goal) { const { target, ...steps } = r.goal; await store.insert('tasks', { ...base, kind: 'goal', title: String(g.title), target, unit: g.unit || null, steps }); } }
      for (const h of hs) await store.insert('tasks', { ...base, repeat: 'daily', kind: 'habit', title: String(h.title), target: Number(h.target) || 1, unit: h.unit || 'times' });
      state.todoTab = 'today'; render();
    });
  }
  return { view, actions, importLink };
}
