// The To-dos tab: Today (to-dos, habits, mood, journal), Goals, Calendar, Year and Shopping.
// Goals and plans live in the tasks table (kind 'goal' / 'plan', numbers or time in `steps`), so both phones share them.
// Mood and journal live in day_notes, which only the person who wrote them can read.
import { addDays } from './logic.js';
import { icon } from './icons.js';
import { goalPct, stepGoal, readGoal, monthDays, shiftMonth, wordYear, streak } from './planner.js';

const TABS = [['today', 'Today'], ['goals', 'Goals'], ['calendar', 'Calendar'], ['year', 'Year'], ['shop', 'Shopping']];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MOODS = [['Great', 'M14 28q10 12 20 0'], ['Good', 'M15 30q9 7 18 0'], ['Okay', 'M16 32h16'], ['Low', 'M15 34q9 -6 18 0'], ['Rough', 'M14 36q10 -12 20 0']];
const face = i => `<svg viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="24" r="23" fill="var(--m${i + 1})"/><g stroke="${i === 0 || i === 4 ? '#fff' : '#15201B'}" stroke-width="3" stroke-linecap="round" fill="none"><path d="M17 18v2M31 18v2"/><path d="${MOODS[i][1]}"/></g></svg>`;

export function createTodos(c) {
  const { state, store, esc, D, fmtShort, today, people, personColor, pname, byAdder, find, act, render, openDialog, btns, stepsBar, pct,
    kindOf, plainTasks, habits, shopLists, logDay, habitTotal, habitSet, healthOf, healthReady, healthEndpoint, publicKey, fmtNum, settings, saveSettings } = c;

  const kind = k => state.data.tasks.filter(t => kindOf(t) === k);
  const goals = () => kind('goal'), plans = () => kind('plan');
  const viewDay = () => (state.day && state.day < today() ? state.day : today());
  const targetOf = h => Number(h.target) || 1;
  const met = (h, day) => habitTotal(h, day) >= targetOf(h);
  const owner = t => (t.assignee && t.assignee !== 'Anyone' ? t.assignee : null);
  const box = on => `<span class="box ${on ? 'on' : ''}">${on ? icon('check', 16) : ''}</span>`;
  const tick = (on, action, attrs, body) => `<button class="tick" role="checkbox" aria-checked="${!!on}" data-act="${action}" ${attrs}>${box(on)}<span class="grow">${body}</span></button>`;
  const pen = (action, id, label) => `<button class="pen" data-act="${action}" data-id="${id}" aria-label="Edit ${esc(label)}">${icon('pen', 18)}</button>`;

  // ---------- mood and journal (private, one row per day) ----------
  const myKey = () => String(state.me.email || state.me.name).toLowerCase();
  const myDays = () => state.data.day_notes.filter(r => r.owner === myKey());
  const dayRow = day => myDays().find(r => r.day === day);
  let queue = Promise.resolve(), timer = 0, draft = null; // draft: { day, text } not saved yet
  // One save at a time, so a quick second change updates the row the first one created.
  function saveDay(day, patch) {
    const run = queue.then(async () => {
      const r = dayRow(day);
      if (r) { await store.update('day_notes', r.id, patch); Object.assign(dayRow(day) || r, patch); }
      else state.data.day_notes.push(await store.insert('day_notes', { owner: myKey(), day, ...patch }));
    });
    queue = run.catch(() => {});
    return run;
  }
  const status = t => { const e = document.getElementById('jstate'); if (e) e.textContent = t; };
  function flushJournal() {
    clearTimeout(timer); timer = 0;
    if (!draft) return;
    const d = draft;
    saveDay(d.day, { journal: d.text }).then(() => { if (draft === d) { draft = null; status('Saved'); } },
      e => { status('Not saved yet'); state.error = `Your journal hasn't saved: ${e.message || e}`; render(); });
  }
  function typed(el) {
    draft = { day: el.dataset.day, text: el.value };
    status('Saving…');
    clearTimeout(timer); timer = setTimeout(flushJournal, 800);
  }

  // ---------- Today ----------
  function todoRow(t) {
    const late = t.due_date && t.due_date < today() && !t.done;
    const meta = [t.due_date && !t.done ? `<span class="${late ? 'red b' : ''}">${fmtShort(t.due_date)}</span>` : '', t.repeat && t.repeat !== 'none' ? t.repeat : '',
      owner(t) ? `for ${pname(owner(t))}` : '',
      t.done ? `done by ${pname(t.done_by)}` : t.last_done_by ? `last done by ${pname(t.last_done_by)}` : t.created_by_name && t.created_by_name !== owner(t) ? `added by ${pname(t.created_by_name)}` : ''].filter(Boolean).join(' · ');
    return `<li class="trow ${t.done ? 'done' : ''}">${tick(t.done, t.done ? 'task-no' : 'task-yes', `data-id="${t.id}"`, `<span class="t">${esc(t.title)}</span>${meta ? `<small class="muted">${meta}</small>` : ''}${stepsBar(t)}`)}
      ${pen('task-edit', t.id, t.title)}${t.done ? `<button class="pen" data-act="task-del" data-id="${t.id}" aria-label="Delete ${esc(t.title)}">${icon('x', 18)}</button>` : ''}</li>`;
  }
  function todoCard() {
    const f = state.taskFilter, [a, b] = people(), t0 = today(), week = addDays(t0, 7);
    const tasks = plainTasks().filter(t => f === 'all' || (f === 'chores' ? t.repeat && t.repeat !== 'none' : t.assignee === f));
    const byDue = (x, y) => (x.due_date || '').localeCompare(y.due_date || '');
    const groups = [
      ['', tasks.filter(t => !t.done && (!t.due_date || t.due_date <= t0)).sort(byDue)],
      ['This week', tasks.filter(t => !t.done && t.due_date > t0 && t.due_date <= week).sort(byDue)],
      ['Later', tasks.filter(t => !t.done && t.due_date > week).sort(byDue)],
      ['Done', tasks.filter(t => t.done).sort((x, y) => (y.done_at || '').localeCompare(x.done_at || '')).slice(0, 10)],
    ].filter(g => g[1].length);
    const left = plainTasks().filter(t => !t.done).length;
    return `<section class="card"><div class="row"><h2>To-do</h2><span class="muted">${left ? `${left} left` : ''}</span></div>
      <form class="quick" data-form="task-quick"><label class="grow"><span class="sr">New to-do</span><input name="title" placeholder="Add a to-do" required autocomplete="off" maxlength="300" data-keep></label><button class="primary">Add</button></form>
      <div class="pills" role="group" aria-label="Show">${[['all', 'Everyone'], [a, a], [b, b], ['chores', 'Repeating']].map(([k, l]) => `<button class="${f === k ? 'on' : ''}" data-act="task-filter" data-f="${esc(k)}" aria-pressed="${f === k}">${esc(l)}</button>`).join('')}</div>
      ${groups.map(([title, list]) => `${title ? `<h3>${title}</h3>` : ''}<ul>${list.map(todoRow).join('')}</ul>`).join('') || '<p class="empty">Nothing on your list yet.</p>'}</section>`;
  }
  function habitRow(h) {
    const day = viewDay(), target = targetOf(h), unit = h.unit || 'times', tot = habitTotal(h, day);
    const simple = unit === 'times' && target === 1;
    const run = streak(d => met(h, d), today());
    const last7 = Array.from({ length: 7 }, (_, i) => addDays(day, i - 6));
    const quick = unit === 'steps' ? [1000, 5000] : unit === 'km' ? [1, 5] : unit === 'minutes' ? [10, 30] : [1];
    const meta = [owner(h) ? pname(owner(h)) : '', simple ? '' : `<span class="${tot >= target ? 'green b' : ''}">${fmtNum(tot)}</span> of ${fmtNum(target)} ${esc(unit)}`, state.data.task_log.some(r => r.task_id === h.id && r.source === 'health' && logDay(r) === day) ? 'from Apple Health' : '', run ? `🔥 ${run} day${run > 1 ? 's' : ''}` : ''].filter(Boolean).join(' · ');
    return `<div class="trow habitrow">${tick(met(h, day), 'habit-tick', `data-id="${h.id}"`, `<span class="t">${esc(h.title)}</span>${meta ? `<small class="muted">${meta}</small>` : ''}<span class="week7" role="img" aria-label="Done ${last7.filter(d => met(h, d)).length} of the last 7 days">${last7.map(d => `<i class="${met(h, d) ? 'on' : ''}"></i>`).join('')}</span>`)}${pen('habit-edit', h.id, h.title)}
      ${simple ? '' : `<div class="amts">${quick.map(q => `<button class="chip" data-act="habit-add" data-id="${h.id}" data-n="${q}">+${fmtNum(q)}</button>`).join('')}<button class="chip" data-act="habit-log" data-id="${h.id}">Enter ${esc(unit)}</button></div>`}</div>`;
  }
  // Apple Health setup. A website can't read Apple Health, so a Shortcut on each person's iPhone sends the numbers.
  function healthSetup() {
    const wrap = body => `<details class="sm healthsetup" ${state.healthOpen ? 'open' : ''}><summary data-act="health-open">Connect Apple Watch and Health</summary>${body}</details>`;
    if (!state.data.tasks.length) return wrap('<p>Add a habit first, such as walking 8,000 steps, then come back here.</p>');
    if (!healthReady()) return wrap('<p>This needs a one-time database step first. Run <b>8-health.sql</b> in Supabase, then reopen the app.</p>');
    const mine = habits().filter(h => healthOf(h) && owner(h) === state.me.name);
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
  function habitCard() {
    const list = habits(), day = viewDay();
    return `<section class="card"><div class="row"><h2>Habits</h2><span class="muted">${list.length ? `${list.filter(h => met(h, day)).length} of ${list.length}` : ''}</span></div>
      ${byAdder(list, habitRow) || '<p class="empty">Add something you want to do every day, like walking or reading.</p>'}
      <button class="quiet" data-act="habit-new">${icon('plus', 16)} Add a habit</button>
      ${healthSetup()}</section>`;
  }
  const setupNote = what => `<p class="muted">${what} needs a one-time database step before it can save. Run <b>7-planner.sql</b> in Supabase, then reopen the app.</p>`;
  function todayPage() {
    const day = viewDay(), now = day === today(), r = dayRow(day) || {}, y = wordYear(today());
    const word = (settings().words || {})[`${state.me.name}|${y}`];
    const text = draft?.day === day ? draft.text : r.journal || '';
    return `<div class="daynav"><button class="pen" data-act="day" data-n="-1" aria-label="Day before">${icon('left', 20)}</button><b>${D(day).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}</b><button class="pen" data-act="day" data-n="1" aria-label="Day after" ${now ? 'disabled' : ''}>${icon('right', 20)}</button>${now ? '' : '<button class="quiet" data-act="day-today">Today</button>'}</div>
      <button class="word" data-act="word"><span>My word for ${y}</span><b>${esc(word || 'Choose a word')}</b></button>
      ${now ? '' : '<p class="muted sm">Habits, mood and journal below are for this day. To-dos always show the current list.</p>'}
      ${todoCard()}${habitCard()}
      <section class="card"><h2>Mood</h2>${state.noDays ? setupNote('Mood') : `<div class="moods" role="group" aria-label="Mood">${MOODS.map((m, i) => `<button data-act="mood" data-n="${i + 1}" aria-pressed="${r.mood === i + 1}">${face(i)}${m[0]}</button>`).join('')}</div>`}</section>
      <section class="card"><div class="row"><h2 id="jl">Journal</h2><span class="muted sm" id="jstate" role="status">${draft?.day === day ? 'Saving…' : r.journal ? 'Saved' : ''}</span></div>
        ${state.noDays ? setupNote('Journal') : `<textarea id="journal" data-keep="always" data-day="${day}" aria-labelledby="jl" placeholder="A few lines about the day" maxlength="8000">${esc(text)}</textarea><p class="muted xs">Only you can see your mood and journal.</p>`}</section>`;
  }

  // ---------- Goals ----------
  const numbers = g => (g.steps && !Array.isArray(g.steps) ? g.steps : {});
  const goalOf = g => ({ ...numbers(g), target: Number(g.target) });
  function goalCard(g) {
    const n = goalOf(g), p = Math.round(goalPct(n)), set = n.start != null, u = g.unit ? ` ${esc(g.unit)}` : '', st = fmtNum2(n.step || 1);
    return `<section class="card goal"><div class="row top-al"><h2>${esc(g.title)}</h2>${pen('goal-edit', g.id, g.title)}</div>
      ${set ? `<p class="gnow">${fmtNum2(n.now)}${u}</p><p class="muted">${n.start ? `From ${fmtNum2(n.start)}, target` : 'Target'} ${fmtNum2(n.target)}${u}</p>` : `<p class="muted">Target ${fmtNum2(n.target)}${u}</p><button class="primary" data-act="goal-edit" data-id="${g.id}">Set your starting point</button>`}
      <div class="gbar" role="progressbar" aria-valuenow="${p}" aria-valuemin="0" aria-valuemax="100" aria-label="${esc(g.title)}"><i style="width:${p}%"></i></div><b>${p}%</b>
      ${set ? `<div class="pair"><button class="quiet" data-act="goal-step" data-id="${g.id}" data-n="-1" aria-label="Take ${st}${u} off">− ${st}</button><button class="quiet" data-act="goal-step" data-id="${g.id}" data-n="1" aria-label="Add ${st}${u}">+ ${st}</button></div>` : ''}</section>`;
  }
  const fmtNum2 = v => Number(v || 0).toLocaleString('en-MY', { maximumFractionDigits: 2 });
  function goalsPage() {
    const all = goals(), who = [state.me.name, ...people().filter(p => p !== state.me.name), null];
    const mine = all.filter(g => owner(g) === state.me.name);
    const total = Math.round(mine.reduce((s, g) => s + goalPct(goalOf(g)), 0) / (mine.length || 1));
    return `<section class="card total"><b>${total}%</b><p>${mine.length ? `Your progress, averaged across ${mine.length} goal${mine.length > 1 ? 's' : ''}` : 'Add a goal to begin'}</p></section>
      ${who.map(p => { const l = all.filter(g => (people().includes(owner(g)) || owner(g) === state.me.name ? owner(g) : null) === p); return l.length ? `<h3 class="who"><span class="dot" style="background:${personColor(p)}"></span>${esc(p || 'Together')}</h3>${l.map(goalCard).join('')}` : ''; }).join('')}
      <button class="quiet" data-act="goal-new">${icon('plus', 16)} Add a goal</button>`;
  }
  function goalDialog(g) {
    const v = g ? goalOf(g) : { start: 0, now: 0, target: '', step: 1 };
    const dlg = openDialog(`<h2>${g ? 'Edit goal' : 'New goal'}</h2>
      <label>Goal<input name="title" value="${esc(g?.title)}" required maxlength="300" placeholder="e.g. Read 24 books"></label>
      <div class="pair">${[['start', 'Starting at'], ['now', 'Now'], ['target', 'Target']].map(([k, l]) => `<label>${l}<input name="${k}" type="number" step="any" inputmode="decimal" value="${esc(v[k])}" ${k === 'target' ? 'required' : ''}></label>`).join('')}
      <label>Unit<input name="unit" value="${esc(g?.unit)}" placeholder="kg, books, RM" maxlength="20"></label></div>
      <div class="pair"><label>Each tap changes it by<input name="step" type="number" step="any" min="0" inputmode="decimal" value="${esc(v.step ?? 1)}"></label>
      <label>Whose<select name="assignee">${[...people(), 'Anyone'].map(p => `<option value="${esc(p)}" ${(g?.assignee || state.me.name) === p ? 'selected' : ''}>${p === 'Anyone' ? 'Together' : esc(p)}</option>`).join('')}</select></label></div>
      <p class="red" role="alert" data-err hidden></p>${btns(!!g)}`,
    async (btn, fd) => {
      if (btn === 'delete') return store.remove('tasks', g.id);
      const { target, ...rest } = readGoal(fd).goal;
      const row = { title: fd.title.trim(), target, unit: fd.unit.trim() || null, assignee: fd.assignee, steps: rest };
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

  // ---------- Calendar ----------
  const timeOf = p => (p.steps && !Array.isArray(p.steps) ? p.steps.time || '' : '');
  const onDay = day => [...plans().filter(p => p.due_date === day).sort((a, b) => timeOf(a).localeCompare(timeOf(b))), ...plainTasks().filter(t => !t.done && t.due_date === day)];
  const isPlan = x => kindOf(x) === 'plan';
  const itemText = x => `${isPlan(x) && timeOf(x) ? `<b>${esc(timeOf(x))}</b> ` : ''}${esc(x.title)}`;
  function calendarPage() {
    const ym = state.calMonth || today().slice(0, 7), [y, m] = ym.split('-').map(Number), { days, offset } = monthDays(ym);
    const rows = days.flatMap(d => onDay(d).map(x => `<li class="trow"><button class="plan" data-act="${isPlan(x) ? 'plan-edit' : 'task-edit'}" data-id="${x.id}"><b class="pd">${D(d).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric' })}</b><span class="dot" style="background:${personColor(x.created_by_name)}"></span><span class="grow">${itemText(x)}${isPlan(x) ? '' : ' <small class="muted">to-do</small>'}</span></button></li>`));
    return `<div class="row"><h2 class="h1s">${MONTHS[m - 1]} ${y}</h2><div class="row gap"><button class="quiet" data-act="cal-month" data-n="-1" aria-label="Month before">${icon('left', 18)}</button><button class="quiet" data-act="cal-month" data-n="0">Now</button><button class="quiet" data-act="cal-month" data-n="1" aria-label="Month after">${icon('right', 18)}</button></div></div>
      <section class="card cal"><div class="calgrid" aria-hidden="true">${['M', 'T', 'W', 'T', 'F', 'S', 'S'].map(d => `<span class="muted sm">${d}</span>`).join('')}</div>
      <div class="calgrid">${days.map((d, i) => { const l = onDay(d); return `<button class="cell ${d === today() ? 'now' : ''}" ${i ? '' : `style="grid-column:${offset + 1}"`} data-act="plan-new" data-day="${d}" aria-label="Add a plan on ${fmtShort(d)}${l.length ? `, ${l.length} already there` : ''}"><span class="n">${i + 1}</span><span class="pips">${l.slice(0, 3).map(x => `<i style="background:${personColor(x.created_by_name)}"></i>`).join('')}</span></button>`; }).join('')}</div></section>
      <p class="muted sm">Tap a day to add a plan. To-dos with a date show here too.</p>
      <section class="card"><h2>In ${MONTHS[m - 1]}</h2>${rows.length ? `<ul>${rows.join('')}</ul>` : '<p class="empty">No plans yet.</p>'}</section>`;
  }
  function planDialog(p, day) {
    const there = p ? [] : onDay(day);
    openDialog(`<h2>${p ? 'Edit plan' : 'New plan'}</h2>${there.length ? `<p class="sm muted">Already on ${fmtShort(day)}: ${there.map(x => esc(x.title)).join(', ')}</p>` : ''}
      <label>Plan<input name="title" value="${esc(p?.title)}" required maxlength="300"></label>
      <div class="pair"><label>Day<input name="due_date" type="date" value="${esc(p?.due_date || day)}" required></label><label>Time (optional)<input name="time" type="time" value="${esc(p ? timeOf(p) : '')}"></label></div>${btns(!!p)}`,
    async (btn, fd) => {
      if (btn === 'delete') return store.remove('tasks', p.id);
      const row = { title: fd.title.trim(), due_date: fd.due_date, steps: fd.time ? { time: fd.time } : {} };
      state.calMonth = fd.due_date.slice(0, 7);
      return p ? store.update('tasks', p.id, row) : store.insert('tasks', { ...row, kind: 'plan', assignee: 'Anyone', repeat: 'none', done: false, created_by_name: state.me.name });
    });
  }

  // ---------- Year ----------
  function yearPage() {
    const t0 = today(), y = state.year || Number(t0.slice(0, 4)), mood = Object.fromEntries(myDays().filter(r => r.mood).map(r => [r.day, r.mood])), count = [0, 0, 0, 0, 0];
    let g = MONTHS.map((m, i) => `<span style="grid-row:1;grid-column:${i + 2}">${m[0]}</span>`).join('');
    for (let d = 1; d <= 31; d++) if (d === 1 || d % 5 === 0) g += `<span style="grid-row:${d + 1};grid-column:1">${d}</span>`;
    for (let m = 1; m <= 12; m++) monthDays(`${y}-${String(m).padStart(2, '0')}`).days.forEach((k, i) => {
      const o = mood[k]; if (o) count[o - 1]++;
      g += `<button style="grid-row:${i + 2};grid-column:${m + 1}" class="${k === t0 ? 'now' : ''}" data-act="day-open" data-day="${k}" ${k > t0 ? 'disabled' : ''} aria-label="${i + 1} ${MONTHS[m - 1]}, ${o ? MOODS[o - 1][0] : 'no mood yet'}"><i ${o ? `style="background:var(--m${o});box-shadow:none"` : ''}></i></button>`;
    });
    const n = count.reduce((a, b) => a + b);
    return `<div class="row"><h2 class="h1s">${y} in moods</h2><div class="row gap"><button class="quiet" data-act="year" data-y="${y - 1}" aria-label="Year before">${icon('left', 18)}</button><button class="quiet" data-act="year" data-y="${y + 1}" aria-label="Year after">${icon('right', 18)}</button></div></div>
      ${state.noDays ? `<section class="card">${setupNote('Mood')}</section>` : `<p class="muted">${n ? `${n} day${n > 1 ? 's' : ''} coloured in.` : 'No days coloured in yet.'} Tap a past day to open it.</p>
      <section class="card dots">${g}</section>
      <section class="card key">${MOODS.map((x, i) => `<span><i style="background:var(--m${i + 1})"></i>${x[0]} <b>${count[i]}</b></span>`).join('')}</section>`}
      <h2 class="h1s">Getting things done</h2>${progress()}`;
  }
  // Everything ticked off, as {day, by, type}: tasks done, habit goals met, shopping bought.
  function wins(fromDay) {
    const out = [];
    for (const r of state.data.task_log) {
      const t = find('tasks', r.task_id);
      if (t && kindOf(t) !== 'task') continue;
      const d = (r.at || '').slice(0, 10);
      if (d >= fromDay) out.push({ day: d, by: r.by_name, type: 'task' });
    }
    for (const h of habits()) {
      const byDay = {};
      for (const r of state.data.task_log) if (r.task_id === h.id && logDay(r) >= fromDay) byDay[logDay(r)] = (byDay[logDay(r)] || 0) + Number(r.amount ?? 1);
      for (const [d, v] of Object.entries(byDay)) if (v >= targetOf(h)) out.push({ day: d, by: owner(h), type: 'habit' });
    }
    for (const l of shopLists()) for (const x of l.steps || []) if (x.done && x.at && x.at.slice(0, 10) >= fromDay) out.push({ day: x.at.slice(0, 10), by: x.by, type: 'shop' });
    return out;
  }
  function progress() {
    const t0 = today(), wk = addDays(t0, -((D(t0).getDay() + 6) % 7)), wkEnd = addDays(wk, 6);
    const all = wins(addDays(wk, -7 * 7 - 60));
    const today_ = all.filter(w => w.day === t0), week = all.filter(w => w.day >= wk && w.day <= t0);
    const hs = habits();
    let habitLeftWeek = 0;
    for (let d = t0; d <= wkEnd; d = addDays(d, 1)) habitLeftWeek += hs.filter(h => !met(h, d)).length;
    const due = to => plainTasks().filter(t => !t.done && t.due_date && t.due_date <= to).length;
    const openToday = due(t0) + hs.filter(h => !met(h, t0)).length, openWeek = due(wkEnd) + habitLeftWeek;
    const nT = today_.filter(w => w.type !== 'shop').length, nW = week.filter(w => w.type !== 'shop').length;
    const pToday = nT + openToday ? nT / (nT + openToday) : 1, pWeek = nW + openWeek ? nW / (nW + openWeek) : 1;
    const ppl = people(), weeks = [];
    for (let i = 7; i >= 0; i--) {
      const a = addDays(wk, -7 * i), b = addDays(a, 6), rows = all.filter(w => w.day >= a && w.day <= b);
      weeks.push({ label: `${D(a).getDate()}/${D(a).getMonth() + 1}`, n: rows.length, by: [...ppl.map(p => rows.filter(r => r.by === p).length), rows.filter(r => !ppl.includes(r.by)).length] });
    }
    const max = Math.max(1, ...weeks.map(w => w.n)), days = new Set(all.map(w => w.day)), run = streak(d => days.has(d), t0);
    const overdue = plainTasks().filter(t => !t.done && t.due_date && t.due_date < t0).length;
    const count = type => week.filter(w => w.type === type).length;
    const ring = (p, label, sub) => `<div class="ringw"><svg viewBox="0 0 36 36" class="ring" role="img" aria-label="${label} ${Math.round(p * 100)}%"><circle cx="18" cy="18" r="15.5" class="trk"/><circle cx="18" cy="18" r="15.5" class="val" stroke-dasharray="${(p * 97.4).toFixed(1)} 97.4"/><text x="18" y="21.5">${Math.round(p * 100)}%</text></svg><div><b>${label}</b><br><small class="muted">${sub}</small></div></div>`;
    const colors = [...ppl.map(personColor), 'var(--grey)'];
    return `<section class="card prog">
      <div class="rings">${ring(pToday, 'Today', `${nT} done · ${openToday} left`)}${ring(pWeek, 'This week', `${nW} done · ${openWeek} left`)}</div>
      <div class="sm muted">This week: ${count('task')} task${count('task') === 1 ? '' : 's'} done · ${count('habit')} habit goal${count('habit') === 1 ? '' : 's'} met · ${count('shop')} item${count('shop') === 1 ? '' : 's'} bought</div>
      <div class="row sm"><span>${run ? `🔥 ${run}-day streak` : 'Tick one off to start a streak'}</span>${overdue ? `<span class="red b">${overdue} task${overdue > 1 ? 's' : ''} overdue</span>` : '<span class="green b">Nothing overdue</span>'}</div>
      <div class="wk">${weeks.map((w, i) => `<div class="colw"><span class="xs">${w.n || ''}</span><span class="wkbar" style="height:${Math.max(2, (w.n / max) * 64)}px">${w.by.map((n, k) => n ? `<i style="flex:${n};background:${colors[k]}"></i>` : '').join('')}</span><span class="xs muted wkl">${i === 7 ? 'Now' : w.label}</span></div>`).join('')}</div>
      <div class="legend">${ppl.map(p => `<span><i style="background:${personColor(p)}"></i>${esc(p)} ${week.filter(r => r.by === p).length} this week</span>`).join('')}<span>Everything ticked off per week (tasks, habit goals, shopping), last 8 weeks</span></div>
    </section>`;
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
    const pages = { today: todayPage, goals: goalsPage, calendar: calendarPage, year: yearPage, shop: shopPage };
    return `<header class="top"><h1>To-dos</h1></header>
      <div class="seg ptabs">${TABS.map(([k, l]) => `<button class="${tab === k ? 'on' : ''}" ${tab === k ? 'aria-current="page"' : ''} data-act="todo-tab" data-t="${k}">${l}</button>`).join('')}</div>${pages[tab]()}`;
  }

  const setDay = d => { flushJournal(); state.day = d >= today() ? null : d; render(); };
  const actions = el => {
    const { id, n, day } = el.dataset;
    return {
      'todo-tab': () => { flushJournal(); state.todoTab = el.dataset.t; render(); },
      day: () => setDay(addDays(viewDay(), Number(n))), 'day-today': () => setDay(today()),
      'day-open': () => { state.todoTab = 'today'; setDay(day); window.scrollTo(0, 0); },
      mood: () => act(() => { const d = viewDay(); return saveDay(d, { mood: dayRow(d)?.mood === Number(n) ? null : Number(n) }).then(render); }),
      word: () => { const y = wordYear(today()), key = `${state.me.name}|${y}`, words = settings().words || {};
        openDialog(`<h2>My word for ${y}</h2><label>One word to come back to<input name="w" value="${esc(words[key])}" maxlength="30" autocomplete="off"></label>${btns(false)}`,
          async (_b, fd) => { saveSettings({ words: { ...(settings().words || {}), [key]: fd.w.trim() } }); render(); }); },
      'habit-tick': () => { const h = find('tasks', id), d = viewDay(), tot = habitTotal(h, d), target = targetOf(h);
        if (tot < target) return act(() => habitSet(h, target - tot, { add: true, day: d }));
        // A logged amount (e.g. 9,200 steps) isn't thrown away by an accidental tap: ask for the number instead.
        if (tot > target) return c.habitLogDialog(h, d);
        return act(async () => { const rows = state.data.task_log.filter(r => r.task_id === id && logDay(r) === d).sort((a, b) => (b.at || '').localeCompare(a.at || '')); if (rows[0]) await store.remove('task_log', rows[0].id); }); },
      // The browser opens and closes the section itself; this only remembers it for the next redraw.
      'health-open': () => { state.healthOpen = !state.healthOpen; },
      'health-copy': async () => { const was = el.textContent; try { await navigator.clipboard.writeText(el.dataset.t); el.textContent = 'Copied'; } catch { el.textContent = 'Could not copy'; } setTimeout(() => { el.textContent = was; }, 1500); },
      'habit-add': () => act(() => habitSet(find('tasks', id), Number(n), { add: true, day: viewDay() })),
      'habit-log': () => c.habitLogDialog(find('tasks', id), viewDay()),
      'goal-new': () => goalDialog(), 'goal-edit': () => goalDialog(find('tasks', id)),
      'goal-step': () => { const g = find('tasks', id); g.steps = { ...numbers(g), now: stepGoal(goalOf(g), Number(n)) }; render(); act(() => store.update('tasks', id, { steps: g.steps })); },
      'plan-new': () => planDialog(null, day), 'plan-edit': () => planDialog(find('tasks', id)),
      'cal-month': () => { state.calMonth = Number(n) ? shiftMonth(state.calMonth || today().slice(0, 7), Number(n)) : null; render(); },
      year: () => { state.year = Number(el.dataset.y); render(); },
    };
  };

  // Link that fills in goals, habits and a word from another planner: #planner?d=<json>. Asks before adding.
  function importLink(raw) {
    let d; try { d = JSON.parse(new URLSearchParams(raw).get('d')); } catch { return; }
    const list = v => (Array.isArray(v) ? v : []), have = new Set([...goals(), ...habits()].map(t => t.title.trim().toLowerCase()));
    const fresh = v => list(v).filter(x => x?.title && !have.has(String(x.title).trim().toLowerCase()));
    const gs = fresh(d?.goals), hs = fresh(d?.habits), word = String(d?.word || '').slice(0, 30), y = wordYear(today());
    openDialog(`<h2>Add from your planner?</h2>${word ? `<p>Word for ${y}: <b>${esc(word)}</b></p>` : ''}
      ${gs.length ? `<p><b>Goals</b><br>${gs.map(g => esc(g.title)).join('<br>')}</p>` : ''}${hs.length ? `<p><b>Habits</b><br>${hs.map(h => esc(h.title)).join('<br>')}</p>` : ''}
      ${gs.length + hs.length || word ? '' : '<p>Everything in this link is already in the app.</p>'}
      <div class="actions"><button class="primary" value="save">Add for ${esc(state.me.name)}</button><button value="cancel" formnovalidate>Cancel</button></div>`,
    async () => {
      const base = { repeat: 'none', done: false, assignee: state.me.name, created_by_name: state.me.name };
      for (const g of gs) { const r = readGoal(g); if (r.goal) { const { target, ...steps } = r.goal; await store.insert('tasks', { ...base, kind: 'goal', title: String(g.title), target, unit: g.unit || null, steps }); } }
      for (const h of hs) await store.insert('tasks', { ...base, repeat: 'daily', kind: 'habit', title: String(h.title), target: Number(h.target) || 1, unit: h.unit || 'times' });
      if (word) saveSettings({ words: { ...(settings().words || {}), [`${state.me.name}|${y}`]: word } });
      state.todoTab = 'goals'; render();
    });
  }
  return { view, actions, typed, flushJournal, importLink };
}
