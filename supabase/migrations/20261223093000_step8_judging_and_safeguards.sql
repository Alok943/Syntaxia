-- Syntaxia Step 8: Verified team membership, invitations, evaluation privacy,
-- batch shortlist publication, finalist logistics, winners release, and audited exports.
-- Forward migration only; do not edit or replay previously applied migrations.

-- 1. Competition winner-release state
alter table public.competitions
  add column if not exists winners_released boolean not null default false,
  add column if not exists winners_released_at timestamptz,
  add column if not exists winners_released_by uuid references public.profiles(id) on delete set null;

-- 2. Allow 'Attendance declined' entry state
alter table public.entries drop constraint if exists entries_state_check;
alter table public.entries add constraint entries_state_check check (
  state in (
    'Draft',
    'Submitted',
    'In review',
    'Shortlisted',
    'Not selected',
    'Attendance confirmed',
    'Attendance declined'
  )
);

-- Preserve immutable submitted lead snapshot on final submission
alter table public.entries
  add column if not exists submitted_lead_snapshot jsonb;

-- 3. Unified one-team-per-person-per-edition membership (across BOTH lead and accepted member roles)
create table if not exists public.competition_memberships (
  competition_id text not null references public.competitions(id) on delete restrict,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  team_id uuid not null references public.teams(id) on delete cascade,
  member_role text not null check (member_role in ('lead', 'member')),
  joined_at timestamptz not null default now(),
  primary key (competition_id, profile_id)
);

create index if not exists competition_memberships_team_idx
  on public.competition_memberships (team_id);

-- Backfill existing team leads without auto-merging unverified free-text names
insert into public.competition_memberships (competition_id, profile_id, team_id, member_role)
select t.competition_id, t.lead_id, t.id, 'lead'
from public.teams t
on conflict (competition_id, profile_id) do nothing;

-- 4. Expiring, single-use team invitations bound to verified recipient email
create table if not exists public.team_invitations (
  id uuid primary key default gen_random_uuid(),
  competition_id text not null default 'syntaxia-2027' references public.competitions(id) on delete restrict,
  team_id uuid not null references public.teams(id) on delete cascade,
  invited_email text not null,
  invited_by uuid not null references public.profiles(id) on delete cascade,
  token_hash text not null unique,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined', 'revoked', 'expired')),
  expires_at timestamptz not null,
  accepted_by uuid references public.profiles(id) on delete set null,
  responded_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists team_invitations_team_idx on public.team_invitations (team_id, created_at desc);
create index if not exists team_invitations_email_idx on public.team_invitations (lower(invited_email), status);

-- 5. Extend decisions for competition-scoped uniqueness, tie-break audit, and replacements
alter table public.decisions
  add column if not exists competition_id text references public.competitions(id) on delete restrict,
  add column if not exists tie_break_reason text,
  add column if not exists attendance_declined_at timestamptz,
  add column if not exists replacement_for_entry_id uuid references public.entries(id) on delete set null;

update public.decisions d
set competition_id = e.competition_id
from public.entries e
where d.entry_id = e.id
  and d.competition_id is null;

create unique index if not exists decisions_unique_stall_idx
  on public.decisions (competition_id, upper(trim(stall_code)))
  where stall_code is not null and trim(stall_code) <> '';

create unique index if not exists decisions_unique_pitch_idx
  on public.decisions (competition_id, upper(trim(pitch_slot)))
  where pitch_slot is not null and trim(pitch_slot) <> '';

create unique index if not exists decisions_unique_prize_idx
  on public.decisions (competition_id, prize_rank)
  where prize_rank is not null;

-- 6. Idempotent batch publication records (shortlist vs day-two winners)
create table if not exists public.publication_batches (
  id uuid primary key default gen_random_uuid(),
  competition_id text not null references public.competitions(id) on delete restrict,
  idempotency_key text not null unique,
  batch_type text not null check (batch_type in ('shortlist', 'winners')),
  actor_id uuid not null references public.profiles(id) on delete restrict,
  summary jsonb not null default '{}'::jsonb,
  published_at timestamptz not null default now()
);

-- 7. RLS and privileges on new tables
alter table public.competition_memberships enable row level security;
alter table public.team_invitations enable row level security;
alter table public.publication_batches enable row level security;

revoke all on public.competition_memberships, public.team_invitations, public.publication_batches from public, anon, authenticated;
grant select, insert, update, delete on public.competition_memberships, public.team_invitations, public.publication_batches to service_role;
grant select on public.competition_memberships, public.team_invitations, public.publication_batches to authenticated;

create policy memberships_read_scoped on public.competition_memberships
  for select to authenticated
  using (
    profile_id = auth.uid()
    or syntaxia_private.is_team_lead(team_id)
    or syntaxia_private.is_organiser()
  );

create policy invitations_read_scoped on public.team_invitations
  for select to authenticated
  using (
    syntaxia_private.is_team_lead(team_id)
    or syntaxia_private.is_organiser()
    or lower(invited_email) = lower(coalesce((select email from public.profiles where id = auth.uid()), ''))
  );

create policy publication_batches_organiser_read on public.publication_batches
  for select to authenticated
  using (syntaxia_private.is_organiser());

-- 8. Update save_entry_draft to enforce competition_memberships uniqueness across lead & member roles
create or replace function public.save_entry_draft(
  p_competition_id text,
  p_expected_version integer,
  p_public_code text,
  p_team_name text,
  p_lead_name text,
  p_category text,
  p_institution text,
  p_city text,
  p_members text[],
  p_title text,
  p_problem text,
  p_solution text,
  p_prototype_url text,
  p_deck_id uuid
)
returns table (
  entry_id uuid,
  public_code text,
  state text,
  version integer,
  deck_id uuid,
  superseded_deck_id uuid,
  updated_at timestamptz
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor_id uuid := auth.uid();
  v_now timestamptz := now();
  v_team public.teams;
  v_entry public.entries;
  v_membership public.competition_memberships;
  v_old_deck_id uuid;
  v_superseded_deck_id uuid := null;
  v_clean_members text[] := coalesce(p_members, array[]::text[]);
  v_category text := case when p_category = 'College' then 'College' else 'School' end;
  v_url text := trim(coalesce(p_prototype_url, ''));
  v_code text;
  v_member text;
  v_verified_members integer := 0;
begin
  if v_actor_id is null then
    raise exception 'UNAUTHORIZED: Authentication required.' using errcode = '42501';
  end if;

  if coalesce(array_length(v_clean_members, 1), 0) > 3 then
    raise exception 'VALIDATION_ERROR: Add up to three teammates.' using errcode = '22023';
  end if;

  if v_url <> '' and v_url !~* '^https?://' then
    raise exception 'VALIDATION_ERROR: Prototype URL must start with http:// or https://' using errcode = '22023';
  end if;

  if p_deck_id is not null then
    if not exists (
      select 1
      from public.decks d
      where d.id = p_deck_id
        and d.owner_id = v_actor_id
        and d.verification_status = 'verified'
    ) then
      raise exception 'VALIDATION_ERROR: Verified presentation deck not found for this account.' using errcode = '22023';
    end if;
  end if;

  -- Check if caller already belongs to another team as an accepted member
  select * into v_membership
  from public.competition_memberships cm
  where cm.competition_id = p_competition_id
    and cm.profile_id = v_actor_id
  for update;

  if found and v_membership.member_role = 'member' then
    raise exception 'MEMBERSHIP_CONFLICT: You are already an accepted member of another team in this edition.' using errcode = '23505';
  end if;

  update public.profiles
  set name = trim(coalesce(p_lead_name, '')),
      institution = trim(coalesce(p_institution, '')),
      city = trim(coalesce(p_city, '')),
      education_level = v_category,
      updated_at = v_now
  where id = v_actor_id;

  select * into v_team
  from public.teams t
  where t.competition_id = p_competition_id
    and t.lead_id = v_actor_id
  for update;

  if not found then
    if p_expected_version is not null and p_expected_version > 0 then
      raise exception 'VERSION_CONFLICT: Entry was updated in another session.' using errcode = '40001';
    end if;

    insert into public.teams (
      competition_id, lead_id, team_name, category, institution, city, updated_at
    ) values (
      p_competition_id,
      v_actor_id,
      trim(coalesce(p_team_name, '')),
      v_category,
      trim(coalesce(p_institution, '')),
      trim(coalesce(p_city, '')),
      v_now
    )
    returning * into v_team;

    insert into public.competition_memberships (competition_id, profile_id, team_id, member_role)
    values (p_competition_id, v_actor_id, v_team.id, 'lead');
  else
    select * into v_entry
    from public.entries e
    where e.team_id = v_team.id
    for update;

    if found then
      if v_entry.state <> 'Draft' then
        raise exception 'ENTRY_LOCKED: Your entry is already submitted and locked.' using errcode = '40001';
      end if;
      if v_entry.version is distinct from p_expected_version then
        raise exception 'VERSION_CONFLICT: Entry was updated in another session.' using errcode = '40001';
      end if;
    elsif p_expected_version is not null and p_expected_version > 0 then
      raise exception 'VERSION_CONFLICT: Entry was updated in another session.' using errcode = '40001';
    end if;

    update public.teams
    set team_name = trim(coalesce(p_team_name, '')),
        category = v_category,
        institution = trim(coalesce(p_institution, '')),
        city = trim(coalesce(p_city, '')),
        updated_at = v_now
    where id = v_team.id
    returning * into v_team;
  end if;

  -- Preserve verified accepted team members; only replace unverified 'listed' rows
  select count(*) into v_verified_members
  from public.team_members
  where team_id = v_team.id
    and profile_id is not null;

  if v_verified_members + coalesce(array_length(v_clean_members, 1), 0) > 3 then
    raise exception 'VALIDATION_ERROR: Teams may include at most four people including the lead.' using errcode = '22023';
  end if;

  delete from public.team_members
  where team_id = v_team.id
    and profile_id is null;

  foreach v_member in array v_clean_members loop
    if trim(v_member) <> '' then
      insert into public.team_members (competition_id, team_id, member_name, invitation_status)
      values (p_competition_id, v_team.id, trim(v_member), 'listed');
    end if;
  end loop;

  if v_entry.id is null then
    v_code := case
      when p_public_code ~ '^SX-[A-Z0-9]{8}$' then p_public_code
      else 'SX-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))
    end;

    insert into public.entries (
      public_code, competition_id, team_id, title, problem, solution,
      prototype_url, deck_id, state, version, updated_at
    ) values (
      v_code, p_competition_id, v_team.id,
      trim(coalesce(p_title, '')),
      trim(coalesce(p_problem, '')),
      trim(coalesce(p_solution, '')),
      v_url, p_deck_id, 'Draft', 1, v_now
    )
    returning * into v_entry;
  else
    v_old_deck_id := v_entry.deck_id;
    update public.entries
    set title = trim(coalesce(p_title, '')),
        problem = trim(coalesce(p_problem, '')),
        solution = trim(coalesce(p_solution, '')),
        prototype_url = v_url,
        deck_id = coalesce(p_deck_id, v_entry.deck_id),
        version = v_entry.version + 1,
        updated_at = v_now
    where id = v_entry.id
    returning * into v_entry;

    if v_old_deck_id is not null and v_entry.deck_id is distinct from v_old_deck_id then
      v_superseded_deck_id := v_old_deck_id;
    end if;
  end if;

  return query
  select v_entry.id, v_entry.public_code, v_entry.state, v_entry.version,
         v_entry.deck_id, v_superseded_deck_id, v_entry.updated_at;
end;
$$;

-- 9. Update submit_entry to capture immutable submitted_lead_snapshot and enforce unified membership
create or replace function public.submit_entry(
  p_competition_id text,
  p_expected_version integer,
  p_idempotency_key text,
  p_public_code text,
  p_team_name text,
  p_lead_name text,
  p_category text,
  p_institution text,
  p_city text,
  p_members text[],
  p_title text,
  p_problem text,
  p_solution text,
  p_prototype_url text,
  p_deck_id uuid,
  p_terms_accepted boolean,
  p_terms_version text,
  p_guardian_consent boolean
)
returns table (
  entry_id uuid,
  public_code text,
  state text,
  version integer,
  submitted_at timestamptz,
  deck_id uuid,
  superseded_deck_id uuid,
  notification_event_key text,
  recipient_email text,
  replayed boolean
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor_id uuid := auth.uid();
  v_now timestamptz := now();
  v_comp public.competitions;
  v_profile public.profiles;
  v_team public.teams;
  v_entry public.entries;
  v_membership public.competition_memberships;
  v_old_deck_id uuid;
  v_superseded_deck_id uuid := null;
  v_clean_members text[] := coalesce(p_members, array[]::text[]);
  v_category text := case when p_category = 'College' then 'College' else 'School' end;
  v_url text := trim(coalesce(p_prototype_url, ''));
  v_code text;
  v_event_key text;
  v_member text;
  v_verified_members integer := 0;
  v_snapshot jsonb;
begin
  if v_actor_id is null then
    raise exception 'UNAUTHORIZED: Authentication required.' using errcode = '42501';
  end if;

  select * into v_profile from public.profiles where id = v_actor_id;
  if not found then
    raise exception 'UNAUTHORIZED: Profile not found.' using errcode = '42501';
  end if;

  select * into v_comp from public.competitions where id = p_competition_id for update;
  if not found then
    raise exception 'NOT_FOUND: Competition not found.' using errcode = 'P0002';
  end if;

  select * into v_membership
  from public.competition_memberships cm
  where cm.competition_id = p_competition_id
    and cm.profile_id = v_actor_id
  for update;

  if found and v_membership.member_role = 'member' then
    raise exception 'MEMBERSHIP_CONFLICT: You are already an accepted member of another team in this edition.' using errcode = '23505';
  end if;

  select * into v_team
  from public.teams
  where competition_id = p_competition_id
    and lead_id = v_actor_id
  for update;

  if found then
    select * into v_entry
    from public.entries
    where team_id = v_team.id
    for update;

    if found and v_entry.state <> 'Draft' then
      if p_idempotency_key is not null
         and trim(p_idempotency_key) <> ''
         and v_entry.submission_idempotency_key = trim(p_idempotency_key) then
        return query
        select v_entry.id, v_entry.public_code, v_entry.state, v_entry.version,
               v_entry.submitted_at, v_entry.deck_id, null::uuid,
               ('submission_receipt:' || v_entry.id::text), v_profile.email, true;
        return;
      end if;
      raise exception 'ENTRY_LOCKED: Your entry is already submitted and locked.' using errcode = '40001';
    end if;
  end if;

  if v_comp.manual_close then
    raise exception 'SUBMISSIONS_CLOSED: Submissions have closed.' using errcode = 'P0001';
  end if;
  if v_now < v_comp.opens_at then
    raise exception 'SUBMISSIONS_NOT_OPEN: Submissions have not opened yet.' using errcode = 'P0001';
  end if;
  if v_now > v_comp.closes_at then
    raise exception 'SUBMISSIONS_CLOSED: Submission deadline has passed.' using errcode = 'P0001';
  end if;

  if v_entry.id is not null and v_entry.version is distinct from p_expected_version then
    raise exception 'VERSION_CONFLICT: Entry was updated in another session.' using errcode = '40001';
  end if;
  if v_entry.id is null and p_expected_version is not null and p_expected_version > 0 then
    raise exception 'VERSION_CONFLICT: Entry was updated in another session.' using errcode = '40001';
  end if;

  if trim(coalesce(p_team_name, '')) = ''
     or trim(coalesce(p_lead_name, '')) = ''
     or trim(coalesce(p_institution, '')) = ''
     or trim(coalesce(p_city, '')) = ''
     or trim(coalesce(p_title, '')) = ''
     or trim(coalesce(p_problem, '')) = ''
     or trim(coalesce(p_solution, '')) = '' then
    raise exception 'VALIDATION_ERROR: Complete all required team and project fields before submitting.' using errcode = '22023';
  end if;

  if coalesce(array_length(v_clean_members, 1), 0) > 3 then
    raise exception 'VALIDATION_ERROR: Add up to three teammates.' using errcode = '22023';
  end if;
  if v_url <> '' and v_url !~* '^https?://' then
    raise exception 'VALIDATION_ERROR: Prototype URL must start with http:// or https://' using errcode = '22023';
  end if;
  if not coalesce(p_guardian_consent, false) then
    raise exception 'VALIDATION_ERROR: Confirm guardian permission where required.' using errcode = '22023';
  end if;
  if not coalesce(p_terms_accepted, false) or trim(coalesce(p_terms_version, '')) = '' then
    raise exception 'VALIDATION_ERROR: You must accept the terms before submitting.' using errcode = '22023';
  end if;
  if p_deck_id is null or not exists (
    select 1 from public.decks d
    where d.id = p_deck_id and d.owner_id = v_actor_id and d.verification_status = 'verified'
  ) then
    raise exception 'VALIDATION_ERROR: Attach a verified presentation deck before submitting.' using errcode = '22023';
  end if;

  v_snapshot := jsonb_build_object(
    'name', trim(p_lead_name),
    'email', v_profile.email,
    'institution', trim(p_institution),
    'city', trim(p_city),
    'category', v_category
  );

  update public.profiles
  set name = trim(p_lead_name),
      institution = trim(p_institution),
      city = trim(p_city),
      education_level = v_category,
      guardian_consent_at = case
        when coalesce(p_guardian_consent, false) then coalesce(guardian_consent_at, v_now)
        else guardian_consent_at
      end,
      updated_at = v_now
  where id = v_actor_id;

  if v_team.id is null then
    insert into public.teams (
      competition_id, lead_id, team_name, category, institution, city, updated_at
    ) values (
      p_competition_id, v_actor_id, trim(p_team_name), v_category,
      trim(p_institution), trim(p_city), v_now
    )
    returning * into v_team;

    insert into public.competition_memberships (competition_id, profile_id, team_id, member_role)
    values (p_competition_id, v_actor_id, v_team.id, 'lead');
  else
    update public.teams
    set team_name = trim(p_team_name),
        category = v_category,
        institution = trim(p_institution),
        city = trim(p_city),
        updated_at = v_now
    where id = v_team.id
    returning * into v_team;
  end if;

  select count(*) into v_verified_members
  from public.team_members
  where team_id = v_team.id and profile_id is not null;

  if v_verified_members + coalesce(array_length(v_clean_members, 1), 0) > 3 then
    raise exception 'VALIDATION_ERROR: Teams may include at most four people including the lead.' using errcode = '22023';
  end if;

  delete from public.team_members where team_id = v_team.id and profile_id is null;
  foreach v_member in array v_clean_members loop
    if trim(v_member) <> '' then
      insert into public.team_members (competition_id, team_id, member_name, invitation_status)
      values (p_competition_id, v_team.id, trim(v_member), 'listed');
    end if;
  end loop;

  if v_entry.id is null then
    v_code := case
      when p_public_code ~ '^SX-[A-Z0-9]{8}$' then p_public_code
      else 'SX-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))
    end;

    insert into public.entries (
      public_code, competition_id, team_id, title, problem, solution,
      prototype_url, deck_id, state, version, submitted_at, terms_version,
      terms_accepted, consent_at, guardian_consent_confirmed,
      submission_idempotency_key, submitted_lead_snapshot, updated_at
    ) values (
      v_code, p_competition_id, v_team.id, trim(p_title), trim(p_problem),
      trim(p_solution), v_url, p_deck_id, 'Submitted', 1, v_now,
      trim(p_terms_version), true, v_now, true,
      nullif(trim(coalesce(p_idempotency_key, '')), ''), v_snapshot, v_now
    )
    returning * into v_entry;
  else
    v_old_deck_id := v_entry.deck_id;
    update public.entries
    set title = trim(p_title),
        problem = trim(p_problem),
        solution = trim(p_solution),
        prototype_url = v_url,
        deck_id = p_deck_id,
        state = 'Submitted',
        version = v_entry.version + 1,
        submitted_at = v_now,
        terms_version = trim(p_terms_version),
        terms_accepted = true,
        consent_at = v_now,
        guardian_consent_confirmed = true,
        submission_idempotency_key = nullif(trim(coalesce(p_idempotency_key, '')), ''),
        submitted_lead_snapshot = v_snapshot,
        updated_at = v_now
    where id = v_entry.id
    returning * into v_entry;

    if v_old_deck_id is not null and v_entry.deck_id is distinct from v_old_deck_id then
      v_superseded_deck_id := v_old_deck_id;
    end if;
  end if;

  v_event_key := 'submission_receipt:' || v_entry.id::text;
  insert into public.notification_jobs (event_key, recipient_email, template, payload, status)
  values (
    v_event_key, v_profile.email, 'submission_receipt',
    jsonb_build_object(
      'public_code', v_entry.public_code,
      'team_name', v_team.team_name,
      'title', v_entry.title,
      'submitted_at', v_entry.submitted_at
    ),
    'pending'
  )
  on conflict (event_key) do nothing;

  return query
  select v_entry.id, v_entry.public_code, v_entry.state, v_entry.version,
         v_entry.submitted_at, v_entry.deck_id, v_superseded_deck_id,
         v_event_key, v_profile.email, false;
end;
$$;

-- 10. Create & respond to single-use, expiring team invitations (transactional membership rule)
create or replace function public.accept_team_invitation(
  p_token_hash text,
  p_accept boolean
)
returns table (
  invitation_id uuid,
  team_id uuid,
  status text
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor_id uuid := auth.uid();
  v_profile public.profiles;
  v_invite public.team_invitations;
  v_entry_state text;
  v_member_count integer;
begin
  if v_actor_id is null then
    raise exception 'UNAUTHORIZED: Authentication required.' using errcode = '42501';
  end if;

  select * into v_profile from public.profiles where id = v_actor_id;
  if not found then
    raise exception 'UNAUTHORIZED: Profile not found.' using errcode = '42501';
  end if;

  select * into v_invite
  from public.team_invitations
  where token_hash = p_token_hash
  for update;

  if not found then
    raise exception 'NOT_FOUND: Invitation not found.' using errcode = 'P0002';
  end if;

  if lower(v_invite.invited_email) <> lower(v_profile.email) then
    raise exception 'FORBIDDEN: This invitation is bound to a different email address.' using errcode = '42501';
  end if;

  if v_invite.status <> 'pending' then
    raise exception 'CONFLICT: Invitation has already been used or revoked.' using errcode = '40001';
  end if;

  if v_invite.expires_at < now() then
    update public.team_invitations set status = 'expired', responded_at = now() where id = v_invite.id;
    raise exception 'CONFLICT: Invitation has expired.' using errcode = '40001';
  end if;

  if not p_accept then
    update public.team_invitations
    set status = 'declined', accepted_by = v_actor_id, responded_at = now()
    where id = v_invite.id;
    return query select v_invite.id, v_invite.team_id, 'declined'::text;
    return;
  end if;

  select state into v_entry_state from public.entries where team_id = v_invite.team_id;
  if v_entry_state is not null and v_entry_state <> 'Draft' then
    raise exception 'ENTRY_LOCKED: This team has already submitted and locked its entry.' using errcode = '40001';
  end if;

  select count(*) into v_member_count
  from public.competition_memberships
  where team_id = v_invite.team_id;

  if v_member_count >= 4 then
    raise exception 'VALIDATION_ERROR: Team already has four verified members.' using errcode = '22023';
  end if;

  -- Unique PK (competition_id, profile_id) rejects concurrent dual-team membership atomically
  begin
    insert into public.competition_memberships (competition_id, profile_id, team_id, member_role)
    values (v_invite.competition_id, v_actor_id, v_invite.team_id, 'member');
  exception when unique_violation then
    raise exception 'MEMBERSHIP_CONFLICT: You already belong to a team in this edition.' using errcode = '23505';
  end;

  insert into public.team_members (
    competition_id, team_id, profile_id, member_name, member_email, invitation_status
  ) values (
    v_invite.competition_id,
    v_invite.team_id,
    v_actor_id,
    coalesce(nullif(trim(v_profile.name), ''), v_profile.email),
    v_profile.email,
    'accepted'
  );

  update public.team_invitations
  set status = 'accepted', accepted_by = v_actor_id, responded_at = now()
  where id = v_invite.id;

  return query select v_invite.id, v_invite.team_id, 'accepted'::text;
end;
$$;

-- 11. Idempotent attendance confirm or decline RPC for shortlisted teams
create or replace function public.respond_entry_attendance(
  p_competition_id text,
  p_action text
)
returns table (
  public_code text,
  state text,
  attendance_confirmed_at timestamptz,
  attendance_declined_at timestamptz
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor_id uuid := auth.uid();
  v_now timestamptz := now();
  v_entry public.entries;
  v_decision public.decisions;
begin
  if v_actor_id is null then
    raise exception 'UNAUTHORIZED: Authentication required.' using errcode = '42501';
  end if;

  if p_action not in ('confirm', 'decline') then
    raise exception 'VALIDATION_ERROR: Invalid attendance action.' using errcode = '22023';
  end if;

  select e.* into v_entry
  from public.entries e
  join public.teams t on t.id = e.team_id
  where t.competition_id = p_competition_id
    and t.lead_id = v_actor_id
  for update of e;

  if not found then
    raise exception 'NOT_FOUND: Entry not found.' using errcode = 'P0002';
  end if;

  select * into v_decision from public.decisions where entry_id = v_entry.id for update;

  -- Idempotent repeat clicks
  if p_action = 'confirm' and v_entry.state = 'Attendance confirmed' then
    return query select v_entry.public_code, v_entry.state, v_decision.attendance_confirmed_at, v_decision.attendance_declined_at;
    return;
  end if;
  if p_action = 'decline' and v_entry.state = 'Attendance declined' then
    return query select v_entry.public_code, v_entry.state, v_decision.attendance_confirmed_at, v_decision.attendance_declined_at;
    return;
  end if;

  if v_entry.state <> 'Shortlisted' then
    raise exception 'CONFLICT: Attendance can only be updated for shortlisted entries.' using errcode = '40001';
  end if;

  if p_action = 'confirm' then
    update public.entries set state = 'Attendance confirmed', updated_at = v_now
    where id = v_entry.id returning * into v_entry;

    update public.decisions
    set attendance_status = 'confirmed',
        attendance_confirmed_at = v_now
    where entry_id = v_entry.id
    returning * into v_decision;
  else
    update public.entries set state = 'Attendance declined', updated_at = v_now
    where id = v_entry.id returning * into v_entry;

    update public.decisions
    set attendance_status = 'declined',
        attendance_declined_at = v_now
    where entry_id = v_entry.id
    returning * into v_decision;
  end if;

  insert into public.audit_logs (actor_id, action, target_type, target_id, metadata)
  values (
    v_actor_id,
    'attendance_' || p_action,
    'entry',
    v_entry.id::text,
    jsonb_build_object('public_code', v_entry.public_code)
  );

  return query select v_entry.public_code, v_entry.state, v_decision.attendance_confirmed_at, v_decision.attendance_declined_at;
end;
$$;

-- 12. Harden publish_entry_decision with competition_id, completeness check, and notification job
create or replace function public.publish_entry_decision(
  p_entry_id uuid,
  p_decision text,
  p_actor_id uuid
)
returns public.entries
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_entry public.entries;
  v_lead_email text;
  v_cap integer;
  v_finalists integer;
  v_assigned integer;
  v_reviewed integer;
  v_event_key text;
begin
  if p_decision not in ('Shortlisted', 'Not selected') then
    raise exception 'Invalid decision: %', p_decision using errcode = '22023';
  end if;

  select * into v_entry from public.entries where id = p_entry_id for update;
  if not found then
    raise exception 'Entry not found' using errcode = 'P0002';
  end if;
  if v_entry.state = 'Draft' then
    raise exception 'Cannot publish a decision for a draft entry' using errcode = '22023';
  end if;

  -- Check review completeness: every assigned juror must score, or >=1 review if unassigned
  select count(*) into v_assigned from public.assignments where entry_id = p_entry_id;
  select count(*) into v_reviewed
  from public.reviews r
  where r.entry_id = p_entry_id
    and (v_assigned = 0 or exists (
      select 1 from public.assignments a
      where a.entry_id = p_entry_id and a.juror_id = r.juror_id
    ));

  if (v_assigned > 0 and v_reviewed < v_assigned) or (v_assigned = 0 and v_reviewed = 0) then
    raise exception 'INCOMPLETE_REVIEWS: Complete all required reviews before publishing a decision.' using errcode = '22023';
  end if;

  select finalist_cap into v_cap
  from public.competitions
  where id = v_entry.competition_id
  for update;

  if p_decision = 'Shortlisted' and v_entry.state not in ('Shortlisted', 'Attendance confirmed') then
    select count(*) into v_finalists
    from public.entries
    where competition_id = v_entry.competition_id
      and state in ('Shortlisted', 'Attendance confirmed');

    if v_finalists >= v_cap then
      raise exception '100 finalist places filled.' using errcode = 'P0001';
    end if;
  end if;

  update public.entries
  set state = p_decision, updated_at = now()
  where id = p_entry_id
  returning * into v_entry;

  insert into public.decisions (entry_id, competition_id, decision, actor_id, published_at, attendance_status)
  values (
    p_entry_id,
    v_entry.competition_id,
    p_decision,
    p_actor_id,
    now(),
    case when p_decision = 'Shortlisted' then 'pending' else null end
  )
  on conflict (entry_id) do update
    set competition_id = excluded.competition_id,
        decision = excluded.decision,
        actor_id = excluded.actor_id,
        published_at = now(),
        attendance_status = case
          when excluded.decision = 'Shortlisted' then coalesce(public.decisions.attendance_status, 'pending')
          else null
        end;

  select p.email into v_lead_email
  from public.teams t
  join public.profiles p on p.id = t.lead_id
  where t.id = v_entry.team_id;

  v_event_key := 'decision:' || v_entry.id::text || ':' || lower(replace(p_decision, ' ', '_'));
  insert into public.notification_jobs (event_key, recipient_email, template, payload, status)
  values (
    v_event_key,
    coalesce(v_lead_email, ''),
    'decision_published',
    jsonb_build_object('public_code', v_entry.public_code, 'decision', p_decision),
    'pending'
  )
  on conflict (event_key) do nothing;

  insert into public.audit_logs (actor_id, action, target_type, target_id, metadata)
  values (
    p_actor_id, 'publish_decision', 'entry', p_entry_id::text,
    jsonb_build_object('decision', p_decision)
  );

  return v_entry;
end;
$$;

-- 13. Transactional, idempotent batch shortlist publication (service_role only)
create or replace function public.publish_shortlist_batch(
  p_competition_id text,
  p_actor_id uuid,
  p_idempotency_key text,
  p_decisions jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_existing public.publication_batches;
  v_item jsonb;
  v_entry_id uuid;
  v_decision text;
  v_tie_reason text;
  v_count integer := 0;
  v_shortlisted integer := 0;
  v_not_selected integer := 0;
begin
  select * into v_existing
  from public.publication_batches
  where idempotency_key = p_idempotency_key;

  if found then
    return jsonb_build_object(
      'replayed', true,
      'batchId', v_existing.id,
      'summary', v_existing.summary,
      'publishedAt', v_existing.published_at
    );
  end if;

  -- Serialize all cap checks on the competition row
  perform 1 from public.competitions where id = p_competition_id for update;

  for v_item in select * from jsonb_array_elements(coalesce(p_decisions, '[]'::jsonb)) loop
    v_entry_id := (v_item->>'entryId')::uuid;
    v_decision := v_item->>'decision';
    v_tie_reason := nullif(trim(coalesce(v_item->>'tieBreakReason', '')), '');

    perform public.publish_entry_decision(v_entry_id, v_decision, p_actor_id);

    if v_tie_reason is not null then
      update public.decisions set tie_break_reason = v_tie_reason where entry_id = v_entry_id;
    end if;

    v_count := v_count + 1;
    if v_decision = 'Shortlisted' then
      v_shortlisted := v_shortlisted + 1;
    else
      v_not_selected := v_not_selected + 1;
    end if;
  end loop;

  insert into public.publication_batches (
    competition_id, idempotency_key, batch_type, actor_id, summary
  ) values (
    p_competition_id,
    p_idempotency_key,
    'shortlist',
    p_actor_id,
    jsonb_build_object('total', v_count, 'shortlisted', v_shortlisted, 'notSelected', v_not_selected)
  )
  returning * into v_existing;

  return jsonb_build_object(
    'replayed', false,
    'batchId', v_existing.id,
    'summary', v_existing.summary,
    'publishedAt', v_existing.published_at
  );
end;
$$;

revoke execute on function public.accept_team_invitation(text,boolean) from public, anon;
grant execute on function public.accept_team_invitation(text,boolean) to authenticated;

revoke execute on function public.respond_entry_attendance(text,text) from public, anon;
grant execute on function public.respond_entry_attendance(text,text) to authenticated;

revoke execute on function public.publish_entry_decision(uuid,text,uuid) from public, anon, authenticated;
grant execute on function public.publish_entry_decision(uuid,text,uuid) to service_role;

revoke execute on function public.publish_shortlist_batch(text,uuid,text,jsonb) from public, anon, authenticated;
grant execute on function public.publish_shortlist_batch(text,uuid,text,jsonb) to service_role;

-- 14. Competition date ordering constraint
alter table public.competitions drop constraint if exists competitions_dates_order_check;
alter table public.competitions add constraint competitions_dates_order_check check (
  opens_at < closes_at
  and closes_at <= review_end
  and review_end <= finale_start
  and finale_start <= finale_end
);

-- 15. Transactional, idempotent day-two winners release (service_role only)
create or replace function public.release_winners_batch(
  p_competition_id text,
  p_actor_id uuid,
  p_idempotency_key text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_existing public.publication_batches;
  v_ranks integer;
  v_distinct_entries integer;
  v_ineligible integer;
  v_now timestamptz := now();
begin
  select * into v_existing
  from public.publication_batches
  where idempotency_key = p_idempotency_key;

  if found then
    return jsonb_build_object(
      'replayed', true,
      'batchId', v_existing.id,
      'publishedAt', v_existing.published_at
    );
  end if;

  perform 1 from public.competitions where id = p_competition_id for update;

  select
    count(*),
    count(distinct d.entry_id),
    count(*) filter (where e.state <> 'Attendance confirmed')
  into v_ranks, v_distinct_entries, v_ineligible
  from public.decisions d
  join public.entries e on e.id = d.entry_id
  where d.competition_id = p_competition_id
    and d.prize_rank in (1, 2, 3);

  if v_ranks <> 3 or v_distinct_entries <> 3 then
    raise exception 'VALIDATION_ERROR: Assign distinct 1st, 2nd, and 3rd prize ranks before releasing winners.' using errcode = '22023';
  end if;

  if v_ineligible > 0 then
    raise exception 'VALIDATION_ERROR: Only attendance-confirmed finalists are eligible for prize ranks.' using errcode = '22023';
  end if;

  update public.competitions
  set winners_released = true,
      winners_released_at = v_now,
      winners_released_by = p_actor_id,
      updated_at = v_now
  where id = p_competition_id;

  insert into public.publication_batches (
    competition_id, idempotency_key, batch_type, actor_id, summary
  ) values (
    p_competition_id,
    p_idempotency_key,
    'winners',
    p_actor_id,
    jsonb_build_object('winnersCount', 3)
  )
  returning * into v_existing;

  insert into public.audit_logs (actor_id, action, target_type, target_id, metadata)
  values (
    p_actor_id,
    'release_winners',
    'competition',
    p_competition_id,
    jsonb_build_object('batchId', v_existing.id)
  );

  return jsonb_build_object(
    'replayed', false,
    'batchId', v_existing.id,
    'publishedAt', v_existing.published_at
  );
end;
$$;

revoke execute on function public.release_winners_batch(text,uuid,text) from public, anon, authenticated;
grant execute on function public.release_winners_batch(text,uuid,text) to service_role;
