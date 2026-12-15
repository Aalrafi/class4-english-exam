import { describe, expect, it } from 'vitest'
import { normalizeAnswer, answersMatch, isValidPin, isValidExamId, studentAuthEmail } from '../src/lib/normalize'
import { scoreAttempt } from '../src/lib/scoring'
import { buildReportText, whatsappShareUrl } from '../src/lib/report'
import { validateQuestionImport } from '../src/lib/importQuestions'
import { seedQuestionsList, demoQuestionSource } from '../src/lib/demoStore'
import type { PaperQuestion, Question } from '../src/lib/types'

describe('normalizeAnswer', () => {
  it('ignores case, punctuation and extra spaces', () => {
    expect(normalizeAnswer('  Blue. ')).toBe('blue')
    expect(answersMatch('were   waiting', 'Were waiting.')).toBe(true)
    expect(answersMatch('Kindness can make a difference', 'kindness can make a difference.')).toBe(true)
    expect(answersMatch('wrong', 'right')).toBe(false)
    expect(answersMatch('', 'right')).toBe(false)
  })
  it('validates PINs and Exam IDs', () => {
    expect(isValidPin('123456')).toBe(true)
    expect(isValidPin('12345')).toBe(false)
    expect(isValidPin('12a456')).toBe(false)
    expect(isValidExamId('S1001')).toBe(true)
    expect(isValidExamId('x')).toBe(false)
    expect(studentAuthEmail('S1001')).toBe('s1001@students.invalid')
  })
})

describe('seed question bank', () => {
  // Real bank is a private gitignored file: present locally, absent in the
  // public repo/CI. Distribution checks run only when it is present; CI
  // instead verifies the invented sample fallback. No real answers in tests.
  it.skipIf(demoQuestionSource !== 'real-bank')('has exactly 100 Units 11-18 questions with expected distribution', () => {
    const qs = seedQuestionsList()
    expect(qs).toHaveLength(100)
    const byUnit = (u: number) => qs.filter((q) => q.unit === u).length
    expect([11,12,13,14,15,16,17,18].map(byUnit)).toEqual([13,12,13,12,12,13,12,13])
    expect(qs.filter((q) => q.level === 'Medium')).toHaveLength(52)
    expect(qs.filter((q) => q.level === 'Hard')).toHaveLength(48)
    expect(qs.filter((q) => q.type === 'MCQ')).toHaveLength(52)
    expect(qs.every((q) => q.bn && q.explanation)).toBe(true)
    expect(qs.filter((q) => q.type === 'MCQ').every((q) => q.options?.length === 4)).toBe(true)
  })
  it.skipIf(demoQuestionSource !== 'sample')('falls back to a tiny invented sample set without the private bank', () => {
    const qs = seedQuestionsList()
    expect(qs.length).toBeGreaterThan(0)
    expect(qs.length).toBeLessThan(20)
    expect(qs.every((q) => q.en.includes('[Sample]'))).toBe(true)
  })
})

describe('scoreAttempt with shuffled MCQ options', () => {
  const questions: Question[] = [
    { id: 'q1', unit: 11, level: 'Medium', type: 'MCQ', topic: 'Sample colours', en: 'Where?', bn: 'কোথায়?', answer: 'B', explanation: 'ব্যাখ্যা', options: ['A-opt', 'B-opt', 'C-opt', 'D-opt'] },
    { id: 'q2', unit: 11, level: 'Hard', type: 'Fill in the blank', topic: 'Animals', en: 'Fill ____', bn: 'পূরণ', answer: 'Blue', explanation: 'ব্যাখ্যা' },
    { id: 'q3', unit: 12, level: 'Hard', type: 'True/False', topic: 'Jobs', en: 'True?', bn: 'সত্য?', answer: 'True', explanation: 'ব্যাখ্যা' },
  ]
  // Displayed order for q1: C, A, D, B  => correct original B is displayed as D.
  const paper: PaperQuestion[] = questions.map((q, i) => ({
    questionId: q.id, position: i + 1, unit: q.unit, level: q.level, type: q.type, topic: q.topic, en: q.en, bn: q.bn,
    options: q.id === 'q1' ? [{ label: 'A', text: 'C-opt' }, { label: 'B', text: 'A-opt' }, { label: 'C', text: 'D-opt' }, { label: 'D', text: 'B-opt' }] : undefined,
  }))
  const base = { attemptId: 'a1', examId: 'e1', examTitle: 'Test', studentExamId: 'S1001', studentName: 'Demo', submittedAt: '2026-12-15T10:00:00Z', paper, questionsById: new Map(questions.map((q) => [q.id, q])), optionOrder: { q1: ['C', 'A', 'D', 'B'] } }
  it('maps displayed label back to original and scores text tolerantly', () => {
    const r = scoreAttempt({ ...base, answers: { q1: 'D', q2: ' blue. ', q3: '' }, translations: { q2: '2026-12-15T10:01:00Z' } })
    expect(r.correct).toBe(2); expect(r.incorrect).toBe(0); expect(r.unanswered).toBe(1)
    expect(r.percentage).toBe(66.7); expect(r.translationCount).toBe(1)
    expect(r.unitBreakdown).toEqual([{ unit: 11, total: 2, correct: 2 }, { unit: 12, total: 1, correct: 0 }])
    expect(r.weakTopics).toEqual([{ unit: 12, topic: 'Jobs', total: 1, correct: 0 }])
    expect(r.review[0].studentAnswer).toBe('D. B-opt')
    expect(r.review[0].correctAnswer).toBe('B. B-opt')
  })
  it('builds a shareable report', () => {
    const r = scoreAttempt({ ...base, answers: { q1: 'A', q2: 'Red', q3: 'True' }, translations: {} })
    const text = buildReportText(r)
    expect(text).toContain('Exam ID: S1001')
    expect(text).toContain('Score: 1/3')
    expect(text).toContain('Needs practice')
    expect(whatsappShareUrl(r)).toMatch(/^https:\/\/wa\.me\/\?text=/)
  })
})

describe('validateQuestionImport', () => {
  it('accepts seed shape and rejects bad items with reasons', () => {
    const ok = validateQuestionImport([{ id: 1, u: 1, level: 'Medium', type: 'MCQ', topic: 'T', en: 'Q?', bn: 'প্রশ্ন', answer: 'A', explanation: 'ব্যাখ্যা', options: ['a', 'b', 'c', 'd'] }])
    expect(ok.valid).toHaveLength(1); expect(ok.errors).toHaveLength(0); expect(ok.valid[0].unit).toBe(1)
    const bad = validateQuestionImport([{ unit: 99, level: 'Easy', type: 'MCQ', en: '', answer: 'Z', options: ['a'] }, 'nope'])
    expect(bad.valid).toHaveLength(0); expect(bad.errors.length).toBeGreaterThan(0)
    expect(validateQuestionImport({}).errors[0]).toContain('array')
  })
})
