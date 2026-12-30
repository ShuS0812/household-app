import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { idsOf, without, createEmail } from '../src/email.js';

// Runs the real Apps Script files against a pretend Gmail.
function gmail(mails) {
  const threads = mails.map(([from, subject, cat, body = ''], i) => {
    const t = { id: (0x1a2c000 + i).toString(16), cat, unread: true, labels: new Set(), getId: () => t.id };
    t.msg = { isUnread: () => t.unread, getFrom: () => from, getSubject: () => subject, getPlainBody: () => body, getDate: () => new Date(Date.UTC(2026, 11, 30 - i)) };
    return t;
  });
  const labels = {};
  const label = name => labels[name] = labels[name] || {
    getThreads: (a, n) => { assert.ok(n <= 100); return threads.filter(t => t.labels.has(name)).slice(a, a + n); },
    addToThreads: l => { assert.ok(l.length <= 100); l.forEach(t => t.labels.add(name)); }, removeFromThreads: l => l.forEach(t => t.labels.delete(name)),
  };
  const mark = v => l => { assert.ok(l.length <= 100); l.forEach(t => { t.unread = v; }); };
  const props = {};
  const ctx = vm.createContext({
    GmailApp: {
      search: (q, a, n) => threads.filter(t => t.unread && (q.includes('-category:promotions') ? t.cat !== 'promo' : t.cat === 'promo')).slice(a, a + n),
      getMessagesForThreads: l => l.map(t => [t.msg]), getUserLabelByName: n => labels[n] || null, createLabel: label,
      getThreadById: id => threads.find(t => t.id === id) || null, markThreadsRead: mark(false), markThreadsUnread: mark(true), getInboxUnreadCount: () => 0,
    },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => props[k] ?? null, setProperty: (k, v) => { props[k] = v; } }) },
    Utilities: { getUuid: () => crypto.randomUUID() }, Logger: { log() {} },
    ContentService: { MimeType: { JSON: 1 }, createTextOutput: s => ({ setMimeType: () => s }) },
  });
  for (const f of ['sheet-link', 'email']) vm.runInContext(readFileSync(new URL(`../google/${f}.gs`, import.meta.url), 'utf8'), ctx);
  const post = (op, ids, code = props.EMAIL_CODE) => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify({ code, op, ids }) } }));
  return { threads, post, ctx, props };
}

const MAILS = [
  ['Phone <bills@phone.example>', 'Reminder: Phone Bill Due as of 25-11-2026', 'updates', 'Total Amount Due : RM91.60'],
  ['Phone <bills@phone.example>', 'Reminder: Phone Bill Due as of 25-11-2026', 'updates', 'Total Amount Due : RM91.60'],
  ['Shop <news@shop.example>', 'Year End Deals', 'promo'],
  ['Shop <news@shop.example>', 'Last chance', 'promo'],
  ['Broker <x@broker.example>', 'Action needed: Please confirm your details', 'promo'],
  ['News <n@news.example>', 'What moved today', 'updates'],
];

test('email script: refuses without the right code', () => {
  const g = gmail(MAILS);
  assert.match(g.post('list', [], undefined).error, /code/);
  assert.match(g.post('list', [], null).error, /code/); // before setup there is no code to match
  g.ctx.emailSetup();
  const code = g.props.EMAIL_CODE;
  g.ctx.emailSetup();
  assert.equal(g.props.EMAIL_CODE, code); // running it again keeps the code
  assert.match(g.post('list', [], 'nope').error, /code/);
  assert.match(g.ctx.doPost({}), /code/);
});

test('email script: sorts, marks only what was shown, and undoes', () => {
  const g = gmail(MAILS); g.ctx.emailSetup();
  const l = g.post('list');
  assert.equal(l.actions.length, 2);
  const bill = l.actions.find(a => a.name === 'Phone');
  assert.deepEqual([bill.ids.length, bill.amount, bill.currency, bill.due], [2, 91.6, 'MYR', '2026-11-25']);
  assert.equal(idsOf(l.promos).length, 2); // the "action needed" one is kept out of promotions
  assert.deepEqual(l.others.map(o => o.email), ['n@news.example']);

  // Asking for everything still leaves what needs action unread.
  const done = g.post('read', g.threads.map(t => t.id)).ids;
  assert.equal(done.length, 3);
  assert.deepEqual(g.threads.map(t => t.unread), [true, true, false, false, true, false]);
  g.post('unread', done);
  assert.ok(g.threads.every(t => t.unread));

  // Opening one in Gmail keeps it on the list; Done takes it off; undone brings it back.
  g.threads[4].unread = false;
  assert.equal(g.post('list').actions.find(a => a.name === 'Broker').opened, true);
  g.post('done', bill.ids);
  assert.deepEqual(g.post('list').actions.map(a => a.name), ['Broker']);
  g.post('undone', bill.ids);
  assert.equal(g.post('list').actions.length, 2);
});

test('email script: more than 100 at once', () => {
  const g = gmail(Array.from({ length: 150 }, () => ['Shop <s@shop.example>', 'Hello', 'promo'])); g.ctx.emailSetup();
  const ids = idsOf(g.post('list').promos);
  assert.equal(ids.length, 150);
  assert.equal(g.post('read', ids).ids.length, 150);
});

test('email script: what counts as needing action', () => {
  const { ctx } = gmail([]);
  const yes = ['Your Phone E-Bill Statement for December 2026', 'Your Bank Credit Card e-Statement (DEC 2026)', 'Security alert for me@example.com', 'Shubham, do you want to keep your Todoist account?', 'Payment failed for your plan', 'Your policy renewal is due', 'Your road tax expires soon'];
  const no = ['Financial Analyst Course - Coupon Expires Today', 'Reminder: RM200 for every friend you refer. Submit by 31 Dec', 'Thank you for your payment', 'Apply Before It\'s Gone', 'Statement of accounts for funds', 'Is your profile telling the right story to recruiters?', '50% off your account renewal', 'Your verification code: please verify your account'];
  for (const s of yes) assert.equal(ctx.emailIsAction_('a@b.example', s), true, s);
  for (const s of no) assert.equal(ctx.emailIsAction_('a@b.example', s), false, s);
  assert.equal(ctx.emailIsAction_('notifications@github.com', 'Security alert: overdue'), false);
});

test('email screen: nothing shown or read for the other login', async () => {
  const state = { me: { name: 'Trip', email: 't@x' }, view: 'email' };
  let read = 0;
  const mail = createEmail({ state, store: { list: async () => { read++; return []; } }, esc: String, back: () => '', render() {}, sheetUrl: () => 'https://x', call: async () => { read++; } });
  await mail.sync(); mail.open();
  assert.equal(mail.homeCard(), '');
  assert.match(mail.view(), /isn't available/);
  assert.equal(read, 0);
});

test('email screen: signing in as the other person forgets the list', async () => {
  const state = { me: { name: 'Shu', email: 's@x', email_screen: true }, view: 'home' };
  const L = { at: new Date().toISOString(), days: 14, actions: [{ ids: ['a'], name: 'Bank', subject: 'Bill RM 50.00 due', date: '2026-12-30T00:00:00Z', link: 'javascript:alert(1)' }], promos: [{ email: 'p', name: 'P', subject: '', ids: ['b', 'c'] }], others: [] };
  const mail = createEmail({ state, store: { list: async () => [{ id: 1, code: 'k', senders: [] }] }, esc: String, fmtShort: String, today: () => '2026-12-30', back: () => '', render() {}, sheetUrl: () => 'https://x', call: async () => L });
  await mail.sync(); await new Promise(r => setTimeout(r));
  assert.match(mail.homeCard(), /1 email needs action/);
  assert.doesNotMatch(mail.view(), /javascript:|50\.00/); // unsafe link dropped, amount hidden
  state.me = { name: 'Trip', email: 't@x' };
  await mail.sync();
  assert.doesNotMatch(mail.homeCard() + mail.view(), /Bank/);
});

test('taking marked emails out of the list', () => {
  const l = { actions: [], promos: [{ email: 'a', ids: ['1', '2'] }], others: [{ email: 'b', ids: ['3'] }, { email: 'c', ids: ['4'] }] };
  assert.deepEqual(idsOf(l.others, ['c']), ['4']);
  const w = without(l, ['1', '3']);
  assert.deepEqual([idsOf(w.promos), w.others.length], [['2'], 1]);
});
