import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

if (!url || !key) {
  throw new Error('Missing VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY. Copy .env.example to .env.local and fill them in.');
}

// Only the public anon key is used here. Security comes from Row Level Security in the database.
export const supabase = createClient(url, key, {
  auth: { persistSession: true, autoRefreshToken: true },
});
