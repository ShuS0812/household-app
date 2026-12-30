/**
 * Household app: Email screen (what needs action, and marking promotions as read).
 *
 * Add this as a NEW file next to the code already in your sheet's Apps Script (Files + > Script, name it "email").
 * Don't replace the other file. Then:
 *   1. Pick emailSetup in the toolbar and press Run. Allow access. The log shows your email code.
 *   2. Deploy > Manage deployments > pencil > Version: New version > Deploy. The web app link stays the same.
 *   3. Paste the code into the app: Email > Connect.
 *
 * It never deletes, moves or sends email. It reads unread mail, marks mail read or unread when you tap a button,
 * and keeps the emails that need action under the Gmail label below until you tap Done.
 */
const EMAIL_LABEL = 'Household to-do';
const EMAIL_DAYS = 14;    // how far back to look outside Promotions
const EMAIL_MAX = 200;    // most conversations read per group, per check
const PROMO_QUERY = 'is:unread category:promotions -from:me';
const OTHER_QUERY = 'is:unread newer_than:' + EMAIL_DAYS + 'd -category:promotions -from:me';

// Run once. The code is separate from the sheet's token, because the sheet's token is shared with the other person.
function emailSetup() {
  const props = PropertiesService.getScriptProperties();
  let code = props.getProperty('EMAIL_CODE');
  if (!code) {
    code = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
    props.setProperty('EMAIL_CODE', code);
  }
  GmailApp.getInboxUnreadCount(); // asks for Gmail access now
  Logger.log('Your email code: ' + code);
}

function doPost(e) {
  let q = {};
  try { q = JSON.parse(e.postData.contents) || {}; } catch (err) { /* handled below */ }
  const code = PropertiesService.getScriptProperties().getProperty('EMAIL_CODE');
  if (!code || typeof q.code !== 'string' || q.code !== code) return emailJson_({ error: 'Wrong or missing email code' });
  const ids = Array.isArray(q.ids) ? q.ids.filter(function (x) { return /^[0-9a-f]{6,32}$/i.test(x); }).slice(0, EMAIL_MAX * 2) : [];
  try {
    if (q.op === 'list') return emailJson_(emailList_());
    if (q.op === 'read') return emailJson_({ ids: emailRead_(ids) });
    if (q.op === 'unread') return emailJson_({ ids: emailUnread_(ids) });
    if (q.op === 'done') return emailJson_({ ids: emailDone_(ids) });
    if (q.op === 'undone') return emailJson_({ ids: emailUndone_(ids) });
    return emailJson_({ error: 'Unknown request' });
  } catch (err) { return emailJson_({ error: String((err && err.message) || err) }); }
}
function emailJson_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

// ---------- what needs action ----------
// Decided from the sender and subject only. Offers, receipts and job alerts never count, whatever else they say.
const NOT_ACTION = /\b(coupon|offers?|sale|discount|cash ?back|voucher|promo|refer|webinar|course|newsletter|hiring|jobs?|recruit\w*|otp|receipt|thank you)\b|\d+ ?% ?off|one[- ]time (password|code|pin)|verification code|payment (received|successful)/i;
const ACTION = [
  /\be-?bills?\b|\bbills?\b.*\b(due|ready|statement|overdue|reminder)\b|\bcredit card\b.*\bstatement\b/i,
  /\boverdue\b|\bpast due\b|\boutstanding (amount|balance|payment)\b|\bpayment (is )?(due|reminder|failed|declined|unsuccessful)\b|\bpremium\b.*\bdue\b/i,
  /\baction (is )?(needed|required)\b|\bresponse (needed|required)\b|\bsignature (needed|required)\b|\bplease (sign|confirm|verify|complete)\b/i,
  /\b(confirm|verify|update) your (details|identity|account|information|e-?mail|address|kyc|payment)\b/i,
  /\bsecurity alert\b|\b(unusual|suspicious) (activity|sign|log)|\bnew (sign|log)[- ]?in\b|\bpassword (was |has been )?(reset|changed|expir)/i,
  /\b(policy|insurance|subscription|membership|account|card|domain|passport|visa|licen[cs]e|road tax)\b.*\b(renewal|expir\w+|suspend\w*|will be (closed|deleted))\b|\bkeep your\b.*\baccount\b|\brenewal (is )?due\b/i,
];
function emailIsAction_(from, subject) {
  if (/notifications@github\.com/i.test(from) || NOT_ACTION.test(subject)) return false;
  return ACTION.some(function (re) { return re.test(subject); });
}

// ---------- reading ----------
function emailSearch_(query) {
  const out = [];
  while (out.length < EMAIL_MAX) {
    const page = GmailApp.search(query, out.length, Math.min(100, EMAIL_MAX - out.length));
    page.forEach(function (t) { out.push(t); });
    if (page.length < 100) break;
  }
  return out;
}
// One line per conversation, from its newest unread message (or its newest, once opened).
function emailRows_(threads) {
  if (!threads.length) return [];
  const all = GmailApp.getMessagesForThreads(threads);
  return threads.map(function (t, i) {
    const unread = all[i].filter(function (m) { return m.isUnread(); });
    const list = unread.length ? unread : all[i];
    const m = list[list.length - 1];
    const from = m.getFrom() || '';
    const email = ((from.match(/<([^<>]+)>\s*$/) || [])[1] || from).trim().toLowerCase();
    return { thread: t, message: m, id: t.getId(), unread: unread.length > 0, from: from, email: email,
      name: from.replace(/<[^<>]*>\s*$/, '').replace(/"/g, '').trim() || email, subject: m.getSubject() || '(no subject)', date: m.getDate() };
  });
}

function emailList_() {
  const promoThreads = emailSearch_(PROMO_QUERY), otherThreads = emailSearch_(OTHER_QUERY);
  const promos = emailRows_(promoThreads), others = emailRows_(otherThreads);
  const isAction = function (r) { return emailIsAction_(r.from, r.subject); };
  const label = GmailApp.getUserLabelByName(EMAIL_LABEL) || GmailApp.createLabel(EMAIL_LABEL);
  const kept = label.getThreads(0, 100), keptIds = {};
  kept.forEach(function (t) { keptIds[t.getId()] = true; });

  // Label new finds, so one you open but haven't dealt with stays on the list.
  const found = promos.concat(others).filter(isAction).filter(function (r) { return !keptIds[r.id]; });
  for (let i = 0; i < found.length; i += 100) label.addToThreads(found.slice(i, i + 100).map(function (r) { return r.thread; }));

  const actions = {}, order = [];
  emailRows_(kept).concat(found).sort(function (a, b) { return b.date - a.date; }).forEach(function (r) {
    const k = r.email + '|' + r.subject.toLowerCase(); // repeated reminders become one line
    if (actions[k]) { actions[k].ids.push(r.id); actions[k].opened = actions[k].opened && !r.unread; return; }
    actions[k] = { ids: [r.id], name: r.name.slice(0, 80), subject: r.subject.slice(0, 200), date: r.date.toISOString(), opened: !r.unread,
      link: 'https://mail.google.com/mail/u/0/#all/' + r.id };
    // Amount and due date use the bill reader in the other file.
    if (/\b(bill|e-?bill|payment|premium|overdue|due|statement|renewal)\b/i.test(r.subject) && typeof dueDate_ === 'function' && typeof amount_ === 'function') {
      const text = r.subject + ' . ' + (r.message.getPlainBody() || '').replace(/\s+/g, ' ').slice(0, 6000);
      const amt = amount_(text);
      actions[k].due = dueDate_(text);
      if (amt) { actions[k].amount = amt.value; actions[k].currency = amt.currency; }
    }
    order.push(k);
  });

  const rest = function (rows) { return rows.filter(function (r) { return !keptIds[r.id] && !isAction(r); }); };
  return {
    at: new Date().toISOString(), days: EMAIL_DAYS,
    actions: order.map(function (k) { return actions[k]; }),
    promos: emailSenders_(rest(promos)), others: emailSenders_(rest(others)),
    morePromos: promoThreads.length >= EMAIL_MAX, moreOthers: otherThreads.length >= EMAIL_MAX,
  };
}
function emailSenders_(rows) {
  const by = {};
  rows.forEach(function (r) {
    const s = by[r.email] = by[r.email] || { email: r.email, name: r.name.slice(0, 80), subject: r.subject.slice(0, 120), ids: [] };
    s.ids.push(r.id);
  });
  return Object.keys(by).map(function (k) { return by[k]; }).sort(function (a, b) { return b.ids.length - a.ids.length; });
}

// ---------- changing ----------
function emailChunks_(list, fn) { for (let i = 0; i < list.length; i += 100) fn(list.slice(i, i + 100)); }
function emailById_(ids) {
  return ids.map(function (id) { try { return GmailApp.getThreadById(id); } catch (err) { return null; } }).filter(Boolean);
}
const emailIds_ = function (threads) { return threads.map(function (t) { return t.getId(); }); };

// Only the conversations the app showed, and only if they are still unread. Never one that needs action.
function emailRead_(ids) {
  const want = {}, keep = {};
  ids.forEach(function (id) { want[id] = true; });
  const label = GmailApp.getUserLabelByName(EMAIL_LABEL);
  if (label) label.getThreads(0, 100).forEach(function (t) { keep[t.getId()] = true; });
  const list = emailSearch_(PROMO_QUERY).concat(emailSearch_(OTHER_QUERY)).filter(function (t) { return want[t.getId()] && !keep[t.getId()]; });
  emailChunks_(list, function (c) { GmailApp.markThreadsRead(c); });
  return emailIds_(list);
}
function emailUnread_(ids) {
  const list = emailById_(ids);
  emailChunks_(list, function (c) { GmailApp.markThreadsUnread(c); });
  return emailIds_(list);
}
function emailDone_(ids) {
  const list = emailById_(ids), label = GmailApp.getUserLabelByName(EMAIL_LABEL);
  emailChunks_(list, function (c) { GmailApp.markThreadsRead(c); if (label) label.removeFromThreads(c); });
  return emailIds_(list);
}
function emailUndone_(ids) {
  const list = emailById_(ids), label = GmailApp.getUserLabelByName(EMAIL_LABEL) || GmailApp.createLabel(EMAIL_LABEL);
  emailChunks_(list, function (c) { GmailApp.markThreadsUnread(c); label.addToThreads(c); });
  return emailIds_(list);
}
