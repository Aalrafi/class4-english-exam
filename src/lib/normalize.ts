/** Tolerant answer normalization: case, punctuation, curly quotes, extra spaces. */
export function normalizeAnswer(value: string): string {
  return (value ?? '')
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[.,!?;:]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}
export function answersMatch(student: string, correct: string): boolean {
  if (!student || !student.trim()) return false
  return normalizeAnswer(student) === normalizeAnswer(correct)
}
export function isValidPin(pin: string): boolean {
  return /^\d{6,}$/.test(pin)
}
export function isValidExamId(examId: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9_-]{2,31}$/.test(examId.trim())
}
/** Synthetic internal email for Supabase Auth. Never a real mailbox. */
export function studentAuthEmail(examId: string): string {
  return `${examId.trim().toLowerCase()}@students.invalid`
}
