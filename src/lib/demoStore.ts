import { questions as seedQuestions, source as demoQuestionSource } from 'virtual:demo-questions'
import type { AttemptState, DemoDb, DemoStudent, Exam, ExamResult, PaperQuestion, Question } from './types'
import { scoreAttempt, shuffle } from './scoring'

export type { DemoDb, DemoStudent }
export { demoQuestionSource }

/**
 * LOCAL DEMO ONLY. Data lives in this browser's localStorage, PINs are demo
 * values, and scoring happens on-device. Never use for real students.
 * Production uses Supabase Auth + RLS + server-side RPC scoring.
 * This module is dynamically imported ONLY when demo mode is explicitly on;
 * the real bank reaches it only via the build-time virtual module (see
 * vite.config.ts), never in a production/public build.
 */
// v2: v1 caches could contain the real bank; never reuse them.
const KEY = 'class4-exam-portal-demo-v2'
const OLD_KEY = 'class4-exam-portal-demo-v1'
const LETTERS = ['A', 'B', 'C', 'D']

export function seedQuestionsList(): Question[] {
  return (seedQuestions as any[]).map((q) => ({
    id: `q${q.sourceId}`, sourceId: q.sourceId, unit: q.unit, level: q.level, type: q.type,
    topic: q.topic, en: q.en, bn: q.bn, answer: q.answer, explanation: q.explanation, options: q.options,
  }))
}

function seedDb(): DemoDb {
  const questions = seedQuestionsList()
  const students: DemoStudent[] = [
    { id: 'stu-1', examId: 'S1001', displayName: 'Demo Student One', className: 'Class 4', isActive: true, pin: '123456' },
    { id: 'stu-2', examId: 'S1002', displayName: 'Demo Student Two', className: 'Class 4', isActive: true, pin: '123456' },
  ]
  const exams: Exam[] = [
    { id: 'exam-1', title: 'Units 11–14 Practice Test', description: '20 questions from Units 11–14.', status: 'published', units: [11, 12, 13, 14], questionCount: 20, difficulties: ['Medium', 'Hard'], types: ['MCQ', 'Fill in the blank', 'Sentence correction', 'Sentence ordering', 'True/False'], timeLimitMinutes: 30, randomizeQuestions: true, randomizeOptions: true, assignedStudentIds: ['stu-1', 'stu-2'] },
    { id: 'exam-2', title: 'Units 15–18 Hard Challenge', description: 'Hard questions only from Units 15–18.', status: 'published', units: [15, 16, 17, 18], questionCount: 15, difficulties: ['Hard'], types: ['MCQ', 'Fill in the blank', 'Sentence correction', 'Sentence ordering', 'True/False'], timeLimitMinutes: 25, randomizeQuestions: true, randomizeOptions: true, assignedStudentIds: ['stu-1', 'stu-2'] },
    { id: 'exam-3', title: 'Full Units 11–18 Mock (Draft)', description: 'Draft exam — publish when ready.', status: 'draft', units: [11, 12, 13, 14, 15, 16, 17, 18], questionCount: 50, difficulties: ['Medium', 'Hard'], types: ['MCQ', 'Fill in the blank', 'Sentence correction', 'Sentence ordering', 'True/False'], timeLimitMinutes: 60, randomizeQuestions: true, randomizeOptions: true, assignedStudentIds: ['stu-1'] },
  ]
  if (demoQuestionSource === 'sample') {
    // Public clone / no private bank file: tiny invented sample set only.
    // This is NOT the real Units 11-18 bank and is labelled as such.
    const sampleExam: Exam = { id: 'exam-sample', title: 'Sample Practice (demo only)', description: 'Tiny invented sample questions for trying the screens. Not the real question bank.', status: 'published', units: [...new Set(questions.map((q) => q.unit))], questionCount: questions.length, difficulties: ['Medium', 'Hard'], types: ['MCQ', 'Fill in the blank', 'Sentence correction', 'Sentence ordering', 'True/False'], timeLimitMinutes: 10, randomizeQuestions: true, randomizeOptions: true, assignedStudentIds: ['stu-1', 'stu-2'] }
    const sampleDb: DemoDb = { questions, exams: [sampleExam], students, results: [], source: 'sample' }
    sampleDb.results = [makeSeedResult(sampleDb, sampleExam, students[0], 0.75, '2026-12-14T10:30:00')]
    return sampleDb
  }
  const db: DemoDb = { questions, exams, students, results: [], source: 'real-bank' }
  // Seed two submitted demo results so teacher analytics have something to show.
  db.results = [
    makeSeedResult(db, exams[0], students[0], 0.75, '2026-12-14T10:30:00'),
    makeSeedResult(db, exams[1], students[1], 0.55, '2026-12-14T12:00:00'),
  ]
  return db
}

function buildPaper(db: DemoDb, exam: Exam): { paper: PaperQuestion[]; optionOrder: Record<string, string[]>; picked: Question[] } {
  const pool = db.questions.filter((q) => exam.units.includes(q.unit) && exam.difficulties.includes(q.level) && exam.types.includes(q.type))
  const picked = shuffle(pool, exam.randomizeQuestions).slice(0, exam.questionCount)
  const optionOrder: Record<string, string[]> = {}
  const paper: PaperQuestion[] = picked.map((q, i) => {
    let options: PaperQuestion['options']
    if (q.type === 'MCQ' && q.options) {
      const order = shuffle([0, 1, 2, 3], exam.randomizeOptions)
      optionOrder[q.id] = order.map((idx) => LETTERS[idx])
      options = order.map((idx, pos) => ({ label: LETTERS[pos], text: q.options![idx] }))
    }
    return { questionId: q.id, position: i + 1, unit: q.unit, level: q.level, type: q.type, topic: q.topic, en: q.en, bn: q.bn, options }
  })
  return { paper, optionOrder, picked }
}

function makeSeedResult(db: DemoDb, exam: Exam, student: DemoStudent, correctRatio: number, submittedAt: string): ExamResult {
  const { paper, optionOrder, picked } = buildPaper(db, exam)
  const answers: Record<string, string> = {}
  const translations: Record<string, string> = {}
  picked.forEach((q, i) => {
    const shouldBeCorrect = i / picked.length < correctRatio
    if (q.type === 'MCQ') {
      const order = optionOrder[q.id]
      const correctDisplayed = LETTERS[order.indexOf(q.answer)]
      answers[q.id] = shouldBeCorrect ? correctDisplayed : LETTERS[(LETTERS.indexOf(correctDisplayed) + 1) % 4]
    } else {
      answers[q.id] = shouldBeCorrect ? q.answer : 'wrong answer'
    }
    if (i % 5 === 0) translations[q.id] = submittedAt
  })
  return scoreAttempt({
    attemptId: `demo-seed-${exam.id}-${student.id}`, examId: exam.id, examTitle: exam.title,
    studentExamId: student.examId, studentName: student.displayName, submittedAt,
    paper, questionsById: new Map(db.questions.map((q) => [q.id, q])), answers, translations, optionOrder,
  })
}

export function loadDemoDb(): DemoDb {
  try {
    localStorage.removeItem(OLD_KEY)
    const raw = localStorage.getItem(KEY)
    if (raw) {
      const db = JSON.parse(raw) as DemoDb
      // Source must match this build's question set; otherwise reseed so a
      // sample build never reuses cached real-bank questions (or vice versa).
      if (db.questions?.length && db.source === demoQuestionSource) return db
    }
  } catch { /* fall through to seed */ }
  const db = seedDb()
  saveDemoDb(db)
  return db
}
export function saveDemoDb(db: DemoDb) { try { localStorage.setItem(KEY, JSON.stringify(db)) } catch { /* storage full/blocked */ } }
export function resetDemoDb(): DemoDb { const db = seedDb(); saveDemoDb(db); return db }

export function startDemoAttempt(db: DemoDb, exam: Exam): AttemptState {
  const { paper, optionOrder, picked } = buildPaper(db, exam)
  if (picked.length < exam.questionCount) {
    throw new Error(`Only ${picked.length} questions match this exam's units/difficulty/types, but ${exam.questionCount} are needed. Edit the exam or import more questions.`)
  }
  const now = new Date()
  return {
    attemptId: `demo-${Date.now()}`, exam, paper, answers: {}, translations: {},
    startedAt: now.toISOString(),
    expiresAt: exam.timeLimitMinutes ? new Date(now.getTime() + exam.timeLimitMinutes * 60000).toISOString() : null,
    demoOptionOrder: optionOrder,
  }
}
