import { useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';

export type SessionState =
  | { status: 'loading' }
  | { status: 'signed-out' }
  | { status: 'signed-in'; session: Session }
  | { status: 'not-configured' };

/** Tracks the Supabase login. */
export function useSession(): SessionState {
  const [state, setState] = useState<SessionState>(() =>
    supabase ? { status: 'loading' } : { status: 'not-configured' },
  );

  useEffect(() => {
    if (!supabase) return;
    let alive = true;
    supabase.auth.getSession().then(({ data }) => {
      if (!alive) return;
      setState(data.session ? { status: 'signed-in', session: data.session } : { status: 'signed-out' });
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!alive) return;
      setState(session ? { status: 'signed-in', session } : { status: 'signed-out' });
    });
    return () => {
      alive = false;
      sub.subscription.unsubscribe();
    };
  }, []);

  return state;
}
