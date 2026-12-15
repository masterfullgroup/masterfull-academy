-- Allow authenticated administrators to manage exam records created by other
-- teachers. Teachers remain restricted to exams they own.
create or replace function public.delete_virtual_exam(target_exam_id uuid)
returns void
language plpgsql
security definer
set search_path = public, storage
as $$
declare
  e public.virtual_exams%rowtype;
  caller_role text;
begin
  if auth.uid() is null then
    raise exception 'Sesión no válida. Inicia sesión y vuelve a intentarlo.' using errcode = '28000';
  end if;

  select p.role into caller_role
  from public.profiles p
  where p.id = auth.uid();

  select * into e
  from public.virtual_exams
  where id = target_exam_id
  for update;

  if e.id is null then
    raise exception 'Examen no encontrado. Actualiza la lista e inténtalo otra vez.' using errcode = '42501';
  end if;

  if e.course_id is not null then
    raise exception 'Solo se pueden eliminar exámenes independientes desde esta sección.' using errcode = '42501';
  end if;

  if caller_role = 'admin' then
    null; -- Admin role authorizes cross-teacher management.
  elsif not public.is_teacher() then
    raise exception 'Tu perfil no tiene el rol de profesor en Supabase.' using errcode = '42501';
  elsif e.teacher_id is distinct from auth.uid() then
    raise exception 'No eres el propietario de este examen.' using errcode = '42501';
  end if;

  delete from public.virtual_exam_security_events where exam_id = e.id;
  delete from public.virtual_exam_attempts where exam_id = e.id;
  delete from storage.objects
  where bucket_id = 'virtual-exam-pdfs'
    and name = e.pdf_path;
  delete from public.virtual_exams where id = e.id;
end;
$$;

revoke all on function public.delete_virtual_exam(uuid) from public, anon;
grant execute on function public.delete_virtual_exam(uuid) to authenticated;
