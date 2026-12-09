-- Daily counters for the PikaSite draft-assist function (anonymous use with caps).
-- Applied to the project on 2026-12-09. See supabase/functions/pikasite-draft-assist.
create table if not exists public.pikasite_assist_usage (
  day date not null,
  ip_hash text not null,
  count integer not null default 0,
  updated_at timestamptz not null default now(),
  primary key (day, ip_hash)
);
alter table public.pikasite_assist_usage enable row level security;
revoke all on public.pikasite_assist_usage from public, anon, authenticated;

create or replace function public.pikasite_assist_take(p_ip_hash text, p_ip_limit integer, p_global_limit integer)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_day date := (now() at time zone 'Asia/Tokyo')::date;
  v_ip integer;
  v_global integer;
begin
  perform pg_advisory_xact_lock(hashtext('pikasite_assist_take'));
  select coalesce(sum(count), 0) into v_global from public.pikasite_assist_usage where day = v_day;
  if v_global >= p_global_limit then return 'global_limit'; end if;
  select count into v_ip from public.pikasite_assist_usage where day = v_day and ip_hash = p_ip_hash;
  if coalesce(v_ip, 0) >= p_ip_limit then return 'visitor_limit'; end if;
  insert into public.pikasite_assist_usage (day, ip_hash, count) values (v_day, p_ip_hash, 1)
    on conflict (day, ip_hash) do update set count = public.pikasite_assist_usage.count + 1, updated_at = now();
  return 'ok';
end;
$$;
revoke all on function public.pikasite_assist_take(text, integer, integer) from public, anon, authenticated;
grant execute on function public.pikasite_assist_take(text, integer, integer) to service_role;
