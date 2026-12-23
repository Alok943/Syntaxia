-- Syntaxia Step 6: Initial relational schema, constraints, and indexes

create extension if not exists pgcrypto;

create table if not exists public.competitions (
  id text primary key default 'syntaxia-2027',
  title text not null default 'Syntaxia 2027',
  opens_at timestamptz not null default '2027-01-01T00:00:00+05:30',
  closes_at timestamptz not null default '2027-02-28T23:59:59+05:30',
  review_end timestamptz not null default '2027-03-20T23:59:59+05:30',
  finale_start timestamptz not null default '2027-04-10T09:00:00+05:30',
  finale_end timestamptz not null default '2027-04-11T19:00:00+05:30',
  finalist_cap integer not null default 100 check (finalist_cap > 0),
  manual_close boolean not null default false,
  max_deck_bytes integer not null default 20971520 check (max_deck_bytes > 0),
  rubric jsonb not null default '[
    {"key":"Clarity","max":20},
    {"key":"Originality","max":25},
    {"key":"Feasibility","max":25},
    {"key":"Impact","max":30}
  ]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null unique,
  name text not null default '',
  institution text not null default '',
  city text not null default '',
  education_level text not null default 'School' check (education_level in ('School', 'College')),
  role text not null default 'student' check (role in ('student', 'juror', 'organiser')),
  guardian_consent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.teams (
  id uuid primary key default gen_random_uuid(),
  competition_id text not null default 'syntaxia-2027' references public.competitions(id) on delete restrict,
  lead_id uuid not null references public.profiles(id) on delete cascade,
  team_name text not null default '',
  category text not null default 'School' check (category in ('School', 'College')),
  institution text not null default '',
  city text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (competition_id, lead_id)
);

create table if not exists public.team_members (
  id uuid primary key default gen_random_uuid(),
  competition_id text not null default 'syntaxia-2027' references public.competitions(id) on delete restrict,
  team_id uuid not null references public.teams(id) on delete cascade,
  profile_id uuid references public.profiles(id) on delete set null,
  member_name text not null,
  member_email text,
  invitation_status text not null default 'listed' check (invitation_status in ('listed', 'invited', 'accepted', 'declined')),
  created_at timestamptz not null default now()
);

create unique index if not exists team_members_one_per_edition_idx
  on public.team_members (competition_id, profile_id)
  where profile_id is not null;

create table if not exists public.decks (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  object_path text not null unique,
  file_name text not null,
  mime_type text not null,
  size_bytes integer not null check (size_bytes > 0 and size_bytes <= 20971520),
  scan_result text not null default 'pending' check (scan_result in ('pending', 'clean', 'rejected')),
  created_at timestamptz not null default now()
);

create table if not exists public.entries (
  id uuid primary key default gen_random_uuid(),
  public_code text not null unique,
  competition_id text not null default 'syntaxia-2027' references public.competitions(id) on delete restrict,
  team_id uuid not null unique references public.teams(id) on delete cascade,
  title text not null default '',
  problem text not null default '',
  solution text not null default '',
  prototype_url text not null default '' check (prototype_url = '' or prototype_url ~* '^https?://'),
  deck_id uuid references public.decks(id) on delete set null,
  state text not null default 'Draft' check (
    state in ('Draft', 'Submitted', 'In review', 'Shortlisted', 'Not selected', 'Attendance confirmed')
  ),
  version integer not null default 1 check (version >= 1),
  submitted_at timestamptz,
  terms_version text,
  consent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.assignments (
  id uuid primary key default gen_random_uuid(),
  entry_id uuid not null references public.entries(id) on delete cascade,
  juror_id uuid not null references public.profiles(id) on delete cascade,
  assigned_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (entry_id, juror_id)
);

create table if not exists public.reviews (
  id uuid primary key default gen_random_uuid(),
  entry_id uuid not null references public.entries(id) on delete cascade,
  juror_id uuid not null references public.profiles(id) on delete cascade,
  clarity smallint not null check (clarity >= 0 and clarity <= 20),
  originality smallint not null check (originality >= 0 and originality <= 25),
  feasibility smallint not null check (feasibility >= 0 and feasibility <= 25),
  impact smallint not null check (impact >= 0 and impact <= 30),
  total_score smallint generated always as (clarity + originality + feasibility + impact) stored,
  private_notes text not null default '',
  reviewed_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (entry_id, juror_id)
);

create table if not exists public.decisions (
  entry_id uuid primary key references public.entries(id) on delete cascade,
  decision text not null check (decision in ('Shortlisted', 'Not selected')),
  actor_id uuid not null references public.profiles(id) on delete restrict,
  published_at timestamptz not null default now(),
  attendance_status text check (attendance_status in ('pending', 'confirmed', 'declined')),
  attendance_confirmed_at timestamptz,
  stall_code text,
  pitch_slot text,
  prize_rank smallint check (prize_rank in (1, 2, 3))
);

create table if not exists public.enquiries (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  message text not null,
  status text not null default 'new' check (status in ('new', 'in_progress', 'resolved')),
  created_at timestamptz not null default now()
);

create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references public.profiles(id) on delete set null,
  action text not null,
  target_type text not null,
  target_id text not null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.notification_jobs (
  id uuid primary key default gen_random_uuid(),
  event_key text not null unique,
  recipient_email text not null,
  template text not null,
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'pending' check (status in ('pending', 'sent', 'failed')),
  attempts integer not null default 0,
  last_error text,
  sent_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists entries_state_idx on public.entries (state);
create index if not exists assignments_juror_idx on public.assignments (juror_id);
create index if not exists reviews_entry_idx on public.reviews (entry_id);
create index if not exists enquiries_created_idx on public.enquiries (created_at desc);

-- Avoid exposing any table before its policies are installed.
revoke all on public.competitions, public.profiles, public.teams, public.team_members, public.decks, public.entries, public.assignments, public.reviews, public.decisions, public.enquiries, public.audit_logs, public.notification_jobs from public, anon, authenticated;
grant select, insert, update, delete on public.competitions, public.profiles, public.teams, public.team_members, public.decks, public.entries, public.assignments, public.reviews, public.decisions, public.enquiries, public.audit_logs, public.notification_jobs to service_role;

