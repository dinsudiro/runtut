import { createClient } from '@supabase/supabase-js';

// Hanya publishable key yang boleh ada di browser. Service role key tidak pernah dipakai di sini.
const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const publishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;

if (!url || !publishableKey) {
  throw new Error('VITE_SUPABASE_URL dan VITE_SUPABASE_PUBLISHABLE_KEY harus diisi di .env.local.');
}

export const supabase = createClient(url, publishableKey);
