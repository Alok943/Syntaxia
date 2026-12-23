create schema if not exists syntaxia_private;
revoke all on schema syntaxia_private from public, anon;
grant usage on schema syntaxia_private to authenticated;


-- Syntaxia Step 6: Role helpers, Row-Level Security policies, and Private Storage policies

create or replace function syntaxia_private.current_user_role()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select role from public.profiles where id = auth.uid();
$$;

create or replace function syntaxia_private.is_organiser()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(syntaxia_private.current_user_role() = 'organiser', false);
$$;

create or replace function syntaxia_private.is_juror()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(syntaxia_private.current_user_role() = 'juror', false);
$$;

create or replace function syntaxia_private.is_assigned_juror(target_entry_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.assignments
    where entry_id = target_entry_id
      and juror_id = auth.uid()
  );
$$;

create or replace function syntaxia_private.is_team_lead(target_team_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.teams
    where id = target_team_id
      and lead_id = auth.uid()
  );
$$;

-- Prevent non-privileged callers from changing profiles.role via direct SQL/PostgREST updates
create or replace function syntaxia_private.guard_profile_role_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.role is distinct from old.role then
    if coalesce(auth.role(), '') <> 'service_role' and session_user not in ('postgres', 'supabase_admin') then
      raise exception 'Role changes are only permitted through trusted server processes.'
        using errcode = '42501';
    end if;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists profiles_guard_role on public.profiles;
create trigger profiles_guard_role
  before update on public.profiles
  for each row execute function syntaxia_private.guard_profile_role_change();

-- Enable RLS on every table
alter table public.competitions enable row level security;
alter table public.profiles enable row level security;
alter table public.teams enable row level security;
alter table public.team_members enable row level security;
alter table public.decks enable row level security;
alter table public.entries enable row level security;
alter table public.assignments enable row level security;
alter table public.reviews enable row level security;
alter table public.decisions enable row level security;
alter table public.enquiries enable row level security;
alter table public.audit_logs enable row level security;
alter table public.notification_jobs enable row level security;

-- COMPETITIONS
create policy competitions_public_read on public.competitions
  for select to anon, authenticated
  using (true);

create policy competitions_organiser_write on public.competitions
  for all to authenticated
  using (syntaxia_private.is_organiser())
  with check (syntaxia_private.is_organiser());

-- PROFILES
create policy profiles_self_or_organiser_read on public.profiles
  for select to authenticated
  using (id = auth.uid() or syntaxia_private.is_organiser());

create policy profiles_self_update on public.profiles
  for update to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

-- TEAMS
create policy teams_read_scoped on public.teams
  for select to authenticated
  using (
    lead_id = auth.uid()
    or syntaxia_private.is_organiser()
    or exists (
      select 1
      from public.entries e
      join public.assignments a on a.entry_id = e.id
      where e.team_id = teams.id
        and e.state <> 'Draft'
        and a.juror_id = auth.uid()
    )
  );

create policy teams_lead_insert on public.teams
  for insert to authenticated
  with check (lead_id = auth.uid());

create policy teams_lead_update_while_draft on public.teams
  for update to authenticated
  using (
    lead_id = auth.uid()
    and not exists (
      select 1 from public.entries e
      where e.team_id = teams.id and e.state <> 'Draft'
    )
  )
  with check (lead_id = auth.uid());

-- TEAM MEMBERS
create policy team_members_read_scoped on public.team_members
  for select to authenticated
  using (
    syntaxia_private.is_team_lead(team_id)
    or syntaxia_private.is_organiser()
    or exists (
      select 1
      from public.entries e
      join public.assignments a on a.entry_id = e.id
      where e.team_id = team_members.team_id
        and e.state <> 'Draft'
        and a.juror_id = auth.uid()
    )
  );

create policy team_members_lead_write_draft on public.team_members
  for all to authenticated
  using (
    syntaxia_private.is_team_lead(team_id)
    and not exists (
      select 1 from public.entries e
      where e.team_id = team_members.team_id and e.state <> 'Draft'
    )
  )
  with check (syntaxia_private.is_team_lead(team_id));

-- DECKS
create policy decks_read_scoped on public.decks
  for select to authenticated
  using (
    owner_id = auth.uid()
    or syntaxia_private.is_organiser()
    or exists (
      select 1
      from public.entries e
      join public.assignments a on a.entry_id = e.id
      where e.deck_id = decks.id
        and e.state <> 'Draft'
        and a.juror_id = auth.uid()
    )
  );

create policy decks_owner_insert on public.decks
  for insert to authenticated
  with check (owner_id = auth.uid());

-- ENTRIES
create policy entries_read_scoped on public.entries
  for select to authenticated
  using (
    syntaxia_private.is_team_lead(team_id)
    or syntaxia_private.is_organiser()
    or (state <> 'Draft' and syntaxia_private.is_assigned_juror(id))
  );

create policy entries_lead_insert_draft on public.entries
  for insert to authenticated
  with check (
    syntaxia_private.is_team_lead(team_id)
    and state = 'Draft'
  );

create policy entries_lead_update_draft on public.entries
  for update to authenticated
  using (
    syntaxia_private.is_team_lead(team_id)
    and state = 'Draft'
  )
  with check (
    syntaxia_private.is_team_lead(team_id)
    and state in ('Draft', 'Submitted')
  );

create policy entries_organiser_update on public.entries
  for update to authenticated
  using (syntaxia_private.is_organiser())
  with check (syntaxia_private.is_organiser());

-- ASSIGNMENTS
create policy assignments_read_scoped on public.assignments
  for select to authenticated
  using (juror_id = auth.uid() or syntaxia_private.is_organiser());

create policy assignments_organiser_write on public.assignments
  for all to authenticated
  using (syntaxia_private.is_organiser())
  with check (syntaxia_private.is_organiser());

-- REVIEWS (strictly excluded from student reads)
create policy reviews_read_staff_only on public.reviews
  for select to authenticated
  using (
    syntaxia_private.is_organiser()
    or (juror_id = auth.uid() and syntaxia_private.is_assigned_juror(entry_id))
  );

create policy reviews_insert_staff_only on public.reviews
  for insert to authenticated
  with check (
    syntaxia_private.is_organiser()
    or (juror_id = auth.uid() and syntaxia_private.is_assigned_juror(entry_id))
  );

create policy reviews_update_staff_only on public.reviews
  for update to authenticated
  using (
    syntaxia_private.is_organiser()
    or (juror_id = auth.uid() and syntaxia_private.is_assigned_juror(entry_id))
  )
  with check (
    syntaxia_private.is_organiser()
    or (juror_id = auth.uid() and syntaxia_private.is_assigned_juror(entry_id))
  );

-- DECISIONS
create policy decisions_read_scoped on public.decisions
  for select to authenticated
  using (
    syntaxia_private.is_organiser()
    or syntaxia_private.is_assigned_juror(entry_id)
    or exists (
      select 1
      from public.entries e
      join public.teams t on t.id = e.team_id
      where e.id = decisions.entry_id
        and t.lead_id = auth.uid()
    )
  );

create policy decisions_organiser_write on public.decisions
  for all to authenticated
  using (syntaxia_private.is_organiser())
  with check (syntaxia_private.is_organiser());

-- ENQUIRIES
create policy enquiries_public_insert on public.enquiries
  for insert to anon, authenticated
  with check (status = 'new');

create policy enquiries_organiser_read_update on public.enquiries
  for select to authenticated
  using (syntaxia_private.is_organiser());

create policy enquiries_organiser_update on public.enquiries
  for update to authenticated
  using (syntaxia_private.is_organiser())
  with check (syntaxia_private.is_organiser());

-- AUDIT LOGS & NOTIFICATION JOBS
create policy audit_logs_organiser_read on public.audit_logs
  for select to authenticated
  using (syntaxia_private.is_organiser());

create policy notification_jobs_organiser_read on public.notification_jobs
  for select to authenticated
  using (syntaxia_private.is_organiser());

-- PRIVATE STORAGE BUCKET FOR DECKS
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'decks',
  'decks',
  false,
  20971520,
  array[
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation'
  ]
)
on conflict (id) do update
  set public = false,
      file_size_limit = 20971520;

create policy storage_decks_owner_upload on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'decks'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

create policy storage_decks_read_scoped on storage.objects
  for select to authenticated
  using (
    bucket_id = 'decks'
    and (
      (storage.foldername(name))[1] = auth.uid()::text
      or syntaxia_private.is_organiser()
      or exists (
        select 1
        from public.decks d
        join public.entries e on e.deck_id = d.id
        join public.assignments a on a.entry_id = e.id
        where d.object_path = storage.objects.name
          and e.state <> 'Draft'
          and a.juror_id = auth.uid()
      )
    )
  );

create policy storage_decks_owner_delete on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'decks'
    and (
      (storage.foldername(name))[1] = auth.uid()::text
      or syntaxia_private.is_organiser()
    )
  );

revoke execute on all functions in schema syntaxia_private from public, anon, authenticated;
grant execute on function syntaxia_private.is_organiser(), syntaxia_private.is_juror(), syntaxia_private.is_assigned_juror(uuid), syntaxia_private.is_team_lead(uuid) to authenticated;
grant select on public.competitions to anon;
grant insert on public.enquiries to anon, authenticated;
grant select on public.competitions, public.profiles, public.teams, public.team_members, public.decks, public.entries, public.assignments, public.reviews, public.decisions, public.enquiries, public.audit_logs, public.notification_jobs to authenticated;
grant update (name,institution,city,education_level,guardian_consent_at,updated_at) on public.profiles to authenticated;
grant insert, update on public.teams, public.entries, public.reviews to authenticated;
grant insert, delete on public.team_members to authenticated;
grant insert on public.decks to authenticated;
grant update on public.competitions, public.enquiries to authenticated;
grant insert, update, delete on public.assignments to authenticated;

