-- 0004: All-in-One Digital Examination & Assessment Platform (additive, backward compatible).
--
-- SAFE TO RUN LATER, in the Supabase SQL editor. The v3.0 frontend already
-- works WITHOUT this migration: exam config is encoded in exams.description
-- and marks arithmetic is applied from server-scored counts. Running 0004
-- additionally makes the SERVER enforce: scheduling window (start_attempt),
-- negative marking / marks distribution (submit_attempt + result), and result
-- publication modes (hidden / score-only) for students.
--
-- Defaults preserve old behaviour exactly (marks 1, negative 0, result
-- immediate, no schedule window), so existing exams — including Wafi's
-- Admission Model Test and Practice Exam 1 — are unaffected. No data is
-- deleted; only a best-effort backfill of new columns from description tags.
-- NOTE: DO NOT RUN before Wafi's 19 Dec 2026 admission exam. Run after it,
-- following supabase/POST_EXAM_RUNBOOK.md (backup first, verify counts).
-- Review fixes included (other-AI review 2026-12-18, 7.4/10): mandatory
-- class+subject question-pool filtering in start_attempt (below), so a
-- Class 8 Math exam can never pull Class 4 English questions sharing a unit
-- number. Admission/Other exams skip the class filter (they draw from the
-- feeder class pool, e.g. Class 4 questions for Class 5 admission) but the
-- subject filter still applies. Untagged questions are excluded from
-- class/subject exams (fail-safe: teacher gets a not-enough-questions error
-- instead of wrong questions).

alter table public.exams add column if not exists category text not null default 'practice';
alter table public.exams add column if not exists exam_type text not null default 'Model Test';
alter table public.exams add column if not exists class_name text not null default '';
alter table public.exams add column if not exists subject text not null default '';
alter table public.exams add column if not exists chapter text not null default '';
alter table public.exams add column if not exists marks_per_question numeric not null default 1 check (marks_per_question > 0);
alter table public.exams add column if not exists negative_mark numeric not null default 0 check (negative_mark >= 0);
alter table public.exams add column if not exists pass_percentage numeric check (pass_percentage is null or pass_percentage between 0 and 100);
alter table public.exams add column if not exists starts_at timestamptz;
alter table public.exams add column if not exists ends_at timestamptz;
alter table public.exams add column if not exists result_mode text not null default 'immediate'
  check (result_mode in ('immediate','score-only','hidden'));
alter table public.questions add column if not exists class_name text not null default '';
alter table public.questions add column if not exists subject text not null default '';

-- Fractional marks (e.g. 0.5 negative) need numeric attempt totals.
drop view if exists public.results;
alter table public.exam_attempts alter column total_marks type numeric;
alter table public.exam_attempts alter column obtained_marks type numeric;
create view public.results with (security_invoker = true) as
select a.id as attempt_id, a.exam_id, e.title as exam_title, a.student_id,
       s.exam_id as student_exam_id, s.display_name as student_name,
       a.submitted_at, a.total_marks, a.obtained_marks, a.percentage,
       a.correct_count, a.incorrect_count, a.unanswered_count
from public.exam_attempts a
join public.exams e on e.id = a.exam_id
join public.students s on s.id = a.student_id
where a.status = 'submitted';
grant select on public.results to authenticated;

-- Best-effort backfill from [[EXAMCFG:{...}]] description tags (never fatal).
do $$
begin
  update public.exams e set
    category = coalesce(cfg->>'category', e.category),
    exam_type = coalesce(cfg->>'examType', e.exam_type),
    class_name = coalesce(cfg->>'className', e.class_name),
    subject = coalesce(cfg->>'subject', e.subject),
    chapter = coalesce(cfg->>'chapter', e.chapter),
    marks_per_question = coalesce((cfg->>'marksPerQuestion')::numeric, e.marks_per_question),
    negative_mark = coalesce((cfg->>'negativeMark')::numeric, e.negative_mark),
    pass_percentage = (cfg->>'passPercentage')::numeric,
    starts_at = (cfg->>'startsAt')::timestamptz,
    ends_at = (cfg->>'endsAt')::timestamptz,
    result_mode = coalesce(cfg->>'resultMode', e.result_mode)
  from (select id, substring(description from '\[\[EXAMCFG:(\{.*?\})\]\]')::jsonb as cfg
        from public.exams where description like '[[EXAMCFG:%') s
  where e.id = s.id and s.cfg is not null;
exception when others then
  raise notice 'EXAMCFG backfill skipped: %', sqlerrm;
end $$;

-- Backfill question class/subject from the [Class|Subject] topic tag.
update public.questions q set
  class_name = coalesce(nullif(substring(q.topic from '^\[([^|\]]+)\|'), ''), q.class_name),
  subject = coalesce(nullif(substring(q.topic from '^\[[^|\]]+\|([^\]]+)\]'), ''), q.subject)
where q.topic like '[%|%]%';
-- Legacy bank (Units 1-18, imported before tagging) is Class 4 English.
-- Verify with the count query in POST_EXAM_RUNBOOK.md before running; if any
-- untagged non-Class-4-English questions exist, tag them first instead.
update public.questions set class_name = 'Class 4', subject = 'English'
where class_name = '' and subject = '' and unit between 1 and 18;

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
  -- Scheduling window (migration 0004; null = always open, old exams unaffected)
  if v_exam.starts_at is not null and now() < v_exam.starts_at then
    raise exception 'This exam has not started yet';
  end if;
  if v_exam.ends_at is not null and now() > v_exam.ends_at then
    raise exception 'This exam is closed';
  end if;

  with pool as (
    select q.id, q.type,
           row_number() over (order by case when v_exam.randomize_questions then random() else 0 end,
                                       q.unit, q.source_id nulls last) as seq
    from public.questions q
    join public.exam_units eu on eu.exam_id = p_exam_id and eu.unit = q.unit
    where q.is_active and q.level = any(v_exam.difficulties) and q.type = any(v_exam.question_types)
      -- Mandatory class+subject pool filtering (review must-fix). Class
      -- filter applies only to Class 1-12 exams; Admission/Other/blank draw
      -- from the feeder-class pool. Subject filter applies whenever set.
      and (coalesce(v_exam.class_name,'') !~ '^Class [0-9]+$' or q.class_name = v_exam.class_name)
      and (coalesce(v_exam.subject,'') = '' or q.subject = v_exam.subject)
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

create or replace function public.build_result_json(p_attempt public.exam_attempts)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_exam public.exams; v_student public.students; v_review jsonb;
  v_total_marks numeric; v_obtained numeric; v_pct numeric;
begin
  if p_attempt.status <> 'submitted' then raise exception 'Result is available only after submission'; end if;
  select * into v_exam from public.exams where id = p_attempt.exam_id;
  select * into v_student from public.students where id = p_attempt.student_id;
  -- Marks distribution + negative marking, recomputed from server-scored counts
  -- so pre-migration attempts display consistently too. Defaults (1 / 0)
  -- reproduce the old obtained=correct behaviour exactly.
  v_total_marks := (coalesce(p_attempt.correct_count,0) + coalesce(p_attempt.incorrect_count,0)
                    + coalesce(p_attempt.unanswered_count,0)) * coalesce(v_exam.marks_per_question, 1);
  v_obtained := greatest(0, coalesce(p_attempt.correct_count,0) * coalesce(v_exam.marks_per_question, 1)
                    - coalesce(p_attempt.incorrect_count,0) * coalesce(v_exam.negative_mark, 0));
  v_pct := case when v_total_marks > 0 then round(v_obtained * 100.0 / v_total_marks, 1) else 0 end;
  -- Result publication: students only; teachers always see the full result.
  if not public.is_teacher() and coalesce(v_exam.result_mode, 'immediate') = 'hidden' then
    return jsonb_build_object(
      'attemptId', p_attempt.id, 'examId', v_exam.id, 'examTitle', v_exam.title,
      'studentExamId', v_student.exam_id, 'studentName', v_student.display_name,
      'submittedAt', p_attempt.submitted_at, 'durationSeconds', null,
      'totalMarks', 0, 'obtainedMarks', 0, 'percentage', 0,
      'correct', 0, 'incorrect', 0, 'unanswered', 0, 'translationCount', 0,
      'unitBreakdown', '[]'::jsonb, 'difficultyBreakdown', '[]'::jsonb, 'weakTopics', '[]'::jsonb,
      'resultHidden', true, 'serverMarksApplied', true, 'review', '[]'::jsonb);
  end if;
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
    'submittedAt', p_attempt.submitted_at, 'durationSeconds', case when p_attempt.submitted_at is null then null else greatest(0, floor(extract(epoch from (p_attempt.submitted_at - p_attempt.started_at)))::int) end, 'totalMarks', v_total_marks, 'obtainedMarks', v_obtained, 'percentage', v_pct,
    'marksPerQuestion', coalesce(v_exam.marks_per_question, 1), 'negativeMark', coalesce(v_exam.negative_mark, 0),
    'passPercentage', v_exam.pass_percentage,
    'passed', case when v_exam.pass_percentage is null then null else v_pct >= v_exam.pass_percentage end,
    'serverMarksApplied', true,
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
    'review', case when not public.is_teacher() and coalesce(v_exam.result_mode,'immediate') = 'score-only'
                   then '[]'::jsonb else v_review end);
end $$;

create or replace function public.submit_attempt(p_attempt_id uuid, p_answers jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_attempt public.exam_attempts; v_exam public.exams; v_total int; v_correct int; v_unanswered int;
  v_total_marks numeric; v_obtained numeric;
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

  select * into v_exam from public.exams where id = v_attempt.exam_id;
  v_total_marks := v_total * coalesce(v_exam.marks_per_question, 1);
  v_obtained := greatest(0, v_correct * coalesce(v_exam.marks_per_question, 1)
                    - (v_total - v_correct - v_unanswered) * coalesce(v_exam.negative_mark, 0));
  update public.exam_attempts set
    status = 'submitted', submitted_at = now(), total_marks = v_total_marks,
    obtained_marks = v_obtained,
    percentage = case when v_total_marks > 0 then round(v_obtained * 100.0 / v_total_marks, 1) else 0 end,
    correct_count = v_correct, unanswered_count = v_unanswered,
    incorrect_count = v_total - v_correct - v_unanswered
  where id = p_attempt_id
  returning * into v_attempt;

  return public.build_result_json(v_attempt);
end $$;
