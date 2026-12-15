-- Row-Level Security + security-definer RPCs.
-- Core guarantee: students can NEVER read questions/question_options directly,
-- so answer keys and explanations cannot leak before submission. Students only
-- receive a paper (no answers) from start_attempt/get_attempt_paper, and a
-- scored review from submit_attempt/get_result after submission.

alter table public.profiles enable row level security;
alter table public.teachers enable row level security;
alter table public.students enable row level security;
alter table public.exams enable row level security;
alter table public.exam_units enable row level security;
alter table public.questions enable row level security;
alter table public.question_options enable row level security;
alter table public.exam_assignments enable row level security;
alter table public.exam_attempts enable row level security;
alter table public.student_answers enable row level security;
alter table public.translation_logs enable row level security;

-- Helpers (security definer so policies do not recurse)
create or replace function public.current_role() returns text
language sql stable security definer set search_path = public as
$$ select role from public.profiles where id = auth.uid() $$;

create or replace function public.is_teacher() returns boolean
language sql stable security definer set search_path = public as
$$ select coalesce(public.current_role() = 'teacher', false) $$;

create or replace function public.current_student_id() returns uuid
language sql stable security definer set search_path = public as
$$ select id from public.students where profile_id = auth.uid() and is_active $$;

-- profiles: own row, teachers see all. Role changes only by teachers.
drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles for select to authenticated
  using (id = auth.uid() or public.is_teacher());
drop policy if exists profiles_teacher_write on public.profiles;
create policy profiles_teacher_write on public.profiles for all to authenticated
  using (public.is_teacher()) with check (public.is_teacher());

drop policy if exists teachers_select on public.teachers;
create policy teachers_select on public.teachers for select to authenticated
  using (profile_id = auth.uid() or public.is_teacher());
drop policy if exists teachers_write on public.teachers;
create policy teachers_write on public.teachers for all to authenticated
  using (public.is_teacher()) with check (public.is_teacher());

drop policy if exists students_select on public.students;
create policy students_select on public.students for select to authenticated
  using (profile_id = auth.uid() or public.is_teacher());
drop policy if exists students_write on public.students;
create policy students_write on public.students for all to authenticated
  using (public.is_teacher()) with check (public.is_teacher());

-- exams: teachers manage; students see published exams assigned to them.
drop policy if exists exams_teacher_all on public.exams;
create policy exams_teacher_all on public.exams for all to authenticated
  using (public.is_teacher()) with check (public.is_teacher());
drop policy if exists exams_student_select on public.exams;
create policy exams_student_select on public.exams for select to authenticated
  using (status = 'published' and exists (
    select 1 from public.exam_assignments ea
    where ea.exam_id = exams.id and ea.student_id = public.current_student_id()));

drop policy if exists exam_units_teacher_all on public.exam_units;
create policy exam_units_teacher_all on public.exam_units for all to authenticated
  using (public.is_teacher()) with check (public.is_teacher());
drop policy if exists exam_units_student_select on public.exam_units;
create policy exam_units_student_select on public.exam_units for select to authenticated
  using (exists (select 1 from public.exams e where e.id = exam_units.exam_id and e.status = 'published'
    and exists (select 1 from public.exam_assignments ea
      where ea.exam_id = e.id and ea.student_id = public.current_student_id())));

-- ANSWER KEYS: teacher-only. No student policy at all => no student access.
drop policy if exists questions_teacher_all on public.questions;
create policy questions_teacher_all on public.questions for all to authenticated
  using (public.is_teacher()) with check (public.is_teacher());
drop policy if exists question_options_teacher_all on public.question_options;
create policy question_options_teacher_all on public.question_options for all to authenticated
  using (public.is_teacher()) with check (public.is_teacher());

drop policy if exists assignments_teacher_all on public.exam_assignments;
create policy assignments_teacher_all on public.exam_assignments for all to authenticated
  using (public.is_teacher()) with check (public.is_teacher());
drop policy if exists assignments_student_select on public.exam_assignments;
create policy assignments_student_select on public.exam_assignments for select to authenticated
  using (student_id = public.current_student_id());

-- Attempts/answers/logs: readable by owner + teachers. All writes go through
-- RPCs below (no direct insert/update/delete policies for students).
drop policy if exists attempts_select on public.exam_attempts;
create policy attempts_select on public.exam_attempts for select to authenticated
  using (student_id = public.current_student_id() or public.is_teacher());
drop policy if exists attempts_teacher_write on public.exam_attempts;
create policy attempts_teacher_write on public.exam_attempts for update to authenticated
  using (public.is_teacher()) with check (public.is_teacher());
drop policy if exists attempts_teacher_delete on public.exam_attempts;
create policy attempts_teacher_delete on public.exam_attempts for delete to authenticated
  using (public.is_teacher());

drop policy if exists answers_select on public.student_answers;
create policy answers_select on public.student_answers for select to authenticated
  using (public.is_teacher() or exists (
    select 1 from public.exam_attempts a
    where a.id = student_answers.attempt_id and a.student_id = public.current_student_id()));

drop policy if exists translation_select on public.translation_logs;
create policy translation_select on public.translation_logs for select to authenticated
  using (student_id = public.current_student_id() or public.is_teacher());

revoke all on all tables in schema public from anon;
grant select, insert, update, delete on all tables in schema public to authenticated;
-- Edge Function admin client (secret key) runs as service_role: bypasses RLS
-- but still needs table privileges.
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant select on public.results to authenticated;

-- ---------- Answer normalization (mirrors src/lib/normalize.ts) ----------
create or replace function public.normalize_answer(v text) returns text
language sql immutable as $$
  select trim(regexp_replace(
           regexp_replace(lower(replace(replace(coalesce(v,''), '’', ''''), '‘', '''')),
                          '[.,!?;:]+', ' ', 'g'),
           '\s+', ' ', 'g'))
$$;

-- ---------- Paper builder (no answers ever leave through here) ----------
create or replace function public.build_paper_json(p_attempt public.exam_attempts)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_exam public.exams; v_questions jsonb;
begin
  select * into v_exam from public.exams where id = p_attempt.exam_id;
  select coalesce(jsonb_agg(qobj order by pos), '[]'::jsonb) into v_questions
  from (
    select (elem->>'position')::int as pos,
      jsonb_build_object(
        'questionId', q.id, 'position', (elem->>'position')::int,
        'unit', q.unit, 'level', q.level, 'type', q.type, 'topic', q.topic,
        'en', q.prompt_en, 'bn', q.prompt_bn,
        'options', case when q.type = 'MCQ' then (
          select jsonb_agg(jsonb_build_object('label', disp.label, 'text', qo.option_text) order by o.ord)
          from jsonb_array_elements_text(elem->'option_order') with ordinality as o(orig_label, ord)
          join public.question_options qo on qo.question_id = q.id and qo.label = o.orig_label
          cross join lateral (select (array['A','B','C','D'])[o.ord] as label) disp
        ) else null end
      ) as qobj
    from jsonb_array_elements(p_attempt.paper) elem
    join public.questions q on q.id = (elem->>'question_id')::uuid
  ) s;
  return jsonb_build_object(
    'attemptId', p_attempt.id, 'examId', v_exam.id, 'examTitle', v_exam.title,
    'description', v_exam.description, 'timeLimitMinutes', v_exam.time_limit_minutes,
    'startedAt', p_attempt.started_at, 'expiresAt', p_attempt.expires_at,
    'status', p_attempt.status, 'questions', v_questions);
end $$;

-- ---------- start_attempt: assign check, resume, random selection ----------
create or replace function public.start_attempt(p_exam_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_student uuid := public.current_student_id();
  v_exam public.exams; v_attempt public.exam_attempts; v_paper jsonb; v_count int;
begin
  if v_student is null then raise exception 'Only an active student can start an exam'; end if;
  select * into v_exam from public.exams where id = p_exam_id and status = 'published';
  if not found then raise exception 'Exam is not available'; end if;
  if not exists (select 1 from public.exam_assignments where exam_id = p_exam_id and student_id = v_student) then
    raise exception 'This exam is not assigned to you';
  end if;
  if exists (select 1 from public.exam_attempts where exam_id = p_exam_id and student_id = v_student and status = 'submitted') then
    raise exception 'You have already submitted this exam';
  end if;
  select * into v_attempt from public.exam_attempts
   where exam_id = p_exam_id and student_id = v_student and status = 'in_progress';
  if found then return public.build_paper_json(v_attempt); end if; -- resume, stable paper

  with pool as (
    select q.id, q.type,
           row_number() over (order by case when v_exam.randomize_questions then random() else 0 end,
                                       q.unit, q.source_id nulls last) as seq
    from public.questions q
    join public.exam_units eu on eu.exam_id = p_exam_id and eu.unit = q.unit
    where q.is_active and q.level = any(v_exam.difficulties) and q.type = any(v_exam.question_types)
    order by seq
    limit v_exam.question_count
  ), numbered as (select id, type, seq as pos from pool)
  select count(*), coalesce(jsonb_agg(jsonb_build_object(
      'question_id', id, 'position', pos,
      'option_order', case when type = 'MCQ' then (
        select jsonb_agg(label order by case when v_exam.randomize_options then random() else sort_order end)
        from public.question_options where question_id = numbered.id)
      else '[]'::jsonb end) order by pos), '[]'::jsonb)
  into v_count, v_paper from numbered;

  if v_count < v_exam.question_count then
    raise exception 'Not enough questions match this exam (% of % available). Please tell your teacher.', v_count, v_exam.question_count;
  end if;

  insert into public.exam_attempts (exam_id, student_id, paper, expires_at)
  values (p_exam_id, v_student, v_paper,
          case when v_exam.time_limit_minutes is null then null
               else now() + make_interval(mins => v_exam.time_limit_minutes) end)
  returning * into v_attempt;
  return public.build_paper_json(v_attempt);
end $$;

create or replace function public.get_attempt_paper(p_attempt_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_attempt public.exam_attempts;
begin
  select * into v_attempt from public.exam_attempts where id = p_attempt_id
    and (student_id = public.current_student_id() or public.is_teacher());
  if not found then raise exception 'Attempt not found'; end if;
  return public.build_paper_json(v_attempt);
end $$;

create or replace function public.save_answer(p_attempt_id uuid, p_question_id uuid, p_answer text)
returns void language plpgsql security definer set search_path = public as $$
declare v_attempt public.exam_attempts;
begin
  select * into v_attempt from public.exam_attempts where id = p_attempt_id
    and student_id = public.current_student_id() for update;
  if not found then raise exception 'Attempt not found'; end if;
  if v_attempt.status <> 'in_progress' then raise exception 'This exam is already submitted'; end if;
  if not exists (select 1 from jsonb_array_elements(v_attempt.paper) e
                 where (e->>'question_id')::uuid = p_question_id) then
    raise exception 'Question is not part of this attempt';
  end if;
  insert into public.student_answers (attempt_id, question_id, position, answer_text)
  select p_attempt_id, p_question_id, (e->>'position')::int, left(coalesce(p_answer,''), 2000)
  from jsonb_array_elements(v_attempt.paper) e where (e->>'question_id')::uuid = p_question_id
  on conflict (attempt_id, question_id)
  do update set answer_text = excluded.answer_text, answered_at = now();
end $$;

create or replace function public.log_translation(p_attempt_id uuid, p_question_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_student uuid := public.current_student_id();
begin
  if v_student is null then raise exception 'Only students log translation use'; end if;
  if not exists (select 1 from public.exam_attempts where id = p_attempt_id and student_id = v_student) then
    raise exception 'Attempt not found';
  end if;
  insert into public.translation_logs (attempt_id, question_id, student_id)
  values (p_attempt_id, p_question_id, v_student)
  on conflict (attempt_id, question_id) do nothing;
end $$;

-- ---------- Result builder (explanations only for submitted attempts) ----------
create or replace function public.build_result_json(p_attempt public.exam_attempts)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_exam public.exams; v_student public.students; v_review jsonb;
begin
  if p_attempt.status <> 'submitted' then raise exception 'Result is available only after submission'; end if;
  select * into v_exam from public.exams where id = p_attempt.exam_id;
  select * into v_student from public.students where id = p_attempt.student_id;
  select coalesce(jsonb_agg(item order by pos), '[]'::jsonb) into v_review from (
    select (elem->>'position')::int as pos, jsonb_build_object(
      'questionId', q.id, 'position', (elem->>'position')::int, 'unit', q.unit,
      'level', q.level, 'type', q.type, 'topic', q.topic, 'en', q.prompt_en, 'bn', q.prompt_bn,
      'studentAnswer', coalesce(sa.answer_text, ''),
      'correctAnswer', case when q.type = 'MCQ' then
        -- Show the label the student actually saw (options are shuffled per attempt).
        coalesce((select (array['A','B','C','D'])[o.ord]
                  from jsonb_array_elements_text(elem->'option_order') with ordinality as o(lbl, ord)
                  where o.lbl = upper(q.answer_text)), q.answer_text) || '. ' ||
        coalesce((select option_text from public.question_options where question_id = q.id and label = q.answer_text), '')
        else q.answer_text end,
      'isCorrect', coalesce(sa.is_correct, false),
      'answered', coalesce(trim(sa.answer_text) <> '', false),
      'explanation', q.explanation_bn,
      'translationRevealed', exists (select 1 from public.translation_logs tl
        where tl.attempt_id = p_attempt.id and tl.question_id = q.id)
    ) as item
    from jsonb_array_elements(p_attempt.paper) elem
    join public.questions q on q.id = (elem->>'question_id')::uuid
    left join public.student_answers sa on sa.attempt_id = p_attempt.id and sa.question_id = q.id
  ) s;
  return jsonb_build_object(
    'attemptId', p_attempt.id, 'examId', v_exam.id, 'examTitle', v_exam.title,
    'studentExamId', v_student.exam_id, 'studentName', v_student.display_name,
    'submittedAt', p_attempt.submitted_at, 'durationSeconds', case when p_attempt.submitted_at is null then null else greatest(0, floor(extract(epoch from (p_attempt.submitted_at - p_attempt.started_at)))::int) end, 'totalMarks', p_attempt.total_marks,
    'obtainedMarks', p_attempt.obtained_marks, 'percentage', p_attempt.percentage,
    'correct', p_attempt.correct_count, 'incorrect', p_attempt.incorrect_count,
    'unanswered', p_attempt.unanswered_count,
    'translationCount', (select count(*) from public.translation_logs where attempt_id = p_attempt.id),
    'unitBreakdown', (select coalesce(jsonb_agg(x order by x.unit), '[]'::jsonb) from (
        select (r->>'unit')::int as unit, count(*)::int as total,
               count(*) filter (where (r->>'isCorrect')::boolean)::int as correct
        from jsonb_array_elements(v_review) r group by 1) x),
    'difficultyBreakdown', (select coalesce(jsonb_agg(x), '[]'::jsonb) from (
        select r->>'level' as level, count(*)::int as total,
               count(*) filter (where (r->>'isCorrect')::boolean)::int as correct
        from jsonb_array_elements(v_review) r group by 1) x),
    'weakTopics', (select coalesce(jsonb_agg(x), '[]'::jsonb) from (
        select (r->>'unit')::int as unit, r->>'topic' as topic, count(*)::int as total,
               count(*) filter (where (r->>'isCorrect')::boolean)::int as correct
        from jsonb_array_elements(v_review) r group by 1, 2
        having count(*) filter (where (r->>'isCorrect')::boolean) < count(*)) x),
    'review', v_review);
end $$;

-- ---------- submit_attempt: server-side scoring, locks the attempt ----------
create or replace function public.submit_attempt(p_attempt_id uuid, p_answers jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_attempt public.exam_attempts; v_total int; v_correct int; v_unanswered int;
begin
  select * into v_attempt from public.exam_attempts where id = p_attempt_id
    and student_id = public.current_student_id() for update;
  if not found then raise exception 'Attempt not found'; end if;
  if v_attempt.status = 'submitted' then raise exception 'This exam was already submitted'; end if;
  if v_attempt.status <> 'in_progress' then raise exception 'This attempt is closed'; end if;
  -- Timer: allow a 60-second grace for network delay, then reject late submits.
  if v_attempt.expires_at is not null and now() > v_attempt.expires_at + interval '60 seconds' then
    update public.exam_attempts set status = 'expired' where id = p_attempt_id;
    raise exception 'Time is over for this exam. Please tell your teacher.';
  end if;

  -- Merge final answers sent with submission (covers offline autosave gaps).
  insert into public.student_answers (attempt_id, question_id, position, answer_text)
  select p_attempt_id, (e->>'question_id')::uuid, (e->>'position')::int,
         left(coalesce(p_answers ->> (e->>'question_id'), ''), 2000)
  from jsonb_array_elements(v_attempt.paper) e
  where p_answers ? (e->>'question_id')
  on conflict (attempt_id, question_id)
  do update set answer_text = excluded.answer_text, answered_at = now();

  -- Ensure a row per paper question, then score server-side.
  insert into public.student_answers (attempt_id, question_id, position, answer_text)
  select p_attempt_id, (e->>'question_id')::uuid, (e->>'position')::int, ''
  from jsonb_array_elements(v_attempt.paper) e
  on conflict (attempt_id, question_id) do nothing;

  update public.student_answers sa set is_correct = case
    when trim(sa.answer_text) = '' then false
    when q.type = 'MCQ' then
      -- Map displayed label back to the original label via stored option order.
      coalesce((elem->'option_order' ->> (position(upper(trim(sa.answer_text)) in 'ABCD') - 1)), '')
        = upper(q.answer_text)
    else public.normalize_answer(sa.answer_text) = public.normalize_answer(q.answer_text)
  end
  from public.questions q,
       jsonb_array_elements(v_attempt.paper) elem
  where sa.attempt_id = p_attempt_id and q.id = sa.question_id
    and (elem->>'question_id')::uuid = sa.question_id;

  select count(*), count(*) filter (where is_correct),
         count(*) filter (where trim(answer_text) = '')
  into v_total, v_correct, v_unanswered
  from public.student_answers where attempt_id = p_attempt_id;

  update public.exam_attempts set
    status = 'submitted', submitted_at = now(), total_marks = v_total,
    obtained_marks = v_correct,
    percentage = case when v_total > 0 then round(v_correct * 100.0 / v_total, 1) else 0 end,
    correct_count = v_correct, unanswered_count = v_unanswered,
    incorrect_count = v_total - v_correct - v_unanswered
  where id = p_attempt_id
  returning * into v_attempt;

  return public.build_result_json(v_attempt);
end $$;

create or replace function public.get_result(p_attempt_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_attempt public.exam_attempts;
begin
  select * into v_attempt from public.exam_attempts where id = p_attempt_id
    and (student_id = public.current_student_id() or public.is_teacher());
  if not found then raise exception 'Result not found'; end if;
  return public.build_result_json(v_attempt);
end $$;

revoke execute on function public.start_attempt(uuid) from public, anon;
revoke execute on function public.get_attempt_paper(uuid) from public, anon;
revoke execute on function public.save_answer(uuid, uuid, text) from public, anon;
revoke execute on function public.log_translation(uuid, uuid) from public, anon;
revoke execute on function public.submit_attempt(uuid, jsonb) from public, anon;
revoke execute on function public.get_result(uuid) from public, anon;
grant execute on function public.start_attempt(uuid) to authenticated;
grant execute on function public.get_attempt_paper(uuid) to authenticated;
grant execute on function public.save_answer(uuid, uuid, text) to authenticated;
grant execute on function public.log_translation(uuid, uuid) to authenticated;
grant execute on function public.submit_attempt(uuid, jsonb) to authenticated;
grant execute on function public.get_result(uuid) to authenticated;
