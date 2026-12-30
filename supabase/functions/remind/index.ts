// Runs once a day (pg_cron, see schema.sql). Sends a lock-screen push for every bill that is
// due within 3 days or overdue and not yet marked funded or paid.
// Signs with the keys the notify function keeps in push_keys, so deploy and use that one first.
// Deploy: supabase functions deploy remind
import { createClient } from 'npm:@supabase/supabase-js@2';
import webpush from 'npm:web-push@3';

const REMIND_DAYS = 3;
const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

const iso = (d: Date) => d.toISOString().slice(0, 10);
const klToday = () => iso(new Date(Date.now() + 8 * 3600e3)); // Malaysia time
function addMonths(s: string, n: number, day: number) {
  const [y, m] = s.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  t.setUTCDate(Math.min(day, last));
  return iso(t);
}
function dueDates(b: any, from: string, to: string) {
  const out: string[] = [];
  const day = Number(b.start_date.slice(8, 10));
  const step = ({ yearly: 12, 'half-yearly': 6, quarterly: 3, monthly: 1 } as Record<string, number>)[b.frequency] || 0;
  let d = b.start_date, i = 0;
  while (d <= to && i < 400) {
    if (d >= from) out.push(d);
    if (!step) break;
    d = addMonths(b.start_date, step * ++i, day);
  }
  return out;
}

Deno.serve(async req => {
  if (req.headers.get('Authorization') !== `Bearer ${Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')}`) return new Response('No', { status: 401 });
  const { data: k } = await db.from('push_keys').select('public_key,private_key').eq('id', 1).single();
  webpush.setVapidDetails(Deno.env.get('SUPABASE_URL')!, k!.public_key, k!.private_key);
  const today = klToday();
  const from = iso(new Date(Date.parse(today) - 40 * 86400e3));
  const to = iso(new Date(Date.parse(today) + REMIND_DAYS * 86400e3));
  const [{ data: bills }, { data: events }, { data: subs }] = await Promise.all([
    db.from('bills').select('*').eq('active', true),
    db.from('bill_events').select('bill_id,due_date,status').gte('due_date', from),
    db.from('push_subscriptions').select('*'),
  ]);
  const done = new Set((events || []).map(e => `${e.bill_id}|${e.due_date}`));
  const due = [];
  for (const b of bills || []) for (const d of dueDates(b, from, to)) if (!done.has(`${b.id}|${d}`)) due.push({ b, d });
  let sent = 0;
  for (const { b, d } of due) {
    const days = Math.round((Date.parse(d) - Date.parse(today)) / 86400e3);
    const when = days < 0 ? `${-days} day${days === -1 ? '' : 's'} overdue` : days === 0 ? 'due today' : `due in ${days} day${days === 1 ? '' : 's'}`;
    const amt = b.amount == null ? '' : `${b.currency === 'INR' ? '₹' : 'RM '}${Number(b.amount).toLocaleString('en-MY', { maximumFractionDigits: 2 })} `;
    const payload = JSON.stringify({ title: `Fund: ${b.name}`, body: `${amt}${when}. Tap Account funded once the money is in.`, tag: `${b.id}|${d}`, url: './#bills' });
    for (const s of subs || []) {
      try { await webpush.sendNotification(s.subscription, payload); sent++; }
      catch (e: any) { if (e?.statusCode === 404 || e?.statusCode === 410) await db.from('push_subscriptions').delete().eq('endpoint', s.endpoint); }
    }
  }
  return Response.json({ today, due: due.length, sent });
});
