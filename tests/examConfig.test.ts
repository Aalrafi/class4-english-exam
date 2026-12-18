import { describe, expect, it } from 'vitest'
import {
  EXAM_CATEGORIES, applyMarks, encodeExamDescription, normalizeConfig,
  parseExamDescription, scheduleState,
} from '../src/lib/examConfig'

describe('exam taxonomy (All-in-One platform)', () => {
  it('has the four categories with every spec type, admission not primary', () => {
    expect(EXAM_CATEGORIES.map((c) => c.value)).toEqual(['academic', 'admission', 'practice', 'skill'])
    const types = EXAM_CATEGORIES.flatMap((c) => c.types.map((t) => t.value))
    for (const t of [
      'Class Test', 'Weekly Test', 'Monthly Test', 'Midterm Examination', 'Half-Yearly Examination',
      'Semester Examination', 'Annual / Final Examination',
      'School Admission Test', 'College Admission Test', 'University Admission Test',
      'Scholarship Examination', 'Recruitment Practice Test',
      'Chapter-wise Test', 'Unit-wise Test', 'Subject-wise Test', 'Model Test',
      'Full Syllabus Mock Test', 'Revision Test',
      'English Grammar', 'Vocabulary', 'Reading Comprehension', 'Language Proficiency',
      'General Knowledge', 'Diagnostic Assessment',
    ]) expect(types).toContain(t)
    expect(types).toHaveLength(24)
    expect(EXAM_CATEGORIES.every((c) => c.bn && c.types.every((t) => t.bn))).toBe(true)
  })
})

describe('config encode/parse (no migration needed)', () => {
  it('round-trips a full config + instructions', () => {
    const cfg = normalizeConfig({
      category: 'academic', examType: 'Half-Yearly Examination', className: 'Class 8',
      subject: 'Math', chapter: 'Chapter 3', marksPerQuestion: 2, negativeMark: 0.5,
      passPercentage: 40, startsAt: '2026-12-20T04:00:00.000Z', endsAt: '2026-12-20T06:00:00.000Z',
      resultMode: 'score-only',
    })
    const { config, instructions } = parseExamDescription(encodeExamDescription(cfg, 'Read carefully.'))
    expect(config).toEqual(cfg)
    expect(instructions).toBe('Read carefully.')
  })
  it('parses v2.0 legacy tag and plain text with safe defaults (old exams untouched)', () => {
    const legacy = parseExamDescription('[Class 4|English] Do your best')
    expect(legacy.config.className).toBe('Class 4')
    expect(legacy.config.subject).toBe('English')
    expect(legacy.config.marksPerQuestion).toBe(1)
    expect(legacy.config.negativeMark).toBe(0)
    expect(legacy.config.resultMode).toBe('immediate')
    expect(legacy.instructions).toBe('Do your best')
    const plain = parseExamDescription('Admission model test')
    expect(plain.instructions).toBe('Admission model test')
    expect(plain.config.negativeMark).toBe(0)
    expect(parseExamDescription('').instructions).toBe('')
    expect(parseExamDescription(null).config.resultMode).toBe('immediate')
  })
  it('rejects invalid category/type/mode back to defaults', () => {
    const c = normalizeConfig({ category: 'nope', examType: 'Nope', resultMode: 'nope', marksPerQuestion: -5 })
    expect(c.category).toBe('practice')
    expect(c.resultMode).toBe('immediate')
    expect(c.marksPerQuestion).toBe(1)
  })
})

describe('marks + negative marking + pass', () => {
  it('computes obtained/total/percentage/pass', () => {
    const m = applyMarks({ correct: 8, incorrect: 2, questionCount: 10 },
      { marksPerQuestion: 2, negativeMark: 0.5, passPercentage: 40 })
    expect(m).toEqual({ totalMarks: 20, obtainedMarks: 15, percentage: 75, passed: true })
  })
  it('floors at zero and matches old behaviour by default', () => {
    expect(applyMarks({ correct: 0, incorrect: 10, questionCount: 10 },
      { marksPerQuestion: 1, negativeMark: 1, passPercentage: null }).obtainedMarks).toBe(0)
    expect(applyMarks({ correct: 7, incorrect: 2, questionCount: 10 },
      { marksPerQuestion: 1, negativeMark: 0, passPercentage: null }))
      .toEqual({ totalMarks: 10, obtainedMarks: 7, percentage: 70, passed: null })
  })
})

describe('scheduling', () => {
  const now = new Date('2026-12-18T08:00:00Z')
  it('open / not-started / ended', () => {
    expect(scheduleState({ startsAt: null, endsAt: null }, now)).toBe('open')
    expect(scheduleState({ startsAt: '2026-12-19T08:00:00Z', endsAt: null }, now)).toBe('not-started')
    expect(scheduleState({ startsAt: null, endsAt: '2026-12-17T08:00:00Z' }, now)).toBe('ended')
  })
})
