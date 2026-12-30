// The Email screen: what needs action, and marking promotions and newsletters as read.
// Talks to google/email.gs in the Google Sheet's Apps Script. Only for the person with members.email_screen.
// What it reads stays in memory: email never goes into the shared database.
import { icon } from './icons.js';
import { fmt, maskText } from './money.js';

/** Conversation ids of the given senders; with `only`, just the ticked ones. */
export const idsOf = (senders = [], only = null) => senders.filter(s => !only || only.includes(s.email)).flatMap(s => s.ids);

/** The list with these conversations taken out (after they were marked read or done). */
export function without(list, ids) {
  const gone = new Set(ids);
  const trim = rows => rows.map(r => ({ ...r, ids: r.ids.filter(i => !gone.has(i)) })).filter(r => r.ids.length);
  return { ...list, actions: trim(list.actions), promos: trim(list.promos), others: trim(list.others) };
}

export async function callMail(url, code, op, ids) {
  let text;
  // A plain string body avoids a permission check Apps Script can't answer.
  try { text = await (await fetch(url, { method: 'POST', body: JSON.stringify({ code, op, ids }), redirect: 'follow' })).text(); }
  catch { throw new Error("Couldn't reach the email script. Check your connection, and that you deployed a new version after adding it."); }
  let data;
  try { data = JSON.parse(text); } catch { throw new Error('The email script isn\'t answering yet. In Apps Script: Deploy > Manage deployments > edit > New version > Deploy.'); }
  if (data.error) throw new Error(`Email: ${data.error}`);
  return data;
}

const CHECKED = 'hh:mailChecked';
const BATCH = 200;

export function createEmail({ state, store, esc, fmtShort, today, render, openDialog, sheetUrl, back, eyeBtn = () => '', call = callMail }) {
  let m = { who: null };
  const allowed = () => !!state.me?.email_screen;
  const linked = () => !!(m.row?.code && sheetUrl());

  // After every refresh: read this person's own settings once, and forget everything when someone else signs in.
  async function sync() {
    const who = allowed() ? state.me.email || state.me.name : null;
    if (who === m.who) return;
    const mine = m = { who };
    if (!who) return;
    try { mine.row = (await store.list('mail_link'))[0] || null; } catch (e) { mine.error = e.message || String(e); }
    if (mine !== m) return;
    render();
    // Opening the app checks at most every 30 minutes; opening the Email screen always does the first time.
    let last = 0; try { last = Number(localStorage.getItem(CHECKED)) || 0; } catch {}
    if (linked() && (state.view === 'email' || Date.now() - last > 30 * 60e3)) check();
  }
  async function run(name, fn) {
    if (m.busy) return;
    const mine = m;
    m.busy = name; m.error = null; render();
    try { await fn(mine); } catch (e) { mine.error = e.message || String(e); }
    mine.busy = null; render();
  }
  const ask = (op, ids) => call(sheetUrl(), m.row.code, op, ids);
  const check = () => run('list', async x => {
    x.list = await ask('list'); x.undo = null;
    try { localStorage.setItem(CHECKED, String(Date.now())); } catch {}
  });
  const change = (name, op, undoOp, ids, said) => run(name, async x => {
    const done = [], before = x.list;
    try {
      for (let i = 0; i < ids.length; i += BATCH) done.push(...(await ask(op, ids.slice(i, i + BATCH))).ids);
    } finally {
      // Take out what really changed, even if a later batch failed.
      if (done.length) { x.undo = { op: undoOp, ids: done, before, text: said(done.length) }; x.list = without(before, done); }
    }
    if (done.length < ids.length) { x.error = `${ids.length - done.length} had already changed in Gmail. Tap Check again for the latest.`; }
  });
  async function saveRow(patch) {
    if (m.row?.id) { await store.update('mail_link', m.row.id, patch); m.row = { ...m.row, ...patch }; }
    else m.row = await store.insert('mail_link', { senders: [], ...patch });
  }

  const ticked = () => m.row?.senders || [];
  const n = (c, one) => `${c} ${one}${c === 1 ? '' : 's'}`;
  const actionCount = () => m.list?.actions.length || 0;

  function homeCard() {
    if (!allowed()) return '';
    if (!linked()) return m.row === undefined ? '' : `<a class="card row" href="#email"><span><b>Email</b><br><span class="sm muted">Connect your Gmail</span></span>${icon('right', 16)}</a>`;
    const c = actionCount(), p = idsOf(m.list?.promos).length;
    const text = !m.list ? (m.busy ? 'Checking your email…' : 'Email') : c ? `${n(c, 'email')} need${c === 1 ? 's' : ''} action` : 'No email needs action';
    return `<a class="card row" href="#email"><span><b>${text}</b>${p ? `<br><span class="sm muted">${n(p, 'unread promotion')}</span>` : ''}</span>${icon('right', 16)}</a>`;
  }

  function actionRow(a, i) {
    const link = /^https:\/\/mail\.google\.com\//.test(a.link || '') ? a.link : '';
    const facts = [a.amount ? fmt(a.amount, a.currency) : '', a.due ? `<span class="${a.due < today() ? 'red b' : ''}">${a.due < today() ? 'Was due' : 'Due'} ${esc(fmtShort(a.due))}</span>` : '',
      `Received ${esc(fmtShort(a.date.slice(0, 10)))}`, a.ids.length > 1 ? `${a.ids.length} emails` : '', a.opened ? 'Opened' : ''].filter(Boolean).join(' · ');
    return `<div class="mailrow"><div class="grow"><div class="b">${esc(a.name)}</div><div class="sm">${esc(maskText(a.subject))}</div><div class="sm muted">${facts}</div></div>
      <div class="row gap">${link ? `<a class="chip" href="${esc(link)}" target="_blank" rel="noopener">Open email</a>` : ''}<button data-act="mail-done" data-i="${i}" ${m.busy ? 'disabled' : ''} aria-label="Done: ${esc(a.name)}">Done</button></div></div>`;
  }
  const readBtn = (action, ids) => `<button class="primary" data-act="${action}" ${m.busy || !ids.length ? 'disabled' : ''}>${m.busy === action ? 'Marking as read…' : `Mark ${ids.length} as read`}</button>`;

  function view() {
    if (!allowed()) return `<header class="top"><div>${back('home', 'Home')}<h1>Email</h1></div></header><p class="empty">This screen isn't available on this login.</p>`;
    const L = m.list;
    const head = `<header class="top"><div>${back('home', 'Home')}<h1>Email</h1></div>${linked() ? `<div class="row gap">${eyeBtn('sm')}<button data-act="mail-check" ${m.busy ? 'disabled' : ''}>${m.busy === 'list' ? 'Checking…' : 'Check again'}</button></div>` : ''}</header>
      ${m.error ? `<div class="banner error" role="alert">${esc(m.error)}</div>` : ''}
      ${m.undo ? `<div class="banner row" role="status"><span>${esc(m.undo.text)}</span><button data-act="mail-undo" ${m.busy ? 'disabled' : ''}>${m.busy === 'undo' ? 'Undoing…' : 'Undo'}</button></div>` : ''}`;
    if (!sheetUrl()) return `${head}<section class="card"><h2>Connect your Gmail</h2><p class="sm muted">Link your Google Sheet first. This uses the same link.</p><a class="chip" href="#prefs">Open Settings</a></section>`;
    if (!m.row?.code) return `${head}<section class="card"><h2>Connect your Gmail</h2><p class="sm muted">Paste the email code from the script in your Google Sheet. Only your login can see this screen or the code.</p><button class="primary" data-act="mail-code">Connect</button></section>`;
    if (!L) return `${head}<p class="empty">${m.busy ? 'Reading your unread email. This can take a little while.' : 'Tap Check again to read your unread email.'}</p>`;
    const promos = idsOf(L.promos), on = ticked(), news = idsOf(L.others, on);
    const names = L.promos.slice(0, 4).map(s => esc(s.name)).join(', ');
    return `${head}
      <section class="card"><h2>Needs action</h2>
        ${L.actions.map(actionRow).join('') || '<p class="sm muted">Nothing found that needs action.</p>'}
        <p class="xs muted">These stay unread in Gmail until you open them or tap Done, which also marks them as read. Sorted by sender and subject, so check Gmail for anything missed.</p></section>
      <section class="card"><h2>Promotions</h2>
        ${promos.length ? `<p class="sm muted">${promos.length}${L.morePromos ? '+' : ''} unread${names ? `, from ${names}${L.promos.length > 4 ? ` and ${L.promos.length - 4} more` : ''}` : ''}.</p>${readBtn('mail-promos', promos)}` : '<p class="sm muted">No unread promotions.</p>'}</section>
      <section class="card"><h2>Newsletters and alerts</h2>
        <p class="sm muted">Other unread email from the last ${Number(L.days) || 14} days${L.moreOthers ? ' (the newest part)' : ''}. Tick the senders you don't need to read. Your ticks are remembered.</p>
        ${L.others.length ? `${readBtn('mail-news', news)}<div class="mailsenders">${(m.all ? L.others : L.others.slice(0, 12)).map(s => `<label><input type="checkbox" data-mailsender="${esc(s.email)}" ${on.includes(s.email) ? 'checked' : ''} ${m.busy ? 'disabled' : ''}><span class="grow"><b>${esc(s.name)}</b> <span class="muted">${s.ids.length}</span><br><span class="sm muted">${esc(maskText(s.subject))}</span></span></label>`).join('')}</div>
        ${L.others.length > 12 ? `<button class="link" data-act="mail-all">${m.all ? 'Show fewer' : `Show all ${L.others.length} senders`}</button>` : ''}` : '<p class="sm muted">Nothing else unread.</p>'}</section>
      <p class="xs muted">Last checked ${esc(new Date(L.at).toLocaleTimeString('en-MY', { hour: 'numeric', minute: '2-digit' }))}. <button class="link xs" data-act="mail-code">Change email code</button></p>`;
  }

  const actions = el => ({
    'mail-check': check,
    'mail-done': () => { const a = m.list?.actions[+el.dataset.i]; if (a) change('done', 'done', 'undone', a.ids, () => `${a.name} marked done.`); },
    'mail-promos': () => change('mail-promos', 'read', 'unread', idsOf(m.list?.promos), c => `${n(c, 'promotion')} marked as read.`),
    'mail-news': () => change('mail-news', 'read', 'unread', idsOf(m.list?.others, ticked()), c => `${n(c, 'email')} marked as read.`),
    'mail-undo': () => { const u = m.undo; if (u) run('undo', async x => { for (let i = 0; i < u.ids.length; i += BATCH) await ask(u.op, u.ids.slice(i, i + BATCH)); x.list = u.before; x.undo = null; }); },
    'mail-all': () => { m.all = !m.all; render(); },
    'mail-code': () => openDialog(`<h2>Email code</h2><p class="sm muted">In your sheet: Extensions > Apps Script, run emailSetup, and copy the code from the log.</p>
      <label>Code<input name="code" required autocomplete="off" autocapitalize="off" spellcheck="false"></label><div class="actions"><button class="primary" value="save">Save and check</button><button value="cancel" formnovalidate>Cancel</button></div>`,
    async (_b, fd) => { await saveRow({ code: fd.code.trim() }); check(); }),
  });
  function onChange(input) {
    const e = input.dataset.mailsender;
    const senders = input.checked ? [...new Set([...ticked(), e])] : ticked().filter(x => x !== e);
    const was = m.row;
    m.row = { ...m.row, senders }; render(); // at once, so quick taps add up
    return store.update('mail_link', was.id, { senders }).catch(err => { m.row = was; m.error = err.message || String(err); render(); });
  }
  const open = () => { if (allowed() && linked() && !m.list && !m.busy) check(); };
  return { view, homeCard, actions, onChange, sync, open, linked };
}
