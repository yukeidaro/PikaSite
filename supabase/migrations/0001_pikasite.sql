begin;

create table public.pikasite_allowed_emails (
  email text primary key,
  plan text not null default 'unlimited',
  note text,
  created_at timestamptz default now()
);
create table public.pikasite_feedback (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz default now(),
  user_id uuid,
  email text,
  page text,
  site_name text,
  site_ref text,
  rating smallint check (rating between 1 and 5),
  category text,
  message text not null check (char_length(message) between 1 and 4000),
  lang text,
  app_version text
);
create table public.pikasite_usage (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz default now(),
  user_id uuid not null default auth.uid(),
  kind text not null,
  site_ref text,
  meta jsonb
);

alter table public.pikasite_allowed_emails enable row level security;
alter table public.pikasite_feedback enable row level security;
alter table public.pikasite_usage enable row level security;

revoke all on public.pikasite_allowed_emails, public.pikasite_feedback, public.pikasite_usage from public, anon, authenticated;
grant select on public.pikasite_allowed_emails to authenticated;
grant insert on public.pikasite_feedback to anon, authenticated;
grant insert, select on public.pikasite_usage to authenticated;

create policy read_invitation on public.pikasite_allowed_emails for select to authenticated
  using (email = lower(auth.jwt()->>'email'));
create policy submit_feedback on public.pikasite_feedback for insert to anon, authenticated
  with check (user_id is null or user_id = auth.uid());
create policy record_usage on public.pikasite_usage for insert to authenticated
  with check (user_id = auth.uid());
create policy read_usage on public.pikasite_usage for select to authenticated
  using (user_id = auth.uid());

commit;
