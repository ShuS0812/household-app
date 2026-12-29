-- Apple Pay purchases from the iPhone Shortcuts automation.
-- Supabase: SQL Editor > New query > paste all of this > Run. Safe to run again.
-- Whoever calls it must send a member's personal code (members.sms_token, shown in the app under Add).
-- It can only add to the inbox. It can't read or change anything else.
create or replace function public.log_apple_pay(token text, amount text default '', merchant text default '', card text default '')
returns json language plpgsql security definer set search_path = '' as $$
declare
  who text;
  msg text;
begin
  select m.display_name into who from public.members m where m.sms_token = btrim(token);
  if who is null then return json_build_object('ok', false, 'message', 'Code not recognised. Copy it again from the app.'); end if;
  -- Running the shortcut by hand sends blanks: a safe way to test the connection.
  if btrim(coalesce(amount, '')) = '' and btrim(coalesce(merchant, '')) = '' then
    return json_build_object('ok', true, 'message', 'Connected. Waiting for your first purchase.');
  end if;
  msg := json_build_object('via', 'apple_pay', 'amount', left(btrim(coalesce(amount, '')), 40),
    'merchant', left(btrim(coalesce(merchant, '')), 120), 'card', left(btrim(coalesce(card, '')), 80))::text;
  -- One tap at a time per person, so a repeat sent at the same moment is seen.
  perform pg_advisory_xact_lock(hashtext('log_apple_pay|' || who));
  -- A declined tap also runs the automation: the same purchase again within a minute counts once.
  if exists (select 1 from public.inbox i where i.by_name = who and i.text = msg and i.created_at > now() - interval '1 minute') then
    return json_build_object('ok', true, 'message', 'Already saved.');
  end if;
  insert into public.inbox (text, by_name) values (msg, who);
  return json_build_object('ok', true, 'message', 'Saved.');
end $$;
revoke all on function public.log_apple_pay(text, text, text, text) from public;
grant execute on function public.log_apple_pay(text, text, text, text) to anon, authenticated;
notify pgrst, 'reload schema';
