import { createClient, type SupabaseClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
// New Supabase projects call this the "publishable" key; older ones "anon".
// Either is safe in the frontend ONLY because Row-Level Security is enabled.
// NEVER put the service_role / secret key in frontend env vars.
const key = (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? import.meta.env.VITE_SUPABASE_ANON_KEY) as string | undefined
export const supabaseConfigured = !!(url && key)
// Demo is strictly opt-in. It must NEVER turn itself on just because Supabase
// env vars are missing (e.g. a production build without repo variables):
// demo data includes answer keys locally, so an accidental demo build must
// not be publishable. Missing Supabase + demo off = setup screen.
export const demoEnabled = (import.meta.env.VITE_ENABLE_LOCAL_DEMO as string | undefined) === 'true'
export const supabase: SupabaseClient | null = supabaseConfigured ? createClient(url!, key!) : null
