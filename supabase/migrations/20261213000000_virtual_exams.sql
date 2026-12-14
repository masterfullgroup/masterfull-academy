create table if not exists public.virtual_exams (
  id uuid primary key default gen_random_uuid(),
  course_id text not null,
  teacher_id uuid not null references public.profiles(id) on delete restrict,
  title text not null check (length(trim(title)) between 1 and 180),
  description text not null default '',
  pdf_path text not null,
  question_count integer not null check (question_count between 1 and 500),
  option_count integer not null check (option_count between 2 and 8),
  duration_minutes integer not null check (duration_minutes between 1 and 600),
  opens_at timestamptz,
  closes_at timestamptz,
  attempts_allowed integer not null default 1 check (attempts_allowed between 1 and 20),
  points_correct numeric(8,3) not null default 1 check (points_correct between 0 and 100000),
  points_incorrect numeric(8,3) not null default 0 check (points_incorrect between -100000 and 100000),
  points_blank numeric(8,3) not null default 0 check (points_blank between -100000 and 100000),
  grade_scale numeric(8,3) not null default 20 check (grade_scale > 0 and grade_scale <= 100000),
  grade_decimals integer not null default 1 check (grade_decimals between 0 and 4),
  publish_results boolean not null default false,
  show_answer_key boolean not null default false,
  allow_download_before boolean not null default false,
  allow_download_during boolean not null default false,
  allow_download_after boolean not null default true,
  require_fullscreen boolean not null default false,
  end_on_tab_change boolean not null default true,
  end_on_focus_loss boolean not null default false,
  end_on_fullscreen_exit boolean not null default false,
  published boolean not null default false,
  archived boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (closes_at is null or opens_at is null or closes_at > opens_at),
  unique (id, course_id)
);

create table if not exists public.virtual_exam_assignments (
  exam_id uuid not null references public.virtual_exams(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete cascade,
  assigned_by uuid not null references public.profiles(id) on delete restrict default auth.uid(),
  created_at timestamptz not null default now(),
  primary key (exam_id, student_id)
);
create index if not exists virtual_exam_assignments_student_idx on public.virtual_exam_assignments(student_id, exam_id);

create table if not exists public.virtual_exam_answer_keys (
  exam_id uuid primary key references public.virtual_exams(id) on delete cascade,
  answers smallint[] not null,
  verified_by uuid references public.profiles(id) on delete set null,
  verified_at timestamptz,
  updated_at timestamptz not null default now()
);

create table if not exists public.virtual_exam_attempts (
  id uuid primary key default gen_random_uuid(),
  exam_id uuid not null references public.virtual_exams(id) on delete restrict,
  student_id uuid not null references public.profiles(id) on delete restrict,
  attempt_number integer not null check (attempt_number > 0),
  session_token uuid not null,
  status text not null default 'active' check (status in ('active','submitted','timed_out','terminated')),
  started_at timestamptz not null default now(),
  expires_at timestamptz not null,
  finished_at timestamptz,
  completion_reason text,
  correct_count integer,
  incorrect_count integer,
  blank_count integer,
  points_earned numeric(12,4),
  grade numeric(12,4),
  created_at timestamptz not null default now(),
  unique (exam_id, student_id, attempt_number)
);
create unique index if not exists virtual_exam_one_active_attempt_idx on public.virtual_exam_attempts(exam_id, student_id) where status = 'active';
create index if not exists virtual_exam_attempts_student_idx on public.virtual_exam_attempts(student_id, exam_id, started_at desc);

create table if not exists public.virtual_exam_responses (
  attempt_id uuid not null references public.virtual_exam_attempts(id) on delete cascade,
  question_number integer not null check (question_number between 1 and 500),
  selected_option smallint check (selected_option between 0 and 7),
  marked_for_review boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (attempt_id, question_number)
);

create table if not exists public.virtual_exam_security_events (
  id uuid primary key default gen_random_uuid(),
  exam_id uuid not null references public.virtual_exams(id) on delete restrict,
  attempt_id uuid not null references public.virtual_exam_attempts(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete restrict,
  event_type text not null check (event_type in ('tab_change','focus_loss','fullscreen_exit','page_exit','concurrent_session','heartbeat_timeout','manual_report')),
  remaining_seconds integer not null default 0 check (remaining_seconds >= 0),
  answered_count integer not null default 0 check (answered_count >= 0),
  created_at timestamptz not null default now()
);
create index if not exists virtual_exam_security_events_exam_idx on public.virtual_exam_security_events(exam_id, created_at desc);

create table if not exists public.virtual_exam_attempt_authorizations (
  id uuid primary key default gen_random_uuid(),
  exam_id uuid not null references public.virtual_exams(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete cascade,
  authorized_by uuid not null references public.profiles(id) on delete restrict,
  reason text not null check (length(trim(reason)) between 3 and 500),
  created_at timestamptz not null default now()
);
create index if not exists virtual_exam_retry_authorizations_idx on public.virtual_exam_attempt_authorizations(exam_id,student_id);

create or replace function public.is_virtual_exam_assigned(target_exam_id uuid)
returns boolean language sql stable security definer set search_path = public
as $$ select exists(select 1 from public.virtual_exam_assignments a where a.exam_id = target_exam_id and a.student_id = auth.uid()); $$;

create or replace function public.owns_virtual_exam(target_exam_id uuid)
returns boolean language sql stable security definer set search_path = public
as $$ select exists(select 1 from public.virtual_exams e where e.id = target_exam_id and e.teacher_id = auth.uid()); $$;

create or replace function public.can_manage_virtual_exam_course(target_course_id text, target_teacher_id uuid default auth.uid())
returns boolean language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.academy_courses c
    where c.course_id = target_course_id and c.updated_by = target_teacher_id
  ) or exists (
    select 1 from public.course_enrollments e
    where e.course_id = target_course_id and e.granted_by = target_teacher_id
  );
$$;

create or replace function public.create_virtual_exam(
  p_course_id text, p_title text, p_description text, p_pdf_path text,
  p_question_count integer, p_option_count integer, p_duration_minutes integer,
  p_opens_at timestamptz, p_closes_at timestamptz, p_attempts_allowed integer,
  p_points_correct numeric, p_points_incorrect numeric, p_points_blank numeric,
  p_grade_scale numeric, p_grade_decimals integer, p_publish_results boolean,
  p_show_answer_key boolean, p_allow_download_before boolean,
  p_allow_download_during boolean, p_allow_download_after boolean,
  p_require_fullscreen boolean, p_end_on_tab_change boolean,
  p_end_on_focus_loss boolean, p_end_on_fullscreen_exit boolean,
  p_assigned_student_ids uuid[], p_answer_key smallint[]
)
returns uuid language plpgsql security definer set search_path = public, storage
as $$
declare new_exam_id uuid;
begin
  if auth.uid() is null or not public.is_teacher() or not public.can_manage_virtual_exam_course(p_course_id, auth.uid()) then
    raise exception 'No tienes permiso para administrar este curso.' using errcode = '42501';
  end if;
  if coalesce(array_length(p_answer_key, 1), 0) <> p_question_count
     or exists (select 1 from unnest(p_answer_key) answer where answer < 0 or answer >= p_option_count) then
    raise exception 'La clave debe tener una respuesta válida por cada pregunta.' using errcode = '22023';
  end if;
  if coalesce(array_length(p_assigned_student_ids, 1), 0) = 0 then
    raise exception 'Asigna el examen al menos a un alumno autorizado.' using errcode = '22023';
  end if;
  if exists (
    select 1 from unnest(p_assigned_student_ids) target(student_id)
    where not exists (
      select 1 from public.course_enrollments e
      where e.course_id = p_course_id and e.student_id = target.student_id and e.status = 'active'
    )
  ) then raise exception 'Todos los alumnos asignados deben estar matriculados en el curso.' using errcode = '22023'; end if;

  insert into public.virtual_exams(
    course_id, teacher_id, title, description, pdf_path, question_count, option_count,
    duration_minutes, opens_at, closes_at, attempts_allowed, points_correct,
    points_incorrect, points_blank, grade_scale, grade_decimals, publish_results,
    show_answer_key, allow_download_before, allow_download_during, allow_download_after,
    require_fullscreen, end_on_tab_change, end_on_focus_loss, end_on_fullscreen_exit
  ) values (
    p_course_id, auth.uid(), trim(p_title), coalesce(p_description,''), p_pdf_path,
    p_question_count, p_option_count, p_duration_minutes, p_opens_at, p_closes_at,
    p_attempts_allowed, p_points_correct, p_points_incorrect, p_points_blank,
    p_grade_scale, p_grade_decimals, p_publish_results, p_show_answer_key,
    p_allow_download_before, p_allow_download_during, p_allow_download_after,
    p_require_fullscreen, p_end_on_tab_change, p_end_on_focus_loss, p_end_on_fullscreen_exit
  ) returning id into new_exam_id;
  insert into public.virtual_exam_answer_keys(exam_id, answers, verified_by, verified_at)
  values (new_exam_id, p_answer_key, auth.uid(), now());
  insert into public.virtual_exam_assignments(exam_id, student_id, assigned_by)
  select new_exam_id, student_id, auth.uid() from unnest(p_assigned_student_ids) student_id;
  return new_exam_id;
end;
$$;

create or replace function public.publish_virtual_exam(target_exam_id uuid)
returns void language plpgsql security definer set search_path = public, storage
as $$
declare e public.virtual_exams%rowtype;
begin
  select * into e from public.virtual_exams where id = target_exam_id for update;
  if e.id is null or e.teacher_id <> auth.uid() or not public.is_teacher() then raise exception 'Examen no autorizado.' using errcode = '42501'; end if;
  if not exists (select 1 from public.virtual_exam_answer_keys k where k.exam_id = e.id and k.verified_at is not null and cardinality(k.answers) = e.question_count)
     or not exists (select 1 from storage.objects o where o.bucket_id = 'virtual-exam-pdfs' and o.name = e.pdf_path) then
    raise exception 'Verifica la clave y carga el PDF antes de publicar.' using errcode = '23514';
  end if;
  update public.virtual_exams set published = true, updated_at = now() where id = e.id;
end;
$$;

create or replace function public.update_virtual_exam(target_exam_id uuid, exam_changes jsonb, assigned_students uuid[], answer_key smallint[])
returns void language plpgsql security definer set search_path = public
as $$
declare e public.virtual_exams%rowtype; next_questions integer; next_options integer;
begin
  select * into e from public.virtual_exams where id=target_exam_id for update;
  if e.id is null or e.teacher_id<>auth.uid() or not public.is_teacher() then raise exception 'Examen no autorizado.' using errcode='42501'; end if;
  if exists(select 1 from public.virtual_exam_attempts where exam_id=e.id) then raise exception 'No se puede editar un examen que ya tiene intentos.' using errcode='55000'; end if;
  next_questions:=coalesce((exam_changes->>'question_count')::integer,e.question_count);
  next_options:=coalesce((exam_changes->>'option_count')::integer,e.option_count);
  if coalesce(array_length(answer_key,1),0)<>next_questions or exists(select 1 from unnest(answer_key) answer where answer<0 or answer>=next_options) then raise exception 'La clave debe tener una respuesta válida por pregunta.' using errcode='22023'; end if;
  if coalesce(array_length(assigned_students,1),0)=0 then raise exception 'Asigna el examen al menos a un alumno.' using errcode='22023'; end if;
  if exists(select 1 from unnest(assigned_students) target(student_id) where not exists(select 1 from public.course_enrollments en where en.course_id=e.course_id and en.student_id=target.student_id and en.status='active')) then raise exception 'Todos los alumnos deben estar matriculados en el curso.' using errcode='22023'; end if;
  update public.virtual_exams set
    title=coalesce(nullif(trim(exam_changes->>'title'),''),title),
    description=coalesce(exam_changes->>'description',description),
    question_count=next_questions,option_count=next_options,
    duration_minutes=coalesce((exam_changes->>'duration_minutes')::integer,duration_minutes),
    opens_at=case when exam_changes ? 'opens_at' then nullif(exam_changes->>'opens_at','')::timestamptz else opens_at end,
    closes_at=case when exam_changes ? 'closes_at' then nullif(exam_changes->>'closes_at','')::timestamptz else closes_at end,
    attempts_allowed=coalesce((exam_changes->>'attempts_allowed')::integer,attempts_allowed),
    points_correct=coalesce((exam_changes->>'points_correct')::numeric,points_correct),
    points_incorrect=coalesce((exam_changes->>'points_incorrect')::numeric,points_incorrect),
    points_blank=coalesce((exam_changes->>'points_blank')::numeric,points_blank),
    grade_scale=coalesce((exam_changes->>'grade_scale')::numeric,grade_scale),
    grade_decimals=coalesce((exam_changes->>'grade_decimals')::integer,grade_decimals),
    publish_results=coalesce((exam_changes->>'publish_results')::boolean,publish_results),
    show_answer_key=coalesce((exam_changes->>'show_answer_key')::boolean,show_answer_key),
    allow_download_before=coalesce((exam_changes->>'allow_download_before')::boolean,allow_download_before),
    allow_download_during=coalesce((exam_changes->>'allow_download_during')::boolean,allow_download_during),
    allow_download_after=coalesce((exam_changes->>'allow_download_after')::boolean,allow_download_after),
    require_fullscreen=coalesce((exam_changes->>'require_fullscreen')::boolean,require_fullscreen),
    end_on_tab_change=coalesce((exam_changes->>'end_on_tab_change')::boolean,end_on_tab_change),
    end_on_focus_loss=coalesce((exam_changes->>'end_on_focus_loss')::boolean,end_on_focus_loss),
    end_on_fullscreen_exit=coalesce((exam_changes->>'end_on_fullscreen_exit')::boolean,end_on_fullscreen_exit),
    published=false,archived=false,updated_at=now()
  where id=e.id;
  update public.virtual_exam_answer_keys set answers=answer_key,verified_by=auth.uid(),verified_at=now(),updated_at=now() where exam_id=e.id;
  delete from public.virtual_exam_assignments where exam_id=e.id;
  insert into public.virtual_exam_assignments(exam_id,student_id,assigned_by) select e.id,target,auth.uid() from unnest(assigned_students) target;
end;
$$;

create or replace function public.archive_virtual_exam(target_exam_id uuid, target_archived boolean default true)
returns void language plpgsql security definer set search_path = public
as $$
begin
  if auth.uid() is null or not public.is_teacher() or not public.owns_virtual_exam(target_exam_id) then raise exception 'Examen no autorizado.' using errcode = '42501'; end if;
  if target_archived and exists(select 1 from public.virtual_exam_attempts where exam_id=target_exam_id and status='active') then raise exception 'Cierra los intentos activos antes de archivar.' using errcode = '55000'; end if;
  update public.virtual_exams set archived=coalesce(target_archived,true),updated_at=now() where id=target_exam_id;
end;
$$;

create or replace function public.authorize_virtual_exam_retry(target_exam_id uuid, target_student_id uuid, authorization_reason text)
returns uuid language plpgsql security definer set search_path = public
as $$
declare authorization_id uuid;
begin
  if auth.uid() is null or not public.is_teacher() or not public.owns_virtual_exam(target_exam_id) then raise exception 'Examen no autorizado.' using errcode = '42501'; end if;
  if length(trim(coalesce(authorization_reason,''))) < 3 or length(trim(authorization_reason)) > 500 then raise exception 'Indica el motivo de la autorización.' using errcode = '22023'; end if;
  if not public.is_virtual_exam_assigned(target_exam_id) and not exists(select 1 from public.virtual_exam_assignments a where a.exam_id=target_exam_id and a.student_id=target_student_id) then raise exception 'El alumno no tiene asignado este examen.' using errcode = '22023'; end if;
  insert into public.virtual_exam_attempt_authorizations(exam_id,student_id,authorized_by,reason)
  values(target_exam_id,target_student_id,auth.uid(),trim(authorization_reason)) returning id into authorization_id;
  return authorization_id;
end;
$$;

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
    return jsonb_build_object('attempt_id', a.id, 'started_at', a.started_at, 'expires_at', a.expires_at, 'server_now', now(), 'status', a.status, 'resumed', true, 'question_count', e.question_count, 'option_count', e.option_count, 'pdf_path', e.pdf_path, 'title', e.title, 'course_id', e.course_id, 'allow_download_during', e.allow_download_during, 'require_fullscreen', e.require_fullscreen, 'end_on_tab_change', e.end_on_tab_change, 'end_on_focus_loss', e.end_on_focus_loss, 'end_on_fullscreen_exit', e.end_on_fullscreen_exit);
  end if;
  select count(*) + 1 into next_number from public.virtual_exam_attempts where exam_id = e.id and student_id = auth.uid();
  if next_number > e.attempts_allowed + (select count(*) from public.virtual_exam_attempt_authorizations x where x.exam_id=e.id and x.student_id=auth.uid()) then raise exception 'Se agotaron los intentos permitidos.' using errcode = '22023'; end if;
  insert into public.virtual_exam_attempts(exam_id, student_id, attempt_number, session_token, expires_at)
  values (e.id, auth.uid(), next_number, target_session_token, least(now() + make_interval(mins => e.duration_minutes), coalesce(e.closes_at, 'infinity'::timestamptz))) returning * into a;
  return jsonb_build_object('attempt_id', a.id, 'started_at', a.started_at, 'expires_at', a.expires_at, 'server_now', now(), 'status', a.status, 'resumed', false, 'question_count', e.question_count, 'option_count', e.option_count, 'pdf_path', e.pdf_path, 'title', e.title, 'course_id', e.course_id, 'allow_download_during', e.allow_download_during, 'require_fullscreen', e.require_fullscreen, 'end_on_tab_change', e.end_on_tab_change, 'end_on_focus_loss', e.end_on_focus_loss, 'end_on_fullscreen_exit', e.end_on_fullscreen_exit);
end;
$$;

create or replace function public.save_virtual_exam_response(target_attempt_id uuid, target_question integer, target_option smallint, target_marked boolean default false)
returns void language plpgsql security definer set search_path = public
as $$
declare a public.virtual_exam_attempts%rowtype; e public.virtual_exams%rowtype;
begin
  select * into a from public.virtual_exam_attempts where id = target_attempt_id and student_id = auth.uid() for update;
  if a.id is null or a.status <> 'active' then raise exception 'El intento ya no admite cambios.' using errcode = '55000'; end if;
  if now() >= a.expires_at then perform public.finish_virtual_exam(a.id, 'timed_out', 'Tiempo agotado'); raise exception 'El tiempo del intento terminó.' using errcode = '22023'; end if;
  select * into e from public.virtual_exams where id = a.exam_id;
  if target_question < 1 or target_question > e.question_count or (target_option is not null and (target_option < 0 or target_option >= e.option_count)) then raise exception 'Respuesta inválida.' using errcode = '22023'; end if;
  insert into public.virtual_exam_responses(attempt_id, question_number, selected_option, marked_for_review)
  values (a.id, target_question, target_option, coalesce(target_marked,false))
  on conflict (attempt_id, question_number) do update set selected_option = excluded.selected_option, marked_for_review = excluded.marked_for_review, updated_at = now();
end;
$$;

create or replace function public.touch_virtual_exam_attempt(target_attempt_id uuid, target_session_token uuid)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare a public.virtual_exam_attempts%rowtype;
begin
  select * into a from public.virtual_exam_attempts where id = target_attempt_id and student_id = auth.uid() for update;
  if a.id is null or a.session_token <> target_session_token then raise exception 'Sesión de examen inválida.' using errcode = '42501'; end if;
  if a.status = 'active' and now() >= a.expires_at then perform public.finish_virtual_exam(a.id, 'timed_out', 'Tiempo agotado'); select * into a from public.virtual_exam_attempts where id = target_attempt_id; end if;
  return jsonb_build_object('status', a.status, 'expires_at', a.expires_at, 'server_now', now());
end;
$$;

create or replace function public.finish_virtual_exam(target_attempt_id uuid, target_status text default 'submitted', target_reason text default null)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare a public.virtual_exam_attempts%rowtype; e public.virtual_exams%rowtype; k smallint[]; correct_n integer; incorrect_n integer; blank_n integer; pts numeric; final_grade numeric; response_n integer;
begin
  if target_status not in ('submitted','timed_out','terminated') then raise exception 'Estado de cierre no válido.' using errcode = '22023'; end if;
  select * into a from public.virtual_exam_attempts where id = target_attempt_id for update;
  if a.id is null or (a.student_id <> auth.uid() and not public.owns_virtual_exam(a.exam_id)) then raise exception 'Intento no autorizado.' using errcode = '42501'; end if;
  if target_status = 'timed_out' and now() < a.expires_at then raise exception 'El tiempo todavía no ha terminado.' using errcode = '42501'; end if;
  if target_status = 'submitted' and now() >= a.expires_at then target_status := 'timed_out'; target_reason := 'Tiempo agotado'; end if;
  select * into e from public.virtual_exams where id = a.exam_id;
  if a.status <> 'active' then return jsonb_build_object('attempt_id',a.id,'status',a.status,'correct',case when e.publish_results then a.correct_count end,'incorrect',case when e.publish_results then a.incorrect_count end,'blank',case when e.publish_results then a.blank_count end,'points',case when e.publish_results then a.points_earned end,'grade',case when e.publish_results then a.grade end,'finished_at',a.finished_at); end if;
  select answers into k from public.virtual_exam_answer_keys where exam_id = e.id;
  select count(*) into response_n from public.virtual_exam_responses where attempt_id = a.id and selected_option is not null;
  select count(*) into correct_n from public.virtual_exam_responses r where r.attempt_id = a.id and k[r.question_number] = r.selected_option;
  incorrect_n := greatest(response_n - correct_n, 0);
  blank_n := greatest(e.question_count - response_n, 0);
  pts := correct_n * e.points_correct + incorrect_n * e.points_incorrect + blank_n * e.points_blank;
  final_grade := round(greatest(0, least(e.grade_scale, pts / greatest(e.question_count * e.points_correct, 0.0001) * e.grade_scale))::numeric, e.grade_decimals);
  insert into public.virtual_exam_security_events(exam_id, attempt_id, student_id, event_type, remaining_seconds, answered_count)
  select e.id, a.id, a.student_id, target_reason, greatest(0, extract(epoch from (a.expires_at - now()))::integer), response_n
  where target_status = 'terminated' and target_reason in ('tab_change','focus_loss','fullscreen_exit','page_exit','concurrent_session','heartbeat_timeout','manual_report');
  update public.virtual_exam_attempts set status = target_status, finished_at = now(), completion_reason = coalesce(target_reason, case target_status when 'timed_out' then 'Tiempo agotado' when 'terminated' then 'Incidencia de seguridad' else 'Entregado por el alumno' end), correct_count = correct_n, incorrect_count = incorrect_n, blank_count = blank_n, points_earned = pts, grade = final_grade where id = a.id returning * into a;
  return jsonb_build_object('attempt_id',a.id,'status',a.status,'correct',case when e.publish_results then a.correct_count end,'incorrect',case when e.publish_results then a.incorrect_count end,'blank',case when e.publish_results then a.blank_count end,'points',case when e.publish_results then a.points_earned end,'grade',case when e.publish_results then a.grade end,'finished_at',a.finished_at,'completion_reason',a.completion_reason);
end;
$$;

create or replace function public.get_virtual_exam_review(target_attempt_id uuid)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare a public.virtual_exam_attempts%rowtype; e public.virtual_exams%rowtype; k smallint[]; review_data jsonb;
begin
  select * into a from public.virtual_exam_attempts where id = target_attempt_id;
  if a.id is null or a.student_id <> auth.uid() or a.status = 'active' then raise exception 'La revisión no está disponible.' using errcode = '42501'; end if;
  select * into e from public.virtual_exams where id = a.exam_id;
  if not e.publish_results or not e.show_answer_key then raise exception 'El profesor no ha habilitado la revisión de claves.' using errcode = '42501'; end if;
  select answers into k from public.virtual_exam_answer_keys where exam_id = e.id;
  select jsonb_object_agg(q.question_number::text, jsonb_build_object('selected',r.selected_option,'correct',k[q.question_number])) into review_data
  from generate_series(1,e.question_count) q(question_number)
  left join public.virtual_exam_responses r on r.attempt_id = a.id and r.question_number = q.question_number;
  return review_data;
end;
$$;

alter table public.virtual_exams enable row level security;
alter table public.virtual_exam_assignments enable row level security;
alter table public.virtual_exam_answer_keys enable row level security;
alter table public.virtual_exam_attempts enable row level security;
alter table public.virtual_exam_responses enable row level security;
alter table public.virtual_exam_security_events enable row level security;

create policy virtual_exams_teacher_read on public.virtual_exams for select to authenticated using (teacher_id = auth.uid() and public.is_teacher());
create policy virtual_exams_student_read_assigned on public.virtual_exams for select to authenticated using (published and not archived and public.is_virtual_exam_assigned(id));
create policy virtual_exam_assignments_teacher_read on public.virtual_exam_assignments for select to authenticated using (public.owns_virtual_exam(exam_id));
create policy virtual_exam_assignments_student_read on public.virtual_exam_assignments for select to authenticated using (student_id = auth.uid());
create policy virtual_exam_keys_teacher_all on public.virtual_exam_answer_keys for all to authenticated using (exists (select 1 from public.virtual_exams e where e.id = exam_id and e.teacher_id = auth.uid())) with check (exists (select 1 from public.virtual_exams e where e.id = exam_id and e.teacher_id = auth.uid()));
create policy virtual_exam_attempts_student_read on public.virtual_exam_attempts for select to authenticated using (student_id = auth.uid());
create policy virtual_exam_attempts_teacher_read on public.virtual_exam_attempts for select to authenticated using (public.owns_virtual_exam(exam_id));
create policy virtual_exam_responses_student_read on public.virtual_exam_responses for select to authenticated using (exists (select 1 from public.virtual_exam_attempts a where a.id = attempt_id and a.student_id = auth.uid()));
create policy virtual_exam_responses_teacher_read on public.virtual_exam_responses for select to authenticated using (exists (select 1 from public.virtual_exam_attempts a where a.id = attempt_id and public.owns_virtual_exam(a.exam_id)));
create policy virtual_exam_events_teacher_read on public.virtual_exam_security_events for select to authenticated using (public.owns_virtual_exam(exam_id));
alter table public.virtual_exam_attempt_authorizations enable row level security;
create policy virtual_exam_retry_authorizations_teacher_read on public.virtual_exam_attempt_authorizations for select to authenticated using (public.owns_virtual_exam(exam_id));

revoke all on public.virtual_exams, public.virtual_exam_assignments, public.virtual_exam_answer_keys, public.virtual_exam_attempts, public.virtual_exam_responses, public.virtual_exam_security_events, public.virtual_exam_attempt_authorizations from anon, authenticated;
grant select on public.virtual_exams, public.virtual_exam_assignments, public.virtual_exam_responses, public.virtual_exam_security_events, public.virtual_exam_attempt_authorizations to authenticated;
grant select (id, exam_id, student_id, attempt_number, status, started_at, expires_at, finished_at, completion_reason, created_at) on public.virtual_exam_attempts to authenticated;
grant select on public.virtual_exams to authenticated;
grant select on public.virtual_exam_answer_keys to authenticated;

create or replace view public.student_virtual_exam_history as
select a.id, a.exam_id, a.student_id, a.attempt_number, a.status, a.started_at, a.expires_at,
       a.finished_at, a.completion_reason,
       case when e.publish_results then a.correct_count end as correct_count,
       case when e.publish_results then a.incorrect_count end as incorrect_count,
       case when e.publish_results then a.blank_count end as blank_count,
       case when e.publish_results then a.points_earned end as points_earned,
       case when e.publish_results then a.grade end as grade,
       e.title as exam_title, e.course_id, e.publish_results, e.show_answer_key, a.created_at
from public.virtual_exam_attempts a join public.virtual_exams e on e.id = a.exam_id
where a.student_id = auth.uid();
create or replace view public.teacher_virtual_exam_results as
select a.*, e.title as exam_title, e.course_id, e.teacher_id
from public.virtual_exam_attempts a join public.virtual_exams e on e.id = a.exam_id
where e.teacher_id = auth.uid();
create or replace view public.student_virtual_exam_catalog as
select e.id,e.course_id,e.title,e.description,e.pdf_path,e.question_count,e.option_count,e.duration_minutes,
       e.opens_at,e.closes_at,e.attempts_allowed,
       e.attempts_allowed + (select count(*) from public.virtual_exam_attempt_authorizations x where x.exam_id=e.id and x.student_id=auth.uid()) as allowed_attempts,
       e.grade_scale,
       e.publish_results,e.show_answer_key,e.allow_download_before,e.allow_download_during,e.allow_download_after,
       e.require_fullscreen,e.end_on_tab_change,e.end_on_focus_loss,e.end_on_fullscreen_exit,e.published
from public.virtual_exams e
where e.published and not e.archived and public.is_virtual_exam_assigned(e.id);
grant select on public.student_virtual_exam_history, public.teacher_virtual_exam_results, public.student_virtual_exam_catalog to authenticated;

revoke all on function public.can_manage_virtual_exam_course(text,uuid) from public, anon, authenticated;
revoke all on function public.is_virtual_exam_assigned(uuid) from public, anon;
revoke all on function public.owns_virtual_exam(uuid) from public, anon;
revoke all on function public.create_virtual_exam(text,text,text,text,integer,integer,integer,timestamptz,timestamptz,integer,numeric,numeric,numeric,numeric,integer,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean,uuid[],smallint[]) from public;
revoke all on function public.publish_virtual_exam(uuid) from public;
revoke all on function public.update_virtual_exam(uuid,jsonb,uuid[],smallint[]) from public;
revoke all on function public.archive_virtual_exam(uuid,boolean) from public;
revoke all on function public.authorize_virtual_exam_retry(uuid,uuid,text) from public;
revoke all on function public.start_virtual_exam(uuid,uuid) from public;
revoke all on function public.save_virtual_exam_response(uuid,integer,smallint,boolean) from public;
revoke all on function public.touch_virtual_exam_attempt(uuid,uuid) from public;
revoke all on function public.finish_virtual_exam(uuid,text,text) from public;
revoke all on function public.get_virtual_exam_review(uuid) from public;
grant execute on function public.is_virtual_exam_assigned(uuid) to authenticated;
grant execute on function public.owns_virtual_exam(uuid) to authenticated;
grant execute on function public.create_virtual_exam(text,text,text,text,integer,integer,integer,timestamptz,timestamptz,integer,numeric,numeric,numeric,numeric,integer,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean,boolean,uuid[],smallint[]) to authenticated;
grant execute on function public.publish_virtual_exam(uuid) to authenticated;
grant execute on function public.update_virtual_exam(uuid,jsonb,uuid[],smallint[]) to authenticated;
grant execute on function public.archive_virtual_exam(uuid,boolean) to authenticated;
grant execute on function public.authorize_virtual_exam_retry(uuid,uuid,text) to authenticated;
grant execute on function public.start_virtual_exam(uuid,uuid) to authenticated;
grant execute on function public.save_virtual_exam_response(uuid,integer,smallint,boolean) to authenticated;
grant execute on function public.touch_virtual_exam_attempt(uuid,uuid) to authenticated;
grant execute on function public.finish_virtual_exam(uuid,text,text) to authenticated;
grant execute on function public.get_virtual_exam_review(uuid) to authenticated;

insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('virtual-exam-pdfs', 'virtual-exam-pdfs', false, 52428800, array['application/pdf'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create policy virtual_exam_pdf_teacher_insert on storage.objects for insert to authenticated with check (
  bucket_id = 'virtual-exam-pdfs' and exists (select 1 from public.virtual_exams e where e.pdf_path = name and e.teacher_id = auth.uid())
);
create policy virtual_exam_pdf_teacher_update on storage.objects for update to authenticated using (
  bucket_id = 'virtual-exam-pdfs' and exists (select 1 from public.virtual_exams e where e.pdf_path = name and e.teacher_id = auth.uid())
) with check (bucket_id = 'virtual-exam-pdfs' and exists (select 1 from public.virtual_exams e where e.pdf_path = name and e.teacher_id = auth.uid()));
create policy virtual_exam_pdf_read_authorized on storage.objects for select to authenticated using (
  bucket_id = 'virtual-exam-pdfs' and exists (
    select 1 from public.virtual_exams e where e.pdf_path = name and e.published and (
      e.teacher_id = auth.uid() or exists (select 1 from public.virtual_exam_assignments a where a.exam_id = e.id and a.student_id = auth.uid() and (
        (now() < coalesce(e.opens_at, '-infinity'::timestamptz) and e.allow_download_before)
        or exists (select 1 from public.virtual_exam_attempts t where t.exam_id = e.id and t.student_id = auth.uid() and t.status = 'active')
        or exists (select 1 from public.virtual_exam_attempts t where t.exam_id = e.id and t.student_id = auth.uid() and t.status <> 'active' and e.allow_download_after)
        or (e.closes_at is not null and now() >= e.closes_at and e.allow_download_after)
      ))
    )
  )
);

comment on table public.virtual_exam_answer_keys is 'Clave privada: nunca se concede lectura a alumnos.';
comment on table public.virtual_exam_security_events is 'Registro auditable de incidencias; el navegador solo reporta eventos observables.';
