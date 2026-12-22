begin;

alter table public.pikasite_workspace_members add column if not exists expires_at timestamptz;
alter table public.pikasite_allowed_emails add column if not exists expires_at timestamptz;
alter table public.pikasite_workspace_members drop constraint if exists pikasite_workspace_members_role_check;
alter table public.pikasite_workspace_members add constraint pikasite_workspace_members_role_check
  check (role in ('owner', 'member', 'trial'));

create or replace function public.pikasite_is_member(ws uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.pikasite_workspace_members m
    where m.workspace_id = ws and m.email = lower(auth.jwt()->>'email')
      and (m.role = 'owner' or (
        (m.expires_at is null or m.expires_at > now())
        and not exists (
          select 1 from public.pikasite_allowed_emails a where a.email = m.email and a.expires_at <= now()
        )
      ))
  )
$$;

-- The invitation read policy has a different name in some deployed databases.
do $$
declare pol text;
begin
  for pol in select policyname from pg_policies
    where schemaname = 'public' and tablename = 'pikasite_allowed_emails'
      and policyname in ('read_invitation', 'pikasite_allowed_select_own')
  loop
    execute format('alter policy %I on public.pikasite_allowed_emails using (email = lower((select auth.jwt())->>%L) and (expires_at is null or expires_at > now()))', pol, 'email');
  end loop;
end $$;

-- Status RPCs return only the caller's invitation/memberships, including expired ones.
-- They do not expose workspace settings, directory entries or project data.
create or replace function public.pikasite_invitation_status()
returns table (plan text, expires_at timestamptz, expired boolean)
language sql stable security definer set search_path = '' as $$
  select case when a.expires_at <= now() then null else a.plan end,
    a.expires_at, coalesce(a.expires_at <= now(), false)
  from public.pikasite_allowed_emails a where a.email = lower(auth.jwt()->>'email')
$$;

create or replace function public.pikasite_workspace_memberships()
returns table (slug text, role text, expires_at timestamptz, expired boolean)
language sql stable security definer set search_path = '' as $$
  select w.slug, m.role, case when m.role <> 'owner' then m.expires_at end,
    m.role <> 'owner' and coalesce(m.expires_at <= now(), false)
  from public.pikasite_workspace_members m join public.pikasite_workspaces w on w.id = m.workspace_id
  where m.email = lower(auth.jwt()->>'email')
  order by w.slug
$$;

revoke all on function public.pikasite_invitation_status(), public.pikasite_workspace_memberships() from public, anon, authenticated;
grant execute on function public.pikasite_invitation_status(), public.pikasite_workspace_memberships() to authenticated;

commit;
