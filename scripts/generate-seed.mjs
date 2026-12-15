// Generates supabase/seed.sql from supabase/questions-units-11-18.json
// Usage: npm run seed:sql   (also works for a future Units 1-10 JSON with the same shape:
// node scripts/generate-seed.mjs path/to/questions.json path/to/out.sql)
// PRIVATE: input JSON and output SQL contain answer keys. Both are
// gitignored — never commit or publish them (public GitHub Pages repo).
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
const inPath = process.argv[2] ?? 'supabase/questions-units-11-18.json'
const outPath = process.argv[3] ?? 'supabase/seed.sql'
if (!existsSync(inPath)) {
  console.error(`Private question file not found: ${inPath}`)
  console.error('It is intentionally not in the public repo (it contains answer keys).')
  console.error('Run this on the teacher machine where the private JSON exists, or import via the teacher dashboard.')
  process.exit(1)
}
const bank = JSON.parse(readFileSync(inPath, 'utf8'))
const esc = (s) => `'${String(s ?? '').replace(/'/g, "''")}'`
const lines = [
  '-- Seed questions generated from ' + inPath + ` (${bank.length} questions). Idempotent: safe to re-run.`,
  '-- Run AFTER 0001_schema.sql and 0002_rls_and_rpc.sql, as the postgres/service role in the SQL editor.',
  'begin;',
]
for (const q of bank) {
  const unit = q.unit ?? q.u
  const sourceId = q.sourceId ?? q.id ?? 'null'
  lines.push(
    `insert into public.questions (source_id, unit, level, type, topic, prompt_en, prompt_bn, answer_text, explanation_bn) ` +
    `values (${sourceId}, ${unit}, ${esc(q.level)}, ${esc(q.type)}, ${esc(q.topic)}, ${esc(q.en)}, ${esc(q.bn)}, ${esc(q.answer)}, ${esc(q.explanation)}) ` +
    `on conflict (unit, source_id) where source_id is not null do update set level=excluded.level, type=excluded.type, topic=excluded.topic, prompt_en=excluded.prompt_en, prompt_bn=excluded.prompt_bn, answer_text=excluded.answer_text, explanation_bn=excluded.explanation_bn;`
  )
  if (q.type === 'MCQ' && Array.isArray(q.options)) {
    q.options.forEach((opt, i) => {
      const label = 'ABCD'[i]
      lines.push(
        `insert into public.question_options (question_id, label, option_text, sort_order, is_correct) ` +
        `select id, ${esc(label)}, ${esc(opt)}, ${i}, ${label === q.answer} from public.questions where unit=${unit} and source_id=${sourceId} ` +
        `on conflict (question_id, label) do update set option_text=excluded.option_text, sort_order=excluded.sort_order, is_correct=excluded.is_correct;`
      )
    })
  }
}
lines.push('commit;', `select unit, count(*) from public.questions group by unit order by unit;`, '')
writeFileSync(outPath, lines.join('\n'))
console.log(`Wrote ${outPath} with ${bank.length} questions`)
