# Build Report — Class 4 English Exam Portal v0.1.1

Date: 2026-12-15 · Status: **built locally, NOT deployed, NOT phone-tested.**
No accounts/repos were created and nothing was published; parent handles
GitHub/Supabase setup after Rafi's approval (GitHub Pages + Supabase route
approved by Rafi; repo name `class4-english-exam`).

## v0.1.1 security fix — answer-key leak (before publishing)

Parent review found the demo store statically imported the full bank, so a
production bundle / public GitHub repo could expose every answer. Fixed:

- **Demo strictly opt-in:** `demoEnabled` is only `VITE_ENABLE_LOCAL_DEMO=true`
  (no longer auto-on when Supabase vars are missing).
- **Dynamic import:** `App.tsx` lazy-loads `demoStore` only inside a literal
  demo-env branch; production builds tree-shake it out entirely (no demo
  chunk in `dist/`). Demo types moved to `types.ts` (type-only, erased).
- **Build-time bank stripping:** `vite.config.ts` plugin serves the real bank
  to the demo store only for a local demo/test run when the private file
  exists; every other build gets `src/data/sample-questions.json` (8 invented
  sample questions, clearly labelled, not from Units 11–18). Public-clone
  demo adapts to one sample exam; cached demo DBs are source-tagged (v2 key)
  so sample/real caches can never mix, and the old v1 cache is purged.
- **Public-repo safety:** `.gitignore` now excludes `supabase/seed.sql`,
  `supabase/seed-*.sql`, `supabase/questions-*.json`,
  `src/data/questions-*.json`, `private/`, and `*.zip`. Placeholder notes in
  `src/data/README.md` + `supabase/README.md`: seed is applied privately via
  the Supabase SQL editor, never committed. CI fails if a private answer
  file appears in the checkout. Test fixtures no longer contain real
  answers/topics. The old v0.1.0 zip (which contained the bank) was deleted;
  the v0.1.1 zip excludes all answer-bearing files. Private bank/seed files
  remain on local disk for Supabase seeding (md5-verified unchanged).

### v0.1.1 verification evidence

- `npm test` (private bank present): **6 passed, 1 skipped** (sample-fallback
  test skipped; real-bank distribution test ran).
- Public-clone simulation (all 3 private files temporarily moved aside, then
  restored md5-identical): `npm test` **6 passed, 1 skipped** (distribution
  test skipped, sample test ran) and production build **passes** — CI-safe
  without the gitignored files.
- Production build `VITE_ENABLE_LOCAL_DEMO=false
  VITE_BASE_PATH=/class4-english-exam/ npm run build`: passes, single JS
  chunk 200.40 kB (gzip 61.03 kB), **no demo chunk**. Grep of all `dist/`
  files against the entire bank: prompts **0/100**, Bengali **0/100**,
  explanations **0/100**, options ≥12 chars **0/108**, text answers ≥6 chars
  **0/24**; spot checks (first prompt/option/explanation) 0; sample prompts
  0/8; demo credentials/store strings 0. (Generic one-word options like
  "have"/"First" occur in normal UI text and are not question content.)
- Local demo still works: explicit `VITE_ENABLE_LOCAL_DEMO=true` build emits
  a separate demo chunk containing the real bank when the private file is
  present, and only the invented sample set when it is absent (real prompt
  hits 0). **Never publish a demo build.**
- Public-file audit: every non-gitignored project file grepped against all
  bank prompts/Bengali/explanations/distinctive options — **0 hits**.

## What was built (~/workspace/class4-english-exam-portal/)

- **Question bank:** extracted `const bank` from the provided Units 11–18 HTML
  exactly (wording/answers/Bengali/explanations preserved) into
  `src/data/questions-units-11-18.json` + `supabase/questions-units-11-18.json`,
  with `scripts/generate-seed.mjs` generating idempotent `supabase/seed.sql`.
  Units 1–10 were not provided — JSON import (dashboard + seed generator)
  supports them later; no questions invented.
- **Database/security:** `supabase/migrations/0001_schema.sql` (profiles,
  teachers, students, exams, exam_units, questions, question_options,
  exam_assignments, exam_attempts, student_answers, translation_logs, results
  view; FKs, indexes, unique Exam ID, one-submitted/one-in-progress attempt
  constraints) and `0002_rls_and_rpc.sql` (RLS on every table; questions/
  options teacher-only so answer keys cannot leak; security-definer RPCs
  start_attempt/get_attempt_paper/save_answer/log_translation/submit_attempt/
  get_result with per-attempt randomized question+option order stored
  server-side, timer + grace, tolerant text normalization, locked submission).
  `supabase/functions/create-student/` Edge Function creates/resets student
  accounts with service_role server-side only (teacher-verified).
- **Frontend:** React+TS+Vite+Tailwind, mobile-first, PWA manifest + service
  worker (scope-relative, works under `/class4-english-exam/`). Student
  Exam ID+PIN login, teacher email login, student dashboard, instructions,
  exam screen (progress, nav grid, prev/next, timer + auto-submit, Bengali
  button hidden by default + logged, autosave to phone + sync, refresh/offline
  recovery, submit confirmation with unanswered warning), result screen
  (score/%/correct/wrong/blank, unit + difficulty bars, weak topics, full
  review with Bengali explanations, WhatsApp/copy/print report), teacher
  dashboard (totals, recent activity, student search + per-student history,
  unit/weak-topic/translation analytics), exam management (create/edit/
  publish/archive, units/count/difficulty/types/timer/randomization/assign),
  question management (filter/add/edit/JSON import with validation preview),
  student management (create/reset PIN). Loading/empty/error/offline states;
  no dead buttons.
- **Demo mode:** clearly labelled local demo (real 100 questions locally,
  invented sample set in public clones; localStorage, seeded
  exams/students/submissions) for UI testing only; production workflow
  forces it off and the bundle is verified answer-free (see v0.1.1 above).
  Demo: S1001/123456, S1002/123456, teacher@demo.local/teacher123.
- **Deploy prep:** Vite base configurable (`VITE_BASE_PATH`, default `/`;
  workflow sets `/<repo>/`), SPA `404.html` fallback step, GitHub Actions
  Pages workflow using repo variables `VITE_SUPABASE_URL` /
  `VITE_SUPABASE_PUBLISHABLE_KEY`, tests run in CI. Cloudflare Pages kept as
  documented alternative in README only.
- **README.md:** architecture, security model, anti-cheat limitations,
  free-tier limits (checked 2026-12-15; Supabase pause-after-1-week +
  no-auto-backup risks and mitigations), step-by-step Supabase + GitHub Pages
  setup, first-teacher SQL, Units 1–10 import, backup advice.

## Verified

- Question extraction: **100 questions**; units 11:13, 12:12, 13:13, 14:12,
  15:12, 16:13, 17:12, 18:13; **52 Medium / 48 Hard**; MCQ 52, Fill 36,
  Correction 7, Ordering 4, True/False 1; all have Bengali + explanation;
  seed.sql contains 100 question inserts + 208 option inserts (52×4).
- `npm install` OK; `npm test` — **6/6 tests pass** (normalization, PIN/Exam
  ID validation, seed distribution, shuffled-MCQ scoring, report/WhatsApp,
  import validation).
- `VITE_BASE_PATH=/class4-english-exam/ npm run build` — **passes**
  (tsc + Vite; v0.1.1 production JS 200.40 kB / gzip 61.03 kB, demo chunk
  removed); built HTML references
  `/class4-english-exam/assets/…`, manifest and icon paths rewritten under the
  subpath; local static-server smoke test under `/class4-english-exam/`
  returned 200 for index, manifest and service worker.

## Not verified / honest limits

- SQL migrations, RPCs and the Edge Function were **not run against a live
  Supabase/Postgres** (none available locally) — they must be applied and
  smoke-tested on the real project (create teacher → create student → publish
  exam → student attempt → submit → result) before giving logins to students.
- Synthetic student email domain `students.invalid` follows the spec; if
  Supabase Auth rejects it at account creation, change the domain in
  `src/lib/normalize.ts` (`studentAuthEmail`) and the Edge Function together.
- Browser exams cannot fully prevent cheating (documented in README/UI copy
  terms); mitigations are randomization, timer, one submission, translation
  logs, server scoring.
- Teacher unit/weak-topic aggregate charts are computed from full results in
  demo mode; in Supabase mode the overview shows totals/recent/search and
  per-student full reports (unit/weak/translation detail inside each report).
  Aggregate SQL analytics can be added later if needed.

## Blocked on Rafi / parent (exact next steps)

1. **Supabase:** sign in via GitHub, create free project, run 0001 → 0002 →
   seed.sql, create first teacher (email needed) + profile SQL, deploy
   `create-student` Edge Function, copy Project URL + publishable key into
   GitHub repo variables (never paste secrets/passwords in chat).
2. **GitHub:** create public repo `class4-english-exam`, push this project
   (confirm `git status` does not list the gitignored private answer files),
   set Pages source = GitHub Actions, add the two repo variables, deploy →
   `https://abdullahrafi248.github.io/class4-english-exam/`.
3. **Content:** provide Units 1–5 and 6–10 question-bank files for import.
4. **Students:** provide student list / Exam IDs / PINs to create accounts.
5. **Testing:** one full real-device test (student login → exam → submit →
   WhatsApp report; teacher dashboard) before real use.

## Package

- Zip: `class4-english-exam-portal-v0.1.1.zip` (excludes node_modules/dist
  AND all private answer-bearing files — safe to share/publish; the private
  bank/seed stay only on local disk. SHA-256 appended below after packaging
  — the copy inside the zip predates that line).
- SHA-256: `dddc4e1d418da5fa8514c6640e41a5aeff274a6aee95b30d2179a8d25ba8e95c`
