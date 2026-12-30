-- To-do notifications and iPhone screen time.
-- Supabase: SQL Editor > New query > paste all of this > Run. Safe to run again.

-- Phones that asked for notifications.
create table if not exists push_subscriptions (
  endpoint text primary key,
  subscription jsonb not null,
  user_id uuid,
  created_at timestamptz default now()
);
alter table push_subscriptions enable row level security;
drop policy if exists household_all on push_subscriptions;
create policy household_all on push_subscriptions for all to authenticated using (is_member()) with check (is_member());
grant select, insert, update, delete on push_subscriptions to authenticated;

-- The key pair that signs notifications. Only the notify function can read it.
create table if not exists push_keys (
  id int primary key check (id = 1),
  public_key text not null,
  private_key text not null
);
alter table push_keys enable row level security;
revoke all on push_keys from anon, authenticated;
grant select, insert on push_keys to service_role;
-- New Supabase projects give the function no access to tables until it is granted.
grant usage on schema public to service_role;
grant select on members, tasks to service_role;
grant select, delete on push_subscriptions to service_role;

-- Screen time from an iPhone Shortcut (iOS 26, "Get App & Website Activity").
-- POST /rest/v1/rpc/log_screen_time with { token, apps, day }. `apps` has one line per app, like "YouTube (1h 4m)".
-- Only the total is saved.
alter table tasks add column if not exists health text;
alter table task_log add column if not exists source text;
create or replace function log_screen_time(jsonb) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  who text; d date; h record; line text; m text[]; total numeric := 0; seen int := 0; have numeric;
  today date := (now() at time zone 'Asia/Kuala_Lumpur')::date;
begin
  select display_name into who from members where sms_token = trim($1 ->> 'token');
  if who is null then return 'Not saved: the token is wrong. Copy it again from the app.'; end if;
  begin
    d := coalesce(substring($1 ->> 'day' from '^\s*(\d{4}-\d{2}-\d{2})')::date, today);
  exception when others then d := today;
  end;
  if d not between today - 7 and today + 1 then return 'Not saved: check the day in the Shortcut.'; end if;

  foreach line in array regexp_split_to_array(coalesce($1 ->> 'apps', ''), '\r?\n') loop
    m := regexp_match(line, '^\s*(.*?)\s*\((?:(\d+)\s*h[a-z]*\.?)?,?\s*(?:(\d+)\s*m[a-z]*\.?)?,?\s*(?:(\d+)\s*s[a-z]*\.?)?\)\s*$', 'i');
    if m is null or coalesce(m[2], m[3], m[4]) is null then continue; end if;
    seen := seen + 1;
    -- Time on a website is already inside the browser's time.
    if m[1] ~* '^https?://' or (m[1] ~ '^[a-z0-9-]+(\.[a-z0-9-]+)+$' and m[1] !~ '^(com|net|org|io)\.') then continue; end if;
    total := total + coalesce(m[2]::numeric, 0) * 60 + coalesce(m[3]::numeric, 0) + coalesce(m[4]::numeric, 0) / 60;
  end loop;
  if seen = 0 then return 'Nothing saved: no times found. It received: ' || left(coalesce(nullif(trim($1 ->> 'apps'), ''), 'nothing'), 120); end if;
  total := round(total);
  if total > 1440 then return 'Not saved: ' || total || ' minutes is more than a day. Set Device to this iPhone and the dates to today.'; end if;

  select id, title into h from tasks where kind = 'habit' and assignee = who and health = 'screentime' order by created_at limit 1 for update;
  if h.id is null then return 'Nothing saved: open the app, To-dos > Today > Screen time > Set up first.'; end if;
  select coalesce(sum(coalesce(amount, 1)), 0) into have from task_log where task_id = h.id and day = d;
  -- A day's total only goes up, so an early reading never replaces a later one.
  if total > have then
    delete from task_log where task_id = h.id and day = d;
    insert into task_log (task_id, title, by_name, at, day, amount, source) values (h.id, h.title, who, now(), d, total, 'screentime');
  end if;
  total := greatest(total, have);
  return 'Screen time: ' || floor(total / 60) || 'h ' || (total::int % 60) || 'm.';
end $$;
revoke all on function log_screen_time(jsonb) from public;
grant execute on function log_screen_time(jsonb) to anon, authenticated;
notify pgrst, 'reload schema';
