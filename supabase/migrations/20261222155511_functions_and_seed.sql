-- Syntaxia Step 6: Auth signup trigger, transactional helpers, and default competition seed

insert into public.competitions (id, title)
values ('syntaxia-2027', 'Syntaxia 2027')
on conflict (id) do nothing;

-- Automatically provision a student profile on auth user creation.
-- Never accepts a role from user-controlled metadata.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, role)
  values (
    new.id,
    lower(coalesce(new.email, '')),
    'student'
  )
  on conflict (id) do update
    set email = excluded.email,
        updated_at = now();
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Transactional finalist publication helper enforcing the 100-team cap
create or replace function public.publish_entry_decision(
  p_entry_id uuid,
  p_decision text,
  p_actor_id uuid
)
returns public.entries
language plpgsql
security definer
set search_path = public
as $$
declare
  v_entry public.entries;
  v_cap integer;
  v_finalists integer;
begin
  if p_decision not in ('Shortlisted', 'Not selected') then
    raise exception 'Invalid decision: %', p_decision using errcode = '22023';
  end if;

  select * into v_entry
  from public.entries
  where id = p_entry_id
  for update;

  if not found then
    raise exception 'Entry not found' using errcode = 'P0002';
  end if;

  if v_entry.state = 'Draft' then
    raise exception 'Cannot publish a decision for a draft entry' using errcode = '22023';
  end if;

  -- Lock the competition row so concurrent shortlist publications serialize cleanly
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
  set state = p_decision,
      updated_at = now()
  where id = p_entry_id
  returning * into v_entry;

  insert into public.decisions (entry_id, decision, actor_id, published_at, attendance_status)
  values (
    p_entry_id,
    p_decision,
    p_actor_id,
    now(),
    case when p_decision = 'Shortlisted' then 'pending' else null end
  )
  on conflict (entry_id) do update
    set decision = excluded.decision,
        actor_id = excluded.actor_id,
        published_at = now(),
        attendance_status = case
          when excluded.decision = 'Shortlisted' then coalesce(public.decisions.attendance_status, 'pending')
          else null
        end;

  insert into public.audit_logs (actor_id, action, target_type, target_id, metadata)
  values (
    p_actor_id,
    'publish_decision',
    'entry',
    p_entry_id::text,
    jsonb_build_object('decision', p_decision)
  );

  return v_entry;
end;
$$;

revoke execute on function public.handle_new_user() from public, anon, authenticated;
alter function public.handle_new_user() set schema syntaxia_private;
revoke execute on function public.publish_entry_decision(uuid,text,uuid) from public, anon, authenticated;
grant execute on function public.publish_entry_decision(uuid,text,uuid) to service_role;

