-- Give the assigned student a server-authoritative, read-only eligibility check
-- before the informational page enables the real attempt-start action.
create or replace view public.student_virtual_exam_catalog as
select e.id,e.course_id,e.title,e.description,e.pdf_path,e.question_count,e.option_count,e.duration_minutes,
       e.opens_at,e.closes_at,e.attempts_allowed,
       e.attempts_allowed + (select count(*) from public.virtual_exam_attempt_authorizations x where x.exam_id=e.id and x.student_id=auth.uid()) as allowed_attempts,
       e.grade_scale,e.publish_results,e.show_answer_key,e.allow_download_before,e.allow_download_during,e.allow_download_after,
       e.require_fullscreen,e.end_on_tab_change,e.end_on_focus_loss,e.end_on_fullscreen_exit,e.published,
       e.points_correct,e.points_incorrect,e.points_blank,e.grade_decimals
from public.virtual_exams e
where e.published and not e.archived and e.course_id is null and public.is_virtual_exam_assigned(e.id);

create or replace function public.check_virtual_exam_start(target_exam_id uuid,target_session_token uuid default null)
returns jsonb language plpgsql security definer set search_path=public
as $$
declare
  e public.virtual_exams%rowtype;
  a public.virtual_exam_attempts%rowtype;
  used_count integer;
  allowed_count integer;
begin
  if auth.uid() is null or not exists(select 1 from public.profiles p where p.id=auth.uid() and p.role='student') then
    return jsonb_build_object('allowed',false,'reason','student_required','message','Inicia sesión con una cuenta de estudiante.');
  end if;

  select * into e from public.virtual_exams x
  where x.id=target_exam_id and x.published and not x.archived and x.course_id is null;
  if e.id is null or not public.is_virtual_exam_assigned(target_exam_id) then
    return jsonb_build_object('allowed',false,'reason','not_assigned','message','No tienes acceso a este examen.');
  end if;

  select * into a from public.virtual_exam_attempts x
  where x.exam_id=e.id and x.student_id=auth.uid() and x.status='active'
  order by x.started_at desc limit 1;
  if a.id is not null and now()>=a.expires_at then
    perform public.finish_virtual_exam(a.id,'timed_out','Tiempo agotado');
    a.id:=null;
  end if;

  if a.id is not null then
    select count(*)::integer into used_count from public.virtual_exam_attempts x where x.exam_id=e.id and x.student_id=auth.uid();
    select (e.attempts_allowed+count(*)::integer) into allowed_count
    from public.virtual_exam_attempt_authorizations x where x.exam_id=e.id and x.student_id=auth.uid();
    if target_session_token is null then
      return jsonb_build_object('allowed',false,'reason','session_required','message','Este intento activo debe continuar desde la misma sesión segura en que fue iniciado.','active_attempt',true,'attempt_number',a.attempt_number,'attempts_used',used_count,'attempts_allowed',allowed_count,'attempts_remaining',greatest(0,allowed_count-used_count));
    end if;
    if a.session_token<>target_session_token then
      return jsonb_build_object('allowed',false,'reason','concurrent_session','message','Este examen ya tiene un intento activo en otra sesión.','active_attempt',true,'attempt_number',a.attempt_number,'attempts_used',used_count,'attempts_allowed',allowed_count,'attempts_remaining',greatest(0,allowed_count-used_count));
    end if;
    return jsonb_build_object('allowed',true,'active_attempt',true,'attempt_number',a.attempt_number,'attempts_used',used_count,'attempts_allowed',allowed_count,'attempts_remaining',greatest(0,allowed_count-used_count));
  end if;

  if e.opens_at is not null and now()<e.opens_at then
    return jsonb_build_object('allowed',false,'reason','scheduled','message','El examen todavía no está disponible.','available_at',e.opens_at);
  end if;
  if e.closes_at is not null and now()>=e.closes_at then
    return jsonb_build_object('allowed',false,'reason','closed','message','El plazo para iniciar este examen ya terminó.','closed_at',e.closes_at);
  end if;

  select count(*)::integer into used_count from public.virtual_exam_attempts x where x.exam_id=e.id and x.student_id=auth.uid();
  select (e.attempts_allowed+count(*)::integer) into allowed_count
  from public.virtual_exam_attempt_authorizations x where x.exam_id=e.id and x.student_id=auth.uid();

  if used_count>=allowed_count then
    return jsonb_build_object('allowed',false,'reason','attempts_exhausted','message','Ya utilizaste todos los intentos autorizados.','active_attempt',false,'attempts_used',used_count,'attempts_allowed',allowed_count,'attempts_remaining',0);
  end if;

  return jsonb_build_object('allowed',true,'active_attempt',false,'attempts_used',used_count,'attempts_allowed',allowed_count,'attempts_remaining',allowed_count-used_count);
end;
$$;

revoke all on function public.check_virtual_exam_start(uuid,uuid) from public,anon;
grant execute on function public.check_virtual_exam_start(uuid,uuid) to authenticated;
