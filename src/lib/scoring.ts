import { answersMatch } from './normalize'
import type { ExamResult, PaperQuestion, Question, ReviewItem } from './types'
import { applyMarks, type ExamConfig } from './examConfig'

const LETTERS = ['A', 'B', 'C', 'D']

export function correctAnswerText(q: Question): string {
  if (q.type === 'MCQ' && q.options) {
    const idx = LETTERS.indexOf(q.answer.trim().toUpperCase())
    return idx >= 0 ? `${q.answer.trim().toUpperCase()}. ${q.options[idx]}` : q.answer
  }
  return q.answer
}

/**
 * Score an attempt. `optionOrder` maps questionId -> original option labels in
 * displayed order (e.g. ['C','A','D','B'] means displayed A = original C).
 * Used by demo mode; in production the same logic runs in the submit_attempt RPC.
 */
export function scoreAttempt(args: {
  attemptId: string
  examId: string
  examTitle: string
  studentExamId: string
  studentName: string
  submittedAt: string
  startedAt?: string
  paper: PaperQuestion[]
  questionsById: Map<string, Question>
  answers: Record<string, string>
  translations: Record<string, string>
  optionOrder?: Record<string, string[]>
  config?: Pick<ExamConfig, 'marksPerQuestion' | 'negativeMark' | 'passPercentage'>
}): ExamResult {
  const review: ReviewItem[] = args.paper.map((pq) => {
    const q = args.questionsById.get(pq.questionId)!
    const raw = (args.answers[pq.questionId] ?? '').trim()
    let isCorrect = false
    let studentAnswer = raw
    if (raw) {
      if (q.type === 'MCQ') {
        const order = args.optionOrder?.[pq.questionId]
        const displayedIdx = LETTERS.indexOf(raw.toUpperCase())
        const originalLabel = order && displayedIdx >= 0 ? order[displayedIdx] : raw.toUpperCase()
        isCorrect = originalLabel === q.answer.trim().toUpperCase()
        const opt = pq.options?.find((o) => o.label === raw.toUpperCase())
        studentAnswer = opt ? `${raw.toUpperCase()}. ${opt.text}` : raw
      } else {
        isCorrect = answersMatch(raw, q.answer)
      }
    }
    return {
      questionId: pq.questionId, position: pq.position, unit: pq.unit, level: pq.level,
      type: pq.type, topic: pq.topic, en: pq.en, bn: pq.bn,
      studentAnswer, correctAnswer: correctAnswerText(q),
      isCorrect, answered: !!raw, explanation: q.explanation,
      translationRevealed: !!args.translations[pq.questionId],
    }
  })
  const total = review.length
  const correct = review.filter((r) => r.isCorrect).length
  const unanswered = review.filter((r) => !r.answered).length
  const group = <K,>(key: (r: ReviewItem) => K) => {
    const m = new Map<K, { total: number; correct: number }>()
    for (const r of review) { const k = key(r); const e = m.get(k) ?? { total: 0, correct: 0 }; e.total++; if (r.isCorrect) e.correct++; m.set(k, e) }
    return m
  }
  const unitBreakdown = [...group((r) => r.unit).entries()].map(([unit, v]) => ({ unit, ...v })).sort((a, b) => a.unit - b.unit)
  const difficultyBreakdown = [...group((r) => r.level).entries()].map(([level, v]) => ({ level, ...v }))
  const weakTopics = [...group((r) => `${r.unit}|${r.topic}`).entries()]
    .map(([k, v]) => { const [unit, topic] = k.split('|'); return { unit: Number(unit), topic, ...v } })
    .filter((t) => t.correct < t.total)
    .sort((a, b) => a.correct / a.total - b.correct / b.total)
  const cfg = args.config ?? { marksPerQuestion: 1, negativeMark: 0, passPercentage: null }
  const marks = applyMarks({ correct, incorrect: total - correct - unanswered, questionCount: total }, cfg)
  return {
    attemptId: args.attemptId, examId: args.examId, examTitle: args.examTitle,
    studentExamId: args.studentExamId, studentName: args.studentName, submittedAt: args.submittedAt,
    durationSeconds: args.startedAt ? Math.max(0, Math.round((new Date(args.submittedAt).getTime() - new Date(args.startedAt).getTime()) / 1000)) : null,
    totalMarks: marks.totalMarks, obtainedMarks: marks.obtainedMarks,
    percentage: marks.percentage, passed: marks.passed,
    marksPerQuestion: cfg.marksPerQuestion, negativeMark: cfg.negativeMark, passPercentage: cfg.passPercentage,
    correct, incorrect: total - correct - unanswered, unanswered,
    unitBreakdown, difficultyBreakdown, weakTopics,
    translationCount: Object.keys(args.translations).length, review,
  }
}

export function shuffle<T>(arr: T[], enabled = true): T[] {
  const a = [...arr]
  if (!enabled) return a
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]] }
  return a
}
