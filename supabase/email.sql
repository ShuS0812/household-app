-- Email screen: only for the person switched on below. The other person can't open it or read its settings.
-- Supabase: SQL Editor > New query > paste all of this > Run. Safe to run again.
alter table members add column if not exists email_screen boolean not null default false;

-- Each person's own email code and the newsletter senders they ticked. Email itself is never stored here.
create table if not exists mail_link (
  id uuid primary key default gen_random_uuid(),
  owner text unique not null default lower(auth.jwt() ->> 'email'),
  code text,
  senders jsonb not null default '[]',
  created_at timestamptz default now()
);
alter table mail_link enable row level security;
drop policy if exists own_mail on mail_link;
create policy own_mail on mail_link for all to authenticated
  using (owner = lower(auth.jwt() ->> 'email') and exists (select 1 from members m where lower(m.email) = lower(auth.jwt() ->> 'email') and m.email_screen))
  with check (owner = lower(auth.jwt() ->> 'email') and exists (select 1 from members m where lower(m.email) = lower(auth.jwt() ->> 'email') and m.email_screen));
grant select, insert, update, delete on mail_link to authenticated;

update members set email_screen = (display_name = 'Shu');
select display_name, email_screen from members; -- Shu should say true, the other person false
