// Receives bank SMS forwarded by the iPhone Shortcut and drops them in the inbox.
// The app reads the inbox and files each message as a transaction.
// Deploy: supabase functions deploy sms --no-verify-jwt
// POST { "token": "<your sms_token from the app>", "text": "<the message>" }
import { createClient } from 'npm:@supabase/supabase-js@2';

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

Deno.serve(async req => {
  if (req.method !== 'POST') return new Response('POST only', { status: 405 });
  let body: { token?: string; text?: string };
  try { body = await req.json(); } catch { return new Response('Bad JSON', { status: 400 }); }
  const token = String(body.token || '').trim();
  const text = String(body.text || '').trim().slice(0, 2000);
  if (!token || !text) return new Response('token and text needed', { status: 400 });
  const { data: m } = await db.from('members').select('display_name').eq('sms_token', token).maybeSingle();
  if (!m) return new Response('Unknown token', { status: 403 });
  // Only keep messages that mention money, so OTPs and chats never get stored.
  if (!/\b(RM|MYR|INR|Rs\.?)\s?\d|₹\s?\d/i.test(text) || /\b(OTP|TAC|one[- ]time|password|PIN)\b/i.test(text)) {
    return Response.json({ ok: true, stored: false });
  }
  const { error } = await db.from('inbox').insert({ text, by_name: m.display_name });
  if (error) return new Response(error.message, { status: 500 });
  return Response.json({ ok: true, stored: true });
});
