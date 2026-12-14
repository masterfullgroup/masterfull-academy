-- Independent exams use direct student assignments. Existing course exams keep their course_id.
alter table public.virtual_exams alter column course_id drop not null;

create or replace function public.create_independent_virtual_exam(
  p_title text,p_description text,p_pdf_path text,p_question_count integer,p_option_count integer,p_duration_minutes integer,
  p_opens_at timestamptz,p_closes_at timestamptz,p_attempts_allowed integer,p_points_correct numeric,p_points_incorrect numeric,
  p_points_blank numeric,p_grade_scale numeric,p_grade_decimals integer,p_publish_results boolean,p_show_answer_key boolean,
  p_allow_download_before boolean,p_allow_download_during boolean,p_allow_download_after boolean,p_require_fullscreen boolean,
  p_end_on_tab_change boolean,p_end_on_focus_loss boolean,p_end_on_fullscreen_exit boolean,p_assigned_student_ids uuid[],p_answer_key smallint[]
)
returns uuid language plpgsql security definer set search_path=public
as $$
declare new_exam_id uuid;
begin
  if auth.uid() is null or not public.is_teacher() then raise exception 'Solo un profesor puede crear exámenes.' using errcode='42501'; end if;
  if coalesce(array_length(p_answer_key,1),0)<>p_question_count or p_question_count not between 1 and 500 or p_option_count not between 2 and 8
    or exists(select 1 from unnest(p_answer_key) answer where answer<0 or answer>=p_option_count) then raise exception 'La clave debe tener una respuesta válida por pregunta.' using errcode='22023'; end if;
  if coalesce(array_length(p_assigned_student_ids,1),0)=0 then raise exception 'Asigna el examen al menos a un estudiante.' using errcode='22023'; end if;
  if exists(select 1 from unnest(p_assigned_student_ids) target(student_id) where not exists(select 1 from public.profiles p where p.id=target.student_id and p.role='student')) then raise exception 'Solo se pueden asignar estudiantes activos de la plataforma.' using errcode='22023'; end if;
  insert into public.virtual_exams(course_id,teacher_id,title,description,pdf_path,question_count,option_count,duration_minutes,opens_at,closes_at,attempts_allowed,points_correct,points_incorrect,points_blank,grade_scale,grade_decimals,publish_results,show_answer_key,allow_download_before,allow_download_during,allow_download_after,require_fullscreen,end_on_tab_change,end_on_focus_loss,end_on_fullscreen_exit)
  values(null,auth.uid(),trim(p_title),coalesce(p_description,''),p_pdf_path,p_question_count,p_option_count,p_duration_minutes,p_opens_at,p_closes_at,p_attempts_allowed,p_points_correct,p_points_incorrect,p_points_blank,p_grade_scale,p_grade_decimals,p_publish_results,p_show_answer_key,p_allow_download_before,p_allow_download_during,p_allow_download_after,p_require_fullscreen,p_end_on_tab_change,p_end_on_focus_loss,p_end_on_fullscreen_exit) returning id into new_exam_id;
  insert into public.virtual_exam_answer_keys(exam_id,answers,verified_by,verified_at) values(new_exam_id,p_answer_key,auth.uid(),now());
  insert into public.virtual_exam_assignments(exam_id,student_id,assigned_by) select new_exam_id,assigned.student_id,auth.uid() from unnest(p_assigned_student_ids) as assigned(student_id);
  return new_exam_id;
end;
$$;

create or replace function public.update_independent_virtual_exam(target_exam_id uuid,exam_changes jsonb,assigned_students uuid[],answer_key smallint[])
returns void language plpgsql security definer set search_path=public
as $$
declare e public.virtual_exams%rowtype; next_questions integer; next_options integer;
begin
  select * into e from public.virtual_exams where id=target_exam_id for update;
  if e.id is null or e.teacher_id<>auth.uid() or not public.is_teacher() or e.course_id is not null then raise exception 'Examen independiente no autorizado.' using errcode='42501'; end if;
  if exists(select 1 from public.virtual_exam_attempts where exam_id=e.id) then raise exception 'No se puede editar un examen que ya tiene intentos.' using errcode='55000'; end if;
  next_questions:=coalesce((exam_changes->>'question_count')::integer,e.question_count);next_options:=coalesce((exam_changes->>'option_count')::integer,e.option_count);
  if coalesce(array_length(answer_key,1),0)<>next_questions or exists(select 1 from unnest(answer_key) answer where answer<0 or answer>=next_options) then raise exception 'La clave debe tener una respuesta válida por pregunta.' using errcode='22023'; end if;
  if coalesce(array_length(assigned_students,1),0)=0 or exists(select 1 from unnest(assigned_students) target(student_id) where not exists(select 1 from public.profiles p where p.id=target.student_id and p.role='student')) then raise exception 'Asigna uno o más estudiantes autorizados.' using errcode='22023'; end if;
  update public.virtual_exams set title=coalesce(nullif(trim(exam_changes->>'title'),''),title),description=coalesce(exam_changes->>'description',description),question_count=next_questions,option_count=next_options,
    duration_minutes=coalesce((exam_changes->>'duration_minutes')::integer,duration_minutes),opens_at=case when exam_changes?'opens_at' then nullif(exam_changes->>'opens_at','')::timestamptz else opens_at end,
    closes_at=case when exam_changes?'closes_at' then nullif(exam_changes->>'closes_at','')::timestamptz else closes_at end,attempts_allowed=coalesce((exam_changes->>'attempts_allowed')::integer,attempts_allowed),
    points_correct=coalesce((exam_changes->>'points_correct')::numeric,points_correct),points_incorrect=coalesce((exam_changes->>'points_incorrect')::numeric,points_incorrect),points_blank=coalesce((exam_changes->>'points_blank')::numeric,points_blank),grade_scale=coalesce((exam_changes->>'grade_scale')::numeric,grade_scale),grade_decimals=coalesce((exam_changes->>'grade_decimals')::integer,grade_decimals),
    publish_results=coalesce((exam_changes->>'publish_results')::boolean,publish_results),show_answer_key=coalesce((exam_changes->>'show_answer_key')::boolean,show_answer_key),allow_download_before=coalesce((exam_changes->>'allow_download_before')::boolean,allow_download_before),allow_download_during=coalesce((exam_changes->>'allow_download_during')::boolean,allow_download_during),allow_download_after=coalesce((exam_changes->>'allow_download_after')::boolean,allow_download_after),require_fullscreen=coalesce((exam_changes->>'require_fullscreen')::boolean,require_fullscreen),end_on_tab_change=coalesce((exam_changes->>'end_on_tab_change')::boolean,end_on_tab_change),end_on_focus_loss=coalesce((exam_changes->>'end_on_focus_loss')::boolean,end_on_focus_loss),end_on_fullscreen_exit=coalesce((exam_changes->>'end_on_fullscreen_exit')::boolean,end_on_fullscreen_exit),published=false,published_at=null,archived=false,updated_at=now() where id=e.id;
  update public.virtual_exam_answer_keys set answers=answer_key,verified_by=auth.uid(),verified_at=now(),updated_at=now() where exam_id=e.id;
  delete from public.virtual_exam_assignments where exam_id=e.id;
  insert into public.virtual_exam_assignments(exam_id,student_id,assigned_by) select e.id,assigned.student_id,auth.uid() from unnest(assigned_students) as assigned(student_id);
end;
$$;

create or replace function public.delete_virtual_exam(target_exam_id uuid)
returns void language plpgsql security definer set search_path=public,storage
as $$
declare e public.virtual_exams%rowtype;
begin
  select * into e from public.virtual_exams where id=target_exam_id for update;
  if e.id is null or e.teacher_id<>auth.uid() or not public.is_teacher() then raise exception 'Examen no autorizado.' using errcode='42501'; end if;
  if exists(select 1 from public.virtual_exam_attempts where exam_id=e.id) then raise exception 'No se puede eliminar un examen con intentos; archívalo para conservar su historial.' using errcode='55000'; end if;
  delete from public.storage.objects where bucket_id='virtual-exam-pdfs' and name=e.pdf_path;
  delete from public.virtual_exams where id=e.id;
end;
$$;

revoke all on function public.create_independent_virtual_exam(text,text,text,integer,integer,integer,timestamptz,timestamptz,integer,numeric,numeric,numeric,numeric,integer,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean,uuid[],smallint[]) from public,anon;
revoke all on function public.update_independent_virtual_exam(uuid,jsonb,uuid[],smallint[]) from public,anon;
revoke all on function public.delete_virtual_exam(uuid) from public,anon;
grant execute on function public.create_independent_virtual_exam(text,text,text,integer,integer,integer,timestamptz,timestamptz,integer,numeric,numeric,numeric,numeric,integer,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean,uuid[],smallint[]) to authenticated;
grant execute on function public.update_independent_virtual_exam(uuid,jsonb,uuid[],smallint[]) to authenticated;
grant execute on function public.delete_virtual_exam(uuid) to authenticated;

-- Only independent exams appear in the standalone student exam page.
create or replace view public.student_virtual_exam_catalog as
select e.id,e.course_id,e.title,e.description,e.pdf_path,e.question_count,e.option_count,e.duration_minutes,
       e.opens_at,e.closes_at,e.attempts_allowed,
       e.attempts_allowed + (select count(*) from public.virtual_exam_attempt_authorizations x where x.exam_id=e.id and x.student_id=auth.uid()) as allowed_attempts,
       e.grade_scale,e.publish_results,e.show_answer_key,e.allow_download_before,e.allow_download_during,e.allow_download_after,
       e.require_fullscreen,e.end_on_tab_change,e.end_on_focus_loss,e.end_on_fullscreen_exit,e.published
from public.virtual_exams e
where e.published and not e.archived and e.course_id is null and public.is_virtual_exam_assigned(e.id);

create or replace function public.set_independent_virtual_exam_assignments(target_exam_id uuid,assigned_students uuid[])
returns void language plpgsql security definer set search_path=public
as $$
declare e public.virtual_exams%rowtype;
begin
  select * into e from public.virtual_exams where id=target_exam_id for update;
  if e.id is null or e.teacher_id<>auth.uid() or not public.is_teacher() or e.course_id is not null then raise exception 'Examen independiente no autorizado.' using errcode='42501'; end if;
  if exists(select 1 from public.virtual_exam_attempts where exam_id=e.id and status='active') then raise exception 'Administra los participantes cuando no haya intentos activos.' using errcode='55000'; end if;
  if coalesce(array_length(assigned_students,1),0)=0 or exists(select 1 from unnest(assigned_students) target(student_id) where not exists(select 1 from public.profiles p where p.id=target.student_id and p.role='student')) then raise exception 'Selecciona uno o más estudiantes autorizados.' using errcode='22023'; end if;
  if exists(select 1 from public.virtual_exam_assignments a where a.exam_id=e.id and not (a.student_id=any(assigned_students)) and exists(select 1 from public.virtual_exam_attempts t where t.exam_id=e.id and t.student_id=a.student_id)) then raise exception 'No se puede retirar a un estudiante con intentos registrados.' using errcode='55000'; end if;
  delete from public.virtual_exam_assignments a where a.exam_id=e.id and not (a.student_id=any(assigned_students));
  insert into public.virtual_exam_assignments(exam_id,student_id,assigned_by) select e.id,assigned.student_id,auth.uid() from unnest(assigned_students) as assigned(student_id) on conflict(exam_id,student_id) do nothing;
end;
$$;
revoke all on function public.set_independent_virtual_exam_assignments(uuid,uuid[]) from public,anon;
grant execute on function public.set_independent_virtual_exam_assignments(uuid,uuid[]) to authenticated;


alter table public.virtual_exams add column if not exists published_at timestamptz;
create or replace function public.publish_virtual_exam(target_exam_id uuid)
returns void language plpgsql security definer set search_path=public,storage
as $$
declare e public.virtual_exams%rowtype;
begin
  select * into e from public.virtual_exams where id=target_exam_id for update;
  if e.id is null or e.teacher_id<>auth.uid() or not public.is_teacher() then raise exception 'Examen no autorizado.' using errcode='42501'; end if;
  if not exists(select 1 from public.virtual_exam_answer_keys k where k.exam_id=e.id and k.verified_at is not null and cardinality(k.answers)=e.question_count)
    or not exists(select 1 from storage.objects o where o.bucket_id='virtual-exam-pdfs' and o.name=e.pdf_path) then raise exception 'Verifica la clave y carga el PDF antes de publicar.' using errcode='23514'; end if;
  update public.virtual_exams set published=true,published_at=coalesce(published_at,now()),updated_at=now() where id=e.id;
end;
$$;
