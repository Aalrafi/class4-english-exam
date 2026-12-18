# Must-fix runbook — other-AI review 2026-12-18 (7.4/10)

Rafi confirmed 2026-12-18: do everything now, no need to wait for Wafi's
19 Dec exam; his exam can be dropped/rebuilt later if needed. Still: do not
delete student data or the question bank unnecessarily.

## Already deployed in frontend v3.0.1 (no DB change)
- PWA manifest/icon paths use `%BASE_URL%` (correct under `/class4-english-exam/`).
- Icon rebranded navy `#0f2a4a` / white to match UI (was purple serif).
- Hind Siliguri + Noto Sans Bengali actually loaded from Google Fonts.
- `<html lang="bn">` for students/login, switches to `en` for teacher session.
- Open Graph + Twitter meta added.
- Question save dual-writes `class_name`/`subject` columns with pre-migration
  fallback; teacher pool count now also filters by class.

## Run migration 0004 NOW (Supabase SQL editor, project krjgwfaqivowahtjkjmx)
1. Backup first (see Backup below) — at minimum export these tables from
   Table Editor → Export CSV: `questions`, `question_options`, `exams`,
   `exam_units`, `exam_assignments`, `students`, `exam_attempts`,
   `student_answers`, `profiles`. Keep the CSVs outside the public repo
   (they contain answer keys — never commit them).
2. Pre-check counts (SQL editor):
   ```sql
   select count(*) as questions,
     count(*) filter (where topic like '[%|%]%') as tagged,
     count(*) filter (where topic not like '[%|%]%' and unit between 1 and 18) as legacy_class4_english
   from public.questions;
   select title, status, question_count from public.exams order by created_at;
   ```
   Expected today: 130 questions, legacy untagged are the Class 4 English
   Units 1–18 bank (migration tags them Class 4 / English). If any untagged
   question is NOT Class 4 English, tag its topic `[Class|Subject] ...` first.
3. Paste the whole of `supabase/migrations/0004_all_in_one_exam_platform.sql`
   into the SQL editor and Run. It is additive/idempotent-ish (add column if
   not exists, create or replace functions, backfills). It enforces server-side:
   schedule window, negative marking + marks, result publication
   (hidden/score-only), and mandatory class+subject question-pool filtering
   (class filter only for Class 1–12 exams; Admission draws from feeder pool;
   subject filter whenever set; untagged questions excluded fail-safe).
4. Verify after run:
   ```sql
   select class_name, subject, count(*) from public.questions group by 1,2;
   select title, category, class_name, subject, result_mode from public.exams;
   ```
5. Live test with TRY01 only (never start Wafi's attempt to test): log in,
   start Try Exam, submit, confirm result shows server marks
   (`serverMarksApplied`), then check teacher view still lists Wafi's
   Admission Model Test (30Q) and Practice Exam 1 (100Q). If Wafi's exams
   break, rebuild/reassign them per Rafi's permission; do not delete students
   or the bank.
6. After migration verified: remove client-side `adjustResult()` fallback in
   `src/App.tsx` (server is then the only scorer; frontend displays server
   result verbatim) and redeploy. Until migration runs, `adjustResult` is a
   no-op when `serverMarksApplied` is true, so there is no double-counting.

## PIN hardening
- New students: use 8-digit randomly generated PINs (not 6). Existing PINs
  keep working; rotate Wafi/TRY01 only if Rafi asks (he must re-share them).
- Supabase Dashboard → Authentication → Rate Limits: confirm sign-in rate
  limits are on (default) and tighten if available on free tier; consider
  enabling CAPTCHA (hCaptcha/Turnstile) on auth if brute force is a concern —
  note CAPTCHA adds friction for young students, so Rafi's call.
- Teacher can already deactivate a student (`students.is_active`); PIN reset
  = teacher sets a new PIN via create-student/admin flow. Never put PINs in
  URLs, logs, repo, or memory.

## Backup plan (free tier has no automatic DB backups)
- Before every migration and before any big exam: export the tables listed
  above to CSV, store privately (not in public GitHub repo — answer keys).
- Weekly: same export, keep last 4. A scheduled export needs the service-role
  key server-side (Edge Function / cron with secret) — do not put that key in
  the frontend or repo. Simplest safe start: manual export by Fiona/Rafi via
  dashboard; automate later with a Supabase Edge Function + scheduled trigger
  writing to a private storage bucket.
- Question bank source JSON stays gitignored/local; keep a second private copy.

## Hosting note (review flagged GitHub Pages policy)
- Fine for Rafi's own students now. If this becomes a paid/multi-school SaaS,
  move the static frontend to Cloudflare Pages (backend unchanged).

## Roadmap — should-add later, in this order (not built now)
1. Configurable retakes (practice/mock unlimited or capped; formal 1 attempt).
2. Matching + Short Answer question types, then manual marking.
3. Weak-topic analysis minimum sample (≥3 questions before calling weak).
4. PDF/CSV result export; class/subject reports; bulk student import.
5. Nice-to-have: per-question marks, certificates, progress history,
   timetable, question images. Skip: webcam proctoring, leaderboard, social.
