-- Class 4 English Exam Portal — schema
-- Run in Supabase SQL editor (or supabase db push). Then 0002, then seed.sql.
create extension if not exists pgcrypto;

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  role text not null check (role in ('teacher','student')),
  display_name text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.teachers (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null unique references public.profiles(id) on delete cascade,
  display_name text not null default '',
  created_at timestamptz not null default now()
);

create table public.students (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null unique references public.profiles(id) on delete cascade,
  exam_id text not null unique check (exam_id ~ '^[A-Za-z0-9][A-Za-z0-9_-]{2,31}$'),
  display_name text not null default '',
  class_name text not null default 'Class 4',
  is_active boolean not null default true,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index students_exam_id_idx on public.students (lower(exam_id));

create table public.exams (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  description text not null default '',
  status text not null default 'draft' check (status in ('draft','published','archived')),
  question_count int not null default 20 check (question_count between 1 and 200),
  difficulties text[] not null default array['Medium','Hard'],
  question_types text[] not null default array['MCQ','Fill in the blank','Sentence correction','Sentence ordering','True/False'],
  time_limit_minutes int check (time_limit_minutes is null or time_limit_minutes between 1 and 600),
  randomize_questions boolean not null default true,
  randomize_options boolean not null default true,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.exam_units (
  exam_id uuid not null references public.exams(id) on delete cascade,
  unit int not null check (unit between 1 and 18),
  primary key (exam_id, unit)
);

create table public.questions (
  id uuid primary key default gen_random_uuid(),
  source_id int,
  unit int not null check (unit between 1 and 18),
  level text not null check (level in ('Medium','Hard')),
  type text not null check (type in ('MCQ','Fill in the blank','Sentence correction','Sentence ordering','True/False')),
  topic text not null default 'General',
  prompt_en text not null,
  prompt_bn text not null default '',
  -- MCQ: original correct label 'A'..'D'. Others: correct text. TEACHER-ONLY table (RLS).
  answer_text text not null,
  explanation_bn text not null default '',
  is_active boolean not null default true,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index questions_filter_idx on public.questions (unit, level, type) where is_active;
create unique index questions_source_uidx on public.questions (unit, source_id) where source_id is not null;

create table public.question_options (
  id uuid primary key default gen_random_uuid(),
  question_id uuid not null references public.questions(id) on delete cascade,
  label text not null check (label in ('A','B','C','D')),
  option_text text not null,
  sort_order int not null default 0,
  is_correct boolean not null default false,
  unique (question_id, label)
);
create index question_options_q_idx on public.question_options (question_id);

create table public.exam_assignments (
  exam_id uuid not null references public.exams(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete cascade,
  assigned_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  primary key (exam_id, student_id)
);
create index exam_assignments_student_idx on public.exam_assignments (student_id);

create table public.exam_attempts (
  id uuid primary key default gen_random_uuid(),
  exam_id uuid not null references public.exams(id) on delete restrict,
  student_id uuid not null references public.students(id) on delete restrict,
  status text not null default 'in_progress' check (status in ('in_progress','submitted','expired')),
  -- Selected questions + displayed option order. Contains NO answers/explanations.
  paper jsonb not null default '[]'::jsonb,
  started_at timestamptz not null default now(),
  expires_at timestamptz,
  submitted_at timestamptz,
  total_marks int,
  obtained_marks int,
  percentage numeric(5,1),
  correct_count int,
  incorrect_count int,
  unanswered_count int,
  created_at timestamptz not null default now()
);
create index exam_attempts_student_idx on public.exam_attempts (student_id, started_at desc);
create index exam_attempts_exam_idx on public.exam_attempts (exam_id, submitted_at desc);
-- One submitted attempt per student per exam (prevents repeated-submission abuse).
create unique index exam_attempts_one_submitted_uidx
  on public.exam_attempts (exam_id, student_id) where status = 'submitted';
create unique index exam_attempts_one_inprogress_uidx
  on public.exam_attempts (exam_id, student_id) where status = 'in_progress';

create table public.student_answers (
  id uuid primary key default gen_random_uuid(),
  attempt_id uuid not null references public.exam_attempts(id) on delete cascade,
  question_id uuid not null references public.questions(id) on delete restrict,
  position int not null,
  answer_text text not null default '',
  is_correct boolean, -- null until server-side scoring at submission
  answered_at timestamptz not null default now(),
  unique (attempt_id, question_id)
);
create index student_answers_attempt_idx on public.student_answers (attempt_id);

create table public.translation_logs (
  id uuid primary key default gen_random_uuid(),
  attempt_id uuid not null references public.exam_attempts(id) on delete cascade,
  question_id uuid not null references public.questions(id) on delete restrict,
  student_id uuid not null references public.students(id) on delete cascade,
  revealed_at timestamptz not null default now(),
  unique (attempt_id, question_id) -- first reveal per question is what matters
);
create index translation_logs_attempt_idx on public.translation_logs (attempt_id);

-- Results are derived from submitted attempts (single source of truth).
create view public.results with (security_invoker = true) as
select a.id as attempt_id, a.exam_id, e.title as exam_title, a.student_id,
       s.exam_id as student_exam_id, s.display_name as student_name,
       a.submitted_at, a.total_marks, a.obtained_marks, a.percentage,
       a.correct_count, a.incorrect_count, a.unanswered_count
from public.exam_attempts a
join public.exams e on e.id = a.exam_id
join public.students s on s.id = a.student_id
where a.status = 'submitted';

create or replace function public.touch_updated_at() returns trigger
language plpgsql as $$ begin new.updated_at = now(); return new; end $$;
create trigger profiles_touch before update on public.profiles for each row execute function public.touch_updated_at();
create trigger students_touch before update on public.students for each row execute function public.touch_updated_at();
create trigger exams_touch before update on public.exams for each row execute function public.touch_updated_at();
create trigger questions_touch before update on public.questions for each row execute function public.touch_updated_at();
