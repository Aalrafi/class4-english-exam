// All-in-One Digital Examination & Assessment Platform — exam taxonomy + config.
//
// Storage: per-exam configuration is encoded as a JSON tag at the start of the
// existing exams.description column:  [[EXAMCFG:{...}]]\n<instructions>
// This needs NO database migration, so existing exams/students/results keep
// working untouched (Wafi's live exams included). Old formats still parse:
//   "[Class 4|English] instructions"  (v2.0)  and plain text (v1).
// Migration 0004 mirrors the same fields into real columns and makes the
// server RPCs enforce schedule / negative marking / result publication.
// Until it runs, correctness is still scored server-side; marks arithmetic
// (marks-per-question, negative marking) is applied here from the server's
// correct/incorrect counts, and schedule/result-mode are enforced in the UI.

export type ExamCategory = 'academic' | 'admission' | 'practice' | 'skill'
export type ResultMode = 'immediate' | 'score-only' | 'hidden'

export interface ExamTypeDef { value: string; bn: string }
export interface ExamCategoryDef { value: ExamCategory; label: string; bn: string; types: ExamTypeDef[] }

export const EXAM_CATEGORIES: ExamCategoryDef[] = [
  {
    value: 'academic', label: 'Academic Examinations', bn: 'একাডেমিক পরীক্ষা',
    types: [
      { value: 'Class Test', bn: 'ক্লাস টেস্ট' },
      { value: 'Weekly Test', bn: 'সাপ্তাহিক পরীক্ষা' },
      { value: 'Monthly Test', bn: 'মাসিক পরীক্ষা' },
      { value: 'Midterm Examination', bn: 'মিডটার্ম পরীক্ষা' },
      { value: 'Half-Yearly Examination', bn: 'অর্ধবার্ষিক পরীক্ষা' },
      { value: 'Semester Examination', bn: 'সেমিস্টার পরীক্ষা' },
      { value: 'Annual / Final Examination', bn: 'বার্ষিক / ফাইনাল পরীক্ষা' },
    ],
  },
  {
    value: 'admission', label: 'Admission & Competitive', bn: 'ভর্তি ও প্রতিযোগিতামূলক',
    types: [
      { value: 'School Admission Test', bn: 'স্কুল ভর্তি পরীক্ষা' },
      { value: 'College Admission Test', bn: 'কলেজ ভর্তি পরীক্ষা' },
      { value: 'University Admission Test', bn: 'বিশ্ববিদ্যালয় ভর্তি পরীক্ষা' },
      { value: 'Scholarship Examination', bn: 'বৃত্তি পরীক্ষা' },
      { value: 'Recruitment Practice Test', bn: 'চাকরি প্রস্তুতি পরীক্ষা' },
    ],
  },
  {
    value: 'practice', label: 'Practice & Preparation', bn: 'অনুশীলন ও প্রস্তুতি',
    types: [
      { value: 'Chapter-wise Test', bn: 'অধ্যায়ভিত্তিক পরীক্ষা' },
      { value: 'Unit-wise Test', bn: 'ইউনিটভিত্তিক পরীক্ষা' },
      { value: 'Subject-wise Test', bn: 'বিষয়ভিত্তিক পরীক্ষা' },
      { value: 'Model Test', bn: 'মডেল টেস্ট' },
      { value: 'Full Syllabus Mock Test', bn: 'সম্পূর্ণ সিলেবাস মক টেস্ট' },
      { value: 'Revision Test', bn: 'রিভিশন পরীক্ষা' },
    ],
  },
  {
    value: 'skill', label: 'Skill & Diagnostic', bn: 'দক্ষতা ও ডায়াগনস্টিক',
    types: [
      { value: 'English Grammar', bn: 'ইংরেজি ব্যাকরণ' },
      { value: 'Vocabulary', bn: 'শব্দভান্ডার' },
      { value: 'Reading Comprehension', bn: 'পঠন বোধগম্যতা' },
      { value: 'Language Proficiency', bn: 'ভাষা দক্ষতা' },
      { value: 'General Knowledge', bn: 'সাধারণ জ্ঞান' },
      { value: 'Diagnostic Assessment', bn: 'ডায়াগনস্টিক মূল্যায়ন' },
    ],
  },
]

export const categoryDef = (c?: string) => EXAM_CATEGORIES.find((x) => x.value === c) ?? EXAM_CATEGORIES[2]
export const examTypeBn = (category?: string, type?: string) =>
  categoryDef(category).types.find((t) => t.value === type)?.bn ?? type ?? ''

export interface ExamConfig {
  category: ExamCategory
  examType: string
  className: string
  subject: string
  chapter: string // free text, e.g. "Chapter 3 · Fractions" (units stay numeric for question picking)
  marksPerQuestion: number
  negativeMark: number // deducted per wrong answer; 0 = off
  passPercentage: number | null
  startsAt: string | null // ISO
  endsAt: string | null // ISO
  resultMode: ResultMode
}

export const DEFAULT_CONFIG: ExamConfig = {
  category: 'practice', examType: 'Model Test', className: '', subject: '', chapter: '',
  marksPerQuestion: 1, negativeMark: 0, passPercentage: null,
  startsAt: null, endsAt: null, resultMode: 'immediate',
}

const CFG_RE = /^\[\[EXAMCFG:(\{.*?\})\]\]\s*/s
const LEGACY_TAG = /^\[([^|\]]+)\|([^\]]+)\]\s*/

const num = (v: any, fallback: number) => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : fallback)
const isoOrNull = (v: any) => (typeof v === 'string' && v && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null)

export function normalizeConfig(raw: any): ExamConfig {
  const c = { ...DEFAULT_CONFIG, ...(raw ?? {}) }
  if (!EXAM_CATEGORIES.some((x) => x.value === c.category)) c.category = DEFAULT_CONFIG.category
  if (!categoryDef(c.category).types.some((t) => t.value === c.examType)) c.examType = categoryDef(c.category).types[0].value
  c.marksPerQuestion = num(c.marksPerQuestion, 1) || 1
  c.negativeMark = num(c.negativeMark, 0)
  c.passPercentage = c.passPercentage == null || c.passPercentage === '' ? null : Math.min(100, num(c.passPercentage, 0))
  c.startsAt = isoOrNull(c.startsAt); c.endsAt = isoOrNull(c.endsAt)
  if (!['immediate', 'score-only', 'hidden'].includes(c.resultMode)) c.resultMode = 'immediate'
  c.className = String(c.className ?? ''); c.subject = String(c.subject ?? ''); c.chapter = String(c.chapter ?? '')
  return c
}

/** Parse exams.description into config + human instructions. Never throws. */
export function parseExamDescription(description: string | null | undefined): { config: ExamConfig; instructions: string } {
  const text = description ?? ''
  const m = text.match(CFG_RE)
  if (m) {
    try { return { config: normalizeConfig(JSON.parse(m[1])), instructions: text.slice(m[0].length) } }
    catch { /* fall through to legacy/plain */ }
  }
  const legacy = text.match(LEGACY_TAG)
  if (legacy) {
    return {
      config: normalizeConfig({ className: legacy[1].trim(), subject: legacy[2].trim() }),
      instructions: text.slice(legacy[0].length),
    }
  }
  return { config: { ...DEFAULT_CONFIG }, instructions: text }
}

export function encodeExamDescription(config: ExamConfig, instructions: string): string {
  return `[[EXAMCFG:${JSON.stringify(normalizeConfig(config))}]]\n${instructions ?? ''}`.trim()
}

/** Mirror fields for migration 0004 columns (dual-write; ignored pre-migration). */
export function configColumns(config: ExamConfig) {
  const c = normalizeConfig(config)
  return {
    category: c.category, exam_type: c.examType, class_name: c.className, subject: c.subject,
    chapter: c.chapter, marks_per_question: c.marksPerQuestion, negative_mark: c.negativeMark,
    pass_percentage: c.passPercentage, starts_at: c.startsAt, ends_at: c.endsAt, result_mode: c.resultMode,
  }
}

export type ScheduleState = 'open' | 'not-started' | 'ended'
export function scheduleState(config: Pick<ExamConfig, 'startsAt' | 'endsAt'>, now = new Date()): ScheduleState {
  if (config.startsAt && now < new Date(config.startsAt)) return 'not-started'
  if (config.endsAt && now > new Date(config.endsAt)) return 'ended'
  return 'open'
}

export const round2 = (n: number) => Math.round(n * 100) / 100
export const fmtMarks = (n: number) => String(round2(n))

/**
 * Apply marks distribution to server-scored counts.
 * obtained = correct*marksPerQuestion - incorrect*negativeMark (floor 0).
 * total = questionCount*marksPerQuestion. Percentage from those.
 */
export function applyMarks(
  counts: { correct: number; incorrect: number; questionCount: number },
  config: Pick<ExamConfig, 'marksPerQuestion' | 'negativeMark' | 'passPercentage'>,
) {
  const totalMarks = round2(counts.questionCount * config.marksPerQuestion)
  const obtainedMarks = round2(Math.max(0, counts.correct * config.marksPerQuestion - counts.incorrect * config.negativeMark))
  const percentage = totalMarks > 0 ? Math.round((obtainedMarks / totalMarks) * 1000) / 10 : 0
  const passed = config.passPercentage == null ? null : percentage >= config.passPercentage
  return { totalMarks, obtainedMarks, percentage, passed }
}

export const RESULT_MODES: { value: ResultMode; label: string; bn: string }[] = [
  { value: 'immediate', label: 'Immediate — score + answers + explanations', bn: 'জমা দিলেই নম্বর ও ব্যাখ্যা' },
  { value: 'score-only', label: 'Score only — hide answers/explanations', bn: 'শুধু নম্বর, উত্তর লুকানো' },
  { value: 'hidden', label: 'Hidden — publish later (change this setting to publish)', bn: 'ফলাফল পরে প্রকাশ' },
]
