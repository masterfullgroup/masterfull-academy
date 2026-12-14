-- Let a teacher read their own unpublished PDF so previews and draft replacement
-- uploads (Storage upsert) work. Student access keeps the existing published,
-- assigned, and time-limited rules.
drop policy if exists virtual_exam_pdf_read_authorized on storage.objects;

create policy virtual_exam_pdf_read_authorized on storage.objects
for select to authenticated using (
  bucket_id = 'virtual-exam-pdfs'
  and exists (
    select 1
    from public.virtual_exams e
    where e.pdf_path = name
      and (
        (e.teacher_id = auth.uid() and public.is_teacher())
        or (
          e.published
          and exists (
            select 1
            from public.virtual_exam_assignments a
            where a.exam_id = e.id
              and a.student_id = auth.uid()
              and (
                (now() < coalesce(e.opens_at, '-infinity'::timestamptz) and e.allow_download_before)
                or exists (
                  select 1 from public.virtual_exam_attempts t
                  where t.exam_id = e.id and t.student_id = auth.uid() and t.status = 'active'
                )
                or exists (
                  select 1 from public.virtual_exam_attempts t
                  where t.exam_id = e.id and t.student_id = auth.uid()
                    and t.status <> 'active' and e.allow_download_after
                )
                or (e.closes_at is not null and now() >= e.closes_at and e.allow_download_after)
              )
          )
        )
      )
  )
);
