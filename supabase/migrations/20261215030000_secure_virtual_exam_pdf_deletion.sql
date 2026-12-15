-- Delete exam rows transactionally, then clean an unshared PDF through the
-- Supabase Storage API. Historical attempts and audit records are preserved.

create table if not exists public.virtual_exam_pdf_cleanup_jobs (
  id uuid primary key default gen_random_uuid(),
  pdf_path text not null,
  requested_by uuid not null,
  status text not null default 'pending'
    check (status in ('pending', 'completed', 'retained_shared')),
  retry_count integer not null default 0 check (retry_count >= 0),
  last_error_code text,
  last_error_message text,
  last_error_details text,
  last_error_hint text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists virtual_exam_pdf_cleanup_pending_idx
  on public.virtual_exam_pdf_cleanup_jobs(requested_by, created_at)
  where status = 'pending';

alter table public.virtual_exam_pdf_cleanup_jobs enable row level security;
revoke all on public.virtual_exam_pdf_cleanup_jobs from public, anon, authenticated;

create or replace function public.can_manage_virtual_exam_pdf_cleanup(target_pdf_path text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select auth.uid() is not null and exists (
    select 1
    from public.virtual_exam_pdf_cleanup_jobs j
    where j.pdf_path = target_pdf_path
      and j.status = 'pending'
      and (
        j.requested_by = auth.uid()
        or exists (
          select 1 from public.profiles p
          where p.id = auth.uid() and p.role = 'admin'
        )
      )
      and not exists (
        select 1 from public.virtual_exams e where e.pdf_path = j.pdf_path
      )
  );
$$;

revoke all on function public.can_manage_virtual_exam_pdf_cleanup(text) from public, anon;
grant execute on function public.can_manage_virtual_exam_pdf_cleanup(text) to authenticated;

create or replace function public.prevent_reuse_of_pending_exam_pdf()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if (tg_op = 'INSERT' or new.pdf_path is distinct from old.pdf_path)
    and nullif(trim(new.pdf_path), '') is not null then
    perform pg_advisory_xact_lock(hashtextextended(new.pdf_path, 0));
    if exists (
      select 1 from public.virtual_exam_pdf_cleanup_jobs j
      where j.pdf_path = new.pdf_path and j.status = 'pending'
    ) then
      raise exception 'Este PDF tiene una limpieza pendiente. Usa una ruta nueva para el examen.' using errcode = '55000';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists prevent_reuse_of_pending_exam_pdf on public.virtual_exams;
create trigger prevent_reuse_of_pending_exam_pdf
before insert or update of pdf_path on public.virtual_exams
for each row execute function public.prevent_reuse_of_pending_exam_pdf();

drop policy if exists virtual_exam_pdf_cleanup_select on storage.objects;
create policy virtual_exam_pdf_cleanup_select on storage.objects
for select to authenticated
using (
  bucket_id = 'virtual-exam-pdfs'
  and public.can_manage_virtual_exam_pdf_cleanup(name)
);

drop policy if exists virtual_exam_pdf_cleanup_delete on storage.objects;
create policy virtual_exam_pdf_cleanup_delete on storage.objects
for delete to authenticated
using (
  bucket_id = 'virtual-exam-pdfs'
  and public.can_manage_virtual_exam_pdf_cleanup(name)
);

-- The RPC only removes the exam row when no academic/audit history is attached.
-- It never deletes from storage.objects. Unshared PDFs become private cleanup
-- jobs; a shared PDF remains available to the other exam(s).
drop function if exists public.delete_virtual_exam(uuid);
create function public.delete_virtual_exam(target_exam_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  e public.virtual_exams%rowtype;
  caller_role text;
  attempt_count integer;
  event_count integer;
  authorization_count integer;
  assignment_count integer;
  answer_key_count integer;
  pdf_is_shared boolean := false;
  cleanup_job_id uuid;
  deleted_exam_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Sesión no válida. Inicia sesión y vuelve a intentarlo.' using errcode = '28000';
  end if;

  select p.role into caller_role
  from public.profiles p
  where p.id = auth.uid();

  if caller_role = 'admin' then
    null;
  elsif caller_role is distinct from 'teacher' or not public.is_teacher() then
    raise exception 'Solo un profesor autorizado o administrador puede eliminar exámenes.' using errcode = '42501';
  end if;

  select * into e
  from public.virtual_exams
  where id = target_exam_id
  for update;

  if e.id is null then
    raise exception 'Examen no encontrado. Actualiza la lista e inténtalo otra vez.' using errcode = 'P0002';
  end if;

  if caller_role <> 'admin' and e.teacher_id is distinct from auth.uid() then
    raise exception 'No eres el propietario de este examen.' using errcode = '42501';
  end if;

  if e.course_id is not null then
    raise exception 'Solo se pueden eliminar exámenes independientes desde esta sección.' using errcode = '42501';
  end if;

  select count(*) into attempt_count
  from public.virtual_exam_attempts a where a.exam_id = e.id;
  select count(*) into event_count
  from public.virtual_exam_security_events s where s.exam_id = e.id;
  select count(*) into authorization_count
  from public.virtual_exam_attempt_authorizations a where a.exam_id = e.id;

  if attempt_count > 0 or event_count > 0 or authorization_count > 0 then
    raise exception 'El examen conserva historial protegido (% intentos, % incidencias y % autorizaciones). Archívalo para conservar esos registros.',
      attempt_count, event_count, authorization_count
      using errcode = '55000',
        detail = jsonb_build_object(
          'exam_id', e.id,
          'protected_attempts', attempt_count,
          'protected_security_events', event_count,
          'protected_retry_authorizations', authorization_count
        )::text;
  end if;

  select count(*) into assignment_count
  from public.virtual_exam_assignments a where a.exam_id = e.id;
  select count(*) into answer_key_count
  from public.virtual_exam_answer_keys k where k.exam_id = e.id;

  if nullif(trim(e.pdf_path), '') is not null then
    -- Serialize deletion decisions for exams sharing the same Storage object.
    perform pg_advisory_xact_lock(hashtextextended(e.pdf_path, 0));
    select exists (
      select 1 from public.virtual_exams other_exam
      where other_exam.pdf_path = e.pdf_path and other_exam.id <> e.id
    ) into pdf_is_shared;

    if not pdf_is_shared then
      insert into public.virtual_exam_pdf_cleanup_jobs(pdf_path, requested_by)
      values (e.pdf_path, auth.uid())
      returning id into cleanup_job_id;
    end if;
  end if;

  delete from public.virtual_exams
  where id = e.id
  returning id into deleted_exam_id;

  if deleted_exam_id is null then
    raise exception 'Supabase no confirmó la eliminación del registro del examen.' using errcode = '40001';
  end if;

  return jsonb_build_object(
    'deleted', true,
    'exam_id', deleted_exam_id,
    'exam_rows_affected', 1,
    'assignments_removed', assignment_count,
    'answer_keys_removed', answer_key_count,
    'protected_attempts', attempt_count,
    'pdf_shared', pdf_is_shared,
    'pdf_cleanup_job_id', cleanup_job_id,
    'pdf_path', case when cleanup_job_id is not null then e.pdf_path else null end
  );
end;
$$;

revoke all on function public.delete_virtual_exam(uuid) from public, anon;
grant execute on function public.delete_virtual_exam(uuid) to authenticated;

create or replace function public.list_virtual_exam_pdf_cleanup_jobs()
returns table(job_id uuid, pdf_path text, retry_count integer)
language plpgsql
security definer
set search_path = public
as $$
declare
  caller_role text;
begin
  if auth.uid() is null then
    raise exception 'Sesión no válida.' using errcode = '28000';
  end if;
  select p.role into caller_role from public.profiles p where p.id = auth.uid();
  if caller_role <> 'admin' and (caller_role is distinct from 'teacher' or not public.is_teacher()) then
    raise exception 'Solo un profesor autorizado o administrador puede consultar la limpieza pendiente.' using errcode = '42501';
  end if;
  return query
  select j.id, j.pdf_path, j.retry_count
  from public.virtual_exam_pdf_cleanup_jobs j
  where j.status = 'pending'
    and (caller_role = 'admin' or j.requested_by = auth.uid())
  order by j.created_at;
end;
$$;

create or replace function public.finish_virtual_exam_pdf_cleanup(target_job_id uuid, storage_removed boolean)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  j public.virtual_exam_pdf_cleanup_jobs%rowtype;
  caller_role text;
  next_status text;
begin
  if auth.uid() is null then
    raise exception 'Sesión no válida.' using errcode = '28000';
  end if;
  select p.role into caller_role from public.profiles p where p.id = auth.uid();
  select * into j from public.virtual_exam_pdf_cleanup_jobs where id = target_job_id for update;
  if j.id is null then raise exception 'La tarea de limpieza no existe.' using errcode = 'P0002'; end if;
  if caller_role is distinct from 'admin' and j.requested_by is distinct from auth.uid() then
    raise exception 'No estás autorizado para completar esta limpieza.' using errcode = '42501';
  end if;
  if j.status <> 'pending' then
    return jsonb_build_object('status', j.status, 'job_id', j.id);
  end if;
  if exists (select 1 from public.virtual_exams e where e.pdf_path = j.pdf_path) then
    next_status := 'retained_shared';
  elsif coalesce(storage_removed, false) then
    next_status := 'completed';
  else
    return jsonb_build_object('status', 'pending', 'job_id', j.id);
  end if;
  update public.virtual_exam_pdf_cleanup_jobs
  set status = next_status, updated_at = now()
  where id = j.id;
  return jsonb_build_object('status', next_status, 'job_id', j.id);
end;
$$;

create or replace function public.record_virtual_exam_pdf_cleanup_failure(
  target_job_id uuid, error_code text, error_message text, error_details text, error_hint text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  j public.virtual_exam_pdf_cleanup_jobs%rowtype;
  caller_role text;
begin
  if auth.uid() is null then raise exception 'Sesión no válida.' using errcode = '28000'; end if;
  select p.role into caller_role from public.profiles p where p.id = auth.uid();
  select * into j from public.virtual_exam_pdf_cleanup_jobs where id = target_job_id for update;
  if j.id is null then raise exception 'La tarea de limpieza no existe.' using errcode = 'P0002'; end if;
  if caller_role is distinct from 'admin' and j.requested_by is distinct from auth.uid() then
    raise exception 'No estás autorizado para registrar esta limpieza.' using errcode = '42501';
  end if;
  update public.virtual_exam_pdf_cleanup_jobs
  set retry_count = retry_count + 1,
      last_error_code = left(error_code, 80),
      last_error_message = left(error_message, 1000),
      last_error_details = left(error_details, 2000),
      last_error_hint = left(error_hint, 1000),
      updated_at = now()
  where id = j.id and status = 'pending';
end;
$$;

revoke all on function public.list_virtual_exam_pdf_cleanup_jobs() from public, anon;
revoke all on function public.finish_virtual_exam_pdf_cleanup(uuid, boolean) from public, anon;
revoke all on function public.record_virtual_exam_pdf_cleanup_failure(uuid, text, text, text, text) from public, anon;
grant execute on function public.list_virtual_exam_pdf_cleanup_jobs() to authenticated;
grant execute on function public.finish_virtual_exam_pdf_cleanup(uuid, boolean) to authenticated;
grant execute on function public.record_virtual_exam_pdf_cleanup_failure(uuid, text, text, text, text) to authenticated;
