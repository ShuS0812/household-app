-- Household app: database for two people.
-- Run once in Supabase: Dashboard > SQL Editor > New query > paste > Run.
-- Then edit the two emails and names at the bottom and run that part again.
-- Safe to re-run.

create extension if not exists pgcrypto;

create table if not exists members (
  id uuid primary key default gen_random_uuid(),
  email text unique not null,
  display_name text not null,
  -- Secret used by the iPhone Shortcut that forwards bank SMS. Shown in the app's Add screen.
  sms_token text unique not null default encode(gen_random_bytes(18), 'hex'),
  created_at timestamptz default now()
);

-- Only people listed in members can read or change anything.
create or replace function is_member() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from members where lower(email) = lower(auth.jwt() ->> 'email'));
$$;

create table if not exists accounts (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  bank text,
  currency text not null default 'MYR' check (currency in ('MYR','INR')),
  owner text,
  balance numeric(14,2),
  balance_date date,
  created_at timestamptz default now()
);

create table if not exists bills (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  amount numeric(14,2),
  currency text not null default 'MYR',
  variable boolean default false,
  frequency text not null default 'monthly' check (frequency in ('monthly','quarterly','half-yearly','yearly','once')),
  start_date date not null,
  account_id uuid references accounts(id) on delete set null,
  notes text,
  active boolean default true,
  created_at timestamptz default now()
);

create table if not exists bill_events (
  id uuid primary key default gen_random_uuid(),
  bill_id uuid not null references bills(id) on delete cascade,
  due_date date not null,
  status text not null check (status in ('funded','paid','skipped')),
  by_name text,
  at timestamptz default now(),
  created_at timestamptz default now(),
  unique (bill_id, due_date)
);

create table if not exists tasks (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  notes text,
  steps jsonb default '[]',               -- [{t: 'step', done: true}]
  assignee text default 'Anyone',
  due_date date,
  repeat text default 'none' check (repeat in ('none','daily','weekly','monthly')),
  done boolean default false,
  done_by text,
  done_at timestamptz,
  last_done_by text,
  last_done_at timestamptz,
  created_by_name text,
  created_at timestamptz default now()
);

create table if not exists transactions (
  id uuid primary key default gen_random_uuid(),
  key text unique,                          -- account|date|amount|balance, stops duplicate imports
  account_id uuid references accounts(id) on delete set null,
  date date not null,
  amount numeric(14,2) not null,            -- negative = money out
  currency text not null default 'MYR',
  balance numeric(14,2),
  payee text,
  description text,
  category text,
  kind text default 'spend' check (kind in ('spend','income','transfer','invest')),
  source text default 'manual',             -- manual | sms | statement | screenshot
  by_name text,
  created_at timestamptz default now()
);
create index if not exists transactions_date on transactions(date);

create table if not exists budget_plans (
  id uuid primary key default gen_random_uuid(),
  cycle_start date unique not null,
  income numeric(14,2),
  currency text not null default 'MYR',
  invest_target numeric(14,2) default 0,
  categories jsonb not null default '[]',
  created_at timestamptz default now()
);

create table if not exists investments (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  type text,
  owner text,
  currency text not null default 'MYR',
  value numeric(14,2),
  value_date date,
  prev_value numeric(14,2),
  notes text,
  created_at timestamptz default now()
);

create table if not exists investment_values (
  id uuid primary key default gen_random_uuid(),
  investment_id uuid not null references investments(id) on delete cascade,
  date date not null default current_date,
  value numeric(14,2) not null,
  created_at timestamptz default now()
);

-- Bank SMS forwarded by the iPhone Shortcut. The app turns them into transactions.
create table if not exists inbox (
  id uuid primary key default gen_random_uuid(),
  text text not null,
  by_name text,
  processed boolean default false,
  created_at timestamptz default now()
);

-- Category you picked for a payee, applied to future imports.
create table if not exists payee_rules (
  id uuid primary key default gen_random_uuid(),
  payee text not null,
  rename_to text,                          -- show this payee under another name (merged bills)
  category text,
  kind text,
  created_at timestamptz default now()
);

-- Every time a to-do is ticked Yes, for the progress tracker.
create table if not exists task_log (
  id uuid primary key default gen_random_uuid(),
  task_id uuid references tasks(id) on delete set null,
  title text,
  by_name text,
  at timestamptz default now(),
  created_at timestamptz default now()
);

-- Phones that asked for bill reminders.
create table if not exists push_subscriptions (
  endpoint text primary key,
  subscription jsonb not null,
  user_id uuid,
  created_at timestamptz default now()
);

-- Older versions of this file: add the newer columns.
alter table bills add column if not exists currency text not null default 'MYR';
alter table bills add column if not exists account_id uuid references accounts(id) on delete set null;
alter table transactions add column if not exists key text unique;
alter table transactions add column if not exists account_id uuid references accounts(id) on delete set null;
alter table transactions add column if not exists currency text not null default 'MYR';
alter table transactions add column if not exists balance numeric(14,2);
alter table transactions add column if not exists payee text;
alter table transactions add column if not exists description text;
alter table transactions add column if not exists kind text default 'spend';
alter table budget_plans add column if not exists currency text not null default 'MYR';
alter table budget_plans add column if not exists invest_target numeric(14,2) default 0;
alter table tasks add column if not exists steps jsonb default '[]';
alter table payee_rules add column if not exists rename_to text;
alter table payee_rules alter column category drop not null;
alter table members add column if not exists sms_token text unique default encode(gen_random_bytes(18), 'hex');
alter table bills add column if not exists category text;
alter table tasks add column if not exists kind text default 'task';   -- task | habit | shop
alter table tasks add column if not exists target numeric;             -- habit: daily goal
alter table tasks add column if not exists unit text;                  -- habit: steps, km, minutes…
alter table task_log add column if not exists amount numeric;          -- habit: amount logged
alter table task_log add column if not exists day date;                -- habit: the day it counts for
alter table investments add column if not exists sheet_key text;
alter table investments add column if not exists invested numeric(16,2);
alter table investments add column if not exists country text;
alter table bills drop constraint if exists bills_frequency_check;
alter table bills add constraint bills_frequency_check check (frequency in ('monthly','quarterly','half-yearly','yearly','once'));

-- Bills and insurance premiums found in Gmail by the Google Sheet script, waiting for Add / Edit / Ignore.
create table if not exists suggestions (
  id uuid primary key default gen_random_uuid(),
  key text unique not null,
  kind text default 'bill',
  name text, amount numeric(14,2), currency text default 'MYR', due_date date,
  frequency text default 'monthly', category text,
  source text, subject text, link text,
  status text default 'new',                -- new | added | ignored | known
  created_at timestamptz default now()
);
grant select, insert, update, delete on suggestions to authenticated;

do $$
declare t text;
begin
  foreach t in array array['accounts','bills','bill_events','tasks','transactions','budget_plans','investments','investment_values','inbox','payee_rules','task_log','push_subscriptions','suggestions'] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists household_all on %I', t);
    execute format('create policy household_all on %I for all to authenticated using (is_member()) with check (is_member())', t);
  end loop;
end $$;

-- Mood and journal, one row per person per day. Unlike the rest, each person can only read their own.
create table if not exists day_notes (
  id uuid primary key default gen_random_uuid(),
  owner text not null default lower(auth.jwt() ->> 'email'),
  day date not null,
  mood smallint check (mood between 1 and 5),   -- 1 great … 5 rough
  journal text,
  created_at timestamptz default now(),
  unique (owner, day)
);
alter table day_notes enable row level security;
drop policy if exists own_days on day_notes;
create policy own_days on day_notes for all to authenticated
  using (is_member() and owner = lower(auth.jwt() ->> 'email'))
  with check (is_member() and owner = lower(auth.jwt() ->> 'email'));
grant select, insert, update, delete on day_notes to authenticated;
do $$ begin
  alter publication supabase_realtime add table day_notes;
exception when duplicate_object then null; end $$;

alter table members enable row level security;
drop policy if exists members_read on members;
create policy members_read on members for select to authenticated using (is_member());

-- Live sync between both phones.
do $$
declare t text;
begin
  foreach t in array array['accounts','bills','bill_events','tasks','transactions','budget_plans','investments','investment_values','inbox','payee_rules','task_log','suggestions'] loop
    begin
      execute format('alter publication supabase_realtime add table %I', t);
    exception when duplicate_object then null;
    end;
  end loop;
end $$;

-- Newer Supabase projects don't give the app's signed-in role access to tables automatically.
-- Row-level security above still limits everything to the two members.
grant usage on schema public to authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant execute on function is_member() to authenticated;
alter default privileges in schema public grant select, insert, update, delete on tables to authenticated;

-- Apple Health: an iPhone Shortcut posts today's numbers here and they fill in that person's linked habits.
-- Called as POST /rest/v1/rpc/log_health with { token, day, steps, exercise, distance }. The token is members.sms_token.
alter table tasks add column if not exists health text;     -- habit: steps | exercise | distance, '' = by hand, null = steps if measured in steps
alter table task_log add column if not exists source text;  -- 'health' when Apple Health filled it in

create or replace function log_health(jsonb) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  who text; d date; h record; raw text; val numeric; have numeric; out text := '';
  today date := (now() at time zone 'Asia/Kuala_Lumpur')::date;
begin
  select display_name into who from members where sms_token = trim($1 ->> 'token');
  if who is null then return 'Not saved: the token is wrong. Copy it again from the app.'; end if;

  -- The phone's own date, so it stays right while travelling.
  begin
    d := coalesce(substring($1 ->> 'day' from '^\s*(\d{4}-\d{2}-\d{2})')::date, today);
  exception when others then d := today;
  end;
  if d not between today - 7 and today + 1 then return 'Not saved: check the day in the Shortcut.'; end if;

  for h in
    select id, title, unit, coalesce(health, case when unit = 'steps' then 'steps' end) as metric
    from tasks where kind = 'habit' and assignee = who order by created_at for update
  loop
    if h.metric is null or h.metric not in ('steps', 'exercise', 'distance') then continue; end if;
    raw := replace(trim(coalesce($1 ->> h.metric, '')), ',', '');
    -- Blank or zero is what a locked phone sends, so it never overwrites anything.
    if raw !~ '^\d{1,7}(\.\d+)?(\s*[[:alpha:]]+)?$' then
      if raw <> '' then out := out || h.title || ': could not read the number. '; end if;
      continue;
    end if;
    val := round(substring(raw from '^[\d.]+')::numeric, case when h.metric = 'steps' then 0 else 1 end);
    if val = 0 then continue; end if;
    select coalesce(sum(coalesce(amount, 1)), 0) into have from task_log
      where task_id = h.id and coalesce(day, (at at time zone 'Asia/Kuala_Lumpur')::date) = d;
    -- The day's total only goes up, so a late or partial reading never undoes progress.
    if val > have then
      delete from task_log where task_id = h.id and coalesce(day, (at at time zone 'Asia/Kuala_Lumpur')::date) = d;
      insert into task_log (task_id, title, by_name, at, day, amount, source) values (h.id, h.title, who, now(), d, val, 'health');
    end if;
    out := out || h.title || ': ' || greatest(val, have)::float8 || ' ' || coalesce(h.unit, '') || '. ';
  end loop;
  return case when out = '' then 'Nothing saved: no numbers arrived, or no habit of ' || who || '''s is linked to Apple Health.' else trim(out) end;
end $$;
revoke all on function log_health(jsonb) from public;
grant execute on function log_health(jsonb) to anon, authenticated;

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

-- >>> EDIT THESE: the only two people allowed in. <<<
insert into members (email, display_name) values
  ('you@example.com', 'Shu'),
  ('partner@example.com', 'Partner')
on conflict (email) do update set display_name = excluded.display_name;

-- Daily bill reminders (optional, see README "Reminders on the lock screen").
-- create extension if not exists pg_cron;
-- create extension if not exists pg_net;
-- select cron.schedule('bill-reminders', '0 1 * * *',  -- 09:00 Malaysia time
--   $$ select net.http_post(url := 'https://YOUR-PROJECT.supabase.co/functions/v1/remind',
--        headers := jsonb_build_object('Authorization', 'Bearer YOUR-SERVICE-ROLE-KEY')) $$);
