-- Permanent deletion of an independent exam is destructive by design.
-- The teacher must own the exam and confirm the loss in the UI. This RPC
-- removes dependent academic data atomically so FK restrictions cannot leave
-- partial records behind.
create or replace function public.delete_virtual_exam(target_exam_id uuid)
returns void
language plpgsql
security definer
set search_path = public, storage
as $$
declare
  e public.virtual_exams%rowtype;
begin
  select * into e
  from public.virtual_exams
  where id = target_exam_id
  for update;

  if e.id is null or e.teacher_id <> auth.uid() or not public.is_teacher() then
    raise exception 'Examen no autorizado.' using errcode = '42501';
  end if;

  if e.course_id is not null then
    raise exception 'Solo se pueden eliminar exámenes independientes desde esta sección.' using errcode = '42501';
  end if;

  -- security_events also reference the exam with ON DELETE RESTRICT.
  delete from public.virtual_exam_security_events where exam_id = e.id;

  -- Responses cascade from attempts. Assignments, answer keys, and retry
  -- authorizations cascade from the exam row below. This runs in one tx.
  delete from public.virtual_exam_attempts where exam_id = e.id;

  -- Keep storage cleanup in the same transaction as the database deletion.
  delete from storage.objects
  where bucket_id = 'virtual-exam-pdfs'
    and name = e.pdf_path;

  delete from public.virtual_exams where id = e.id;
end;
$$;

revoke all on function public.delete_virtual_exam(uuid) from public, anon;
grant execute on function public.delete_virtual_exam(uuid) to authenticated;
