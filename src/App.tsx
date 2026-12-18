import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase, supabaseConfigured, demoEnabled } from './lib/supabaseClient'
import { scoreAttempt } from './lib/scoring'
import { buildReportText, fmtDuration, whatsappShareUrl } from './lib/report'
import { isValidExamId, isValidPin, studentAuthEmail } from './lib/normalize'
import { validateQuestionImport } from './lib/importQuestions'
import { EXAM_CATEGORIES, RESULT_MODES, applyMarks, categoryDef, configColumns, encodeExamDescription, examTypeBn, fmtMarks, normalizeConfig, parseExamDescription, scheduleState, type ExamConfig } from './lib/examConfig'
import type { AttemptState, DemoDb, Exam, ExamResult, Level, Question, QuestionType, StudentRecord } from './lib/types'
import { Bar, Empty, Notice, Shell, Stat, btnDanger, btnPrimary, btnSoft, cardCls, inputCls, labelCls } from './components/ui'

type Mode = 'demo' | 'supabase'
interface Session { mode: Mode; role: 'teacher' | 'student'; name: string; examId?: string; studentId?: string }
type View = 'login' | 'student' | 'instructions' | 'exam' | 'result' | 'teacher'
const ALL_TYPES: QuestionType[] = ['MCQ', 'Fill in the blank', 'Sentence correction', 'Sentence ordering', 'True/False']
const ALL_UNITS = Array.from({ length: 18 }, (_, i) => i + 1)
const uid = () => Math.random().toString(36).slice(2, 10)
// Demo store is loaded dynamically ONLY when demo mode is explicitly enabled
// at build time (see effect in App). A static import would pull demo data
// (locally: the real answer bank) into the production bundle. Type-only
// reference below is erased at compile time and bundles nothing.
type DemoApi = typeof import('./lib/demoStore')
const EMPTY_DEMO_DB: DemoDb = { questions: [], exams: [], students: [], results: [], source: 'sample' }
const fmtDate = (iso: string) => new Date(iso).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })
export const CLASSES = ['Class 1','Class 2','Class 3','Class 4','Class 5','Class 6','Class 7','Class 8','Class 9','Class 10','Class 11','Class 12','Admission','Other']
export const SUBJECTS = ['Bangla','English','Math','Science','Social Science','Religion','ICT','General Knowledge','Other']
// Class/subject are stored as a tag at the start of description/topic so the
// existing database needs no migration and old exams keep working unchanged.
const TAG = /^\[([^|\]]+)\|([^\]]+)\]\s*/
function parseTag(text: string): { className?: string; subject?: string; rest: string } {
  const m = text.match(TAG); return m ? { className: m[1].trim(), subject: m[2].trim(), rest: text.slice(m[0].length) } : { rest: text }
}
function withTag(className: string, subject: string, rest: string) {
  return className || subject ? `[${className || 'All classes'}|${subject || 'General'}] ${rest}`.trim() : rest
}
const examMeta = (e: Exam) => { const p = parseTag(e.description ?? ''); return [e.className ?? p.className, e.subject ?? p.subject].filter(Boolean).join(' · ') }
export const examConfigOf = (e: Exam): ExamConfig => normalizeConfig({
  category: e.category, examType: e.examType, className: e.className ?? '', subject: e.subject ?? '', chapter: e.chapter ?? '',
  marksPerQuestion: e.marksPerQuestion ?? 1, negativeMark: e.negativeMark ?? 0, passPercentage: e.passPercentage ?? null,
  startsAt: e.startsAt ?? null, endsAt: e.endsAt ?? null, resultMode: e.resultMode ?? 'immediate',
})
const categoryBadge = (e: Exam) => `${categoryDef(e.category).bn} · ${examTypeBn(e.category, e.examType)}`
const fmtWhen = (iso?: string | null) => iso ? new Date(iso).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : ''
/** Apply marks/negative marking to a server-scored result (skip if server already did). */
function adjustResult(res: ExamResult, exam?: Exam | null): ExamResult {
  if (!exam || res.serverMarksApplied) return res
  const cfg = examConfigOf(exam)
  const m = applyMarks({ correct: res.correct, incorrect: res.incorrect, questionCount: res.review?.length || exam.questionCount }, cfg)
  return { ...res, ...m, marksPerQuestion: cfg.marksPerQuestion, negativeMark: cfg.negativeMark, passPercentage: cfg.passPercentage }
}

function examFromRow(r: any, units: number[], assigned: string[] = []): Exam {
  const { config, instructions } = parseExamDescription(r.description ?? '')
  return {
    id: r.id, title: r.title, description: instructions, status: r.status, units,
    className: config.className || undefined, subject: config.subject || undefined,
    category: config.category, examType: config.examType, chapter: config.chapter,
    marksPerQuestion: config.marksPerQuestion, negativeMark: config.negativeMark,
    passPercentage: config.passPercentage, startsAt: config.startsAt, endsAt: config.endsAt, resultMode: config.resultMode,
    questionCount: r.question_count, difficulties: r.difficulties ?? ['Medium', 'Hard'],
    types: r.question_types ?? ALL_TYPES, timeLimitMinutes: r.time_limit_minutes,
    randomizeQuestions: r.randomize_questions, randomizeOptions: r.randomize_options,
    assignedStudentIds: assigned, createdAt: r.created_at,
  }
}

export default function App() {
  const [view, setView] = useState<View>('login')
  const [session, setSession] = useState<Session | null>(null)
  const [db, setDb] = useState<DemoDb>(EMPTY_DEMO_DB)
  const [demoReady, setDemoReady] = useState(false)
  const demoApiRef = useRef<DemoApi | null>(null)
  const [exams, setExams] = useState<Exam[]>([])
  const [students, setStudents] = useState<StudentRecord[]>([])
  const [questions, setQuestions] = useState<Question[]>([])
  const [results, setResults] = useState<ExamResult[]>([]) // full results (demo) 
  const [resultRows, setResultRows] = useState<any[]>([]) // supabase summary rows
  const [attempt, setAttempt] = useState<AttemptState | null>(null)
  const [result, setResult] = useState<ExamResult | null>(null)
  const [selectedExam, setSelectedExam] = useState<Exam | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [online, setOnline] = useState(navigator.onLine)

  // Student UI is Bangla, teacher dashboard is English — declare it so
  // screen readers and browsers use the right language.
  useEffect(() => { document.documentElement.lang = session?.role === 'teacher' ? 'en' : 'bn' }, [session])

  useEffect(() => {
    const on = () => setOnline(true); const off = () => setOnline(false)
    window.addEventListener('online', on); window.addEventListener('offline', off)
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off) }
  }, [])

  const persistDemo = useCallback((next: DemoDb) => { setDb(next); demoApiRef.current?.saveDemoDb(next); setExams(next.exams); setStudents(next.students); setQuestions(next.questions); setResults(next.results) }, [])

  // Load the local demo store only in an explicit demo build. The literal
  // env check lets the bundler drop this whole branch (and the demo chunk)
  // from production builds where VITE_ENABLE_LOCAL_DEMO=false.
  useEffect(() => {
    if (import.meta.env.VITE_ENABLE_LOCAL_DEMO !== 'true' || supabaseConfigured) return
    let cancelled = false
    import('./lib/demoStore').then((api) => {
      if (cancelled) return
      demoApiRef.current = api
      const loaded = api.loadDemoDb()
      setDb(loaded); setExams(loaded.exams); setStudents(loaded.students); setQuestions(loaded.questions); setResults(loaded.results)
      setDemoReady(true)
    }).catch(() => { if (!cancelled) setError('Demo data could not be loaded.') })
    return () => { cancelled = true }
  }, [])

  // Restore a Supabase session on refresh.
  useEffect(() => {
    if (!supabase) return
    ;(async () => {
      const { data } = await supabase.auth.getSession()
      if (data.session) await enterSupabaseSession().catch(() => {})
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function enterSupabaseSession() {
    if (!supabase) return
    const { data: auth } = await supabase.auth.getUser()
    if (!auth.user) throw new Error('Not signed in')
    const { data: profile, error: pErr } = await supabase.from('profiles').select('*').eq('id', auth.user.id).single()
    if (pErr || !profile) { await supabase.auth.signOut(); throw new Error('Your account has no profile yet. Please ask your teacher.') }
    if (profile.role === 'teacher') {
      setSession({ mode: 'supabase', role: 'teacher', name: profile.display_name || 'Teacher' })
      await loadTeacherSupabase(); setView('teacher')
    } else {
      const { data: stu } = await supabase.from('students').select('*').eq('profile_id', auth.user.id).single()
      if (!stu || !stu.is_active) { await supabase.auth.signOut(); throw new Error('This student account is not active. Please ask your teacher.') }
      setSession({ mode: 'supabase', role: 'student', name: stu.display_name, examId: stu.exam_id, studentId: stu.id })
      await loadStudentSupabase(stu.id); setView('student')
    }
  }

  async function loadStudentSupabase(studentId: string) {
    if (!supabase) return
    const [{ data: examRows }, { data: unitRows }, { data: attemptRows }] = await Promise.all([
      supabase.from('exams').select('*').order('created_at', { ascending: false }),
      supabase.from('exam_units').select('*'),
      supabase.from('exam_attempts').select('*').eq('student_id', studentId).order('started_at', { ascending: false }),
    ])
    setExams((examRows ?? []).map((r: any) => examFromRow(r, (unitRows ?? []).filter((u: any) => u.exam_id === r.id).map((u: any) => u.unit))))
    setResultRows(attemptRows ?? [])
  }

  async function loadTeacherSupabase() {
    if (!supabase) return
    const [ex, un, asg, stu, qs, opts, res] = await Promise.all([
      supabase.from('exams').select('*').order('created_at', { ascending: false }),
      supabase.from('exam_units').select('*'),
      supabase.from('exam_assignments').select('*'),
      supabase.from('students').select('*').order('exam_id'),
      supabase.from('questions').select('*').order('unit').order('source_id'),
      supabase.from('question_options').select('*').order('sort_order'),
      supabase.from('results').select('*').order('submitted_at', { ascending: false }),
    ])
    setExams((ex.data ?? []).map((r: any) => examFromRow(r,
      (un.data ?? []).filter((u: any) => u.exam_id === r.id).map((u: any) => u.unit),
      (asg.data ?? []).filter((a: any) => a.exam_id === r.id).map((a: any) => a.student_id))))
    setStudents((stu.data ?? []).map((s: any) => ({ id: s.id, examId: s.exam_id, displayName: s.display_name, className: s.class_name, isActive: s.is_active })))
    setQuestions((qs.data ?? []).map((q: any) => ({
      id: q.id, sourceId: q.source_id ?? undefined, unit: q.unit, level: q.level, type: q.type, topic: parseTag(q.topic ?? '').rest,
      className: q.class_name || parseTag(q.topic ?? '').className, subject: q.subject || parseTag(q.topic ?? '').subject,
      en: q.prompt_en, bn: q.prompt_bn, answer: q.answer_text, explanation: q.explanation_bn,
      options: q.type === 'MCQ' ? (opts.data ?? []).filter((o: any) => o.question_id === q.id).map((o: any) => o.option_text) : undefined,
    })))
    setResultRows(res.data ?? [])
  }

  async function logout() {
    if (session?.mode === 'supabase' && supabase) await supabase.auth.signOut()
    setSession(null); setAttempt(null); setResult(null); setView('login'); setError('')
  }

  // ---------- Exam start / submit ----------
  async function startExam(exam: Exam) {
    setError(''); setLoading(true)
    try {
      let att: AttemptState
      if (session?.mode === 'demo') {
        if (db.results.some((r) => r.examId === exam.id && r.studentExamId === session.examId)) {
          throw new Error('You have already submitted this exam. One submission per exam.')
        }
        if (!demoApiRef.current) throw new Error('Demo is still loading — wait a moment and try again.')
        att = demoApiRef.current.startDemoAttempt(db, exam)
      } else if (supabase) {
        const { data, error: rpcErr } = await supabase.rpc('start_attempt', { p_exam_id: exam.id })
        if (rpcErr) throw new Error(rpcErr.message)
        att = {
          attemptId: data.attemptId, exam, paper: data.questions, answers: {}, translations: {},
          startedAt: data.startedAt, expiresAt: data.expiresAt,
        }
      } else throw new Error('Not connected')
      // Recover autosaved answers for this attempt (refresh / crash safety).
      try {
        const saved = JSON.parse(localStorage.getItem(`attempt-${att.attemptId}`) ?? 'null')
        if (saved) { att.answers = saved.answers ?? {}; att.translations = saved.translations ?? {} }
      } catch { /* ignore */ }
      setAttempt(att); setView('exam')
    } catch (e: any) { setError(e.message ?? 'Could not start the exam') }
    finally { setLoading(false) }
  }

  async function submitExam(att: AttemptState) {
    setLoading(true); setError('')
    try {
      let res: ExamResult
      if (session?.mode === 'demo') {
        res = scoreAttempt({
          attemptId: att.attemptId, examId: att.exam.id, examTitle: att.exam.title,
          studentExamId: session.examId!, studentName: session.name, submittedAt: new Date().toISOString(), startedAt: att.startedAt,
          paper: att.paper, questionsById: new Map(db.questions.map((q) => [q.id, q])),
          answers: att.answers, translations: att.translations, optionOrder: att.demoOptionOrder, config: examConfigOf(att.exam),
        })
        persistDemo({ ...db, results: [res, ...db.results] })
      } else if (supabase) {
        const { data, error: rpcErr } = await supabase.rpc('submit_attempt', { p_attempt_id: att.attemptId, p_answers: att.answers })
        if (rpcErr) throw new Error(rpcErr.message)
        res = adjustResult(data as ExamResult, att.exam)
        if (session?.studentId) await loadStudentSupabase(session.studentId)
      } else throw new Error('Not connected')
      localStorage.removeItem(`attempt-${att.attemptId}`)
      setResult(res); setAttempt(null); setView('result')
    } catch (e: any) {
      setError(`Submission failed: ${e.message}. Your answers are saved on this phone — check internet and tap Submit again.`)
    } finally { setLoading(false) }
  }

  async function openResult(attemptId: string) {
    setError('')
    if (session?.mode === 'demo') {
      const r = db.results.find((x) => x.attemptId === attemptId)
      if (r) { setResult(r); setView('result') }
      return
    }
    if (!supabase) return
    setLoading(true)
    const { data, error: rpcErr } = await supabase.rpc('get_result', { p_attempt_id: attemptId })
    setLoading(false)
    if (rpcErr) { setError(rpcErr.message); return }
    setResult(adjustResult(data as ExamResult, exams.find((e) => e.id === (data as ExamResult).examId))); setView('result')
  }

  const headerRight = session ? (
    <div className="no-print flex items-center gap-2">
      {!online && <span className="rounded-full bg-amber-100 px-3 py-1 text-xs font-bold text-amber-800">Offline</span>}
      {session.mode === 'demo' && <span className="rounded-full bg-amber-100 px-3 py-1 text-xs font-bold text-amber-800">DEMO</span>}
      <button className={btnSoft} onClick={logout}>লগ আউট</button>
    </div>
  ) : undefined

  if (view === 'login' || !session) {
    return <LoginScreen db={db} demoReady={demoReady} online={online} onDemo={(s) => { persistDemo(db); setSession(s); setView(s.role === 'teacher' ? 'teacher' : 'student') }}
      onSupabase={async () => { await enterSupabaseSession() }} />
  }

  if (view === 'exam' && attempt) {
    return <ExamScreen attempt={attempt} setAttempt={setAttempt} session={session} online={online}
      loading={loading} error={error} onSubmit={() => submitExam(attempt)} />
  }

  if (view === 'instructions' && selectedExam) {
    const pool = questions.filter((q) => selectedExam.units.includes(q.unit) && selectedExam.difficulties.includes(q.level) && selectedExam.types.includes(q.type)).length
    return (
      <Shell title="শুরু করার আগে" subtitle={session.name} right={headerRight}>
        <div className={`${cardCls} space-y-4`}>
          <h1 className="text-2xl font-extrabold">{selectedExam.title}</h1>
          {selectedExam.description && <p className="text-slate-600">{selectedExam.description}</p>}
          <p><span className="rounded-full bg-[#0f2a4a] px-3 py-1 text-xs font-bold text-white">{categoryBadge(selectedExam)}</span></p>
          <ul className="space-y-2 text-base">
            <li>📝 <b>{selectedExam.questionCount} টি প্রশ্ন</b>{examMeta(selectedExam) ? ` · ${examMeta(selectedExam)}` : ''}{selectedExam.chapter ? ` · ${selectedExam.chapter}` : ''} · Chapter/Unit {selectedExam.units.join(', ')}</li>
            <li>🏅 মোট নম্বর <b>{fmtMarks(selectedExam.questionCount * (selectedExam.marksPerQuestion ?? 1))}</b> · প্রতি প্রশ্নে {fmtMarks(selectedExam.marksPerQuestion ?? 1)} নম্বর{(selectedExam.negativeMark ?? 0) > 0 && <> · <span className="font-bold text-red-600">ভুল উত্তরে {fmtMarks(selectedExam.negativeMark!)} নম্বর কাটা যাবে</span></>}{selectedExam.passPercentage != null && <> · পাস নম্বর {selectedExam.passPercentage}%</>}</li>
            {(selectedExam.startsAt || selectedExam.endsAt) && <li>🗓️ {selectedExam.startsAt && <>শুরু: <b>{fmtWhen(selectedExam.startsAt)}</b></>}{selectedExam.endsAt && <> · শেষ: <b>{fmtWhen(selectedExam.endsAt)}</b></>}</li>}
            <li>📊 ফলাফল: {RESULT_MODES.find((m) => m.value === (selectedExam.resultMode ?? 'immediate'))?.bn}</li>
            <li>⏱️ {selectedExam.timeLimitMinutes ? <><b>{selectedExam.timeLimitMinutes} মিনিট</b> — সময় শেষ হলে নিজে নিজে জমা হয়ে যাবে।</> : 'সময়ের কোনো সীমা নেই।'}</li>
            <li>🇧🇩 বাংলা অর্থ লাগলে <b>“বাংলা দেখাও”</b> চাপ দাও। শিক্ষক দেখতে পাবেন তুমি কখন ব্যবহার করেছো।</li>
            <li>💾 উত্তর নিজে নিজে এই ফোনে সেভ হয়ে যাবে, ইন্টারনেট বন্ধ হলেও।</li>
            <li>✅ <b>একবারই</b> জমা দেওয়া যাবে। জমা দেওয়ার আগে বাকি প্রশ্নগুলো দেখে নাও।</li>
          </ul>
          {session.mode === 'demo' && pool < selectedExam.questionCount && (
            <Notice kind="warn">Teacher note (demo): only {pool} questions match this exam, but {selectedExam.questionCount} are needed. Edit the exam first.</Notice>
          )}
          {error && <Notice kind="error">{error}</Notice>}
          {scheduleState(examConfigOf(selectedExam)) === 'not-started' && <Notice kind="warn">এই পরীক্ষা এখনো শুরু হয়নি। শুরু হবে: <b>{fmtWhen(selectedExam.startsAt)}</b></Notice>}
          {scheduleState(examConfigOf(selectedExam)) === 'ended' && <Notice kind="warn">এই পরীক্ষার সময় শেষ হয়ে গেছে ({fmtWhen(selectedExam.endsAt)})। শিক্ষককে বলো।</Notice>}
          <button className={btnPrimary} disabled={loading || scheduleState(examConfigOf(selectedExam)) !== 'open'} onClick={() => startExam(selectedExam)}>{loading ? 'শুরু হচ্ছে…' : 'পরীক্ষা শুরু করো ▶'}</button>
          <button className={`${btnSoft} w-full`} onClick={() => { setError(''); setView('student') }}>← ফিরে যাও</button>
        </div>
      </Shell>
    )
  }

  if (view === 'result' && result) {
    return (
      <Shell title="তোমার ফলাফল" subtitle={session.name} right={headerRight}>
        <ResultScreen result={result} viewerRole={session.role}
          resultMode={exams.find((e) => e.id === result.examId)?.resultMode ?? 'immediate'}
          onBack={() => setView(session.role === 'teacher' ? 'teacher' : 'student')} />
      </Shell>
    )
  }

  if (session.role === 'teacher') {
    return (
      <Shell title="Teacher dashboard" subtitle={`${session.name}${session.mode === 'demo' ? ' · local demo' : ''}`} right={headerRight} wide>
        {error && <div className="mb-4"><Notice kind="error">{error}</Notice></div>}
        <TeacherArea session={session} db={db} persistDemo={persistDemo}
          onResetDemo={() => { if (demoApiRef.current) persistDemo(demoApiRef.current.resetDemoDb()) }}
          exams={exams} students={students}
          questions={questions} results={results} resultRows={resultRows}
          reloadSupabase={loadTeacherSupabase} openResult={openResult} setError={setError} />
      </Shell>
    )
  }

  // Student dashboard
  const myExams = session.mode === 'demo'
    ? db.exams.filter((e) => e.status === 'published' && e.assignedStudentIds.includes(session.studentId!))
    : exams
  const myResults = session.mode === 'demo' ? db.results.filter((r) => r.studentExamId === session.examId) : []
  const submittedExamIds = new Set(session.mode === 'demo' ? myResults.map((r) => r.examId) : resultRows.filter((r) => r.status === 'submitted').map((r) => r.exam_id))
  return (
    <Shell title={`আসসালামু আলাইকুম, ${session.name.split(' ')[0]}!`} subtitle={`পরীক্ষার আইডি: ${session.examId}${session.mode === 'demo' ? ' · local demo' : ''}`} right={headerRight}>
      <div className="space-y-6">
        {error && <Notice kind="error">{error}</Notice>}
        <section className="relative overflow-hidden rounded-[2rem] bg-gradient-to-br from-[#101b32] via-[#1c3561] to-[#3459a5] p-6 text-white shadow-lg shadow-blue-950/20">
          <div className="pointer-events-none absolute -right-12 -top-16 h-48 w-48 rounded-full border border-white/10" aria-hidden />
          <div className="relative flex items-center justify-between gap-4">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-blue-200">আমার ড্যাশবোর্ড</p>
              <h2 className="bn mt-1 text-2xl font-extrabold">{myExams.filter((e) => !submittedExamIds.has(e.id) && scheduleState(examConfigOf(e)) === 'open').length > 0 ? 'পরীক্ষা প্রস্তুত আছে 🎓' : 'সব ঠিক আছে 👍'}</h2>
              <p className="bn mt-1 text-sm text-blue-100">নিচ থেকে তোমার পরীক্ষা বেছে নাও।</p>
            </div>
            <div className="hidden h-20 w-20 shrink-0 rotate-[-8deg] items-center justify-center rounded-[1.6rem] bg-gradient-to-br from-[#6d8df0] to-[#3152b4] text-4xl shadow-xl sm:flex" aria-hidden>🎓</div>
          </div>
          <div className="relative mt-5 grid grid-cols-3 gap-2 text-center">
            <div className="rounded-2xl bg-white/10 px-2 py-3 backdrop-blur"><p className="text-2xl font-extrabold">{myExams.length}</p><p className="bn text-xs text-blue-100">মোট পরীক্ষা</p></div>
            <div className="rounded-2xl bg-white/10 px-2 py-3 backdrop-blur"><p className="text-2xl font-extrabold">{myExams.filter((e) => submittedExamIds.has(e.id)).length}</p><p className="bn text-xs text-blue-100">শেষ হয়েছে</p></div>
            <div className="rounded-2xl bg-white/10 px-2 py-3 backdrop-blur"><p className="text-2xl font-extrabold">{myExams.filter((e) => !submittedExamIds.has(e.id)).length}</p><p className="bn text-xs text-blue-100">বাকি আছে</p></div>
          </div>
        </section>
        <section>
          <h2 className="mb-3 text-lg font-extrabold">আমার পরীক্ষা</h2>
          {myExams.length === 0 ? <Empty title="এখনো কোনো পরীক্ষা নেই" hint="শিক্ষক শীঘ্রই পরীক্ষা দেবেন।" /> : (
            <div className="space-y-3">
              {myExams.map((e) => { const sched = scheduleState(examConfigOf(e)); return (
                <div key={e.id} className={`${cardCls} transition hover:shadow-[0_12px_32px_rgba(23,42,75,0.10)]`}>
                  <div className="flex items-start gap-3">
                    <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-[#e9efff] to-[#dbe6ff] text-xl" aria-hidden>📝</div>
                    <div className="min-w-0 flex-1">
                      <p className="text-lg font-bold">{e.title}</p>
                      <p className="mt-1"><span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-bold text-[#0f2a4a]">{categoryBadge(e)}</span></p>
                      <p className="mt-1 text-sm text-slate-500">{examMeta(e) ? `${examMeta(e)} · ` : ''}{e.questionCount} টি প্রশ্ন · মোট {fmtMarks(e.questionCount * (e.marksPerQuestion ?? 1))} নম্বর · অধ্যায়/ইউনিট {e.units.join(', ')}{e.timeLimitMinutes ? ` · ${e.timeLimitMinutes} min` : ''}{(e.negativeMark ?? 0) > 0 ? ` · ভুলে −${fmtMarks(e.negativeMark!)}` : ''}</p>
                      {sched === 'not-started' && <p className="mt-1 text-sm font-semibold text-amber-700">🗓️ শুরু হবে: {fmtWhen(e.startsAt)}</p>}
                      {sched === 'ended' && <p className="mt-1 text-sm font-semibold text-red-600">সময় শেষ: {fmtWhen(e.endsAt)}</p>}
                    </div>
                    {submittedExamIds.has(e.id)
                      ? <span className="shrink-0 rounded-full bg-emerald-100 px-3 py-1 text-xs font-bold text-emerald-800">শেষ ✓</span>
                      : sched === 'open'
                        ? <span className="shrink-0 rounded-full bg-slate-100 px-3 py-1 text-xs font-bold text-slate-700">প্রস্তুত</span>
                        : <span className="shrink-0 rounded-full bg-amber-100 px-3 py-1 text-xs font-bold text-amber-800">{sched === 'not-started' ? 'অপেক্ষা করো' : 'বন্ধ'}</span>}
                  </div>
                  {!submittedExamIds.has(e.id) && (
                    <button className={`${btnPrimary} mt-4`} disabled={sched !== 'open'} onClick={() => { setSelectedExam(e); setError(''); setView('instructions') }}>{sched === 'open' ? 'পরীক্ষা খোলো' : sched === 'not-started' ? 'এখনো শুরু হয়নি' : 'সময় শেষ'}</button>
                  )}
                </div>
              ) })}
            </div>
          )}
        </section>
        <section>
          <h2 className="mb-3 text-lg font-extrabold">আমার আগের ফলাফল</h2>
          {session.mode === 'demo' ? (
            myResults.length === 0 ? <Empty title="এখনো ফলাফল নেই" hint="পরীক্ষা শেষ করলে এখানে নম্বর দেখবে।" /> : (
              <div className="space-y-3">{myResults.map((r) => (
                <button key={r.attemptId} className={`${cardCls} w-full text-left`} onClick={() => openResult(r.attemptId)}>
                  <p className="font-bold">{r.examTitle}</p>
                  <p className="text-sm text-slate-500">{fmtDate(r.submittedAt)} · <b className="text-[#0f2a4a]">{r.obtainedMarks}/{r.totalMarks} ({r.percentage}%)</b></p>
                </button>))}</div>
            )
          ) : (
            resultRows.filter((r) => r.status === 'submitted').length === 0
              ? <Empty title="এখনো ফলাফল নেই" hint="পরীক্ষা শেষ করলে এখানে নম্বর দেখবে।" />
              : <div className="space-y-3">{resultRows.filter((r) => r.status === 'submitted').map((r) => {
                  const ex = exams.find((e) => e.id === r.exam_id)
                  const hidden = (ex?.resultMode ?? 'immediate') === 'hidden'
                  const m = ex ? applyMarks({ correct: r.correct_count ?? 0, incorrect: r.incorrect_count ?? 0, questionCount: r.total_marks ?? ex.questionCount }, examConfigOf(ex)) : null
                  return (
                  <button key={r.id} className={`${cardCls} w-full text-left`} onClick={() => openResult(r.id)}>
                    <p className="font-bold">{ex?.title ?? 'Exam'}</p>
                    <p className="text-sm text-slate-500">{r.submitted_at ? fmtDate(r.submitted_at) : ''} · {hidden
                      ? <b className="text-amber-700">ফলাফল এখনো প্রকাশ হয়নি</b>
                      : <b className="text-[#0f2a4a]">{m ? `${fmtMarks(m.obtainedMarks)}/${fmtMarks(m.totalMarks)} (${m.percentage}%)` : `${r.obtained_marks}/${r.total_marks} (${r.percentage}%)`}</b>}</p>
                  </button>) })}</div>
          )}
        </section>
      </div>
    </Shell>
  )
}

// ================= Login =================
function LoginScreen({ db, demoReady, online, onDemo, onSupabase }: {
  db: DemoDb; demoReady: boolean; online: boolean; onDemo: (s: Session) => void; onSupabase: () => Promise<void>
}) {
  const [tab, setTab] = useState<'student' | 'teacher'>('student')
  const [examId, setExamId] = useState('')
  const [pin, setPin] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const useDemo = !supabaseConfigured && demoEnabled

  async function login() {
    setErr(''); setBusy(true)
    try {
      if (useDemo) {
        if (!demoReady) throw new Error('Demo is still loading — wait a moment and try again.')
        if (tab === 'teacher') {
          if (email.trim().toLowerCase() === 'teacher@demo.local' && password === 'teacher123') {
            onDemo({ mode: 'demo', role: 'teacher', name: 'Demo Teacher' }); return
          }
          throw new Error('Wrong demo teacher email or password. See the demo box below.')
        }
        const stu = db.students.find((s) => s.examId.toLowerCase() === examId.trim().toLowerCase() && s.pin === pin && s.isActive)
        if (!stu) throw new Error('পরীক্ষার আইডি বা পিন ভুল হয়েছে। দেখে আবার চেষ্টা করো।')
        onDemo({ mode: 'demo', role: 'student', name: stu.displayName, examId: stu.examId, studentId: stu.id }); return
      }
      if (!supabase) throw new Error('The exam server is not set up yet. Please tell your teacher.')
      if (tab === 'student') {
        if (!isValidExamId(examId)) throw new Error('Write your Exam ID correctly (example: S1001).')
        if (!pin) throw new Error('Write your PIN.')
        const { error } = await supabase.auth.signInWithPassword({ email: studentAuthEmail(examId), password: pin })
        if (error) throw new Error('পরীক্ষার আইডি বা পিন ভুল হয়েছে। দেখে আবার চেষ্টা করো।')
      } else {
        const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
        if (error) throw new Error('Email or password is wrong.')
      }
      await onSupabase()
    } catch (e: any) { setErr(e.message) } finally { setBusy(false) }
  }

  return (
    <div className="mx-auto grid min-h-screen w-full max-w-5xl items-center gap-5 px-4 py-6 lg:grid-cols-[1.05fr_1fr] lg:py-12">
      <section className="relative overflow-hidden rounded-[2rem] bg-gradient-to-br from-[#101b32] via-[#1c3561] to-[#3459a5] p-7 text-white shadow-xl shadow-blue-950/25 lg:p-10">
        <div className="pointer-events-none absolute -right-16 -top-16 h-56 w-56 rounded-full border border-white/10" aria-hidden />
        <div className="pointer-events-none absolute -bottom-24 -left-10 h-64 w-64 rounded-full border border-white/10" aria-hidden />
        <div className="relative">
          <div className="flex items-center gap-3">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-[#6d8df0] to-[#3152b4] text-xl font-extrabold shadow-lg">✎</div>
            <div>
              <p className="text-lg font-extrabold leading-tight">Exam Portal</p>
              <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-blue-200">পরীক্ষা কেন্দ্র</p>
            </div>
          </div>
          <h1 className="bn mt-8 text-3xl font-extrabold leading-snug lg:text-4xl">সব ধরনের পরীক্ষা<br />এক জায়গায়</h1>
          <p className="mt-3 max-w-md text-sm leading-relaxed text-blue-100">All-in-One Digital Examination &amp; Assessment Platform — ক্লাস টেস্ট থেকে বার্ষিক পরীক্ষা, ভর্তি, মডেল টেস্ট আর স্কিল টেস্ট।</p>
          <div className="mt-6 flex flex-wrap gap-2">
            {EXAM_CATEGORIES.map((c) => (
              <span key={c.value} className="bn rounded-full border border-white/25 bg-white/10 px-3 py-1.5 text-xs font-bold backdrop-blur">{c.bn}</span>
            ))}
          </div>
          <p className="bn mt-8 flex items-center gap-2 text-sm text-blue-100"><span aria-hidden>🔒</span> উত্তর সার্ভারে সুরক্ষিত — জমা দেওয়ার আগে কেউ দেখতে পাবে না।</p>
        </div>
      </section>
      <div className="space-y-4">
        {!online && <Notice kind="warn">You are offline. Connect to the internet to log in.</Notice>}
        {!supabaseConfigured && !demoEnabled && (
          <Notice kind="warn"><b>Setup needed:</b> this copy is not connected to Supabase yet. The teacher must add
          VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY (see README), or enable the local demo for testing.</Notice>
        )}
        <div className="grid grid-cols-2 gap-2 rounded-3xl bg-white p-2 ring-1 ring-slate-200" role="tablist" aria-label="Login type">
          {(['student', 'teacher'] as const).map((t) => (
            <button key={t} role="tab" aria-selected={tab === t} onClick={() => { setTab(t); setErr('') }}
              className={`min-h-[52px] rounded-2xl text-base font-bold capitalize ${tab === t ? 'bg-[#0f2a4a] text-white' : 'text-slate-600'}`}>
              {t === 'student' ? 'Student · শিক্ষার্থী' : 'Teacher'}
            </button>
          ))}
        </div>
        <form className={`${cardCls} space-y-4`} onSubmit={(e) => { e.preventDefault(); login() }}>
          {tab === 'student' ? (<>
            <div><label className={labelCls} htmlFor="examId">পরীক্ষার আইডি (Exam ID)</label>
              <input id="examId" className={inputCls} value={examId} onChange={(e) => setExamId(e.target.value)} placeholder="Example: S1001" autoComplete="username" /></div>
            <div><label className={labelCls} htmlFor="pin">পিন (গোপন নম্বর)</label>
              <input id="pin" className={inputCls} type="password" inputMode="numeric" value={pin} onChange={(e) => setPin(e.target.value)} placeholder="••••••" autoComplete="current-password" /></div>
          </>) : (<>
            <div><label className={labelCls} htmlFor="email">Teacher email</label>
              <input id="email" className={inputCls} type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="teacher@example.com" autoComplete="username" /></div>
            <div><label className={labelCls} htmlFor="password">Password</label>
              <input id="password" className={inputCls} type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" autoComplete="current-password" /></div>
          </>)}
          {err && <Notice kind="error">{err}</Notice>}
          <button className={btnPrimary} disabled={busy} type="submit">{busy ? 'ঢুকছে…' : 'লগ ইন করো'}</button>
          <p className="text-center text-xs text-slate-400">পিন ভুলে গেছো? শিক্ষককে বলো — শুধু শিক্ষকই নতুন পিন দিতে পারবেন।</p>
          <p className="text-center text-[11px] text-slate-300">Exam Portal v3.1.0</p>
        </form>
        {useDemo && (
          <Notice kind="warn">
            <b>Local demo mode</b> (not connected to a server — for testing only, data stays in this browser).
            {db.source === 'sample' && <> This copy has no private question bank, so it uses a tiny <b>invented sample set</b> — not the real exam questions.</>}<br />
            Student: Exam ID <b>S1001</b> · PIN <b>123456</b> (also S1002 / 123456)<br />
            Teacher: <b>teacher@demo.local</b> · <b>teacher123</b>
          </Notice>
        )}
        {supabaseConfigured && demoEnabled && (
          <Notice kind="info">Connected to the exam server. Demo mode is also enabled in this build — turn it off for production (VITE_ENABLE_LOCAL_DEMO=false).</Notice>
        )}
      </div>
    </div>
  )
}

// ================= Exam screen =================
function ExamScreen({ attempt, setAttempt, session, online, loading, error, onSubmit }: {
  attempt: AttemptState; setAttempt: (a: AttemptState) => void; session: Session
  online: boolean; loading: boolean; error: string; onSubmit: () => void
}) {
  const [idx, setIdx] = useState(0)
  const [showBn, setShowBn] = useState<Record<string, boolean>>({})
  const [confirm, setConfirm] = useState(false)
  const [now, setNow] = useState(Date.now())
  const submittedRef = useRef(false)
  const q = attempt.paper[idx]
  const answered = attempt.paper.filter((p) => (attempt.answers[p.questionId] ?? '').trim()).length
  const unanswered = attempt.paper.length - answered
  const remaining = attempt.expiresAt ? Math.max(0, Math.floor((new Date(attempt.expiresAt).getTime() - now) / 1000)) : null

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])
  useEffect(() => {
    if (remaining === 0 && !submittedRef.current) { submittedRef.current = true; onSubmit() }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [remaining])

  const persist = (next: AttemptState) => {
    setAttempt(next)
    try { localStorage.setItem(`attempt-${next.attemptId}`, JSON.stringify({ answers: next.answers, translations: next.translations })) } catch { /* ignore */ }
  }
  const setAnswer = (value: string) => {
    const next = { ...attempt, answers: { ...attempt.answers, [q.questionId]: value } }
    persist(next)
    if (session.mode === 'supabase' && supabase && navigator.onLine) {
      supabase.rpc('save_answer', { p_attempt_id: attempt.attemptId, p_question_id: q.questionId, p_answer: value }).then(() => {}, () => {})
    }
  }
  const revealBn = () => {
    setShowBn({ ...showBn, [q.questionId]: true })
    if (!attempt.translations[q.questionId]) {
      persist({ ...attempt, translations: { ...attempt.translations, [q.questionId]: new Date().toISOString() } })
      if (session.mode === 'supabase' && supabase && navigator.onLine) {
        supabase.rpc('log_translation', { p_attempt_id: attempt.attemptId, p_question_id: q.questionId }).then(() => {}, () => {})
      }
    }
  }
  const elapsed = Math.max(0, Math.floor((now - new Date(attempt.startedAt).getTime()) / 1000))
  const shown = remaining !== null ? remaining : elapsed
  const mm = String(Math.floor(shown / 60)).padStart(2, '0')
  const ss = String(shown % 60).padStart(2, '0')

  return (
    <Shell title={attempt.exam.title} subtitle={`${session.name} · ${session.examId ?? ''}`}
      right={<span className={`rounded-full px-4 py-2 text-base font-extrabold ${remaining !== null && remaining < 120 ? 'bg-red-100 text-red-700' : 'bg-violet-100 text-[#0f2a4a]'}`}>⏱️ {mm}:{ss}</span>}>
      <div className="space-y-4">
        {(attempt.exam.negativeMark ?? 0) > 0 && <Notice kind="warn">⚠️ ভুল উত্তরে <b>{fmtMarks(attempt.exam.negativeMark!)}</b> নম্বর কাটা যাবে। নিশ্চিত না হলে উত্তর খালি রাখা ভালো।</Notice>}
        {!online && <Notice kind="warn">Internet is off. Keep answering — answers are saved on this phone and will sync when internet returns. Do not close the page before submitting.</Notice>}
        {error && <Notice kind="error">{error}</Notice>}
        <div>
          <div className="mb-1 flex justify-between text-sm font-semibold">
            <span>প্রশ্ন {idx + 1} / {attempt.paper.length}</span>
            <span className="text-slate-500">{answered}টি দেওয়া হয়েছে · {unanswered}টি বাকি</span>
          </div>
          <div className="h-3 overflow-hidden rounded-full bg-slate-200" role="progressbar" aria-valuenow={answered} aria-valuemax={attempt.paper.length}>
            <div className="h-full rounded-full bg-gradient-to-r from-[#4269df] to-emerald-500 transition-all" style={{ width: `${(answered / attempt.paper.length) * 100}%` }} />
          </div>
        </div>

        <div className={`${cardCls} space-y-4`}>
          <div className="flex flex-wrap gap-2 text-xs font-bold">
            <span className="rounded-full bg-violet-100 px-3 py-1 text-[#0f2a4a]">Chapter/Unit {q.unit}</span>
            <span className="rounded-full bg-slate-100 px-3 py-1 text-slate-600">{q.type}</span>
            <span className="rounded-full bg-slate-100 px-3 py-1 text-slate-600">{q.level}</span>
            <span className="rounded-full bg-slate-100 px-3 py-1 text-slate-600">{q.topic}</span>
            <span className="rounded-full bg-emerald-50 px-3 py-1 text-emerald-700">{fmtMarks(attempt.exam.marksPerQuestion ?? 1)} নম্বর</span>
          </div>
          <p className="text-xl font-bold leading-relaxed">{q.en}</p>
          {showBn[q.questionId]
            ? <p className="bn rounded-2xl bg-amber-50 px-4 py-3 text-lg text-amber-900 ring-1 ring-amber-200">{q.bn}</p>
            : <button className={btnSoft} onClick={revealBn}>🇧🇩 বাংলা দেখাও</button>}

          {q.type === 'MCQ' && q.options ? (
            <div className="space-y-3" role="radiogroup" aria-label="Answer options">
              {q.options.map((o) => {
                const active = attempt.answers[q.questionId] === o.label
                return (
                  <button key={o.label} role="radio" aria-checked={active} onClick={() => setAnswer(o.label)}
                    className={`flex min-h-[60px] w-full items-center gap-3 rounded-2xl px-4 py-3 text-left text-lg ring-2 transition ${active ? 'bg-[#0f2a4a] text-white ring-[#0f2a4a]' : 'bg-white ring-slate-200 hover:ring-slate-400'}`}>
                    <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full font-extrabold ${active ? 'bg-white text-[#0f2a4a]' : 'bg-violet-100 text-[#0f2a4a]'}`}>{o.label}</span>
                    <span>{o.text}</span>
                  </button>
                )
              })}
            </div>
          ) : q.type === 'True/False' ? (
            <div className="grid grid-cols-2 gap-3">
              {['True', 'False'].map((v) => (
                <button key={v} onClick={() => setAnswer(v)} aria-pressed={attempt.answers[q.questionId] === v}
                  className={`min-h-[64px] rounded-2xl text-xl font-extrabold ring-2 ${attempt.answers[q.questionId] === v ? 'bg-[#0f2a4a] text-white ring-[#0f2a4a]' : 'bg-white ring-slate-200'}`}>{v}</button>
              ))}
            </div>
          ) : (
            <div>
              <label className={labelCls} htmlFor="answer">তোমার উত্তর</label>
              <input id="answer" className={`${inputCls} text-lg`} value={attempt.answers[q.questionId] ?? ''}
                onChange={(e) => setAnswer(e.target.value)} placeholder="এখানে উত্তর লেখো…" autoComplete="off" />
              <p className="mt-1 text-xs text-slate-400">Capital letters and full stops do not matter.</p>
            </div>
          )}
        </div>

        <div className="flex gap-3">
          <button className={`${btnSoft} flex-1`} disabled={idx === 0} onClick={() => setIdx(idx - 1)}>← আগের প্রশ্ন</button>
          {idx < attempt.paper.length - 1
            ? <button className={`${btnPrimary} flex-1`} onClick={() => setIdx(idx + 1)}>পরের প্রশ্ন →</button>
            : <button className={`${btnPrimary} flex-1 !bg-emerald-600`} onClick={() => setConfirm(true)}>শেষ করে জমা দাও ✓</button>}
        </div>

        <div className={cardCls}>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-bold text-slate-600">সব প্রশ্ন (নম্বরে চাপ দিলে সেই প্রশ্নে যাবে)</p>
            <p className="flex gap-3 text-xs font-semibold text-slate-500">
              <span><span className="mr-1 inline-block h-2.5 w-2.5 rounded bg-emerald-500" />দেওয়া হয়েছে</span>
              <span><span className="mr-1 inline-block h-2.5 w-2.5 rounded bg-slate-200" />বাকি</span>
              <span><span className="mr-1 inline-block h-2.5 w-2.5 rounded ring-2 ring-[#4269df]" />এখন এখানে</span>
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {attempt.paper.map((p, i) => {
              const done = (attempt.answers[p.questionId] ?? '').trim()
              return (
                <button key={p.questionId} onClick={() => setIdx(i)} aria-label={`Question ${i + 1}${done ? ', answered' : ', not answered'}`}
                  className={`h-11 w-11 rounded-xl text-sm font-extrabold ring-2 transition ${i === idx ? 'ring-[#4269df] ring-offset-2' : 'ring-transparent'} ${done ? 'bg-gradient-to-br from-emerald-400 to-emerald-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}>{i + 1}</button>
              )
            })}
          </div>
          <button className={`${btnPrimary} mt-4 !bg-emerald-600`} onClick={() => setConfirm(true)}>পরীক্ষা জমা দাও</button>
        </div>
      </div>

      {confirm && (
        <div className="fixed inset-0 z-30 flex items-end justify-center bg-black/50 p-4 sm:items-center" role="dialog" aria-modal="true" aria-label="Submit confirmation">
          <div className="w-full max-w-md space-y-4 rounded-3xl bg-white p-6 shadow-xl">
            <h2 className="text-xl font-extrabold">পরীক্ষা জমা দেবে?</h2>
            <p>তুমি <b>{attempt.paper.length}</b>টির মধ্যে <b>{answered}</b>টি প্রশ্নের উত্তর দিয়েছো।
              {unanswered > 0 && <> <span className="font-bold text-red-600">{unanswered}টি প্রশ্ন এখনো খালি।</span></>}
            </p>
            <p className="text-sm text-slate-500">জমা দেওয়ার পর উত্তর বদলানো যাবে না। তারপর নম্বর আর ব্যাখ্যা দেখতে পাবে।</p>
            <button className={`${btnPrimary} !bg-emerald-600`} disabled={loading}
              onClick={() => { submittedRef.current = true; onSubmit() }}>{loading ? 'জমা হচ্ছে…' : 'হ্যাঁ, জমা দাও ✓'}</button>
            <button className={`${btnSoft} w-full`} disabled={loading} onClick={() => setConfirm(false)}>← ফিরে গিয়ে দেখে নাও</button>
          </div>
        </div>
      )}
    </Shell>
  )
}

// ================= Result =================
function ResultScreen({ result, onBack, viewerRole = 'teacher', resultMode = 'immediate' }: {
  result: ExamResult; onBack: () => void; viewerRole?: 'teacher' | 'student'; resultMode?: string
}) {
  const studentView = viewerRole === 'student'
  if (studentView && resultMode === 'hidden') {
    return (
      <div className="space-y-5">
        <div className={`${cardCls} py-10 text-center`}>
          <p className="text-5xl" aria-hidden>📩</p>
          <h1 className="mt-2 text-2xl font-extrabold">{result.examTitle}</h1>
          <p className="bn mt-2 text-slate-600">তোমার পরীক্ষা জমা হয়েছে ✓</p>
          <p className="bn mt-1 text-slate-500">ফলাফল এখনো প্রকাশ হয়নি। শিক্ষক প্রকাশ করলে এখানেই নম্বর দেখতে পাবে।</p>
          <p className="mt-2 text-sm text-slate-400">{fmtDate(result.submittedAt)}</p>
        </div>
        <button className={`${btnSoft} w-full`} onClick={onBack}>← ফিরে যাও</button>
      </div>
    )
  }
  const hideReview = studentView && resultMode === 'score-only'
  const [copied, setCopied] = useState(false)
  const wrong = result.review.filter((r) => !r.isCorrect)
  const copy = async () => {
    try { await navigator.clipboard.writeText(buildReportText(result)); setCopied(true) } catch { setCopied(false) }
  }
  return (
    <div className="print-area space-y-5">
      <div className="relative overflow-hidden rounded-[2rem] bg-gradient-to-br from-[#101b32] via-[#1c3561] to-[#3459a5] p-6 text-center text-white shadow-lg shadow-blue-950/20">
        <div className="pointer-events-none absolute -right-12 -top-16 h-48 w-48 rounded-full border border-white/10" aria-hidden />
        <p className="relative text-5xl" aria-hidden>{result.percentage >= 80 ? '🏆' : result.percentage >= 50 ? '🌟' : '💪'}</p>
        <h1 className="relative mt-2 text-2xl font-extrabold">{result.examTitle}</h1>
        <p className="relative text-sm text-blue-200">{result.studentName} · Exam ID {result.studentExamId} · {fmtDate(result.submittedAt)}</p>
        <p className="relative mt-4 text-5xl font-extrabold">{fmtMarks(result.obtainedMarks)}<span className="text-2xl text-blue-300">/{fmtMarks(result.totalMarks)}</span></p>
        <p className="text-lg font-bold">{result.percentage}%</p>
        <div className="mt-4 grid grid-cols-3 gap-2 text-center text-sm">
          <div className="rounded-2xl bg-emerald-50 py-3"><p className="text-xl font-extrabold text-emerald-700">{result.correct}</p>Correct</div>
          <div className="rounded-2xl bg-red-50 py-3"><p className="text-xl font-extrabold text-red-700">{result.incorrect}</p>Wrong</div>
          <div className="rounded-2xl bg-slate-100 py-3"><p className="text-xl font-extrabold text-slate-600">{result.unanswered}</p>Blank</div>
        </div>
        {(result.negativeMark ?? 0) > 0 && <p className="mt-2 text-sm font-semibold text-red-300">ভুল উত্তরে নেগেটিভ মার্কিং (−{fmtMarks(result.negativeMark!)} করে) কাটা হয়েছে</p>}
        {result.passed != null && <p className={`mt-2 inline-block rounded-full px-4 py-1 text-sm font-extrabold ${result.passed ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-700'}`}>{result.passed ? '✅ পাস' : '❌ পাস হয়নি'} (পাস নম্বর {result.passPercentage}%)</p>}
        <p className="mt-3 text-sm text-blue-200">🇧🇩 Bengali translation used on {result.translationCount} question(s)</p>
        {result.durationSeconds != null && <p className="mt-1 text-sm font-semibold text-blue-100">⏱️ Time taken: {fmtDuration(result.durationSeconds)}</p>}
      </div>

      {hideReview && <Notice kind="info"><span className="bn">শিক্ষক শুধু নম্বর প্রকাশ করেছেন — সঠিক উত্তর ও ব্যাখ্যা এখন দেখানো হচ্ছে না।</span></Notice>}
      {!hideReview && (<>
      <div className={`${cardCls} space-y-4`}>
        <h2 className="text-lg font-extrabold">Chapter/Unit-wise performance</h2>
        {result.unitBreakdown.map((u) => <Bar key={u.unit} label={`Chapter/Unit ${u.unit}`} correct={u.correct} total={u.total} />)}
        <h2 className="pt-2 text-lg font-extrabold">Difficulty</h2>
        {result.difficultyBreakdown.map((d) => <Bar key={d.level} label={d.level} correct={d.correct} total={d.total} />)}
        {result.weakTopics.length > 0 && (<>
          <h2 className="pt-2 text-lg font-extrabold">Needs practice 🎯</h2>
          <div className="flex flex-wrap gap-2">
            {result.weakTopics.map((t) => (
              <span key={`${t.unit}-${t.topic}`} className="rounded-full bg-amber-100 px-3 py-1.5 text-sm font-semibold text-amber-900">
                Chapter/Unit {t.unit} · {t.topic} ({t.correct}/{t.total})
              </span>
            ))}
          </div>
        </>)}
      </div>

      <div className="no-print grid grid-cols-1 gap-3 sm:grid-cols-3">
        <a className={`${btnPrimary} !bg-emerald-600 text-center`} href={whatsappShareUrl(result)} target="_blank" rel="noreferrer">Share on WhatsApp</a>
        <button className={btnSoft} onClick={copy}>{copied ? 'Copied ✓' : 'Copy report'}</button>
        <button className={btnSoft} onClick={() => window.print()}>Print report</button>
      </div>

      <section className="space-y-3">
        <h2 className="text-lg font-extrabold">Review — {wrong.length === 0 ? 'everything correct! 🎉' : 'learn from mistakes'}</h2>
        {result.review.map((r) => (
          <div key={r.questionId} className={`${cardCls} border-l-8 ${r.isCorrect ? '!border-l-emerald-500' : '!border-l-red-500'}`}>
            <p className="text-xs font-bold text-slate-500">Q{r.position} · Chapter/Unit {r.unit} · {r.topic} · {r.level} {r.translationRevealed ? '· 🇧🇩 translation used' : ''}</p>
            <p className="mt-1 text-lg font-bold">{r.isCorrect ? '✅' : '❌'} {r.en}</p>
            <p className="bn text-slate-500">{r.bn}</p>
            <p className="mt-2">Your answer: <b className={r.isCorrect ? 'text-emerald-700' : 'text-red-700'}>{r.studentAnswer || '(blank)'}</b></p>
            {!r.isCorrect && <p>Correct answer: <b className="text-emerald-700">{r.correctAnswer}</b></p>}
            <p className="bn mt-2 rounded-2xl bg-slate-50 px-4 py-3 text-slate-800">💡 {r.explanation}</p>
          </div>
        ))}
      </section>
      </>)}
      <button className={`${btnSoft} no-print w-full`} onClick={onBack}>← Back to dashboard</button>
    </div>
  )
}

// ================= Teacher =================
function TeacherArea(props: {
  session: Session; db: DemoDb; persistDemo: (d: DemoDb) => void; onResetDemo: () => void
  exams: Exam[]; students: StudentRecord[]; questions: Question[]
  results: ExamResult[]; resultRows: any[]
  reloadSupabase: () => Promise<void>; openResult: (id: string) => void; setError: (s: string) => void
}) {
  const { session, db, persistDemo } = props
  const demo = session.mode === 'demo'
  const exams = demo ? db.exams : props.exams
  const students = demo ? db.students : props.students
  const questions = demo ? db.questions : props.questions
  const [tab, setTab] = useState<'overview' | 'exams' | 'questions' | 'students' | 'results'>('overview')
  const [search, setSearch] = useState('')
  const [selectedStudent, setSelectedStudent] = useState<string>('')
  const [msg, setMsg] = useState('')

  const demoResults = db.results
  const totalSubmissions = demo ? demoResults.length : props.resultRows.length
  const avgPct = demo
    ? (demoResults.length ? Math.round(demoResults.reduce((a, r) => a + r.percentage, 0) / demoResults.length) : 0)
    : (props.resultRows.length ? Math.round(props.resultRows.reduce((a, r) => a + Number(r.percentage ?? 0), 0) / props.resultRows.length) : 0)

  const unitAgg = useMemo(() => {
    const m = new Map<number, { total: number; correct: number }>()
    if (demo) for (const r of demoResults) for (const u of r.unitBreakdown) {
      const e = m.get(u.unit) ?? { total: 0, correct: 0 }; e.total += u.total; e.correct += u.correct; m.set(u.unit, e)
    }
    return [...m.entries()].map(([unit, v]) => ({ unit, ...v })).sort((a, b) => a.unit - b.unit)
  }, [demo, demoResults])
  const weakAgg = useMemo(() => {
    const m = new Map<string, { unit: number; topic: string; total: number; correct: number }>()
    if (demo) for (const r of demoResults) for (const item of r.review) {
      const k = `${item.unit}|${item.topic}`; const e = m.get(k) ?? { unit: item.unit, topic: item.topic, total: 0, correct: 0 }
      e.total++; if (item.isCorrect) e.correct++; m.set(k, e)
    }
    return [...m.values()].filter((t) => t.correct < t.total).sort((a, b) => a.correct / a.total - b.correct / b.total).slice(0, 10)
  }, [demo, demoResults])
  const translationTotal = demo ? demoResults.reduce((a, r) => a + r.translationCount, 0) : null

  const studentResults = (stu: StudentRecord) => demo
    ? demoResults.filter((r) => r.studentExamId === stu.examId)
    : props.resultRows.filter((r) => r.student_id === stu.id)
  const filteredStudents = students.filter((s) =>
    `${s.examId} ${s.displayName}`.toLowerCase().includes(search.toLowerCase()))

  return (
    <div className="space-y-5">
      {demo && <Notice kind="warn"><b>Local demo:</b> everything here is stored only in this browser. Connect Supabase for real students (see README).</Notice>}
      {msg && <Notice kind="success">{msg}</Notice>}
      <nav className="no-print flex gap-2 overflow-x-auto pb-1" aria-label="Teacher sections">
        {([['overview', '📊 Overview'], ['exams', '📝 Exams'], ['questions', '❓ Questions'], ['students', '🎒 Students'], ['results', '🏆 Results']] as const).map(([t, label]) => (
          <button key={t} onClick={() => setTab(t)}
            className={`min-h-[48px] shrink-0 rounded-2xl px-4 text-sm font-bold ${tab === t ? 'bg-[#0f2a4a] text-white' : 'bg-white text-slate-600 ring-1 ring-slate-200'}`}>{label}</button>
        ))}
      </nav>

      {tab === 'overview' && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="Registered students" value={students.length} />
            <Stat label="Published exams" value={exams.filter((e) => e.status === 'published').length} />
            <Stat label="Total submissions" value={totalSubmissions} />
            <Stat label="Average score" value={`${avgPct}%`} />
          </div>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {EXAM_CATEGORIES.map((c) => (
              <div key={c.value} className={cardCls}>
                <p className="text-2xl font-extrabold text-[#0f2a4a]">{exams.filter((e) => (e.category ?? 'practice') === c.value).length}</p>
                <p className="mt-1 text-sm font-medium text-slate-500">{c.label}<br /><span className="bn">{c.bn}</span></p>
              </div>
            ))}
          </div>
          <div className="grid gap-5 lg:grid-cols-2">
            <div className={`${cardCls} space-y-3`}>
              <h2 className="text-lg font-extrabold">Chapter/Unit-wise performance (all students)</h2>
              {demo ? (unitAgg.length ? unitAgg.map((u) => <Bar key={u.unit} label={`Chapter/Unit ${u.unit}`} correct={u.correct} total={u.total} />)
                : <p className="text-sm text-slate-500">No submissions yet.</p>)
                : <p className="text-sm text-slate-500">Open a result in the Results tab for unit-wise detail, or export from Supabase (see README analytics queries).</p>}
              {translationTotal !== null && <p className="pt-1 text-sm text-slate-600">🇧🇩 Bengali translation revealed <b>{translationTotal}</b> time(s) across all submissions.</p>}
            </div>
            <div className={`${cardCls} space-y-3`}>
              <h2 className="text-lg font-extrabold">Weakest topics</h2>
              {demo ? (weakAgg.length ? weakAgg.map((t) => <Bar key={`${t.unit}-${t.topic}`} label={`Unit ${t.unit} · ${t.topic}`} correct={t.correct} total={t.total} />)
                : <p className="text-sm text-slate-500">No weak topics yet.</p>)
                : <p className="text-sm text-slate-500">Weak topics are shown inside each student's detailed result.</p>}
            </div>
          </div>
          <div className={cardCls}>
            <h2 className="mb-3 text-lg font-extrabold">Recent activity</h2>
            {demo ? (demoResults.length ? (
              <ul className="divide-y divide-slate-100">{[...demoResults].sort((a, b) => b.submittedAt.localeCompare(a.submittedAt)).slice(0, 8).map((r) => (
                <li key={r.attemptId} className="flex flex-wrap items-center justify-between gap-2 py-3">
                  <span><b>{r.studentName}</b> ({r.studentExamId}) · {r.examTitle}<br /><span className="text-sm text-slate-500">{fmtDate(r.submittedAt)} · 🇧🇩 ×{r.translationCount}</span></span>
                  <span className="flex items-center gap-2"><b className="text-[#0f2a4a]">{r.percentage}%</b>
                    <button className={btnSoft} onClick={() => props.openResult(r.attemptId)}>Report</button></span>
                </li>))}</ul>
            ) : <p className="text-sm text-slate-500">No submissions yet.</p>)
            : (props.resultRows.length ? (
              <ul className="divide-y divide-slate-100">{props.resultRows.slice(0, 8).map((r) => (
                <li key={r.attempt_id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                  <span><b>{r.student_name}</b> ({r.student_exam_id}) · {r.exam_title}<br /><span className="text-sm text-slate-500">{r.submitted_at ? fmtDate(r.submitted_at) : ''}</span></span>
                  <span className="flex items-center gap-2"><b className="text-[#0f2a4a]">{r.percentage}%</b>
                    <button className={btnSoft} onClick={() => props.openResult(r.attempt_id)}>Report</button></span>
                </li>))}</ul>
            ) : <p className="text-sm text-slate-500">No submissions yet.</p>)}
          </div>
          <div className={cardCls}>
            <h2 className="mb-3 text-lg font-extrabold">Student performance</h2>
            <input className={inputCls} placeholder="Search by Exam ID or name…" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search students" />
            <ul className="mt-3 divide-y divide-slate-100">
              {filteredStudents.map((s) => {
                const rs = studentResults(s)
                const avg = rs.length ? Math.round(rs.reduce((a: number, r: any) => a + Number(r.percentage ?? 0), 0) / rs.length) : null
                return (
                  <li key={s.id} className="py-3">
                    <button className="flex w-full flex-wrap items-center justify-between gap-2 text-left"
                      onClick={() => setSelectedStudent(selectedStudent === s.id ? '' : s.id)}>
                      <span><b>{s.displayName}</b> <span className="text-slate-500">({s.examId})</span></span>
                      <span className="text-sm text-slate-500">{rs.length} exam(s){avg !== null ? ` · avg ${avg}%` : ''} {selectedStudent === s.id ? '▲' : '▼'}</span>
                    </button>
                    {selectedStudent === s.id && (
                      <div className="mt-2 space-y-2 rounded-2xl bg-slate-50 p-4">
                        {rs.length === 0 ? <p className="text-sm text-slate-500">No submissions yet.</p> :
                          rs.map((r: any) => (
                            <div key={r.attemptId ?? r.attempt_id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                              <span>{r.examTitle ?? r.exam_title} · {fmtDate(r.submittedAt ?? r.submitted_at)} · <b>{r.percentage}%</b>
                                {demo && <> · 🇧🇩 ×{r.translationCount} · weak: {r.weakTopics.slice(0, 3).map((t: any) => `Ch.${t.unit} ${t.topic}`).join(', ') || 'none'}</>}</span>
                              <button className={btnSoft} onClick={() => props.openResult(r.attemptId ?? r.attempt_id)}>Full report</button>
                            </div>
                          ))}
                      </div>
                    )}
                  </li>
                )
              })}
            </ul>
            {filteredStudents.length === 0 && <p className="mt-3 text-sm text-slate-500">No students match “{search}”.</p>}
          </div>
        </div>
      )}

      {tab === 'exams' && <ExamManager {...props} exams={exams} students={students} questions={questions} setMsg={setMsg} />}
      {tab === 'questions' && <QuestionManager {...props} questions={questions} setMsg={setMsg} />}
      {tab === 'students' && <StudentManager {...props} students={students} setMsg={setMsg} />}
      {tab === 'results' && (
        <div className={cardCls}>
          <h2 className="mb-3 text-lg font-extrabold">All submissions</h2>
          {demo ? (demoResults.length ? (
            <ul className="divide-y divide-slate-100">{demoResults.map((r) => (
              <li key={r.attemptId} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <span><b>{r.studentName}</b> ({r.studentExamId}) · {r.examTitle}<br />
                  <span className="text-sm text-slate-500">{fmtDate(r.submittedAt)} · {r.obtainedMarks}/{r.totalMarks} · 🇧🇩 ×{r.translationCount}</span></span>
                <span className="flex gap-2">
                  <a className={btnSoft} href={whatsappShareUrl(r)} target="_blank" rel="noreferrer">WhatsApp</a>
                  <button className={btnSoft} onClick={() => props.openResult(r.attemptId)}>Report</button>
                </span>
              </li>))}</ul>
          ) : <p className="text-sm text-slate-500">No submissions yet.</p>)
          : (props.resultRows.length ? (
            <ul className="divide-y divide-slate-100">{props.resultRows.map((r) => (
              <li key={r.attempt_id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <span><b>{r.student_name}</b> ({r.student_exam_id}) · {r.exam_title}<br />
                  <span className="text-sm text-slate-500">{r.submitted_at ? fmtDate(r.submitted_at) : ''} · {r.obtained_marks}/{r.total_marks} ({r.percentage}%)</span></span>
                <button className={btnSoft} onClick={() => props.openResult(r.attempt_id)}>Report</button>
              </li>))}</ul>
          ) : <p className="text-sm text-slate-500">No submissions yet.</p>)}
        </div>
      )}
      {demo && (
        <button className={btnDanger} onClick={() => { if (confirm('Reset all demo data to the original seed?')) { props.onResetDemo(); setMsg('Demo data reset.') } }}>
          Reset demo data
        </button>
      )}
    </div>
  )
}

// ---------- Exam management ----------
function ExamManager(props: any) {
  const { session, db, persistDemo, exams, students, questions, setMsg, setError, reloadSupabase } = props
  const demo = session.mode === 'demo'
  const blank: Exam = { id: '', title: '', description: '', status: 'draft', units: [1], questionCount: 20, difficulties: ['Medium', 'Hard'], types: ['MCQ'], timeLimitMinutes: null, randomizeQuestions: true, randomizeOptions: true, className: 'Class 5', subject: 'English', category: 'academic', examType: 'Weekly Test', chapter: '', marksPerQuestion: 1, negativeMark: 0, passPercentage: null, startsAt: null, endsAt: null, resultMode: 'immediate', assignedStudentIds: [] }
  const [form, setForm] = useState<Exam | null>(null)
  const [busy, setBusy] = useState(false)
  const [catFilter, setCatFilter] = useState('all')
  const poolCount = form ? questions.filter((q: Question) => form.units.includes(q.unit) && form.difficulties.includes(q.level) && form.types.includes(q.type) && (!q.subject || !form.subject || q.subject === form.subject) && (!q.className || !form.className || q.className === form.className)).length : 0

  async function save() {
    if (!form) return
    if (!form.title.trim()) { setError('Exam title is required.'); return }
    if (form.units.length === 0 || form.difficulties.length === 0 || form.types.length === 0) { setError('Pick at least one unit, difficulty and question type.'); return }
    setBusy(true); setError('')
    try {
      const cfg = examConfigOf(form)
      if (demo) {
        const exam = { ...form, id: form.id || `exam-${uid()}` }
        persistDemo({ ...db, exams: form.id ? db.exams.map((e: Exam) => e.id === form.id ? exam : e) : [exam, ...db.exams] })
      } else if (supabase) {
        const baseRow = { title: form.title, description: encodeExamDescription(cfg, form.description), status: form.status, question_count: form.questionCount, difficulties: form.difficulties, question_types: form.types, time_limit_minutes: form.timeLimitMinutes, randomize_questions: form.randomizeQuestions, randomize_options: form.randomizeOptions }
        // Dual-write migration-0004 columns when they exist; fall back to the
        // description-encoded config alone on the current (pre-migration) DB.
        const fullRow = { ...baseRow, ...configColumns(cfg) }
        const missingColumn = (e: any) => /column|schema cache|PGRST204|42703/i.test(`${e?.code ?? ''} ${e?.message ?? ''}`)
        let examId = form.id
        if (examId) {
          let { error } = await supabase.from('exams').update(fullRow).eq('id', examId)
          if (error && missingColumn(error)) ({ error } = await supabase.from('exams').update(baseRow).eq('id', examId))
          if (error) throw error
        } else {
          let res = await supabase.from('exams').insert(fullRow).select().single()
          if (res.error && missingColumn(res.error)) res = await supabase.from('exams').insert(baseRow).select().single()
          if (res.error) throw res.error; examId = res.data.id
        }
        await supabase.from('exam_units').delete().eq('exam_id', examId)
        const { error: uErr } = await supabase.from('exam_units').insert(form.units.map((unit) => ({ exam_id: examId, unit })))
        if (uErr) throw uErr
        await supabase.from('exam_assignments').delete().eq('exam_id', examId)
        if (form.assignedStudentIds.length) {
          const { error: aErr } = await supabase.from('exam_assignments').insert(form.assignedStudentIds.map((student_id: string) => ({ exam_id: examId, student_id })))
          if (aErr) throw aErr
        }
        await reloadSupabase()
      }
      setForm(null); setMsg('Exam saved.')
    } catch (e: any) { setError(e.message) } finally { setBusy(false) }
  }

  async function setStatus(exam: Exam, status: Exam['status']) {
    setError('')
    if (demo) persistDemo({ ...db, exams: db.exams.map((e: Exam) => e.id === exam.id ? { ...e, status } : e) })
    else if (supabase) { const { error } = await supabase.from('exams').update({ status }).eq('id', exam.id); if (error) setError(error.message); else await reloadSupabase() }
    setMsg(`Exam ${status}.`)
  }

  const toggle = <T,>(arr: T[], v: T) => arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]

  return (
    <div className="space-y-4">
      <button className={btnPrimary} onClick={() => setForm({ ...blank })}>+ Create exam</button>
      {form && (
        <div className={`${cardCls} space-y-4`}>
          <h3 className="text-lg font-extrabold">{form.id ? 'Edit exam' : 'New exam'}</h3>
          <div><label className={labelCls}>Title</label><input className={inputCls} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="Example: Class 5 Math — Chapter 1 Test" /></div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div><label className={labelCls}>Class</label><select className={inputCls} value={form.className ?? 'Class 5'} onChange={(e) => setForm({ ...form, className: e.target.value })}>{CLASSES.map((c) => <option key={c}>{c}</option>)}</select></div>
            <div><label className={labelCls}>Subject</label><select className={inputCls} value={form.subject ?? 'English'} onChange={(e) => setForm({ ...form, subject: e.target.value })}>{SUBJECTS.map((s) => <option key={s}>{s}</option>)}</select></div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div><label className={labelCls}>Examination category</label>
              <select className={inputCls} value={form.category ?? 'academic'}
                onChange={(e) => { const cat = e.target.value as Exam['category']; setForm({ ...form, category: cat, examType: categoryDef(cat).types[0].value }) }}>
                {EXAM_CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label} · {c.bn}</option>)}
              </select></div>
            <div><label className={labelCls}>Examination type</label>
              <select className={inputCls} value={form.examType ?? categoryDef(form.category).types[0].value}
                onChange={(e) => setForm({ ...form, examType: e.target.value })}>
                {categoryDef(form.category).types.map((t) => <option key={t.value} value={t.value}>{t.value} · {t.bn}</option>)}
              </select></div>
          </div>
          <div><label className={labelCls}>Chapter / topic name (optional)</label>
            <input className={inputCls} value={form.chapter ?? ''} onChange={(e) => setForm({ ...form, chapter: e.target.value })} placeholder="Example: Chapter 3 — Fractions" /></div>
          <div><label className={labelCls}>Description / instructions</label><textarea className={inputCls} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} rows={2} /></div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div><label className={labelCls}>Marks per question</label>
              <input type="number" min={0.25} step={0.25} className={inputCls} value={form.marksPerQuestion ?? 1}
                onChange={(e) => setForm({ ...form, marksPerQuestion: Number(e.target.value) || 1 })} /></div>
            <div><label className={labelCls}>Negative mark per wrong (0 = off)</label>
              <input type="number" min={0} step={0.25} className={inputCls} value={form.negativeMark ?? 0}
                onChange={(e) => setForm({ ...form, negativeMark: Number(e.target.value) || 0 })} /></div>
            <div><label className={labelCls}>Pass percentage (blank = none)</label>
              <input type="number" min={0} max={100} className={inputCls} value={form.passPercentage ?? ''}
                onChange={(e) => setForm({ ...form, passPercentage: e.target.value ? Number(e.target.value) : null })} /></div>
          </div>
          <p className="text-sm text-slate-500">Total marks: <b>{fmtMarks(form.questionCount * (form.marksPerQuestion ?? 1))}</b>
            {(form.negativeMark ?? 0) > 0 && <> · wrong answer: <b className="text-red-600">−{fmtMarks(form.negativeMark!)}</b></>}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <div><label className={labelCls}>Opens at (blank = now)</label>
              <input type="datetime-local" className={inputCls} value={form.startsAt ? form.startsAt.slice(0, 16) : ''}
                onChange={(e) => setForm({ ...form, startsAt: e.target.value ? new Date(e.target.value).toISOString() : null })} /></div>
            <div><label className={labelCls}>Closes at (blank = never)</label>
              <input type="datetime-local" className={inputCls} value={form.endsAt ? form.endsAt.slice(0, 16) : ''}
                onChange={(e) => setForm({ ...form, endsAt: e.target.value ? new Date(e.target.value).toISOString() : null })} /></div>
          </div>
          <div><label className={labelCls}>Result publication</label>
            <select className={inputCls} value={form.resultMode ?? 'immediate'}
              onChange={(e) => setForm({ ...form, resultMode: e.target.value as Exam['resultMode'] })}>
              {RESULT_MODES.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
            </select></div>
          <div>
            <span className={labelCls}>Chapter / Unit numbers</span>
            <div className="flex flex-wrap gap-2">{ALL_UNITS.map((u) => (
              <button key={u} onClick={() => setForm({ ...form, units: toggle(form.units, u).sort((a, b) => a - b) })}
                className={`h-11 min-w-11 rounded-xl px-2 font-bold ${form.units.includes(u) ? 'bg-[#0f2a4a] text-white' : 'bg-slate-100 text-slate-600'}`}>{u}</button>))}
            </div>
            <p className="mt-1 text-xs text-slate-500">Questions available for this selection: <b>{poolCount}</b>{poolCount < form.questionCount && <span className="font-bold text-red-600"> — not enough for {form.questionCount} questions!</span>}</p>
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <div><label className={labelCls}>Question count</label><input type="number" min={1} max={200} className={inputCls} value={form.questionCount} onChange={(e) => setForm({ ...form, questionCount: Number(e.target.value) })} /></div>
            <div><label className={labelCls}>Time limit (minutes, blank = none)</label><input type="number" min={1} className={inputCls} value={form.timeLimitMinutes ?? ''} onChange={(e) => setForm({ ...form, timeLimitMinutes: e.target.value ? Number(e.target.value) : null })} /></div>
            <div><label className={labelCls}>Status</label>
              <select className={inputCls} value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value as Exam['status'] })}>
                <option value="draft">Draft</option><option value="published">Published</option><option value="archived">Archived</option>
              </select></div>
          </div>
          <div>
            <span className={labelCls}>Difficulty</span>
            <div className="flex gap-2">{(['Medium', 'Hard'] as Level[]).map((l) => (
              <button key={l} onClick={() => setForm({ ...form, difficulties: toggle(form.difficulties, l) })}
                className={`min-h-[48px] rounded-2xl px-4 font-bold ${form.difficulties.includes(l) ? 'bg-[#0f2a4a] text-white' : 'bg-slate-100 text-slate-600'}`}>{l}</button>))}
            </div>
          </div>
          <div>
            <span className={labelCls}>Question types</span>
            <div className="flex flex-wrap gap-2">{ALL_TYPES.map((t) => (
              <button key={t} onClick={() => setForm({ ...form, types: toggle(form.types, t) })}
                className={`min-h-[48px] rounded-2xl px-3 text-sm font-bold ${form.types.includes(t) ? 'bg-[#0f2a4a] text-white' : 'bg-slate-100 text-slate-600'}`}>{t}</button>))}
            </div>
          </div>
          <div className="flex flex-wrap gap-4 text-sm font-semibold">
            <label className="flex items-center gap-2"><input type="checkbox" className="h-5 w-5" checked={form.randomizeQuestions} onChange={(e) => setForm({ ...form, randomizeQuestions: e.target.checked })} /> Randomize question order</label>
            <label className="flex items-center gap-2"><input type="checkbox" className="h-5 w-5" checked={form.randomizeOptions} onChange={(e) => setForm({ ...form, randomizeOptions: e.target.checked })} /> Randomize MCQ options</label>
          </div>
          <div>
            <span className={labelCls}>Assign to students</span>
            {students.length === 0 ? <p className="text-sm text-slate-500">No students yet — add students first.</p> : (
              <div className="space-y-2">{students.map((s: any) => (
                <label key={s.id} className="flex min-h-[44px] items-center gap-3 rounded-2xl bg-slate-50 px-4">
                  <input type="checkbox" className="h-5 w-5" checked={form.assignedStudentIds.includes(s.id)}
                    onChange={() => setForm({ ...form, assignedStudentIds: toggle(form.assignedStudentIds, s.id) })} />
                  <span><b>{s.displayName}</b> <span className="text-slate-500">({s.examId})</span></span>
                </label>))}
              </div>
            )}
          </div>
          <div className="flex gap-3">
            <button className={`${btnPrimary} flex-1`} disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save exam'}</button>
            <button className={btnSoft} onClick={() => setForm(null)}>Cancel</button>
          </div>
        </div>
      )}
      <select className={inputCls} value={catFilter} onChange={(e) => setCatFilter(e.target.value)} aria-label="Filter exams by category">
        <option value="all">All categories · সব ক্যাটাগরি</option>
        {EXAM_CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label} · {c.bn}</option>)}
      </select>
      <div className="space-y-3">
        {exams.filter((e: Exam) => catFilter === 'all' || (e.category ?? 'practice') === catFilter).map((e: Exam) => (
          <div key={e.id} className={cardCls}>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="text-lg font-bold">{e.title}</p>
                <p className="mt-1"><span className="rounded-full bg-[#0f2a4a] px-2.5 py-0.5 text-xs font-bold text-white">{categoryDef(e.category).label} · {e.examType ?? ''}</span></p>
                <p className="text-sm text-slate-500">{examMeta(e) ? `${examMeta(e)} · ` : ''}{e.chapter ? `${e.chapter} · ` : ''}{e.questionCount} টি প্রশ্ন · মোট {fmtMarks(e.questionCount * (e.marksPerQuestion ?? 1))} নম্বর{(e.negativeMark ?? 0) > 0 ? ` · negative −${fmtMarks(e.negativeMark!)}` : ''} · অধ্যায়/ইউনিট {e.units.join(', ')} · {e.difficulties.join('/')} · {e.timeLimitMinutes ? `${e.timeLimitMinutes} min` : 'no timer'} · {e.assignedStudentIds.length} student(s){e.resultMode && e.resultMode !== 'immediate' ? ` · result: ${e.resultMode}` : ''}{e.startsAt ? ` · opens ${fmtWhen(e.startsAt)}` : ''}{e.endsAt ? ` · closes ${fmtWhen(e.endsAt)}` : ''}</p>
              </div>
              <span className={`rounded-full px-3 py-1 text-xs font-bold ${e.status === 'published' ? 'bg-emerald-100 text-emerald-800' : e.status === 'draft' ? 'bg-amber-100 text-amber-800' : 'bg-slate-200 text-slate-600'}`}>{e.status}</span>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <button className={btnSoft} onClick={() => setForm({ ...e })}>Edit</button>
              {e.status !== 'published' && <button className={btnSoft} onClick={() => setStatus(e, 'published')}>Publish</button>}
              {e.status === 'published' && <button className={btnSoft} onClick={() => setStatus(e, 'draft')}>Unpublish</button>}
              {e.status !== 'archived' && <button className={btnDanger} onClick={() => setStatus(e, 'archived')}>Archive</button>}
            </div>
          </div>
        ))}
        {exams.length === 0 && <Empty title="No exams yet" hint="Create your first exam above." />}
      </div>
    </div>
  )
}

// ---------- Question management ----------
function QuestionManager(props: any) {
  const { session, db, persistDemo, questions, setMsg, setError, reloadSupabase } = props
  const demo = session.mode === 'demo'
  const [unitFilter, setUnitFilter] = useState('all')
  const [levelFilter, setLevelFilter] = useState('all')
  const [typeFilter, setTypeFilter] = useState('all')
  const [classFilter, setClassFilter] = useState('all')
  const [subjectFilter, setSubjectFilter] = useState('all')
  const [form, setForm] = useState<Question | null>(null)
  const [importPreview, setImportPreview] = useState<{ valid: Question[]; errors: string[] } | null>(null)
  const [busy, setBusy] = useState(false)
  const filtered = questions.filter((q: Question) =>
    (unitFilter === 'all' || q.unit === Number(unitFilter)) &&
    (levelFilter === 'all' || q.level === levelFilter) &&
    (classFilter === 'all' || (q.className ?? '') === classFilter) &&
    (subjectFilter === 'all' || (q.subject ?? '') === subjectFilter) &&
    (typeFilter === 'all' || q.type === typeFilter))

  async function saveQuestion(q: Question) {
    if (demo) {
      const tagged = { ...q, topic: withTag(q.className ?? '', q.subject ?? '', q.topic || 'General') }; persistDemo({ ...db, questions: db.questions.some((x: Question) => x.id === q.id) ? db.questions.map((x: Question) => x.id === q.id ? tagged : x) : [tagged, ...db.questions] })
      return
    }
    if (!supabase) return
    const row = { unit: q.unit, level: q.level, type: q.type, topic: withTag(q.className ?? '', q.subject ?? '', q.topic || 'General'), prompt_en: q.en, prompt_bn: q.bn, answer_text: q.answer, explanation_bn: q.explanation, source_id: q.sourceId ?? null }
    // Dual-write class/subject columns when migration 0004 has run; fall back
    // to the topic tag alone on the current (pre-migration) database.
    const fullRow = { ...row, class_name: q.className ?? '', subject: q.subject ?? '' }
    const missingColumn = (e: any) => /column|schema cache|PGRST204|42703/i.test(`${e?.code ?? ''} ${e?.message ?? ''}`)
    let qid = q.id
    if (qid.startsWith('imp-') || qid.startsWith('new-')) {
      let { data, error } = await supabase.from('questions').insert(fullRow).select().single()
      if (error && missingColumn(error)) ({ data, error } = await supabase.from('questions').insert(row).select().single())
      if (error) throw error; qid = data.id
    } else {
      let { error } = await supabase.from('questions').update(fullRow).eq('id', qid)
      if (error && missingColumn(error)) ({ error } = await supabase.from('questions').update(row).eq('id', qid))
      if (error) throw error
      await supabase.from('question_options').delete().eq('question_id', qid)
    }
    if (q.type === 'MCQ' && q.options) {
      const { error } = await supabase.from('question_options').insert(
        q.options.map((text, i) => ({ question_id: qid, label: 'ABCD'[i], option_text: text, sort_order: i, is_correct: 'ABCD'[i] === q.answer })))
      if (error) throw error
    }
  }

  async function onImportFile(file: File) {
    try {
      const parsed = JSON.parse(await file.text())
      setImportPreview(validateQuestionImport(parsed))
    } catch { setImportPreview({ valid: [], errors: ['That file is not valid JSON.'] }) }
  }
  async function confirmImport() {
    if (!importPreview?.valid.length) return
    setBusy(true); setError('')
    try {
      if (demo) persistDemo({ ...db, questions: [...importPreview.valid, ...db.questions] })
      else { for (const q of importPreview.valid) await saveQuestion(q); await reloadSupabase() }
      setMsg(`Imported ${importPreview.valid.length} question(s).`)
      setImportPreview(null)
    } catch (e: any) { setError(e.message) } finally { setBusy(false) }
  }

  return (
    <div className="space-y-4">
      <div className={`${cardCls} space-y-3`}>
        <p className="font-bold">{questions.length} questions in the bank
          <span className="font-normal text-slate-500"> · Chapters/Units: {[...new Set<number>(questions.map((q: Question) => q.unit))].sort((a, b) => a - b).join(', ') || 'none'}</span></p>
        <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-5">
          <select className={inputCls} value={classFilter} onChange={(e) => setClassFilter(e.target.value)} aria-label="Filter by class">
            <option value="all">All classes</option>{CLASSES.map((c) => <option key={c}>{c}</option>)}
          </select>
          <select className={inputCls} value={subjectFilter} onChange={(e) => setSubjectFilter(e.target.value)} aria-label="Filter by subject">
            <option value="all">All subjects</option>{SUBJECTS.map((c) => <option key={c}>{c}</option>)}
          </select>
          <select className={inputCls} value={unitFilter} onChange={(e) => setUnitFilter(e.target.value)} aria-label="Filter by unit">
            <option value="all">All chapters/units</option>{ALL_UNITS.map((u) => <option key={u} value={u}>Chapter/Unit {u}</option>)}
          </select>
          <select className={inputCls} value={levelFilter} onChange={(e) => setLevelFilter(e.target.value)} aria-label="Filter by difficulty">
            <option value="all">All difficulties</option><option>Medium</option><option>Hard</option>
          </select>
          <select className={inputCls} value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} aria-label="Filter by type">
            <option value="all">All types</option>{ALL_TYPES.map((t) => <option key={t}>{t}</option>)}
          </select>
        </div>
        <div className="flex flex-wrap gap-2">
          <button className={btnSoft} onClick={() => setForm({ id: `new-${uid()}`, unit: 1, level: 'Medium', type: 'MCQ', topic: '', en: '', bn: '', answer: 'A', explanation: '', options: ['', '', '', ''], className: 'Class 5', subject: 'English' })}>+ Add question</button>
          <label className={`${btnSoft} cursor-pointer`}>
            Import questions (JSON)
            <input type="file" accept="application/json,.json" className="hidden" onChange={(e) => e.target.files?.[0] && onImportFile(e.target.files[0])} />
          </label>
        </div>
        {importPreview && (
          <div className="space-y-2 rounded-2xl bg-slate-50 p-4 ring-1 ring-slate-200">
            <p className="font-bold">Import preview: {importPreview.valid.length} valid, {importPreview.errors.length} problem(s)</p>
            {importPreview.errors.slice(0, 10).map((e, i) => <p key={i} className="text-sm text-red-700">• {e}</p>)}
            {importPreview.valid.slice(0, 3).map((q) => <p key={q.id} className="text-sm">Chapter/Unit {q.unit} · {q.type} · {q.en}</p>)}
            <div className="flex gap-2">
              <button className={btnPrimary} disabled={busy || !importPreview.valid.length} onClick={confirmImport}>{busy ? 'Importing…' : `Import ${importPreview.valid.length} questions`}</button>
              <button className={btnSoft} onClick={() => setImportPreview(null)}>Cancel</button>
            </div>
          </div>
        )}
      </div>

      {form && (
        <div className={`${cardCls} space-y-3`}>
          <h3 className="text-lg font-extrabold">{form.id.startsWith('new-') ? 'New question' : 'Edit question'}</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            <div><label className={labelCls}>Class</label><select className={inputCls} value={form.className ?? 'Class 5'} onChange={(e) => setForm({ ...form, className: e.target.value })}>{CLASSES.map((c) => <option key={c}>{c}</option>)}</select></div>
            <div><label className={labelCls}>Subject</label><select className={inputCls} value={form.subject ?? 'English'} onChange={(e) => setForm({ ...form, subject: e.target.value })}>{SUBJECTS.map((s) => <option key={s}>{s}</option>)}</select></div>
          </div>
          <div className="grid gap-3 sm:grid-cols-4">
            <div><label className={labelCls}>Chapter / Unit</label><select className={inputCls} value={form.unit} onChange={(e) => setForm({ ...form, unit: Number(e.target.value) })}>{ALL_UNITS.map((u) => <option key={u} value={u}>{u}</option>)}</select></div>
            <div><label className={labelCls}>Level</label><select className={inputCls} value={form.level} onChange={(e) => setForm({ ...form, level: e.target.value as Level })}><option>Medium</option><option>Hard</option></select></div>
            <div><label className={labelCls}>Type</label><select className={inputCls} value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value as QuestionType, options: e.target.value === 'MCQ' ? (form.options ?? ['', '', '', '']) : undefined, answer: e.target.value === 'MCQ' ? 'A' : form.answer })}>{ALL_TYPES.map((t) => <option key={t}>{t}</option>)}</select></div>
            <div><label className={labelCls}>Topic</label><input className={inputCls} value={form.topic} onChange={(e) => setForm({ ...form, topic: e.target.value })} /></div>
          </div>
          <div><label className={labelCls}>Question</label><textarea className={inputCls} rows={2} value={form.en} onChange={(e) => setForm({ ...form, en: e.target.value })} /></div>
          <div><label className={labelCls}>Bangla meaning (optional)</label><textarea className={`${inputCls} bn`} rows={2} value={form.bn} onChange={(e) => setForm({ ...form, bn: e.target.value })} /></div>
          {form.type === 'MCQ' && form.options && (
            <div className="space-y-2">
              <span className={labelCls}>Options (tap the letter of the correct one)</span>
              {form.options.map((opt, i) => (
                <div key={i} className="flex items-center gap-2">
                  <button onClick={() => setForm({ ...form, answer: 'ABCD'[i] })} aria-label={`Mark option ${'ABCD'[i]} correct`}
                    className={`h-11 w-11 shrink-0 rounded-xl font-extrabold ${form.answer === 'ABCD'[i] ? 'bg-emerald-600 text-white' : 'bg-slate-100'}`}>{'ABCD'[i]}</button>
                  <input className={inputCls} value={opt} onChange={(e) => { const options = [...form.options!]; options[i] = e.target.value; setForm({ ...form, options }) }} placeholder={`Option ${'ABCD'[i]}`} />
                </div>
              ))}
            </div>
          )}
          {form.type !== 'MCQ' && (
            <div><label className={labelCls}>Correct answer (text)</label><input className={inputCls} value={form.answer} onChange={(e) => setForm({ ...form, answer: e.target.value })} /></div>
          )}
          <div><label className={labelCls}>Explanation (Bangla, shown after submit)</label><textarea className={`${inputCls} bn`} rows={2} value={form.explanation} onChange={(e) => setForm({ ...form, explanation: e.target.value })} /></div>
          <div className="flex gap-3">
            <button className={`${btnPrimary} flex-1`} disabled={busy} onClick={async () => {
              if (!form.en.trim() || !form.answer.trim() || (form.type === 'MCQ' && form.options?.some((o) => !o.trim()))) { setError('Fill the question, all options and the correct answer.'); return }
              setBusy(true); setError('')
              try { await saveQuestion(form); if (!demo) await reloadSupabase(); setForm(null); setMsg('Question saved.') }
              catch (e: any) { setError(e.message) } finally { setBusy(false) }
            }}>{busy ? 'Saving…' : 'Save question'}</button>
            <button className={btnSoft} onClick={() => setForm(null)}>Cancel</button>
          </div>
        </div>
      )}

      <p className="text-sm text-slate-500">Showing {Math.min(filtered.length, 100)} of {filtered.length} matching questions.</p>
      <div className="space-y-3">
        {filtered.slice(0, 100).map((q: Question) => (
          <div key={q.id} className={cardCls}>
            <p className="text-xs font-bold text-slate-500">{[q.className, q.subject].filter(Boolean).join(' · ')}{q.subject ? ' · ' : ''}Chapter/Unit {q.unit} · {q.level} · {q.type} · {parseTag(q.topic).rest}</p>
            <p className="mt-1 font-bold">{q.en}</p>
            <p className="bn text-sm text-slate-500">{q.bn}</p>
            {q.options && <p className="mt-1 text-sm text-slate-600">{q.options.map((o, i) => `${'ABCD'[i]}. ${o}`).join('  ·  ')}</p>}
            <p className="mt-1 text-sm">Answer: <b className="text-emerald-700">{q.answer}</b></p>
            <button className={`${btnSoft} mt-2`} onClick={() => setForm({ ...q, options: q.options ? [...q.options] : undefined })}>Edit</button>
          </div>
        ))}
        {filtered.length === 0 && <Empty title="No questions match" hint="Change the filters or import a question bank." />}
      </div>
    </div>
  )
}

// ---------- Student management ----------
function StudentManager(props: any) {
  const { session, db, persistDemo, students, setMsg, setError, reloadSupabase } = props
  const demo = session.mode === 'demo'
  const [examId, setExamId] = useState('')
  const [name, setName] = useState('')
  const [pin, setPin] = useState('')
  const [className, setClassName] = useState('Class 5')
  const [busy, setBusy] = useState(false)

  async function create() {
    setError('')
    if (!isValidExamId(examId)) { setError('Exam ID must be 3–32 letters/numbers/-/_ (example S1003).'); return }
    if (!isValidPin(pin)) { setError('PIN must be at least 6 digits.'); return }
    if (!name.trim()) { setError('Write the student name.'); return }
    if (students.some((s: any) => s.examId.toLowerCase() === examId.trim().toLowerCase())) { setError('That Exam ID already exists.'); return }
    setBusy(true)
    try {
      if (demo) {
        persistDemo({ ...db, students: [...db.students, { id: `stu-${uid()}`, examId: examId.trim(), displayName: name.trim(), className, isActive: true, pin }] })
      } else if (supabase) {
        const { data, error } = await supabase.functions.invoke('create-student', { body: { action: 'create', examId: examId.trim(), pin, displayName: name.trim(), className } })
        if (error) throw new Error(`Could not create student: ${error.message}. Is the create-student Edge Function deployed? (see README)`)
        if (data?.error) throw new Error(data.error)
        await reloadSupabase()
      }
      setMsg(`Student ${examId.trim()} created. Give the student their Exam ID and PIN privately.`)
      setExamId(''); setName(''); setPin('')
    } catch (e: any) { setError(e.message) } finally { setBusy(false) }
  }

  async function resetPin(s: StudentRecord) {
    const newPin = prompt(`New PIN for ${s.examId} (at least 6 digits):`)
    if (!newPin) return
    if (!isValidPin(newPin)) { setError('PIN must be at least 6 digits.'); return }
    setError('')
    if (demo) { persistDemo({ ...db, students: db.students.map((x: any) => x.id === s.id ? { ...x, pin: newPin } : x) }); setMsg(`PIN reset for ${s.examId}.`) }
    else if (supabase) {
      const { data, error } = await supabase.functions.invoke('create-student', { body: { action: 'reset-pin', examId: s.examId, pin: newPin } })
      if (error || data?.error) setError(error?.message ?? data.error); else setMsg(`PIN reset for ${s.examId}.`)
    }
  }

  return (
    <div className="space-y-4">
      <div className={`${cardCls} space-y-3`}>
        <h3 className="text-lg font-extrabold">Add a student</h3>
        <div className="grid gap-3 sm:grid-cols-4">
          <div><label className={labelCls}>Exam ID</label><input className={inputCls} value={examId} onChange={(e) => setExamId(e.target.value)} placeholder="S1003" /></div>
          <div><label className={labelCls}>Student name</label><input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} placeholder="Full name" /></div>
          <div><label className={labelCls}>Class</label><select className={inputCls} value={className} onChange={(e) => setClassName(e.target.value)}>{CLASSES.map((c) => <option key={c}>{c}</option>)}</select></div>
          <div><label className={labelCls}>Student code (6+ digits)</label><input className={inputCls} type="text" autoComplete="off" inputMode="numeric" value={pin} onChange={(e) => setPin(e.target.value)} placeholder="123456" /></div>
        </div>
        <p className="text-xs text-slate-500">{demo
          ? 'Demo: the PIN is stored only in this browser. In production it is hashed by Supabase Auth and never stored as plain text.'
          : 'The code is stored securely hashed on the server, never as plain text.'}</p>
        <button className={btnPrimary} disabled={busy} onClick={create}>{busy ? 'Creating…' : 'Create student account'}</button>
      </div>
      <div className={cardCls}>
        <h3 className="mb-2 text-lg font-extrabold">Students ({students.length})</h3>
        <ul className="divide-y divide-slate-100">
          {students.map((s: StudentRecord) => (
            <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
              <span><b>{s.displayName}</b> <span className="text-slate-500">· Exam ID {s.examId} · {s.className ?? ''}{s.isActive ? '' : ' · inactive'}</span></span>
              <button className={btnSoft} onClick={() => resetPin(s)}>Reset PIN</button>
            </li>
          ))}
        </ul>
        {students.length === 0 && <p className="text-sm text-slate-500">No students yet.</p>}
      </div>
    </div>
  )
}
