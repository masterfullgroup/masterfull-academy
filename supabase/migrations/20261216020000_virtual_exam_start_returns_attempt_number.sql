-- Return the database-assigned chronological attempt number to the student flow.
create or replace function public.start_virtual_exam(target_exam_id uuid, target_session_token uuid)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare e public.virtual_exams%rowtype; a public.virtual_exam_attempts%rowtype; next_number integer;
begin
  if auth.uid() is null or not exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'student') then raise exception 'Solo el alumno asignado puede iniciar.' using errcode = '42501'; end if;
  select * into e from public.virtual_exams where id = target_exam_id and published and not archived for share;
  if e.id is null or not exists (select 1 from public.virtual_exam_assignments x where x.exam_id = e.id and x.student_id = auth.uid()) then raise exception 'No tienes este examen asignado.' using errcode = '42501'; end if;
  if e.opens_at is not null and now() < e.opens_at then raise exception 'El examen aún no está disponible.' using errcode = '22023'; end if;
  if e.closes_at is not null and now() >= e.closes_at then raise exception 'El plazo del examen ha terminado.' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtext(target_exam_id::text || ':' || auth.uid()::text));
  select * into a from public.virtual_exam_attempts where exam_id = e.id and student_id = auth.uid() and status = 'active' for update;
  if a.id is not null then
    if a.session_token <> target_session_token then
      insert into public.virtual_exam_security_events(exam_id, attempt_id, student_id, event_type) values (e.id, a.id, auth.uid(), 'concurrent_session');
      return jsonb_build_object('error', 'concurrent_session');
    end if;
    if now() >= a.expires_at then
      perform public.finish_virtual_exam(a.id, 'timed_out', 'Tiempo agotado');
      raise exception 'El tiempo del intento terminó.' using errcode = '22023';
    end if;
    return jsonb_build_object('attempt_id', a.id, 'attempt_number', a.attempt_number, 'started_at', a.started_at, 'expires_at', a.expires_at, 'server_now', now(), 'status', a.status, 'resumed', true, 'question_count', e.question_count, 'option_count', e.option_count, 'pdf_path', e.pdf_path, 'title', e.title, 'course_id', e.course_id, 'allow_download_during', e.allow_download_during, 'require_fullscreen', e.require_fullscreen, 'end_on_tab_change', e.end_on_tab_change, 'end_on_focus_loss', e.end_on_focus_loss, 'end_on_fullscreen_exit', e.end_on_fullscreen_exit);
  end if;
  select count(*) + 1 into next_number from public.virtual_exam_attempts where exam_id = e.id and student_id = auth.uid();
  if next_number > e.attempts_allowed + (select count(*) from public.virtual_exam_attempt_authorizations x where x.exam_id=e.id and x.student_id=auth.uid()) then raise exception 'Se agotaron los intentos permitidos.' using errcode = '22023'; end if;
  insert into public.virtual_exam_attempts(exam_id, student_id, attempt_number, session_token, expires_at)
  values (e.id, auth.uid(), next_number, target_session_token, least(now() + make_interval(mins => e.duration_minutes), coalesce(e.closes_at, 'infinity'::timestamptz))) returning * into a;
  return jsonb_build_object('attempt_id', a.id, 'attempt_number', a.attempt_number, 'started_at', a.started_at, 'expires_at', a.expires_at, 'server_now', now(), 'status', a.status, 'resumed', false, 'question_count', e.question_count, 'option_count', e.option_count, 'pdf_path', e.pdf_path, 'title', e.title, 'course_id', e.course_id, 'allow_download_during', e.allow_download_during, 'require_fullscreen', e.require_fullscreen, 'end_on_tab_change', e.end_on_tab_change, 'end_on_focus_loss', e.end_on_focus_loss, 'end_on_fullscreen_exit', e.end_on_fullscreen_exit);
end;
$$;
