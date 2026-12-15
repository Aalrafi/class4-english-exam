# Supabase — private seed handling

Committed (safe for the public repo): `migrations/` (schema + RLS/RPCs, no
question content) and `functions/` (create-student Edge Function).

**Never committed (gitignored, teacher's machine only):**

- `questions-units-11-18.json` — real bank incl. answers/explanations
- `seed.sql` / `seed-*.sql` — generated from that JSON
  (`npm run seed:sql`, see `scripts/generate-seed.mjs`)

Apply the seed **privately**: Supabase dashboard → SQL Editor → paste/run
`seed.sql` there after the two migrations. Do not paste it into GitHub,
issues, or chat. If `seed.sql` is missing in your clone, that is expected —
regenerate it locally from the private JSON, or import questions through
the teacher dashboard instead.
