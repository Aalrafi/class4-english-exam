// Teacher-only Edge Function: create/reset a student account.
// The service_role key exists ONLY here (Supabase secret), never in the frontend.
// Deploy: supabase functions deploy create-student
// Secrets are auto-provided. New projects inject SUPABASE_SECRET_KEYS /
// SUPABASE_PUBLISHABLE_KEYS as JSON dictionaries; legacy projects inject
// SUPABASE_SERVICE_ROLE_KEY / SUPABASE_ANON_KEY. Support both.
// @ts-nocheck (Deno runtime)
import { createClient } from 'jsr:@supabase/supabase-js@2'

function keyFrom(dictName: string, legacyName: string): string {
  const dict = Deno.env.get(dictName)
  if (dict) { try { const v = JSON.parse(dict)['default']; if (v) return v } catch { /* fall through */ } }
  return Deno.env.get(legacyName) ?? ''
}

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  try {
    const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '')
    const admin = createClient(Deno.env.get('SUPABASE_URL'), keyFrom('SUPABASE_SECRET_KEYS', 'SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false, autoRefreshToken: false } })
    const { data: { user }, error: userErr } = await admin.auth.getUser(token)
    if (userErr || !user) return json({ error: 'Not signed in' }, 401)
    const { data: profile, error: profileErr } = await admin.from('profiles').select('role').eq('id', user.id).single()
    if (profileErr) console.error('profile lookup failed', profileErr.message)
    if (profile?.role !== 'teacher') return json({ error: 'Only teachers can manage student accounts' }, 403)

    const { action, examId, pin, displayName, className } = await req.json()
    const cleanId = String(examId ?? '').trim()
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{2,31}$/.test(cleanId)) return json({ error: 'Exam ID must be 3-32 letters/numbers/-/_' }, 400)
    if (!/^\d{6,}$/.test(String(pin ?? ''))) return json({ error: 'PIN must be at least 6 digits' }, 400)
    const email = `${cleanId.toLowerCase()}@students.invalid`

    if (action === 'reset-pin') {
      const { data: student } = await admin.from('students').select('profile_id').ilike('exam_id', cleanId).single()
      if (!student) return json({ error: 'Student not found' }, 404)
      const { error } = await admin.auth.admin.updateUserById(student.profile_id, { password: String(pin) })
      if (error) return json({ error: error.message }, 400)
      return json({ ok: true })
    }

    // create (default)
    const { data: created, error: createErr } = await admin.auth.admin.createUser({
      email, password: String(pin), email_confirm: true,
      user_metadata: { exam_id: cleanId, display_name: displayName ?? '' },
    })
    if (createErr || !created?.user) return json({ error: createErr?.message ?? 'Could not create account' }, 400)
    const uid = created.user.id
    const { error: pErr } = await admin.from('profiles').insert({ id: uid, role: 'student', display_name: displayName ?? '' })
    const { data: student, error: sErr } = pErr ? { data: null, error: pErr } :
      await admin.from('students').insert({ profile_id: uid, exam_id: cleanId, display_name: displayName ?? '', class_name: className || 'Class 4', created_by: user.id }).select().single()
    if (sErr) { await admin.auth.admin.deleteUser(uid); return json({ error: sErr.message }, 400) }
    return json({ ok: true, student })
  } catch (e) {
    return json({ error: String(e?.message ?? e) }, 500)
  }
})
