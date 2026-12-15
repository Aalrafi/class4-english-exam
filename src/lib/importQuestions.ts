import type { Question } from './types'

export interface ImportResult { valid: Question[]; errors: string[] }
const LEVELS = ['Medium', 'Hard']
const TYPES = ['MCQ', 'Fill in the blank', 'Sentence correction', 'Sentence ordering', 'True/False']

/** Validate an imported question-bank JSON array (same shape as the seed file). */
export function validateQuestionImport(raw: unknown): ImportResult {
  const errors: string[] = []
  const valid: Question[] = []
  if (!Array.isArray(raw)) return { valid, errors: ['File must contain a JSON array of questions.'] }
  raw.forEach((item: any, i: number) => {
    const at = `Item ${i + 1}`
    const unit = Number(item?.unit ?? item?.u)
    const level = item?.level
    const type = item?.type
    const en = item?.en ?? item?.prompt_en
    const bn = item?.bn ?? item?.prompt_bn ?? ''
    const answer = item?.answer
    const explanation = item?.explanation ?? ''
    const topic = item?.topic ?? 'General'
    if (!Number.isInteger(unit) || unit < 1 || unit > 18) { errors.push(`${at}: unit must be 1–18.`); return }
    if (!LEVELS.includes(level)) { errors.push(`${at}: level must be Medium or Hard.`); return }
    if (!TYPES.includes(type)) { errors.push(`${at}: unknown type "${type}".`); return }
    if (!en || typeof en !== 'string') { errors.push(`${at}: missing English question (en).`); return }
    if (answer === undefined || answer === null || String(answer).trim() === '') { errors.push(`${at}: missing answer.`); return }
    let options: string[] | undefined
    if (type === 'MCQ') {
      options = item?.options
      if (!Array.isArray(options) || options.length !== 4 || options.some((o: any) => typeof o !== 'string' || !o.trim())) {
        errors.push(`${at}: MCQ needs exactly 4 text options.`); return
      }
      if (!['A', 'B', 'C', 'D'].includes(String(answer).trim().toUpperCase())) { errors.push(`${at}: MCQ answer must be A, B, C or D.`); return }
    }
    valid.push({
      id: `imp-${Date.now()}-${i}`, sourceId: typeof item?.sourceId === 'number' ? item.sourceId : (typeof item?.id === 'number' ? item.id : undefined),
      unit, level, type, topic: String(topic), en: String(en), bn: String(bn),
      answer: String(answer), explanation: String(explanation), options,
    })
  })
  return { valid, errors }
}
