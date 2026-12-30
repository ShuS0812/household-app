// Tells the other person when a to-do is added.
// Supabase: Edge Functions > Deploy a new function > Via Editor > name it "notify" > paste all of this > Deploy.
// Run supabase/daily.sql first. No keys to copy: the function makes its own the first time and keeps them in push_keys.
// Called by the signed-in app with { key: true } (returns the public key) or { task_id }.
import { createClient } from 'npm:@supabase/supabase-js@2';
import webpush from 'npm:web-push@3';

const secret = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || Object.values(JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}'))[0] as string;
const db = createClient(Deno.env.get('SUPABASE_URL')!, secret, { auth: { persistSession: false } });
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' };
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: cors });

async function keys() {
  const read = async () => (await db.from('push_keys').select('public_key,private_key').eq('id', 1).maybeSingle()).data;
  let k = await read();
  if (!k) {
    const v = webpush.generateVAPIDKeys();
    // Two phones can ask at once: only the first pair is kept.
    await db.from('push_keys').upsert({ id: 1, public_key: v.publicKey, private_key: v.privateKey }, { onConflict: 'id', ignoreDuplicates: true });
    k = await read();
  }
  if (!k) throw new Error('push_keys is missing: run daily.sql');
  return k;
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const { data: { user } } = await db.auth.getUser((req.headers.get('Authorization') || '').replace(/^Bearer /i, ''));
    const { data: members, error: refused } = await db.from('members').select('email,display_name');
    if (refused) throw new Error(`the function can't read members (${refused.message}): run daily.sql`);
    const me = user?.email && members?.find(m => m.email.toLowerCase() === user.email!.toLowerCase());
    if (!user || !me) return reply({ error: user ? 'this login is not in the members table' : 'sign out and in again' }, 401);

    const body = await req.json().catch(() => ({}));
    const k = await keys();
    if (body.key) return reply({ key: k.public_key });

    const { data: t } = await db.from('tasks').select('title,kind,steps,created_by_name').eq('id', String(body.task_id || '')).maybeSingle();
    // Shopping lists: name the item this person just added.
    const item = t?.kind === 'shop' && Array.isArray(t.steps) ? t.steps.filter((x: any) => x.who === me.display_name).at(-1) : null;
    if (!t || (!item && t.created_by_name !== me.display_name)) return reply({ sent: 0 });
    const { data: subs } = await db.from('push_subscriptions').select('endpoint,subscription').neq('user_id', user.id);
    webpush.setVapidDetails(Deno.env.get('SUPABASE_URL')!, k.public_key, k.private_key);
    const payload = JSON.stringify({ title: `${me.display_name} added ${t.kind === 'shop' ? 'to the shopping list' : 'a to-do'}`, body: item ? `${t.title}: ${item.t}` : t.title, tag: `todo-${body.task_id}`, url: t.kind === 'shop' ? './#todos-shop' : './#todos-list' });
    let sent = 0;
    for (const s of subs || []) {
      try { await webpush.sendNotification(s.subscription, payload); sent++; }
      catch (e: any) {
        if (e?.statusCode === 404 || e?.statusCode === 410) await db.from('push_subscriptions').delete().eq('endpoint', s.endpoint);
        else console.error('push failed', e?.statusCode, e?.body || e?.message);
      }
    }
    return reply({ sent });
  } catch (e: any) {
    console.error(e);
    return reply({ error: String(e?.message || e) }, 500);
  }
});
