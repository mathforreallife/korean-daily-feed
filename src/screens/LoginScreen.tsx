import { useState, type FormEvent } from 'react';
import { isAuthRetryableFetchError, type AuthError } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';

function friendlyError(err: AuthError): string {
  if (err.code === 'invalid_credentials') return 'That email and password don’t match.';
  if (err.code === 'email_not_confirmed') return 'This account isn’t confirmed yet.';
  if (err.code === 'over_request_rate_limit') return 'Too many tries. Wait a minute and try again.';
  // Offline or server down. Safari reports these as "Load failed", Chrome as "Failed to fetch".
  if (isAuthRetryableFetchError(err) || !err.status || err.status >= 500) {
    return 'Can’t reach the server. Check your connection and try again.';
  }
  return err.message;
}

export function LoginScreen() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!supabase || busy) return;
    setBusy(true);
    setError(null);
    const { error: err } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    setBusy(false);
    if (err) setError(friendlyError(err));
  }

  return (
    <main className="app-main login">
      <section className="screen">
        <h1>
          <span lang="ko">오늘의 한국어</span>
        </h1>
        <p className="muted">Log in to sync your lessons between iPhone and PC.</p>
        <form className="form" onSubmit={onSubmit} noValidate>
          <label className="field">
            <span>Email</span>
            <input
              type="email"
              name="email"
              autoComplete="username"
              inputMode="email"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </label>
          <label className="field">
            <span>Password</span>
            <input
              type="password"
              name="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          <button className="button primary" type="submit" disabled={busy || !email || !password}>
            {busy ? 'Logging in…' : 'Log in'}
          </button>
        </form>
      </section>
    </main>
  );
}
