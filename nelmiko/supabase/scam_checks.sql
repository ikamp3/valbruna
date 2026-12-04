-- Nelmiko scam check: paid checks and their results. Not run in Supabase yet.
-- The evidence itself is never stored here. We keep only the answer, so the person can open it again or delete it.
-- People can call check_mine and check_delete. Everything else runs only from our server functions.

create table public.check_credits (
  user_id uuid primary key references auth.users (id) on delete cascade,
  balance int not null default 0 check (balance >= 0)
);
create table public.check_payments (
  stripe_session text primary key,                                  -- one payment can never count twice
  user_id uuid references auth.users (id) on delete set null,       -- payment records stay for accounting
  checks int not null check (checks > 0),
  amount int not null, currency text not null,
  created_at timestamptz not null default now()
);
create table public.scam_checks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  status text not null default 'running' check (status in ('running', 'done', 'failed')),
  result jsonb,
  free boolean not null default false,
  created_at timestamptz not null default now()
);
-- Free checks used today. Kept apart from the answers, so deleting an answer doesn't give a new free check.
create table public.check_free_use (
  user_id uuid primary key references auth.users (id) on delete cascade, day date not null, used int not null
);
create table public.check_free_total (day date primary key, used int not null);
create index scam_checks_user on public.scam_checks (user_id, created_at desc);

-- Takes one paid check. Two requests at the same moment can't use the same one.
create function public.check_start(p_user uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare n int; c uuid;
begin
  -- Give back checks that were cut off, for example by a server restart.
  perform 1 from public.check_credits where user_id = p_user for update;
  update public.scam_checks set status = 'failed' where user_id = p_user and status = 'running' and not free and created_at < now() - interval '10 minutes';
  get diagnostics n = row_count;
  update public.check_credits set balance = balance + n where user_id = p_user and n > 0;
  update public.check_credits set balance = balance - 1 where user_id = p_user and balance > 0;
  if not found then return null; end if;
  insert into public.scam_checks (user_id) values (p_user) returning id into c;
  return c;
end $$;

-- Takes one free check. Returns {"id"} or {"full": "you" | "all"}. The total limits what free checks can cost us per day.
create function public.check_start_free(p_user uuid, p_each int, p_all int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare today date := (now() at time zone 'utc')::date; c uuid;
begin
  delete from public.check_free_use where day < today;
  insert into public.check_free_total (day, used) values (today, 0) on conflict (day) do nothing;
  perform 1 from public.check_free_total where day = today for update;   -- one at a time, so nobody slips past a limit
  if (select used from public.check_free_total where day = today) >= p_all then return jsonb_build_object('full', 'all'); end if;
  if coalesce((select used from public.check_free_use where user_id = p_user), 0) >= p_each then return jsonb_build_object('full', 'you'); end if;
  update public.check_free_total set used = used + 1 where day = today;
  insert into public.check_free_use (user_id, day, used) values (p_user, today, 1)
  on conflict (user_id) do update set used = public.check_free_use.used + 1;
  insert into public.scam_checks (user_id, free) values (p_user, true) returning id into c;
  return jsonb_build_object('id', c);
end $$;

create function public.check_finish(p_check uuid, p_result jsonb) returns void
language sql security definer set search_path = '' as $$
  update public.scam_checks set status = 'done', result = p_result where id = p_check and status = 'running';
$$;

-- The check didn't work: give it back, once.
create function public.check_fail(p_check uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare u uuid; f boolean;
begin
  update public.scam_checks set status = 'failed' where id = p_check and status = 'running' returning user_id, free into u, f;
  -- A failed free check still counts in the daily total, because it may have cost us money.
  if f then update public.check_free_use set used = greatest(used - 1, 0) where user_id = u;
  else update public.check_credits set balance = balance + 1 where user_id = u; end if;
end $$;

create function public.check_grant(p_session text, p_user uuid, p_checks int, p_amount int, p_currency text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.check_payments (stripe_session, user_id, checks, amount, currency)
  values (p_session, p_user, p_checks, p_amount, p_currency) on conflict (stripe_session) do nothing;
  if not found then return false; end if;
  insert into public.check_credits (user_id, balance) values (p_user, p_checks)
  on conflict (user_id) do update set balance = public.check_credits.balance + excluded.balance;
  return true;
end $$;

create function public.check_mine() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'balance', coalesce((select balance from public.check_credits where user_id = auth.uid()), 0),
    'checks', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'at', created_at, 'result', result) order by created_at desc)
      from public.scam_checks where user_id = auth.uid() and status = 'done'), '[]'));
$$;

create function public.check_delete(p_check uuid) returns void
language sql security definer set search_path = '' as $$
  delete from public.scam_checks where id = p_check and user_id = auth.uid() and status <> 'running';
$$;

do $$
declare t text; f regprocedure;
begin
  foreach t in array array['check_credits', 'check_payments', 'check_free_use', 'check_free_total', 'scam_checks'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
  end loop;
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname like 'check\_%' loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
grant execute on function public.check_mine(), public.check_delete(uuid) to authenticated;
