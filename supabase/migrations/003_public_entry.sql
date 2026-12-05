-- Upgrade an existing BTP Desk database to the public, no-operator-login workflow.
-- The browser submits through a narrow RPC; anonymous clients cannot read entries
-- or write directly to tables.

alter table public.entries alter column user_id drop not null;

drop function if exists public.submit_entry(uuid, uuid, uuid, text, text, text, int[], text, text, timestamptz);
drop function if exists public.submit_entry(uuid, uuid, uuid, text, text, text, int[], text, text, timestamptz, text, text);

drop policy if exists students_public_read on public.students;
create policy students_public_read on public.students
  for select to anon using (true);
grant select on public.students to anon;

drop policy if exists photographers_public_read on public.photographers;
create policy photographers_public_read on public.photographers
  for select to anon using (true);
grant select on public.photographers to anon;

revoke all on public.entries from anon;

create or replace function public.submit_entry(
  p_entry_id          uuid,
  p_student_id        uuid,
  p_photographer_id   uuid,
  p_device_id         text,
  p_branch            text,
  p_photo_ids         int[],
  p_photo_ids_raw     text,
  p_kind              text,
  p_created_at_client timestamptz
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_inserted integer;
begin
  if p_entry_id is null or p_student_id is null or p_photographer_id is null then
    raise exception 'entry, student, and photographer IDs are required';
  end if;
  if p_device_id is null or length(btrim(p_device_id)) not between 1 and 100 then
    raise exception 'invalid device ID';
  end if;
  if p_branch is null or length(p_branch) > 200 then
    raise exception 'invalid branch';
  end if;
  if p_photo_ids is null or cardinality(p_photo_ids) not between 1 and 5000
     or array_position(p_photo_ids, null) is not null or 0 > any(p_photo_ids) then
    raise exception 'invalid photo IDs';
  end if;
  if p_photo_ids_raw is null or length(btrim(p_photo_ids_raw)) = 0 or length(p_photo_ids_raw) > 10000 then
    raise exception 'invalid raw photo IDs';
  end if;
  if p_created_at_client is null then
    raise exception 'submission timestamp is required';
  end if;
  if p_kind not in ('entry', 'retake') then
    raise exception 'invalid entry kind';
  end if;

  perform pg_advisory_xact_lock(hashtext(p_student_id::text));

  insert into public.entries (
    entry_id, student_id, photographer_id, device_id, branch,
    photo_ids, photo_ids_raw, kind, created_at_client
  ) values (
    p_entry_id, p_student_id, p_photographer_id, btrim(p_device_id), p_branch,
    p_photo_ids, p_photo_ids_raw, p_kind, p_created_at_client
  ) on conflict (entry_id) do nothing;

  get diagnostics v_inserted = row_count;
  if v_inserted = 0 then
    if not exists (
      select 1 from public.entries
       where entry_id = p_entry_id
         and student_id = p_student_id
         and photographer_id = p_photographer_id
         and device_id = btrim(p_device_id)
         and branch = p_branch
         and photo_ids = p_photo_ids
         and photo_ids_raw = p_photo_ids_raw
         and kind = p_kind
         and created_at_client = p_created_at_client
    ) then
      raise exception 'entry ID already exists with different data';
    end if;
    return p_entry_id;
  end if;

  if p_kind = 'retake' then
    update public.entries
       set status = 'superseded', superseded_by = p_entry_id
     where student_id = p_student_id
       and status = 'active'
       and entry_id <> p_entry_id
       and created_at_client <= p_created_at_client;
  end if;

  return p_entry_id;
end;
$$;

revoke all on function public.submit_entry(uuid, uuid, uuid, text, text, int[], text, text, timestamptz)
  from public, anon, authenticated;
grant execute on function public.submit_entry(uuid, uuid, uuid, text, text, int[], text, text, timestamptz)
  to anon, authenticated;
