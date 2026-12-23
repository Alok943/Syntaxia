-- Syntaxia Step 7: Verified deck staging, optimistic draft saves, atomic idempotent submissions, and strict grants
-- Forward migration only; do not edit previously applied migrations.

alter table public.decks
  add column if not exists verification_status text not null default 'pending'
    check (verification_status in ('pending', 'verified', 'rejected')),
  add column if not exists verified_at timestamptz,
  add column if not exists sha256 text;

alter table public.entries
  add column if not exists submission_idempotency_key text,
  add column if not exists terms_accepted boolean not null default false,
  add column if not exists guardian_consent_confirmed boolean not null default false;

create table if not exists public.deck_uploads (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  object_path text not null unique,
  expected_file_name text not null,
  expected_mime_type text not null,
  max_bytes integer not null default 20971520 check (max_bytes > 0 and max_bytes <= 20971520),
  status text not null default 'pending' check (status in ('pending', 'confirmed', 'rejected', 'expired')),
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists deck_uploads_owner_idx on public.deck_uploads (owner_id, created_at desc);

alter table public.deck_uploads enable row level security;
revoke all on public.deck_uploads from public, anon, authenticated;
grant select, insert, update, delete on public.deck_uploads to service_role;

-- Tighten direct client table writes: students must mutate teams, team_members, decks, and entries
-- exclusively through verified backend routes and transactional RPCs.
drop policy if exists teams_lead_insert on public.teams;
drop policy if exists teams_lead_update_while_draft on public.teams;
drop policy if exists team_members_lead_write_draft on public.team_members;
drop policy if exists decks_owner_insert on public.decks;
drop policy if exists entries_lead_insert_draft on public.entries;
drop policy if exists entries_lead_update_draft on public.entries;

revoke insert, update, delete on public.teams, public.team_members, public.entries, public.decks from authenticated;

-- Prevent owners from deleting a deck object in Storage once it is referenced by any submitted/locked entry
drop policy if exists storage_decks_owner_delete on storage.objects;
create policy storage_decks_owner_delete on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'decks'
    and (
      syntaxia_private.is_organiser()
      or (
        (storage.foldername(name))[1] = auth.uid()::text
        and not exists (
          select 1
          from public.decks d

          where d.object_path = storage.objects.name

        )
      )
    )
  );

-- Transactional draft save with optimistic version check and verified deck ownership check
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
  v_old_deck_id uuid;
  v_superseded_deck_id uuid := null;
  v_clean_members text[] := coalesce(p_members, array[]::text[]);
  v_category text := case when p_category = 'College' then 'College' else 'School' end;
  v_url text := trim(coalesce(p_prototype_url, ''));
  v_code text;
  v_member text;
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

  delete from public.team_members where team_id = v_team.id;
  foreach v_member in array v_clean_members loop
    if trim(v_member) <> '' then
      insert into public.team_members (competition_id, team_id, member_name)
      values (p_competition_id, v_team.id, trim(v_member));
    end if;
  end loop;

  if v_entry.id is null then
    v_code := case
      when p_public_code ~ '^SX-[A-Z0-9]{8}$' then p_public_code
      else 'SX-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))
    end;

    insert into public.entries (
      public_code,
      competition_id,
      team_id,
      title,
      problem,
      solution,
      prototype_url,
      deck_id,
      state,
      version,
      updated_at
    ) values (
      v_code,
      p_competition_id,
      v_team.id,
      trim(coalesce(p_title, '')),
      trim(coalesce(p_problem, '')),
      trim(coalesce(p_solution, '')),
      v_url,
      p_deck_id,
      'Draft',
      1,
      v_now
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
  select
    v_entry.id,
    v_entry.public_code,
    v_entry.state,
    v_entry.version,
    v_entry.deck_id,
    v_superseded_deck_id,
    v_entry.updated_at;
end;
$$;

-- Atomic, idempotent final submission using server time, competition window, completeness, consent,
-- and transactional receipt notification job creation.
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
  v_old_deck_id uuid;
  v_superseded_deck_id uuid := null;
  v_clean_members text[] := coalesce(p_members, array[]::text[]);
  v_category text := case when p_category = 'College' then 'College' else 'School' end;
  v_url text := trim(coalesce(p_prototype_url, ''));
  v_code text;
  v_event_key text;
  v_member text;
begin
  if v_actor_id is null then
    raise exception 'UNAUTHORIZED: Authentication required.' using errcode = '42501';
  end if;

  select * into v_profile
  from public.profiles
  where id = v_actor_id;

  if not found then
    raise exception 'UNAUTHORIZED: Profile not found.' using errcode = '42501';
  end if;

  select * into v_comp
  from public.competitions
  where id = p_competition_id
  for update;

  if not found then
    raise exception 'NOT_FOUND: Competition not found.' using errcode = 'P0002';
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
        select
          v_entry.id,
          v_entry.public_code,
          v_entry.state,
          v_entry.version,
          v_entry.submitted_at,
          v_entry.deck_id,
          null::uuid,
          ('submission_receipt:' || v_entry.id::text),
          v_profile.email,
          true;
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
    select 1
    from public.decks d
    where d.id = p_deck_id
      and d.owner_id = v_actor_id
      and d.verification_status = 'verified'
  ) then
    raise exception 'VALIDATION_ERROR: Attach a verified presentation deck before submitting.' using errcode = '22023';
  end if;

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
      p_competition_id,
      v_actor_id,
      trim(p_team_name),
      v_category,
      trim(p_institution),
      trim(p_city),
      v_now
    )
    returning * into v_team;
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

  delete from public.team_members where team_id = v_team.id;
  foreach v_member in array v_clean_members loop
    if trim(v_member) <> '' then
      insert into public.team_members (competition_id, team_id, member_name)
      values (p_competition_id, v_team.id, trim(v_member));
    end if;
  end loop;

  if v_entry.id is null then
    v_code := case
      when p_public_code ~ '^SX-[A-Z0-9]{8}$' then p_public_code
      else 'SX-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))
    end;

    insert into public.entries (
      public_code,
      competition_id,
      team_id,
      title,
      problem,
      solution,
      prototype_url,
      deck_id,
      state,
      version,
      submitted_at,
      terms_version,
      terms_accepted,
      consent_at,
      guardian_consent_confirmed,
      submission_idempotency_key,
      updated_at
    ) values (
      v_code,
      p_competition_id,
      v_team.id,
      trim(p_title),
      trim(p_problem),
      trim(p_solution),
      v_url,
      p_deck_id,
      'Submitted',
      1,
      v_now,
      trim(p_terms_version),
      true,
      v_now,
      coalesce(p_guardian_consent, false),
      nullif(trim(coalesce(p_idempotency_key, '')), ''),
      v_now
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
        guardian_consent_confirmed = coalesce(p_guardian_consent, false),
        submission_idempotency_key = nullif(trim(coalesce(p_idempotency_key, '')), ''),
        updated_at = v_now
    where id = v_entry.id
    returning * into v_entry;

    if v_old_deck_id is not null and v_entry.deck_id is distinct from v_old_deck_id then
      v_superseded_deck_id := v_old_deck_id;
    end if;
  end if;

  v_event_key := 'submission_receipt:' || v_entry.id::text;
  insert into public.notification_jobs (
    event_key,
    recipient_email,
    template,
    payload,
    status
  ) values (
    v_event_key,
    v_profile.email,
    'submission_receipt',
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
  select
    v_entry.id,
    v_entry.public_code,
    v_entry.state,
    v_entry.version,
    v_entry.submitted_at,
    v_entry.deck_id,
    v_superseded_deck_id,
    v_event_key,
    v_profile.email,
    false;
end;
$$;

-- Student attendance confirmation in a single transaction
create or replace function public.confirm_entry_attendance(p_competition_id text)
returns table (
  public_code text,
  state text,
  attendance_confirmed_at timestamptz
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor_id uuid := auth.uid();
  v_now timestamptz := now();
  v_entry public.entries;
begin
  if v_actor_id is null then
    raise exception 'UNAUTHORIZED: Authentication required.' using errcode = '42501';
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

  if v_entry.state <> 'Shortlisted' then
    raise exception 'CONFLICT: Attendance can only be confirmed for shortlisted entries.' using errcode = '40001';
  end if;

  update public.entries
  set state = 'Attendance confirmed',
      updated_at = v_now
  where id = v_entry.id
  returning * into v_entry;

  update public.decisions
  set attendance_status = 'confirmed',
      attendance_confirmed_at = v_now
  where entry_id = v_entry.id;

  return query
  select v_entry.public_code, v_entry.state, v_now;
end;
$$;

-- Narrow cleanup helper: deletes a deck row only if unreferenced by any entry
create or replace function public.cleanup_unreferenced_deck(p_deck_id uuid)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_path text;
begin
  perform 1 from public.decks where id = p_deck_id for update;
  if exists (select 1 from public.entries where deck_id = p_deck_id) then
    return null;
  end if;

  delete from public.decks
  where id = p_deck_id
  returning object_path into v_path;

  return v_path;
end;
$$;

revoke execute on function public.save_entry_draft(text,integer,text,text,text,text,text,text,text[],text,text,text,text,uuid) from public, anon;
grant execute on function public.save_entry_draft(text,integer,text,text,text,text,text,text,text[],text,text,text,text,uuid) to authenticated;

revoke execute on function public.submit_entry(text,integer,text,text,text,text,text,text,text,text[],text,text,text,text,uuid,boolean,text,boolean) from public, anon;
grant execute on function public.submit_entry(text,integer,text,text,text,text,text,text,text,text[],text,text,text,text,uuid,boolean,text,boolean) to authenticated;

revoke execute on function public.confirm_entry_attendance(text) from public, anon;
grant execute on function public.confirm_entry_attendance(text) to authenticated;

revoke execute on function public.cleanup_unreferenced_deck(uuid) from public, anon, authenticated;
grant execute on function public.cleanup_unreferenced_deck(uuid) to service_role;
