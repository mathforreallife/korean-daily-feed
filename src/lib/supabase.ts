import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const isSupabaseConfigured = Boolean(url && anonKey);

/**
 * The browser client. Uses the public anon key plus the learner's login;
 * Row Level Security keeps every row owner-only.
 * The session is kept in localStorage, so it survives restarts. An iPhone
 * home-screen web app has its own storage, separate from Safari, which is why
 * login is email + password rather than a magic link.
 */
export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(url!, anonKey!, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
        storageKey: 'kdf-auth',
      },
    })
  : null;
