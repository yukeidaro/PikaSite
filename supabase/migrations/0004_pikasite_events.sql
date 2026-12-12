-- Who opened which screen, and how far each visitor got through login.
-- Rows carry no site address or other site data: only the kind of step, a screen name and a per-browser random id.
create table public.pikasite_events (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  user_id uuid default auth.uid() references auth.users (id) on delete set null,
  visitor text not null check (visitor ~ '^[0-9a-f-]{36}$'),
  kind text not null check (kind in ('login_view', 'login_request', 'login_link', 'login_done', 'app_open', 'screen')),
  screen text check (char_length(screen) <= 40),
  lang text check (lang in ('ja', 'en')),
  app_version text check (char_length(app_version) <= 40),
  referrer text check (char_length(referrer) <= 100),
  source text check (char_length(source) <= 60)
);
create index pikasite_events_created_at on public.pikasite_events (created_at);
create index pikasite_events_user_id on public.pikasite_events (user_id);

-- Which accounts have already had a welcome email drafted. Written only from the owner's side, never by the app.
create table public.pikasite_outreach (
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (char_length(kind) <= 40),
  created_at timestamptz not null default now(),
  note text check (char_length(note) <= 500),
  primary key (user_id, kind)
);

alter table public.pikasite_events enable row level security;
alter table public.pikasite_outreach enable row level security;

revoke all on public.pikasite_events, public.pikasite_outreach from public, anon, authenticated;
grant insert on public.pikasite_events to anon, authenticated;

-- A visitor may add rows only as themselves (or as nobody, before login) and can never read any back.
create policy record_event on public.pikasite_events for insert to anon, authenticated
  with check (user_id is not distinct from auth.uid());
