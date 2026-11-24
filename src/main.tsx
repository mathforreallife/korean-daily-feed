import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import { supabase } from './lib/supabase';
import { flushOutbox, pullProgress, startSync } from './lib/sync/index.ts';
import { startSettingsSync } from './lib/settings/index.ts';
import './styles/global.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// Offline-first sync: send queued writes now, when back online, when the app
// comes back to the foreground and every minute.
startSync();

// Load settings (voice, speed, keyboard, Gemini key) early, so speech uses the
// chosen voice even before a screen that reads settings mounts.
startSettingsSync();

// Download progress once per signed-in session (also after logging in later),
// and send anything queued while signed out.
let pulledFor: string | null = null;
supabase?.auth.onAuthStateChange((event, session) => {
  if (!session) {
    pulledFor = null;
    return;
  }
  if (pulledFor === session.user.id) return;
  pulledFor = session.user.id;
  // Outside the auth callback: supabase-js warns against awaiting its calls inside it.
  setTimeout(() => {
    pullProgress().catch((err: unknown) => {
      console.warn('[sync] pullProgress failed', err);
      if (pulledFor === session.user.id) pulledFor = null; // try again on the next auth event
    });
    if (event === 'SIGNED_IN') flushOutbox().catch(() => {});
  }, 0);
});
