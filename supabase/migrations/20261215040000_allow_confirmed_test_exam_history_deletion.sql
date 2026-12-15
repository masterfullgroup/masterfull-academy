-- A normal delete preserves exam history. Removing history is available only
-- through the explicit test-record confirmation path and leaves an audit row.
create table if not exists public.virtual_exam_test_deletion_audit (
  id uuid primary key default gen_random_uuid(),
  exam_id uuid not null,
  exam_title text not null,
  owner_id uuid,
  deleted_by uuid not null,
  declared_test_record boolean not null check (declared_test_record),
  attempts_removed integer not null default 0,
  responses_removed integer not null default 0,
  security_events_removed integer not null default 0,
  retry_authorizations_removed integer not null default 0,
  deleted_at timestamptz not null default now()
);

alter table public.virtual_exam_test_deletion_audit enable row level security;
revoke all on public.virtual_exam_test_deletion_audit from public, anon, authenticated;

drop function if exists public.delete_virtual_exam(uuid);
create function public.delete_virtual_exam(target_exam_id uuid, confirm_test_history boolean)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  e public.virtual_exams%rowtype;
  caller_role text;
  attempt_count integer := 0;
  active_attempt_count integer := 0;
  response_count integer := 0;
  event_count integer := 0;
  authorization_count integer := 0;
  assignment_count integer := 0;
  answer_key_count integer := 0;
  pdf_is_shared boolean := false;
  cleanup_job_id uuid;
  deleted_exam_id uuid;
begin
  confirm_test_history := coalesce(confirm_test_history,false);

  if auth.uid() is null then
    raise exception 'Sesión no válida. Inicia sesión y vuelve a intentarlo.' using errcode = '28000';
  end if;

  select p.role into caller_role from public.profiles p where p.id = auth.uid();
  if caller_role = 'admin' then
    null;
  elsif caller_role is distinct from 'teacher' or not public.is_teacher() then
    raise exception 'Solo un profesor autorizado o administrador puede eliminar exámenes.' using errcode = '42501';
  end if;

  select * into e from public.virtual_exams where id = target_exam_id for update;
  if e.id is null then
    raise exception 'Examen no encontrado. Actualiza la lista e inténtalo otra vez.' using errcode = 'P0002';
  end if;
  if caller_role <> 'admin' and e.teacher_id is distinct from auth.uid() then
    raise exception 'No eres el propietario de este examen.' using errcode = '42501';
  end if;
  if e.course_id is not null then
    raise exception 'Solo se pueden eliminar exámenes independientes desde esta sección.' using errcode = '42501';
  end if;

  select count(*) into attempt_count from public.virtual_exam_attempts a where a.exam_id = e.id;
  select count(*) into active_attempt_count from public.virtual_exam_attempts a where a.exam_id = e.id and a.status = 'active';
  select count(*) into response_count
  from public.virtual_exam_responses r join public.virtual_exam_attempts a on a.id = r.attempt_id
  where a.exam_id = e.id;
  select count(*) into event_count from public.virtual_exam_security_events s where s.exam_id = e.id;
  select count(*) into authorization_count from public.virtual_exam_attempt_authorizations a where a.exam_id = e.id;

  if active_attempt_count > 0 then
    raise exception 'No se puede eliminar el examen mientras haya intentos activos (%).', active_attempt_count
      using errcode = '55000', detail = jsonb_build_object('exam_id',e.id,'active_attempts',active_attempt_count)::text;
  end if;

  if (attempt_count > 0 or event_count > 0 or authorization_count > 0) and not coalesce(confirm_test_history,false) then
    raise exception 'El examen conserva historial protegido (% intentos, % respuestas, % incidencias y % autorizaciones). Confirma solo si es un registro de prueba. Archívalo para conservar esos registros. ',
      attempt_count, response_count, event_count, authorization_count
      using errcode = '55000',
        detail = jsonb_build_object(
          'exam_id',e.id,
          'protected_attempts',attempt_count,
          'protected_responses',response_count,
          'protected_security_events',event_count,
          'protected_retry_authorizations',authorization_count
        )::text;
  end if;

  select count(*) into assignment_count from public.virtual_exam_assignments a where a.exam_id = e.id;
  select count(*) into answer_key_count from public.virtual_exam_answer_keys k where k.exam_id = e.id;

  if nullif(trim(e.pdf_path),'') is not null then
    perform pg_advisory_xact_lock(hashtextextended(e.pdf_path,0));
    select exists (
      select 1 from public.virtual_exams other_exam
      where other_exam.pdf_path = e.pdf_path and other_exam.id <> e.id
    ) into pdf_is_shared;
    if not pdf_is_shared then
      insert into public.virtual_exam_pdf_cleanup_jobs(pdf_path,requested_by)
      values(e.pdf_path,auth.uid()) returning id into cleanup_job_id;
    end if;
  end if;

  if confirm_test_history and (attempt_count > 0 or event_count > 0 or authorization_count > 0) then
    insert into public.virtual_exam_test_deletion_audit(
      exam_id,exam_title,owner_id,deleted_by,declared_test_record,
      attempts_removed,responses_removed,security_events_removed,retry_authorizations_removed
    ) values(
      e.id,e.title,e.teacher_id,auth.uid(),true,
      attempt_count,response_count,event_count,authorization_count
    );

    -- The security-events FK is RESTRICT; remove it before its attempt rows.
    delete from public.virtual_exam_security_events where exam_id = e.id;
    delete from public.virtual_exam_attempts where exam_id = e.id;
  end if;

  delete from public.virtual_exams where id = e.id returning id into deleted_exam_id;
  if deleted_exam_id is null then
    raise exception 'Supabase no confirmó la eliminación del registro del examen.' using errcode = '40001';
  end if;

  return jsonb_build_object(
    'deleted',true,
    'exam_id',deleted_exam_id,
    'exam_rows_affected',1,
    'assignments_removed',assignment_count,
    'answer_keys_removed',answer_key_count,
    'protected_attempts',attempt_count,
    'responses_removed',case when confirm_test_history then response_count else 0 end,
    'security_events_removed',case when confirm_test_history then event_count else 0 end,
    'retry_authorizations_removed',case when confirm_test_history then authorization_count else 0 end,
    'test_history_deleted',confirm_test_history and (attempt_count > 0 or event_count > 0 or authorization_count > 0),
    'pdf_shared',pdf_is_shared,
    'pdf_cleanup_job_id',cleanup_job_id,
    'pdf_path',case when cleanup_job_id is not null then e.pdf_path else null end
  );
end;
$$;

revoke all on function public.delete_virtual_exam(uuid,boolean) from public,anon;
grant execute on function public.delete_virtual_exam(uuid,boolean) to authenticated;
