begin;
create table public.pikasite_projects (
  user_id uuid not null default auth.uid(),
  key text not null,
  payload jsonb not null check (octet_length(payload::text) < 1000000),
  updated_at timestamptz not null default now(),
  primary key (user_id, key)
);
alter table public.pikasite_projects enable row level security;
revoke all on public.pikasite_projects from public, anon;
grant select, insert, update, delete on public.pikasite_projects to authenticated;
create policy own_projects on public.pikasite_projects for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
commit;
