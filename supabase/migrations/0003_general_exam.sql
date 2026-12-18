-- General exam portal (additive only; safe to run later, old data untouched).
-- Frontend v2.0 already works without this via [Class|Subject] tags.
alter table public.exams add column if not exists class_name text not null default '';
alter table public.exams add column if not exists subject text not null default '';
alter table public.questions add column if not exists class_name text not null default '';
alter table public.questions add column if not exists subject text not null default '';
