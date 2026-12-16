-- Allow teachers to update independent exams after completed attempts.
-- Keep active attempts protected so their live configuration cannot change.
do $$
declare
  definition text;
  old_guard text := 'if exists(select 1 from public.virtual_exam_attempts where exam_id=e.id) then raise exception ''No se puede editar un examen que ya tiene intentos.'' using errcode=''55000''; end if;';
  new_guard text := 'if exists(select 1 from public.virtual_exam_attempts where exam_id=e.id and status=''active'') then raise exception ''No se puede editar un examen mientras hay un intento activo.'' using errcode=''55000''; end if;';
begin
  definition := pg_get_functiondef('public.save_independent_virtual_exam_draft(uuid,jsonb,text,uuid[],smallint[],boolean)'::regprocedure);
  if position(old_guard in definition) = 0 then
    raise exception 'No se encontró el bloqueo esperado en save_independent_virtual_exam_draft; revisa la versión de la función.';
  end if;
  execute replace(definition, old_guard, new_guard);
end;
$$;

