-- Independent exam drafts can be saved before the PDF, key or participants are ready.
-- Existing course exams and attempts are preserved.
create or replace function public.save_independent_virtual_exam_draft(
  target_exam_id uuid,
  exam_changes jsonb,
  pdf_path text,
  assigned_students uuid[],
  answer_key smallint[],
  verify_for_publish boolean default false
)
returns uuid
language plpgsql security definer set search_path=public
as $$
declare
  v_exam_id uuid;
  e public.virtual_exams%rowtype;
  q_count integer;
  options_count integer;
  open_at timestamptz;
  close_at timestamptz;
begin
  if auth.uid() is null or not public.is_teacher() then
    raise exception 'Solo un profesor puede guardar exámenes.' using errcode='42501';
  end if;
  if nullif(trim(exam_changes->>'title'),'') is null then
    raise exception 'Escribe el nombre del examen.' using errcode='22023';
  end if;
  q_count := (exam_changes->>'question_count')::integer;
  options_count := (exam_changes->>'option_count')::integer;
  if q_count not between 1 and 500 or options_count not between 2 and 8
    or (exam_changes->>'duration_minutes')::integer not between 1 and 600
    or (exam_changes->>'attempts_allowed')::integer not between 1 and 20 then
    raise exception 'Revisa la cantidad de preguntas, alternativas, duración e intentos.' using errcode='22023';
  end if;
  open_at := nullif(exam_changes->>'opens_at','')::timestamptz;
  close_at := nullif(exam_changes->>'closes_at','')::timestamptz;
  if open_at is not null and close_at is not null and close_at <= open_at then
    raise exception 'La fecha de cierre debe ser posterior a la apertura.' using errcode='22023';
  end if;
  if coalesce(array_length(assigned_students,1),0)>0 and exists(
    select 1 from unnest(assigned_students) x(student_id)
    where not exists(select 1 from public.profiles p where p.id=x.student_id and p.role='student')
  ) then raise exception 'Solo se pueden asignar estudiantes autorizados.' using errcode='22023'; end if;
  if verify_for_publish and (
    coalesce(array_length(answer_key,1),0)<>q_count
    or exists(select 1 from unnest(answer_key) as x(answer) where x.answer is null or x.answer<0 or x.answer>=options_count)
    or coalesce(array_length(assigned_students,1),0)=0
    or nullif(trim(pdf_path),'') is null
  ) then raise exception 'Para publicar, agrega el PDF, una clave completa y al menos un estudiante.' using errcode='22023'; end if;
  if coalesce(array_length(answer_key,1),0)>0 and (
    array_length(answer_key,1)<>q_count or exists(select 1 from unnest(answer_key) as x(answer) where x.answer<0 or x.answer>=options_count)
  ) then raise exception 'La clave parcial debe corresponder a las preguntas y usar alternativas válidas.' using errcode='22023'; end if;

  if target_exam_id is null then
    insert into public.virtual_exams(
      course_id,teacher_id,title,description,pdf_path,question_count,option_count,duration_minutes,opens_at,closes_at,
      attempts_allowed,points_correct,points_incorrect,points_blank,grade_scale,grade_decimals,publish_results,show_answer_key,
      allow_download_before,allow_download_during,allow_download_after,require_fullscreen,end_on_tab_change,end_on_focus_loss,end_on_fullscreen_exit,
      published,published_at,archived
    ) values (
      null,auth.uid(),trim(exam_changes->>'title'),coalesce(exam_changes->>'description',''),coalesce(nullif(trim(pdf_path),''),auth.uid()::text||'/'||gen_random_uuid()::text||'.pdf'),
      q_count,options_count,(exam_changes->>'duration_minutes')::integer,open_at,close_at,(exam_changes->>'attempts_allowed')::integer,
      coalesce((exam_changes->>'points_correct')::numeric,1),coalesce((exam_changes->>'points_incorrect')::numeric,0),coalesce((exam_changes->>'points_blank')::numeric,0),
      coalesce((exam_changes->>'grade_scale')::numeric,20),coalesce((exam_changes->>'grade_decimals')::integer,1),coalesce((exam_changes->>'publish_results')::boolean,false),coalesce((exam_changes->>'show_answer_key')::boolean,false),
      coalesce((exam_changes->>'allow_download_before')::boolean,false),coalesce((exam_changes->>'allow_download_during')::boolean,false),coalesce((exam_changes->>'allow_download_after')::boolean,true),
      coalesce((exam_changes->>'require_fullscreen')::boolean,false),coalesce((exam_changes->>'end_on_tab_change')::boolean,true),coalesce((exam_changes->>'end_on_focus_loss')::boolean,false),coalesce((exam_changes->>'end_on_fullscreen_exit')::boolean,false),false,null,false
    ) returning id into v_exam_id;
  else
    select * into e from public.virtual_exams where id=target_exam_id for update;
    if e.id is null or e.teacher_id<>auth.uid() or e.course_id is not null then raise exception 'Examen independiente no autorizado.' using errcode='42501'; end if;
    if exists(select 1 from public.virtual_exam_attempts where exam_id=e.id) then raise exception 'No se puede editar un examen que ya tiene intentos.' using errcode='55000'; end if;
    v_exam_id:=e.id;
    update public.virtual_exams set title=trim(exam_changes->>'title'),description=coalesce(exam_changes->>'description',''),
      pdf_path=coalesce(nullif(trim(pdf_path),''),e.pdf_path),question_count=q_count,option_count=options_count,
      duration_minutes=(exam_changes->>'duration_minutes')::integer,opens_at=open_at,closes_at=close_at,attempts_allowed=(exam_changes->>'attempts_allowed')::integer,
      points_correct=coalesce((exam_changes->>'points_correct')::numeric,1),points_incorrect=coalesce((exam_changes->>'points_incorrect')::numeric,0),points_blank=coalesce((exam_changes->>'points_blank')::numeric,0),
      grade_scale=coalesce((exam_changes->>'grade_scale')::numeric,20),grade_decimals=coalesce((exam_changes->>'grade_decimals')::integer,1),
      publish_results=coalesce((exam_changes->>'publish_results')::boolean,false),show_answer_key=coalesce((exam_changes->>'show_answer_key')::boolean,false),
      allow_download_before=coalesce((exam_changes->>'allow_download_before')::boolean,false),allow_download_during=coalesce((exam_changes->>'allow_download_during')::boolean,false),allow_download_after=coalesce((exam_changes->>'allow_download_after')::boolean,true),
      require_fullscreen=coalesce((exam_changes->>'require_fullscreen')::boolean,false),end_on_tab_change=coalesce((exam_changes->>'end_on_tab_change')::boolean,true),end_on_focus_loss=coalesce((exam_changes->>'end_on_focus_loss')::boolean,false),end_on_fullscreen_exit=coalesce((exam_changes->>'end_on_fullscreen_exit')::boolean,false),
      published=false,published_at=null,archived=false,updated_at=now() where id=v_exam_id;
  end if;

  insert into public.virtual_exam_answer_keys(exam_id,answers,verified_by,verified_at)
    values(v_exam_id,coalesce(answer_key,'{}'::smallint[]),case when verify_for_publish then auth.uid() else null end,case when verify_for_publish then now() else null end)
    on conflict(exam_id) do update set answers=excluded.answers,verified_by=excluded.verified_by,verified_at=excluded.verified_at,updated_at=now();
  delete from public.virtual_exam_assignments a where a.exam_id=v_exam_id
    and not (a.student_id=any(coalesce(assigned_students,'{}'::uuid[])));
  insert into public.virtual_exam_assignments(exam_id,student_id,assigned_by)
    select v_exam_id,x.student_id,auth.uid() from unnest(coalesce(assigned_students,'{}'::uuid[])) x(student_id)
    on conflict(exam_id,student_id) do nothing;
  return v_exam_id;
end;
$$;

revoke all on function public.save_independent_virtual_exam_draft(uuid,jsonb,text,uuid[],smallint[],boolean) from public,anon;
grant execute on function public.save_independent_virtual_exam_draft(uuid,jsonb,text,uuid[],smallint[],boolean) to authenticated;

create or replace function public.publish_virtual_exam(target_exam_id uuid)
returns void language plpgsql security definer set search_path=public,storage
as $$
declare e public.virtual_exams%rowtype;
begin
  select * into e from public.virtual_exams where id=target_exam_id for update;
  if e.id is null or e.teacher_id<>auth.uid() or not public.is_teacher() then raise exception 'Examen no autorizado.' using errcode='42501'; end if;
  if not exists(select 1 from public.virtual_exam_answer_keys k where k.exam_id=e.id and k.verified_at is not null and cardinality(k.answers)=e.question_count and array_position(k.answers,null) is null)
    or not exists(select 1 from storage.objects o where o.bucket_id='virtual-exam-pdfs' and o.name=e.pdf_path)
    or (e.course_id is null and not exists(select 1 from public.virtual_exam_assignments a where a.exam_id=e.id)) then
    raise exception 'Verifica la clave, carga el PDF y asigna estudiantes antes de publicar.' using errcode='23514';
  end if;
  update public.virtual_exams set published=true,published_at=coalesce(published_at,now()),updated_at=now() where id=e.id;
end;
$$;
revoke all on function public.publish_virtual_exam(uuid) from public,anon;
grant execute on function public.publish_virtual_exam(uuid) to authenticated;
