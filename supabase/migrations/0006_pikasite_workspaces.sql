begin;

create table public.pikasite_workspaces (
  id uuid primary key default gen_random_uuid(),
  slug text unique not null,
  name jsonb not null,
  settings jsonb not null default '{}',
  created_at timestamptz not null default now()
);

create table public.pikasite_workspace_members (
  workspace_id uuid not null references public.pikasite_workspaces(id) on delete cascade,
  email text not null check (email = lower(email) and email = btrim(email) and email <> ''),
  role text not null default 'member' check (role in ('owner', 'member')),
  created_at timestamptz not null default now(),
  primary key (workspace_id, email)
);

create table public.pikasite_workspace_projects (
  workspace_id uuid not null references public.pikasite_workspaces(id) on delete cascade,
  key text not null,
  payload jsonb not null check (octet_length(payload::text) < 1000000),
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid(),
  primary key (workspace_id, key)
);

create function public.pikasite_is_member(ws uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.pikasite_workspace_members m
    where m.workspace_id = ws and m.email = lower(auth.jwt()->>'email')
  )
$$;

create function public.pikasite_stamp_workspace_project() returns trigger
language plpgsql set search_path = public as $$
begin
  new.updated_by := coalesce(auth.uid(), new.updated_by);
  return new;
end;
$$;

create trigger stamp_workspace_project before insert or update on public.pikasite_workspace_projects
  for each row execute function public.pikasite_stamp_workspace_project();

alter table public.pikasite_workspaces enable row level security;
alter table public.pikasite_workspace_members enable row level security;
alter table public.pikasite_workspace_projects enable row level security;

revoke all on function public.pikasite_is_member(uuid) from public, anon, authenticated;
grant execute on function public.pikasite_is_member(uuid) to authenticated;
revoke all on function public.pikasite_stamp_workspace_project() from public, anon, authenticated;
revoke all on public.pikasite_workspaces, public.pikasite_workspace_members, public.pikasite_workspace_projects from public, anon, authenticated;
grant select on public.pikasite_workspaces, public.pikasite_workspace_members to authenticated;
grant select, insert, delete on public.pikasite_workspace_projects to authenticated;
grant update (payload, updated_at, updated_by) on public.pikasite_workspace_projects to authenticated;

create policy member_workspaces on public.pikasite_workspaces for select to authenticated
  using (public.pikasite_is_member(id));
create policy member_directory on public.pikasite_workspace_members for select to authenticated
  using (public.pikasite_is_member(workspace_id));
create policy member_projects on public.pikasite_workspace_projects for all to authenticated
  using (public.pikasite_is_member(workspace_id))
  with check (public.pikasite_is_member(workspace_id) and updated_by = auth.uid());

commit;
