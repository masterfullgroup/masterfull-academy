-- Persist elapsed exam time from the server-owned attempt timestamps.
alter table public.virtual_exam_attempts
  add column if not exists elapsed_seconds integer generated always as (
    case
      when finished_at is null then null
      else greatest(0, floor(extract(epoch from (finished_at - started_at)))::integer)
    end
  ) stored;

-- Keep the student's existing history view and expose the persisted duration.
create or replace view public.student_virtual_exam_history as
select a.id, a.exam_id, a.student_id, a.attempt_number, a.status, a.started_at, a.expires_at,
       a.finished_at, a.completion_reason,
       case when e.publish_results then a.correct_count end as correct_count,
       case when e.publish_results then a.incorrect_count end as incorrect_count,
       case when e.publish_results then a.blank_count end as blank_count,
       case when e.publish_results then a.points_earned end as points_earned,
       case when e.publish_results then a.grade end as grade,
       e.title as exam_title, e.course_id, e.publish_results, e.show_answer_key, a.created_at,
       a.elapsed_seconds
from public.virtual_exam_attempts a join public.virtual_exams e on e.id = a.exam_id
where a.student_id = auth.uid();

grant select on public.student_virtual_exam_history to authenticated;
