import { createClient } from '@supabase/supabase-js'

// ─────────────────────────────────────────────────────────────
//  STEP 1: Replace these two values with your Supabase project
//  Project URL  →  https://app.supabase.com → your project → Settings → API
//  Anon Key     →  same page, under "anon public"
// ─────────────────────────────────────────────────────────────
const SUPABASE_URL = 'https://gpjhvaaumhelovxpeilx.supabase.co'
const SUPABASE_ANON_KEY = 'sb_publishable_Asu3TYRajjzzZp23372kdw_Q5uiz2pU'

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY)
