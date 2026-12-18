# Exam Portal — All-in-One Digital Examination & Assessment Platform

Year-round examination platform for schools, teachers, students and independent
organizers (Bangladesh-focused, Bangla student UI). **Not admission-only** —
four examination categories, each with its own types:

- **Academic:** Class / Weekly / Monthly / Midterm / Half-Yearly / Semester / Annual-Final
- **Admission & Competitive:** School / College / University Admission, Scholarship, Recruitment Practice
- **Practice & Preparation:** Chapter-wise / Unit-wise / Subject-wise / Model / Full Syllabus Mock / Revision
- **Skill & Diagnostic:** English Grammar, Vocabulary, Reading Comprehension, Language Proficiency, General Knowledge, Diagnostic

Per-exam configuration (teacher dashboard, no design change needed): category +
type, class/grade, subject, chapter, title + instructions, question types,
marks per question, negative marking (optional), pass percentage, duration,
schedule window (opens/closes), result publication (immediate / score-only /
hidden until published), and student access (assignment). A 10-question weekly
test and a full annual examination use the same flow.

Config is stored in `exams.description` as an `[[EXAMCFG:{...}]]` tag, so no
migration is required and old exams keep working. Optional migration
`supabase/migrations/0004_all_in_one_exam_platform.sql` mirrors the fields into
columns and makes the server RPCs enforce schedule, negative marking and
result publication; defaults preserve previous behaviour exactly.

Originally built for Class 4 English admission preparation (NCTB Units 1–18);
that bank and its exams remain live and unchanged.

- **Student:** logs in with Exam ID + PIN, takes assigned exams, taps
  “বাংলা দেখাও” for a Bengali translation (usage is logged for the teacher),
  gets an instant score with unit/difficulty breakdown, weak topics, and a
  per-question review with Bengali explanations. Reports can be shared on
  WhatsApp, copied, or printed.
- **Teacher:** creates/publishes/archives exams (units, question count,
  Medium/Hard, question types, timer, randomization, student assignment),
  manages the question bank (add/edit, JSON import), creates student accounts,
  and sees submissions, student history, unit performance, weak topics and
  translation usage.

**Question bank status:** Units **11–18 (100 questions)** are imported exactly
as provided (52 Medium / 48 Hard; MCQ 52, Fill in the blank 36, Sentence
correction 7, Sentence ordering 4, True/False 1 — every question with Bengali
translation + explanation). Units 1–5 and 6–10 were **not provided yet**; import
them later from the teacher dashboard (Questions → Import JSON) or with the
seed generator below. No questions were invented for Units 1–10.

## Stack & free-tier limits (checked 2026-12-15)

| Piece | Choice | Free tier |
|---|---|---|
| Frontend | React + TypeScript + Vite + Tailwind CSS, PWA | — |
| Hosting (primary) | **GitHub Pages** (repo `class4-english-exam` → `https://abdullahrafi248.github.io/class4-english-exam/`) | Free for public repos; ~100 GB/month soft bandwidth, 1 GB site, 10 builds/hour soft limit; no payment card |
| Backend | **Supabase** (Postgres + Auth + RLS + Edge Functions) | 500 MB database, 50,000 monthly active users, 2 active projects, 500K Edge Function invocations/month; **project pauses after ~1 week of inactivity** (one click to unpause in the dashboard; regular student use prevents it); **no automatic backups** on free tier |
| Hosting (alternative) | Cloudflare Pages | Unlimited static bandwidth, 500 builds/month, no card. Documented as alternative only — GitHub Pages was chosen because Rafi already has a GitHub account, so it needs the least involvement from him |

Ongoing cost target: **৳0**. Avoid adding paid services. Because free Supabase
has no automatic backups, export data regularly (see “Backups” below).

## Architecture & security model

```
Student/Teacher phone browser (PWA, GitHub Pages)
        │  HTTPS, publishable key only
        ▼
Supabase Auth ── profiles (role: teacher|student — never trusted from client)
Supabase Postgres + Row-Level Security on every table
  students · exams · exam_units · questions · question_options
  exam_assignments · exam_attempts · student_answers · translation_logs
  results (view over submitted attempts)
Security-definer RPCs: start_attempt / get_attempt_paper / save_answer /
  log_translation / submit_attempt / get_result
Edge Function create-student (service_role stays server-side)
```

- **Student login:** Exam ID + PIN. Internally the PIN is the Supabase Auth
  password for a synthetic account `examid@students.invalid` (not a real
  mailbox). PINs are hashed by Supabase Auth — never stored in plain text.
  Minimum 6 digits, enforced when the teacher creates/resets an account.
  Teacher login is normal email + password.
- **Answer keys never reach students before submission.** `questions` and
  `question_options` have teacher-only RLS policies — students have *no* direct
  read access. A student only receives an exam paper from `start_attempt`
  (questions + shuffled options, **no answers/explanations**). Question order
  and MCQ option order are randomized per attempt and stored server-side, so a
  refresh resumes the identical paper.
- **Server-side scoring:** `submit_attempt` validates ownership, rejects
  resubmission (plus a unique index allows only one submitted attempt per
  student per exam), enforces the timer (60-second network grace), normalizes
  text answers (case/punctuation/spacing tolerant), maps shuffled MCQ labels
  back to the original answer, computes score + breakdowns, and locks answers.
  Explanations are returned only after submission (`get_result`).
- **Translation logging:** first reveal per question is recorded with a
  timestamp in `translation_logs`; teachers see counts per submission/report.
- **Offline safety:** answers autosave to the phone immediately and sync to
  Supabase when online; refresh/crash recovery restores the in-progress
  attempt. Submission sends all answers again, so an offline gap cannot lose
  work (internet is still needed at the moment of final submission).
- **Public repo contains NO answer keys.** GitHub Pages free hosting needs a
  public repo, so the real bank and generated seed are **gitignored private
  files** (`src/data/questions-units-11-18.json`,
  `supabase/questions-units-11-18.json`, `supabase/seed.sql`) that live only
  on the teacher's machine and are applied privately via the Supabase SQL
  editor. The production bundle is verified answer-free: demo code is
  dynamically imported only in an explicit demo build, and a build-time
  plugin (`vite.config.ts`) substitutes a tiny invented sample set for the
  real bank in every non-demo build. CI also fails if a private answer file
  ever appears in the checkout. Never publish a `VITE_ENABLE_LOCAL_DEMO=true`
  build — that local build intentionally contains the bank for UI testing.
- **Secrets:** the frontend only uses `VITE_SUPABASE_URL` +
  `VITE_SUPABASE_PUBLISHABLE_KEY`. The publishable key is safe to expose
  *only because RLS is enabled*. The `service_role`/secret key must never be
  put in frontend code, env vars, or the GitHub repo.

### Anti-cheat honesty

A browser exam **cannot fully prevent cheating**: a student could use a second
device, take screenshots, or get help from another person. This platform
reduces easy cheating (per-student randomized questions/options, optional
timer, one submission only, server-side scoring, translation-use logs,
timestamps) but it is a practice/admission-preparation tool, not a proctored
exam system. Treat unusually perfect scores with common sense.

## Local development & demo mode

```bash
npm install
cp .env.example .env   # sets VITE_ENABLE_LOCAL_DEMO=true for local testing
npm run dev
npm test               # unit tests: normalization, scoring, report, import, seed counts
npm run build
```

**Local demo mode** is strictly opt-in (`VITE_ENABLE_LOCAL_DEMO=true`); it
never turns itself on just because Supabase vars are missing. On the
teacher's machine, where the private bank file exists, it runs the full
student/teacher UI against the real 100 questions (localStorage, two seeded
demo submissions). In a public clone without the private file it gracefully
uses a tiny **invented sample set** (clearly labelled, not real questions).
It is **explicitly labelled DEMO, is not secure, and must be disabled in
production** (`VITE_ENABLE_LOCAL_DEMO=false` — the GitHub Pages workflow
already does this; a demo build must never be published).

Demo accounts (local testing only):

| Role | Login | Password/PIN |
|---|---|---|
| Student | Exam ID `S1001` (also `S1002`) | PIN `123456` |
| Teacher | `teacher@demo.local` | `teacher123` |

## Production setup (Supabase + GitHub Pages)

### 1. Create the Supabase project
1. Sign in at supabase.com **with GitHub** (least involvement — same account).
2. New project (free tier), pick a region near Bangladesh (e.g. Singapore),
   set a strong database password and store it in a password manager —
   **never paste it into chat or the repo**.
3. Project Settings → API: copy the **Project URL** and **publishable key**
   (older projects: “anon” key). These two values are safe for the frontend.

### 2. Create the database
In the Supabase dashboard → SQL Editor, run in order:
1. `supabase/migrations/0001_schema.sql`
2. `supabase/migrations/0002_rls_and_rpc.sql`
3. `supabase/seed.sql` (the 100 Units 11–18 questions; safe to re-run).
   This file is **private and gitignored** — it is not in the public repo.
   Run it from the teacher's machine / paste it only into the Supabase SQL
   editor, never into GitHub or chat. See `supabase/README.md`.

(Or with the Supabase CLI: `supabase link` then `supabase db push`, then run
`seed.sql` in the SQL editor.)

### 3. Create the first teacher
1. Authentication → Users → Add user: teacher email + strong password
   (tick “Auto Confirm User”).
2. SQL Editor — replace the email, then run:
   ```sql
   insert into public.profiles (id, role, display_name)
   select id, 'teacher', 'Teacher' from auth.users where email = 'teacher@example.com'
   on conflict (id) do update set role = 'teacher';
   insert into public.teachers (profile_id, display_name)
   select id, 'Teacher' from auth.users where email = 'teacher@example.com'
   on conflict (profile_id) do nothing;
   ```
3. Authentication → Providers → Email: consider disabling public sign-ups
   (“Allow new users to sign up” off) so only teacher-created accounts exist.

### 4. Deploy the create-student Edge Function
Student accounts are created server-side so the service_role key never reaches
the browser:
```bash
supabase functions deploy create-student
```
(`SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` are provided
to Edge Functions automatically.) Without this function, teacher login and
exams still work, but creating/resetting student PINs from the dashboard will
show an error.

### 5. Deploy the frontend to GitHub Pages
1. Create a public GitHub repo named **`class4-english-exam`** and push this
   project to `main`. Before pushing, run `git status` and confirm the
   private answer files are **not** listed (they are gitignored); the repo
   must contain no real questions/answers/explanations.
2. Repo → Settings → Secrets and variables → Actions → **Variables**: add
   `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`.
3. Repo → Settings → Pages → Source: **GitHub Actions**.
4. Push (or run the workflow manually). `.github/workflows/deploy-pages.yml`
   runs tests, builds with `VITE_BASE_PATH=/class4-english-exam/` and demo
   mode **off**, copies `index.html` to `404.html` (SPA fallback), and deploys.
5. Site: `https://abdullahrafi248.github.io/class4-english-exam/` — students
   can “Add to Home Screen” to install it as a PWA. No app install required.

Local production build check:
```bash
VITE_BASE_PATH=/class4-english-exam/ VITE_ENABLE_LOCAL_DEMO=false \
VITE_SUPABASE_URL=... VITE_SUPABASE_PUBLISHABLE_KEY=... npm run build
```

**Cloudflare Pages alternative:** connect the same repo, build command
`npm run build`, output `dist`, env vars as above with `VITE_BASE_PATH=/`
(Cloudflare serves at the domain root), demo mode off.

### 6. First real use
Teacher logs in → Students → create each student (Exam ID + 6+ digit PIN) →
Exams → create/publish an exam and assign students → share the site link +
Exam ID/PIN with each student privately (not in a public group).

## Importing Units 1–10 (when the banks are provided)

JSON shape (same as the private `supabase/questions-units-11-18.json`):
```json
[{ "sourceId": 1, "unit": 1, "level": "Medium", "type": "MCQ", "topic": "…",
   "en": "…", "bn": "…", "answer": "B", "explanation": "…",
   "options": ["…", "…", "…", "…"] }]
```
`type` ∈ MCQ / Fill in the blank / Sentence correction / Sentence ordering /
True/False; MCQ `answer` is the correct letter A–D, other types use the exact
correct text (marking is case/punctuation tolerant). Import via the teacher
dashboard (Questions → Import JSON, with validation preview), or generate SQL:
```bash
node scripts/generate-seed.mjs path/to/questions-units-1-5.json supabase/seed-units-1-5.sql
```
then run the generated file in the SQL editor. Generated seed SQL and the
source JSON contain answer keys — both are gitignored; keep them private.

## Backups (free tier has none — do this regularly)

- Supabase dashboard → Database → Backups shows free-tier status; for a manual
  export use Table Editor → export CSV per table, or `pg_dump` with the
  connection string from Project Settings → Database.
- At minimum, export `students`, `exams`, `exam_attempts`, `student_answers`
  and `translation_logs` monthly, and keep `supabase/seed.sql` + the private
  question JSON backed up **privately** (e.g. encrypted drive/USB) — never in
  the public repo, since they contain every answer key.
- If the project pauses after ~1 week without use, open the Supabase dashboard
  and click **Restore/Unpause**; data is kept. Regular student practice avoids
  pausing entirely.

## Project layout

```
src/App.tsx                 all screens (login, student, exam, result, teacher)
src/components/ui.tsx       shared UI primitives
src/lib/                    types, normalization, scoring, report, demo store,
                            question-import validation, Supabase client
src/data/                   sample-questions.json (invented, committed) +
                            questions-units-11-18.json (real bank, GITIGNORED)
supabase/migrations/        0001 schema · 0002 RLS + RPCs
supabase/seed.sql           generated seed (npm run seed:sql) — GITIGNORED,
                            applied privately via SQL editor
supabase/functions/         create-student Edge Function
scripts/generate-seed.mjs   JSON → seed SQL generator
tests/scoring.test.ts       unit tests
.github/workflows/          GitHub Pages deploy
```
