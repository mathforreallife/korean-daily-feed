import { useState } from 'react';
import { supabase } from '../lib/supabase';

/** Settings. For now: who is logged in, and log out. The rest comes in step 6. */
export function SettingsScreen({ email }: { email: string | undefined }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function logOut() {
    if (!supabase) return;
    setBusy(true);
    setError(null);
    // 'local' logs out this device only, so the iPhone stays logged in when the PC logs out.
    const { error: err } = await supabase.auth.signOut({ scope: 'local' });
    setBusy(false);
    if (err) setError(`Couldn’t log out: ${err.message}`);
  }

  return (
    <section className="screen">
      <h1>Settings</h1>
      <p className="muted">
        Logged in as <strong>{email ?? 'unknown'}</strong>
      </p>
      <button className="button" type="button" onClick={logOut} disabled={busy}>
        {busy ? 'Logging out…' : 'Log out'}
      </button>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
