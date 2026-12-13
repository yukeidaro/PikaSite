-- A welcome email when someone's first login completes, sent by the pikasite-welcome function. No AI: fixed text.
-- The database calls the function; the function asks the database who is due and reports back who was written to.
-- Two values live in the vault and never in this repository:
--   pikasite_welcome_hook: a random value made here, so that only this database can ask the function to send
--   pikasite_welcome_url:  the address of the pikasite-welcome function, added by hand; without it nothing is called
create extension if not exists pg_net with schema extensions;

alter table public.pikasite_outreach
  add column status text not null default 'sent' check (status in ('sending', 'sent', 'failed')),
  add column attempts integer not null default 1,
  add column updated_at timestamptz not null default now();

do $$ begin
  if not exists (select 1 from vault.secrets where name = 'pikasite_welcome_hook') then
    perform vault.create_secret(gen_random_uuid()::text || gen_random_uuid()::text, 'pikasite_welcome_hook');
  end if;
end $$;

create function public.pikasite_welcome_allowed(p_token text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(p_token = (select decrypted_secret from vault.decrypted_secrets where name = 'pikasite_welcome_hook'), false)
$$;

-- People who have logged in at least once and have not been written to: each call hands out at most ten, once.
-- A send that failed, or that never reported back within ten minutes, is handed out again, three times at most.
create function public.pikasite_welcome_claim(p_token text)
returns table (user_id uuid, email text, lang text, signed_up timestamptz)
language plpgsql security definer set search_path = '' as $$
begin
  if not public.pikasite_welcome_allowed(p_token) then raise exception 'not allowed' using errcode = '42501'; end if;
  return query
  with due as (
    select u.id
    from auth.users u
    left join public.pikasite_outreach w on w.user_id = u.id and w.kind = 'welcome'
    where u.last_sign_in_at is not null
      and u.email not ilike '%@jinai.md' and u.email not ilike '%@example.invalid'
      and (w.user_id is null or (w.attempts < 3 and (w.status = 'failed' or (w.status = 'sending' and w.updated_at < now() - interval '10 minutes'))))
    order by u.created_at
    limit 10
  ), claimed as (
    insert into public.pikasite_outreach as o (user_id, kind, status, attempts, updated_at)
    select due.id, 'welcome', 'sending', 1, now() from due
    on conflict on constraint pikasite_outreach_pkey do update
      set status = 'sending', attempts = o.attempts + 1, updated_at = now()
      where o.attempts < 3 and (o.status = 'failed' or (o.status = 'sending' and o.updated_at < now() - interval '10 minutes'))
    returning o.user_id
  )
  select u.id, u.email::text,
    coalesce((select e.lang from public.pikasite_events e where e.user_id = u.id and e.lang is not null order by e.created_at desc limit 1), 'ja'),
    u.created_at
  from claimed c join auth.users u on u.id = c.user_id
  order by u.created_at;
end $$;

create function public.pikasite_welcome_mark(p_token text, p_user uuid, p_sent boolean, p_note text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.pikasite_welcome_allowed(p_token) then raise exception 'not allowed' using errcode = '42501'; end if;
  update public.pikasite_outreach set status = case when p_sent then 'sent' else 'failed' end, note = left(p_note, 500), updated_at = now()
  where user_id = p_user and kind = 'welcome';
end $$;

revoke all on function public.pikasite_welcome_allowed(text), public.pikasite_welcome_claim(text), public.pikasite_welcome_mark(text, uuid, boolean, text) from public, anon, authenticated;
grant execute on function public.pikasite_welcome_allowed(text), public.pikasite_welcome_claim(text), public.pikasite_welcome_mark(text, uuid, boolean, text) to service_role;

-- Runs inside the login itself, so it must never fail it: any error here is swallowed and the email simply waits for the next login.
create function public.pikasite_welcome_notify() returns trigger
language plpgsql security definer set search_path = '' as $$
declare target text;
begin
  begin
    select decrypted_secret into target from vault.decrypted_secrets where name = 'pikasite_welcome_url';
    if target is not null then
      perform net.http_post(
        url := target,
        body := '{}'::jsonb,
        headers := jsonb_build_object('Content-Type', 'application/json', 'x-pikasite-hook',
          (select decrypted_secret from vault.decrypted_secrets where name = 'pikasite_welcome_hook')),
        timeout_milliseconds := 30000);
    end if;
  exception when others then null;
  end;
  return new;
end $$;
revoke all on function public.pikasite_welcome_notify() from public, anon, authenticated;

create trigger pikasite_welcome_on_login after update on auth.users for each row
  when (new.last_sign_in_at is distinct from old.last_sign_in_at)
  execute function public.pikasite_welcome_notify();
