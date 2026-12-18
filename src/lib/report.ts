import type { ExamResult } from './types'

export function fmtDuration(sec?: number | null): string {
  if (sec == null) return ''
  const m = Math.floor(sec / 60), s = sec % 60
  return m ? `${m} min ${s} sec` : `${s} sec`
}
export function buildReportText(r: ExamResult): string {
  const date = new Date(r.submittedAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })
  const lines = [
    `Exam Portal — ফলাফল`,
    `Student: ${r.studentName} (Exam ID: ${r.studentExamId})`,
    `Exam: ${r.examTitle}`,
    `Submitted: ${date}`,
    `Score: ${r.obtainedMarks}/${r.totalMarks} (${r.percentage}%)`,
    ...(r.durationSeconds != null ? [`Time taken: ${fmtDuration(r.durationSeconds)}`] : []),
    `Correct: ${r.correct} · Wrong: ${r.incorrect} · Unanswered: ${r.unanswered}`,
    ...((r.negativeMark ?? 0) > 0 ? [`Negative marking: -${r.negativeMark} per wrong answer`] : []),
    ...(r.passed != null ? [`Result: ${r.passed ? 'PASS' : 'FAIL'} (pass mark ${r.passPercentage}%)`] : []),
    `Bengali translation used: ${r.translationCount} question(s)`,
    ``,
    `Chapter/Unit-wise:`,
    ...r.unitBreakdown.map((u) => `• Chapter/Unit ${u.unit}: ${u.correct}/${u.total}`),
  ]
  if (r.weakTopics.length) {
    lines.push(``, `Needs practice:`)
    lines.push(...r.weakTopics.slice(0, 8).map((t) => `• Chapter/Unit ${t.unit} — ${t.topic} (${t.correct}/${t.total})`))
  }
  const wrong = r.review.filter((x) => !x.isCorrect)
  if (wrong.length) {
    lines.push(``, `Incorrect / unanswered:`)
    lines.push(...wrong.map((x) => `Q${x.position} (Chapter/Unit ${x.unit}, ${x.topic}): ${x.en}\n  Your answer: ${x.studentAnswer || '(blank)'}\n  Correct: ${x.correctAnswer}`))
  }
  return lines.join('\n')
}
export function whatsappShareUrl(r: ExamResult): string {
  return `https://wa.me/?text=${encodeURIComponent(buildReportText(r))}`
}
