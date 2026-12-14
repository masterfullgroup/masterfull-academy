-- Preserve course exam behavior while reporting the exact missing requirement
-- when publishing an independent exam.
create or replace function public.publish_virtual_exam(target_exam_id uuid)
returns void
language plpgsql
security definer
set search_path=public,storage
as $$
declare
  e public.virtual_exams%rowtype;
begin
  select * into e from public.virtual_exams where id=target_exam_id for update;
  if e.id is null or e.teacher_id<>auth.uid() or not public.is_teacher() then
    raise exception 'No tienes autorización para publicar este examen.' using errcode='42501';
  end if;
  if not exists(
    select 1 from public.virtual_exam_answer_keys k
    where k.exam_id=e.id and k.verified_at is not null
      and cardinality(k.answers)=e.question_count
      and array_position(k.answers,null) is null
  ) then
    raise exception 'La clave de respuestas está incompleta o no quedó verificada. Vuelve al paso Claves y guárdala.' using errcode='23514';
  end if;
  if not exists(
    select 1 from storage.objects o
    where o.bucket_id='virtual-exam-pdfs' and o.name=e.pdf_path
  ) then
    raise exception 'El PDF no está guardado en el almacenamiento del examen. Vuelve al paso Documentos y carga el archivo.' using errcode='23514';
  end if;
  if e.course_id is null and not exists(
    select 1 from public.virtual_exam_assignments a where a.exam_id=e.id
  ) then
    raise exception 'El examen no tiene estudiantes asignados. Vuelve al paso Participantes.' using errcode='23514';
  end if;
  update public.virtual_exams
  set published=true,published_at=coalesce(published_at,now()),updated_at=now()
  where id=e.id;
end;
$$;

revoke all on function public.publish_virtual_exam(uuid) from public,anon;
grant execute on function public.publish_virtual_exam(uuid) to authenticated;
