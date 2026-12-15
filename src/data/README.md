# Question data — read before committing

- `sample-questions.json` — tiny **invented** sample set (committed). Used by
  the local demo when no private bank file exists, e.g. in a public clone.
  It is not part of the real Units 11–18 bank.
- `questions-units-11-18.json` — the **real bank with answers/explanations**.
  This file is **gitignored and must never be committed or published**: the
  GitHub Pages repo is public, so students could read every answer key.
  It exists only on the teacher's machine, where a local demo run
  (`VITE_ENABLE_LOCAL_DEMO=true`) and the seed generator can use it.
  Production builds never include it (see `vite.config.ts`).

If you cloned this repo and the real file is missing, that is expected —
the demo runs on the sample set, and real questions are loaded into
Supabase privately (see `supabase/README.md`).
