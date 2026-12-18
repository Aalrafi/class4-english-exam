import type { ExamCategory, ResultMode } from './examConfig'
export type { ExamCategory, ResultMode }
export type Role = 'teacher' | 'student'
export type Level = 'Medium' | 'Hard'
export type QuestionType = 'MCQ' | 'Fill in the blank' | 'Sentence correction' | 'Sentence ordering' | 'True/False'
export interface Question {
  id: string
  sourceId?: number
  unit: number
  level: Level
  type: QuestionType
  topic: string
  en: string
  bn: string
  answer: string // letter A-D for MCQ, text otherwise. Never sent to students pre-submission in Supabase mode.
  explanation: string
  options?: string[]
  className?: string
  subject?: string
}
export interface PaperQuestion {
  questionId: string
  position: number
  unit: number
  level: Level
  type: QuestionType
  topic: string
  en: string
  bn: string
  options?: { label: string; text: string }[] // displayed labels A-D (order may be shuffled)
}
export interface Exam {
  id: string
  title: string
  description: string
  status: 'draft' | 'published' | 'archived'
  units: number[]
  questionCount: number
  difficulties: Level[]
  types: QuestionType[]
  timeLimitMinutes: number | null
  randomizeQuestions: boolean
  randomizeOptions: boolean
  className?: string
  subject?: string
  // All-in-One platform config (see lib/examConfig.ts; defaults preserve v2 behaviour)
  category?: ExamCategory
  examType?: string
  chapter?: string
  marksPerQuestion?: number
  negativeMark?: number
  passPercentage?: number | null
  startsAt?: string | null
  endsAt?: string | null
  resultMode?: ResultMode
  assignedStudentIds: string[] // student record ids; empty in Supabase list view means "see assignments"
  createdAt?: string
}
export interface StudentRecord {
  id: string
  examId: string
  displayName: string
  className?: string
  isActive: boolean
}
export interface ReviewItem {
  questionId: string
  position: number
  unit: number
  level: Level
  type: QuestionType
  topic: string
  en: string
  bn: string
  studentAnswer: string
  correctAnswer: string // human readable
  isCorrect: boolean
  answered: boolean
  explanation: string
  translationRevealed: boolean
}
export interface ExamResult {
  attemptId: string
  examId: string
  examTitle: string
  studentExamId: string
  studentName: string
  submittedAt: string
  durationSeconds?: number | null
  totalMarks: number
  obtainedMarks: number
  percentage: number
  correct: number
  incorrect: number
  unanswered: number
  unitBreakdown: { unit: number; total: number; correct: number }[]
  difficultyBreakdown: { level: string; total: number; correct: number }[]
  weakTopics: { unit: number; topic: string; total: number; correct: number }[]
  translationCount: number
  marksPerQuestion?: number
  negativeMark?: number
  passPercentage?: number | null
  passed?: boolean | null
  // true when the server RPC already applied marks/negative marking (migration 0004)
  serverMarksApplied?: boolean
  review: ReviewItem[]
}
export interface AttemptState {
  attemptId: string
  exam: Exam
  paper: PaperQuestion[]
  answers: Record<string, string>
  translations: Record<string, string> // questionId -> ISO time first revealed
  startedAt: string
  expiresAt: string | null
  // Demo mode only: option order mapping questionId -> original labels in displayed order.
  // In Supabase mode this mapping lives only on the server.
  demoOptionOrder?: Record<string, string[]>
}

// Local demo only (never used in Supabase/production mode).
export interface DemoStudent extends StudentRecord { pin: string }
export interface DemoDb {
  questions: Question[]
  exams: Exam[]
  students: DemoStudent[]
  results: ExamResult[]
  // Which question set seeded this demo DB. A mismatch forces a reseed so a
  // sample/public build can never reuse cached real-bank questions (or vice versa).
  source?: 'real-bank' | 'sample'
}
