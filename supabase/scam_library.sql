-- Vallbruna public scam library: the PRIVATE case database.
-- Run once in Supabase: SQL Editor -> New query -> paste -> Run.
--
-- Cases are working material: nobody can read them through the website (row level security is on and
-- there are no public policies). You see and edit them in Supabase -> Table Editor. Only the finished,
-- reviewed public pages under /scams/ are published, never the raw cases.
--
-- Rule: no names or contact details of private people (victims, witnesses, accused individuals) in any
-- field. Indicators are the scammers' tools: websites, phone numbers, accounts, wallets, profile URLs.

create table if not exists public.scam_cases (
  id              uuid primary key default gen_random_uuid(),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),

  -- which public page (scheme) this case belongs to, e.g. 'fake-recruiter-booking-link'
  scheme_slug     text,
  scam_type       text not null check (scam_type in
                    ('investment_crypto', 'family_new_number', 'fake_recruiter', 'fake_bank_call', 'other')),

  channels        text[] not null default '{}',   -- e.g. {linkedin, email, whatsapp, sms, phone, ad}
  pretends_to_be  text,                            -- e.g. 'recruiter at a real energy company'
  script_steps    text[] not null default '{}',   -- the scam, step by step, in our own words
  red_flags       text[] not null default '{}',
  requested_action text,                           -- what the victim is asked to do
  payment_method  text,                            -- e.g. 'bank transfer', 'crypto', 'gift cards', 'none (account takeover)'
  amount_range    text,                            -- e.g. '1,000-5,000 EUR'; never an exact private figure
  countries       text[] not null default '{}',   -- ISO codes, e.g. {CZ, DE, AT}
  languages       text[] not null default '{}',   -- e.g. {cs, de, en}
  indicators      jsonb not null default '{}'::jsonb,
                    -- {"domains":[], "phones":[], "accounts":[], "wallets":[], "profiles":[]}
  outcome         text,                            -- e.g. 'money lost', 'account recovered', 'conviction'
  sources         jsonb not null default '[]'::jsonb,
                    -- [{"title":"", "url":"", "type":"court|regulator|police|consumer|news", "date":"YYYY-MM-DD"}]
  source_date     date,

  status          text not null default 'draft' check (status in ('draft', 'reviewed', 'published')),
  reviewed_by     text,                            -- who checked it against the source
  notes           text
);

create index if not exists scam_cases_scheme_idx on public.scam_cases (scheme_slug);
create index if not exists scam_cases_type_idx   on public.scam_cases (scam_type);

-- Private by default: RLS on, no policies = no access through the public API key.
alter table public.scam_cases enable row level security;

-- Keep updated_at current.
create or replace function public.scam_cases_touch()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists scam_cases_touch on public.scam_cases;
create trigger scam_cases_touch before update on public.scam_cases
for each row execute function public.scam_cases_touch();

-- Handy view: how many reviewed cases each public page is built on.
create or replace view public.scam_scheme_counts
with (security_invoker = true) as
select scheme_slug, count(*) filter (where status in ('reviewed', 'published')) as documented_cases
from public.scam_cases
where scheme_slug is not null
group by scheme_slug;
