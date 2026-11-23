import type { SupabaseClient } from '@supabase/supabase-js';
import { supabase } from '../supabase.ts';

// The Supabase client used by sync. null = not configured: everything stays local.
let override: { client: SupabaseClient | null } | null = null;

export function getClient(): SupabaseClient | null {
  return override ? override.client : supabase;
}

/** Tests only: swap in a fake client (or null). Pass undefined to restore the real one. */
export function __setClientForTests(client: SupabaseClient | null | undefined): void {
  override = client === undefined ? null : { client };
}

/** True when there is a client and a signed-in session. */
export async function hasSession(client: SupabaseClient): Promise<boolean> {
  try {
    const { data } = await client.auth.getSession();
    return data.session !== null;
  } catch {
    return false;
  }
}

export interface PostgrestLikeResult {
  error: { message: string; code?: string } | null;
  status?: number;
}

export type Outcome = 'ok' | 'retry' | 'drop';

/**
 * Classify a supabase-js result.
 * - no error → ok
 * - status 0/missing (fetch failed), 401 (token refresh), 408, 429, 5xx → retry later
 * - any other 4xx → drop (the request itself is bad; re-sending won't help)
 */
export function classify(res: PostgrestLikeResult): Outcome {
  if (!res.error) return 'ok';
  const s = res.status ?? 0;
  if (s === 0 || s === 401 || s === 408 || s === 429 || s >= 500) return 'retry';
  if (s >= 400 && s < 500) return 'drop';
  return 'retry';
}
