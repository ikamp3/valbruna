-- Vallbruna case room pilot: ONE private room. Not run in Supabase yet.
--
-- How access works: nobody can read or write these tables directly. The only way in is the functions below,
-- and each one first checks who is calling. Members use room_*, the host uses host_*.
-- Evidence files go into a PRIVATE storage bucket: only the person who uploaded a file and the host can open it.
-- Other members never see files. The original file name is not kept, because it often contains a real name.

create schema if not exists private;
revoke all on schema private from public;

-- ---------- tables ----------
create table public.room (
  id int primary key default 1 check (id = 1),
  title text not null,
  about text not null default ''
);

create table public.room_hosts (
  user_id uuid primary key references auth.users (id) on delete cascade
);

create table public.room_invites (
  code_hash bytea primary key,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '14 days'
);

create table public.room_members (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users (id) on delete cascade,
  nickname text not null unique,
  country text not null check (country in ('CZ', 'DE', 'AT', 'GB', 'US', 'AU', 'XX')),
  first_payment text not null check (first_payment ~ '^20[0-9]{2}-(0[1-9]|1[0-2])$'),
  loss_eur int not null check (loss_eur between 0 and 100000000),
  bank_contacted boolean not null default false,
  police_reported boolean not null default false,
  status text not null default 'waiting' check (status in ('waiting', 'checked', 'removed')),
  proof_type text check (proof_type in ('payment', 'police_report', 'chat_and_detail')),
  checked_on date,
  rules_accepted_at timestamptz not null default now(),
  check (status <> 'checked' or (proof_type is not null and checked_on is not null))
);

create table public.room_posts (
  id uuid primary key default gen_random_uuid(),
  member_id uuid references public.room_members (id) on delete cascade, -- null = written by the host
  body text not null check (char_length(body) between 1 and 2000),
  status text not null default 'waiting' check (status in ('waiting', 'approved', 'removed')),
  created_at timestamptz not null default clock_timestamp()
);

create table public.room_reports (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.room_posts (id) on delete cascade,
  member_id uuid not null references public.room_members (id) on delete cascade,
  reason text not null check (reason in ('recovery_offer', 'personal_details', 'hurtful', 'other')),
  created_at timestamptz not null default now(),
  unique (post_id, member_id)
);

create table public.room_clues (
  id uuid primary key default gen_random_uuid(),
  label text not null check (char_length(label) between 3 and 120),
  members int not null check (members between 2 and 10000)
);

-- Locked: row level security on, no policies, and no table rights for visitors or signed-in people.
do $$
declare t text;
begin
  foreach t in array array['room', 'room_hosts', 'room_invites', 'room_members', 'room_posts', 'room_reports', 'room_clues'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
  end loop;
end $$;

-- ---------- internal checks (not callable from outside) ----------
create function private.my_member() returns public.room_members
language plpgsql stable security definer set search_path = '' as $$
declare m public.room_members;
begin
  select * into m from public.room_members where user_id = auth.uid() and status = 'checked';
  if m.id is null then raise exception 'You are not a member of this room.'; end if;
  return m;
end $$;

-- The host must be on the host list AND have passed two-step login in this session.
create function private.require_host() returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.room_hosts where user_id = auth.uid())
     or coalesce(auth.jwt() ->> 'aal', '') <> 'aal2' then
    raise exception 'Only the host can do this.';
  end if;
end $$;

-- A first filter for contact and payment details. The host's approval is the second one.
create function private.check_text(p text) returns text
language plpgsql immutable set search_path = '' as $$
declare t text := btrim(coalesce(p, ''));
begin
  if t = '' then raise exception 'Write something first.'; end if;
  if char_length(t) > 2000 then raise exception 'That is too long. The limit is 2,000 characters.'; end if;
  if t ~* '(https?:|www\.|t\.me|wa\.me)' or t ~* '[a-z0-9-]+\.(com|net|org|io|me|info|xyz|online|site|app|top|eu|cz|de|at|uk|ch)\M' then
    raise exception 'Links and website names are not allowed in posts. Share them with the host on a call.';
  end if;
  if t ~ '@' then raise exception 'Email addresses and @names are not allowed in posts.'; end if;
  if t ~ '([0-9][ ./()+-]*){9,}' or t ~* '\m[a-z]{2}[0-9]{2} ?[a-z0-9]{4} ?[a-z0-9]{4}' or t ~ '[A-Za-z0-9]{25,}' then
    raise exception 'That looks like a phone, account or wallet number. Please remove it.';
  end if;
  return t;
end $$;

-- Nicknames are always given by us, so nobody can enter with a real name.
create function private.new_nickname() returns text
language plpgsql volatile security definer set search_path = '' as $$
declare
  a text[] := array['Blue','Quiet','Silver','Amber','Green','Golden','Gentle','Bright','Calm','Brave','Misty','Scarlet','Northern','Velvet','Copper','Ivory'];
  b text[] := array['Heron','Maple','Otter','Falcon','Willow','Robin','Cedar','Lynx','Swallow','Birch','Badger','Finch','Poplar','Marten','Juniper','Plover'];
  n text;
begin
  for i in 1..500 loop
    n := a[1 + floor(random() * array_length(a, 1))::int] || ' ' || b[1 + floor(random() * array_length(b, 1))::int];
    if not exists (select 1 from public.room_members where nickname = n) then return n; end if;
  end loop;
  raise exception 'The room is full.';
end $$;

-- ---------- evidence files (private storage) ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('room-evidence', 'room-evidence', false, 10485760, array['image/jpeg', 'image/png', 'application/pdf']);

create function public.room_is_host() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.room_hosts where user_id = auth.uid()) and coalesce(auth.jwt() ->> 'aal', '') = 'aal2';
$$;

-- Only people who are in the room or waiting to get in may upload, 10 files at most.
create function public.room_can_upload() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.room_members where user_id = auth.uid() and status in ('waiting', 'checked'))
     and (select count(*) from storage.objects where bucket_id = 'room-evidence'
            and (storage.foldername(name))[1] = auth.uid()::text) < 10;
$$;

-- File path: <own user id>/<kind>-<random id>.<type>
create policy "room evidence: upload own" on storage.objects for insert to authenticated
with check (bucket_id = 'room-evidence' and (storage.foldername(name))[1] = auth.uid()::text
  and name ~ '^[0-9a-f-]{36}/(payment|chat|police|other)-[0-9a-f-]{36}[.](jpg|png|pdf)$' and public.room_can_upload());
create policy "room evidence: open own or host" on storage.objects for select to authenticated
using (bucket_id = 'room-evidence' and ((storage.foldername(name))[1] = auth.uid()::text or public.room_is_host()));
create policy "room evidence: delete own or host" on storage.objects for delete to authenticated
using (bucket_id = 'room-evidence' and ((storage.foldername(name))[1] = auth.uid()::text or public.room_is_host()));

create function private.files_of(p_user uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('path', name, 'at', created_at) order by created_at), '[]')
  from storage.objects where bucket_id = 'room-evidence' and (storage.foldername(name))[1] = p_user::text;
$$;

-- A person's record can't disappear while their files are still stored: the page deletes the files first.
create function private.files_first() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if private.files_of(old.user_id) <> '[]'::jsonb then
    raise exception 'Evidence files are still stored. Leave the case room first, so they are deleted too.';
  end if;
  return old;
end $$;
create trigger files_first before delete on public.room_members for each row execute function private.files_first();

-- ---------- for members ----------
-- Where do I stand? Shows nothing about the room itself.
create function public.room_me() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'host', exists (select 1 from public.room_hosts where user_id = auth.uid()),
    'status', (select status from public.room_members where user_id = auth.uid()),
    'nickname', (select nickname from public.room_members where user_id = auth.uid()),
    'uid', auth.uid(), 'files', private.files_of(auth.uid()));
$$;

create function public.room_join(p_code text, p_country text, p_first_payment text, p_loss_eur int,
                                 p_bank boolean, p_police boolean, p_rules boolean) returns text
language plpgsql security definer set search_path = '' as $$
declare n text;
begin
  if auth.uid() is null then raise exception 'Please sign in first.'; end if;
  if p_rules is not true then raise exception 'Please accept the room rules.'; end if;
  if exists (select 1 from public.room_members where user_id = auth.uid()) then
    raise exception 'You have already asked to join.';
  end if;
  -- One invitation, one person. Deleting it here means it can never be used twice.
  delete from public.room_invites
   where code_hash = sha256(convert_to(btrim(coalesce(p_code, '')), 'UTF8')) and expires_at > now();
  if not found then raise exception 'This invitation is not valid or has expired. Ask the host for a new one.'; end if;
  n := private.new_nickname();
  insert into public.room_members (user_id, nickname, country, first_payment, loss_eur, bank_contacted, police_reported)
  values (auth.uid(), n, p_country, p_first_payment, p_loss_eur, coalesce(p_bank, false), coalesce(p_police, false));
  return n;
end $$;

create function public.room_view() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare m public.room_members := private.my_member(); c int;
begin
  select count(*) into c from public.room_members where status = 'checked';
  return jsonb_build_object(
    'room', (select jsonb_build_object('title', title, 'about', about) from public.room),
    'me', jsonb_build_object('nickname', m.nickname, 'country', m.country, 'bank', m.bank_contacted, 'police', m.police_reported),
    'stats', (select jsonb_build_object(
        'members', count(*), 'countries', count(distinct country), 'police', count(*) filter (where police_reported),
        -- Only from 5 members on, and rounded, so nobody can work out one person's loss.
        'loss', case when count(*) >= 5 then round(sum(loss_eur)::numeric, -4) end)
      from public.room_members where status = 'checked'),
    'clues', (select coalesce(jsonb_agg(jsonb_build_object('label', label, 'members', members) order by members desc), '[]') from public.room_clues),
    'posts', (select coalesce(jsonb_agg(jsonb_build_object(
          'id', p.id, 'body', p.body, 'at', p.created_at, 'waiting', p.status = 'waiting',
          'host', p.member_id is null, 'mine', p.member_id is not distinct from m.id,
          'nickname', a.nickname, 'country', a.country) order by p.created_at desc), '[]')
      from public.room_posts p left join public.room_members a on a.id = p.member_id
      where p.status = 'approved' or (p.status = 'waiting' and p.member_id = m.id)));
end $$;

create function public.room_post(p_body text) returns void
language plpgsql security definer set search_path = '' as $$
declare m public.room_members := private.my_member();
begin
  if (select count(*) from public.room_posts where member_id = m.id and status = 'waiting') >= 5 then
    raise exception 'You have 5 posts waiting for the host. Please give the host a little time.';
  end if;
  insert into public.room_posts (member_id, body) values (m.id, private.check_text(p_body));
end $$;

create function public.room_report(p_post uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare m public.room_members := private.my_member();
begin
  if not exists (select 1 from public.room_posts where id = p_post and status = 'approved') then
    raise exception 'This post is no longer in the room.';
  end if;
  insert into public.room_reports (post_id, member_id, reason) values (p_post, m.id, p_reason)
  on conflict (post_id, member_id) do nothing;
end $$;

create function public.room_progress(p_bank boolean, p_police boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare m public.room_members := private.my_member();
begin
  update public.room_members set bank_contacted = coalesce(p_bank, false), police_reported = coalesce(p_police, false) where id = m.id;
end $$;

-- Leaving deletes the person's details, posts and reports. A removed person stays listed so they can't come back in.
create function public.room_leave() returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.room_members where user_id = auth.uid() and status <> 'removed';
end $$;

-- ---------- for the host ----------
create function public.host_view() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_host();
  return jsonb_build_object(
    'room', (select jsonb_build_object('title', title, 'about', about) from public.room),
    'invites', (select count(*) from public.room_invites where expires_at > now()),
    'members', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'nickname', nickname, 'country', country,
        'first_payment', first_payment, 'loss', loss_eur, 'bank', bank_contacted, 'police', police_reported,
        'status', status, 'proof', proof_type, 'checked_on', checked_on, 'files', private.files_of(user_id)) order by nickname), '[]')
      from public.room_members where status <> 'removed'),
    'waiting', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'body', p.body, 'at', p.created_at,
        'nickname', a.nickname, 'country', a.country) order by p.created_at), '[]')
      from public.room_posts p join public.room_members a on a.id = p.member_id where p.status = 'waiting'),
    'reports', (select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'post', p.id, 'reason', r.reason, 'body', p.body,
        'nickname', a.nickname) order by r.created_at), '[]')
      from public.room_reports r join public.room_posts p on p.id = r.post_id left join public.room_members a on a.id = p.member_id),
    'clues', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'label', label, 'members', members) order by members desc), '[]') from public.room_clues));
end $$;

-- The code is shown once. Only its fingerprint is stored.
create function public.host_invite() returns text
language plpgsql security definer set search_path = '' as $$
declare code text := gen_random_uuid()::text;
begin
  perform private.require_host();
  insert into public.room_invites (code_hash) values (sha256(convert_to(code, 'UTF8')));
  return code;
end $$;

create function public.host_approve_member(p_member uuid, p_proof text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_host();
  if p_proof is null then raise exception 'Choose which proof you checked.'; end if;
  update public.room_members set status = 'checked', proof_type = p_proof, checked_on = current_date
   where id = p_member and status = 'waiting';
  if not found then raise exception 'This person is no longer waiting.'; end if;
end $$;

-- Saying no deletes everything the person told us. Their files must be deleted first (see files_first).
create function public.host_decline_member(p_member uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_host();
  delete from public.room_members where id = p_member and status = 'waiting';
end $$;

-- Removing a member hides all their posts at once.
create function public.host_remove_member(p_member uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_host();
  update public.room_members set status = 'removed' where id = p_member and status = 'checked';
  update public.room_posts set status = 'removed' where member_id = p_member;
  delete from public.room_reports where post_id in (select id from public.room_posts where member_id = p_member);
end $$;

create function public.host_review_post(p_post uuid, p_approve boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_host();
  if p_approve is true then
    update public.room_posts set status = 'approved' where id = p_post and status = 'waiting';
  else
    update public.room_posts set status = 'removed' where id = p_post;
    delete from public.room_reports where post_id = p_post;
  end if;
end $$;

create function public.host_close_report(p_report uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_host();
  delete from public.room_reports where id = p_report;
end $$;

create function public.host_post(p_body text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_host();
  insert into public.room_posts (body, status) values (private.check_text(p_body), 'approved');
end $$;

create function public.host_add_clue(p_label text, p_members int) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_host();
  if p_members is null or p_members < 2 then raise exception 'A shared clue needs at least 2 members.'; end if;
  insert into public.room_clues (label, members) values (private.check_text(p_label), p_members);
end $$;

create function public.host_delete_clue(p_clue uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_host();
  delete from public.room_clues where id = p_clue;
end $$;

-- ---------- who may call what ----------
revoke all on all functions in schema private from public, anon, authenticated;
do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and (p.proname like 'room\_%' or p.proname like 'host\_%') loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
